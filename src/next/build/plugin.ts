// The next back end in Vite (docs/proposals/next-backend.md §1.1, §2.2 as amended after S7, §5): src/vite.ts calls
// this when `backend` is 'next', at one `if` per switch point. Per page:
// - the compile: main's compiler (no early analysis: `firstPaint` is off under next), then `generatePage`; the page's
//   first-render code is the generated module with the app's config module imported first;
// - builds: Vite's page entry (`/@sinter/<page>.js`) imports only the page's stylesheets; the first-render code is
//   bundled on its own into one classic script (IIFE, the runtime's modules it imports bundled in and tree-shaken)
//   and delivered at the end of <body>, inline or as a file preloaded from <head> (`render`, html.ts), so it runs
//   before the first paint. Nothing is split off yet (task 1.12): the whole page is in that script;
// - dev: the page entry is the generated module itself (a module script: deferred, which is fine in dev), its runtime
//   imports resolved to src/next/rt (dist/next/rt in the published package); a change reloads the page.
// `@tiaforge-ui/sinter` (the app-facing API, imported by the app's config module and islands) resolves to rt/api.ts.
//
// Node only. Imports no compiler or rt values (the imports rule, §4.3): vite.ts hands over the compiler's functions.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { posix, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import type { InlineConfig, Plugin, ResolvedConfig } from 'vite';
import type { CompileOptions, CompileResult, CompiledParts } from '../../compiler/types.js';
import type { Switches } from '../../compiler/proc.js';
import { generatePage } from '../gen/index.js';
import { RT } from '../gen/imports.js';
import { EARLY_WARN, withHead, withoutModule, withRender, type RenderMode, type RenderScript } from './html.js';
import type { EarlyConfig, EarlyHead } from '../gen/inline.js';
import { cspPlugin } from './csp.js';
import { fontWeightPlugin } from './fonts.js';
import { PRELOAD, lateTag, lazyFilesOf } from './preload.js';

export type { RenderMode } from './html.js';

/** `sinter({ next })`: the next back end's own options (read only when `backend` is 'next'). */
export interface NextOptions {
  /**
   * how each page's first-render script is delivered (§2.2, amended after S7; the phase 1 gate picks one):
   * `'inline'` (default), a `<script>` at the end of `<body>`; `'file'`, one classic blocking `<script src>` there,
   * preloaded from `<head>` (cached across visits). `SINTER_NEXT_RENDER` overrides it.
   */
  render?: RenderMode;
}

/** What vite.ts hands over: the compiler's functions (src/next imports none of them) and the app's own Vite. */
export interface NextDeps {
  compileParts(html: string, options: CompileOptions): CompiledParts;
  vite(): Promise<typeof import('vite')>;
  /**
   * builds: of the pages `rels`, those whose bundled stylesheets have web fonts to load after `load` (main's
   * `fontPages`: vite.ts moves their faces into `<noscript data-sn-fonts>` and leaves fitted fallbacks); their
   * first-render script calls rt/fonts.ts
   */
  fonts?(bundle: Record<string, unknown>, rels: string[]): Promise<Set<string>>;
  /**
   * builds: the app's own resolution in the nested builds, where sinter's plugin is needed for it (component scripts'
   * base classes, components' top-level `<script>`s, lazy packages' loaders and stubs)
   */
  app?(): Plugin;
}

export interface NextBackend {
  /**
   * `compile()`'s place in vite.ts: the page compiled and generated; `rel` is the page's path from the root; `early`
   * what the config module declares its middleware does to early requests (`configure({ early })`, §3.1)
   */
  compile(html: string, options: CompileOptions, rel: string, early?: { safe: true } | { headers: Record<string, string> } | null): CompileResult;
  /** the next back end's Vite plugin, after sinter's own: runtime resolution, the first-render scripts, their tags */
  plugin: Plugin;
  /** builds: post plugins that read the finished pages (the CSP outputs, csp.ts; the font preloads' weight, fonts.ts) */
  post: Plugin[];
  /**
   * builds, `data-sn-preload`: a lazy package chunk's tag on page `rel`, when its first-render script adds the
   * modulepreload after `load` (rt/preload.ts); null: main's tag (a page with no script)
   */
  preloadTag(rel: string, href: string): string | null;
  /**
   * builds, `data-sn-preload`: the files of the lazy chunks the first-render scripts import for package `spec` (and
   * its subpaths) and the chunks they import; null when none does
   */
  lazyFiles(spec: string): string[] | null;
}

