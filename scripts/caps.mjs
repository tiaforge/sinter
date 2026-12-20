// First-render byte caps (docs/proposals/next-backend.md §4.4): builds each example app with Vite's manifest and hidden
// source maps into a temp directory, then, per page, counts what loads before the first render (inline scripts, every
// <script src>, each module script's static import closure from the manifest, the modulepreloads), each file gzip -9
// on its own, summed, + the page's templates in its HTML (`sn-t-*`, gzip -9 as one block); every script file of the
// build on its own; and a per-module table from the source maps.
// The counting is src/next/build/caps.ts (dist/next/build/caps.js: `npm run caps` builds first).
//   npm run caps -- --report             print the tables (the default; never fails)
//   npm run caps -- --check              also exit 1 on a cap overrun or a structure problem
//   --app <name>                         only this app (repeatable): realworld, weather
//   --backend main|next                  sets SINTER_BACKEND for the builds (default: the environment's, else next)
//   --json <file>                        writes the reports as JSON (for the byte gates)
// An app whose directory does not exist yet (weather, before it is ported) is skipped with a line.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { build } from 'vite';
import { CAPS, attribute, checkCaps, drawCap, earlyCap, firstRender, gzip9, mixesRenderers, moduleGroup } from '../dist/next/build/caps.js';

const repo = resolve(import.meta.dirname, '..');
const APPS = { realworld: 'examples/realworld', weather: 'examples/weather' };

const argv = process.argv.slice(2);
const check = argv.includes('--check');
const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const only = argv.flatMap((a, i) => (argv[i - 1] === '--app' ? [a] : []));
const backend = opt('--backend');
if (backend) process.env.SINTER_BACKEND = backend;
const jsonOut = opt('--json');

const posix = (p) => p.split(sep).join('/');
const pad = (s, n) => String(s).padEnd(n);
const num = (n) => String(Math.round(n)).padStart(7);
const listFiles = (dir, base = dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
  if (d.name === '.vite' || d.name === 'node_modules') return [];
  const p = join(dir, d.name);
  return d.isDirectory() ? listFiles(p, base) : [posix(relative(base, p))];
});

