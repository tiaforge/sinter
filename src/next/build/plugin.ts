// The next back end in Vite (docs/proposals/next-backend.md §1.1, §2.2 as amended after S7, §5): src/vite.ts calls
// this when `backend` is 'next', at one `if` per switch point. Per page:
// - the compile: main's compiler (no early analysis under next; `firstPaint: false` only makes the first-render
//   script async, html.ts `withRender`), then `generatePage`; the page's
//   first-render code is the generated module with the app's config module imported first;
// - builds: Vite's page entry (`/@sinter/<page>.js`) imports only the page's stylesheets; the first-render code is
//   bundled on its own into one classic script (IIFE, the runtime's modules it imports bundled in and tree-shaken)
//   and delivered at the end of <body>, inline or as a file preloaded from <head> (`render`, html.ts), so it runs
//   before the first paint. The page's rest module (task 1.12, §2.1: handlers, actions, the branches only an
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
import { posix, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import type { InlineConfig, Plugin, ResolvedConfig } from 'vite';
import type { CompileOptions, CompileResult, CompiledParts } from '../../compiler/types.js';
import type { Switches } from '../../compiler/proc.js';
import { generatePage } from '../gen/index.js';
import { cmpGated, FIRST_MARK } from '../gen/emit-draw.js';
import { RT } from '../gen/imports.js';
import { EARLY_WARN, stylesInSheet, withDraw, withHead, withoutModule, withRender, type RenderMode, type RenderScript } from './html.js';
import type { EarlyConfig, EarlyHead } from '../gen/inline.js';
import { cspPlugin, type CspOption } from './csp.js';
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
  /** `sinter({ csp })`, checked (build/csp.ts) */
  csp?: CspOption;
  /**
   * `sinter({ firstPaint: false })`: the parsed HTML is a good first frame; each first-render script is async (html.ts
   * `withRender`): it runs without waiting for the stylesheets, and on a repeat visit possibly after the first paint
   */
  async?: boolean;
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
 * One nested build: `code` at `entry`; `mods` more virtual modules by id; `bridge` (a rest module's build): the first
 * script's modules, whose exports the rest module reads from it; `probe`: collect what the bundle holds (`info`).
 * `dyn`: every module a first-render script imports dynamically (a lazy package, a lazy helper module, a lazy
 * component script), by resolved id: its index in the script's mark (`LAZY_MARK`), which becomes its chunk's URL.
 */
interface Job {
  code: string; entry: string; dyn: Map<string, number>; specs: Map<string, string>; mods?: Map<string, string>; bridge?: Bridge | null; probe?: Map<string, string[]> | null; draw?: boolean;
  /** the build is the page's draw module's (its `memo()` is `DRAW_MEMO`'s) */
  drawing?: boolean;
  /** the page's transform of the app's modules (`NextDeps.fold`), and whether a message's reference becomes a function */
  fold?: ((code: string, id: string, ref: string | null) => string | null) | null;
  refs?: boolean;
}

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
type Chunk = { type: string; fileName: string; code?: string; map?: object | null; moduleIds?: string[] };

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
  const copy = copyOf(id), all = b.mods.get(id) ?? [], names = all.filter((n) => !copy.includes(n)), out = ['const g = (k) => sn$[k];'], ex: string[] = [];
  const own = all.filter((n) => copy.includes(n));
  if (own.length) out.push(`export { ${own.join(', ')} } from ${JSON.stringify(id + COPIED)};`);
  names.forEach((n, i) => {
    const k = keyOf(b, id, n);
    b.keys.set(k, [id, n]);
    out.push(`const v${i} = /* @__PURE__ */ g(${JSON.stringify(k)});`);
    ex.push(`v${i} as ${/^[A-Za-z_$][\w$]*$/.test(n) ? n : JSON.stringify(n)}`);
  });
  return `${out.join('\n')}\nexport { ${ex.join(', ')} };\n`;
}
/** What the first script adds for the rest module: the bridged exports its build used, on `sn$`. */
function bridgeExports(b: Bridge, rest: string): string {
  const used = [...new Set([...rest.matchAll(/\bs\d+_\d+\b/g)].map((m) => m[0]))].filter((k) => b.keys.has(k));
  if (!used.length) return '';
  const by = new Map<string, Array<[string, string]>>();
  used.forEach((k, i) => { const [id, n] = b.keys.get(k)!; let l = by.get(id); if (!l) by.set(id, (l = [])); l.push([n, `sn$x${i}`]); });
  const imports = [...by].map(([id, l]) => `import { ${l.map(([n, v]) => `${/^[A-Za-z_$][\w$]*$/.test(n) ? n : JSON.stringify(n)} as ${v}`).join(', ')} } from ${JSON.stringify(id)};`);
  return `\n${imports.join('\n')}\nObject.assign(globalThis.sn$ ??= {}, { ${used.map((k, i) => `${k}: sn$x${i}`).join(', ')} });\n`;
}

/** What rt/core.ts's `DRAW` reads: replaced in each first-render script's build by whether the page has a draw module. */
const DRAW_FLAG = '__SN_DRAW__';

/** The rest module's URL in the first script's code, until the build knows it (gen `split`). */
const REST = '"\u0000sn-rest"';
/** A rest module smaller than this (gzip -9) is not split off (§2.1: "split only where it pays"). */
export const SPLIT_MIN = 1024;

/** A page's code for the builds: the first-render module, its rest module, and the page in one module (no split). */
interface PageCode {
  code: string; rest: string | null; whole: string; late?: boolean; draw?: string | null;
  /** the page's literal `<html lang>` (what the messages module's `getLocale()` reads; `NextDeps.fold`) */
  lang?: string | null;
  /** with a draw module: its first frame waits for data the draw cannot draw (`waitsForData`), so the first-render
   *  file is preloaded with the stylesheets (`withDraw`'s `preload`) */
  waits?: boolean;
  /** with a draw module: its first frame depends on a stored token (gen's `drawToken`): the draw script is
   *  `blocking="render"` (`withDraw`'s `block`, CONTRACT.md "Draw pass" 1) */
  block?: boolean;
  /** with a draw module (`GenOpts.headFile`): the head file's code (the CSS branches' facts, the sign-in guard, the
   *  early requests: `<script src>` before the stylesheets, which the parser waits for; CONTRACT.md "Draw pass" 12) */
  head?: string;
  /** with a draw module: the CSS branches' rules for a `<style>` after the head file (null: none, or in the page's paint
   *  stylesheet, `stylesInSheet`) */
  style?: string | null;
}

/**
 * One head file for every draw page of the build (`generateBundle`, CONTRACT.md "Draw pass" 12), cached across pages;
 * `SINTER_NEXT_HEAD=page` (measurements): a head file per page.
 */
const headShared = (): boolean => (globalThis.process?.env as Record<string, string | undefined> | undefined)?.SINTER_NEXT_HEAD !== 'page';

/** `SINTER_NEXT_DRAW`: `1` generated draw modules (gen/emit-draw.ts, off by default until the gate decides), or a directory. */
const drawSwitch = (): string | undefined => (globalThis.process?.env as Switches | undefined)?.SINTER_NEXT_DRAW || undefined;

/**
 * A page's draw module (CONTRACT.md "Draw pass"): gen's (`GeneratedPage.draw`), else, for measurements and tests until
 * gen writes them, a hand-written one: `SINTER_NEXT_DRAW` names a directory, `<dir>/<page>.js` the page's
 * (`<page>` its path from the root, `contacts/index.html.js`).
 */
function drawOf(rel: string, gen?: string | null): string | null {
  if (gen) return gen;
  const dir = drawSwitch();
  const f = dir && dir !== '1' ? `${dir}/${rel}.js` : null;
  return f && existsSync(f) ? readFileSync(f, 'utf8') : null;
}

/**
 * The end of a draw script (CONTRACT.md "Draw pass" 7): page `src`'s first-render script, inserted (async: priority
 * low) at the first frame once the document is parsed, i.e. as soon as the stylesheets are in (a frame is not drawn
 * before), not with them: a request beside them slows them and the first paint (Chrome does not hold a preload
 * back for them, `fetchpriority="low"` too). It runs after that frame is painted. When the first frame waits for
 * data the draw cannot draw, the HTML preloads it with the stylesheets (`withDraw`). Nothing when the draw file's early
 * code sent the visitor to sign in (`self.sn$si`, CONTRACT.md "Draw pass" 12).
 */
/** emit-draw.ts `FIRST_MARK` as the draw module's bundle writes it */
const FIRST = new RegExp(`(["'\`])${FIRST_MARK}\\1`);
export const drawLoader = (src: string): string =>
  `\n;(function(u,d){function f(){if(!self.sn$si)d.readyState=="loading"?requestAnimationFrame(f):d.head.append(Object.assign(d.createElement("script"),{src:u}))}requestAnimationFrame(f)})(${JSON.stringify(src)},document);\n`;

/**
 * Whether a page's first frame waits for data its draw cannot draw (CONTRACT.md "Draw pass" 7): a resource requested at
 * mount (no `when`) over HTTP (not a `call`: the app's own code, e.g. Caley's notifications) whose data is not embedded,
 * and that the draw does not draw from the inline script's response nor the HTML requests (`drawn`: requested early,
 * not `cmpGated`, no `then`; or requested by a `<link rel="preload" as="fetch">`). RealWorld's article waits (its body
 * is a component's script), its profile too (its articles: the inline script's cap leaves them to the page); its home
 * does not: its articles are drawn, and its tags (a link's) the first-render file requested at the first frame renders
 * soon enough (preloading it too: FCP +24 ms, its articles' LCP the same; measured, CONTRACT.md "Draw pass" 7).
 */
export const waitsForData = (rs: ReadonlyArray<{ name: string; data?: number | null; when?: number | null; call?: unknown; then?: number | null }>, drawn: ReadonlySet<string> = new Set()) =>
  rs.some((x) => x.data == null && x.when == null && !x.call && !(drawn.has(x.name) && x.then == null));

/** The resources a draw module draws from the inline script's responses: those requested early but `cmpGated`. */
const drawnEarly = (early: string[], parts: { ir: object; fns: string[] }): Set<string> => {
  // (it reads the roots, templates and resources: the parts' IR has them)
  const gated = early.length ? cmpGated(parts.ir as Parameters<typeof cmpGated>[0], parts.fns) : new Set<string>();
  return new Set(early.filter((n) => !gated.has(n)));
};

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
  const pages = new Map<string, PageCode | null>();
  /** builds: each page's early requests (gen/inline.ts: its inline early script, its preconnect and preload links) */
  const earlies = new Map<string, EarlyHead>();
  /** builds: each page's script, once bundled (`generateBundle`) */
  const scripts = new Map<string, RenderScript & { draw?: string; preload?: boolean; block?: boolean; head?: string; headKey?: number; style?: string | null }>();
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
    const opts = {
      helpers: o.helpers, todo: 'skip' as const, ...(o.actions ? { actions: o.actions } : {}), ...(o.apis !== undefined ? { apis: o.apis } : {}),
      ...(o.origins ? { origins: o.origins } : {}), ...(o.locale ? { locale: o.locale } : {}), ...(o.contentNs ? { contentNs: o.contentNs } : {}),
      // CSS branches (§3.2): builds, whose paint stylesheet holds their rules
      ...(o.paintCss && !o.dev ? { branches: true } : {}),
      // a build's early requests (dev has none: the page's module is its entry, a deferred script)
      ...(o.dev ? {} : { early: (declared && 'headers' in declared ? { headers: declared.headers } : {}) satisfies EarlyConfig }),
    };
    // builds split each page (task 1.12); dev serves it whole
    // a build with draw modules (`SINTER_NEXT_DRAW=1`): a page the draw emitter covers is generated without CSS
    // branches (the draw script draws the anchors), one it does not keeps them
    // (`shareT`: the templates the draw module carries are left out of the first module, CONTRACT.md "Draw pass" 9)
    // (not under `firstPaint: false`: the parsed HTML is the first frame, and no script holds it, CONTRACT.md "Draw pass")
    // (`headFile`: the early code in a head file of its own, the CSS branches kept, so the HTML paints right for every
    // visitor without the draw, which stays async; CONTRACT.md "Draw pass" 1, 12)
    let dopts: object = !o.dev && !deps.async && drawSwitch() === '1' ? { draw: true, branches: !!o.paintCss, shareT: true, headFile: true } : {};
    let g = generatePage(parts, { ...opts, ...(o.dev ? {} : { split: REST }), ...dopts });
    if (g.draw === null) { dopts = {}; g = generatePage(parts, { ...opts, split: REST }); }
    // a draw page's head file: the facts, then the early code (no inline script)
    const headCode = g.draw ? [g.head, g.early?.script].filter(Boolean).join(';') || null : null;
    if (g.early) earlies.set(rel, headCode ? { ...g.early, script: null } : g.early); else earlies.delete(rel);
    // (one <head> script: the CSS branches' facts, then the early requests)
    const inline = headCode ? 0 : (g.head ? g.head.length + 1 : 0) + (g.early?.script?.length ?? 0);
    if (g.early?.left.length) r?.logger.info(`sinter (backend next): ${rel}: requested by the page's code, not early: ${g.early.left.join('; ')}`);
    if (inline > EARLY_WARN) r?.logger.warn(`sinter (backend next): ${rel}: the inline head script is ${inline} B (${g.head ? `the facts' own script ${g.head.length} B, ` : ''}more than ${EARLY_WARN} B; the caps fail above 800 B)`);
    const todo = g.todo.join('; ');
    if (todo && said.get(rel) !== todo) { said.set(rel, todo); r?.logger.warn(`sinter (backend next): ${rel}: not generated yet, left out: ${todo}`); }
    // `data-sn-preload`: the chunks' links after `load` (rt/preload.ts), not in <head>; a split page's rest module
    // calls it (`PageCode.late`)
    const later = g.code !== null && !!parts.preload?.length;
    if (later) late.add(rel); else late.delete(rel);
    const code = g.code === null ? null : renderModule(g.code, o.config ?? null);
    // (a draw page's CSS branches' rules: a `<style>` after the head file, not a stylesheet file of the page's: one
    // more render-blocking request on a page without a paint stylesheet; in it when the page's own CSP governs styles)
    const style = g.draw && g.css && !stylesInSheet(parts.html) ? g.css : null;
    pages.set(rel, code === null ? null : { code, rest: g.rest ?? null, whole: g.rest ? renderModule(generatePage(parts, { ...opts, ...dopts }).code!, o.config ?? null) : code, late: later, draw: drawOf(rel, g.draw), ...(g.draw && g.drawToken ? { block: true } : {}), ...(headCode ? { head: headCode } : {}), ...(style ? { style } : {}), lang: (o.locale && o.locale.prefix !== false ? o.locale.name : parts.lang) ?? null, waits: waitsForData(parts.ir.resources, new Set([...drawnEarly(g.early?.early ?? [], parts), ...(g.early?.linked ?? [])])) });
    if (g.head && !headCode) heads.set(rel, g.head); else heads.delete(rel);
    // the CSS branches' rules join the page's paint stylesheet (no inline <style>: no CSP change), but a draw page's (above)
    const paint = g.css && !style ? (parts.paint ?? '') + g.css : parts.paint;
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
        async resolveId(id, importer) {
          if (id === job.entry || job.mods?.has(id) || id.startsWith(BRIDGED) || id.startsWith(DRAW_MEMO)) return id;
          if (id === MSG_REF) return { id, moduleSideEffects: false };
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
        load: (id) => (id === job.entry ? job.code : id === MSG_REF ? 'export const r = (f) => f;\n' : id.startsWith(DRAW_MEMO) ? drawMemo(id.slice(DRAW_MEMO.length)) : job.mods?.get(id) ?? (id.startsWith(BRIDGED) ? bridgeModule(job.bridge!, id.slice(BRIDGED.length))
          : id.endsWith(COPIED) ? readFileSync(id.slice(0, -COPIED.length), 'utf8') : null)),
        generateBundle(_, bundle) {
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
          // (the specifier it is imported by: `data-sn-preload` names packages, build/preload.ts)
          if (!job.specs.has(at.id)) job.specs.set(at.id, spec);
          return { id: `__SN_LAZY_${i}__`, external: true };
        },
        // (`__SN_DRAW__`: the runtime's adoption of a draw pass, rt/core.ts `DRAW`, only in a page that has one; a
        // transform, not a define: one builder serves every page)
        transform: (code, id) => {
          if (code.includes(DRAW_FLAG)) return { code: code.replace(/(?<!declare const )\b__SN_DRAW__\b/g, job.draw ? 'true' : 'false'), map: null };
          // (the page's messages and language, in the app's modules: `NextDeps.fold`)
          const f = job.fold?.(code, id, job.refs === false ? null : MSG_REF) ?? null, w = writesHook(f ?? code, id);
          return w !== null || f !== null ? { code: w ?? f!, map: null } : null;
        },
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
  const bundleAll = async (bundle: Record<string, unknown>): Promise<{ out: Map<string, { first: Chunk; rest: Chunk | null; draw: Chunk | null }>; dyn: Map<string, number>; specs: Map<string, string> }> => {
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
    for (const [rel, p] of [...pages].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (p === null) continue;
      const fonts = late.has(rel) ? FONTS : '';
      try {
        reset();
        let first: Chunk | null = null, rest: Chunk | null = null, draw: Chunk | null = null;
        // the draw module (no runtime in it), then the page's scripts with the runtime's adoption of it (`DRAW_FLAG`)
        job.draw = false;
        job.fold = deps.fold?.(rel, p.lang ?? null) ?? null;
        if (p.draw) { job.code = p.draw; job.drawing = true; try { draw = await one(); } finally { job.drawing = false; } job.draw = true; }
        if (p.rest) {
          // the first script as it is (what it holds), the rest module against it, then the first script again with
          // what the rest module reads from it and the rest module's URL
          const mods = new Map<string, string[]>();
          job.code = p.code + fonts;
          job.probe = mods;
          await one();
          reset();
          const bridge: Bridge = { mods, keys: new Map() };
          const gen = `${r!.root}/sinter-rest.html.js`;
          job.code = `import f from ${JSON.stringify(gen)};\nsn$.r(f);\n` + (p.late ? PRELOAD : '');
          job.mods = new Map([[gen, p.rest]]);
          job.bridge = bridge;
          rest = await one();
          reset();
          if (gzipSync(rest.code!, { level: 9 }).length < SPLIT_MIN) rest = null;
          else {
            const url = restName(rel, rest.code!);
            job.code = p.code.replace(REST, JSON.stringify(pageBase(rel) + url)) + fonts + bridgeExports(bridge, rest.code!);
            first = await one();
            rest = { type: 'chunk', fileName: url, code: rest.code, map: rest.map };
          }
        }
        if (!first) { job.code = (p.rest ? p.whole : p.code) + fonts + (p.late ? PRELOAD : ''); first = await one(); }
        out.set(rel, { first, rest, draw });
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
        transform: (code, id) => {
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

  const plugin: Plugin = {
    name: 'sinter:next',
    enforce: 'pre',
    configResolved(c) {
      r = c;
      dev = c.command === 'serve';
      c.logger.info(`sinter: backend next (first render ${mode}${dev ? '; dev: a module script' : ''})${dev ? '' : deps.async ? ', async first-render scripts: firstPaint is false' : ''}`);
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
      const shared: Array<[string, string]> = [];
      // the lazy chunks: files of the app's build; each first-render script imports its own by URL
      const lazy = dyn.size ? await lazyChunks(dyn) : null;
      lazyFiles = lazy ? lazyFilesOf(specs, dyn, lazy) : () => null;
      for (const f of lazy?.files ?? []) this.emitFile({ type: 'asset', fileName: f.fileName, source: f.code! });
      // a lazy chunk's URL: from the base (an absolute base), else from the page's URL (`document.baseURI`): an
      // `import()` in a classic script resolves against the script's own URL, which for a file is in the assets folder
      const urls = (rel: string, code: string) => (lazy ? code.replace(LAZY_MARK, (_, _q, i: string) => {
        const f = lazy.of.get(+i)!, b = pageBase(rel);
        return b.startsWith('/') ? JSON.stringify(b + f) : `new URL(${JSON.stringify(b + f)}, document.baseURI).href`;
      }) : code);
      for (const [rel, { first: chunk, rest, draw }] of built) {
        const waits = !!pages.get(rel)?.waits;
        // the rest module: a file (with its map)
        if (rest) {
          let code = urls(rel, rest.code!.replace(/\n?\/\/# sourceMappingURL=\S*\s*$/, ''));
          if (rest.map && sourcemap) {
            const map = JSON.stringify(rest.map);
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
        c.logger.info(`sinter: ${rel}: first render ${(gzipSync(code, { level: 9 }).length / 1000).toFixed(1)} kB gzip, ${draw ? 'one file the draw script requests' : mode === 'inline' ? 'inline at the end of the body' : 'one file at the end of the body'}${deps.async ? ', async (firstPaint: false)' : ''}`);
        // (a page with a draw script: the first-render script is a file, which the draw script requests after the first paint)
        if (mode === 'inline' && !draw) { scripts.set(rel, { inline: code }); continue; }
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
        if (!draw) { scripts.set(rel, { src: fileName }); continue; }
        // (the first-render file's URL where the module names it, emit-draw.ts `selfStart`; else, a module the build did
        // not generate, the loader after it)
        const raw = draw.code!.replace(/\n?\/\/# sourceMappingURL=\S*\s*$/, ''), first = JSON.stringify(pageBase(rel) + fileName);
        const dcode = FIRST.test(raw) ? raw.replace(FIRST, () => first) : raw + drawLoader(pageBase(rel) + fileName);
        const dname = posix.join(c.build.assetsDir, `${name}-draw-${createHash('sha256').update(dcode).digest('base64url').slice(0, 8)}.js`);
        // (its map, when the app's build writes maps: the draw module's sources, for byte attribution; none by default)
        if (draw.map && sourcemap) this.emitFile({ type: 'asset', fileName: `${dname}.map`, source: JSON.stringify(draw.map) });
        this.emitFile({ type: 'asset', fileName: dname, source: dcode + (draw.map && sourcemap === true ? `\n//# sourceMappingURL=${posix.basename(dname)}.map\n` : '') });
        c.logger.info(`sinter: ${rel}: draw script ${(gzipSync(dcode, { level: 9 }).length / 1000).toFixed(1)} kB gzip, first in <head>; the first-render script ${waits ? 'preloaded with the stylesheets (the first frame waits for data)' : 'requested at the first frame'}`);
        // the head file (gen `headFile`): the parser waits for it, before the stylesheets
        const pc = pages.get(rel), hcode = pc?.head ?? null;
        if (hcode && headShared()) { shared.push([rel, hcode]); scripts.set(rel, { src: fileName, draw: dname, ...(waits ? { preload: true } : {}), ...(pc?.block ? { block: true } : {}), ...(pc?.style ? { style: pc.style } : {}) }); continue; }
        const hname = hcode ? posix.join(c.build.assetsDir, `${name}-head-${createHash('sha256').update(hcode).digest('base64url').slice(0, 8)}.js`) : null;
        if (hname) {
          this.emitFile({ type: 'asset', fileName: hname, source: hcode! + '\n' });
          c.logger.info(`sinter: ${rel}: head script ${(gzipSync(hcode!, { level: 9 }).length / 1000).toFixed(1)} kB gzip, before the stylesheets (the facts, the sign-in guard, the early requests)`);
        }
        scripts.set(rel, { src: fileName, draw: dname, ...(waits ? { preload: true } : {}), ...(pc?.block ? { block: true } : {}), ...(hname ? { head: hname } : {}), ...(pc?.style ? { style: pc.style } : {}) });
      }
      // every draw page's head code in one file, which the browser caches across pages (a page per file: the parser
      // waits a round trip for the next page's head file on every cross-page load, RealWorld home -> login shown 393 ms
      // against 247), each page's picked by its script element's `data-sn-head` (the same code once)
      if (shared.length) {
        const codes = [...new Set(shared.map(([, x]) => x))];
        const all = `[${codes.map((x) => `function(){${x}}`).join(',')}][+document.currentScript.dataset.snHead]()`;
        const hname = posix.join(c.build.assetsDir, `app-head-${createHash('sha256').update(all).digest('base64url').slice(0, 8)}.js`);
        this.emitFile({ type: 'asset', fileName: hname, source: all + '\n' });
        c.logger.info(`sinter: the pages' head script ${(gzipSync(all, { level: 9 }).length / 1000).toFixed(1)} kB gzip, one file for ${shared.length} pages`);
        for (const [rel, x] of shared) scripts.set(rel, { ...scripts.get(rel)!, head: hname, headKey: codes.indexOf(x) });
        shared.length = 0;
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
        if (s?.draw) return withDraw(html, base + s.draw, head, s.preload && 'src' in s ? base + s.src : null, !!s.block, s.head ? base + s.head : null, s.style ?? null, s.headKey);
        return withRender(html, s && 'src' in s ? { src: base + s.src } : s, head, !!deps.async);
      },
    },
  };
  const preloadTag = (rel: string, href: string) => (!dev && late.has(rel) ? lateTag(href) : null);
  return { compile, plugin, post: [fontWeightPlugin(), cspPlugin(deps.csp)], preloadTag, lazyFiles: (spec) => lazyFiles(spec) };
}
