// The next back end in Vite (docs/proposals/next-backend.md §1.1, §2.2 as amended after S7, §5): src/vite.ts calls
// this when `backend` is 'next', at one `if` per switch point. Per page:
// - the compile: main's compiler (no early analysis under next), then `generatePage` with the page's draw module
//   (CONTRACT.md "Draw pass"; none where it would show none of the page's content, "Draw pass" 14, or where the draw
//   emitter does not cover the page); the
//   page's first-render code is the generated module with the app's config module imported first;
// - builds: Vite's page entry (`/@sinter/<page>.js`) imports only the page's stylesheets; the page has no inline
//   script. Its early code (the CSS branches' facts, the sign-in guard, the early requests) is in one head file for
//   every page (`app-head-<hash>.js`, parser-blocking, before the stylesheets; `data-sn-head` picks the page's), the
//   CSS branches' rules in a `<style>` after it (or the page's paint stylesheet), then its draw file (async), which
//   requests the first-render file once the document is parsed; a page without a draw module gets its first-render file as
//   one `<script async src>` at the end of <body> (html.ts `withScripts`). The first-render code is bundled on its
//   own into one classic script (IIFE, the runtime's modules it imports bundled in and tree-shaken). The page's rest module (task 1.12, §2.1: handlers, actions, the branches only an
//   interaction or an error opens) is a second classic script, a file the first one requests at the end of the mount
//   (split.ts); it gets the runtime modules both use from the first script (the bridge, below), so the two share one
//   runtime. A rest module under `SPLIT_MIN` gzip is not split off;
// - dev: the page entry is the generated module itself (a module script: deferred, which is fine in dev), its runtime
//   imports resolved to src/next/rt (dist/next/rt in the published package); a change reloads the page.
// `@tiaforge-ui/sinter` (the app-facing API, imported by the app's config module and islands) resolves to rt/api.ts.
//
// Node only. Imports no compiler or rt values (the imports rule, §4.3): vite.ts hands over the compiler's functions.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import type { InlineConfig, Plugin, ResolvedConfig } from 'vite';
import type { CompileOptions, CompileResult, CompiledParts, FnSources } from '../../compiler/types.js';
import type { Diagnostic } from '../../compiler/diagnostics.js';
import { generatePage, PREFETCH_MARK } from '../gen/index.js';
import { cmpGated, FIRST_MARK } from '../gen/emit-draw.js';
import { RT } from '../gen/imports.js';
import { drawSources, pageMap } from '../gen/map.js';
import { stylesInSheet, withHead, withScripts, withoutModule } from './html.js';
import type { EarlyConfig } from '../gen/inline.js';
import { cspPlugin, type CspOption } from './csp.js';
import { fontWeightPlugin } from './fonts.js';
import { headersCover, pageUrls, refusesInlineStyle } from '../gen/csp.js';
import { PRELOAD, lateTag, lazyFilesOf } from './preload.js';
import { stalePlugin } from './stale.js';
import { HOLD_CALL, NAME, withHold } from './hold.js';
import { decided, once, onceKey, PLACEHOLDER, scan } from './once.js';
import { pageFile } from '../../page-paths.js';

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
  /**
   * builds: page `rel`'s transform of the app's modules in its own nested builds (its draw module, its first-render and
   * rest scripts): the built-in messages' texts in the page's language in place of their calls, `getLocale()` its
   * language `lang` (its literal `<html lang>`; vite.ts `nextFold`); `ref`: the module whose `r` a message referenced
   * without a call is passed through (null: such a use left as written). Null: none.
   */
  fold?(rel: string, lang: string | null): ((code: string, id: string, ref: string | null) => string | null) | null;
  /**
   * builds: the built-in messages in the lazy chunks (one build for every page and language, so their calls stay calls
   * of the messages module; vite.ts `nextLazy`): `scan`, an app module's keys (and its code with the formatter
   * registered, or null); `dict`, page `rel`'s registration of those entries in its language ('' for none)
   */
  lazyMessages?: { scan(code: string, id: string): { keys: string[]; code: string | null }; dict(rel: string, keys: Iterable<string>): string };
  /**
   * builds: main's checks of an app module in the nested builds (vite.ts `nextChecks`: SN350, unknown entries, a renamed
   * export), on the module as written, before the page's transform; they fail the build with `ctx.error`
   */
  check?(ctx: { error(m: string): never; resolve(source: string, importer?: string): Promise<{ id: string } | null> }, code: string, id: string): Promise<void>;
  /**
   * builds: SN325 on one page's script (vite.ts `guardLazy`): what its static graph holds, from `page.entry` (`names`:
   * its generated modules' names in a message, the page's); `dynamicImporters` are the app's `import()`s of the module
   */
  guard?(ctx: { getModuleIds(): IterableIterator<string>; getModuleInfo(id: string): { importedIds: readonly string[]; dynamicImporters: readonly string[] } | null; error(m: string): never }, page: { entry: string; names: Map<string, string> }): void;
  /** `sinter({ csp })`, checked (build/csp.ts) */
  csp?: CspOption;
  /**
   * builds with swaps on (`sinter({ swap: true })`): the pages of the swap list a page's `swapList` names (one per origin,
   * vite.ts `swapPages`), for the build's nav file (rt/swap.ts)
   */
  swapPages?(list: string): Array<{ m: string[]; k: string[]; r?: string }>;
  /**
   * builds with next-page data on (default; `prefetch: false` or `{ data: false }` turns it off): the module of the
   * pages page `rel`'s rest module loads (its origin's: vite.ts `nextPrefetch`, read once every page has compiled), by
   * its id and code, or null when no page has data to request ahead. With it, every page's resources the generator can
   * restore take what was prefetched (`GenOpts.ahead`) and its rest module loads the module (`GenOpts.prefetch`)
   */
  prefetch?(rel: string): { id: string; code(): string } | null;
  /** with `prefetch`: whether page `rel`'s origin has other pages (one of them may request its data ahead) */
  prefetchOthers?(rel: string): boolean;
  /** `sinter({ swap: true })`: the dev server reports SN549 too (builds know it by page, `CompileOptions.swapList`) */
  swap?: boolean;
  /** SN549, a warning by the build (once per message: vite.ts `warnOnce`) */
  warn?(message: string): void;
  /**
   * builds, `sinter({ firstPaint: { budget } })` (SN523): what runs before a page's first drawn frame, its draw script
   * and the head file, over `bytes` gzip, is a warning (`warn`: vite.ts's, coded and strict-promoted as main's)
   */
  budget?: { bytes: number; warn(message: string): void };
  /**
   * builds, `sinter({ compileHints: true })`: V8's `//# allFunctionsCalledOnLoad` first in each page's first-render and
   * rest files (the runtime and the mount run nearly whole at load); not in the draw script or the head file
   */
  compileHints?: boolean;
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
  /** builds: page `rel`'s generated code (its first-render module, whole), as compiled; null: none (SN521 reads it) */
  code(rel: string): string | null;
}