const results = {};
let failed = false;
const tmp = mkdtempSync(join(tmpdir(), 'sinter-caps-'));
try {
  for (const [app, rel] of Object.entries(APPS)) {
    if (only.length && !only.includes(app)) continue;
    const root = join(repo, rel);
    if (!existsSync(join(root, 'vite.config.js')) && !existsSync(join(root, 'vite.config.ts'))) {
      console.log(`caps: ${app}: no app at ${rel} yet, skipped\n`);
      continue;
    }
    if (existsSync(join(root, 'package.json')) && !existsSync(join(root, 'node_modules'))) {
      console.log(`caps: installing ${app}'s dependencies (npm ci --prefix ${rel})`);
      execFileSync('npm', ['ci', '--prefix', root, '--no-audit', '--no-fund'], { stdio: ['ignore', 'ignore', 'inherit'] });
    }
    const out = join(tmp, app);
    // hidden maps: the .map files are written, the scripts keep their bytes (no sourceMappingURL comment)
    await build({ root, logLevel: 'silent', build: { outDir: out, emptyOutDir: true, manifest: true, sourcemap: 'hidden' } });
    const manifest = JSON.parse(readFileSync(join(out, '.vite/manifest.json'), 'utf8'));
    const read = (f) => (existsSync(join(out, f)) ? readFileSync(join(out, f)) : undefined);
    const all = listFiles(out);

    // every script file of the build, gzip -9 on its own, and its sources' groups
    const fileGz = {}, fileGroups = {};
    for (const f of all.filter((f) => f.endsWith('.js'))) {
      const code = readFileSync(join(out, f), 'utf8');
      fileGz[f] = gzip9(code);
      const mapFile = join(out, f + '.map');
      if (!existsSync(mapFile)) { fileGroups[f] = new Map([[`head ${f.split('/').pop().replace(/-[\w-]{8}\.js$/, '')}`, fileGz[f]]]); continue; }
      const map = JSON.parse(readFileSync(mapFile, 'utf8'));
      const groups = new Map();
      for (const [src, bytes] of attribute(code, map, fileGz[f])) {
        let g = '(unmapped)';
        if (src !== null && /^(?:\0|virtual:)/.test(src)) g = 'virtual ' + src.replace(/^\0/, '');
        else if (src !== null) {
          const abs = resolve(dirname(mapFile), map.sourceRoot ?? '', src);
          const inApp = posix(relative(root, abs));
          g = !inApp.startsWith('..') && !inApp.includes('node_modules/') ? moduleGroup(inApp, true) : moduleGroup(posix(relative(repo, abs)));
        }
        groups.set(g, (groups.get(g) ?? 0) + bytes);
      }
      fileGroups[f] = groups;
    }

    const pages = all.filter((f) => f.endsWith('.html')).sort().map((p) => firstRender(p, readFileSync(join(out, p), 'utf8'), manifest, read, { app }));
    const violations = checkCaps(app, pages, fileGz);
    const mixed = Object.entries(fileGroups).filter(([, g]) => mixesRenderers(g.keys())).map(([f]) => f);

    console.log(`== ${app} (${rel}, backend ${process.env.SINTER_BACKEND || 'next'}): before first render, gzip -9 per file, summed`);
    console.log(`${pad('page', 22)} files  inline B  ${'raw B'.padStart(7)}  ${'gzip B'.padStart(7)}  cap    ${'paint B'.padStart(7)}  ${'script B'.padStart(8)}  ${'tpl B'.padStart(6)}  (gzip B: scripts + templates; before first paint: the head file + a draw script + inline scripts; main: all scripts)`);
    for (const p of pages) {
      const cap = CAPS.firstRender[app]?.[p.page];
      const inl = p.inline.reduce((s, i) => s + i.raw, 0);
      const pc = CAPS.firstPaint[app]?.[p.page];
      console.log(`${pad(p.page, 22)} ${String(p.files.length).padStart(5)}  ${String(inl).padStart(8)}  ${num(p.raw)}  ${num(p.total)}  ${pad(cap ? `${cap}${p.total > cap ? ' OVER' : ''}` : '-', 6)} ${num(p.paint)}  ${String(p.scripts).padStart(8)}  ${String(p.templates.gzip).padStart(6)}${p.draw !== undefined ? `  draw ${p.draw} cap ${drawCap(app, p.page)}${p.draw > drawCap(app, p.page) ? ' OVER' : ''}` : ''}${p.early !== undefined ? `  head ${p.early} cap ${earlyCap(app, p.page)}${p.early > earlyCap(app, p.page) ? ' OVER' : ''}` : ''}${pc ? `  cap ${pc}${p.paint > pc ? ' OVER' : ''}` : ''}`);
    }
    console.log(`\n${app}: files per page (kind, gzip B)`);
    for (const p of pages) console.log(`  ${pad(p.page, 20)} ${p.files.map((f) => `${f.file.split('/').pop()} ${f.kind} ${f.gzip}`).join(', ')}${p.inline.length ? `, inline ${p.inline.map((i) => `${i.raw} raw/${i.gzip}`).join(' ')}` : ''}`);

    console.log(`\n${app}: every script file, gzip -9 (cap ${CAPS.file[app] ?? '-'})`);
    for (const [f, gz] of Object.entries(fileGz).sort((a, b) => b[1] - a[1])) console.log(`  ${pad(f, 40)} ${num(gz)}${CAPS.file[app] && gz > CAPS.file[app] ? ' OVER' : ''}`);

    // the module table: per group, the gzip share each page loads before first render (rows of 50 B or more on a page)
    const short = pages.map((p) => p.page.replace(/\.html$/, '').replace(/\/index$/, '/'));
    const table = new Map();
    pages.forEach((p, i) => {
      for (const f of p.files) for (const [g, b] of fileGroups[f.file] ?? [[`? ${f.file}`, f.gzip]]) {
        if (!table.has(g)) table.set(g, new Array(pages.length).fill(0));
        table.get(g)[i] += b;
      }
      // (the page's templates, one block)
      if (p.templates.n) {
        const g = 'HTML templates (sn-t-*)';
        if (!table.has(g)) table.set(g, new Array(pages.length).fill(0));
        table.get(g)[i] += p.templates.gzip;
      }
      // (the app's own inline scripts: sinter writes none)
      for (const x of p.inline) {
        const g = 'inline scripts';
        if (!table.has(g)) table.set(g, new Array(pages.length).fill(0));
        table.get(g)[i] += x.gzip;
      }
    });
    const rows = [...table].filter(([, v]) => v.some((b) => b >= 50)).sort((a, b) => Math.max(...b[1]) - Math.max(...a[1]));
    const w = Math.min(48, Math.max(...rows.map(([g]) => g.length), 10));
    console.log(`\n${app}: by module, gzip B before first render (a file's gzip shared by its sources' minified characters; rows >= 50 B)`);
    console.log(`  ${pad('module', w)} ${short.map((s) => s.slice(0, 8).padStart(8)).join(' ')}`);
    for (const [g, v] of rows) console.log(`  ${pad(g.length > w ? '…' + g.slice(-(w - 1)) : g, w)} ${v.map((b) => (b ? String(Math.round(b)) : '').padStart(8)).join(' ')}`);
    const rest = [...table].filter(([, v]) => !v.some((b) => b >= 50));
    if (rest.length) console.log(`  ${pad(`(${rest.length} smaller rows)`, w)} ${pages.map((_, i) => String(Math.round(rest.reduce((s, [, v]) => s + v[i], 0))).padStart(8)).join(' ')}`);

    console.log(`\n${app}: structure`);
    const problems = pages.flatMap((p) => p.problems.map((x) => `${p.page}: ${x}`)).concat(mixed.map((f) => `${f}: modules of both renderers`), pages.flatMap((p) => p.missing.map((x) => `${p.page}: not in the output: ${x}`)));
    for (const x of problems) console.log(`  ${x}`);
    if (!problems.length) console.log('  ok');
    for (const v of violations) console.log(`  OVER ${v.what}: ${v.bytes} B > ${v.cap} B`);
    console.log('');
    if (violations.length || problems.length) failed = true;
    results[app] = { pages, files: fileGz, modules: Object.fromEntries([...table].map(([g, v]) => [g, Object.fromEntries(pages.map((p, i) => [p.page, Math.round(v[i])]))])), violations, problems };
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(results, null, 2));
if (failed && check) {
  console.log('caps: over a cap or a structure problem (--check)');
  process.exit(1);
}
