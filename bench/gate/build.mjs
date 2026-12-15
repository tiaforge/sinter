// Turns a build spec into a directory a server can serve:
//   <dir with index.html>      a built app, used as it is
//   git:<ref>                  that commit of sinter (`git archive` from this repository; the checkout is not touched)
//   <sinter source tree>       a checkout or worktree (its tracked and untracked, not ignored, files; uncommitted
//                              changes included)
// A source is copied to $GATE_WORK/src/<key>, sinter is built there (`npm run build`), then the app (apps.mjs) is built
// against it with Vite. node_modules are symlinks to the main checkout's installs, so nothing is installed. Results are
// cached by content: $GATE_WORK/builds/<app>-<key> (a git ref's key is its commit; a tree's, a hash of its files).
import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { REPO, WORK, mainCheckout, workDir, takeLock } from './util.mjs';

const SKIP = /^(bench|docs|test|e2e|editors|\.github)\//;

export async function resolveBuild(spec0, app, { rebuild = false, log = console.error } = {}) {
  // `<spec>+NAME=value+…`: environment for both builds (e.g. `.+SINTER_BACKEND=next+SINTER_NEXT_RENDER=file`), in the key
  const [spec, ...envs] = spec0.split(/\+(?=[A-Z][A-Z0-9_]*=)/), env = Object.fromEntries(envs.map((e) => e.split(/=(.*)/s).slice(0, 2)));
  if (envs.length && (spec.startsWith('git:') ? false : fs.existsSync(path.join(spec, 'index.html')))) throw new Error(`${spec0}: environment settings need a source to build`);
  if (!spec.startsWith('git:') && fs.existsSync(path.join(spec, 'index.html')) || app.isBuilt?.(spec)) return path.resolve(spec);
  let key, fill;
  if (spec.startsWith('git:')) {
    const sha = execFileSync('git', ['-C', REPO, 'rev-parse', '--verify', spec.slice(4) + '^{commit}']).toString().trim();
    key = sha.slice(0, 12);
    fill = (dir) => execSync(`git -C ${JSON.stringify(REPO)} archive ${sha} | tar -x -C ${JSON.stringify(dir)}`, { stdio: ['ignore', 'ignore', 'ignore'] });
  } else {
    const root = path.resolve(spec);
    if (!fs.existsSync(path.join(root, 'src'))) throw new Error(`${spec}: neither a built app (no index.html), a sinter source tree (no src/) nor git:<ref>`);
    const files = execFileSync('git', ['-C', root, 'ls-files', '-co', '--exclude-standard', '-z']).toString().split('\0').filter((f) => f && !SKIP.test(f));
    const h = crypto.createHash('sha256');
    for (const f of files.sort()) { const p = path.join(root, f); if (fs.existsSync(p) && fs.lstatSync(p).isFile()) h.update(f + '\0').update(fs.readFileSync(p)); }
    key = 'tree-' + h.digest('hex').slice(0, 12);
    fill = (dir) => { for (const f of files) { const p = path.join(root, f), d = path.join(dir, f); const st = fs.existsSync(p) && fs.lstatSync(p); if (!st || !(st.isFile() || st.isSymbolicLink())) continue; fs.mkdirSync(path.dirname(d), { recursive: true }); if (st.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(p), d); else fs.copyFileSync(p, d); } };
  }
  const extra = [...envs, ...(app.key ? [app.key()] : [])];
  if (extra.length) key += '-' + crypto.createHash('sha256').update(extra.join('+')).digest('hex').slice(0, 8);
  const out = path.join(workDir('builds'), `${app.name}-${key}`);
  if (fs.existsSync(path.join(out, '.done')) && !rebuild) { log(`build ${spec}: cached ${out}`); return out; }

  // one builder per key at a time (parallel agents share the cache)
  const release = await takeLock(out + '.lock', () => log(`build ${spec}: another process is building it, waiting…`));
  if (fs.existsSync(path.join(out, '.done')) && !rebuild) { release(); log(`build ${spec}: cached ${out}`); return out; }
  const src = path.join(workDir('src'), key + '-' + process.pid);
  fs.rmSync(src, { recursive: true, force: true }); fs.mkdirSync(src, { recursive: true });
  const t0 = Date.now();
  try {
    fill(src);
    linkModules(src);
    log(`build ${spec0}: sinter in ${src}`);
    const run = (cmd, cwd) => runIn(cmd, cwd, env);
    run('npm run build --silent', src);
    const tmp = out + '.tmp-' + process.pid;
    fs.rmSync(tmp, { recursive: true, force: true });
    await app.build({ sinter: src, out: tmp, run, linkAppModules });
    fs.writeFileSync(path.join(tmp, '.done'), spec0 + '\n');
    fs.rmSync(out, { recursive: true, force: true }); fs.renameSync(tmp, out);
    log(`build ${spec0}: ${out} (${Math.round((Date.now() - t0) / 1000)} s)`);
    return out;
  } finally { fs.rmSync(src, { recursive: true, force: true }); release(); }
}

function runIn(cmd, cwd, env) {
  try { execSync(`nice -n 10 ${cmd}`, { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env, CF_PAGES_COMMIT_SHA: '', GITHUB_SHA: '' } }); }
  catch (e) { throw new Error(`${cmd} failed in ${cwd}:\n${e.stdout}\n${e.stderr}`); }
}

/** The copy's node_modules: the main checkout's. */
function linkModules(src) {
  const nm = path.join(mainCheckout(), 'node_modules');
  if (!fs.existsSync(nm)) throw new Error(`no ${nm}: run npm ci in the main checkout`);
  fs.symlinkSync(nm, path.join(src, 'node_modules'));
}

/**
 * An app's node_modules in a build copy: a directory of symlinks to an installed node_modules (`from`), with
 * `overrides` (package name -> path) instead, e.g. @tiaforge-ui/sinter -> the sinter copy.
 */
export function linkAppModules(appDir, from, overrides) {
  const nm = path.join(appDir, 'node_modules');
  fs.rmSync(nm, { recursive: true, force: true }); fs.mkdirSync(nm);
  if (!fs.existsSync(from)) throw new Error(`no ${from}: install the app's dependencies there first`);
  const scopes = new Set(Object.keys(overrides).filter((n) => n.startsWith('@')).map((n) => n.split('/')[0]));
  for (const e of fs.readdirSync(from)) {
    if (scopes.has(e)) {
      fs.mkdirSync(path.join(nm, e));
      for (const s of fs.readdirSync(path.join(from, e))) if (!overrides[`${e}/${s}`]) fs.symlinkSync(fs.realpathSync(path.join(from, e, s)), path.join(nm, e, s));
    } else if (!overrides[e]) fs.symlinkSync(path.join(from, e), path.join(nm, e));
  }
  for (const [n, p] of Object.entries(overrides)) { fs.mkdirSync(path.dirname(path.join(nm, n)), { recursive: true }); fs.symlinkSync(p, path.join(nm, n)); }
}

export { WORK };
