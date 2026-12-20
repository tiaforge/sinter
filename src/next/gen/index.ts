// The generator of the next back end (docs/proposals/next-backend.md §1.1, §1.2): a compiled page (`CompiledParts`, the
// compiler's output as it is) as one ES module of direct DOM code that imports the runtime's small modules
// (src/next/rt, by specifier: gen imports no rt value, §4.3). Task 1.7: one module per page (no split, §2), with roots,
// value writers, if / else, choices, lists, lets and state; task 1.8: resources (emit-res.ts); handlers, actions and
// the rest are later tasks (`GenOpts.todo`).
//
// Node only: build-time code, which may import the compiler and src/ir.ts but nothing of main's interpreter directly
// (§4.3). It takes the parts as `compileParts` returns them and compacts the IR itself (`compactIR`: the path table),
// as main's page module carries it; an IR compacted already is taken as it is.
import * as parse5 from 'parse5';
import { apiOrigins, runtimeApi, type ApisDef } from '../../compiler/apis.js';
import { dateTablesCode } from '../../compiler/date-tables.js';
import { nsLocal } from '../../compiler/expr.js';
import type { CompileOptions, CompiledParts, HelperManifest } from '../../compiler/types.js';
import { localSignIn } from '../../compiler/url-code.js';
import { compactIR, type IR, type ResourceDef } from '../../ir.js';
import { emitRoots, emitTemplate, reachable, rowTemplates, type Cx } from './emit-dom.js';
import { branches, persistedFacts, persistedVariants, type PersistedFact } from './branches.js';
import { actionTokens, emitResources } from './emit-res.js';
import { emitSyncs } from './emit-sync.js';
import { lazyBindings, lazySetup } from './emit-lazy.js';
import { pathTable } from './compact.js';
import { devPage } from './dev.js';
import { emitHandlers } from './emit-act.js';
import { earlyHead, type EarlyConfig, type EarlyHead } from './inline.js';
import { plan } from './plan.js';
import { noBuild } from './kept.js';
import { cmpGated, emitDraw, skipDraw, type Draw, type DrawText } from './emit-draw.js';
import { Imports, NAME_START, RT, type Format } from './imports.js';
import { SUBMIT_MARK, markAt, shortHtml } from './tpl-html.js';
import { tplData } from './tpl-data.js';
import type { Data } from '../rt/tree.js';

export type { Format } from './imports.js';
export type { EarlyConfig, EarlyHead } from './inline.js';

/** What the generator reads of a compiled page; `ir` as the compiler gives it, or compacted already (`compactIR`, with its path table). */
export type GenParts = Pick<CompiledParts, 'html' | 'ir' | 'fns' | 'helpers' | 'namespaces'> & Partial<Pick<CompiledParts, 'static' | 'scripts' | 'lazy' | 'lazyHelpers' | 'remote' | 'lang' | 'contentNs' | 'calls' | 'features' | 'prefetch'>>;

export interface GenOpts {
  /** `module` (default): ES imports, for a build; `function`: a body for `new Function('sn$im', 'sn$o', code)` (render(), §4.1) */
  format?: Format;
  /** the app's helpers (`sinter({ helpers })`'s manifest): the helpers the page's code calls are imported from where they are declared */
  helpers?: HelperManifest;
  /** the app's actions module (`sinter.actions.js`'s manifest): the action functions the page's code calls (`<sn-resource call>`) are imported from it, as main's */
  actions?: HelperManifest;
  /**
   * `sinter({ apis })`, resolved: a page that requests (resources, actions) sets the API table (api.ts `$apis`, main's
   * `$apis(...)`), and one that requests from an API with a `token` imports req-token.ts
   */
  apis?: ApisDef | null;
  /** the build's origins (`sinter({ origins })`): they join the allowlist with the APIs' (main's `$origins(...)`) */
  origins?: string[];
  /** the page's language (a build per locale): the formatters' locale (`$lang`), date tables, a localized `signIn` */
  locale?: CompileOptions['locale'];
  /**
   * the app sets a locale source itself (`CompileOptions.appLocale`: `configure({ locale })` in its config or early
   * module): the draw module does not know `$locale` before the runtime (emit-draw.ts)
   */
  appLocale?: boolean;
  /**
   * the content namespaces (`sinter:content/<ns>` in the helpers manifest; main's `CompileOptions.contentNs`): the
   * entries the page's code calls are compiled into its modules, in the page's language (the parts' own, at the
   * page's point, win)
   */
  contentNs?: CompileOptions['contentNs'];
  /**
   * what a later task generates (resources, handlers, actions, models, streams...): `throw` (default) stops with an
   * error naming it and its task; `skip` leaves it out and lists it in `GeneratedPage.todo` (tests of what is generated)
   */
  todo?: 'throw' | 'skip';
  /** row code for lists of simple templates (`ListDef.r`, task 1.21; default true): false gives every list the generic path (measurements, tests) */
  rowCode?: boolean;
  /**
   * CSS branches (branches.ts, §3.2; builds): root anchors whose condition early client state decides get their
   * variants in the HTML, hidden by `GeneratedPage.css` per the facts `GeneratedPage.head` sets on <html>
   */
  branches?: boolean;
  /**
   * the page's head (a build, §3.1): its early code's requests and preload links (`GeneratedPage.early`), from the parts'
   * `prefetch` (compiled with `backend: 'next'`), with what the app declared its middleware does (`configure({ early })`);
   * a page whose script requests imports rt/handover.ts. Absent: no head (render(), tests)
   */
  early?: EarlyConfig;
  /**
   * the split (§2.1, task 1.12): handler code and the templates only an interaction or an error opens (plan.ts) go
   * into a rest module (`GeneratedPage.rest`). `true`: the first module mounts the page and does nothing about the
   * rest (render() delivers it: `function` form); a string: the rest module's URL as code (`module` form), the first
   * module calls `split(page(…), url)` (split.ts), which requests it. Default: no split, one module
   */
  split?: boolean | string;
  /**
   * the draw module (gen/emit-draw.ts, decision D-draw): the page's first frame as straight-line DOM code
   * (`GeneratedPage.draw`), in `format`; a page it does not cover gets none (`Draw.reason`)
   */
  draw?: boolean;
  /**
   * with `draw`, a build (CONTRACT.md "Draw pass" 9): the first module's `T` leaves out the templates the draw module
   * holds (`drawT`, holes); `page()` takes them from the draw module's `self.sn$T`
   */
  shareT?: boolean;
  /**
   * the templates the page's HTML leaves out (`GeneratedPage.dataT` of the page's split generation): a build's page
   * whose rest file is too small to split is built whole, with these as rt/tree.ts data in its first module
   */
  dataT?: number[];
  /**
   * swaps on (`sinter({ swap: true })`, a build; rt/swap.ts, CONTRACT.md "Swaps"): the mount runs through
   * `self.sn$w` when a swap loads the file (it takes the mount for its commit), else runs and keeps its page in `self.sn$p`, and
   * the build's nav file is loaded once the rest module ran (its `<template id="sn-n">` script)
   */
  swap?: boolean;
  /**
   * next-page data (default on in a build; render(): on): each resource the generator can restore takes what another
   * page prefetched for it (rt/res-ahead.ts `ahead`); a list: only those of these names (a build: the resources the
   * page's description lists, which no other page requests ahead otherwise)
   */
  ahead?: true | readonly string[];
  /**
   * next-page data, the giving side (a build): the rest module (a page built whole: its mount) loads the pages'
   * module and listens to links (rt/prefetch.ts `load`), `import(PREFETCH_MARK)`, which the build points at the pages'
   * module of the page's origin, or takes out with the line when no page has data to request ahead
   */
  prefetch?: boolean;
}

