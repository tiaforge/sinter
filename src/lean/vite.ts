// @ts-nocheck -- ported from bench/lean/plugin.mjs (docs/proposals/redesign-notes/lean-direct.md); typed in a later pass
// Lean back end (gate 0 prototype), forked from bench/direct/plugin.mjs. Differences: sinter's own modules (swap,
// prefetch, cache, fields, transition) are not installed (platform navigation); a root lists the templates it renders,
// so it binds as soon as the parser has passed it and them; after the build each page's modules become one classic
// script, put in the head before the stylesheets (`head: 'block'`, the page renders as it is parsed) or loaded `async`.
// Prototype: a second back end for sinter. sinter's Vite plugin compiles each page as always (markup rewritten,
// IR, expression functions); this plugin then replaces the page module, which handed the IR to the core to interpret,
// with direct DOM code for each root, template, binding and resource, against ./rt.js.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { generate, FLAG_NAMES } from './generate.js';
import type { Switches } from '../compiler/proc.js';
import { firstParams, base as pageBase } from '../runtime/pages.js';
import * as acorn from 'acorn';

/** `.js` in the package, `.ts` run from source (the tests) */
const EXT = path.extname(fileURLToPath(import.meta.url));
const RT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'rt' + EXT);
// generated rows' coverage (generate.ts `genRow`): with SN_ROWGEN_LOG=<file>, a line per list template, generated or why not
const rowgenLog = (process.env as Switches).SN_ROWGEN_LOG;
if (rowgenLog) globalThis.__snRowgen ??= (o) => fs.appendFileSync(rowgenLog, JSON.stringify(o) + '\n');
/** the runtime's optional parts: a page imports those its IR uses, so the bundler keeps the rest out of its chunks */
const OPT = (f) => path.join(path.dirname(RT), f.replace(/\.js$/, EXT));
const PKG = '@tiaforge-ui/sinter';
/** the object sinter's scripts hand each other state on, as code (./share.ts `handed`): not reached by named access */
const SN = '(globalThis[Symbol.for("sinter")]??={})';
/**
 * `define` with every runtime flag it does not set true set false (generate.ts `FLAG_NAMES`): no flag is read at run time;
 * and `__snDom` true: a built script runs in a page (rt.ts's `typeof document` checks are for node, the tests' imports)
 */
const flags = (define) => { for (const k of FLAG_NAMES) define['globalThis.__snNo_' + k] ??= 'false'; define['globalThis.__snDom'] = 'true'; return define; };

/** the id of a page's later module */
const LATER = 'sn-direct-later/';
/** the id of a page's first-frame module (./ff.ts tables), whether a chunk is one, and the first-frame script's source */
const FF = 'sn-ff/';
const isFF = (c) => !!c.facadeModuleId?.startsWith('\0' + FF);
const FFRT = path.join(path.dirname(RT), 'ff' + EXT);
/** the hold of early clicks as a script of its own (./hold.ts) */
const HOLD = path.join(path.dirname(RT), 'hold' + EXT);
/**
 * a page's first-frame tables (gzip) are worth a request before the stylesheets where they are at most this share of
 * the scripts they take off the first paint's path (the shared runtime and the page's script, gzip); lean-direct.md §8r
 */
const FF_CAP = 0.25;
/**
 * the shared runtime and the page's script on a first-frame page: `defer` at low priority (the first frame, the
 * stylesheets and the images come first; high delays the first paint by about 250 ms, auto is the same as low: §8r)
 */
const FF_LATE = ' defer fetchpriority="low"';

/**
 * the re-bundles' inputs are the build's own chunks: a `package.json` above the output directory (`sideEffects: false`)
 * says nothing about them, and would drop what runs for its effect alone (a page's dictionary file). (A function:
 * rolldown takes `true` as the default, which the `package.json` overrides)
 */
const KEEP_EFFECTS = { moduleSideEffects: () => true };
const HINT = '//# allFunctionsCalledOnLoad\n';
/**
 * what a re-bundle (`b`, rolldown's) reads of the shared runtime's chunk (`shared`, its file) into `reads`: the names it
 * imports, `*` for the whole module (its ES output's imports of the chunk)
 */
async function rtReads(b, shared, reads) {
  if (!shared || !reads) return;
  const { output } = await b.generate({ format: 'es', codeSplitting: false });
  for (const st of acorn.parse(output[0].code, { ecmaVersion: 'latest', sourceType: 'module' }).body) {
    if (!/^(Import|Export(All|Named))Declaration$/.test(st.type) || !st.source || path.basename(st.source.value) != path.basename(shared)) continue;
    if (st.type != 'ImportDeclaration') { reads.add('*'); continue; }
    for (const sp of st.specifiers) reads.add(sp.type == 'ImportSpecifier' ? sp.imported.name ?? sp.imported.value : sp.type == 'ImportDefaultSpecifier' ? 'default' : '*');
  }
}
const PRELOAD = '\0vite/preload-helper.js';