/** The runtime's directory beside this module's: src/next/rt from source, dist/next/rt in the published package. */
const RT_DIR = (): string => fileURLToPath(new URL('../rt/', import.meta.url));
const PKG = (): string => fileURLToPath(new URL('../../../package.json', import.meta.url));
/** sinter's own modules (src/ from source, dist/ in the published package): not the app's */
const PKG_DIR = (): string => fileURLToPath(new URL('../../', import.meta.url));
const SELF = '@tiaforge-ui/sinter';
/** `memo()`'s module, as apps import it, and its file beside this module's (a draw module gets `DRAW_MEMO`'s) */
const MEMO_SPEC = `${SELF}/memo`;
const isMemo = (id: string): boolean => ['.ts', '.js'].some((e) => { const f = fileURLToPath(new URL(`../../memo${e}`, import.meta.url)); try { return existsSync(f) && realpathSync(id.replace(/[?#].*$/, '')) === realpathSync(f); } catch { return false; } });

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
 * (`lazy`, lazy-build.ts); the retry policies an app's config module configures (`retry`) and the WebSocket transport it
 * picks (`ws`). Under the next back end they are the next runtime's.
 */
/** The specifiers `resolveRt` takes (the runtime's modules, the API, `MAIN_RT`'s): kept from an app's aliases. */
const OWN = /^(@tiaforge-ui\/sinter(?:\/next\/[a-z][a-z-]*|\/runtime\/(?:components|lazy)|\/retry|\/ws)?)$/;
const MAIN_RT: Record<string, string> = { [`${SELF}/runtime/components`]: 'components', [`${SELF}/runtime/lazy`]: 'lazy', [`${SELF}/retry`]: 'retry', [`${SELF}/ws`]: 'ws' };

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
 * name: a call of another object's `remove()` only costs bytes) gets api-writes.ts imported first, one that calls
 * `.on(` api-on.ts (task 1.11: api.ts
 * reaches them through its `W`; a page whose app code only reads carries none of it). Null: unchanged.
 */
export function writesHook(code: string, id: string): string | null {
  if (id.includes('/node_modules/') || id.startsWith('\0') || !/\.[cm]?[jt]sx?$/.test(id.split('?')[0]!)) return null;
  if (!/(['"])@tiaforge-ui\/sinter\1/.test(code)) return null;
  // (`.on(`: a page's server-event listener, api-on.ts)
  const on = /\.on\s*\(/.test(code), m = [...(WRITES.test(code) ? ['api-writes'] : []), ...(on ? ['api-on'] : [])];
  // the names it listens to, as string literals: a stream the page's first module opened keeps their events until the
  // page takes it over (sync-open.ts `heard`; another name's are not kept: dev warning 40)
  const n = on ? [...new Set([...code.matchAll(/\.on\s*\(\s*(['"])([^'"\\\n]*)\1\s*,/g)].map((x) => x[2]!))] : [];
  const h = n.length ? `import { heard as sn$heard } from ${JSON.stringify(RT + 'sync-open')};\nsn$heard(${JSON.stringify(n)});\n` : '';
  return m.length ? `${m.map((x) => `import ${JSON.stringify(RT + x)};\n`).join('')}${h}${code}` : null;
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

/**
 * SN551: the page's draw paints nothing, only because of `data-sn-early="off"` on the uses `tags` (emit-draw.ts
 * `lateOnly`): at the first of them the page's source writes, else at its start.
 */
export function lateDrawDiagnostic(html: string, file: string, tags: string[]): Diagnostic {
  const names = tags.map((t) => `\`<${t}>\``), list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]!;
  let line = 1, col = 1;
  for (const t of tags) {
    const m = new RegExp(`<${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\s/>])[^>]*\\sdata-sn-early\\s*=`, 'i').exec(html);
    if (!m) continue;
    const before = html.slice(0, m.index).split('\n');
    line = before.length; col = before.at(-1)!.length + 1;
    break;
  }
  return {
    severity: 'warning', code: 'SN551', file, line, col,
    message: `\`data-sn-early="off"\` on ${list} leaves this page's first paint with nothing the draw renders: on the next back end the draw can render ${names.length > 1 ? 'them' : 'it'}, and without ${names.length > 1 ? 'them' : 'it'} the first frame waits for the first-render file`,
    hint: 'remove the attribute, unless the use must not paint before the runtime (docs/components.md, "Leaving a component out of the early script")',
  };
}

/** whether a use of the page has `data-sn-early="off"` (`NodeDef.lt`) */
const hasLate = (parts: CompiledParts): boolean => [...parts.ir.roots, ...parts.ir.templates.flatMap((t) => t?.nodes ?? [])].some((nd) => nd.lt);

/** A compile's result as vite.ts reads it (main's `CompileResult`), from the parts and the page's module. */
function result(parts: CompiledParts, html: string, module: string, paint = parts.paint): CompileResult {
  return {
    html, module, runtime: parts.runtime, preload: parts.preload, ...(parts.static ? { static: true as const } : {}),
    diagnostics: parts.diagnostics, files: parts.files, ...(parts.globs ? { globs: parts.globs } : {}), ...(parts.pages ? { pages: parts.pages } : {}),
    ...(parts.axes ? { axes: parts.axes } : {}), ...(parts.contentNs ? { contentNs: parts.contentNs } : {}), styles: parts.styles, prefetch: parts.prefetch,
    embed: parts.embed, ...(parts.compute ? { compute: parts.compute } : {}), path: parts.ir.path ?? [], ...(parts.ir.urlArrays ? { urlArrays: parts.ir.urlArrays } : {}),
    ...(parts.prefetchOff ? { prefetchOff: true as const } : {}), ...(parts.permanent ? { permanent: parts.permanent, ...(parts.keptSource ? { keptSource: parts.keptSource } : {}), ...(parts.keptBound ? { keptBound: parts.keptBound } : {}) } : {}), ...(parts.swapOff ? { swapOff: true as const } : {}),
    ...(parts.check ? { check: parts.check } : {}), ...(parts.images ? { images: parts.images } : {}), ...(paint !== undefined ? { paint } : {}),
    ...(parts.unheld ? { unheld: parts.unheld } : {}), ...(parts.waits ? { waits: parts.waits } : {}), ...(parts.remoteWidths ? { remoteWidths: parts.remoteWidths } : {}),
    ...(parts.unlistedOrigins ? { unlistedOrigins: parts.unlistedOrigins } : {}),
    // (the component scripts that load with lazy packages: `data-sn-preload` preloads them too, vite.ts `withPreloads`)
    ...(parts.scripts.some((x) => x.lazy) ? { lazyScripts: parts.scripts.filter((x) => x.lazy).map((x) => ({ module: x.module, lazy: x.lazy!, ...(x.of ? { of: x.of } : {}) })) } : {}),
    // (a page that reads `$url`: its same-page links load in place, so its Speculation Rules leave out its own URLs)
    ...(parts.ir.urlReads ? { sameLinks: true as const } : {}),
  };
}

/**
 * A page's first-render module: the app's config module first (it runs before the mount: `configure()`), then the
 * generated module (which imports the app-facing API on a page with resources). Imports run in the order written.
 */
export function renderModule(code: string, config: string | null): string {
  return (config ? `import ${JSON.stringify(config)};\n` : '') + code;
}

/** What a page whose web fonts load after `load` adds to its first-render module (rt/fonts.ts). */
const FONTS = `\nimport { fonts as sn$fonts } from '${RT}fonts';\nsn$fonts();\n`;

/** The entry id of a first-render bundle: a page's own name in the app, so a source map names the page's code. */
const ENTRY = 'sinter-page.html.js';
/** The rest module's id in its build (beside `ENTRY`). */
const REST_ENTRY = 'sinter-rest.html.js';
/**
 * A module the generator wrote (a page's first-render, draw or rest module, by its id in the nested builds): not an app
 * module, which the app's transforms (`NextDeps.app`'s lazy stubs) leave as it is, as main's page module
 */
export const generatedModule = (id: string): boolean => /[\\/]sinter-(?:page|rest)\.html\.js$/.test(id);

/**
 * One nested build: `code` at `entry`; `mods` more virtual modules by id; `bridge` (a rest module's build): the first
 * script's modules, whose exports the rest module reads from it; `probe`: collect what the bundle holds (`info`).
 * `dyn`: every module a first-render script imports dynamically (a lazy package, a lazy helper module, a lazy
 * component script), by resolved id: its index in the script's mark (`LAZY_MARK`), which becomes its chunk's URL.
 */
interface Job {
  code: string; entry: string; dyn: Map<string, number>; specs: Map<string, string>; mods?: Map<string, string>; bridge?: Bridge | null; probe?: Map<string, string[]> | null; draw?: boolean; clock?: boolean; er?: boolean; props?: boolean; swap?: boolean; keep?: boolean; rows?: number;
  /** the build is the page's draw module's (its `memo()` is `DRAW_MEMO`'s) */
  drawing?: boolean;
  /** the page's transform of the app's modules (`NextDeps.fold`), and whether a message's reference becomes a function */
  fold?: ((code: string, id: string, ref: string | null) => string | null) | null;
  refs?: boolean;
  /** the page's compiled functions and where each was written (with `sourcemap`): the generated modules' maps */
  src?: { fns: string[]; sources: FnSources } | null;
  /** the page being built (its path from the root), for SN325's messages (`NextDeps.guard`) */
  rel?: string;
  /** each module imported dynamically, by resolved id: the modules that import it so (`NextDeps.guard`) */
  dynBy?: Map<string, Set<string>>;
}

/**
 * Why a nested build failed, as its error says (a check's whole message: `SN324 file:line:col …`, each line of it),
 * without Rolldown's heading and the stack.
 */
export const why = (e: unknown): string => {
  const lines = String((e as Error)?.message ?? e).split('\n').filter((l) => l.trim() && !/^Build failed/.test(l) && !/^\s+at /.test(l)).map((l) => l.replace(/^Error: /, ''));
  return lines.join('\n') || String(e);
};

/** `r(f)` is `f`: a message referenced without a call, as `NextDeps.fold` writes it (left in a script: built again) */
const MSG_REF = '\0sinter:msg-ref';

/**
 * `@tiaforge-ui/sinter/memo` in a draw module: the draw runs once, so `memo()` keeps nothing (the function called
 * through, `clear()` there); the rest of the module (`keyOf`, `MEMO_OF`) as it is.
 */
const DRAW_MEMO = '\0sinter:draw-memo:';
const drawMemo = (real: string) => `export * from ${JSON.stringify(real)};\nexport const memo = (f) => { const g = function (...a) { return f.apply(this, a); }; g.clear = () => {}; return g; };\n`;
/** where a first-render script names a lazy chunk (`import("__SN_LAZY_3__")`), until the chunk's URL replaces it */
const LAZY_MARK = /(["'`])__SN_LAZY_(\d+)__\1/g;
type Chunk = { type: string; fileName: string; code?: string; map?: object | null; moduleIds?: string[]; modules?: Record<string, { renderedLength: number }> };
/** `compileHints`: V8 compiles the whole file as it loads (a classic script's first line, as a module's) */
const HINT = '//# allFunctionsCalledOnLoad\n';
/** a source map with one line put first in its file */
const shifted = (map: object): object => ({ ...map, mappings: ';' + (map as { mappings: string }).mappings });

/**
 * The bridge between a page's two scripts (task 1.12): the rest module imports the runtime and app modules the first
 * script holds from it, not again (one runtime: one page context, one request state...). In the rest's build each such
 * module is a virtual one whose exports read `sn$["<key>"]` (a pure call, so an export the rest does not use is
 * dropped); the keys left in its output are what the first script then puts on `sn$`.
 */
interface Bridge {
  /** the first script's modules and their exports */
  mods: Map<string, string[]>;
  /** key -> [module, export], as the rest's build gave them */
  keys: Map<string, [string, string]>;
  /**
   * each module's number in its keys (`s<module>_<export>`), from the sorted list: the rest's build loads the bridged
   * modules in parallel, in no fixed order, so a counter would give an export another key from build to build
   */
  nums?: Map<string, number>;
  /**
   * the keys the rest file kept, by their place in the first script's table (`sn$.b`, an array: its entries cost no
   * names in the first script); the rest module is built again with these in place of the keys (`bridgeModule`)
   */
  dense?: Map<string, number>;
}
const BRIDGED = '\0sn-bridge:';
/**
 * Exports of the runtime's modules that the rest module holds a copy of (size lever 3), rather than read them from
 * the first script: functions that keep no state of their own and whose result does not depend on which copy runs
 * (no module-level object, symbol or class another export shares; env.ts's read its overrides, which only render()
 * sets, never a built page). Read through the bridge, each would be kept in the first script for the rest module
 * alone, or cost an entry of the bridge's table (a copy of one the first script holds costs the rest module instead).
 * Never: state (`env`, `cfg`, `R`, `onFail`…), classes (`SinterError`: `instanceof`), symbols (scope.ts `S`, list.ts `ROW`).
 */
const COPY: Record<string, string[]> = {
  env: ['now', 'timeout', 'clear', 'micro', 'frame', 'send', 'storage', 'session', 'href', 'navigate', 'replace', 'replaceState', 'pushState', 'random', 'listen', 'hidden'],
  model: ['read'],
  api: ['signIn', 'signInTarget', 'loginRedirect', 'takeReturnUrl', 'header', 'onUnauthorized', 'apiOf'],
  res: ['sort', 'at'],
  'res-cache': ['keys'],
  req: ['isAbort'],
  scope: ['sidOf'],
  url: ['REPLACE', 'PUSH'],
  exec: ['exec'],
};
/** A runtime module's own copy in the rest's build (`COPY`): its file under another id. */
const COPIED = '?sn-copy';
/** `COPY`'s names for module `id` (a file of the runtime's), or none. */
const copyOf = (id: string): string[] => {
  const m = /[\\/]next[\\/]rt[\\/]([\w-]+)\.js$/.exec(id);
  return (m && id.startsWith(RT_DIR()) && COPY[m[1]!]) || [];
};
/** The key of export `n` of the first script's module `id`: the same in every build (`Bridge.nums`). */
function keyOf(b: Bridge, id: string, n: string): string {
  b.nums ??= new Map([...b.mods.keys()].sort().map((m, i) => [m, i]));
  return `s${b.nums.get(id)}_${[...(b.mods.get(id) ?? [])].sort().indexOf(n)}`;
}
/** A bridged module's code in the rest's build. */
function bridgeModule(b: Bridge, id: string): string {
  const copy = copyOf(id), all = b.mods.get(id) ?? [], names = all.filter((n) => !copy.includes(n)), out = ['const g = (k) => sn$.b[k];'], ex: string[] = [];
  const own = all.filter((n) => copy.includes(n));
  if (own.length) out.push(`export { ${own.join(', ')} } from ${JSON.stringify(id + COPIED)};`);
  names.forEach((n, i) => {
    const k = keyOf(b, id, n);
    b.keys.set(k, [id, n]);
    out.push(`const v${i} = /* @__PURE__ */ g(${b.dense?.get(k) ?? JSON.stringify(k)});`);
    ex.push(`v${i} as ${/^[A-Za-z_$][\w$]*$/.test(n) ? n : JSON.stringify(n)}`);
  });
  return `${out.join('\n')}\nexport { ${ex.join(', ')} };\n`;
}
/** The keys a rest module's build kept (its first build: `Bridge.dense` from them). */
const keysIn = (b: Bridge, rest: string) => [...new Set([...rest.matchAll(/\bs\d+_\d+\b/g)].map((m) => m[0]))].filter((k) => b.keys.has(k));
/** What the first script adds for the rest module: the bridged exports its build used, on `sn$.b` by their place (`Bridge.dense`). */
function bridgeExports(b: Bridge): string {
  const used = [...(b.dense ?? [])].sort((x, y) => x[1] - y[1]).map(([k]) => k);
  if (!used.length) return '';
  const by = new Map<string, Array<[string, string]>>();
  used.forEach((k, i) => { const [id, n] = b.keys.get(k)!; let l = by.get(id); if (!l) by.set(id, (l = [])); l.push([n, `sn$x${i}`]); });
  const imports = [...by].map(([id, l]) => `import { ${l.map(([n, v]) => `${/^[A-Za-z_$][\w$]*$/.test(n) ? n : JSON.stringify(n)} as ${v}`).join(', ')} } from ${JSON.stringify(id)};`);
  return `\n${imports.join('\n')}\n(globalThis.sn$ ??= {}).b = [${used.map((_, i) => `sn$x${i}`).join(', ')}];\n`;
}

/** What rt/core.ts's `DRAW` reads: replaced in each first-render script's build by whether the page has a draw module. */
const DRAW_FLAG = '__SN_DRAW__';
/** What rt/core.ts's `DEV` reads: false in every build (the dev server serves the runtime's files as they are). */
const DEV_FLAG = '__SN_DEV__';
/** What rt/core.ts's `PROPS` reads: replaced in each page's builds by whether the page's modules use rt/props.ts. */
const PROPS_FLAG = '__SN_PROPS__';
/** What rt/list.ts's `SEL` and `QR` read: replaced in each page's builds by whether its lists use them (`GeneratedPage.rows`). */
const SEL_FLAG = '__SN_SEL__', QR_FLAG = '__SN_QR__';
/** What rt/sync-open.ts's `SWAP` reads: replaced in each page's builds by whether the page is in a swap list. */
const SWAP_FLAG = '__SN_SWAP__';
/** What rt/core.ts's `KEEP` reads: replaced in each page's builds by whether the page swaps and its kept element binds (`PageCode.keep`). */
const KEEP_FLAG = '__SN_KEEP__';
/** What rt/env.ts's `CLOCK` reads: replaced in each first-render script's build by whether its draw module reads the time. */
const CLOCK_FLAG = '__SN_CLOCK__';
/** What rt/components.ts's `ER` reads: replaced in each first-render script's build by whether its draw module runs an early renderer. */
const ER_FLAG = '__SN_ER__';

/** The line of a page's code that loads the module of the pages (gen `GenOpts.prefetch`), until the build knows it. */
const PF_LINE = new RegExp(`^.*import\\("${PREFETCH_MARK}"\\).*\n?`, 'm');

/** The rest module's URL in the first script's code, until the build knows it (gen `split`). */
const REST = '"\u0000sn-rest"';
/** A rest module smaller than this (gzip -9) is not split off (§2.1: "split only where it pays"). */
export const SPLIT_MIN = 1024;

/** A page's code for the builds: the first-render module, its rest module, and the page in one module (no split). */
interface PageCode {
  code: string; rest: string | null; whole: string; late?: boolean; draw?: string | null; rows?: number;
  /** its draw module runs a component's early renderer (gen `GeneratedPage.drawR`): `__SN_ER__` */
  drawR?: true;
  /** with `sourcemap`: the compiled functions and their sources (`Job.src`) */
  src?: { fns: string[]; sources: FnSources } | null;
  /** with `sourcemap` and a draw module: `src` with the functions the draw inlined, as it wrote them (map.ts `drawSources`) */
  drawSrc?: { fns: string[]; sources: FnSources };
  /** the page's literal `<html lang>` (what the messages module's `getLocale()` reads; `NextDeps.fold`) */
  lang?: string | null;
  /** with a draw module: its first frame waits for data the draw cannot draw (`waitsForData`), so the first-render
   *  file is preloaded with the stylesheets (`withScripts`' `preload`) */
  waits?: boolean;
  /** with a draw module, not `waits`: the first frame waits only for data the HTML requests (`<link rel="preload"
   *  as="fetch">`), which the first-render file renders: requested beside the draw script (html.ts `beside`) */
  beside?: boolean;
  /** no draw module: the page's would show none of its content (`GeneratedPage.drawBare`, CONTRACT.md "Draw pass" 14) */
  bare?: boolean;
  /** the head file's code (the CSS branches' facts, the sign-in guard, the early requests: one function of the
   *  build's head file, which the parser waits for before the stylesheets; CONTRACT.md "Draw pass" 12), if any */
  head?: string;
  /** builds: the page uses `data-sn-transition`, so a page load may hold its first paint for a morph (hold.ts) */
  morph?: boolean;
  /** the CSS branches' rules for a `<style>` after the head file (null: none, or in the page's paint stylesheet,
   *  `stylesInSheet`) */
  style?: string | null;
  /** swaps on: the page's swap list (`CompileOptions.swapList`, the nav file it loads) */
  swap?: string;
  /** swaps on, and a kept element of the page binds: its branches and rows are adopted after a swap (rt/core.ts `KEEP`) */
  keep?: boolean;
  /** swaps: the page's early requests as the nav file sends them, at a swap's start (gen/inline.ts `EarlyHead.nav`) */
  navEarly?: string;
  /** swaps: the page's streams for the nav file (`GeneratedPage.streams`: their handover) */
  navStreams?: string;
}

/**
 * The end of a draw script (CONTRACT.md "Draw pass" 7): the page's first-render script (a clone of its
 * `<template id="sn-f">`'s script, `withScripts`: no script URL from a string, Trusted Types), inserted (async: priority
 * low) as soon as the document is parsed (`readystatechange`, or at once: `sn-f` and the templates the first render
 * clones are in), so it is in flight before the page's `load`, which waits for it (the app's code runs before `load`). When the first frame waits for
 * data the draw cannot draw, the HTML preloads it with the stylesheets (`withScripts`). Nothing when the head file's early
 * code sent the visitor to sign in (`self.sn$si`, CONTRACT.md "Draw pass" 12).
 */
/** emit-draw.ts `FIRST_MARK` (the first-render script's template) as the draw module's bundle writes it */
const FIRST = new RegExp(`(["'\`])${FIRST_MARK}\\1`);
/** the nav file's mark of a page's first-render file (its path from the root), until the file is named */
const firstMark = (rel: string) => `@@sn-first:${rel}@@`;
const NAV_FIRST = /(["'`])@@sn-first:(.*?)@@\1/g;
export const drawLoader = (): string =>
  `\n;(function(u,d){function f(t){d.readyState!="loading"&&(d.removeEventListener("readystatechange",f),self.sn$si||(t=d.getElementById(u))&&d.head.append(d.importNode(t.content.firstChild)))}d.addEventListener("readystatechange",f);f()})("sn-f",document);\n`;

/**
 * Whether a page's first frame waits for data its draw cannot draw (CONTRACT.md "Draw pass" 7): a resource requested at
 * mount (no `when`) over HTTP (not a `call`: the app's own code, e.g. Caley's notifications) whose data is not embedded
 * (or is, under a `then`: the draw paints it loading, gen/index.ts `drawIR`), and that the draw does not draw from the early requests' responses nor the HTML requests (`drawn`: requested early,
 * not `cmpGated`, no `then`; or requested by a `<link rel="preload" as="fetch">`). RealWorld's article waits (its body
 * is a component's script), its profile too; its home
 * does not: its articles are drawn, and its tags (a link's) the first-render file requested at the first frame renders
 * soon enough (preloading it too: FCP +24 ms, its articles' LCP the same; measured, CONTRACT.md "Draw pass" 7).
 */
export const waitsForData = (rs: ReadonlyArray<{ name: string; data?: number | null; when?: number | null; call?: unknown; then?: number | null; fx?: 1 }>, drawn: ReadonlySet<string> = new Set()) =>
  rs.some((x) => (x.data == null || (x.then != null && !x.fx)) && x.when == null && !x.call && !(drawn.has(x.name) && x.then == null));

/** The resources a draw module draws from the early requests' responses: those requested early but not `cmpGated`. */
const drawnEarly = (early: string[], parts: { ir: object; fns: string[] }): Set<string> => {
  // (it reads the roots, templates and resources: the parts' IR has them)
  const gated = early.length ? cmpGated(parts.ir as Parameters<typeof cmpGated>[0], parts.fns) : new Set<string>();
  return new Set(early.filter((n) => !gated.has(n)));
};

export function nextBackend(deps: NextDeps): NextBackend {
  let effects0: Set<string> | null = null;
  const effects = () => (effects0 ??= rtSideEffects());
  let r: ResolvedConfig | null = null;
  let dev = false;
  /** builds: each page's first-render module (null: a page with nothing to run), by its path from the root */
  const pages = new Map<string, PageCode | null>();
  /** builds: the modules of the pages the pages' scripts load (`NextDeps.prefetch`), by id, for the lazy chunks' build */
  const pfMods = new Map<string, () => string>();
  /**
   * Swap builds: the app modules that export nothing and do something, by id: their key (once.ts). Their body runs once
   * per document, or per page when what they import keeps state (`decide`, at the chunk).
   */
  const wrapped = new Map<string, string>();
  /** a module's state (once.ts `Scan.state`) by id, for the code it was read from */
  const states = new Map<string, { code: string; state: string | null }>();
  /** builds: each page's early links (gen/inline.ts: its preconnect and preload links) */
  const links = new Map<string, string[]>();
  /** builds: each page's files, once bundled (`generateBundle`): its first-render file, its draw file, its head file */
  const scripts = new Map<string, { src: string; rest?: string; draw?: string; preload?: boolean; beside?: boolean; head?: string; headKey?: number; style?: string | null; nav?: string; lib?: Array<[string, boolean]> }>();
  /** what a page needs that a later task generates: said once per page and list */
  const said = new Map<string, string>();
  /** the pages whose first-render script adds their `data-sn-preload` links after `load` (build/preload.ts) */
  const late = new Set<string>();
  /** each page's `data-sn-path` patterns, by its path from the root: where its HTML is written (`pageFile`) */
  const paths = new Map<string, string[]>();
  /** builds: the lazy chunks a `data-sn-preload` name stands for (build/preload.ts), once they are built */
  let lazyFiles: (spec: string) => string[] | null = () => null;

  const compile = (html: string, o: CompileOptions, rel: string, declared?: { safe: true } | { headers: Record<string, string> } | null): CompileResult => {
    // (`backend: 'next'`: the parts carry what the early code reads, §1.8)
    const parts = deps.compileParts(html, { ...o, backend: 'next' });
    paths.set(rel, parts.ir.path ?? []);
    if (parts.static) { pages.set(rel, null); late.delete(rel); links.delete(rel); return result(parts, parts.html, cssImports(parts, o)); }
    // (a page that swaps is not in the module of the pages: vite.ts `nextPrefetch`)
    const taken = deps.prefetch && !o.dev && !parts.prefetchOff && !o.swapList && deps.prefetchOthers?.(rel) ? (parts.prefetch?.res ?? []).flatMap((x) => (x.n ? [x.n] : [])) : [];
    const opts = {
      helpers: o.helpers, todo: 'skip' as const, ...(o.actions ? { actions: o.actions } : {}), ...(o.apis !== undefined ? { apis: o.apis } : {}),
      ...(o.origins ? { origins: o.origins } : {}), ...(o.locale ? { locale: o.locale } : {}), ...(o.appLocale ? { appLocale: true } : {}), ...(o.contentNs ? { contentNs: o.contentNs } : {}),
      // CSS branches (§3.2): builds, whose paint stylesheet holds their rules
      ...(o.paintCss && !o.dev ? { branches: true } : {}),
      // a build's early code, for the head file (the sign-in guard in it: the first render comes after the first frame);
      // dev has none: the page's module is its entry, a deferred script
      ...(o.dev ? {} : { early: { ...(declared && 'headers' in declared ? { headers: declared.headers } : {}), guard: true, ...(o.swapList ? { nav: true } : {}) } satisfies EarlyConfig }),
      // swaps (rt/swap.ts): builds; dev serves no nav file (every navigation a load)
      ...(o.swapList && !o.dev ? { swap: true } : {}),
      // next-page data (rt/prefetch.ts, rt/res-ahead.ts): builds; the module of the pages is the bundle's (`PF_LINE`)
      // (the taking side only where another page can give: its own description's resources, in an origin of more pages)
      ...(deps.prefetch && !o.dev ? { prefetch: true, ...(taken.length ? { ahead: taken } : {}) } : {}),
    };
    // builds split each page (task 1.12) and draw its first frame (CONTRACT.md "Draw pass"; `shareT`: the templates the
    // draw module carries are left out of the first module, "Draw pass" 9); dev serves it whole. No draw where it would
    // show none of the page's content (`drawBare`, "Draw pass" 14: the parsed HTML is the first frame), nor where the
    // draw emitter does not cover the page (`g.draw` null): the page is generated again without
    const drawing = !o.dev;
    let g = generatePage(parts, { ...opts, ...(o.dev ? {} : { split: REST }), ...(drawing ? { draw: true, shareT: true } : {}) });
    const bare = !!g.drawBare, draw = drawing && !!g.draw && !bare;
    // SN551 (builds and dev): a draw left with nothing to paint by `data-sn-early="off"`; dev, which draws nothing,
    // generates the page's draw for it where a use has the attribute
    const lateDraw = drawing && g.draw ? g.drawLate : o.dev && hasLate(parts) ? generatePage(parts, { ...opts, split: REST, draw: true, shareT: true }).drawLate : undefined;
    if (drawing && !draw) g = generatePage(parts, { ...opts, split: REST });
    // the head file's code: the facts, then the early code (and a page load's morph hold, `generateBundle`)
    const headCode = [g.head, g.early?.script].filter(Boolean).join(';') || null;
    if (g.early?.links.length) links.set(rel, g.early.links); else links.delete(rel);
    if (g.early?.left.length) r?.logger.info(`sinter (backend next): ${rel}: requested by the page's code, not early: ${g.early.left.join('; ')}`);
    const todo = g.todo.join('; ');
    if (todo && said.get(rel) !== todo) { said.set(rel, todo); r?.logger.warn(`sinter (backend next): ${rel}: not generated yet, left out: ${todo}`); }
    // `data-sn-preload`: the chunks' links after `load` (rt/preload.ts), not in <head>; a split page's rest module
    // calls it (`PageCode.late`)
    const later = g.code !== null && !!parts.preload?.length;
    if (later) late.add(rel); else late.delete(rel);
    const code = g.code === null ? null : renderModule(g.code, o.config ?? null);
    // (the CSS branches' rules: a `<style>` after the head file, not a stylesheet file of the page's: one more
    // render-blocking request on a page without a paint stylesheet; in it when the page's own CSP governs styles)
    const style = !o.dev && g.css && !stylesInSheet(parts.html) ? g.css : null;
    pages.set(rel, code === null ? null : {
      code, rest: g.rest ?? null, whole: g.rest ? renderModule(generatePage(parts, { ...opts, ...(draw ? { draw: true, shareT: true } : {}), ...(g.dataT ? { dataT: g.dataT } : {}) }).code!, o.config ?? null) : code, late: later, draw: draw ? g.draw! : null, ...(g.rows ? { rows: g.rows } : {}), ...(draw && g.drawR ? { drawR: true as const } : {}),
      ...(headCode ? { head: headCode } : {}), ...(!o.dev && parts.features?.includes('transition') ? { morph: true } : {}), ...(style ? { style } : {}), ...(o.swapList && !o.dev ? { swap: o.swapList, ...(parts.keptBound?.length ? { keep: true as const } : {}), ...(g.early?.nav ? { navEarly: g.early.nav } : {}), ...(g.streams ? { navStreams: g.streams } : {}) } : {}), ...(parts.sources ? { src: { fns: parts.fns, sources: parts.sources }, ...(draw && g.drawTexts ? { drawSrc: drawSources(parts.fns, parts.sources, g.drawTexts) } : {}) } : {}), lang: (o.locale && o.locale.prefix !== false ? o.locale.name : parts.lang) ?? null,
      ...(drawing && !draw && bare ? { bare: true } : {}),
      ...(() => {
        // (the data the first frame waits for, except what the HTML requests: that the first-render file renders, so it
        // is requested beside the draw, `beside`; "Draw pass" 7)
        const drawn = drawnEarly(g.early?.early ?? [], parts), waits = draw && waitsForData(parts.ir.resources, new Set([...drawn, ...(g.early?.linked ?? [])]));
        return { waits, ...(draw && !waits && waitsForData(parts.ir.resources, drawn) ? { beside: true } : {}) };
      })(),
    });
    // the CSS branches' rules join the page's paint stylesheet (no inline <style>) when its own CSP governs styles
    const paint = g.css && !style ? (parts.paint ?? '') + g.css : parts.paint;
    // dev: the page's entry is its code; a build bundles the code apart (`generateBundle`), the entry keeps the stylesheets
    const out = result(parts, g.html, cssImports(parts, o, paint) + (o.dev && code ? code : ''), paint);
    return lateDraw ? { ...out, diagnostics: [...out.diagnostics, lateDrawDiagnostic(html, o.file, lateDraw)] } : out;
  };

  /** An app module as once.ts reads it: the app's own script (not a package, sinter's, a generated or a virtual module). */
  const appModule = (id: string): boolean => !id.startsWith('\0') && !id.includes('?') && !id.includes('/node_modules/') && id.startsWith(r!.root + '/')
    && !id.startsWith(PKG_DIR()) && /\.[cm]?[jt]sx?$/.test(id) && !generatedModule(id);
  /** SN549's first form: a module with exports whose top level does something runs again on each page a link swaps in */
  const effectsWarning = (id: string, x: { exports: string[]; effects: string[] }) => deps.warn?.(`${relOf(id)} runs again on each page a link swaps in (\`sinter({ swap: true })\`): it exports ${x.exports.slice(0, 3).map((n) => `\`${n}\``).join(', ')}${x.exports.length > 3 ? ', …' : ''}, so each page has its own copy of it, and its top-level code runs again with it (\`${x.effects[0]}\`${x.effects.length > 1 ? `, and ${x.effects.length - 1} more` : ''}): a listener it adds is added again. Move that code into a module that exports nothing (an island the config module imports), which runs once per document`);
  /**
   * Swap builds: what of the modules a once module imports (statically, not sinter's own) keeps state each page has its
   * own copy of (once.ts `Scan.state`): the module, and what. Null: nothing; the module runs once per document.
   */
  const keeper = (ctx: { getModuleInfo(id: string): { code?: string | null; importedIds: readonly string[] } | null }, from: string): { id: string; state: string } | null => {
    const seen = new Set([from]), todo = [...(ctx.getModuleInfo(from)?.importedIds ?? [])];
    while (todo.length) {
      const id = todo.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      // (sinter's runtime finds the page shown through the document's registries: instance(), navigate(); a module
      // that exports nothing gives no value)
      if (id.startsWith('\0') || id.startsWith(PKG_DIR()) || wrapped.has(id)) continue;
      const m = ctx.getModuleInfo(id), code = m?.code;
      if (!m || code == null) continue;
      let st = states.get(id);
      if (!st || st.code !== code) { const x = scan(code); states.set(id, (st = { code, state: x ? x.state : /\S/.test(code) ? 'its code' : null })); }
      if (st.state) return { id, state: st.state };
      todo.push(...m.importedIds);
    }
    return null;
  };

  /** The nested build's config: one classic script from `job`'s code, resolved as the app resolves (its aliases). */
  const config = (job: Job, rolldown: boolean): InlineConfig => {
    const c = r!;
    // (a generated module with its map back to the HTML, when the app's build writes maps: gen/map.ts)
    const mapped = (code: string, id: string) => { const m = job.src && c.build.sourcemap ? pageMap(code, job.src.fns, job.src.sources, id) : null; return m ? { code, map: m } : code; };
    return {
      configFile: false, root: c.root, base: c.base, mode: c.mode, logLevel: 'silent', publicDir: false, define: c.define,
      resolve: { alias: c.resolve.alias, conditions: c.resolve.conditions, dedupe: c.resolve.dedupe, preserveSymlinks: c.resolve.preserveSymlinks },
      plugins: [{
        name: 'sinter:next-render-entry', enforce: 'pre',
        async resolveId(id, importer) {
          if (id === job.entry || job.mods?.has(id) || id.startsWith(BRIDGED) || id.startsWith(DRAW_MEMO)) return id;
          if (id === MSG_REF) return { id, moduleSideEffects: false };
          // (the first script's imports of what the rest module reads from it are by resolved id, `bridgeExports`: a
          // virtual module's too, a lazy package's loader)
          if (id.startsWith('\0') && importer === job.entry) return id;
          // (by its name, or its file: an app's alias may name it so)
          if (job.drawing && !importer?.startsWith(DRAW_MEMO) && (id === MEMO_SPEC || /[/\\]memo\.[jt]s$/.test(id))) {
            const real = id === MEMO_SPEC ? await this.resolve(id, importer, { skipSelf: true }) : { id, external: false };
            if (real && !real.external && isMemo(real.id)) return { id: DRAW_MEMO + real.id, moduleSideEffects: false };
          }
          if (id.endsWith(COPIED)) return { id, moduleSideEffects: false };
          const rt = resolveRt(id, effects()), b = job.bridge;
          if (!b) return rt;
          // (the rest module's build: a module the first script holds is read from it)
          const to = rt ?? await this.resolve(id, importer, { skipSelf: true });
          return to && !(to as { external?: unknown }).external && b.mods.has(to.id) ? { id: BRIDGED + to.id, moduleSideEffects: false } : to;
        },
        load: (id) => (id === job.entry || job.mods?.has(id) ? mapped(id === job.entry ? job.code : job.mods!.get(id)!, id) : id === MSG_REF ? 'export const r = (f) => f;\n' : id.startsWith(DRAW_MEMO) ? drawMemo(id.slice(DRAW_MEMO.length)) : job.mods?.get(id) ?? (id.startsWith(BRIDGED) ? bridgeModule(job.bridge!, id.slice(BRIDGED.length))
          : id.endsWith(COPIED) ? readFileSync(id.slice(0, -COPIED.length), 'utf8') : null)),
        generateBundle(_, bundle) {
          // SN325: what the page's script holds statically (not its draw module: the first script holds the same)
          if (deps.guard && job.rel && !job.drawing) {
            const by = job.dynBy, names = new Map([[job.entry, job.rel], ...[...(job.mods?.keys() ?? [])].map((k) => [k, job.rel!] as [string, string])]);
            deps.guard({
              getModuleIds: () => this.getModuleIds(), error: (m) => this.error(m),
              getModuleInfo: (id) => { const m = this.getModuleInfo(id); return m && { importedIds: m.importedIds, dynamicImporters: [...(by?.get(id) ?? [])] }; },
            }, { entry: job.entry, names });
          }
          // (a probe: the modules the first script holds, and their exports)
          if (job.probe) for (const c of Object.values(bundle)) for (const id of (c as Chunk).moduleIds ?? []) job.probe.set(id, [...(this.getModuleInfo(id)?.exports ?? [])]);
        },
        // every dynamic import is a chunk of its own, built apart (`lazyChunks`): never part of the first-render script
        async resolveDynamicImport(spec, importer) {
          if (typeof spec !== 'string') return null;
          const at = await this.resolve(spec, importer, { skipSelf: true });
          if (!at || at.external) return null;
          let i = job.dyn.get(at.id);
          if (i === undefined) job.dyn.set(at.id, (i = job.dyn.size));
          // (the specifier it is imported by: `data-sn-preload` names packages, build/preload.ts; of several, the least
          // (string order), not the first resolved: resolutions finish in any order, `bundleAll`)
          const was = job.specs.get(at.id);
          if (was === undefined || spec < was) job.specs.set(at.id, spec);
          if (importer) { job.dynBy ??= new Map(); let s = job.dynBy.get(at.id); if (!s) job.dynBy.set(at.id, (s = new Set())); s.add(importer); }
          return { id: `__SN_LAZY_${i}__`, external: true };
        },
        // (`__SN_DRAW__`: the runtime's adoption of a draw pass, rt/core.ts `DRAW`, only in a page that has one; a
        // transform, not a define: one builder serves every page)
        async transform(code, id) {
          // (main's checks of an app module, as written: `NextDeps.check`)
          if (deps.check && id !== job.entry && !job.mods?.has(id) && !id.startsWith('\0')) await deps.check(this, code, id);
          // (`__SN_DEV__`: the dev module's hooks, rt/core.ts `DEV`: never in a build)
          if (code.includes(DRAW_FLAG) || code.includes(CLOCK_FLAG) || code.includes(ER_FLAG) || code.includes(DEV_FLAG) || code.includes(PROPS_FLAG) || code.includes(SWAP_FLAG) || code.includes(KEEP_FLAG) || code.includes(SEL_FLAG) || code.includes(QR_FLAG)) return { code: code.replace(/(?<!declare const )\b__SN_SEL__\b/g, job.rows! & 1 ? 'true' : 'false').replace(/(?<!declare const )\b__SN_QR__\b/g, job.rows! & 2 ? 'true' : 'false').replace(/(?<!declare const )\b__SN_DRAW__\b/g, job.draw ? 'true' : 'false').replace(/(?<!declare const )\b__SN_CLOCK__\b/g, job.clock ? 'true' : 'false').replace(/(?<!declare const )\b__SN_ER__\b/g, job.er ? 'true' : 'false').replace(/(?<!declare const )\b__SN_PROPS__\b/g, job.props ? 'true' : 'false').replace(/(?<!declare const )\b__SN_SWAP__\b/g, job.swap ? 'true' : 'false').replace(/(?<!declare const )\b__SN_KEEP__\b/g, job.keep ? 'true' : 'false').replace(/(?<!declare const )\b__SN_DEV__\b/g, 'false'), map: null };
          // (the page's messages and language, in the app's modules: `NextDeps.fold`)
          const f = job.fold?.(code, id, job.refs === false ? null : MSG_REF) ?? null, w = writesHook(f ?? code, id);
          return w !== null || f !== null ? { code: w ?? f!, map: null } : null;
        },
      },
      // (the module of the pages, a lazy chunk: `resolveDynamicImport` above resolves through the other plugins)
      { name: 'sinter:next-prefetch', resolveId: (id) => (pfMods.has(id) ? id : null) },
      {
        // swap builds: an app module that exports nothing and does something runs once per document (once.ts); one
        // with exports stays per page, and its top-level code is SN549's
        name: 'sinter:next-once', enforce: 'post',
        transform(code, id) {
          if (!job.swap || job.drawing || id === job.entry || job.mods?.has(id) || !appModule(id)) return null;
          const x = scan(code);
          if (!x || !x.effects.length) return null;
          if (x.exports.length) { effectsWarning(id, x); return null; }
          const k = onceKey(relOf(id)), out = once(code, k);
          if (out === null) return null;
          wrapped.set(id, k);
          return { code: out, map: null };
        },
        // (the guard, once the graph is known: per page when what the module imports keeps state; the same length)
        renderChunk(code, chunk) {
          if (!code.includes('__SN_ONCE_')) return null;
          const keys = new Map([...wrapped].map(([id, k]) => [k, id]));
          return {
            code: code.replace(PLACEHOLDER, (_, k: string) => {
              const id = keys.get(k), by = id && chunk.moduleIds.includes(id) ? keeper(this, id) : null;
              if (id && by) deps.warn?.(`${relOf(id)} exports nothing, but runs again on each page a link swaps in (\`sinter({ swap: true })\`): it imports ${relOf(by.id)}, which keeps state each page has its own copy of (\`${by.state}\`), and run once it would act on the first page's copy only. Keep that state on the document (\`const x = (globalThis.myApp ??= new Map())\`), or out of the modules it imports, for it to run once`);
              return decided(k, !!id && !by);
            }),
            map: null,
          };
        },
      },
      ...(deps.app ? [deps.app()] : []),
      // (the app's own `import()`: a chunk that does not load is a stale page; not in a draw module, which runs no action)
      stalePlugin((id) => !!job.drawing || generatedModule(id) || id.startsWith(PKG_DIR()))],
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
  const bundleAll = async (bundle: Record<string, unknown>): Promise<{ out: Map<string, { first: Chunk; rest: Chunk | null; draw: Chunk | null }>; navs: Map<string, Chunk>; dyn: Map<string, number>; specs: Map<string, string> }> => {
    const vite = await deps.vite();
    const rolldown = 'rolldownVersion' in vite;
    const job: Job = { code: '', entry: `${r!.root}/${ENTRY}`, dyn: new Map(), specs: new Map() };
    let run: () => Promise<unknown>;
    if (typeof vite.createBuilder === 'function') {
      const builder = await vite.createBuilder(config(job, rolldown), true);
      const env = Object.values(builder.environments)[0]!;
      run = () => builder.build(env);
    } else run = () => vite.build(config(job, rolldown));
    const out = new Map<string, { first: Chunk; rest: Chunk | null; draw: Chunk | null }>(), failed: string[] = [];
    job.dyn.clear();
    job.specs.clear();
    const late = deps.fonts ? await deps.fonts(bundle, [...pages].filter(([, c]) => c !== null).map(([rel]) => rel)) : new Set<string>();
    // (every page is tried: a build that fails names each page that did, and why)
    const build = async (): Promise<Chunk> => {
      const res = await run();
      const chunks = ((Array.isArray(res) ? res[0] : res) as { output: Chunk[] }).output.filter((c) => c.type === 'chunk');
      if (chunks.length !== 1) throw new Error(`it came out as ${chunks.length} chunks; it must be one file`);
      return chunks[0]!;
    };
    // a message referenced without a call left in the script (`MSG_REF`): built again with those references as written
    // (they read the messages module, as main's early scripts do: the function in its place is not the module's)
    const one = async (): Promise<Chunk> => {
      job.refs = true;
      const c = await build();
      if (!((c as { modules?: Record<string, { renderedLength: number }> }).modules?.[MSG_REF]?.renderedLength)) return c;
      job.refs = false;
      try { return await build(); } finally { job.refs = true; }
    };
    // (one entry id for every nested build: the builder's input)
    const reset = () => { job.mods = undefined; job.bridge = null; job.probe = null; };
    pfMods.clear();
    for (const [rel, p0] of [...pages].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (p0 === null) continue;
      // next-page data: the line that loads the module of the pages points at its origin's, or goes (none to load)
      const pf = deps.prefetch?.(rel) ?? null;
      if (pf) pfMods.set(pf.id, pf.code);
      const fix = (x: string) => x.replace(PF_LINE, (l) => (pf ? l.replace(PREFETCH_MARK, pf.id) : ''));
      const p = { ...p0, code: fix(p0.code), whole: fix(p0.whole), rest: p0.rest && fix(p0.rest) };
      const fonts = late.has(rel) ? FONTS : '';
      try {
        reset();
        let first: Chunk | null = null, rest: Chunk | null = null, draw: Chunk | null = null;
        // the draw module (no runtime in it), then the page's scripts with the runtime's adoption of it (`DRAW_FLAG`)
        job.draw = job.clock = job.er = false;
        job.props = p.whole.includes(`${RT}props`);
        job.swap = !!p.swap;
        job.keep = !!p.keep;
        job.rows = p.rows ?? 0;
        job.fold = deps.fold?.(rel, p.lang ?? null) ?? null;
        job.rel = rel;
        job.src = p.src ?? null;
        job.dynBy = new Map();
        if (p.draw) { job.code = p.draw; job.drawing = true; job.src = p.drawSrc ?? job.src; try { draw = await one(); } finally { job.drawing = false; job.src = p.src ?? null; } job.draw = true; job.clock = p.draw.includes('self.sn$t'); job.er = !!p.drawR; }
        if (p.rest) {
          // the first script as it is (what it holds), the rest module against it, then the first script again with
          // what the rest module reads from it and the rest module's URL
          const mods = new Map<string, string[]>();
          job.code = p.code + fonts;
          job.probe = mods;
          await one();
          reset();
          const bridge: Bridge = { mods, keys: new Map() };
          const gen = `${r!.root}/${REST_ENTRY}`;
          job.code = `import f from ${JSON.stringify(gen)};\nsn$.r(f);\n` + (p.late ? PRELOAD : '');
          job.mods = new Map([[gen, p.rest]]);
          job.bridge = bridge;
          rest = await one();
          // again with the keys it kept as places in the first script's table (`Bridge.dense`): the same code
          const kept = keysIn(bridge, rest.code!);
          if (kept.length) {
            bridge.dense = new Map(kept.map((k, i) => [k, i]));
            rest = await one();
            const left = keysIn(bridge, rest.code!);
            if (left.length) throw new Error(`the rest module's second build kept other bridge keys (${left.join(', ')})`);
          }
          reset();
          if (gzipSync(rest.code!, { level: 9 }).length < SPLIT_MIN) rest = null;
          else {
            const url = restName(rel, (deps.compileHints ? HINT : '') + rest.code!);
            job.code = p.code.replace(REST, '1') + fonts + bridgeExports(bridge);
            first = await one();
            rest = { type: 'chunk', fileName: url, code: rest.code, map: rest.map };
          }
        }
        if (!first) { job.code = (p.rest ? p.whole : p.code) + fonts + (p.late ? PRELOAD : ''); first = await one(); }
        out.set(rel, { first, rest, draw });
      } catch (e) {
        failed.push(`${rel}: ${why(e)}`);
      }
    }
    if (failed.length) throw new Error(`sinter: the first-render script of ${failed.length} page(s) did not build:\n${failed.join('\n')}`);
    // the nav file of each swap list (rt/swap.ts): one classic script per build and origin, the list in it
    const navs = new Map<string, Chunk>();
    for (const list of new Set([...pages.values()].flatMap((p) => (p?.swap ? [p.swap] : [])))) {
      reset();
      // each page: its paths, the names it keeps, its first-render file (`f`, filled in once the files are named:
      // `firstMark`), its early requests (`e`)
      const items = (deps.swapPages?.(list) ?? []).map((p) => {
        const pc = p.r != null ? pages.get(p.r) : undefined;
        return `{m:${JSON.stringify(p.m)}${p.k.length ? `,k:${JSON.stringify(p.k)}` : ''}${pc ? `,f:${JSON.stringify(firstMark(p.r!))}` : ''}${pc?.navEarly ? `,e:${pc.navEarly}` : ''}${pc?.navStreams ? `,y:${pc.navStreams}` : ''}}`;
      });
      // (a page with streams: their handover, rt/swap-streams.ts)
      const sy = (deps.swapPages?.(list) ?? []).some((p) => p.r != null && pages.get(p.r)?.navStreams);
      Object.assign(job, { draw: false, clock: false, er: false, fold: null, rel: undefined, src: null, dynBy: new Map(), code: `import { swap } from '${RT}swap';\n${sy ? `import { streams } from '${RT}swap-streams';\n` : ''}swap([${items.join(',')}]${sy ? ', streams' : ''});\n` });
      navs.set(list, await one());
    }
    // The lazy chunks by their modules' ids, not in the order they were met: the hooks of a build's dynamic imports run
    // together and finish in any order (`resolveDynamicImport` awaits a resolution), so that order (and the indices,
    // which only name a chunk until its URL replaces them) changes with the machine's load. The lazy build's input
    // order changes its chunks (the order of a shared chunk's imports, and its file's hash), and the preload's files
    // (`lazyFilesOf`) are in this order.
    const byId = ([a]: [string, unknown], [b]: [string, unknown]) => (a < b ? -1 : a > b ? 1 : 0);
    return { out, navs, dyn: new Map([...job.dyn].sort(byId)), specs: new Map([...job.specs].sort(byId)) };
  };

  /**
   * The lazy chunks of every first-render script (`Job.dyn`): one ES build of them all, with their shared code split
   * into chunks of its own, as the app's build would; the files, and each module's chunk by its index.
   */
  const lazyChunks = async (dyn: Map<string, number>): Promise<{ files: Chunk[]; of: Map<number, string>; keysOf: Map<number, Set<string>> }> => {
    const vite = await deps.vite(), c = r!, rolldown = 'rolldownVersion' in vite;
    const names = new Set<string>(), input: Record<string, string> = {}, keys = new Map<string, string[]>();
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
      plugins: [{
        name: 'sinter:next-lazy', enforce: 'pre', resolveId: (id) => (Object.values(input).includes(id) && id.startsWith('\0') ? id : resolveRt(id, effects())),
        // (the module of the pages, `pfMods`)
        load: (id) => pfMods.get(id)?.() ?? null,
        async transform(code, id) {
          if (deps.check && !id.startsWith('\0')) await deps.check(this, code, id);
          // (the messages each module calls: the pages that load it register their entries, `keysOf`)
          const m = deps.lazyMessages?.scan(code, id);
          if (m?.keys.length) keys.set(id.replace(/[?#].*$/, ''), m.keys);
          const w = writesHook(m?.code ?? code, id);
          return w ?? (m?.code ? { code: m.code, map: null } : null);
        },
      }, ...(deps.app ? [deps.app()] : [])],
      build: {
        outDir: c.build.outDir, assetsDir: c.build.assetsDir, emptyOutDir: false, write: false, minify: c.build.minify, target: c.build.target, sourcemap: false,
        modulePreload: false, copyPublicDir: false, reportCompressedSize: false,
        [rolldown ? 'rolldownOptions' : 'rollupOptions']: { input, preserveEntrySignatures: 'exports-only', output: { format: 'es', entryFileNames: name, chunkFileNames: name } },
      },
    } as InlineConfig);
    const files = ((Array.isArray(res) ? res[0] : res) as { output: Array<Chunk & { isEntry?: boolean; name?: string; imports?: string[]; dynamicImports?: string[] }> }).output.filter((x) => x.type === 'chunk');
    const of = new Map<number, string>(), keysOf = new Map<number, Set<string>>();
    for (const [id, i] of dyn) {
      const n = Object.keys(input).find((k) => input[k] === id)!;
      const f = files.find((x) => x.isEntry && x.name === n);
      if (!f) throw new Error(`sinter: the lazy chunk of ${id} was not built`);
      of.set(i, f.fileName);
      // the messages its modules call, and those of the chunks it imports (or loads in turn)
      const ks = new Set<string>(), seen = new Set<string>(), todo = [f.fileName];
      while (todo.length) {
        const x = files.find((y) => y.fileName === todo.pop());
        if (!x || seen.has(x.fileName)) continue;
        seen.add(x.fileName);
        for (const m of x.moduleIds ?? []) for (const k of keys.get(m.replace(/[?#].*$/, '')) ?? []) ks.add(k);
        todo.push(...(x.imports ?? []), ...(x.dynamicImports ?? []));
      }
      if (ks.size) keysOf.set(i, ks);
    }
    return { files, of, keysOf };
  };
  /** The rest module's file name (its content's hash). */
  const restName = (rel: string, code: string) => posix.join(r!.build.assetsDir, `${rel.replace(/\.html$/, '').replace(/[^\w-]+/g, '-')}-rest-${createHash('sha256').update(code).digest('base64url').slice(0, 8)}.js`);

  const relOf = (file: string) => relative(r!.root, file).split(sep).join('/');
  /** a page's URL base for its assets: the base, or relative to the page under a relative base (as Vite writes) */
  const pageBase = (rel: string) => { const b = r!.base; return b === '' || b.startsWith('.') ? '../'.repeat(rel.split('/').length - 1) || './' : b; };
  /**
   * The same for a URL a script names (resolved against the document): from where the page's HTML is written, a
   * directory's index for a page that moves (`blog/post.html` as `blog/post/index.html`, one folder deeper). The HTML's
   * own URLs are from its source file: the build moves them with it.
   */
  const scriptBase = (rel: string) => pageBase(pageFile(rel, r!.base, paths.get(rel) ?? []));

  /**
   * SN523 (main's first-paint budget, docs/first-paint.md): per page, what runs before its first drawn frame, its draw
   * script and the head file (gzip -9, caps.ts's "bytes before first paint"); over the budget, a warning naming the
   * draw's largest modules. A page without a draw has the head file only, which holds no app code.
   */
  const firstPaintBudget = (b: NonNullable<NextDeps['budget']>, paints: Map<string, { file: string; gz: number; modules: Record<string, { renderedLength: number }> }>, head: { file: string; gz: number } | null) => {
    const kb = (n: number) => `${(n / 1000).toFixed(1)} kB`;
    // (a module by its path from the app's root; sinter's own from its package, the generated draw code by its page)
    const modName = (rel: string, id: string) => {
      const f = id.replace(/^\0/, '').replace(/[?#].*$/, ''), own = relative(PKG_DIR(), f);
      return f.endsWith(`/${ENTRY}`) ? `the draw code of ${rel}` : own.startsWith('..') || own.startsWith(sep) ? relOf(f) : `sinter's ${own.split(sep).join('/')}`;
    };
    for (const [rel, s] of [...scripts].sort(([a], [b2]) => (a < b2 ? -1 : 1))) {
      const d = paints.get(rel), h = s.head && head ? head : null, gz = (d?.gz ?? 0) + (h?.gz ?? 0);
      if (gz <= b.bytes) continue;
      const parts = [d ? `${d.file} ${kb(d.gz)} gzip` : '', h ? `${h.file} ${kb(h.gz)} gzip (shared)` : ''].filter(Boolean).join(' + ');
      const top = Object.entries(d?.modules ?? {}).filter(([, m]) => m.renderedLength > 0).sort((x, y) => y[1].renderedLength - x[1].renderedLength).slice(0, 5)
        .map(([id, m]) => `${modName(rel, id)} ${kb(m.renderedLength)}`);
      b.warn(`draw script of ${rel}: ${parts}, over the first-paint budget of ${kb(b.bytes)}. It runs before the page's first drawn frame: keep heavy helpers and early renderers out of what it draws (\`data-sn-early="off"\` on the element, or the package in \`sinter({ lazy })\`), or raise the budget${top.length ? `. Largest (before gzip): ${top.join(', ')}` : ''}`);
    }
  };

  const plugin: Plugin = {
    name: 'sinter:next',
    enforce: 'pre',
    // the runtime's modules and the app-facing API are this plugin's to resolve (`resolveRt`): an app's alias of the
    // package's names (`@tiaforge-ui/sinter/<x>` to main's sources, as a monorepo or test/vite's apps write) must not
    // take them. A plugin's aliases come before the app's (Vite's mergeAlias); this one keeps the name, which the alias
    // plugin then resolves through the plugins. The nested builds get it with the app's (`config`).
    config: () => ({ resolve: { alias: [{ find: OWN, replacement: '$1' }] } }),
    configResolved(c) {
      r = c;
      dev = c.command === 'serve';
      c.logger.info(`sinter: backend next${dev ? ' (dev: a module script)' : ''}`);
      // dev: the runtime's files are served from wherever sinter is (a link outside the app's root)
      const allow = (c.server.fs as { allow?: string[] }).allow;
      if (dev && Array.isArray(allow)) { const at = realpathSync(RT_DIR()); if (!allow.includes(at)) allow.push(at); }
    },
    buildStart() { if (!dev) { pages.clear(); scripts.clear(); links.clear(); late.clear(); } },
    resolveId(id) { return resolveRt(id, effects()); },
    // (dev: the app's modules are served through this plugin)
    transform(code, id) { return dev ? writesHook(code, id) : null; },
    async generateBundle(_, bundle) {
      if (dev) return;
      const c = r!, sourcemap = c.build.sourcemap;
      const { out: built, navs, dyn, specs } = await bundleAll(bundle);
      // the nav files (rt/swap.ts), by swap list: named once the pages' first-render files are (below)
      const navFile = new Map<string, string>();
      const navEmit = () => { for (const [list, ch] of navs) {
        const code = ch.code!.replace(/\n?\/\/# sourceMappingURL=\S*\s*$/, '').replace(NAV_FIRST, (_, q: string, rel: string) => {
          const f = scripts.get(rel)?.src, b = f && scriptBase(rel);
          // (a page's own base, relative: its URL is not one string for every page; the swap preloads none)
          return q + (f && b && /^(\/|https?:)/.test(b) ? b + f : '') + q;
        });
        const fileName = posix.join(c.build.assetsDir, `app-nav${list.replace(/^.*?swap|\.js$/g, '').replace(/[^\w-]+/g, '-')}-${createHash('sha256').update(code).digest('base64url').slice(0, 8)}.js`);
        this.emitFile({ type: 'asset', fileName, source: code });
        navFile.set(list, fileName);
        c.logger.info(`sinter: the swap's nav file ${(gzipSync(code, { level: 9 }).length / 1000).toFixed(1)} kB gzip, loaded after each page's rest module`);
      } };
      const heads: Array<[string, string]> = [];
      // (SN523: each page's draw script, its gzip size and modules, checked against the budget once the head file's is known)
      const paints = new Map<string, { file: string; gz: number; modules: Record<string, { renderedLength: number }> }>();
      // (every page with a script swaps: a load between two of them is rare, a click before the nav file has run)
      const allSwap = [...pages.values()].every((p) => !p || !!p.swap);
      // the lazy chunks: files of the app's build; each first-render script imports its own by URL
      const lazy = dyn.size ? await lazyChunks(dyn) : null;
      lazyFiles = lazy ? lazyFilesOf(specs, dyn, lazy) : () => null;
      for (const f of lazy?.files ?? []) this.emitFile({ type: 'asset', fileName: f.fileName, source: f.code! });
      // a lazy chunk's URL: from the base (an absolute base), else from the page's URL (`document.baseURI`): an
      // `import()` in a classic script resolves against the script's own URL, which for a file is in the assets folder
      const urls = (rel: string, code: string) => (lazy ? code.replace(LAZY_MARK, (_, _q, i: string) => {
        const f = lazy.of.get(+i)!, b = scriptBase(rel);
        return b.startsWith('/') ? JSON.stringify(b + f) : `new URL(${JSON.stringify(b + f)}, document.baseURI).href`;
      }) : code);
      for (const [rel, { first: chunk, rest, draw }] of built) {
        const waits = !!pages.get(rel)?.waits;
        // the rest module: a file (with its map)
        if (rest) {
          let code = urls(rel, rest.code!.replace(/\n?\/\/# sourceMappingURL=\S*\s*$/, ''));
          if (deps.compileHints) code = HINT + code;
          if (rest.map && sourcemap) {
            const map = JSON.stringify(deps.compileHints ? shifted(rest.map) : rest.map);
            if (sourcemap === 'inline') code += `\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(map).toString('base64')}\n`;
            else {
              this.emitFile({ type: 'asset', fileName: `${rest.fileName}.map`, source: map });
              if (sourcemap !== 'hidden') code += `\n//# sourceMappingURL=${posix.basename(rest.fileName)}.map\n`;
            }
          }
          this.emitFile({ type: 'asset', fileName: rest.fileName, source: code });
          c.logger.info(`sinter: ${rel}: rest module ${(gzipSync(code, { level: 9 }).length / 1000).toFixed(1)} kB gzip, requested at the end of the mount`);
        }
        // (the nested build's own map comment names its file: this build writes its own)
        let code = chunk.code!.replace(/\n?\/\/# sourceMappingURL=\S*\s*$/, '');
        // the entries of the messages its lazy chunks (and its rest module's) call, in the page's language: after its
        // code, which runs before any lazy chunk can (a lazy chunk's calls read the messages module's state)
        if (lazy?.keysOf.size && deps.lazyMessages) {
          const ks = new Set<string>();
          for (const t of [chunk.code!, rest?.code ?? '']) for (const [, , i] of t.matchAll(LAZY_MARK)) for (const k of lazy.keysOf.get(+i!) ?? []) ks.add(k);
          if (ks.size) code += '\n' + deps.lazyMessages.dict(rel, ks).trimEnd();
        }
        // (its lazy chunks' URLs)
        code = urls(rel, code);
        if (deps.compileHints) code = HINT + code;
        c.logger.info(`sinter: ${rel}: first render ${(gzipSync(code, { level: 9 }).length / 1000).toFixed(1)} kB gzip, ${draw ? 'one file the draw script requests' : `one async file at the end of the body${pages.get(rel)?.bare ? ' (no draw script: it would show none of the page\'s content)' : ''}`}`);
        const name = rel.replace(/\.html$/, '').replace(/[^\w-]+/g, '-');
        const fileName = posix.join(c.build.assetsDir, `${name}-${createHash('sha256').update(code).digest('base64url').slice(0, 8)}.js`);
        if (chunk.map && sourcemap) {
          const map = JSON.stringify(deps.compileHints ? shifted(chunk.map) : chunk.map);
          if (sourcemap === 'inline') code += `\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(map).toString('base64')}\n`;
          else {
            this.emitFile({ type: 'asset', fileName: `${fileName}.map`, source: map });
            if (sourcemap !== 'hidden') code += `\n//# sourceMappingURL=${posix.basename(fileName)}.map\n`;
          }
        }
        this.emitFile({ type: 'asset', fileName, source: code });
        // the head file's code (one file for every page, below)
        const pc = pages.get(rel);
        // (a page load's morph hold first, hold.ts: on a page that uses `data-sn-transition` and has a draw module, whose
        // draw script names the pair; unless every page of the build swaps: then its links and Back are the swap's,
        // which holds and names the pair itself, rt/swap.ts. Only a page that has a head function already: the head file
        // is parser-blocking, and one more blocking request on a page without one cost a first visit FCP +224 ms
        // (e2e/navigation's list, CSP <meta>, throttled, 7 runs))
        const morph = !!pc?.morph && !allSwap && !!draw && !!pc.head, head = [morph ? HOLD_CALL : '', pc?.head].filter(Boolean).join(';');
        if (head) heads.push([rel, head]);
        const style = pc?.style ? { style: pc.style } : {};
        const rs = { ...(rest ? { rest: rest.fileName } : {}) };
        if (!draw) { scripts.set(rel, { src: fileName, ...rs, ...style }); continue; }
        // (the module loads the first-render file itself, emit-draw.ts `selfStart`; else, a module the build did not
        // generate, the loader after it)
        const raw = draw.code!.replace(/\n?\/\/# sourceMappingURL=\S*\s*$/, '');
        const dcode = (FIRST.test(raw) ? raw : raw + drawLoader()) + (morph ? '\n' + NAME : '');
        const dname = posix.join(c.build.assetsDir, `${name}-draw-${createHash('sha256').update(dcode).digest('base64url').slice(0, 8)}.js`);
        // (its map, when the app's build writes maps: the draw module's sources, for byte attribution; none by default)
        if (draw.map && sourcemap) this.emitFile({ type: 'asset', fileName: `${dname}.map`, source: JSON.stringify(draw.map) });
        this.emitFile({ type: 'asset', fileName: dname, source: dcode + (draw.map && sourcemap === true ? `\n//# sourceMappingURL=${posix.basename(dname)}.map\n` : '') });
        const dgz = gzipSync(dcode, { level: 9 }).length;
        paints.set(rel, { file: dname, gz: dgz, modules: draw.modules ?? {} });
        c.logger.info(`sinter: ${rel}: draw script ${(dgz / 1000).toFixed(1)} kB gzip, async in <head>; the first-render script ${waits ? 'preloaded with the stylesheets (the first frame waits for data)' : pages.get(rel)?.beside ? 'requested beside it (the first frame waits for data the HTML requests)' : 'requested at the first frame'}`);
        scripts.set(rel, { src: fileName, draw: dname, ...rs, ...(waits ? { preload: true } : pages.get(rel)?.beside ? { beside: true } : {}), ...style });
      }
      navEmit();
      for (const [rel, s] of scripts) { const sw = pages.get(rel)?.swap; if (sw && navFile.has(sw)) s.nav = navFile.get(sw)!; }
      // swaps on: every page's first-render and rest files of each page of the swap list, for the head's
      // `<template id="sn-s">` (html.ts): the scripts a swap runs, made by the parser of the page loaded (rt/swap.ts
      // `live`). From the page's base, as its other URLs (`transformIndexHtml`): with a relative base, relative to the
      // page, so a swap finds a file there only from a page at the same folder depth (else a load)
      for (const [rel, s] of scripts) {
        const sw = pages.get(rel)?.swap;
        if (!sw || !s.nav) continue;
        s.lib = [...scripts].filter(([x]) => pages.get(x)?.swap == sw).flatMap(([, t]): Array<[string, boolean]> => [[t.src, false], ...(t.rest ? [[t.rest, true] as [string, boolean]] : [])]);
      }
      // every page's head code in one file, which the browser caches across pages (a file per page: the parser waits a
      // round trip for the next page's head file on every cross-page load, RealWorld home -> login shown 393 ms against
      // 247), each page's picked by its script element's `data-sn-head` (the same code once)
      let head: { file: string; gz: number } | null = null;
      if (heads.length) {
        const codes = [...new Set(heads.map(([, x]) => x))];
        // (swaps on: the table stays, `self.sn$H`, for the swap to run the next page's function: rt/swap.ts; and `sn$w`,
        // which runs a first-render file's mount and keeps its page, gen/index.ts)
        const all = withHold(`${navs.size ? 'self.sn$w=f=>self.sn$p=f();(self.sn$H=' : ''}[${codes.map((x) => `function(){${x}}`).join(',')}]${navs.size ? ')' : ''}[+document.currentScript.dataset.snHead]()`, codes.some((x) => x.startsWith(HOLD_CALL)));
        const hname = posix.join(c.build.assetsDir, `app-head-${createHash('sha256').update(all).digest('base64url').slice(0, 8)}.js`);
        this.emitFile({ type: 'asset', fileName: hname, source: all + '\n' });
        head = { file: hname, gz: gzipSync(all, { level: 9 }).length };
        c.logger.info(`sinter: the pages' head script ${(head.gz / 1000).toFixed(1)} kB gzip, one file for ${heads.length} pages`);
        for (const [rel, x] of heads) scripts.set(rel, { ...scripts.get(rel)!, head: hname, headKey: codes.indexOf(x) });
      }
      if (deps.budget) firstPaintBudget(deps.budget, paints, head);
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        if (dev) return html;
        const rel = relOf(ctx.filename), base = pageBase(rel);
        // the page's Vite entry, when it only imported stylesheets: no module script left behind
        const chunk = ctx.chunk as { fileName: string; code?: string } | undefined;
        if (chunk && !chunk.code?.replace(/\/\/#.*|\s/g, '')) html = withoutModule(html, base + chunk.fileName);
        const s = scripts.get(rel) ?? null, l = links.get(rel);
        // the early requests' links where main's head scripts went
        if (l?.length) html = withHead(html, l);
        return withScripts(html, s && {
          ...(s.head ? { head: { src: base + s.head, key: s.headKey! } } : {}), style: s.style ?? null,
          ...(s.draw ? { draw: base + s.draw, first: base + s.src, preload: s.preload ? base + s.src : null, ...(s.beside ? { beside: true } : {}) } : { render: base + s.src }),
          ...(s.rest ? { rest: base + s.rest } : {}), ...(s.nav ? { nav: base + s.nav } : {}), ...(s.lib ? { lib: s.lib.map(([f, low]) => [base + f, low]) } : {}),
        });
      },
    },
  };
  /**
   * The CSS branches' rules of a page whose CSP refuses a `<style>`: its own `<meta>` (in the finished page: one another
   * plugin wrote after the compile) or the app's `_headers` (`refusesInlineStyle`); a post plugin, once every page is
   * final, moves them into a stylesheet file of their own, linked where the `<style>` was (a `<style>` costs no request).
   */
  const sheets: Plugin = {
    name: 'sinter:next-branch-sheets', apply: 'build', enforce: 'post',
    generateBundle(_, bundle) {
      const c = r!, base = c.base === '' || c.base.startsWith('.') ? '/' : c.base;
      const asset = (name: string) => { const a = bundle[name] as { type: string; source?: string | Uint8Array } | undefined; return a?.type === 'asset' ? String(typeof a.source === 'string' ? a.source : Buffer.from(a.source ?? '')) : null; };
      let headers: string | null = asset('_headers');
      if (headers === null) try { headers = c.publicDir ? readFileSync(resolve(c.publicDir, '_headers'), 'utf8') : null; } catch { headers = null; }
      for (const [rel, s] of scripts) {
        const a = bundle[rel] as { type: string; source?: string | Uint8Array } | undefined;
        if (!s.style || a?.type !== 'asset') continue;
        const html = asset(rel)!, tag = `<style>${s.style.trim().replace(/<\//g, '<\\/')}</style>`;
        if (!html.includes(tag) || !(stylesInSheet(html) || (headers !== null && headersCover(headers, pageUrls(rel, base), refusesInlineStyle)))) continue;
        const fileName = posix.join(c.build.assetsDir, `${rel.replace(/\.html$/, '').replace(/[^\w-]+/g, '-')}-sn-${createHash('sha256').update(s.style).digest('base64url').slice(0, 8)}.css`);
        if (!bundle[fileName]) this.emitFile({ type: 'asset', fileName, source: s.style });
        a.source = html.replace(tag, () => `<link rel="stylesheet" href="${pageBase(rel) + fileName}">`);
      }
    },
  };
  const preloadTag = (rel: string, href: string) => (!dev && late.has(rel) ? lateTag(href) : null);
  /**
   * Dev, swaps on: SN549's first form as the dev server serves each app module (dev has no swaps: every navigation is a
   * load, and the module runs once; the build's pages run it again on each swap). The second form needs a page's bundle:
   * builds only.
   */
  const devEffects: Plugin = {
    name: 'sinter:next-dev-effects', apply: 'serve', enforce: 'post',
    transform(code, id) {
      if (!deps.swap || !appModule(id)) return null;
      const x = scan(code);
      if (x && x.effects.length && x.exports.length) effectsWarning(id, x);
      return null;
    },
  };
  return {
    compile, plugin, post: [sheets, fontWeightPlugin(), cspPlugin(deps.csp), devEffects], preloadTag, lazyFiles: (spec) => lazyFiles(spec),
    code: (rel) => { const p = pages.get(rel); return p ? p.whole : null; },
  };
}