/** `GenOpts.prefetch`: the pages' module's specifier in the line that loads it, until the build knows it */
export const PREFETCH_MARK = '@@sn-prefetch@@';

export interface GeneratedPage {
  /** the first-render module (the whole page without a split), or null for a page with nothing to run (`static`) */
  code: string | null;
  /**
   * with `split`: the rest module, or null when the page has nothing for one. `module` form: its default export is
   * the `Rest` function (split.ts); `function` form: a body for `new Function('sn$im', code)` that returns it
   */
  rest?: string | null;
  /** a split page whose same-page links are the rest module's (query-links.ts): its links clicked before it ran are held (rt/split.ts `hold`; a build's first module calls it) */
  hold?: true;
  /** the page's HTML without its head templates (`<template id="sn-t-N">`): their HTML is in the module (`T`) */
  html: string;
  /**
   * template HTML by template id (null: a template the page cannot render). The page's HTML holds each as
   * `<template id="sn-t-N">` (dom.ts `clone` finds it by id; the module's `T` has 1 for it), but for `dataT`
   */
  templates: Array<string | null>;
  /**
   * the templates only the rest module renders, which it carries as rt/tree.ts data (gen/tpl-data.ts), not the HTML
   * (Trusted Types: no HTML from a string, CONTRACT.md "Templates")
   */
  dataT?: number[];
  /** the module's imports, by specifier: the runtime's modules first */
  imports: string[];
  /** what was left out for a later task (`todo: 'skip'`), each once */
  todo: string[];
  /** with `branches`: the rules that hide the variants (for the page's stylesheet), '' for none */
  css?: string;
  /** with `branches`: the head script that sets the facts on <html> (code, no tag), null for none */
  head?: string | null;
  /** with `branches`: what it left to the mount, and why (info) */
  notes?: string[];
  /** with `GenOpts.early`: the early code's requests and the head's links (gen/inline.ts); the build puts its script
   * after `head` in the page's function of the head file (CONTRACT.md "Draw pass" 12) */
  early?: EarlyHead;
  /** with `draw`: the draw module (CONTRACT.md "Draw pass"), null for none (`drawReason` says why) */
  draw?: string | null;
  drawReason?: string;
  /** with a draw module: the template ids its `T` holds (`self.sn$T`; holes elsewhere), CONTRACT.md "Draw pass" */
  drawT?: number[];
  /** with a draw module that runs a component's early renderer (CONTRACT.md "Draw pass" 13): the first-render script adopts what it built */
  drawR?: true;
  /** list.ts paths the page's lists use (`Cx.flags`: 1 selection values, 2 the quick reconcile); absent: none */
  rows?: number;
  /** with a draw module that paints nothing, only because of `data-sn-early="off"`: the uses' tags (SN551, emit-draw.ts `lateOnly`) */
  drawLate?: string[];
  /** with a draw module that shows none of the page's content (emit-draw.ts `bare`): the build gives the page none */
  drawBare?: true;
  /** with a draw module: the functions it inlined, as it wrote them (gen/map.ts `drawSources`, its source map) */
  drawTexts?: DrawText[];
  /**
   * with `swap`, a page with streams: its constant stream URLs with the names their events map (`0` for a URL over
   * state: any), as the nav file's `y` (rt/swap.ts: a swap's handover of streams), a JS literal
   */
  streams?: string;
}

/** An identifier, not a property name (`$.a.at` reads no `at`; `[...pick(n)]` calls `pick`: imports.ts `NAME_START`) */
const NAME = new RegExp(`${NAME_START}[A-Za-z_$][\\w$]*`, 'g');

/**
 * A dev build's helper call through `$.$hv(helper, "name", "place")` (compiler/walk.ts `repeatCalls`), or in a
 * handler through `$.$hc(helper, "name", ["text", …])` (compiler/expr.ts, the check that it changed no argument): the
 * helper.
 */
const STR = '"(?:[^"\\\\]|\\\\.)*"';
const DEV_CALL = new RegExp(`\\$\\.\\$h(?:v\\(([A-Za-z_$][\\w$]*), ${STR}, ${STR}|c\\(([A-Za-z_$][\\w$]*), ${STR}, \\[(?:${STR}(?:,${STR})*)?\\])\\)`, 'g');

/** Markup of a template the compiler writes no head template for (its rows have no nodes of their own in main). */
const ANCHOR = '<!--sn--><!--/sn-->', RUN = '<!--sn--><!----><!--/sn-->';

/**
 * The page module of `parts`. Templates' HTML moves from the page's head templates into the module:
 * `T[id]` is a template's content as written (main's `NodeDef.path` counts from its first node).
 */