export default function lean(options = {}) {
  options = { later: true, ...options };
  /**
   * the shared runtime: the core, in a script of its own that every page loads (cached from page to page). A build of
   * one page that loads no script later (`ONE`, known once all the build's modules are loaded: before that, as a build
   * of several) has nothing to share it with: its runtime is in the page's script (one request, one compression stream)
   */
  let ONE = false;
  /**
   * the modules every page of a build of several imports statically (its sinter page module and what that imports,
   * the app's config and helpers, sinter's optional modules every page has): in the shared runtime's chunk, once for the
   * build, not in each page's script. Every page loads the shared runtime, so no page loads more; a module only some
   * pages import stays in theirs (in the shared runtime it would grow the others' first visit). `SN_EVERY=0`: off
   */
  let EVERY = new Set();
  /**
   * EVERY for a build (`this`, the plugin context at buildEnd; `ids`, its modules). What every page module's static
   * import closure holds, less:
   * - a virtual module (`\0`), a file that is not a script (JSON, a stylesheet), a navigation module (its own chunk),
   *   the first-frame modules' closure (ff.ts: a first frame whose tables read the runtime is dropped);
   * - a library or a module that imports one, at any depth, cycles included (each page tree-shakes a library's exports
   *   to what it uses; in the shared chunk they would be the union: an article's markdown on every page);
   * - a module that imports another dynamically (its lazy scripts are made per page, lazyScripts);
   * - sinter's messages modules: a message called at a module's top level needs the page's dictionary file, which the
   *   page's script loads first (so a module that imports them stays in the pages too, by the rule below);
   * then, to a fixed point, a module that imports one that is neither in EVERY nor in the runtime's own modules: the
   * shared runtime and the page scripts are bundled apart, so that module would be in both, two instances of its state
   * on one page;
   * and the order the pages' modules run in: what moves runs with the shared runtime, before the page's script. Where
   * the app's early module (`src/sinter.early.*`, which runs first in each page's script, before the config module)
   * does not move, only sinter's own modules do (they ran before it already, as the runtime does).
   * (`SN_EVERY_LOG=1`: the set on stderr)
   */
  function everyPage(ids) {
    const isMessages = (m) => m.startsWith(DIST + path.sep) && /^messages(\.[cm]?[jt]s$|[\\/])/.test(m.slice(DIST.length + 1));
    const info = (m) => this.getModuleInfo(m);
    const closure = (root) => { const seen = new Set(), todo = [root]; while (todo.length) { const m = todo.pop(); if (seen.has(m)) continue; seen.add(m); todo.push(...(info(m)?.importedIds ?? [])); } seen.delete(root); return seen; };
    const roots = ids.filter((i) => /@sinter\/.*\.html\.js$/.test(i));
    let all = null;
    for (const r of roots) { const c = closure(r); all = all ? new Set([...all].filter((m) => c.has(m))) : c; }
    if (!all) return new Set();
    const ffs = new Set([FFRT, ...ids.filter((i) => i.startsWith('\0' + FF))].flatMap((i) => [i, ...closure(i)]));
    // (a library, or what imports one: grown to a fixed point over the build's modules, so a cycle cannot hide one)
    const libs = new Set(ids.filter((m) => /[\\/]node_modules[\\/]/.test(m) && !m.startsWith(DIST + path.sep)));
    for (let grew = true; grew;) { grew = false; for (const m of ids) if (!libs.has(m) && (info(m)?.importedIds ?? []).some((i) => libs.has(i))) { libs.add(m); grew = true; } }
    const every = new Set([...all].filter((m) => !m.startsWith('\0') && /\.[cm]?[jt]sx?$/.test(m.replace(/[?#].*$/, '')) && !/[?#]/.test(m) && !inNav(m) && !ffs.has(m) && !libs.has(m) && !info(m)?.dynamicallyImportedIds?.length && !isMessages(m)));
    const close = () => { for (let shrank = true; shrank;) { shrank = false; for (const m of every) if ((info(m)?.importedIds ?? []).some((i) => !every.has(i) && !inShared(i))) { every.delete(m); shrank = true; } } };
    close();
    const app = options.app?.(), early = app?.early && path.resolve(app.root, app.early.replace(/^\//, ''));
    if (early && ids.includes(early) && !every.has(early)) { for (const m of every) if (!m.startsWith(DIST + path.sep)) every.delete(m); close(); }
    if ((process.env as Switches).SN_EVERY_LOG) console.error('sn-every', JSON.stringify([...every].map((m) => path.relative(process.cwd(), m))));
    return every;
  }
  /** the navigation script (rt-navs.js): a build with the shared runtime */
  // (`vite build`, not the dev server, whose modules are the browser's)
  let BUILD = false;
  const lateNav = () => BUILD && !ONE;
  /** each page's later module: its code, by id */
  const later = new Map();
  /**
   * the first frame (ff.ts, docs/spec.md "The first frame"): a build whose pages' scripts do not hold the parser
   * (`head: 'async'`), with the shared runtime; each page's first-frame module, its code by id, and by page its id or
   * why it has none
   */
  const ffOn = () => BUILD && options.head == 'async' && !ONE;
  const ffCode = new Map(), ffOf = new Map();
  let ffEntry = false;
  /**
   * this build's pages and the app-wide facts of its modules (buildEnd): what the build-wide decisions read of FLAGS and
   * APP_OF, which keep what earlier builds in the process saw (another app's pages, a page since removed); null: every entry
   */
  let cur = null;
  const flagsOfBuild = () => (cur ? [...cur.pages].flatMap((p) => (FLAGS.has(p) ? [FLAGS.get(p)] : [])) : [...FLAGS.values()]);
  const appOfBuild = (k) => (cur ? cur.app[k] : [...APP_OF.values()].some((a) => a[k]));
  // (what a page uses that the generator does not support fails its build)
  const report = options.report ?? ((file, r) => { if (r.unsupported.length) throw new Error(`sinter: ${file} uses what the build does not support: ${r.unsupported.join(', ')}`); });
  return [
    {
      // the app's own imports of the package (its config module's `configure`) get the direct runtime
      name: 'sinter-direct:resolve',
      enforce: 'pre',
      resolveId(id, importer) {
        if (id === PKG && importer && !importer.includes('/@sinter/')) return RT;
        if (id === PKG + '/runtime/components') return RT;
        // the feature modules it reuses (fields.js): this runtime's `STATE`
        if (id === './runtime/app.js' && importer && /[\\/](dist|src)[\\/]fields\.[jt]s$/.test(importer)) return RT;
        // a page's later module (what its closed dialogs need)
        if (id.startsWith(LATER) || id.startsWith(FF)) return '\0' + id;
      },
      load(id) {
        if (id.startsWith('\0' + LATER)) return later.get(id.slice(1));
        if (id.startsWith('\0' + FF)) return ffCode.get(id.slice(1));
        // Vite's module preload helper: the scripts load no modules, what an `import()` brings is a classic script
        // (lazyScripts), so the helper only calls the function it wraps
        if (id == PRELOAD) return 'export const __vitePreload = (f) => f();';
      },
    },
    {
      name: 'sinter-direct',
      enforce: 'post',
      configResolved(c) { BUILD = c.command == 'build'; },
      buildStart() { ffEntry = false; ONE = false; },
      // (one page, with no first frame, navigation script or actions, the runtime's own later scripts, and no module of
      // the page or the app that imports another dynamically)
      buildEnd() {
        const ids = [...this.getModuleIds()], pages = ids.filter((i) => /@sinter\/.*\.html\.js$/.test(i)).map((i) => i.replace(/^.*@sinter\//, '').replace(/\.js$/, ''));
        const no = FLAGS.get(pages[0]) ?? [], own = path.dirname(RT) + path.sep;
        // (an unchanged module a watch build does not transform again keeps its entries: decided over this build's modules)
        cur = { pages: new Set(pages), app: Object.fromEntries(['tokens', 'apis', 'retry'].map((k) => [k, ids.some((i) => APP_OF.get(i)?.[k])])) };
        // (with `head: 'async'` what holds a click made before the page's script has come is a small script of its own
        // before the body, ./hold.ts, where the page has such a handler)
        ONE = BUILD && pages.length == 1 && !ffEntry && ['nav', 'swap', 'twin'].every((k) => no.includes(k)) && ids.every((i) => i.startsWith(own) || !this.getModuleInfo(i)?.dynamicallyImportedIds?.length);
        EVERY = new Set();
        if (BUILD && !ONE && pages.length > 1 && (process.env as Switches).SN_EVERY !== '0') EVERY = everyPage.call(this, ids);
      },
      transform(code, id) {
        // the app's own modules: whether they install token handling or declare APIs (app-wide flags)
        // (sinter's page modules install the APIs and tokens sinter({ apis }) declares: theirs too, below)
        const own = id.startsWith(process.cwd() + path.sep) && !id.includes('node_modules') && /\.[cm]?[jt]s$/.test(id);
        if (own || (/@sinter\/.*\.html\.js$/.test(id) && code.includes('const ir = '))) APP_OF.set(id, { tokens: code.includes('$tokens'), apis: code.includes('$apis'), retry: own && code.includes('sinter/retry') });
        // sinter's swap module (swap-build.ts): only the build's list, which a page hands to its swap stub, this
        // runtime's or sinter's (generate.ts)
        if (/^\0\/@sinter\/swap(-[\w-]+)?\.js$/.test(id)) return { code: code.replace(/^import .*\n/m, '').replace('export default swap(', 'export default ('), map: null };
        // the app's config and early modules: once per document (a swap runs the next page's script, which has them too)
        const app = options.app?.(), file = (u) => u && path.resolve(app.root, u.replace(/^\//, ''));
        if (app && [file(app.config), file(app.early)].includes(id.replace(/[?#].*$/, ''))) return once(code, this.parse(code), 'app' + (file(app.config) == id.replace(/[?#].*$/, '') ? 'C' : 'E'));
        if (!/@sinter\/.*\.html\.js$/.test(id) || !code.includes('const ir = ')) return;
        const key = LATER + id.replace(/^.*@sinter\//, '').replace(/\.html\.js$/, '').replace(/\W+/g, '_') + '.js';
        // (with the shared runtime, in a build: the navigation modules are a script of their own, after the first render)
        const out = generate(code, this.parse(code), options.later === false ? null : { key }, { rt: RT, opt: OPT, nav: lateNav(), ...(ffOn() && { ff: FFRT, appLocale: !!options.app?.()?.locale, ffCheck: !!process.env.SINTER_FF_CHECK }) });
        // (its first-frame module: a chunk of its own, made a classic script after the build)
        const pf = id.replace(/^.*@sinter\//, '').replace(/\.js$/, '');
        if (out.ff?.code) {
          const e = FF + pf.replace(/\.html$/, '').replace(/\W+/g, '_') + '.js';
          ffCode.set(e, out.ff.code);
          ffOf.set(pf, { id: '\0' + e });
          this.emitFile({ type: 'chunk', id: e, name: 'sn-ff-' + path.basename(e, '.js') });
          // (the first-frame script an entry of its own: the tables read its exports by their names, on `__snff`; the
          // script itself is made of its source, firstFrames, as what it imports is in the runtime's chunk)
          if (!ffEntry) { ffEntry = true; this.emitFile({ type: 'chunk', id: FFRT, name: 'sn-ff' }); }
          if (options.dump) fs.writeFileSync(path.join(options.dump, pf.replace(/\W+/g, '_') + '.ff.js'), out.ff.code);
        } else if (out.ff) ffOf.set(pf, { why: out.ff.why });
        if (out.later) later.set(key, out.later);
        if (options.dump && out.later) fs.writeFileSync(path.join(options.dump, id.replace(/^.*@sinter\//, '').replace(/\W+/g, '_') + '.later.js'), out.later);
        report(id.replace(/^.*@sinter\//, ''), out);
        FLAGS.set(id.replace(/^.*@sinter\//, '').replace(/\.js$/, ''), out.no);
        EARLY.set(id.replace(/^.*@sinter\//, '').replace(/\.js$/, ''), out.early);
        if (options.dump) fs.writeFileSync(path.join(options.dump, id.replace(/^.*@sinter\//, '').replace(/\W+/g, '_') + '.js'), out.code);
        // (the app's early module first: what it does is there before the page renders)
        return { code: (app?.early ? `import ${JSON.stringify(app.early)};\n` : '') + out.code, map: null };
      },
    },
    {
      // each page's entry and what it imports statically or dynamically: one classic script (IIFE) per page
      name: 'sinter-lean:classic',
      apply: 'build',
      enforce: 'post',
      // the shared runtime: the core and what it imports in one chunk of its own, which becomes one classic script every
      // page loads (cached across pages: a visitor's later pages load only their own code), the optional parts staying in
      // each page's script; and the navigation modules: one chunk of their own, `sn-nav`, which becomes the navigation
      // script (neither in a build of one page, `ONE`: its runtime is in the page's script)
      config: () => ({ build: { modulePreload: false, rolldownOptions: { output: { codeSplitting: { groups: [
        { name: 'sn-rt', priority: 2, test: (id) => !ONE && (inShared(id) || EVERY.has(id)) },
        { name: 'sn-nav', priority: 1, test: (id) => lateNav() && inNav(id) },
      ] } } } } }),
      // (`build.sourcemap`: the scripts' maps)
      configResolved(c) { MAPS = !!c.build.sourcemap; },
      async writeBundle(out, bundle) {
        const dir = out.dir, req = createRequire(path.join(process.cwd(), 'package.json'));
        // (the app's rolldown, else the one its Vite brings, else sinter's)
        const from = (r, id) => { try { return r.resolve(id); } catch { return null; } };
        const viteAt = from(req, 'vite/package.json');
        const at = from(req, 'rolldown') ?? (viteAt && from(createRequire(viteAt), 'rolldown'));
        // (a literal specifier: a Vite config that bundles this file resolves it from here)
        const { rolldown } = at ? await import(at) : await import('rolldown');
        const crypto = await import('node:crypto');
        const used = new Set();
        const chunks = Object.values(bundle).filter((c) => c.type == 'chunk');
        /**
         * a page (`f`, its HTML file): its HTML, its module script tag (`m`, its `src`), its entry chunk (`ch`, its file
         * `entry`), the module scripts it loads (`scripts`), whether sinter's page module is one (`ours`), whether the
         * app's own leave code to run (`theirs`)
         */
        const pageOf = (f) => {
          const html = fs.readFileSync(path.join(dir, f), 'utf8');
          const m = /<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>\s*/.exec(html);
          if (!m) return { html };
          const src = m[1], entry = path.join(dir, src.replace(/^(\.\/|\/)/, '').replace(/^.*?assets\//, 'assets/'));
          // the page's module scripts: sinter's page module, the app's own (`<script type="module">` in the page)
          const ch = chunks.find((c) => c.isEntry && path.join(dir, c.fileName) == entry);
          const scripts = ch?.facadeModuleId ? this.getModuleInfo(ch.facadeModuleId)?.importedIds ?? [] : [];
          const ours = scripts.some((i) => /@sinter\/.*\.html\.js$/.test(i));
          // the app's own scripts hold code that may read the document (a module script runs once it is parsed): the page's
          // script is `defer`. Scripts that only import stylesheets (Vite takes the CSS out) leave none, and do not count
          const theirs = ownCode.call(this, bundle, scripts.filter((i) => !/@sinter\//.test(i) && /\.[cm]?[jt]sx?$|html-proxy/.test(i.replace(/\?(?!html-proxy).*$/, ''))), scripts.filter((i) => /@sinter\//.test(i)));
          return { html, m, src, entry, ch, scripts, ours, theirs };
        };
        // the first frame (ff.ts): decided first, the runtime's flags follow (a page with one keeps the hand-over and the
        // early-click hold)
        const ffs = ffOn() ? await firstFrames.call(this, { bundle, chunks, dir, rolldown, crypto, ffOf, pageOf, flagsOfBuild, appOfBuild }) : new Map();
        // the shared runtime: its chunk as a classic script that puts its exports on `__snrt` (the flags every page
        // has: what no page uses stays out of it too)
        let shared = null, sharedTag = '', rtCode = null;
        // sinter's `compileHints`: its entry chunks start with the hint that their functions run on load (compiled at
        // once, not when first called); the scripts made of them keep it (not the lazy ones, loaded when asked for)
        const hint = Object.values(bundle).some((c) => c.type == 'chunk' && c.isEntry && c.code.startsWith(HINT)) ? HINT : '';
        const rtChunk = !ONE && Object.values(bundle).find((c) => c.type == 'chunk' && c.name == 'sn-rt');
        const sharedDefine = { 'import.meta.url': 'document.baseURI', 'globalThis.__snNo_env': 'true' };
        if (rtChunk) {
          // (the flags every page has: what no page uses stays out of the shared scripts too)
          const all = flagsOfBuild();
          shared = path.join(dir, rtChunk.fileName);
          for (const k of ['tokens', 'apis', 'retry']) if (!appOfBuild(k)) sharedDefine['globalThis.__snNo_' + k] = 'true';
          for (const k of all[0] ?? []) if (all.every((f) => f.includes(k))) sharedDefine['globalThis.__snNo_' + k] = 'true';
          // (a 401 clears the page-load cache: off only where no page of the build caches)
          if (all.length && all.every((f) => f.includes('cache'))) sharedDefine['globalThis.__snNo_acache'] = 'true';
        }
        // (the rest false: on, and not read at run time)
        flags(sharedDefine);
        // the navigation script (rt-navs.js and what only it imports): the `sn-nav` chunk as a classic script of its own
        // that puts its exports on `__snnav`, which a page loads with `__snLd` once it has rendered (rt.js `navs`)
        const navChunk = rtChunk && Object.values(bundle).find((c) => c.type == 'chunk' && c.name == 'sn-nav');
        const navFile = navChunk && path.join(dir, navChunk.fileName);
        // sinter's swap-run (what a swap does, past its stub): a classic script of its own, loaded on the first
        // navigation that swaps, as sinter's own build loads it then; the script that imports it (the navigation
        // script, else the shared one) loads it
        let swapLazy = null;
        // (what the scripts that read the shared runtime read of it: what it exports, below)
        const reads = rtChunk ? new Set() : null;
        if (rtChunk) {
          const swapChunk = Object.values(bundle).find((c) => c.type == 'chunk' && /[\\/](dist|src)[\\/](lean[\\/])?swap-run\.[jt]s$/.test(c.facadeModuleId ?? ''));
          if (swapChunk) {
            const g = (id) => (path.resolve(id) == shared ? '__snrt' : '__snnav');
            const b = await rolldown({ input: path.join(dir, swapChunk.fileName), logLevel: 'silent', treeshake: KEEP_EFFECTS, transform: { define: sharedDefine }, external: (id) => path.resolve(id) == shared || (navFile && path.resolve(id) == navFile) });
            await rtReads(b, shared, reads);
            const { output } = await b.generate({ format: 'iife', generatedCode: { symbols: false }, name: '__snswap', codeSplitting: false, minify: !process.env.LEAN_NOMIN, globals: g });
            await b.close();
            const code = await squeeze(output[0].code);
            const name = 'sn-swap-c-' + crypto.createHash('sha256').update(code).digest('base64url').slice(0, 8) + '.js';
            fs.writeFileSync(path.join(dir, 'assets', name), code);
            // (by the lazy scripts' loader, `__snLd`: the script that loads it, the navigation script, is one the shared
            // runtime loads with it, else the runtime itself, which then holds it)
            swapLazy = { from: path.basename(swapChunk.fileName), code: `__snLd(${JSON.stringify([name, '__snswap', []])})` };
          }
        }
        const swapPlugin = (file) => (swapLazy ? [{ name: 'sn-lazy-swap', transform(code, id) { if (path.resolve(id) == file) return code.replace(new RegExp(`import\\((["'\\x60])\\./${swapLazy.from.replace(/[.$]/g, '\\$&')}\\1\\)`, 'g'), swapLazy.code); } }] : []);
        let nav = null;
        if (navChunk) {
          const b = await rolldown({ input: navFile, logLevel: 'silent', treeshake: KEEP_EFFECTS, transform: { define: sharedDefine }, external: (id) => path.resolve(id) == shared, plugins: [...swapPlugin(navFile), ...(MAPS ? [INPUT_MAPS] : [])] });
          await rtReads(b, shared, reads);
          const { output } = await b.generate({ format: 'iife', generatedCode: { symbols: false }, name: '__snnav', codeSplitting: false, minify: !process.env.LEAN_NOMIN, globals: () => '__snrt', sourcemap: MAPS || !!process.env.LEAN_MAP });
          await b.close();
          const fin = await finish(output[0].code, output[0]);
          const name = 'sn-nav-c-' + crypto.createHash('sha256').update(fin.code).digest('base64url').slice(0, 8) + '.js';
          writeScript(dir, name, fin);
          nav = { file: navFile, load: `[${JSON.stringify(name)},"__snnav",[]]` };
        }
        // what the pages and the shared runtime import dynamically (a lazy package's helpers, a component's script,
        // rt-act.js): a classic script each, loaded when asked for (`import()` becomes a script element: `__snLd`),
        // not in the script that asks. It reads what it imports of the page's chunk from the page's global (`__snp…`),
        // the runtime from `__snrt`, the navigation script from `__snnav`
        const lazy = await lazyScripts(bundle, dir, rolldown, crypto, shared, sharedDefine, nav, reads);
        // what the pages import dynamically (a lazy package's helpers, a component's script): a classic script each,
        // loaded when the page asks (`import()` becomes a script element: `__snLd`), not in the page's script. It
        // reads what it imports of the page's chunk from the page's global (`__snp…`), the runtime from `__snrt`
        const keep = new Set();
        const holdTag: string[] = [];
        // (what each page's script is written by, once the shared runtime is: whether a page loads a lazy script decides
        // whether the runtime holds the loader)
        const jobs = [];
        const multi = Object.keys(bundle).filter((f) => f.endsWith('.html')).length > 1;
        for (const f of Object.keys(bundle).filter((f) => f.endsWith('.html'))) {
          const file = path.join(dir, f);
          let { html, m, src, entry, ch, ours, theirs } = pageOf(f);
          if (!m) continue;
          const ff = ffs.get(f);
          if (ff?.dict) keep.add(path.relative(dir, ff.dict).split(path.sep).join('/'));
          // (only the app's: its module, as it is, and what it imports)
          if (ch && !ours) { const k = (f) => { if (!keep.has(f)) { keep.add(f); for (const i of [...bundle[f]?.imports ?? [], ...bundle[f]?.dynamicImports ?? []]) k(i); } }; k(ch.fileName); continue; }
          const define = { 'import.meta.url': 'document.baseURI' };
          if (process.env.LEAN_DEBUG) console.log("flags", f, [...FLAGS.keys()]);
          // (the testing module's environment: never in a built page)
          define['globalThis.__snNo_env'] = 'true';
          for (const k of ['tokens', 'apis', 'retry']) if (!appOfBuild(k)) define['globalThis.__snNo_' + k] = 'true';
          for (const k of ofPage(FLAGS, f) ?? []) define['globalThis.__snNo_' + k] = 'true';
          if (flagsOfBuild().every((k) => k.includes('cache'))) define['globalThis.__snNo_acache'] = 'true';
          // (no shared runtime: no swap, which runs the next page's script in the document, swap-run.ts; the app's config and
          // early modules run once without their guard, `once`)
          if (!shared) define['globalThis.__snNo_again'] = 'true';
          // the page's script holds the runtime and comes after the markup has painted: the hold of early clicks and
          // submits is a script of its own before the body (./hold.ts), which the runtime takes over from
          // (`theirs`: the page's script is `defer`, behind the app's own, whatever the head)
          const holds = !shared && !ff && (theirs || options.head == 'async') && !(ofPage(FLAGS, f) ?? []).includes('early');
          if (holds) {
            define['globalThis.__snNo_ownhold'] = 'true';
            // (one script for each answer to `eclick`, a page's: whether a click in its markup is held)
            const ec = (ofPage(FLAGS, f) ?? []).includes('eclick');
            if (!holdTag[+ec]) {
              const hb = await rolldown({ input: HOLD, logLevel: 'silent', transform: { define: { 'globalThis.__snNo_eclick': String(ec) } } });
              const { output: ho } = await hb.generate({ format: 'iife', generatedCode: { symbols: false }, codeSplitting: false, minify: !process.env.LEAN_NOMIN });
              await hb.close();
              const hc = await squeeze(ho[0].code);
              holdTag[+ec] = 'sn-hold-c-' + crypto.createHash('sha256').update(hc).digest('base64url').slice(0, 8) + '.js';
              fs.writeFileSync(path.join(dir, 'assets', holdTag[+ec]), hc);
            }
          }
          flags(define);
          const lz = await lazy.forPage(entry, define);
          // (with a first frame that loads the page's dictionary file: that file, not a copy in the page's script)
          const b = await rolldown({ input: entry, logLevel: 'silent', treeshake: KEEP_EFFECTS, transform: { define }, plugins: [...lz.plugins, ...(MAPS ? [INPUT_MAPS] : [])], ...((shared || ff?.dict) && { external: (id) => path.resolve(id) == shared || path.resolve(id) == ff?.dict }) });
          // (LEAN_MAP=1, with `vite build --sourcemap`: a map of the page's script, for bench/bytes)
          // (named when a lazy script reads its exports)
          const pg = lazy.pages.get(path.resolve(entry));
          await rtReads(b, shared, reads);
          const { output } = await b.generate({ format: 'iife', generatedCode: { symbols: false }, ...(pg && { name: pg }), codeSplitting: false, minify: !process.env.LEAN_NOMIN, sourcemap: MAPS || !!process.env.LEAN_MAP, ...(shared && { globals: () => '__snrt' }) });
          await b.close();
          // `data-sn-preload`: a lazy chunk's classic script and those it loads first, leaves first; preloaded by the page's
          // script once the page has loaded (in the head they took bandwidth from the page's script: measured on Caley mail
          // over HTTP/2, OpenPGP's 130 KB held the page's text ~170 ms)
          const pre = [];
          html = html.replace(/<link rel="modulepreload"[^>]*\shref="([^"]+)"[^>]*>\s*/g, (t, h) => {
            const v = lz.map.get('assets/' + path.basename(h));
            if (!v) return t;
            // (a file, without the page's tag its load adds)
            const walk = (x) => { x[2].forEach(walk); const u = x[0].replace(/#.*/, ''); if (!pre.includes(u)) pre.push(u); };
            walk(JSON.parse(v));
            return '';
          });
          // (written once the shared runtime is, below: its name is in the page's tags)
          jobs.push({ ld: lazy.used(output[0].code), run: async () => {
          // web fonts after `load` (fonts.afterLoad: the build moved the page's swap faces to `<noscript data-sn-fonts>`)
          // (in the early-requests script where the page has one: what links the fonts' stylesheet then comes from a small
          // script at the head's start, not the page's script, as on main's head script; it still waits for `load`. A
          // simulated load (Lighthouse's Lantern) chained the stylesheet and its faces behind the whole deferred page script)
          const early = ofPage(EARLY, f), fonts = html.includes('data-sn-fonts') ? fontsCode(html) : '';
          // (transitions between the build's pages: a build of one page has none to go to; with the shared runtime, in it)
          const built = hint + (!shared && multi ? VT : '') + (early ? '' : fonts) + (pre.length ? AFTER_LOAD.replace('[]', () => JSON.stringify(pre)) : '') + (lazy.used(output[0].code) && !shared ? LOADER : '') + output[0].code;
          const fin = await finish(built, output[0]), code = fin.code;
          const name = path.basename(entry).replace(/-[\w-]{8}\.js$/, '') + '-c-' + crypto.createHash('sha256').update(code).digest('base64url').slice(0, 8) + '.js';
          writeScript(dir, name, fin);
          if (ch) options.sized?.(ch.fileName, code, rtCode);
          // the values the build worked out that the page's code reads (`$d(n)`, in the body's end as sinter writes them):
          // before the page's script, which makes its states with them before the parser reaches the body
          // (read before the second minifier, which may write the call another way)
          const ids = new Set([...built.matchAll(/\$d\((\d+)\)/g)].map((x) => x[1]));
          let data = '';
          // (and the head's, the data a server fills and computed values: there before the page's script reads them)
          const headEnd = html.indexOf('</head>');
          html = html.replace(/<script type="application\/json" data-sn="(\d+)">[\s\S]*?<\/script>/g, (t, id, at) => (ids.has(id) || at < headEnd ? ((data += t), '') : t));
          // (the scripts are in `assets/` itself, a page in a folder's as well: `src` up to it)
          const at0 = src.replace(/^((?:.*?\/)?assets\/).*$/, '$1'), to = at0 == src ? src.replace(/[^/]+$/, '') : at0;
          // (`async` alone is a low-priority fetch, behind the page's images: measured on Caley over HTTP/2, high saves
          // 100-400 ms until the page's text is shown)
          // (a first-frame page: both `defer`, the first frame drawn before them)
          const late = ff ? FF_LATE : '';
          const tag = data + (sharedTag && `<script src="${to + sharedTag}"${late} data-sn-rt></script>`) + (holds ? `<script src="${to + holdTag[+(ofPage(FLAGS, f) ?? []).includes('eclick')]}" data-sn-hold></script>` : '') + `<script src="${to + name}"${ff ? late : theirs ? ' defer' : options.head == 'async' ? ' async fetchpriority="high"' : ''} data-sn-page></script>`;
          html = html.replace(m[0], '').replace(/<link rel="modulepreload"[^>]*>\s*/g, '')
          // before the stylesheets: its requests start at once, and a stylesheet before it would hold it
          // (not one in a `<noscript>`: the fonts' stylesheet for a visitor without scripts)
          const at = options.head == 'async' ? -1 : html.replace(/<noscript\b[\s\S]*?<\/noscript>/gi, (m) => ' '.repeat(m.length)).search(/<link rel="stylesheet"/);
          html = at >= 0 && at < html.indexOf('</head>') ? html.slice(0, at) + tag + html.slice(at) : html.replace('</head>', tag + '</head>');
          // the first-frame scripts: before the stylesheets (a script after one waits for it), holding the parser
          if (ff) {
            const tags = ff.files.map((n) => `<script src="${to + n}"></script>`).join(''), css = html.replace(/<noscript\b[\s\S]*?<\/noscript>/gi, (x) => ' '.repeat(x.length)).search(/<link rel="stylesheet"/);
            html = css >= 0 && css < html.indexOf('</head>') ? html.slice(0, css) + tags + html.slice(css) : html.replace(tag, tags + tag);
          }
          // the early-requests script: first in the head (after its `<meta charset>`), so its requests leave while the
          // page's scripts download
          if (early) {
            const ec = await squeeze(earlyScript(early) + fonts), en = path.basename(entry).replace(/-[\w-]{8}\.js$/, '') + '-er-' + crypto.createHash('sha256').update(ec).digest('base64url').slice(0, 8) + '.js';
            fs.writeFileSync(path.join(dir, 'assets', en), ec);
            // (nothing before the charset declaration, wherever it is in the head: a browser looks for it in the first 1,024 bytes)
            const h0 = /<head\b[^>]*>/i.exec(html), end = html.indexOf('</head>');
            const cs = h0 && /<meta\s[^>]*(charset|http-equiv\s*=\s*["']?content-type)[^>]*>/i.exec(html.slice(h0.index, end));
            const ea = h0 ? (cs ? h0.index + cs.index + cs[0].length : h0.index + h0[0].length) : -1;
            if (ea >= 0) html = html.slice(0, ea) + `<script src="${to + en}"></script>` + html.slice(ea);
          }
          // (a page whose script, or first frame, binds its roots as the parser passes them: its templates before the body)
          if (!theirs) html = templatesFirst(html);
          fs.writeFileSync(file, html);
          used.add(entry);
          } });
        }
        if (rtChunk) {
          const define = sharedDefine;
          const plugins = [lazy.plugin, ...swapPlugin(shared)];
          // (exporting what the build's other scripts read of it, no more: a module of those exports in place of its chunk
          // as the entry; what only the chunks of the first-frame module read is in the first-frame script itself)
          const ENTRY = '\0sn-rt-entry';
          const entry = { name: 'sn-rt-entry', resolveId: (id) => (id == ENTRY ? id : null), load: (id) => (id == ENTRY ? `export { ${[...reads].map((n) => (/^[\w$]+$/.test(n) ? n : JSON.stringify(n))).join(', ')} } from ${JSON.stringify(shared)};` : null) };
          const b = await rolldown({ input: reads.has('*') ? shared : ENTRY, logLevel: 'silent', treeshake: KEEP_EFFECTS, transform: { define }, plugins: [entry, ...plugins, ...(MAPS ? [INPUT_MAPS] : [])] });
          const { output } = await b.generate({ format: 'iife', name: '__snrt', generatedCode: { symbols: false }, codeSplitting: false, minify: !process.env.LEAN_NOMIN, sourcemap: MAPS || !!process.env.LEAN_MAP });
          await b.close();
          // (the lazy scripts' loader: here where the runtime or a page's script loads one, not in each page's script; the runtime
          // runs before the page's script in every loading mode, and its `var` is a global the page's script reads)
          // (and the opt-in to transitions between the build's pages: once per document, not again with each page's script a
          // swap runs)
          const fin = await finish(hint + (multi ? VT : '') + (lazy.used(output[0].code) || jobs.some((j) => j.ld) ? LOADER : '') + output[0].code, output[0]);
          rtCode = fin.code;
          const name = 'sn-rt-c-' + crypto.createHash('sha256').update(rtCode).digest('base64url').slice(0, 8) + '.js';
          writeScript(dir, name, fin);
          // (its tag next to the page's script: the build's `base`, whatever it is)
          sharedTag = name;
        }
        for (const j of jobs) await j.run();
        // the ES chunks the pages were made of are not loaded any more
        if (options.keepModules !== true && !process.env.LEAN_MAP) for (const [f, c] of Object.entries(bundle)) if (c.type == 'chunk' && !keep.has(f)) { fs.rmSync(path.join(dir, f), { force: true }); fs.rmSync(path.join(dir, f + '.map'), { force: true }); }
      },
    },
  ];
}

/**
 * The page's templates (`<template id="sn-t-N">`, which the compiler writes at the end of the `<body>`) moved to the end
 * of the `<head>`, in their order, on a page whose script or first frame (ff.ts) binds each root as the parser passes it
 * (not a page script that is `defer` without a first frame): a root binds only once the templates it renders are there, so with them at the end of the body a root the
 * parser had passed waited for them while the browser painted what follows it, and its branch then pushed that down
 * (Caley mail's search field on a repeat visit, the list below it 40 px down: CLS 0.046, lean-direct.md §8zd; RealWorld's
 * navbar, signed in, on a first-frame page: §8zl). Left as
 * it is where anything but templates follows the first of them in the body.
 */
export function templatesFirst(html) {
  const head = html.indexOf('</head>'), end = html.lastIndexOf('</body>');
  if (head < 0 || end < head) return html;
  const re = /<template id="sn-t-\d+"/g;
  re.lastIndex = head;
  const first = re.exec(html);
  if (!first || first.index > end) return html;
  const moved = [];
  let at = first.index;
  for (;;) {
    while (at < end && /\s/.test(html[at])) at++;
    if (!html.startsWith('<template id="sn-t-', at)) break;
    // to its own `</template>`: a template its content holds counts
    const tag = /<template\b|<\/template\s*>/gi;
    tag.lastIndex = at + 1;
    let depth = 1, stop = -1;
    for (let m = tag.exec(html); m; m = tag.exec(html)) {
      depth += m[0][1] === '/' ? -1 : 1;
      if (!depth) { stop = m.index + m[0].length; break; }
    }
    if (stop < 0 || stop > end) return html;
    moved.push(html.slice(at, stop));
    at = stop;
  }
  if (html.slice(at, end).trim()) return html;
  return html.slice(0, head) + moved.join('') + html.slice(head, first.index) + html.slice(at);
}

/**
 * a module run once per document (`key`, a mark on `SN`): its imports as they are, the rest only where the mark is not
 * set; not one that exports (what it exports would be gone)
 */
function once(code, ast, key) {
  if (ast.body.some((st) => /^Export/.test(st.type))) return;
  let head = '', body = '';
  for (const st of ast.body) (st.type == 'ImportDeclaration' ? (head += code.slice(st.start, st.end) + '\n') : (body += code.slice(st.start, st.end) + '\n'));
  // (`__snNo_again`: a build in which no script runs a page's script a second time in a document, one without the
  // shared runtime, which a swap needs: the module as it is)
  return { code: `${head}if (globalThis.__snNo_again || !${SN}.${key}) {\nglobalThis.__snNo_again || (${SN}.${key} = 1);\n${body}}\n`, map: null };
}

/**
 * a script's URL as a Trusted Types sink takes it (`require-trusted-types-for 'script'`): through the policy `sinter`,
 * which takes only URLs under the directory of sinter's scripts (the scripts the build wrote); a plain string where the
 * browser has no Trusted Types. A `trusted-types` directive lists `sinter` (docs/security.md)
 */
const TT = "(function(u){var t=globalThis.trustedTypes;if(typeof t?.createPolicy!='function')return u;var b=new URL('.',document.querySelector('script[data-sn-rt],script[data-sn-page]').src).href;var p=" + SN + ".tt??=t.createPolicy('sinter',{createScriptURL:function(v){if(v.indexOf(b))throw Error('sinter: not a script of this build: '+v);return v}});return p.createScriptURL(u)})";

/** cross-document view transitions between the site's pages: a constructed sheet (a `style-src` policy allows it, an inline `<style>` not) */
const VT = "try{let s=new CSSStyleSheet;s.replaceSync('@view-transition{navigation:auto}');document.adoptedStyleSheets=[...document.adoptedStyleSheets,s]}catch(e){}\n";
/**
 * loads a lazy script once (and first the lazy scripts it imports): its global's value. `x`: [file, global, deps], the file
 * next to the script that defined the loader (the shared runtime, else the page's script: the same folder)
 * (under a nonce policy, with the document's nonce)
 */
const LOADER = "globalThis.__snLd||(globalThis.__snLdB=document.currentScript.src);var __snLd=globalThis.__snLd??=function(x){var c=__snLd.c??={},b=globalThis.__snLdB;return c[x[0]]??=Promise.all(x[2].map(__snLd)).then(function(){return new Promise(function(ok,no){var s=document.createElement('script'),n=document.querySelector('meta[name=csp-nonce]');s.src=__snLd.u(new URL(x[0],b).href);if(n)s.nonce=n.content;s.onload=function(){ok(globalThis[x[1]])};s.onerror=function(){delete c[x[0]];no(Object.assign(Error('sinter: '+x[0]+' did not load'),{url:s.src}))};document.head.append(s)})})};__snLd.u??=" + TT + ";\n";

/**
 * The chunks the pages import dynamically, each built as a classic script (leaves first). One whose static imports
 * are not all the shared runtime, other such chunks or the one page chunk that imports it stays in the page's script.
 * Returns the plugin that turns their `import()`s into loads, which page chunks expose a global, and whether code loads one.
 */
/**
 * whether the modules the app's own page scripts (`ids`) reach, and the page module (`page`) does not, leave code in
 * the bundle: a module whose rendered code is empty (a stylesheet's import, a module of CSS imports) has none
 */
function ownCode(bundle, ids, page) {
  if (!ids.length) return false;
  const reach = (from) => {
    const seen = new Set();
    const go = (id) => { if (seen.has(id)) return; seen.add(id); for (const i of this.getModuleInfo(id)?.importedIds ?? []) go(i); };
    for (const id of from) go(id);
    return seen;
  };
  const sinters = reach(page), size = new Map();
  for (const c of Object.values(bundle)) if (c.type == 'chunk') for (const [id, m] of Object.entries(c.modules ?? {})) size.set(id, (size.get(id) ?? 0) + (m.renderedLength ?? 0));
  for (const id of reach(ids)) if (!sinters.has(id) && !/\.(css|scss|sass|less|styl)(\?|$)/.test(id) && (size.get(id) ?? 0) > 0) return true;
  return false;
}

/**
 * The first frame (ff.ts; docs/spec.md, "The first frame"): which pages get a first-frame script, and its files. A
 * page gets one where its generator made it a first-frame module (generate.ts `ffModule`: no data its script must
 * request for the first render, something to draw), it has no module script of its own that leaves code to run, its
 * tables do not read the shared runtime (an app module of its helpers importing it), and its tables are worth it: at
 * most FF_CAP of the scripts they take off the first paint's path (gzip). Writes the shared first-frame script once
 * (`sn-ff-c-<hash>.js`, `__snff`, made of its source: its chunk imports what the runtime's holds) and each such page's
 * tables (`<page>-ff-<hash>.js`, after the page's dictionary file where the tables read messages and the page has
 * one, which its script then does not copy); the page's runtime flags keep the hand-over and the early-click hold.
 * By page (its HTML file): `{ files, dict }`
 */
async function firstFrames({ bundle, chunks, dir, rolldown, crypto, ffOf, pageOf, flagsOfBuild, appOfBuild }) {
  const out = new Map();
  const ffChunk = chunks.find((c) => c.name == 'sn-ff'), rtc = chunks.find((c) => c.name == 'sn-rt');
  if (!ffChunk) return out;
  const ffFile = path.join(dir, ffChunk.fileName), { gzipSync } = await import('node:zlib');
  const gz = (s) => gzipSync(s, { level: 9 }).length;
  const by = new Map(chunks.map((c) => [c.fileName, c]));
  // (what a chunk imports, down to the first-frame script's chunk: that is the shared first-frame script)
  const closure = (f, seen = new Set()) => { if (!seen.has(f) && f != ffChunk.fileName) { seen.add(f); for (const i of by.get(f)?.imports ?? []) closure(i, seen); } return seen; };
  const rtSize = rtc ? gz(rtc.code) : 0;
  let shared = null;
  const reads = new Set();
  for (const f of Object.keys(bundle).filter((f) => f.endsWith('.html'))) {
    const { ch, scripts = [], ours, theirs } = pageOf(f);
    if (!ch || !ours) continue;
    const pf = scripts.find((i) => /@sinter\/.*\.html\.js$/.test(i))?.replace(/^.*@sinter\//, '').replace(/\.js$/, '');
    const o = pf && ffOf.get(pf), fch = o?.id && chunks.find((c) => c.facadeModuleId == o.id);
    const none = (why) => process.env.LEAN_DEBUG && console.log('first frame', f, 'none:', why);
    if (!fch) { none(o?.why ?? 'no first-frame module'); continue; }
    if (theirs) { none('module scripts of its own'); continue; }
    if (rtc && closure(fch.fileName).has(rtc.fileName)) { none('its tables read the runtime'); continue; }
    const b = await rolldown({ input: path.join(dir, fch.fileName), logLevel: 'silent', treeshake: KEEP_EFFECTS, transform: { define: flags({ 'import.meta.url': 'document.baseURI' }) }, external: (id) => path.resolve(id) == ffFile });
    // (what the tables read of the shared first-frame script, its only import: what that script exports)
    const { output: es } = await b.generate({ format: 'es', codeSplitting: false }), mine = new Set();
    for (const st of acorn.parse(es[0].code, { ecmaVersion: 'latest', sourceType: 'module' }).body) {
      if (st.type == 'ImportDeclaration') for (const sp of st.specifiers) mine.add(sp.type == 'ImportSpecifier' ? sp.imported.name ?? sp.imported.value : '*');
      else if (/^Export(All|Named)Declaration$/.test(st.type) && st.source) mine.add('*');
    }
    const { output } = await b.generate({ format: 'iife', generatedCode: { symbols: false }, codeSplitting: false, minify: !process.env.LEAN_NOMIN, globals: () => '__snff' });
    await b.close();
    const tablesCode = await squeeze(output[0].code);
    // (the page's dictionary file, the first import of its entry chunk, a block of code alone: the messages its helpers call)
    const dm = output[0].code.includes('sinter.i18n') && /import\s*["']\.\/([^"']*-m-[\w-]{8}\.js)["']/.exec(ch.code);
    const dict = dm ? path.join(path.dirname(path.join(dir, ch.fileName)), dm[1]) : null;
    if (dict && !/^\s*\{[\s\S]*\}\s*(\/\/# sourceMappingURL=\S*\s*)?$/.test(fs.readFileSync(dict, 'utf8'))) { none('its dictionary file is not a script'); continue; }
    // worth it: the tables (and the dictionary, which the page's script then does not hold) against what they take off
    // the first paint's path, the shared runtime and the page's own chunks
    const own = [...closure(ch.fileName)].filter((i) => i != rtc?.fileName && by.get(i)?.name != 'sn-nav' && path.join(dir, i) != dict);
    const tables = gz(output[0].code), page = own.reduce((n, i) => n + gz(by.get(i).code), 0);
    if (tables > FF_CAP * (rtSize + page)) { none(`its tables ${tables} B gzip, over ${FF_CAP} of ${rtSize + page}`); continue; }
    // (the shared first-frame script: after the loop, exporting what the tables read)
    const name = path.basename(ch.fileName).replace(/-[\w-]{8}\.js$/, '') + '-ff-' + crypto.createHash('sha256').update(tablesCode).digest('base64url').slice(0, 8) + '.js';
    fs.writeFileSync(path.join(dir, 'assets', name), tablesCode);
    const at = (p) => path.relative(path.join(dir, 'assets'), p).split(path.sep).join('/');
    out.set(f, { files: [null, ...(dict ? [at(dict)] : []), name], dict });
    for (const n of mine) reads.add(n);
    FLAGS.set(pf, (FLAGS.get(pf) ?? []).filter((k) => k != 'ff' && k != 'early' && k != 'eclick'));
    if (process.env.LEAN_DEBUG) console.log('first frame', f, name, tables, 'B gzip, of', rtSize + page, dict ? 'with ' + at(dict) : '');
  }
  // the shared first-frame script, once the tables are made
  if (out.size) {
    // (what no page of the build has stays out of it: a token's check, the page-load cache's entry)
    const all = flagsOfBuild(), define = {};
    if (!appOfBuild('tokens')) define['globalThis.__snNo_tokens'] = 'true';
    if (all.length && all.every((k) => k.includes('cache'))) define['globalThis.__snNo_cache'] = 'true';
    // (what it drew, for the check against the page's first render, ff-check.ts: only in a build for it)
    define['globalThis.__snFFCheck'] = process.env.SINTER_FF_CHECK ? 'true' : 'false';
    // (exporting what the build's tables read, no other binder: a module of those exports in place of ff.ts as the entry)
    const ENTRY = '\0sn-ff-entry';
    const entry = { name: 'sn-ff-entry', resolveId: (id) => (id == ENTRY ? id : null), load: (id) => (id == ENTRY ? `export { ${[...reads].join(', ')} } from ${JSON.stringify(FFRT)};` : null) };
    const s = await rolldown({ input: reads.has('*') ? FFRT : ENTRY, logLevel: 'silent', treeshake: KEEP_EFFECTS, transform: { define: flags(define) }, plugins: [entry] });
    const { output: so } = await s.generate({ format: 'iife', generatedCode: { symbols: false }, name: '__snff', codeSplitting: false, minify: !process.env.LEAN_NOMIN });
    await s.close();
    const sc = await squeeze(so[0].code);
    shared = 'sn-ff-c-' + crypto.createHash('sha256').update(sc).digest('base64url').slice(0, 8) + '.js';
    fs.writeFileSync(path.join(dir, 'assets', shared), sc);
    for (const v of out.values()) v.files[0] = shared;
  }
  return out;
}

async function lazyScripts(bundle, dir, rolldown, crypto, shared, define, nav, rtRead) {
  const chunks = Object.values(bundle).filter((c) => c.type == 'chunk' && !isFF(c) && c.name != 'sn-ff');
  const by = new Map(chunks.map((c) => [c.fileName, c]));
  // (the navigation script, `nav`: built already, read from its global as the shared runtime is)
  const isNav = (f) => !!nav && path.join(dir, f) == nav.file;
  const isShared = (f) => (shared && path.join(dir, f) == shared) || isNav(f);
  const swapRun = (c) => /[\\/](dist|src)[\\/](lean[\\/])?swap-run\.[jt]s$/.test(c.facadeModuleId ?? '');
  const importers = (f) => chunks.filter((c) => c.dynamicImports.includes(f) || c.imports.includes(f));
  const cand = new Set(chunks.filter((c) => !swapRun(c) && !isShared(c.fileName) && chunks.some((p) => p.dynamicImports.includes(c.fileName))).map((c) => c.fileName));
  const pageOf = new Map(); // lazy chunk: the page chunk it reads
  // a chunk the pages share: each page's script that holds it puts what the lazy
  // chunks import of it on a global (`__snc…`); a lazy chunk may read one that each of its importers holds
  const closure = (f, seen = new Set()) => { if (!seen.has(f)) { seen.add(f); for (const i of by.get(f)?.imports ?? []) closure(i, seen); } return seen; };
  const names = (c, i) => {
    let ast;
    try { ast = acorn.parse(c.code, { ecmaVersion: 'latest', sourceType: 'module' }); } catch { return null; }
    const out = [];
    for (const st of ast.body) if (st.type == 'ImportDeclaration' && path.basename(st.source.value) == path.basename(i)) {
      for (const sp of st.specifiers) { if (sp.type != 'ImportSpecifier') return null; out.push(sp.imported.name ?? sp.imported.value); }
    }
    return out;
  };
  // a chunk only lazy chunks import, which no page's script holds (what two of them share, Vite splits out): a lazy
  // script too, loaded before the ones that import it (their `deps`)
  const held = new Set(chunks.filter((c) => c.isEntry).flatMap((c) => [...closure(c.fileName)]));
  const dynamic = (f) => chunks.some((p) => p.dynamicImports.includes(f));
  for (let changed = true; changed;) {
    changed = false;
    for (const c of chunks) {
      const f = c.fileName, imp = importers(f);
      if (cand.has(f) || c.isEntry || isShared(f) || swapRun(c) || held.has(f) || !imp.length || !imp.every((p) => cand.has(p.fileName))) continue;
      cand.add(f);
      changed = true;
    }
  }
  // (dropped until stable: an import that is none of these; a page chunk that is no page's entry; two pages' chunks; a
  // chunk only lazy chunks import, once one of them is dropped: that one's page holds it)
  for (let changed = true; changed;) {
    changed = false;
    for (const f of cand) {
      if (!dynamic(f) && !importers(f).every((p) => cand.has(p.fileName))) { cand.delete(f); changed = true; continue; }
      const c = by.get(f), pages = new Set();
      let ok = true;
      for (const i of c.imports) {
        if (isShared(i) || cand.has(i)) continue;
        if (by.get(i)?.isEntry) pages.add(i);
        // (a chunk pages share that a page's script does not hold: that page's build of this one includes it, below)
        else if (!names(c, i)) ok = false;
      }
      for (const i of c.imports) if (cand.has(i) && pageOf.get(i)) pages.add(pageOf.get(i));
      if (!ok || pages.size > 1) { if (process.env.LEAN_DEBUG) console.log('lazy dropped', f, ok ? 'pages ' + [...pages] : 'an import'); cand.delete(f); changed = true; continue; }
      if (pages.size) pageOf.set(f, [...pages][0]);
    }
  }
  const isCommon = (i) => !isShared(i) && !cand.has(i) && !by.get(i)?.isEntry;
  // a lazy chunk that reads a shared chunk, or a lazy one that does: built for each page, with its flags (what that
  // page's script holds of the shared chunk is what this page's build of it reads)
  const perPage = new Set();
  for (let changed = true; changed;) {
    changed = false;
    for (const f of cand) if (!perPage.has(f) && by.get(f).imports.some((i) => isCommon(i) || perPage.has(i))) { perPage.add(f); changed = true; }
  }
  const commonGlob = (f) => '__snc_' + path.basename(f, '.js').replace(/\W/g, '_');
  const glob = (f) => '__snl_' + path.basename(f, '.js').replace(/\W/g, '_');
  const pageGlob = (f) => '__snp_' + path.basename(f, '.js').replace(/\W/g, '_');
  // a page's tag (its entry's place among the build's entries, base 36): what its loads of the lazy scripts built for it add
  const entries = chunks.filter((c) => c.isEntry).map((c) => c.fileName).sort();
  const tag = (pg) => entries.indexOf(path.relative(dir, pg).split(path.sep).join('/')).toString(36);
  const order = [], seen = new Set();
  const visit = (f) => { if (seen.has(f)) return; seen.add(f); for (const i of [...by.get(f).imports, ...by.get(f).dynamicImports]) if (cand.has(i)) visit(i); order.push(f); };
  for (const f of cand) visit(f);
  // what each lazy chunk loads as: `[file, global, deps]` (`pg`: a page's own builds, over the others)
  const out = new Map(nav ? [[path.relative(dir, nav.file).split(path.sep).join('/'), nav.load]] : []);
  // (and the chunk's name where the loader names its file: the classic script's, without `./`, which `lazy` takes for no
  // URL: a failed load names its own, `__snLd`'s, and a script that threw is not a stale page)
  const rewriter = (map) => (code) => code.replace(/import\((["'`])\.\/([\w.-]+\.js)\1\)/g, (m, q, f) => (map.has('assets/' + f) ? `__snLd(${map.get('assets/' + f)})` : m))
    .replace(/(["'`])\.\/([\w.-]+\.js)\1/g, (m, q, f) => (map.has('assets/' + f) ? q + JSON.parse(map.get('assets/' + f))[0].replace(/#.*/, '') + q : m));
  const lazyPlugin = (map) => ({ name: 'sn-lazy-scripts', transform(code) { const c = map.size && code.includes('import(') ? rewriter(map)(code) : code; if (c != code) return { code: c, map: null }; } });
  const plugin = lazyPlugin(out);
  /** builds lazy chunk `f` as a classic script; `pg`: for that page (its define, its builds of the others); the names it reads of each shared chunk */
  const build = async (f, map, def, pg) => {
    const c = by.get(f), page = pageOf.get(f), deps = c.imports.filter((i) => cand.has(i));
    // a chunk the pages share, which this page's script holds: read from the global it puts it on; one it does not
    // hold is part of this build (a page whose closed dialogs alone use a module of another page's: its later module).
    // (Two lazy scripts of one page that both include it have a copy each)
    const holds = pg ? closure(path.relative(dir, pg)) : null;
    const common = (r) => { const rel = path.relative(dir, r); return isCommon(rel) && (!holds || holds.has(rel)); };
    const ext = (id) => { const r = path.resolve(id); return (shared && r == shared) || (nav && r == nav.file) || (page && r == path.join(dir, page)) || deps.some((d) => r == path.join(dir, d)) || common(r); };
    // (a page's build: what its page's script holds, and its lazy siblings built for the page, under the page's tag, `__snT`)
    const own = (n) => `globalThis[${JSON.stringify(n + '#')}+__snT]`;
    const g = (id) => { const r = path.resolve(id), rel = path.relative(dir, r); return shared && r == shared ? '__snrt' : nav && r == nav.file ? '__snnav' : page && r == path.join(dir, page) ? pageGlob(page) : common(r) ? (pg ? own(commonGlob(rel)) : commonGlob(rel)) : pg && perPage.has(rel) ? own(glob(rel)) : glob(rel); };
    const b = await rolldown({ input: path.join(dir, f), logLevel: 'silent', treeshake: KEEP_EFFECTS, transform: { define: def }, plugins: [lazyPlugin(map)], external: ext });
    // (its imports of the shared chunks, after the define: what the page's script puts on their globals)
    const reads = new Map();
    await rtReads(b, shared, rtRead);
    if (pg) {
      const { output: es } = await b.generate({ format: 'es', codeSplitting: false });
      for (const st of acorn.parse(es[0].code, { ecmaVersion: 'latest', sourceType: 'module' }).body) {
        if (st.type != 'ImportDeclaration') continue;
        const rel = path.relative(dir, path.resolve(path.dirname(path.join(dir, f)), st.source.value));
        if (isCommon(rel)) for (const sp of st.specifiers) (reads.get(rel) ?? reads.set(rel, new Set()).get(rel)).add(sp.imported.name ?? sp.imported.value);
      }
    }
    const { output } = await b.generate({ format: 'iife', generatedCode: { symbols: false }, name: glob(f), codeSplitting: false, minify: !process.env.LEAN_NOMIN, globals: g });
    await b.close();
    let iife = output[0].code;
    if (pg) {
      // a page's build: its tag is its URL's fragment (the loader's name for it); it reads what its page's script holds,
      // and its siblings, and puts its exports, under names that end in that tag, so that a load another page asked for
      // that arrives late (a swap) leaves this page's instances as they are
      // (rolldown's `var <global> = (function…`, minified or not; a chunk without exports has no global: it publishes nothing,
      // and its load is undefined, as before)
      const head = new RegExp('^\\s*var\\s+' + glob(f) + '\\s*=');
      iife = `(function(__snT){${iife.replace(head, own(glob(f)) + '=')}\n})(document.currentScript.src.split('#')[1]);\n`;
    }
    const code = await squeeze(iife);
    // (a page's build names no page, in its file or its global: the pages whose builds come out the same share one file.
    // Each page loads it under a name of its own, the file and `#` the page's tag: the loader keeps one instance per name,
    // so each page runs it once, over what its own script holds, and its lazy scripts that read it get that page's run)
    const name = path.basename(f).replace(/-[\w-]{8}\.js$/, '') + '-c-' + crypto.createHash('sha256').update(code).digest('base64url').slice(0, 8) + '.js';
    fs.writeFileSync(path.join(dir, 'assets', name), code);
    map.set(f, `[${JSON.stringify(pg ? name + '#' + tag(pg) : name)},${JSON.stringify(pg ? glob(f) + '#' + tag(pg) : glob(f))},[${deps.map((d) => map.get(d)).join(',')}]]`);
    return reads;
  };
  for (const f of order) if (!perPage.has(f)) await build(f, out, define);
  const pages = new Map([...new Set(pageOf.values())].map((p) => [path.join(dir, p), pageGlob(p)]));
  /**
   * a page's script (`entry`, its `define`): its builds of the lazy chunks that read the shared chunks it holds, and
   * the plugins its build takes: the loads of its lazy chunks, and what they read put on the shared chunks' globals
   */
  const forPage = async (entry, def) => {
    if (!perPage.size) return { plugins: [plugin], map: out };
    const has = closure(path.relative(dir, entry)), map = new Map(out), reads = new Map();
    // the lazy chunks this page can load: what its chunks import dynamically, and what those load in turn
    const reach = new Set();
    const add = (f) => { for (const i of [...by.get(f).imports, ...by.get(f).dynamicImports]) if (cand.has(i) && !reach.has(i)) { reach.add(i); add(i); } };
    for (const f of has) add(f);
    for (const f of order) if (perPage.has(f) && reach.has(f)) {
      for (const [c, ns] of await build(f, map, def, entry)) { if (!reads.has(c)) reads.set(c, new Set()); for (const n of ns) reads.get(c).add(n); }
    }
    const lines = [];
    let k = 0;
    for (const [c, ns] of reads) if (has.has(c) && ns.size) {
      const as = [...ns].map((n) => [n, '__snc' + k++]);
      lines.push(`import { ${as.map(([n, a]) => `${JSON.stringify(n)} as ${a}`).join(', ')} } from ${JSON.stringify('./' + path.basename(c))};`, `globalThis[${JSON.stringify(commonGlob(c) + '#' + tag(entry))}] = { ${as.map(([n, a]) => `${JSON.stringify(n)}: ${a}`).join(', ')} };`);
    }
    const expose = lines.length && { name: 'sn-lazy-expose', transform(code, id) { if (path.resolve(id) == path.resolve(entry)) return { code: code + '\n' + lines.join('\n'), map: null }; } };
    return { plugins: [lazyPlugin(map), ...(expose ? [expose] : [])], map };
  };
  return { plugin, pages, forPage, used: (code) => code.includes('__snLd(') };
}

/** the package's modules the shared runtime holds: the core (its imports come along) */
const DIST = path.dirname(path.dirname(RT));
// (with the core, the new page's side of a morph, which listens from the first render; the navigation modules are a
// group of their own, `inNav`)
const inShared = (id) => id.startsWith(DIST + path.sep) && (/[\\/]lean[\\/](rt|env|net|net-token|rt-reveal)\.[jt]s$/.test(id)
  || /[\\/](dist|src)[\\/]vt-types\.[jt]s$/.test(id));
/**
 * the navigation script's modules (with the core): sinter's navigation modules, which a page with swaps or `sn-navigate`
 * guards runs once it has rendered (rt.js `navs`) and which stay across a swap; the build has them only where a page
 * uses them
 */
const inNav = (id) => id.startsWith(DIST + path.sep)
  && (/[\\/]lean[\\/](rt-navs|rt-app|rt-nav|rt-ql|rt-vt|rt-swap|rt-morph)\.[jt]s$/.test(id)
  || /[\\/](dist|src)[\\/](swap|links|transition|query-links|navigate)\.[jt]s$/.test(id));

let MAPS = false;
/** `build.sourcemap`: the chunks' own maps, which the scripts' maps go through (to the page's HTML, the app's sources) */
const INPUT_MAPS = { name: 'sn-input-maps', load(id) { const f = id.replace(/[?#].*$/, ''); if (/\.js$/.test(f) && fs.existsSync(f + '.map')) return { code: fs.readFileSync(f, 'utf8').replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n'), map: fs.readFileSync(f + '.map', 'utf8') }; } };
/**
 * a script's final text (`code`: the bundle's code, `out`, with lines put before it) and its map, if the bundle has one
 * (moved down by those lines), after the second minifier
 */
async function finish(code, out) {
  const map = out.map && { ...out.map, mappings: ';'.repeat(code.slice(0, code.length - out.code.length).split('\n').length - 1) + out.map.mappings };
  return minified(code.replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n'), map || null);
}
/** a script into assets/ (`fin`, finish's), with its map */
function writeScript(dir, name, { code, map }) {
  if (!map) return fs.writeFileSync(path.join(dir, 'assets', name), code);
  fs.writeFileSync(path.join(dir, 'assets', name), code.replace(/\n?$/, '') + `\n//# sourceMappingURL=${name}.map\n`);
  fs.writeFileSync(path.join(dir, 'assets', name + '.map'), JSON.stringify(map));
}

/**
 * The second minifier: swc over each classic script's final text, after the bundler's own (oxc), before the script's
 * name is hashed. oxc does not inline a function with one caller or drop what only it used; swc does (lean-direct.md
 * §8zb: RealWorld's shared runtime 16,430 -> 15,864 B gzip). Each script gets swc's default compression (three passes)
 * and one without inlining (`inline: 0, reduce_vars: false`: on Caley's mail page the inlining moved code apart and
 * the gzip grew), and a third (four passes, no comma sequences) whose output goes through oxc once more (`then: 'oxc'`:
 * rolldown's `minify`; on RealWorld 316 B less gzip over its 27 scripts, 57 B on the shared runtime), and keeps the
 * smallest by gzip of those and oxc's. Names: no property is renamed, and a script's
 * top-level names (`var __snrt`, `__snLd`, what other scripts read) stay; a result whose top-level names differ from
 * the input's is not taken. The function the script is wrapped in stays in parentheses (V8 compiles such a function
 * at once, not when first called). Uses the app's `@swc/core`, else sinter's own (an optional peer dependency); with
 * neither, oxc's output as it is (without rolldown's `minify`, the third run is left out). `LEAN_NOMIN=1`: neither
 * minifier; `LEAN_NOSWC=1`: oxc's alone.
 */
async function squeeze(code) {
  return (await minified(code, null)).code;
}
/** squeeze, with the script's map (null: none): `{ code, map }` */
async function minified(code, map) {
  const as = { code, map };
  if (process.env.LEAN_NOMIN || process.env.LEAN_NOSWC) return as;
  const swc = await swcCore();
  if (!swc) return as;
  // (gzip -9's size less its header and trailer, the same for every text: what is compared)
  const { deflateRawSync } = await import('node:zlib');
  const gz = (s) => deflateRawSync(s, { level: 9 }).length;
  // (the compile hint's comment, a line of its own that swc would drop: put back above the result, the map moved by it)
  const h = code.startsWith(HINT) ? HINT : '', body = code.slice(h.length);
  const inMap = map && h ? { ...map, mappings: map.mappings.replace(/^;/, '') } : map;
  let names;
  try { names = topNames(body); } catch { return as; }
  // (sizes compared without the hint: a hinted build takes the code the build without it takes)
  let best = { ...as, size: gz(body) };
  // (the compressions at once: swc runs each on a thread of its own)
  const oxc = SWC_COMPRESS.some((c) => c.then) ? await oxcMinify() : null;
  const runs = await Promise.allSettled(SWC_COMPRESS.filter((c) => !c.then || oxc).map(async ({ then, ...compress }) => {
    const r = await swc.transform(body, {
      swcrc: false, configFile: false, isModule: false, minify: true, sourceMaps: !!inMap, ...(inMap && { inputSourceMap: JSON.stringify(inMap) }),
      jsc: { parser: { syntax: 'ecmascript' }, target: 'esnext', minify: { compress: { ...compress, negate_iife: false }, mangle: true, format: { comments: 'some' } } },
    });
    if (!then) return { code: r.code, map: inMap ? JSON.parse(r.map) : null };
    // (oxc again over swc's text: a script, its top-level names kept, no comma sequences either)
    const o = await oxc('script.js', r.code, { module: false, compress: { sequences: false }, mangle: { toplevel: false }, sourcemap: !!inMap, ...(inMap && { inputMap: JSON.parse(r.map) }) });
    if (o.errors?.length) throw new Error(o.errors[0].message);
    return { code: o.code, map: inMap ? o.map : null };
  }));
  for (const run of runs) {
    try {
      if (run.status == 'rejected') throw run.reason;
      const r = run.value;
      const m = r.map, out = pife(r.code, m);
      if (topNames(out) != names) throw new Error('its top-level names differ');
      const size = gz(out);
      if (size < best.size) best = { code: h + out, map: m && h ? { ...m, mappings: ';' + m.mappings } : m, size };
    } catch (e) {
      if (process.env.LEAN_DEBUG) console.log('swc result not taken:', e?.message ?? e);
    }
  }
  return { code: best.code, map: best.map };
}
/** swc's compression, each tried (squeeze); `then: 'oxc'`: swc's output then minified by oxc again */
const SWC_COMPRESS = [{ passes: 3 }, { passes: 3, inline: 0, reduce_vars: false }, { passes: 4, sequences: false, then: 'oxc' }];
let oxcAt;
/** rolldown's `minify` (oxc): the app's rolldown, else its Vite's, else the one sinter resolves; null without it */
function oxcMinify() {
  return (oxcAt ??= (async () => {
    const req = createRequire(path.join(process.cwd(), 'package.json'));
    const from = (r, id) => { try { return r.resolve(id); } catch { return null; } };
    const viteAt = from(req, 'vite/package.json');
    const at = from(req, 'rolldown/experimental') ?? (viteAt && from(createRequire(viteAt), 'rolldown/experimental'));
    try { const m = at ? await import(pathToFileURL(at).href) : await import('rolldown/experimental'); return typeof m.minify == 'function' ? m.minify : null; } catch { return null; }
  })());
}
let swcAt;
/** `@swc/core`: the app's, else sinter's own; null without either */
function swcCore() {
  return (swcAt ??= (async () => {
    try {
      const at = createRequire(path.join(process.cwd(), 'package.json')).resolve('@swc/core');
      const m = await import(pathToFileURL(at).href);
      return m.default ?? m;
    } catch {}
    try { const m = await import('@swc/core'); return m.default ?? m; } catch { return null; }
  })());
}
/** a script's top-level names (classic scripts share them): its `var`s outside functions, its functions, `let`, `const` and classes */
function topNames(code) {
  const out = [];
  const walk = (n, top) => {
    if (!n || typeof n.type != 'string' || /Function|Class/.test(n.type) && !top) return;
    if (n.type == 'VariableDeclaration') { if (n.kind == 'var' || top) for (const d of n.declarations) out.push(...bound(d.id)); return; }
    if (n.type == 'FunctionDeclaration' || n.type == 'ClassDeclaration') { if (top) out.push(n.id.name); return; }
    if (/Expression$|Literal$|^Identifier$/.test(n.type)) return;
    for (const k of Object.keys(n)) { const v = n[k]; if (Array.isArray(v)) v.forEach((x) => walk(x, false)); else if (v && typeof v == 'object') walk(v, false); }
  };
  const bound = (p) => (p.type == 'Identifier' ? [p.name] : p.type == 'ObjectPattern' ? p.properties.flatMap((x) => bound(x.value ?? x.argument)) : p.type == 'ArrayPattern' ? p.elements.filter(Boolean).flatMap(bound) : p.type == 'AssignmentPattern' ? bound(p.left) : p.type == 'RestElement' ? bound(p.argument) : []);
  for (const st of acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script' }).body) walk(st, true);
  return [...new Set(out)].sort().join(',');
}
/**
 * a top-level call of a function written without parentheses around the function (`var x=function(){…}()`): with them;
 * `map`, the code's source map, moved with them
 */
function pife(code, map) {
  const at = [];
  const call = (n) => { if (n?.type == 'CallExpression' && n.callee.type == 'FunctionExpression' && code[n.callee.start - 1] != '(') at.push([n.callee.start, '('], [n.callee.end, ')']); };
  for (const st of acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script' }).body) {
    if (st.type == 'ExpressionStatement') (st.expression.type == 'SequenceExpression' ? st.expression.expressions : [st.expression]).forEach(call);
    else if (st.type == 'VariableDeclaration') for (const d of st.declarations) call(d.init);
  }
  // (from the last: what is before an insertion stays where it is)
  for (const [i, c] of at.sort((a, b) => b[0] - a[0])) {
    if (map) map.mappings = shiftMappings(map.mappings, code.slice(0, i).split('\n').length - 1, i - code.lastIndexOf('\n', i - 1) - 1);
    code = code.slice(0, i) + c + code.slice(i);
  }
  return code;
}
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** source map `mappings` with what is generated at or after column `col` of line `line` one column later */
function shiftMappings(mappings, line, col) {
  const lines = mappings.split(';');
  if (line >= lines.length || !lines[line]) return mappings;
  let abs = 0;
  lines[line] = lines[line].split(',').map((seg) => {
    if (abs < 0) return seg;
    // (a segment's first field: its column, relative to the segment before on the line)
    let v = 0, shift = 0, i = 0;
    for (;; i++) { const d = B64.indexOf(seg[i]); v += (d & 31) << shift; shift += 5; if (!(d & 32)) { i++; break; } }
    const delta = v & 1 ? -(v >>> 1) : v >>> 1;
    abs += delta;
    if (abs < col) return seg;
    abs = -1;
    let n = delta + 1, out = '';
    n = n < 0 ? (-n << 1) | 1 : n << 1;
    do { let d = n & 31; n >>>= 5; if (n) d |= 32; out += B64[d]; } while (n);
    return out + seg.slice(i);
  }).join(',');
  return lines.join(';');
}
/** per page (`index.html`): the runtime flags it turns off */
const FLAGS = new Map();
/** what a page's HTML file (`f`, as the bundle has it: `open/index.html` for the source's `open.html`) has in a per-page map */
const ofPage = (m, f) => m.get(f) ?? m.get(f.replace(/\/index\.html$/, '.html'));
/** per page: what its early-requests script requests (generate.ts `early`), or null */
const EARLY = new Map();
/**
 * A page's early-requests script: a classic script first in the head, an external one (no inline script: the page's
 * CSP stays as it is), that requests the resources only the URL decides (compiler/bindings.ts `earlyRequest`) while the
 * page's own scripts download, as the request layer would (lean/net.ts `raw`: Accept, its API's credentials, static
 * headers and token). The request layer takes each response once (`er` on `SN`), when its request is the same at the end
 * of the app's middleware; what is not taken by `load` is aborted.
 */
/** a pager's parameters for the page it starts at, as code of `$` (runtime/pages.ts `firstParams`, `pageParams`) */
function pagerParams(cfg) {
  const J = JSON.stringify;
  if (!cfg.model) return `()=>(${J(firstParams(cfg))})`;
  // (page n by number: the keys in pageParams' order)
  const rest = (dir) => J(pageBase(cfg, dir)).slice(1, -1), n = `N($.$url[${J(cfg.model)}])`;
  const first = cfg.mode == 'numbered' && !cfg.skipParam ? `${J(cfg.pageParam)}:String(${n})` : `${J(cfg.skipParam)}:String((${n}-1)*${cfg.size})`;
  return `$=>({${first},${rest(cfg.mode == 'numbered' ? null : 'first')}})`;
}
function earlyScript(e) {
  // (of each API, what the request needs: its base, credentials, static headers, token)
  const apis = e.apis.map(({ b, c, h, t }) => ({ b, ...(c && { c }), ...(h && { h }), ...(t && { t: { s: t.s, k: t.k, h: t.h, p: t.p, ...(t.r && { r: t.r }) } }) }));
  // each request: [URL, when, the pager's parameters of the page it starts at] as the runtime has them (rt.ts `ident`,
  // rt-pager.js `reset(0)` and `current()`: with `model` the page the URL names, else the first page)
  const fns = e.reqs.map((r) => `[${r.u},${r.w ?? 0},${r.pg ? pagerParams(r.pg) : 0}]`).join(',');
  return `(()=>{let L=location.href,U=new URL(L),u={},s=U.pathname.split("/").filter(Boolean),E=encodeURIComponent,S=${SN}.er=new Map,`
    // (runtime/url.ts `withParams`, runtime/pages.ts `toPage`)
    + (e.reqs.some((r) => r.pg) ? `W=(x,p)=>{let[a,h]=x.split("#"),i=a.indexOf("?"),q=new URLSearchParams(i<0?"":a.slice(i+1));for(let k in p)q.set(k,p[k]);return(i<0?a:a.slice(0,i))+"?"+q+(h?"#"+h:"")},` : '')
    + (e.reqs.some((r) => r.pg?.model) ? `N=v=>{let n=typeof v=="number"?Math.floor(v):parseInt(String(v??""),10);return isFinite(n)&&n>=1?n:1},` : '')
    + `es=v=>E(String(v??"")).replace(/^\\.\\.?$/,d=>d.replace(/\\./g,"%2E")),`
    + `$hv=(v,q)=>{if(!q&&(v=="."||v==".."||Array.isArray(v)))throw 0;return es(v)},`
    + (fns.includes('$hq') ? `$hq=p=>{let o=[];for(let x of p)if(typeof x=="string")o.push(x);else for(let y of Array.isArray(x[1])?x[1]:[x[1]])y!=null&&o.push(x[0]+"="+es(y));return o.length?"?"+o.join("&"):""},` : '')
    + `B=a=>new URL(a.b||"/",L).href.replace(/\\/$/,"");`
    + `for(let[k,v]of U.searchParams)/^(constructor|__proto__|prototype)$/.test(k)||(u[k]=v);`
    + (e.path.length ? `for(let p of ${JSON.stringify(e.path)}){let w=p.split("/").filter(Boolean);if(w.length!=s.length||w.some((x,i)=>x[0]!=":"&&x!=s[i]))continue;w.forEach((x,i)=>{if(x[0]==":")try{u[x.slice(1)]=decodeURIComponent(s[i])}catch{u[x.slice(1)]=s[i]}});break}` : '')
    + (e.arrays.length ? `for(let k of ${JSON.stringify(e.arrays)})u[k]=U.searchParams.getAll(k);` : '')
    + `for(let[f,w,g]of[${fns}])try{let $={$url:u};if(w&&!w($))continue;let x=new URL(g?W(f($),g($)):f($),L).href,a=null,b="";`
    + `for(let p of ${JSON.stringify(apis)}){let o=B(p),c=x[o.length];x.startsWith(o)&&(c==null||"/?#".includes(c))&&o.length>b.length&&(a=p,b=o)}`
    + `let h=new Headers({Accept:"application/json"}),t=a?.t,v=null,c=new AbortController,cr=a?.c||"same-origin";for(let k in a?.h)h.has(k)||h.set(k,a.h[k]);`
    // (signed out, a request the token is needed for is not sent: the request layer refuses it, net-token.ts `needs`)
    + `if(t){try{v=(t.s=="s"?sessionStorage:localStorage).getItem(t.k)||null}catch{}let y=(x.slice(b.length).split(/[?#]/)[0]||"/").split("/");`
    + `if(v==null&&(!t.r||t.r.some(r=>(r=r.split("/")).length==y.length&&r.every((z,i)=>z[0]=="{"||z==y[i]))))continue;v!=null&&h.set(t.h,t.p+v)}`
    + `if(S.has(x))continue;let r=fetch(x,{headers:h,credentials:cr,signal:c.signal});r.catch(()=>{});S.set(x,{r,c,cr,h})}catch{}`
    + `addEventListener("load",()=>{for(let e of S.values())e.c.abort();S.clear()})})();\n`;
}
/** app-wide: what each of the app's own modules and sinter's page modules turns on, by module id (folded over a build's modules) */
const APP_OF = new Map();

/** src/early.ts `fonts`, written small: the page's deferred faces after `load`, or 2 s after the first paint, or at once when cached */
/**
 * `data-sn-preload`: low-priority preloads of the lazy scripts in `[]` (next to the page's script) once the page has loaded,
 * with the page's CSP nonce
 */
const AFTER_LOAD = `((s,b)=>{let d=document,a=()=>{let n=d.querySelector("meta[name=csp-nonce]");for(let f of s){let l=d.createElement("link");l.rel="preload";l.as="script";l.fetchPriority="low";n&&(l.nonce=n.content);l.href=new URL(f,b).href;d.head.append(l)}};d.readyState=="complete"?a():addEventListener("load",a)})([],document.currentScript.src);\n`;
const FONTS = `(()=>{let d=document,h="@H",k=0,a=()=>{if(k++)return;let n=d.querySelector("noscript[data-sn-fonts]"),l=d.createElement("link");l.rel="stylesheet";@C&&(l.crossOrigin="");l.href=h;l.onload=()=>setTimeout(()=>d.fonts.ready.then(()=>{try{localStorage["sn-fonts"]=h}catch{}}),100);n?n.after(l):d.head.append(l)};if(!h)return;try{if(localStorage["sn-fonts"]==h)return a()}catch{}addEventListener("load",a);try{new PerformanceObserver((_,o)=>{o.disconnect();setTimeout(a,2e3)}).observe({type:"paint",buffered:!0})}catch{}})();`;
/** FONTS for a page: the stylesheet's URL and CORS mode of its `<noscript data-sn-fonts>` (src/vite.ts writes it) */
function fontsCode(html) {
  const m = /<noscript data-sn-fonts="([^"]+)"( crossorigin)?/.exec(html);
  return m ? FONTS.replace('@H', () => m[1].replace(/["\\]/g, '')).replace('@C', m[2] ? '1' : '0') : '';
}

/** the page module's parts: its imports, the IR, the expression functions' sources */