/** The runtime's directory beside this module's: src/next/rt from source, dist/next/rt in the published package. */
const RT_DIR = (): string => fileURLToPath(new URL('../rt/', import.meta.url));
const PKG = (): string => fileURLToPath(new URL('../../../package.json', import.meta.url));
const SELF = '@tiaforge-ui/sinter';

/** A runtime module's file (`core` -> .../rt/core.ts or .js), or null when there is none of that name. */
export function rtFile(name: string): string | null {
  if (!/^[a-z][a-z-]*$/.test(name)) return null;
  const dir = RT_DIR();
  for (const ext of ['.ts', '.js']) if (existsSync(dir + name + ext)) return dir + name + ext;
  return null;
}

/**
 * The runtime modules package.json's `sideEffects` lists (by name): their top-level code hooks into another module
 * (handover, the token, the cache, the API's error event), so a page that imports one for that alone keeps it. Every
 * other rt module is side-effect free, as the rest of the package (`sideEffects` lists nothing else).
 */
export function rtSideEffects(pkg: string = PKG()): Set<string> {
  let list: unknown;
  try { list = JSON.parse(readFileSync(pkg, 'utf8')).sideEffects; } catch { list = null; }
  const out = new Set<string>();
  if (Array.isArray(list)) for (const f of list) { const m = /^\.\/(?:src|dist)\/next\/rt\/([a-z-]+)\.[jt]s$/.exec(String(f)); if (m) out.add(m[1]!); }
  return out;
}

/**
 * Main's runtime modules that code outside the page imports by name, and the next back end's module for each: a
 * component script's generated base class (`Component`, components-build.ts) and a lazy package's loader module
 * (`lazy`, lazy-build.ts). Under the next back end they are the next runtime's.
 */
const MAIN_RT: Record<string, string> = { [`${SELF}/runtime/components`]: 'components', [`${SELF}/runtime/lazy`]: 'lazy' };

/** The module a specifier resolves to under the next back end: a runtime module, or the app-facing API; else null. */
export function resolveRt(id: string, effects: Set<string>): { id: string; moduleSideEffects: boolean } | null {
  const name = id === SELF ? 'api' : id.startsWith(RT) ? id.slice(RT.length) : MAIN_RT[id] ?? null;
  const file = name && rtFile(name);
  return file ? { id: file, moduleSideEffects: effects.has(name!) } : null;
}