export function generatePage(parts: GenParts, opts: GenOpts = {}): GeneratedPage {
  const head = headTemplates(parts.html), tpls = head.tpls;
  let html = head.html;
  // a dev build (gen/dev.ts): its app helper calls go through the dev module's count of repeated calls (`$.$hv`,
  // warning 38) and its check of a handler's helper calls (`$.$hc`), which the analyses read as the plain calls
  const dev = !!parts.features?.includes('dev'), orig = parts.fns;
  if (parts.fns.some((f) => /\$\.\$h[vc]\(/.test(f))) parts = { ...parts, fns: parts.fns.map((f) => f.replace(DEV_CALL, '$1$2')) };
  // (a dev build has the dev module whatever the page: its warnings at mount, 22 and 25)
  // (`data-sn-options` runs in the browser too: its keys, options.ts)
  const keys = /\sdata-sn-options[\s=>]/.test(parts.html);
  if (parts.static && !dev && !keys) return { code: null, html, templates: [], imports: [], todo: [] };
  // (a dev build's path table has the segments' names, the dev module's write check reads them)
  const ir0 = (parts.ir.ps ? parts.ir : compactIR(parts.ir as IR, { names: dev })) as Cx['ir'];
  // (a copy of the path table's `r`: a persisted state adds a node to it, emit-dom.ts `savedNode`)
  let ir = { ...ir0, ps: { ...ir0.ps, r: [...ir0.ps.r] } } as Cx['ir'];
  // a dev build: a function index per place, each written through the dev module's (gen/dev.ts)
  const dv = dev ? devPage(ir, parts.fns, orig) : null;
  if (dv) { ir = dv.ir; parts = { ...parts, fns: dv.fns }; }
  // with a draw module: the elements whose `submit` the runtime handles are marked `data-sn-s`; a form sent before the
  // runtime is held by the draw module's early listener if it is in one, and sent natively if not (emit-draw.ts `selfStart`)
  if (opts.draw) html = markSubmits(ir, html, tpls);
  /** function `i` as the code writes it (a dev build's imports from rt/dev.ts into `m`) */
  const text = (i: number, m: Imports) => (dv ? dv.text(i, m) : parts.fns[i]!);
  const format = opts.format ?? 'module', todo: string[] = [];
  const later = (what: string, task: string) => {
    const m = `${what} (${/^\d/.test(task) ? `task ${task}` : task})`;
    if (opts.todo != 'skip') throw new Error(`sinter: the next back end does not generate ${m} yet`);
    if (!todo.includes(m)) todo.push(m);
  };

  // every identifier the page's code uses is reserved: a generated local never shadows a helper or a global it reads
  const taken = new Set<string>(['sn$im', 'sn$o', ...parts.helpers.user, ...parts.helpers.builtin]);
  for (const f of parts.fns) for (const m of f.matchAll(NAME)) taken.add(m[0]);
  const name = (base: string) => { let n = base, i = 1; while (taken.has(n)) n = `${base}${i++}`; taken.add(n); return n; };
  const im = new Imports(name);
  // function uses: a token per use, replaced once the code is written (inline, or a const: see `hoisted`)
  const cx: Cx = { ir, fns: parts.fns, im, name, later, features: parts.features, rows: opts.rowCode == false ? new Map(ir.templates.map((_, i) => [i, null])) : undefined, fn: (i) => `\u0002${i}\u0002`, ...(dev ? { dev } : {}), ...(opts.ahead ? { ahead: opts.ahead } : {}) };

  const T = name('T'), PS = name('PS');
  // the mount's page parameter, named once something takes the page
  let pg: string | undefined;
  const P = () => (pg ??= name('pg'));
  const ids = reachable(ir);
  // what the page sets up before anything reads it: the API table, `$url`, the formatters' locale; then the resources,
  // so every binding that reads one finds it made
  const lang = opts.locale?.name ?? parts.lang;
  const formats = parts.helpers.builtin.some((h) => FORMATTERS.includes(h));
  const readsLocale = parts.fns.some((f) => /\$\.\$locale\b/.test(f));
  const urls = readsUrl(ir, parts.fns) || ir.si?.f != null, urlThen = ir.resources.some((r) => r.then != null && /\$\.\$[ul]\(/.test(parts.fns[r.then]!));
  // a resource's `then` that calls navigate() on a page with same-page links (Caley mail: the view into the URL): they are
  // the first render's (before its resources), else a `then` that runs before the rest module (or, a page built whole,
  // in the paint pass before the links) loads the page again
  const reads = urls && ir.urlReads?.length ? JSON.stringify(ir.urlReads) : null;
  const navThen = !!reads && ir.resources.some((r) => r.then != null && /\$f\.navigate\(/.test(parts.fns[r.then]!));
  const setup = [
    // a dev build: the dev module's hooks first (rt/dev.ts)
    // (`IR.lf`: the `<html lang>` the build formatted text in, for warning 35)
    ...(dev ? [`${im.rt('dev', 'dev')}(${P()}${ir.lf ? `, ${JSON.stringify(ir.lf)}` : ''});`] : []),
    ...apisCall(cx, opts, ir.resources.length > 0 || ir.actions.length > 0 || !!ir.si),
    ...(urls ? [`${im.rt('url', 'url')}(${P()}${ir.path?.length || ir.urlArrays?.length ? `, ${JSON.stringify(ir.path ?? [])}` : ''}${ir.urlArrays?.length ? `, ${JSON.stringify(ir.urlArrays)}` : ''});`] : []),
    // (`$url`'s writes: the rest module's, unless code the first render runs writes it: a resource's `then`)
    ...(urls && (!opts.split || urlThen || navThen) ? [`${im.rt('url-write', 'writes')}(${P()});`] : []),
    ...(navThen ? [`${im.rt('query-links', 'same')}(${P()}, ${reads});`] : []),
    ...(lang && (formats || readsLocale) ? [`${im.rt('helpers', '$lang')}(${JSON.stringify(lang)});`] : []),
    // `$locale` read or written (locale.ts): after `$lang`, which it reads
    ...(readsLocale ? [`${im.rt('locale', 'locale')}(${P()});`] : []),
    // `$now` (clock.ts): the time now, a new one every minute
    ...(ir.now ? [`${im.rt('clock', 'clock')}(${P()});`] : []),
    // folded values the page embeds (`$.$d(id)`, a state init's value the build computed: res-embed.ts `fold`)
    ...(parts.fns.some((f) => f.includes('$.$d(')) ? [`${im.rt('res-embed', 'fold')}(${P()});`] : []),
    // lets that wait for a lazy helper module, the server's results (emit-lazy.ts)
    ...lazySetup(cx, P),
  ].map((l) => '  ' + l);
  const res = emitResources(cx, P, opts.apis, '  '), paged = im.specifiers().includes(RT + 'res-pager'), cached = im.specifiers().some((x) => x == RT + 'res-cache' || x == RT + 'res-back') || !!cx.backs;
  // the split (plan.ts): the rest module's templates are emitted with its imports
  // (`$build` as the browser has it, undefined, in what the plan and the draw read: kept.ts `noBuild`)
  const bfns = parts.fns.map(noBuild);
  const split = !!opts.split, toRest = split ? plan(ir, bfns) : new Set<number>(), imr = split ? new Imports(name) : im;
  if (split) cx.ri = imr;
  // fail.ts on every page with resources (the rest module's): its one top-level statement reports a failed load
  // (`sn-error`, CONTRACT.md)
  if (res.length) imr.side(RT + 'fail');
  // `data-sn-signed-in`: signed out (and its condition true), the visitor goes to sign in and the page does not mount
  const si = ir.si ? [`  if (${im.rt('signed-in', ir.si.f != null ? 'guardUrl' : 'guard')}(${P()}, ${JSON.stringify({ s: ir.si.t.s, k: ir.si.t.k })}, ${JSON.stringify(ir.si.i)}${ir.si.f != null ? `, ${cx.fn(ir.si.f)}` : ''})) return;`] : [];
  const made = ids.map((t) => {
    if (!toRest.has(t)) return emitTemplate(cx, t, '  ');
    cx.im = imr;
    try { return emitTemplate(cx, t, '  '); } finally { cx.im = im; }
  });
  const nodes = [...made.flatMap((l, i) => (toRest.has(ids[i]!) ? [] : l)), ...emitRoots(cx, '  ')];
  // `<sn-sync>` (emit-sync.ts): the rest module's (built whole: the mount's wire pass), before the handlers' code (a
  // `then`'s store functions)
  cx.im = imr;
  const syncs = emitSyncs(cx, P, split ? '  ' : '    ');
  cx.im = im;
  // handlers, actions, models (emit-act.ts): the table at the top of the module, the root listeners after the
  // resources (no event is handled before the mount ends), before the nodes
  const hs = emitHandlers(cx, P, (c) => c.replace(/\u0002(\d+)\u0002/g, (_, i) => text(+i, split ? imr : im)), '  ');
  actionTokens(cx, opts.apis);
  const templates = ir.templates.map((t, i) => (ids.includes(i) ? (tpls.get(i) ?? (t.tx ? RUN : t.a ? ANCHOR : null)) : null));
  for (const t of ids) if (templates[t] == null) throw new Error(`sinter: template ${t} has no HTML in the page`);
  // `returns(pg, fed?)` (res-return.ts) on a page with resources: those a stream feeds are the stream's
  const fed = ir.resources.filter((r) => r.fed).map((r) => r.name);
  const returns = (i: Imports) => (res.length ? [`  ${i.rt('res-return', 'returns')}(${P()}${fed.length ? `, ${JSON.stringify(fed)}` : ''});`] : []);
  // same-page links (query-links.ts): after `$url`'s writes and the handlers (it adds `navigate` to their store functions)
  // the focus when the row or branch holding it is replaced (focus.ts): pages with lists or ifs
  const lists = [...ir.roots, ...ir.templates.flatMap((t) => t?.nodes ?? [])].some((nd) => nd.b.some((b) => b.k == 'for' || b.k == 'if'));
  // props the same values again keep a component's subtree (props.ts): pages with choices or a component's definition
  const comps = [...ir.roots, ...ir.templates.flatMap((t) => t?.nodes ?? [])].some((nd) => nd.b.some((b) => b.k == 'ch' || (b.k == 'for' && ir.templates[b.x!]?.item?.startsWith('$p'))));
  // `data-sn-transition` (transition.ts): page loads' morphs and transition types. Split, the first module's (the
  // `pageswap` naming from the mount on: the rest module runs once the page has settled, and Back or a link followed
  // before then named nothing); with swaps the rest module's still (a link or Back is the swap's once its nav file
  // ran, which the rest module loads; RealWorld unchanged)
  const vt = parts.features?.includes('transition'), vtEarly = !!vt && split && !opts.swap;
  const links = () => [
    ...(vt && !vtEarly ? [`  ${imr.rt('transition', 'transition')}(${P()});`] : []),
    // `data-sn-on-sn-navigate` (nav.ts `guards`): before same-page links, on the same chain
    ...(ir.ev?.includes('sn-navigate') ? [`  ${imr.rt('nav', 'guards')}(${P()});`] : []),
    // (the first render's when a resource's `then` navigates: the chain's from then on, `navThen`)
    ...(reads && !navThen ? [`  ${imr.rt('query-links', 'same')}(${P()}, ${reads});`] : []),
    ...(lists ? [`  ${imr.rt('focus', 'focus')}(${P()});`] : []),
    // (a page with actions: an action's twin in an if's new branch takes it over, focus.ts `twins`)
    ...(lists && [im, imr].some((i) => i.specifiers().includes(`${RT}act`)) ? [`  ${imr.rt('focus', 'twins')}(${P()});`] : []),
    ...(comps ? [`  ${imr.rt('props', 'props')}();`] : []),
    ...(opts.prefetch ? [`  ${imr.rt('prefetch', 'load')}(${P()}, import("${PREFETCH_MARK}"));`] : []),
  ];
  // the rest module's body: its templates and make functions, then the handlers
  const restT = ids.filter((t) => toRest.has(t));
  // the templates the page's HTML leaves out: the rest module's (or, built whole, the split generation's: `dataT`), as
  // rt/tree.ts data where it makes the same nodes
  const dataD = new Map<number, Data>();
  for (const t of opts.dataT ?? restT) { const d = templates[t] != null ? tplData(templates[t]!) : null; if (d) dataD.set(t, d); }
  const data = new Set(dataD.keys());
  const dataOf = (ts: number[]) => `{ ${ts.map((t) => `${t}: ${JSON.stringify(dataD.get(t))}`).join(', ')} }`;
  const restBody = [
    ...(split && urls && !urlThen && !navThen ? [`  ${imr.rt('url-write', 'writes')}(${P()});`] : []),
    // `page()` (res-page.ts): what only an interaction calls
    ...(split && paged ? [`  ${imr.rt('res-page', 'pagers')}(${P()});`] : []),
    // the page-load cache's writes (res-cache-write.ts)
    ...(split && cached ? [`  ${imr.rt('res-cache-write', 'puts')}(${P()});`] : []),
    // resources loaded again at a bfcache restore and `online` (res-return.ts)
    ...(split ? returns(imr) : []),
    // (as rt/tree.ts data; one tree.ts cannot make the same nodes of is in the page's HTML)
    ...(restT.some((t) => data.has(t)) ? [`  ${imr.rt('tree', 'tree')}(${P()}.T, ${dataOf(restT.filter((t) => data.has(t)))});`] : []),
    ...(restT.some((t) => !data.has(t)) ? [`  Object.assign(${P()}.T, { ${restT.filter((t) => !data.has(t)).map((t) => `${t}: 1`).join(', ')} });`] : []),
    ...made.flatMap((l, i) => (toRest.has(ids[i]!) ? l : [])),
    ...(split ? [...hs.mount, ...links(), ...syncs] : []),
    ...(split && opts.swap ? [NAV_LOAD] : []),
  ];
  // Back and Forward without `cache` on a page without it (res-back.ts): as the rest module arrives (its top level,
  // the page's requests still out), before its writes
  const restTop = split ? [...(cx.backs ? [`${imr.rt('res-back', 'backs')}(${JSON.stringify(cx.backs)});`] : []), ...hs.top] : [];
  // `data-sn-options` (options.ts): its keys from the mount on, as main's
  const keyed = keys ? [`  ${im.rt('options', 'options')}(${P()});`] : [];
  // bindings in a closed dialog wait for it (dialog.ts): its listeners before the root listeners
  const dlgs = [...ir.roots, ...ids.flatMap((t) => ir.templates[t]!.nodes)].some((nd) => nd.dl) ? [`  ${im.rt('dialog', 'dialogs')}(${P()});`] : [];
    const body = [...setup, ...keyed, ...si, ...res, ...(paged && !split ? [`  ${im.rt('res-page', 'pagers')}(${P()});`] : []), ...(cx.backs && !split ? [`  ${im.rt('res-back', 'backs')}(${JSON.stringify(cx.backs)}, ${P()});`] : []), ...(cached && !split ? [`  ${im.rt('res-cache-write', 'puts')}(${P()});`] : []), ...(split ? [] : returns(im)), ...dlgs, ...hs.listen, ...(split ? [] : [...hs.mount, ...links(), ...(syncs.length ? [`  if (${P()}.w) {`, ...syncs, '  }'] : [])]), ...nodes, ...(vtEarly ? [`  ${im.rt('transition', 'transition')}(${P()});`] : []), ...(!split && opts.swap ? [NAV_LOAD] : []),
    // a dev build: the mount is over (rt/dev.ts `end`)
    ...(dev ? [`  ${im.rt('dev', 'end')}(${P()});`] : [])];
  const page = im.rt('core', 'page');
  const tokens = (ls: string[]) => [...new Set(ls.flatMap((l) => [...l.matchAll(/\u0002(\d+)\u0002/g)].map((m) => +m[1]!)))];
  const used = tokens([...body, ...(split ? [] : hs.top)]);
  const restUsed = tokens([...restBody, ...restTop]);
  // the helpers and runtime names the page's code calls (main's page module imports them from its runtime)
  // a page in one language: `date` reads the build's tables for its styles (main's `$dates`), without `Intl`
  const datesFor = (u: number[]) => (lang && parts.helpers.builtin.includes('date') && u.some((i) => new RegExp(`${NAME_START}date\\(`).test(parts.fns[i]!)) ? dateTablesCode(lang, parts.fns) : null);
  const dates = datesFor(used), restDates = split ? datesFor(restUsed) : null;
  const content = imports(parts, used, im, opts, later, dates ? ['date'] : []);
  const restContent = split ? imports(parts, restUsed, imr, opts, later, restDates ? ['date'] : []) : [];
  const datesLine = (d: string | null, i: Imports, f = '$dates') => (d ? [`const date = ${i.rt('helpers', f)}(${JSON.stringify(lang)}, ${d});`] : []);
  const firstDates = datesLine(dates, im), restDatesLine = datesLine(restDates, imr);
  // component scripts' classes, lazy packages' and lazy helper modules' loaders (emit-lazy.ts), each module its own
  const idsOf = (u: number[]) => new Set(u.flatMap((i) => [...parts.fns[i]!.matchAll(NAME)].map((m) => m[0])));
  const lazyDecl = lazyBindings(cx, parts, idsOf(used), format);
  cx.im = imr;
  const restLazy = split ? lazyBindings(cx, parts, idsOf(restUsed), format) : [];
  cx.im = im;
  // a function used twice or more is a const where a row's make function uses it (a list's template or one inside
  // it: one function for every row); elsewhere (the mount, a branch) it is written at each use, which compresses better.
  // The rest module writes each use in place
  const rows = rowTemplates(ir);
  const count = new Map<number, number>();
  for (const l of [...body, ...(split ? [] : hs.top)]) for (const m of l.matchAll(/\u0002(\d+)\u0002/g)) count.set(+m[1]!, (count.get(+m[1]!) ?? 0) + 1);
  const inRow = new Set(made.flatMap((l, i) => (rows.has(ids[i]!) && !toRest.has(ids[i]!) ? [...l.join('\n').matchAll(/\u0002(\d+)\u0002/g)].map((m) => +m[1]!) : [])));
  const hoisted = new Map(used.filter((i) => count.get(i)! > 1 && inRow.has(i)).sort((a, b) => a - b).map((i) => [i, name(`f${i}`)]));
  const fill = (s: string) => s.replace(/\u0002(\d+)\u0002/g, (_, i) => hoisted.get(+i) ?? text(+i, im));
  const inline = (s: string) => s.replace(/\u0002(\d+)\u0002/g, (_, i) => text(+i, imr));

  // CSS branches: their variants in the HTML, removed by the mount's first call
  const br = opts.branches ? branches({ ir, fns: parts.fns, templates, html, apis: opts.apis ?? null }) : null;
  if (br?.anchors.length || br?.holds.length) {
    // (held placeholders: until the anchor's condition holds, or the token's resources it waits for stop loading)
    const holds = (br.holds ?? []).map((h) => {
      const b = ir.roots.find((nd) => nd.id == h.id)!.b[0]!, d = [...new Set([...(b.d ?? []) as number[], ...h.res.map((r) => ir.ps.x['$meta.' + r]!)])];
      return `  ${im.rt('dom', 'hold')}(${h.id}, ($) => (${parts.fns[h.f]})($) || !(${h.res.map((r) => `$.$meta[${JSON.stringify(r)}].loading`).join(' || ')}), ${JSON.stringify(d)});`;
    });
    body.unshift(`  ${im.rt('dom', 'unvary')}();`, ...holds);
  }
  // (before the draw module: the resources the early code requests keep their drawing code there)
  // (the early code and the facts go into the build's head file, CONTRACT.md "Draw pass" 12; the draw module knows
  // what it did: its guard, its map)
  let early = opts.early ? earlyHead(parts as Parameters<typeof earlyHead>[0], opts.early, br?.facts ?? []) : undefined;
  let flags = br?.head ?? null;
  if (early?.facts) flags = null;
  else if (early && flags) early = earlyHead(parts as Parameters<typeof earlyHead>[0], opts.early!, []);
  if (early?.early.length) im.side(RT + 'handover');
  // persisted facts (§3.2): root anchors over persisted state, their condition evaluated by the draw module's top level;
  // only with a draw module that draws the template (else nothing is written)
  let pf: PersistedFact[] = [];
  if (opts.branches && opts.draw) {
    const taken = new Set([...(br?.anchors ?? []), ...(br?.holds ?? []).map((h) => h.id)]);
    pf = persistedFacts({ ir, fns: parts.fns, templates }, taken, br?.facts.length ?? 0, br ? br.notes : []).filter((p) => !toRest.has(p.x));
  }
  // the draw module (emit-draw.ts): its own imports, the same templates
  let draw: Draw | undefined;
  if (opts.draw) {
    const dim = new Imports(name);
    draw = emitDraw({
      ir: drawIR(ir, bfns), fns: bfns, templates: templates.map((x, i) => (toRest.has(i) ? null : x)), im: dim, name, apis: opts.apis, format, unvary: !!br?.anchors.length || pf.length > 0, early: early?.early ?? [],
      ...(pf.length ? { pfacts: pf } : {}),
      ...(early?.script && format == 'module' ? { pre: { si: !!early.si } } : {}),
      ...(br?.holds.length ? { holds: br.holds } : {}),
      ...(opts.ahead ? { ahead: opts.ahead } : {}),
      ...(lang ? { lang } : {}),
      // (the components' early renderers: CONTRACT.md "Draw pass" 13)
      ...(parts.scripts?.some((x) => x.early) ? { renderers: Object.fromEntries(parts.scripts.flatMap((x) => (x.early ? [[x.local, x.early]] : []))) } : {}),
      ...(opts.appLocale ? { appLocale: true, formatters: parts.helpers.builtin.filter((h) => FORMATTERS.includes(h)) } : {}),
      // (`$lang`: not for `date` off the tables, `$datesDraw`, which formats in the page's language)
      setup: lang && (readsLocale || parts.helpers.builtin.some((h) => FORMATTERS.includes(h) && (h != 'date' || !dateTablesCode(lang, parts.fns)))) ? [`${dim.rt('helpers', '$lang')}(${JSON.stringify(lang)});`] : [],
      calls: (u) => {
        const dt = datesFor(u);
        return [...imports(parts, u, dim, opts, (what) => skipDraw(what), dt ? ['date'] : []), ...datesLine(dt, dim, '$datesDraw')];
      },
    });
  }
  // the persisted facts' variants, when the draw module draws their templates; the mount removes them as any variant
  const pv = draw?.code ? pf.filter((p) => draw!.ids?.includes(p.x)) : [];
  const pw = pv.length ? persistedVariants(br?.html ?? html, templates, pv) : null;
  if (pw && !br?.anchors.length && !br?.holds.length) body.unshift(`  ${im.rt('dom', 'unvary')}();`);
  // the rest module, when the page has anything for it; the first module asks for it (a build) or render() gives it
  const hasRest = split && (restBody.length > 0 || imr.specifiers().length > 0);
  // a page of a `localePrefix` build records its language per visit (main's page module; docs/static-pages.md): the
  // chooser at an unprefixed URL and sinter-axum's `choose` follow the `locale` cookie. In the rest module when the
  // page has one (no first-render byte), else in the first module, before the mount
  const cookie = opts.locale && opts.locale.prefix !== false ? `document.cookie = ${JSON.stringify(`locale=${encodeURIComponent(opts.locale.name)}; Path=/; Max-Age=31536000; SameSite=Lax`)};` : null;
  if (cookie && hasRest) restBody.unshift(`  ${cookie}`);
  const firstCookie = cookie && !hasRest ? cookie : null;
  // (the code before the import lines: a dev build's functions import from rt/dev.ts as they are written)
  const restTopCode = hasRest ? restTop.map(inline) : [], restBodyCode = hasRest ? restBody.map(inline) : [];
  const restCode = hasRest ? [
    ...imr.lines(format),
    ...restContent,
    ...restDatesLine,
    ...restLazy,
    ...restTopCode,
    `${format == 'module' ? 'export default' : 'return'} (${P()}) => {`,
    ...restBodyCode,
    '};',
    '',
  ].join('\n') : null;
  const splitCall = hasRest && typeof opts.split == 'string' ? im.rt('split', 'split') : null;
  // a page with same-page links the rest module handles (query-links.ts): a click on one before it ran is held (split.ts `hold`)
  const holds = hasRest && !!reads && !navThen, holdCall = splitCall && holds ? im.rt('split', 'hold') : null;
  // the templates the draw module carries (`self.sn$T`): not shipped twice
  const shared = new Set(opts.shareT && draw?.code ? draw.ids ?? [] : []);
  const hoistedCode = [...hoisted].map(([i, n]) => `const ${n} = ${text(i, im)};`), topCode = split ? [] : hs.top.map(fill), bodyCode = body.map(fill);
  // (built whole: the templates its HTML leaves out, as data)
  const firstData = !split && data.size ? [`${im.rt('tree', 'tree')}(${T}, ${dataOf([...data])});`] : [];
  // the streams whose URL is a constant, opened before the mount asks anything (sync-open.ts; sync.ts takes them over)
  const opens = new Map<string, Set<string>>();
  let dynamic = false;
  for (const x of ir.syncs ?? []) {
    const m = x.u == null ? null : /^\(\$\) => ("(?:[^"\\]|\\.)*")$/.exec(parts.fns[x.u]!.trim());
    if (!m) { dynamic = true; continue; }
    const n = opens.get(m[1]!) ?? opens.set(m[1]!, new Set()).get(m[1]!)!;
    for (const e of x.events) n.add(e.name);
    if (x.heartbeat) n.add('heartbeat');
  }
  const openCode = [...opens].map(([u, n]) => `${im.rt('sync-open', 'open')}(${u}, ${JSON.stringify([...n])});`);
  // swaps: the mount handed to the swap that loads the file (`sn$w`), else run and its page kept (`sn$p`: the swap
  // destroys it, with its own copy of core.ts's `destroy`). A page with a head file calls the head file's `sn$w` (it
  // keeps the page), others say it here; the templates and the path table are declared in the handed function (the
  // minifier then writes them in their one place) unless top-level code reads them
  const swapping = !!opts.swap && format == 'module';
  const tDecl = `const ${T} = [${arrayHoles(templates.map((x, i) => (toRest.has(i) || shared.has(i) || data.has(i) ? null : x)))}];`, psDecl = `const ${PS} = ${pathTable(ir.ps)};`;
  const top = [...firstData, ...content, ...firstDates, ...lazyDecl, ...hoistedCode, ...topCode];
  const inner = swapping && !top.some((l) => new RegExp(`(?<![\\w$])(${[T, PS].map((x) => x.replace(/\$/g, '\\$')).join('|')})(?![\\w$])`).test(l));
  const hasHead = !!(flags || early?.script);
  // (with swaps, the handed function runs per visit: the cookie is written in it)
  const swapCookie = swapping ? firstCookie : null, block = inner || !!swapCookie;
  const mount = `${format == 'module' ? '' : 'return '}${swapping ? `${hasHead ? 'sn$w' : '(self.sn$w || ((f) => self.sn$p = f()))'}(() => ${block ? `{ ${swapCookie ? `${swapCookie} ` : ''}${inner ? `${tDecl} ${psDecl} ` : ''}return ` : ''}` : ''}${holdCall ? `${holdCall}(` : ''}${splitCall ? `${splitCall}(` : ''}${page}(${PS}, ${T}, (${pg ?? ''}) => {`;
  const code = [
    ...im.lines(format),
    ...(inner ? [] : [tDecl]),
    ...firstData,
    ...(inner ? [] : [psDecl]),
    ...content,
    ...firstDates,
    ...lazyDecl,
    ...hoistedCode,
    ...topCode,
    ...openCode,
    ...(firstCookie && !swapping ? [firstCookie] : []),
    mount,
    ...bodyCode,
    format == 'module' ? `})${splitCall ? `, ${opts.split})` : ''}${holdCall ? ')' : ''}${swapping ? (block ? ' })' : ')') : ''};` : '}, sn$o);',
    '',
  ].join('\n');
  const streams = opts.swap && ir.syncs?.length ? `[${[...[...opens].map(([u, n]) => `[${u},${JSON.stringify([...n])}]`), ...(dynamic ? ['0'] : [])].join(',')}]` : null;
  return { code, ...(cx.flags ? { rows: cx.flags } : {}), ...(split ? { rest: restCode } : {}), ...(holds ? { hold: true as const } : {}), ...(streams ? { streams } : {}), html: withTemplates(pw?.html ?? br?.html ?? html, templates.map((x, i) => (data.has(i) ? null : x)), draw?.code ? draw.ids ?? [] : null), templates, ...(data.size ? { dataT: [...data] } : {}), imports: im.specifiers(), todo, ...(opts.branches ? { css: (br?.css ?? '') + (pw?.css ?? ''), head: flags, notes: br?.notes ?? [] } : {}), ...(early ? { early } : {}), ...(draw ? { draw: draw.code, ...(draw.reason ? { drawReason: draw.reason } : {}), ...(draw.ids ? { drawT: draw.ids } : {}), ...(draw.r ? { drawR: true as const } : {}), ...(draw.code && draw.late ? { drawLate: draw.late } : {}), ...(draw.code && draw.bare ? { drawBare: true as const } : {}), ...(draw.code && draw.texts ? { drawTexts: draw.texts } : {}) } : {}) };
}

/**
 * The IR the draw module is written from. A component's script (a `cmp` binding, not a ref) fills its element after the
 * paint pass, so the draw leaves it empty: a branch the page-load cache's data shows around one would paint without it,
 * and what follows it would move when the runtime fills it (RealWorld's article on a repeat visit: `<md-view>`, CLS
 * 0.36). The resources that pick such a branch (emit-draw.ts `cmpGated`) are drawn without their cache entry (as
 * loading: the branch is the runtime's, rendered whole, as on a first visit). A resource with `then` is drawn without
 * its embedded data (the draw does not run `then`, which the runtime runs on that data at mount: the draw paints the
 * resource loading, or from its cache entry; CONTRACT.md "Draw pass" 2), but a `file:` one (a constant, never loaded:
 * the draw refuses it with `then`). Its cache entry is drawn as any (exec.ts: no `then` for data a cache showed). A
 * `for` resource is drawn without its cache (res-each.ts: res-cache.ts finds no entry for it).
 */
function drawIR(ir: Cx['ir'], fns: string[]): Cx['ir'] {
  const off = (r: ResourceDef) => r.then != null && !r.fx && r.data != null;
  if (!ir.resources.some((r) => off(r) || r.cache != null)) return ir;
  const gated = ir.resources.some((r) => r.cache != null) ? cmpGated(ir, fns) : new Set<string>();
  if (!ir.resources.some((r) => off(r) || (r.cache != null && (r.each || gated.has(r.name))))) return ir;
  return {
    ...ir, resources: ir.resources.map((r) => {
      const x = { ...r };
      if (off(r)) delete x.data;
      if (r.each || gated.has(r.name)) delete x.cache;
      return x;
    }),
  };
}

/** The rest module's (or a page built whole: its mount's) last line with swaps on: the build's nav file, `<template id="sn-n">`'s script cloned (no script URL from a string). */
const NAV_LOAD = '  { const t = document.getElementById("sn-n"); t && document.head.append(document.importNode(t.content.firstChild, true)); }';

/** The module's `T` as an array literal's elements: 1 for a template (in the page's HTML), a hole for each null (no trailing holes). */
function arrayHoles(xs: Array<string | null>): string {
  let end = xs.length;
  while (end && xs[end - 1] == null) end--;
  return xs.slice(0, end).map((x) => (x == null ? '' : '1')).join(', ');
}

/**
 * The page with its templates (`templates`: the draw module's and the first module's, and a rest module's template
 * rt/tree.ts cannot make; null for the others) as `<template id="sn-t-N">` at the end of its body: the HTML parser makes
 * their content, dom.ts `clone` and the draw's find it by id. No code parses HTML from a string (Trusted Types,
 * docs/security.md). `drawn`: a draw module's, first, then `<template id="sn-d">`: the draw starts once that is parsed
 * (emit-draw.ts `selfStart`), the others still loading.
 */
function withTemplates(html: string, templates: Array<string | null>, drawn: number[] | null): string {
  const one = (i: number) => (templates[i] == null ? '' : `<template id="sn-t-${i}">${shortHtml(templates[i]!)}</template>`);
  const ids = templates.map((_, i) => i), first = drawn ? ids.filter((i) => drawn.includes(i)) : [];
  const t = [...first.map(one), drawn ? '<template id="sn-d"></template>' : '', ...ids.filter((i) => !first.includes(i)).map(one)].join('');
  if (!t) return html;
  const at = html.lastIndexOf('</body>');
  return at < 0 ? html + t : html.slice(0, at) + t + html.slice(at);
}

/**
 * `SUBMIT_MARK` on the elements with a `submit` binding: a root in `html` (its `data-sn` id), a template's node in its
 * HTML in `tpls` (changed in place, by its path). Returns the page's HTML.
 */
function markSubmits(ir: Cx['ir'], html: string, tpls: Map<number, string>): string {
  const sub = (nd: Cx['ir']['roots'][number]) => nd.b.some((b) => b.k == 'on' && b.n == 'submit');
  for (const nd of ir.roots) if (nd.id != null && sub(nd)) html = html.replace(new RegExp(`(\\sdata-sn="${nd.id}")(?=[\\s/>])`), `$1 ${SUBMIT_MARK}`);
  ir.templates.forEach((t, i) => {
    for (const nd of t?.nodes ?? []) if (nd.path && sub(nd) && tpls.has(i)) tpls.set(i, markAt(tpls.get(i)!, nd.path, SUBMIT_MARK));
  });
  return html;
}

/** The page's head templates (`<template id="sn-t-N">`, finish.ts): their content's HTML by id, and the page without them. */
function headTemplates(page: string): { html: string; tpls: Map<number, string> } {
  const doc = parse5.parse(page, { sourceCodeLocationInfo: true });
  const tpls = new Map<number, string>(), cuts: Array<[number, number]> = [];
  const visit = (n: any) => {
    if (n.nodeName == 'template') {
      const id = /^sn-t-(\d+)$/.exec(n.attrs.find((a: { name: string }) => a.name == 'id')?.value ?? '')?.[1];
      const loc = n.sourceCodeLocation;
      if (id && loc?.startTag && loc.endTag) {
        // (a template with no content, `<template data-sn-for="x in xs"></template>`: an empty comment, so each row or
        // branch has a node of its own and renders nothing, as main's renders none; list.ts and if.ts need one)
        tpls.set(+id, page.slice(loc.startTag.endOffset, loc.endTag.startOffset) || '<!---->');
        cuts.push([loc.startOffset, loc.endOffset]);
        return;
      }
    }
    for (const c of n.childNodes ?? []) visit(c);
    if (n.content) visit(n.content);
  };
  visit(doc);
  let html = page;
  for (const [a, b] of cuts.sort((x, y) => y[0] - x[0])) html = html.slice(0, a) + html.slice(b);
  return { html, tpls };
}

/** The built-in formatters (they read the locale). */
const FORMATTERS = ['date', 'relative', 'number', 'bytes'];

/**
 * `$apis(table, origins)` (api.ts): the page's API table as main's page module writes it (`runtimeApi`, a `signIn` in
 * the page's language) and the build's and APIs' origins; on a page that requests (`requests`), with APIs or origins
 * configured.
 */
function apisCall(cx: Cx, opts: GenOpts, requests: boolean): string[] {
  const list = opts.apis?.list ?? [];
  const origins = [...new Set([...(opts.origins ?? []), ...apiOrigins(opts.apis)])];
  // (the build's origins without APIs too: the weather app's requests go to its two origins, sinter({ origins }))
  if (!requests || (!list.length && !origins.length)) return [];
  const table = list.map((a) => runtimeApi(a.token?.signIn && opts.locale ? { ...a, token: { ...a.token, signIn: localSignIn(a.token.signIn, opts.locale) } } : a));
  return [`${cx.im.rt('api', '$apis')}(${JSON.stringify(table)}${origins.length ? `, ${JSON.stringify(origins)}` : ''});`];
}

/**
 * Whether the page reads or writes `$url`: a binding's dependency or write, a resource's (CONTRACT.md: `url()` first),
 * or code that runs at an event (a handler's, an action's, a resource's `then`: `fns` the page's functions).
 */
function readsUrl(ir: Cx['ir'], fns: string[]): boolean {
  const u = ir.ps.x.$url;
  if (u == null) return false;
  const under = (n: number): boolean => n == u || (n >= 0 && under(ir.ps.p[n]!));
  const nodes = [...ir.roots, ...ir.templates.flatMap((t) => t.nodes)];
  const code = [
    ...nodes.flatMap((nd) => nd.b.flatMap((b) => (b.k == 'on' || b.k == 'model' ? [b.f, b.a] : []))),
    ...ir.actions.flatMap((a) => [a.u, a.body, a.then, a.catch, a.when, a.confirm, a.call?.args]),
    ...ir.resources.map((r) => r.then),
  ];
  return nodes.some((nd) => nd.b.some((b) => [...(b.d ?? []), ...(b.w ?? [])].some((d) => under(d as number))))
    || ir.resources.some((r) => r.paginate?.model != null || [...(r.deps ?? []), ...(r.w ?? [])].some((d) => under(d as number)))
    || code.some((i) => i != null && /\$\.\$url\b/.test(fns[i as number] ?? ''));
}

/**
 * The imports of what the used functions call: the runtime's helpers (`date`, `relative`, `$k`...; main imports them
 * from its runtime) and the app's helpers and namespace members, each from the module that declares it, as main's
 * `helperImports`. Returns the declarations of the content namespaces' entries they call (`contentDecl`).
 */
function imports(parts: GenParts, used: number[], im: Imports, opts: GenOpts, later: Cx['later'], own: string[] = []): string[] {
  const { helpers, actions } = opts, decl: string[] = [];
  const ids = new Set<string>();
  for (const i of used) for (const m of parts.fns[i]!.matchAll(NAME)) ids.add(m[0]);
  for (const h of ['$k', ...parts.helpers.builtin]) if (ids.has(h) && !own.includes(h)) im.from(`${RT}helpers`, h, h);
  // images from the API: the resizing service's URLs (rt/remote.ts), the config the build resolved
  if (parts.remote && ids.has('$ri')) decl.push(`const $ri = ${im.rt('remote', 'remote')}(${JSON.stringify(parts.remote)});`);
  for (const h of parts.helpers.user) if (ids.has(h)) {
    if (!helpers?.module) throw new Error(`sinter: the page calls helper \`${h}\`: generatePage needs the helpers manifest (opts.helpers)`);
    const o = helpers.from?.[h];
    im.from(o?.module ?? helpers.module, o?.name ?? h, h);
  }
  for (const [ns, members] of Object.entries(parts.namespaces)) for (const m of members) {
    // (a nested content id's entry, `m.inbox.unread`, is `m$inbox$$unread`: the compiler's name for it)
    const local = nsLocal(ns, m);
    if (!ids.has(local)) continue;
    const info = helpers?.namespaces[ns];
    if (info?.module.startsWith('sinter:content/')) {
      const spec = parts.contentNs?.[ns] ?? opts.contentNs?.[ns];
      if (spec) decl.push(contentDecl(local, m, spec, opts.locale?.name ?? null, im));
      else later(`content namespaces (\`${ns}\`: its entries, \`contentNs\`)`, 'phase 2');
      continue;
    }
    if (!info) { later(`content namespaces (\`${ns}\`)`, 'phase 2'); continue; }
    im.from(info.from?.[m]?.module ?? info.module, info.from?.[m]?.name ?? m, local);
  }
  // action functions (`<sn-resource call>`; `data-sn-call` is task 1.10's): `$a$name` / `$a$ns$member`, as main imports them
  for (const c of parts.calls ?? []) {
    const [ns, m] = c.includes('.') ? c.split('.') as [string, string] : [null, c], local = ns ? `$a$${ns}$${m}` : `$a$${m}`;
    if (!ids.has(local)) continue;
    const mod = ns ? actions?.namespaces[ns]?.module : actions?.module;
    if (!mod) throw new Error(`sinter: the page calls action function \`${c}\`: generatePage needs the actions manifest (opts.actions)`);
    im.from(mod, m, local);
  }
  return decl;
}

type ContentSpec = NonNullable<CompileOptions['contentNs']>[string];

/**
 * A content namespace's entry the page calls (docs/proposals/messages.md §1; main's compiler/index.ts `contentLines`),
 * compiled in: `local` a function of the entry in the page's language. The built-in `{param}` form (`format: null`)
 * and what the namespace's formatter compiles in place (`inlineFn`: a plain message, its text) cost no import; any
 * other entry is a call of the formatter module's `format(entry, args, locale)`, imported for it alone.
 */
function contentDecl(local: string, m: string, spec: ContentSpec, lang: string | null, im: Imports): string {
  const e = spec.entries[m];
  if (spec.format === null) return `const ${local} = ${fillFn(typeof e == 'string' ? e : m)};`;
  const code = spec.inlineFn?.(e);
  if (code != null) return `const ${local} = ${code};`;
  const f = im.from(spec.format, 'format');
  return `const ${local} = (p) => ${f}(${JSON.stringify(e ?? null).replace(/</g, '\\u003c')}, p, ${JSON.stringify(lang)});`;
}

/** a `{param}` text as a function of its parameters (one missing at run time stays as written, as main's `t()`) */
function fillFn(s: string): string {
  const parts = s.split(/\{(\w+)\}/);
  if (parts.length == 1) return `() => ${JSON.stringify(s)}`;
  return `(p = {}) => ${parts.map((x, i) => (i % 2 ? `(${JSON.stringify(x)} in p ? p[${JSON.stringify(x)}] : ${JSON.stringify(`{${x}}`)})` : JSON.stringify(x))).join(' + ')}`;
}