/** An app module's call of what api-writes.ts gives (`resource(…).merge(…)`, `app.optimistic(…)`, `app.request(…)`…). */
const WRITES = /\.(?:upsert|merge|remove|request|optimistic)\s*\(/;

/**
 * An app module that imports `@tiaforge-ui/sinter` and calls a resource's write, `request()` or `optimistic()` (by
 * name: a call of another object's `remove()` only costs bytes) gets api-writes.ts imported first (task 1.11: api.ts
 * reaches them through its `W`; a page whose app code only reads carries none of it). Null: unchanged.
 */
export function writesHook(code: string, id: string): string | null {
  if (id.includes('/node_modules/') || id.startsWith('\0') || !/\.[cm]?[jt]sx?$/.test(id.split('?')[0]!)) return null;
  if (!/(['"])@tiaforge-ui\/sinter\1/.test(code) || !WRITES.test(code)) return null;
  return `import ${JSON.stringify(RT + 'api-writes')};\n${code}`;
}

/**
 * The page's stylesheet imports, as main's compile writes them first in the page module (compiler/index.ts); `paint`
 * the page's paint stylesheet (reserved space, and the CSS branches' rules).
 */
function cssImports(parts: CompiledParts, o: CompileOptions, paint = parts.paint): string {
  return (parts.images?.css && o.images?.stylesheet ? `import ${JSON.stringify(o.images.stylesheet)};\n` : '')
    + (paint && o.paintCss ? `import ${JSON.stringify(o.paintCss)};\n` : '')
    + (o.componentCss ? parts.styles.map((x) => `import ${JSON.stringify(o.componentCss!(x.name))};\n`).join('') : '');
}

/** A compile's result as vite.ts reads it (main's `CompileResult`), from the parts and the page's module. */
function result(parts: CompiledParts, html: string, module: string, paint = parts.paint): CompileResult {
  return {
    html, module, runtime: parts.runtime, preload: parts.preload, ...(parts.static ? { static: true as const } : {}),
    diagnostics: parts.diagnostics, files: parts.files, ...(parts.globs ? { globs: parts.globs } : {}), ...(parts.pages ? { pages: parts.pages } : {}),
    ...(parts.axes ? { axes: parts.axes } : {}), ...(parts.contentNs ? { contentNs: parts.contentNs } : {}), styles: parts.styles, prefetch: parts.prefetch,
    embed: parts.embed, ...(parts.compute ? { compute: parts.compute } : {}), path: parts.ir.path ?? [], ...(parts.ir.urlArrays ? { urlArrays: parts.ir.urlArrays } : {}),
    ...(parts.prefetchOff ? { prefetchOff: true as const } : {}), ...(parts.permanent ? { permanent: parts.permanent } : {}), ...(parts.swapOff ? { swapOff: true as const } : {}),
    ...(parts.check ? { check: parts.check } : {}), ...(parts.images ? { images: parts.images } : {}), ...(paint !== undefined ? { paint } : {}),
    ...(parts.unheld ? { unheld: parts.unheld } : {}), ...(parts.waits ? { waits: parts.waits } : {}), ...(parts.remoteWidths ? { remoteWidths: parts.remoteWidths } : {}),
    ...(parts.unlistedOrigins ? { unlistedOrigins: parts.unlistedOrigins } : {}),
  };
}

/**
 * A page's first-render module: the app's config module first (it runs before the mount: `configure()`), then the
 * generated module (which imports the app-facing API on a page with resources). Imports run in the order written.
 */
export function renderModule(code: string, config: string | null): string {
  return (config ? `import ${JSON.stringify(config)};\n` : '') + code;
}

/** `render` as the environment and the option set it. */
export function renderMode(option: unknown): RenderMode {
  const v = (globalThis.process?.env as Switches | undefined)?.SINTER_NEXT_RENDER || option;
  if (v === undefined || v === 'inline' || v === 'file') return v ?? 'inline';
  throw new Error(`sinter({ next: { render } }) takes 'inline' or 'file', not ${JSON.stringify(v)}`);
}

/** What a page whose web fonts load after `load` adds to its first-render module (rt/fonts.ts). */
const FONTS = `\nimport { fonts as sn$fonts } from '${RT}fonts';\nsn$fonts();\n`;

/** The entry id of a first-render bundle: a page's own name in the app, so a source map names the page's code. */
const ENTRY = 'sinter-page.html.js';

/**
 * `dyn`: every module a first-render script imports dynamically (a lazy package, a lazy helper module, a lazy
 * component script), by resolved id: its index in the script's mark (`LAZY_MARK`), which becomes its chunk's URL
 */
interface Job { code: string; entry: string; dyn: Map<string, number>; specs: Map<string, string> }
/** where a first-render script names a lazy chunk (`import("__SN_LAZY_3__")`), until the chunk's URL replaces it */
const LAZY_MARK = /(["'`])__SN_LAZY_(\d+)__\1/g;
type Chunk = { type: string; fileName: string; code?: string; map?: object | null };

export function nextBackend(options: NextOptions | undefined, deps: NextDeps): NextBackend {
  if (options !== undefined && (typeof options !== 'object' || options === null)) throw new Error(`sinter({ next }) takes { render }, not ${JSON.stringify(options)}`);
  const extra = Object.keys(options ?? {}).filter((k) => k !== 'render');
  if (extra.length) throw new Error(`sinter({ next }): no option \`${extra[0]}\`; it takes \`render\``);
  const mode = renderMode(options?.render);
  let effects0: Set<string> | null = null;
  const effects = () => (effects0 ??= rtSideEffects());
  let r: ResolvedConfig | null = null;
  let dev = false;
  /** builds: each page's first-render module (null: a page with nothing to run), by its path from the root */
  const pages = new Map<string, string | null>();
  /** builds: each page's early requests (gen/inline.ts: its inline early script, its preconnect and preload links) */
  const earlies = new Map<string, EarlyHead>();
  /** builds: each page's script, once bundled (`generateBundle`) */
  const scripts = new Map<string, RenderScript>();
  /** what a page needs that a later task generates: said once per page and list */
  const said = new Map<string, string>();
  /** builds: each page's CSS-branch facts script for <head> (gen/branches.ts), by its path from the root */
  const heads = new Map<string, string>();
  /** the pages whose first-render script adds their `data-sn-preload` links after `load` (build/preload.ts) */
  const late = new Set<string>();
  /** builds: the lazy chunks a `data-sn-preload` name stands for (build/preload.ts), once they are built */
  let lazyFiles: (spec: string) => string[] | null = () => null;

  const compile = (html: string, o: CompileOptions, rel: string, declared?: { safe: true } | { headers: Record<string, string> } | null): CompileResult => {
    // (`backend: 'next'`: the parts carry what the inline early script reads, §1.8)
    const parts = deps.compileParts(html, { ...o, backend: 'next' });
    if (parts.static) { pages.set(rel, null); late.delete(rel); heads.delete(rel); earlies.delete(rel); return result(parts, parts.html, cssImports(parts, o)); }
    const g = generatePage(parts, {
      helpers: o.helpers, todo: 'skip', ...(o.actions ? { actions: o.actions } : {}), ...(o.apis !== undefined ? { apis: o.apis } : {}),
      ...(o.origins ? { origins: o.origins } : {}), ...(o.locale ? { locale: o.locale } : {}),
      // CSS branches (§3.2): builds, whose paint stylesheet holds their rules
      ...(o.paintCss && !o.dev ? { branches: true } : {}),
      // a build's early requests (dev has none: the page's module is its entry, a deferred script)
      ...(o.dev ? {} : { early: (declared && 'headers' in declared ? { headers: declared.headers } : {}) satisfies EarlyConfig }),
    });
    if (g.early) earlies.set(rel, g.early); else earlies.delete(rel);
    // (one <head> script: the CSS branches' facts, then the early requests)
    const inline = (g.head ? g.head.length + 1 : 0) + (g.early?.script?.length ?? 0);
    if (g.early?.left.length) r?.logger.info(`sinter (backend next): ${rel}: requested by the page's code, not early: ${g.early.left.join('; ')}`);
    if (inline > EARLY_WARN) r?.logger.warn(`sinter (backend next): ${rel}: the inline head script is ${inline} B (${g.head ? `the facts' own script ${g.head.length} B, ` : ''}more than ${EARLY_WARN} B; the caps fail above 800 B)`);
    const todo = g.todo.join('; ');
    if (todo && said.get(rel) !== todo) { said.set(rel, todo); r?.logger.warn(`sinter (backend next): ${rel}: not generated yet, left out: ${todo}`); }
    // `data-sn-preload`: the chunks' links after `load` (rt/preload.ts), not in <head>
    const later = g.code !== null && !!parts.preload?.length;
    if (later) late.add(rel); else late.delete(rel);
    const code = g.code === null ? null : renderModule(g.code, o.config ?? null) + (later ? PRELOAD : '');
    pages.set(rel, code);
    if (g.head) heads.set(rel, g.head); else heads.delete(rel);
    // the CSS branches' rules join the page's paint stylesheet (no inline <style>: no CSP change)
    const paint = g.css ? (parts.paint ?? '') + g.css : parts.paint;
    // dev: the page's entry is its code; a build bundles the code apart (`generateBundle`), the entry keeps the stylesheets
    return result(parts, g.html, cssImports(parts, o, paint) + (o.dev && code ? code : ''), paint);
  };

  /** The nested build's config: one classic script from `job`'s code, resolved as the app resolves (its aliases). */
  const config = (job: Job, rolldown: boolean): InlineConfig => {
    const c = r!;
    return {
      configFile: false, root: c.root, base: c.base, mode: c.mode, logLevel: 'silent', publicDir: false, define: c.define,
      resolve: { alias: c.resolve.alias, conditions: c.resolve.conditions, dedupe: c.resolve.dedupe, preserveSymlinks: c.resolve.preserveSymlinks },
      plugins: [{
        name: 'sinter:next-render-entry', enforce: 'pre',
        resolveId: (id) => (id === job.entry ? id : resolveRt(id, effects())),
        load: (id) => (id === job.entry ? job.code : null),
        // every dynamic import is a chunk of its own, built apart (`lazyChunks`): never part of the first-render script
        async resolveDynamicImport(spec, importer) {
          if (typeof spec !== 'string') return null;
          const at = await this.resolve(spec, importer, { skipSelf: true });
          if (!at || at.external) return null;
          let i = job.dyn.get(at.id);
          if (i === undefined) job.dyn.set(at.id, (i = job.dyn.size));
          // (the specifier it is imported by: `data-sn-preload` names packages, build/preload.ts)
          if (!job.specs.has(at.id)) job.specs.set(at.id, spec);
          return { id: `__SN_LAZY_${i}__`, external: true };
        },
        transform: (code, id) => writesHook(code, id),
      }, ...(deps.app ? [deps.app()] : [])],
      build: {
        // (the app's output folders: the script's source map names its sources from where the file is written)
        outDir: c.build.outDir, assetsDir: c.build.assetsDir, emptyOutDir: false,
        write: false, minify: c.build.minify, target: c.build.target, sourcemap: !!c.build.sourcemap, modulePreload: false, copyPublicDir: false, reportCompressedSize: false,
        // one file: dynamic imports inlined (Vite 8 bundles with Rolldown, `codeSplitting: false`; 6 and 7 with Rollup)
        [rolldown ? 'rolldownOptions' : 'rollupOptions']: { input: job.entry, output: { format: 'iife', ...(rolldown ? { codeSplitting: false } : { inlineDynamicImports: true }) } },
      },
    };
  };

  /** Every page's first-render script, one nested build after another through one Vite builder (as main's early scripts). */
  const bundleAll = async (bundle: Record<string, unknown>): Promise<{ out: Map<string, Chunk>; dyn: Map<string, number>; specs: Map<string, string> }> => {
    const vite = await deps.vite();
    const rolldown = 'rolldownVersion' in vite;
    const job: Job = { code: '', entry: `${r!.root}/${ENTRY}`, dyn: new Map(), specs: new Map() };
    let run: () => Promise<unknown>;
    if (typeof vite.createBuilder === 'function') {
      const builder = await vite.createBuilder(config(job, rolldown), true);
      const env = Object.values(builder.environments)[0]!;
      run = () => builder.build(env);
    } else run = () => vite.build(config(job, rolldown));
    const out = new Map<string, Chunk>(), failed: string[] = [];
    job.dyn.clear();
    job.specs.clear();
    const late = deps.fonts ? await deps.fonts(bundle, [...pages].filter(([, c]) => c !== null).map(([rel]) => rel)) : new Set<string>();
    // (every page is tried: a build that fails names each page that did, and why)
    for (const [rel, code] of [...pages].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (code === null) continue;
      job.code = late.has(rel) ? code + FONTS : code;
      try {
        const res = await run();
        const chunks = ((Array.isArray(res) ? res[0] : res) as { output: Chunk[] }).output.filter((c) => c.type === 'chunk');
        if (chunks.length !== 1) throw new Error(`it came out as ${chunks.length} chunks; it must be one file`);
        out.set(rel, chunks[0]!);
      } catch (e) {
        failed.push(`${rel}: ${String((e as Error)?.message ?? e).split('\n').find((l) => l.trim() && !/^Build failed/.test(l))?.replace(/^Error: /, '') ?? e}`);
      }
    }
    if (failed.length) throw new Error(`sinter: the first-render script of ${failed.length} page(s) did not build:\n${failed.join('\n')}`);
    return { out, dyn: job.dyn, specs: job.specs };
  };

  /**
   * The lazy chunks of every first-render script (`Job.dyn`): one ES build of them all, with their shared code split
   * into chunks of its own, as the app's build would; the files, and each module's chunk by its index.
   */
  const lazyChunks = async (dyn: Map<string, number>): Promise<{ files: Chunk[]; of: Map<number, string> }> => {
    const vite = await deps.vite(), c = r!, rolldown = 'rolldownVersion' in vite;
    const names = new Set<string>(), input: Record<string, string> = {};
    for (const [id] of dyn) {
      const base = (id.replace(/[?#].*$/, '').split('/').pop() ?? 'lazy').replace(/\.[^.]*$/, '').replace(/[^\w-]+/g, '-') || 'lazy';
      let n = base;
      for (let k = 2; names.has(n); k++) n = `${base}${k}`;
      names.add(n);
      input[n] = id;
    }
    const name = posix.join(c.build.assetsDir, '[name]-[hash].js');
    const res = await vite.build({
      configFile: false, root: c.root, base: c.base, mode: c.mode, logLevel: 'silent', publicDir: false, define: c.define,
      resolve: { alias: c.resolve.alias, conditions: c.resolve.conditions, dedupe: c.resolve.dedupe, preserveSymlinks: c.resolve.preserveSymlinks },
      plugins: [{ name: 'sinter:next-lazy', enforce: 'pre', resolveId: (id) => (Object.values(input).includes(id) && id.startsWith('\0') ? id : resolveRt(id, effects())), transform: (code, id) => writesHook(code, id) }, ...(deps.app ? [deps.app()] : [])],
      build: {
        outDir: c.build.outDir, assetsDir: c.build.assetsDir, emptyOutDir: false, write: false, minify: c.build.minify, target: c.build.target, sourcemap: false,
        modulePreload: false, copyPublicDir: false, reportCompressedSize: false,
        [rolldown ? 'rolldownOptions' : 'rollupOptions']: { input, preserveEntrySignatures: 'exports-only', output: { format: 'es', entryFileNames: name, chunkFileNames: name } },
      },
    } as InlineConfig);
    const files = ((Array.isArray(res) ? res[0] : res) as { output: Array<Chunk & { isEntry?: boolean; name?: string }> }).output.filter((x) => x.type === 'chunk');
    const of = new Map<number, string>();
    for (const [id, i] of dyn) {
      const n = Object.keys(input).find((k) => input[k] === id)!;
      const f = files.find((x) => x.isEntry && x.name === n);
      if (!f) throw new Error(`sinter: the lazy chunk of ${id} was not built`);
      of.set(i, f.fileName);
    }
    return { files, of };
  };

  const relOf = (file: string) => relative(r!.root, file).split(sep).join('/');
  /** a page's URL base for its assets: the base, or relative to the page under a relative base (as Vite writes) */
  const pageBase = (rel: string) => { const b = r!.base; return b === '' || b.startsWith('.') ? '../'.repeat(rel.split('/').length - 1) || './' : b; };

  const plugin: Plugin = {
    name: 'sinter:next',
    enforce: 'pre',
    configResolved(c) {
      r = c;
      dev = c.command === 'serve';
      c.logger.info(`sinter: backend next (first render ${mode}${dev ? '; dev: a module script' : ''})${dev ? '' : ', firstPaint is not read'}`);
      // dev: the runtime's files are served from wherever sinter is (a link outside the app's root)
      const allow = (c.server.fs as { allow?: string[] }).allow;
      if (dev && Array.isArray(allow)) { const at = realpathSync(RT_DIR()); if (!allow.includes(at)) allow.push(at); }
    },
    buildStart() { if (!dev) { pages.clear(); scripts.clear(); heads.clear(); earlies.clear(); late.clear(); } },
    resolveId(id) { return resolveRt(id, effects()); },
    // (dev: the app's modules are served through this plugin)
    transform(code, id) { return dev ? writesHook(code, id) : null; },
    async generateBundle(_, bundle) {
      if (dev) return;
      const c = r!, sourcemap = c.build.sourcemap;
      const { out: built, dyn, specs } = await bundleAll(bundle);
      // the lazy chunks: files of the app's build; each first-render script imports its own by URL
      const lazy = dyn.size ? await lazyChunks(dyn) : null;
      lazyFiles = lazy ? lazyFilesOf(specs, dyn, lazy) : () => null;
      for (const f of lazy?.files ?? []) this.emitFile({ type: 'asset', fileName: f.fileName, source: f.code! });
      for (const [rel, chunk] of built) {
        // (the nested build's own map comment names its file: this build writes its own)
        let code = chunk.code!.replace(/\n?\/\/# sourceMappingURL=\S*\s*$/, '');
        // a lazy chunk's URL: from the base (an absolute base), else from the page's URL (`document.baseURI`): an
        // `import()` in a classic script resolves against the script's own URL, which for a file is in the assets folder
        if (lazy) code = code.replace(LAZY_MARK, (_, _q, i: string) => {
          const f = lazy.of.get(+i)!, b = pageBase(rel);
          return b.startsWith('/') ? JSON.stringify(b + f) : `new URL(${JSON.stringify(b + f)}, document.baseURI).href`;
        });
        c.logger.info(`sinter: ${rel}: first render ${(gzipSync(code, { level: 9 }).length / 1000).toFixed(1)} kB gzip, ${mode === 'inline' ? 'inline' : 'one file'} at the end of the body`);
        if (mode === 'inline') { scripts.set(rel, { inline: code }); continue; }
        const name = rel.replace(/\.html$/, '').replace(/[^\w-]+/g, '-');
        const fileName = posix.join(c.build.assetsDir, `${name}-${createHash('sha256').update(code).digest('base64url').slice(0, 8)}.js`);
        if (chunk.map && sourcemap) {
          const map = JSON.stringify(chunk.map);
          if (sourcemap === 'inline') code += `\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(map).toString('base64')}\n`;
          else {
            this.emitFile({ type: 'asset', fileName: `${fileName}.map`, source: map });
            if (sourcemap !== 'hidden') code += `\n//# sourceMappingURL=${posix.basename(fileName)}.map\n`;
          }
        }
        this.emitFile({ type: 'asset', fileName, source: code });
        scripts.set(rel, { src: fileName });
      }
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        if (dev) return html;
        const rel = relOf(ctx.filename), base = pageBase(rel);
        // the page's Vite entry, when it only imported stylesheets: no module script left behind
        const chunk = ctx.chunk as { fileName: string; code?: string } | undefined;
        if (chunk && !chunk.code?.replace(/\/\/#.*|\s/g, '')) html = withoutModule(html, base + chunk.fileName);
        const s = scripts.get(rel) ?? null, flags = heads.get(rel) ?? null, early = earlies.get(rel);
        // the early requests' links where main's head scripts went; one inline script there: the facts, then the requests
        if (early?.links.length) html = withHead(html, null, early.links);
        const head = [flags, early?.script].filter(Boolean).join(';') || null;
        return withRender(html, s && 'src' in s ? { src: base + s.src } : s, head);
      },
    },
  };
  const preloadTag = (rel: string, href: string) => (!dev && late.has(rel) ? lateTag(href) : null);
  return { compile, plugin, post: [fontWeightPlugin(), cspPlugin()], preloadTag, lazyFiles: (spec) => lazyFiles(spec) };
}
