import { canonical } from './canon.js';
import { proc, nodeFs } from './proc.js';
import { auditText, sameText } from './audit.js';
import { compileParts, pageHead } from './passes.js';
import { type CompileOptions, type CompileResult, type CompiledParts, type EarlyParts, type FnSource, type FnSources, type HelperManifest, type HelperOrigin, type PrefetchParts, type EmbedSlot, type EmbedCond, type RuntimeReason, type ComputeCall } from './types.js';
import { localSignIn, requestUrl } from './url-code.js';
import { compactIR, type EarlyIR, type IR } from '../ir.js';
import { coreParts } from '../core-parts.js';
import { TYPES } from '../taps.js';
import { MappedLines, type SourceMap } from './sourcemap.js';
import { earlyRender } from './early-render.js';
import { dateTablesCode } from './date-tables.js';
import { runtimeApi } from './apis.js';

export type { SourceMap };
export type { CompileOptions, CompileResult, CompiledParts, EarlyParts, FnSource, FnSources, HelperManifest, HelperOrigin, PrefetchParts, EmbedSlot, EmbedCond, RuntimeReason, ComputeCall };
export type { Code, Diagnostic } from './diagnostics.js';
export type { CheckUnit } from './check-unit.js';
export type { ImageFormat, ImageHost, ImageInfo, ImageKind, ImageResult, ImageVariant } from './images.js';
export { FLUID_WIDTHS, TINY_BYTES } from './images.js';
export { Layout, evaluate, type FixedBox, type FluidPiece, type FluidSizes, type StyleSheet } from './layout.js';
export { formatDiagnostic, formatWarning, applyStrict, strictPromotes, docsUrl, suggest, CODES, ENVIRONMENT_CODES, HEURISTIC_CODES } from './diagnostics.js';
export { DIAGNOSTIC_DOCS, type DiagnosticDoc } from './diagnostic-docs.js';
export { compileParts, pageHead };
export { parseModule, readHelperManifest } from './helper-manifest.js';
export type { PageHead } from './types.js';
export { COMPLEXITY_DEFAULTS, type ComplexityLimits, type ComplexityOptions } from './complexity.js';

export const PACKAGE = '@tiaforge-ui/sinter';
/** what compiled modules import: the core and each feature, `@tiaforge-ui/sinter/runtime/<feature>` */
export const RUNTIME = `${PACKAGE}/runtime`;
/** lazy packages' generated modules (lazy-build.ts): `<pkg>.js` is the loader */
const LAZY_PREFIX = '/@sinter/lazy/';
/** the built-in messages: a helper namespace with this module is sinter's `m` */
import { nsLocal } from './expr.js';
import { memberNames, NAME_START, namesIn } from './code-text.js';
import { EARLY_FORMATTERS, isPackageModule } from './markup-names.js';
export const MESSAGES = `${PACKAGE}/messages`;
/**
 * The module a content namespace (`namespace()` in the content module, docs/proposals/messages.md §1) is registered
 * under in the helpers manifest: no module of its own, its members are its entries, which the page compiles in
 */
export const CONTENT_NS = 'sinter:content/';
/** whether a helpers manifest namespace's module is a content namespace's (the built-in messages included) */
export const isContentModule = (module: string) => module.startsWith(CONTENT_NS);


/** Compiles annotated HTML into a rewritten page and its page module. Pure and deterministic. */
export function compile(html: string, options: CompileOptions): CompileResult {
  // (docs/proposals/compile-once.md, (5)): every compile checked against itself linked, to find what linking misses
  if (proc?.env.SN_LINK_AUDIT && !options.dev) return options.definitions ? auditedLink(html, options) : audited(html, options);
  return compileOne(html, options);
}

/** a compile that links (a build's, `definitions`): the same page compiled on its own beside it, which it must be */
function auditedLink(html: string, options: CompileOptions): CompileResult {
  const alone = compileOne(html, { ...options, definitions: undefined }), linked = compileOne(html, options);
  // (a kept template's type check goes with its first entry's compile only, here the one before: the same unit,
  // the kept template's, which the build is handed as without the audit)
  if (options.templates && options.check) {
    differs('linked in its build', options.file, { ...alone, check: undefined }, { ...linked, check: undefined });
    if (!(alone.check && !linked.check)) return linked;
    const out = { ...linked, check: alone.check }, later = LATER.get(linked);
    if (later) LATER.set(out, later);
    return out;
  }
  differs('linked in its build', options.file, alone, linked);
  return linked;
}

/** the first place two results differ, thrown */
function differs(what: string, file: string, x: CompileResult, y: CompileResult) {
  sameText(auditText(x), auditText(y), (i) => `sinter link audit: ${file}: ${what} differs at ${i}`, ['compiled', 'linked  '], 120);
}

/**
 * `SN_LINK_AUDIT=1`: the page compiled as always, and again through a cache of shared definitions (seen, then recorded,
 * then linked). The two must be the same, every field; the first difference throws. The page compiled as always is returned.
 */
function audited(html: string, options: CompileOptions): CompileResult {
  const plain = compileOne(html, options);
  // linked into the page as it is (three rounds: a definition seen, recorded, linked), and into the same page under another
  // name and in another folder (the plans the first recorded: numbered alike, the file not), each against that page compiled
  const definitions = new Map<string, unknown>();
  const named = options.file.replace(/([^/]*)$/, 'sn-audit-$1'), moved = options.file.replace(/([^/]*)$/, 'sn-audit/$1');
  const linked: CompileResult[] = [], others: Array<[string, CompileResult, CompileResult]> = [];
  // what linking did, for the log (`SN_LINK_AUDIT_LOG=<file>`: one line per page)
  type Stats = { hits: number; recorded: number; refused: string[]; missed?: number };
  const g = globalThis as { __snLink?: Stats };
  const was = g.__snLink, st: Stats = { hits: 0, recorded: 0, refused: [], missed: 0 };
  let last: Stats = { hits: 0, recorded: 0, refused: [] };
  // (not the caller's kept templates: what the caller counts of them is its own compile's; a kept walk gives the same page)
  try {
    for (let i = 0; i < 3; i++) {
      g.__snLink = { hits: 0, recorded: 0, refused: [], missed: 0 };
      linked.push(compileOne(html, { ...options, templates: undefined, definitions }));
      last = g.__snLink;
      st.hits += last.hits; st.recorded += last.recorded; st.refused.push(...last.refused); st.missed! += last.missed ?? 0;
    }
    // (not where helpers fold: their calls are kept per file, and a caller counts them)
    if (!options.helperValues) for (const [what, file] of [['under another name', named], ['in another folder', moved]] as const) {
      g.__snLink = { hits: 0, recorded: 0, refused: [] };
      others.push([`linked into the page ${what}`, compileOne(html, { ...options, file, templates: undefined }), compileOne(html, { ...options, file, templates: undefined, definitions })]);
    }
  } finally {
    g.__snLink = was;
    const log = proc?.env.SN_LINK_AUDIT_LOG;
    if (log) nodeFs()?.appendFileSync(log, JSON.stringify({ file: options.file, linked: last.hits, recorded: st.recorded, refused: st.refused }) + '\n');
  }
  // the same page again links what it recorded: a plan that does not hold on its own page is a recording that missed
  // something (and a check that links nothing checks nothing)
  if (st.missed) throw new Error(`sinter link audit: ${options.file}: a plan recorded on this page does not link into it again`);
  if (st.recorded && !last.hits) throw new Error(`sinter link audit: ${options.file}: ${st.recorded} definitions recorded, none linked in the third round`);
  for (const [what, x, y] of [['compiled where first seen', plain, linked[0]!], ['recorded', plain, linked[1]!], ['linked', plain, linked[2]!], ...others] as const) differs(what, options.file, x, y);
  return plain;
}

/** (`prefetchLater`) each result's page module written with another `prefetch`, and its description's `prefetch` */
const LATER = new WeakMap<CompileResult, { module: (prefetch: string | null) => { module: string; map?: SourceMap }; described: NonNullable<CompiledParts['firstPrefetch']> }>();

/**
 * A build's page compiled with `prefetchLater`: its page module (and source map) as `compile` writes it with this
 * `prefetch` instead of the one it was given (everything else of the page is the same), or null for a result that
 * was not (`moduleWith(out, options.prefetch)` is `out`'s own module).
 */
export function moduleWith(out: CompileResult, prefetch: string | null): { module: string; map?: SourceMap } | null {
  return LATER.get(out)?.module(prefetch) ?? null;
}

/**
 * A build's page compiled with `prefetchLater`: what another page can request ahead for it as its description
 * (`describeOnly`) gives it, read off its first pass; `{ why }` where that is not known there; null for a result that
 * was not compiled with `prefetchLater`.
 */
export function describedPrefetch(out: CompileResult): NonNullable<CompiledParts['firstPrefetch']> | null {
  return LATER.get(out)?.described ?? null;
}

/** the parts of the early runtime a page's early file uses (src/runtime/early-flags.ts): `EMBEDDED`, the reader of embedded data */
export const earlyRuntimeParts = (ir: Pick<EarlyIR, 'emb'>): string[] => (ir.emb ? ['EMBEDDED'] : []);

function compileOne(html: string, options0: CompileOptions): CompileResult {
  const raw = compileParts(html, options0);
  // `SN_CANON=1` (redesign-notes/stage5-assembly.md, step 0): the output in its canonical numbering, to count what a
  // step that renumbers would change, and to compare two builds up to numbering (the app audits' `--canon`)
  const parts = proc?.env.SN_CANON === '1' && !options0.dev ? { ...canonical(raw), ...(raw.check ? { check: raw.check } : {}) } : raw;
  // a content namespace loaded per axis: its entries at the page's point, as the compile resolved them
  const options = parts.contentNs ? { ...options0, contentNs: parts.contentNs } : options0;
  // the images' rules: imported, so the bundler puts them in the page's stylesheet (no request, no inline style)
  // and the components' scoped styles, the same way
  const css = (parts.images?.css && options.images?.stylesheet ? `import ${JSON.stringify(options.images.stylesheet)};\n` : '')
    + (parts.paint && options.paintCss ? `import ${JSON.stringify(options.paintCss)};\n` : '')
    + (options.componentCss ? parts.styles.map((x) => `import ${JSON.stringify(options.componentCss!(x.name))};\n`).join('') : '')
    // components with a script: their modules, which the `cmp` bindings hand to the components feature
    + parts.scripts.filter((x) => !x.lazy).map((x) => `import { ${x.export} as ${x.local} } from ${JSON.stringify(x.module)};\n`).join('')
    + lazyScripts(parts, options);
  const page = pageLines(parts, options);
  const out: CompileResult = {
    html: parts.html, module: css + page.text(), runtime: parts.runtime, preload: parts.preload, ...(parts.static ? { static: true as const } : {}),
    diagnostics: parts.diagnostics, files: parts.files, ...(parts.globs ? { globs: parts.globs } : {}), ...(parts.pages ? { pages: parts.pages } : {}), ...(parts.axes ? { axes: parts.axes } : {}), ...(options.contentNs ? { contentNs: options.contentNs } : {}), styles: parts.styles, prefetch: parts.prefetch, embed: parts.embed, ...(parts.remember ? { remember: parts.remember } : {}), ...(parts.compute ? { compute: parts.compute } : {}), path: parts.ir.path ?? [], ...(parts.ir.urlArrays ? { urlArrays: parts.ir.urlArrays } : {}), ...(parts.prefetchOff ? { prefetchOff: true as const } : {}), ...(parts.loadEffect ? { loadEffect: parts.loadEffect } : {}), ...(parts.permanent ? { permanent: parts.permanent, ...(parts.keptSource ? { keptSource: parts.keptSource } : {}), ...(parts.keptBound ? { keptBound: parts.keptBound } : {}) } : {}), ...(parts.swapOff ? { swapOff: true as const } : {}),
    ...(parts.ir.urlReads ? { sameLinks: true as const } : {}),
    // the parts of the core the page module uses (a site's core keeps their union: src/core-parts.ts)
    ...(parts.static ? {} : { core: coreParts(parts.ir, parts.fns) }),
    ...(!parts.static && options.observe && !options.dev && [...parts.ir.roots, ...parts.ir.templates.flatMap((t) => t.nodes)].some((n) => n.b.some((b) => b.k === 'model' || (b.k === 'on' && TYPES.includes(b.n!)))) ? { taps: true as const } : {}),
    // and of the early runtime, which its early file uses (the site's head script keeps their union: src/runtime/early-flags.ts)
    ...(parts.early !== undefined && !parts.static ? { earlyRuntime: parts.early && !parts.early.alone ? earlyRuntimeParts(parts.early.ir) : [] } : {}),
  };
  if (parts.check) out.check = parts.check;
  const lazy = parts.scripts.filter((x) => x.lazy);
  if (lazy.length) out.lazyScripts = lazy.map((x) => ({ module: x.module, lazy: x.lazy!, ...(x.of ? { of: x.of } : {}) }));
  const map = options.sourcemap ? page.map(parts.sources, css.split('\n').length - 1) : null;
  if (map) out.map = map;
  if (options.prefetchLater) LATER.set(out, {
    module: (prefetch) => {
      const again = pageLines(parts, { ...options, prefetch });
      const m = options.sourcemap ? again.map(parts.sources, css.split('\n').length - 1) : null;
      return { module: css + again.text(), ...(m ? { map: m } : {}) };
    },
    described: parts.firstPrefetch ?? { why: 'no first pass' },
  });
  if (parts.images) out.images = parts.images;
  if (parts.paint !== undefined) out.paint = parts.paint;
  if (parts.unheld) out.unheld = parts.unheld;
  if (parts.waits) out.waits = parts.waits;
  if (parts.remoteWidths) out.remoteWidths = parts.remoteWidths;
  // a page with nothing to run gets no early script either, not even for the app's early module
  if (parts.static && parts.early !== undefined) out.early = null;
  else if (parts.early !== undefined) setEarly(out, parts.early, options, parts.fns, parts.ir.rm);
  if (parts.unlistedOrigins) out.unlistedOrigins = parts.unlistedOrigins;
  return out;
}

/**
 * Component scripts that load apart from the page bundle: imported when an instance is first rendered, with the
 * lazy packages they reach (`later`: the module and the packages' loaders at once, and the script chunk's URL for
 * the stale check, which the build writes in place of the mark). A script of a component library in `lazy` that
 * reaches none of it by name has no loader to wait for: its chunk brings what it imports.
 */
function lazyScripts(parts: CompiledParts, options: CompileOptions): string {
  const list = parts.scripts.filter((x) => x.lazy);
  if (!list.length) return '';
  const specs = [...new Set(list.flatMap((x) => x.lazy!))].sort();
  const loader = (s: string) => `$ls$${specs.indexOf(s)}`;
  const file = (m: string) => `${options.root.replace(/\/$/, '')}${m}`;
  return `import { later as $later } from '${RUNTIME}/lazy';\n`
    + specs.map((s) => `import { load as ${loader(s)} } from ${JSON.stringify(`${LAZY_PREFIX}${s}.js`)};\n`).join('')
    + list.map((x) => `const ${x.local} = $later(() => import(${JSON.stringify(x.module)}).then((m) => m[${JSON.stringify(x.export)}]), [${x.lazy!.map(loader).join(', ')}], ${options.dev ? 'null' : JSON.stringify(`__SN_CHUNK__${file(x.module)}__`)}, import.meta.url);\n`).join('');
}

/** gives the page's URL its remembered parameters (`data-sn-remember`) */
const rememberCall = ([cookie, names]: NonNullable<IR['rm']>) => `remember(${JSON.stringify(cookie)}, ${JSON.stringify(names)});`;

function setEarly(out: CompileResult, early: EarlyParts | null, options: CompileOptions, pageFns?: readonly string[], rm?: IR['rm']) {
  const ask = askLines(early, options), alone = !!early?.alone;
  // the URL gets its remembered parameters in the page's first script, before anything reads it (runtime/remember.ts)
  if (ask && rm) { ask.uses.push('remember'); ask.code = rememberCall(rm) + '\n' + ask.code; }
  if (ask && !alone) out.earlyAsk = `import { ${ask.uses.join(', ')} } from '${RUNTIME}/early';\n\n${ask.code}`; else delete out.earlyAsk;
  const lines = alone ? null : earlyLines(ask ? withoutRequests(early!) : early, options, pageFns, ask ? undefined : rm);
  out.early = lines && lines.text();
  const pkgs: DrawPackage[] = [], draw = alone && !ask ? undefined : drawLines(early, options, pageFns, pkgs, alone ? ask : null)?.text();
  out.earlyDrawPackages = pkgs.length ? pkgs.map(({ module, name }) => ({ module, name })) : undefined;
  if (draw) out.earlyDraw = draw; else delete out.earlyDraw;
  const map = lines && options.sourcemap ? lines.map(early?.sources) : null;
  if (map) out.earlyMap = map; else delete out.earlyMap;
}

/**
 * The page's early module: the app's early module first (it runs before any binding, e.g. to pick
 * the language), then the early bindings with only the helpers they call, started by `start()`
 * (with the built-in messages' locale source and wait, if the app has them). Null when there is
 * neither.
 */
export function earlyModule(early: EarlyParts | null, options: Pick<CompileOptions, 'helpers' | 'early' | 'observe'>): string | null {
  return earlyLines(early, options)?.text() ?? null;
}

/**
 * The early requests as code (early.ts `Requests`): per request, its URL as the page module's request layer will have
 * it, written out (`urlCode`: the literals, each value encoded; `$href` for a template of another shape), its `when`
 * before it, a paginated list's first-page parameters after it (literal text, a numbered list's page from the URL as an
 * expression; `withParams` when the template has a query of its own, which the pager's parameters are merged into),
 * and its API's settings. `uses`: the early module's exports it calls.
 */
export function earlyRequests(res: NonNullable<EarlyIR['res']>, as: EarlyIR['as']): { code: string; uses: string[] } {
  const uses = new Set<string>();
  const lines = res.map((r) => {
    const s = r.scope < 0 ? 'b' : `n[${r.scope}]`;
    const vals: string[] = [];
    for (const p of r.src) if (typeof p === 'number') vals[p] = `f[${p}](${s})`;
    let u = requestUrl(r.src, vals, r.q, r.sp ? { ...r.sp, code: `f[${r.sp.f}](${s})` } : undefined, uses);
    if (r.when != null) u = `f[${r.when}](${s}) && ${u}`;
    const args = [`() => ${u}`, r.a != null ? `a[${r.a}]` : '', r.r ? '1' : '', r.lo ? '1' : '', r.n != null ? JSON.stringify(r.n) : ''];
    while (args.at(-1) === '') args.pop();
    return `q(${args.map((x) => x || '0').join(', ')})`;
  });
  return { code: `(q, n, b${as?.length ? `, a = ${JSON.stringify(as)}` : ''}) => { ${lines.join('; ')}; }`, uses: [...uses] };
}

/**
 * The early page object's source, over the early table `f`: the early requests (`ir`), the table,
 * and the compiled renderer (early-render.ts); `uses`: the early module's exports it calls.
 */
export function earlyPage(early: EarlyParts): { code: string; uses: string[] } {
  const r = earlyRender(early.ir, early.fns);
  // a request's scope by the root whose state it is (the renderer keeps a scope only for nodes that open one)
  const res = early.ir.res?.map((x) => ({ ...x, scope: x.scope < 0 ? -1 : r.owner[x.scope]! }));
  const req = res ? earlyRequests(res, early.ir.as) : null;
  const ir = { ...(early.ir.path ? { path: early.ir.path } : {}), ...(early.ir.urlArrays ? { urlArrays: early.ir.urlArrays } : {}), ...(early.ir.emb ? { emb: early.ir.emb } : {}), ...(early.ir.si ? { si: early.ir.si } : {}) };
  // `$locale` read early: the page passes the configured locale source (else the early file carries no config)
  const lc = early.fns.some((x) => /\$\.\$locale\b/.test(x)), ls = !!early.ir.urlArrays;
  // a link's URL template (`data-sn-href`) rendered early: the early module fills it as the page module does
  const hr = ['$href', '$hq', '$hv'].filter((h) => early.fns.some((x) => x.includes(`${h}(`)));
  // array parameters: the page passes `lists` (else the early file carries none of it)
  // `data-sn-signed-in`: the page passes the guard (else the early file carries none of it); `signIn` a path, the one
  // without loginRedirect's options
  const away = early.ir.si ? (typeof early.ir.si.i == 'string' ? 'away' : 'awayVia') : null;
  // (an app that sets no locale: the page's `<html lang>`, which the page object carries; the head script's runtime is
  // shared, so a `$lang` in this file would not reach it)
  const extra = [...(lc && !early.lang ? ['locale'] : []), ...(ls ? ['lists'] : []), ...(away ? [away] : [])];
  const own = lc && early.lang ? `, locale: () => ({ get: () => ${JSON.stringify(early.lang)} })` : '';
  // a resource that needs its API's token: its early status reads whether one is stored
  // (and the guard, which the page passes it)
  const so = away || early.fns.some((x) => x.includes('$so(')) ? ['$so'] : [];
  // helpers the server runs, called early: the lookup over the page's placeholders (`cz`, its `$cw` and `$cq`, earlyLines)
  const more = [...extra, ...hr, ...so, ...(early.ir.cp ? ['cz'] : []), ...(req?.uses ?? [])];
  const uses = more.length ? [...new Set([...r.uses, ...more])].sort() : r.uses;
  return { code: `{ ir: ${JSON.stringify(ir)}, fns: f, scopes: ${r.scopes}, render: ${r.render}${req ? `, req: ${req.code}` : ''}${extra.map((x) => (x == away ? `, away: (o, b) => ${x}(o, b, $so)` : ', ' + x)).join('')}${own} }`, uses };
}

/** what an early module imports besides the runtime: the helpers and namespace members its functions call, the components' early renderers, the formatters */
type Imports = Pick<EarlyParts, 'helpers' | 'namespaces' | 'formatters' | 'renderers'>;

/** a helper a package provides, which a draw takes from outside: its module, the export, its name in the draw's functions */
interface DrawPackage { module: string; name: string; local: string }

function importLines(lines: MappedLines, x: Imports, options: Pick<CompileOptions, 'helpers' | 'locale' | 'contentNs'>, lang: string | undefined, dateFns: readonly string[], pkgs?: DrawPackage[]): void {
  const byModule = new Map<string, string[]>();
  // each from the module that declares it: past the helpers module and barrels, whose other
  // exports (a namespace object of every message) would otherwise load before the first paint
  const add = (mod: string, spec: string) => byModule.set(mod, [...(byModule.get(mod) ?? []), spec]);
  // (a package's, for a draw: not imported, taken from outside)
  const outside = (module: string, name: string, local: string) => !!pkgs && isPackageModule(module) && !!pkgs.push({ module, name, local });
  const as = (o: HelperOrigin, local: string) => (o.name === local ? local : `${o.name} as ${local}`);
  if (options.helpers.module) for (const h of x.helpers) {
    const o = options.helpers.from?.[h];
    if (!outside(o?.module ?? options.helpers.module, o?.name ?? h, h)) add(o?.module ?? options.helpers.module, o ? as(o, h) : h);
  }
  for (const [ns, members] of Object.entries(x.namespaces)) {
    const info = options.helpers.namespaces[ns]!;
    if (isContentModule(info.module)) { lines.push(contentLines(ns, members, options)); continue; }
    for (const m of members) {
      const o = info.from?.[m];
      if (!outside(o?.module ?? info.module, o?.name ?? m, `${ns}$${m}`)) add(o?.module ?? info.module, `${o?.name ?? m} as ${ns}$${m}`);
    }
  }
  for (const [mod, specs] of byModule) lines.push(`import { ${specs.join(', ')} } from ${JSON.stringify(mod)};`);
  // the early renderers of the components whose uses render early (docs/components.md#early-renderers): only this page's
  for (const [local, mod] of Object.entries(x.renderers ?? {})) lines.push(`import ${local} from ${JSON.stringify(mod)};`);
  // the built-in formatters the early bindings call, from the package (not the early runtime, which the build shares
  // between pages): each early file bundles only those it calls, beside the messages module that sets its locale
  // (in the page's language, when it has one: `$lang`)
  // (an app that sets no locale: the page's literal `<html lang>`; `$locale` early comes from the page object, `earlyPage`)
  if (x.formatters?.length) {
    // a date style in the page's language: read off a table the build writes here, without `Intl` (date-tables.ts);
    // the styles of the page module's calls too, so both files read the same tables whatever style a call computes
    const dates = lang && x.formatters.includes('date') ? dateTablesCode(lang, dateFns) : null;
    lines.push(`import { ${[...x.formatters.filter((f) => !dates || f !== 'date'), ...(lang ? ['$lang'] : []), ...(dates ? ['$dates'] : [])].join(', ')} } from '${RUNTIME}';`);
    if (lang) lines.push(`$lang(${JSON.stringify(lang)});`);
    if (dates) lines.push(`const date = $dates(${JSON.stringify(lang)}, ${dates});`);
  }
}

/**
 * The early module's exports a page's early functions call by name, whatever writes their values: a link's URL template
 * (`$href`, `$hq`, `$hv`), whether a token is stored (`$so`), a computed key's guard (`$k`). A file that holds such
 * functions and does not import them has each call throw, which leaves its binding to the page module without a word
 */
const calledByName = (fns: readonly string[]): string[] => ['$k', '$so', '$href', '$hq', '$hv'].filter((n) => { const re = new RegExp(`${NAME_START}\\${n}\\(`); return fns.some((x) => re.test(x)); });

/**
 * The page's request module (early.ts `ask`): its early requests and its guard, over a table of the functions they call
 * alone. Builds only, and only where those read nothing but the URL, the clock and constants (no state, no helper, no
 * locale), in an app without an early module (which may set the environment first); null otherwise, and the requests
 * leave from the page's head script as before.
 */
function askLines(early: EarlyParts | null, options: Pick<CompileOptions, 'helpers' | 'early' | 'observe'>): { uses: string[]; code: string } | null {
  if (!early?.ir.res?.length || !options.observe || options.early?.module) return null;
  const { ir } = early, used = new Set<string>(), uses = new Set(['ask']), str = JSON.stringify;
  // each function's expression, in place of its call: the script's one scope is `$`
  const at = (i: number) => { const x = early.fns[i]!; used.add(x); return x.startsWith('($) => (') ? x.slice('($) => '.length) : `(${x})($)`; };
  const tokens = new Map<string, string>(), sets = new Map<number, { h: string; t: string | null; c: RequestCredentials | undefined }>(), head: string[] = [];
  const tokenOf = (t: { s: 'l' | 's'; k: string }) => {
    const k = str([t.s, t.k]);
    if (!tokens.has(k)) { uses.add('$tk'); tokens.set(k, `t${tokens.size}`); head.push(`const ${tokens.get(k)} = $tk(${str(t.s)}, ${str(t.k)});`); }
    return tokens.get(k)!;
  };
  // an API's settings as its requests' headers: its own, `Accept` where it sets none, its token (its own header of that
  // name wins), as the request layer sends them
  const settings = (a: number | undefined) => {
    const i = a ?? -1;
    if (!sets.has(i)) {
      const x = a === undefined ? {} : ir.as![a]!, own = Object.entries(x.h ?? {}), has = (n: string) => own.some(([k]) => k.toLowerCase() === n.toLowerCase());
      const t = x.t ? tokenOf(x.t) : null;
      head.push(`const h${sets.size} = { ${[...(has('accept') ? [] : [['Accept', 'application/json'] as const]), ...own].map(([k, v]) => `${str(k)}: ${str(v)}`).join(', ')} };`);
      if (t && !has(x.t!.h)) head.push(`if (${t} != null) h${sets.size}[${str(x.t!.h)}] = ${str(x.t!.p)} + ${t};`);
      sets.set(i, { h: `h${sets.size}`, t, c: x.c });
    }
    return sets.get(i)!;
  };
  const si = ir.si, guard = si ? `if (${tokenOf(si.t)} == null${si.f != null ? ` && ${at(si.f)}` : ''}) return true;` : '';
  const lines = ir.res!.map((r) => {
    const vals: string[] = [], x = settings(r.a);
    for (const p of r.src) if (typeof p === 'number') vals[p] = at(p);
    let u = requestUrl(r.src, vals, r.q, r.sp ? { ...r.sp, code: at(r.sp.f) } : undefined, uses);
    if (r.when != null) u = `${at(r.when)} && ${u}`;
    const args = [`() => ${u}`, x.h, r.n != null ? str(r.n) : '0', r.lo ? '1' : '0', x.c ? str(x.c) : ''];
    while (args.at(-1) === '' || args.at(-1) === '0') args.pop();
    return `${r.r && x.t ? `if (${x.t} != null) ` : ''}q(${args.map((y) => y || '0').join(', ')});`;
  });
  const code = [...used].join('\n'), given = [...options.helpers.names, ...EARLY_FORMATTERS, ...memberNames(options.helpers.namespaces)];
  // (what its scope has: `$url` and `$now`; a function that calls another of the table is an early binding's)
  if (/\$\.\$(?!url\b|now\b)/.test(code) || new RegExp(String.raw`${NAME_START}(?:f\[|\$c[wq]\()`).test(code) || given.some(namesIn(code, given))) return null;
  for (const n of [...calledByName([...used]), ...(ir.urlArrays ? ['lists'] : [])]) uses.add(n);
  const args = ['', ir.path ? str(ir.path) : 'undefined', ir.urlArrays ? `lists, ${str(ir.urlArrays)}` : ''].filter((x, i) => !i || x);
  if (args.at(-1) === 'undefined') args.pop();
  return { uses: [...uses].sort(), code: `ask((q, $) => {
  ${[...head, guard, ...lines].filter(Boolean).join('\n  ')}
}${args.join(', ')});
` };
}

/** the early parts of a page whose requests leave from a script of their own (`askLines`): no requests, and `0` for a function only those call */
function withoutRequests(early: EarlyParts): EarlyParts {
  const { res: _r, as: _a, ...ir } = early.ir, r = earlyRender(ir, early.fns), live = new Set<number>();
  const mark = (code: string) => { for (const m of code.matchAll(/\bf\[(\d+)\]/g)) if (!live.has(+m[1]!)) { live.add(+m[1]!); mark(early.fns[+m[1]!]!); } };
  mark(r.scopes + r.render + (ir.si?.f != null ? `f[${ir.si.f}]` : ''));
  return { ...early, ir, fns: early.fns.map((x, i) => (live.has(i) ? x : '0')) };
}

/**
 * The page's draw module (docs/first-paint.md#the-draw): an `async` script, whose renderer the
 * early runtime runs (`dw`, early.ts) once the parse has ended and an early request's response is there. Null without one.
 */
function drawLines(early: EarlyParts | null, options: Pick<CompileOptions, 'helpers' | 'locale' | 'contentNs'>, pageFns: readonly string[] = [], pkgs: DrawPackage[] = [], ask: ReturnType<typeof askLines> = null): MappedLines | null {
  const x = early?.draw;
  if (!x) return null;
  // a draw alone (`ask`: its page has no head script): the requests, and the scope the head script would hand it
  const base = ask && earlyPage({ ...early, ir: { roots: [], templates: [], ...(early.ir.path ? { path: early.ir.path } : {}), ...(early.ir.urlArrays ? { urlArrays: early.ir.urlArrays } : {}) }, fns: x.fns });
  const d = earlyRender(x.ir as EarlyIR, x.fns);
  const lines = new MappedLines();
  // (`later`, `miss`: for a draw with `pkgs`, which are known below; the bundler drops them from the others)
  lines.push(`import { ${[...new Set(['dw', 'later', 'miss', ...d.uses, ...calledByName(x.fns), ...(x.ir.cp ? ['cz'] : []), ...(ask ? ['solo', ...ask.uses, ...base!.uses] : [])])].sort().join(', ')} } from '${RUNTIME}/early';`);
  importLines(lines, x, options, options.locale?.name ?? early.lang, [...early.fns, ...x.fns, ...pageFns], pkgs);
  lines.push('');
  // helpers the server runs, called by the draw: their results in the page (early.ts `cz`)
  if (x.ir.cp) lines.push(`const [$cw, $cq] = cz(${JSON.stringify(x.ir.cp)});`);
  // a package's helpers: the draw renders what calls none of them at once (`miss`, early.ts), and the rest when they are
  // there. One the page names without calling it (a function as a prop) has no stand-in: the draw then starts with them
  // (without them the page module renders the page)
  const twice = pkgs.length > 0 && pkgs.every((p) => x.fns.every((fn) => !new RegExp(String.raw`${NAME_START}${p.local.replace(/\$/g, '\\$&')}(?![\w$(])`).test(fn)));
  const load = `Promise.all([${pkgs.map((_, i) => `__SN_PKG_${i}__`).join(', ')}]).then((p) => { [${pkgs.map((p) => p.local).join(', ')}] = p;`;
  if (pkgs.length) lines.push(`let ${pkgs.map((p) => `${p.local}${twice ? ' = miss' : ''}`).join(', ')};`);
  if (pkgs.length && !twice) lines.push(`later(() => ${load} start(); }, () => {}));`);
  if (ask) lines.push(`solo(() => { const f = []; return ${base!.code}; }, () => { ${ask.code.trim()} });`);
  lines.push(`${pkgs.length && !twice ? 'const start = () => ' : ''}dw(() => {`, '  const f = [');
  x.fns.forEach((fn) => lines.fn('    ', fn, ',', undefined));
  lines.push('  ];', `  return { ir: ${JSON.stringify({ dr: x.ir.dr })}, scopes: ${d.scopes}, render: ${d.render} };`, twice ? `}, () => ${load} }));` : '});');
  return lines;
}

function earlyLines(early: EarlyParts | null, options: Pick<CompileOptions, 'helpers' | 'early' | 'observe' | 'locale' | 'contentNs'>, pageFns: readonly string[] = [], rm?: IR['rm']): MappedLines | null {
  const observe = !!options.observe;
  const app = options.early?.module ?? null;
  if (!early && !app) return null;
  const lines = new MappedLines();
  if (app) lines.push(`import ${JSON.stringify(app)};`);
  const req = !!early?.ir.res?.length;
  const page = early ? earlyPage(early) : null;
  // a page with nothing to wait for (no requests): `run`, one step
  const simple = !!early && !observe && !req;
  // the computed keys' guard, where an early function has one (`a[$k(b)]`)
  const keys = !!early && early.fns.some((x) => new RegExp(String.raw`${NAME_START}\$k\(`).test(x));
  lines.push(`import { ${[observe ? 'observe' : simple ? 'run' : 'start', ...(keys ? ['$k'] : []), ...(early ? page!.uses : []), ...(req ? ['requests', ...(app ? ['configured'] : [])] : []), ...(rm ? ['remember'] : [])].join(', ')} } from '${RUNTIME}/early';`);
  if (early) importLines(lines, early, options, options.locale?.name ?? early.lang, [...early.fns, ...(early.draw?.fns ?? []), ...pageFns]);
  lines.push('');
  // helpers the server runs, called early: their results in the page (early.ts `cz`)
  if (early?.ir.cp) lines.push(`const [$cw, $cq] = cz(${JSON.stringify(early.ir.cp)});`);
  if (early) {
    lines.push('const page = () => {', '  const f = [');
    early.fns.forEach((f, i) => lines.fn('    ', f, ',', early.sources?.fns[i]));
    lines.push('  ];', `  return ${page!.code};`, '};');
  }
  if (rm) lines.push(rememberCall(rm));
  const args = `${early ? 'page' : 'null'}${req ? `, requests(${app ? 'configured' : ''})` : ''}`;
  // observe (builds): a classic head script, which starts the requests at once and renders as the parser goes
  lines.push(observe ? `observe(${args});` : simple ? 'run(page);' : `start(${args});`);
  return lines;
}

export function pageModule(parts: CompiledParts, options: Pick<CompileOptions, 'helpers' | 'dev' | 'config' | 'actions' | 'prefetch' | 'origins' | 'locale' | 'apis' | 'swap' | 'swapList'> & Partial<Pick<CompileOptions, 'root'>>): string {
  return pageLines(parts, options).text();
}

function pageLines(parts: CompiledParts, options: Pick<CompileOptions, 'helpers' | 'dev' | 'config' | 'actions' | 'prefetch' | 'origins' | 'locale' | 'apis' | 'swap' | 'swapList'> & Partial<Pick<CompileOptions, 'root'>>): MappedLines {
  const lines = new MappedLines();
  // the page module is `async`: it waits for the parse, and for the early file if the page has one
  // a page in one language: the locale the formatters use, the app's and the page's (an app without languages: the
  // page's literal `<html lang>`; an app's `configure({ locale })` wins over it)
  const lang = options.locale?.name ?? parts.lang;
  // its date styles are read off the build's tables, as in the early file (date-tables.ts): the page shows one date
  // in one way before and after it mounts, and builds no `Intl` formatter for it
  const dates = lang && parts.helpers.builtin.includes('date') ? dateTablesCode(lang, [...parts.fns, ...(parts.early?.fns ?? [])]) : null;
  const core = ['mount', '$k', parts.early && !parts.early.alone ? 'rendered' : 'parsed', ...parts.helpers.builtin.filter((h) => !dates || h !== 'date'), ...(lang ? ['$lang'] : []), ...(dates ? ['$dates'] : [])];
  lines.push(`import { ${core.join(', ')} } from '${RUNTIME}';`);
  if (lang) lines.push(`$lang(${JSON.stringify(lang)});`);
  if (dates) lines.push(`const date = $dates(${JSON.stringify(lang)}, ${dates});`);
  // prefixed (a helper may be named as a feature: `keys`, `form`, …), and an identifier (`query-links` is `sn$query_links`)
  const local = (f: string) => `sn$${f.replace(/-/g, '_')}`;
  for (const f of parts.features) lines.push(`import ${local(f)} from '${RUNTIME}/${f}';`);
  // helpers the server runs: their results looked for in the page, beside the lets that wait (computed.ts; a module of
  // its own, so that the pages without such a call, whose lets wait too, load none of it)
  if (parts.ir.cp) lines.push(`import sn$computed from '${RUNTIME}/computed';`);
  // next-page data: the app's pages, described in one module every page shares
  // swaps: the stub with the build's list, on every page that swaps (not one that opts out)
  const swaps = !!options.swap && !parts.swapOff;
  const features = [...parts.features.map(local), ...(parts.ir.cp ? ['sn$computed'] : []), ...(options.prefetch ? ['$prefetch'] : []), ...(swaps && options.swapList ? ['$swap'] : [])];
  if (options.prefetch) lines.push(`import $prefetch from ${JSON.stringify(options.prefetch)};`);
  if (swaps && options.swapList) lines.push(`import $swap from ${JSON.stringify(options.swapList)};`);
  // each helper from the module that declares it, as the early file imports them: past the helpers module and
  // barrels, so a module that reaches a lazy package loads only when a let needs it (docs/lazy.md)
  for (const [ns, members] of Object.entries(parts.namespaces)) if (isContentModule(options.helpers.namespaces[ns]!.module)) lines.push(contentLines(ns, members, options));
  lines.push(...helperImports(parts.helpers.user, parts.namespaces, options.helpers));
  // helper modules that reach lazy packages: each loads whole, with its packages, when a let first needs it
  if (parts.lazyHelpers.length) {
    const specs = [...new Set(parts.lazyHelpers.flatMap((x) => x.lazy))].sort();
    const loader = (s: string) => `$lp$${specs.indexOf(s)}`;
    const file = (m: string) => `${(options.root ?? '').replace(/\/$/, '')}${m}`;
    lines.push(`import { later as $laterH } from '${RUNTIME}/lazy';`);
    for (const s of specs) lines.push(`import { load as ${loader(s)} } from ${JSON.stringify(`${LAZY_PREFIX}${s}.js`)};`);
    for (const x of parts.lazyHelpers) lines.push(`const ${x.local} = $laterH(() => import(${JSON.stringify(x.module)}), [${x.lazy.map(loader).join(', ')}], ${options.dev || !x.module.startsWith('/') ? 'null' : JSON.stringify(`__SN_CHUNK__${file(x.module)}__`)}, import.meta.url);`);
  }
  // actions (`data-sn-call`): imported as `$a$name` / `$a$ns$member`, only those the page calls
  const acts = options.actions;
  if (acts?.module) {
    const direct = parts.calls.filter((c) => !c.includes('.'));
    if (direct.length) lines.push(`import { ${direct.map((c) => `${c} as $a$${c}`).join(', ')} } from ${JSON.stringify(acts.module)};`);
    const byNs = new Map<string, string[]>();
    for (const c of parts.calls.filter((x) => x.includes('.'))) {
      const [ns, member] = c.split('.') as [string, string];
      byNs.set(ns, [...(byNs.get(ns) ?? []), member]);
    }
    for (const [ns, members] of byNs) {
      lines.push(`import { ${members.map((x) => `${x} as $a$${ns}$${x}`).join(', ')} } from ${JSON.stringify(acts.namespaces[ns]!.module)};`);
    }
  }
  // lazy packages the markup loads when an element is rendered (`data-sn-import`): their loaders
  for (const x of parts.lazy) lines.push(`import { load as ${x.local} } from ${JSON.stringify(`${LAZY_PREFIX}${x.spec}.js`)};`);
  if (options.config) lines.push(`import ${JSON.stringify(options.config)};`);
  // the build's origins join the runtime's allowlist, after the app's config module (imports run first): listed once
  if (options.origins?.length) lines.push(`import { $origins } from '${RUNTIME}';`, `$origins(${JSON.stringify(options.origins)});`);
  // `sinter({ apis })`: the runtime sends each API's credentials and headers, and `apiOf(url)` names a request's API
  if (options.apis?.list.length) {
    const table = options.apis.list.map((a) => runtimeApi(a.token?.signIn && options.locale ? { ...a, token: { ...a.token, signIn: localSignIn(a.token.signIn, options.locale) } } : a));
    lines.push(`import { $apis } from '${RUNTIME}';`, `$apis(${JSON.stringify(table)});`);
    // an API with a token: the request layer sends it (src/token.ts); other apps carry none of it
    // (a `signIn` of loginRedirect's options: its target function; a path needs none of it)
    if (table.some((a) => a.t)) lines.push(...(table.some((a) => typeof a.t?.i == 'object')
      ? [`import { $tokens, signInTarget } from '${RUNTIME}/token';`, '$tokens(signInTarget);'] : [`import { $tokens } from '${RUNTIME}/token';`, '$tokens();']));
  }
  // images from the API: the resizing service's URLs (docs/images.md, step 2)
  if (parts.remote) lines.push(`import { remote } from '${RUNTIME}/remote';`);
  lines.push('');
  if (parts.remote) lines.push(`const $ri = remote(${JSON.stringify(parts.remote)});`);
  // (a dev build: with the paths' names, for the dev module's write check)
  lines.push(`const ir = ${JSON.stringify(compactIR(parts.ir, { names: !!options.dev }))};`);
  lines.push('const fns = [');
  parts.fns.forEach((f, i) => lines.fn('  ', f, ',', parts.sources?.fns[i]));
  lines.push('];');
  lines.push('');
  // a page in one language records it: a language chooser at an unprefixed URL, or a server, sends the visitor back to it
  const cookie = options.locale && options.locale.prefix !== false ? `document.cookie = ${JSON.stringify(`locale=${encodeURIComponent(options.locale.name)}; Path=/; Max-Age=31536000; SameSite=Lax`)};` : null;
  // the URL with its remembered parameters: a head script gave it them already, if the page has one that reads it
  const again = parts.ir.rm ? rememberCall(parts.ir.rm) : null;
  if (again) lines.push(`import { remember } from '${RUNTIME}/remember';`);
  const opts = `{ ir, fns, features: [${features.join(', ')}] }`;
  // the early file renders part of this page: mount once it has (they meet through a global)
  const wait = parts.early && !parts.early.alone ? 'await rendered();' : 'await parsed();';
  if (swaps) {
    // swaps on (docs/proposals/swap-navigation.md §6): the mount is registered under the module's URL (an app
    // build keeps no exports of a page's entry), for the swap to call when it swaps this page in (the module
    // imported once, the mount run per visit), with the names the page keeps; the module mounts itself only
    // on a load, not when the swap imports it
    const body = `${cookie ? `${cookie} ` : ''}${again ? `${again} ` : ''}return mount(document, $page);`;
    lines.push(`const $page = ${opts};`, `const $boot = () => { ${body} };`);
    lines.push(`(globalThis[Symbol.for('sinter.pages')] ??= {})[import.meta.url] = { boot: $boot, kept: ${JSON.stringify(parts.permanent ?? [])} };`);
    lines.push(`if (!globalThis[Symbol.for('sinter.swapping')]) { ${wait} await $boot(); }`);
    return lines;
  }
  if (cookie) lines.push(cookie);
  lines.push(wait);
  if (again) lines.push(again);
  lines.push(`mount(document, ${opts});`);
  return lines;
}

/**
 * The imports of the helpers and namespace members compiled code calls (`h`, `ns$m`), each from the module that
 * declares it, as the early file imports them: past the helpers module and barrels, so a module that reaches a
 * lazy package is not loaded with the page (docs/lazy.md). The built-in messages are imported apart.
 */
export function helperImports(user: Iterable<string>, namespaces: Record<string, Iterable<string>>, helpers: HelperManifest): string[] {
  const byModule = new Map<string, string[]>();
  const add = (mod: string, spec: string) => byModule.set(mod, [...(byModule.get(mod) ?? []), spec]);
  if (helpers.module) for (const h of user) {
    const o = helpers.from?.[h];
    add(o?.module ?? helpers.module, o && o.name !== h ? `${o.name} as ${h}` : h);
  }
  for (const [ns, members] of Object.entries(namespaces)) {
    const info = helpers.namespaces[ns]!;
    if (isContentModule(info.module)) continue;
    for (const m of members) { const o = info.from?.[m]; add(o?.module ?? info.module, `${o?.name ?? m} as ${ns}$${m}`); }
  }
  return [...byModule].map(([mod, specs]) => `import { ${specs.join(', ')} } from ${JSON.stringify(mod)};`);
}


/**
 * A content namespace's entries the page calls (docs/proposals/messages.md §1), compiled in: each `ns$id` a function of
 * its entry in the page's language, through the namespace's formatter module (`format(entry, args, locale)`), or for
 * the built-in `{param}` form a function of its text, as the messages are.
 */

function contentLines(ns: string, members: string[], options: Pick<CompileOptions, 'contentNs' | 'locale'>): string {
  const spec = options.contentNs?.[ns];
  if (!spec || !members.length) return '';
  if (spec.format === null) return `const ${members.map((m) => `${nsLocal(ns, m)} = ${fillFn(typeof spec.entries[m] === 'string' ? spec.entries[m] as string : m)}`).join(', ')};`;
  const f = `$fmt$${ns}`, l = JSON.stringify(options.locale?.name ?? null);
  // what the formatter compiles in place (`inline`), else a call of it with the entry
  const code = members.map((m) => [m, spec.inlineFn?.(spec.entries[m]) ?? null] as const);
  const call = (m: string) => `(p) => ${f}(${JSON.stringify(spec.entries[m] ?? null).replace(/</g, '\\u003c')}, p, ${l})`;
  return `${code.some(([, c]) => c === null) ? `import { format as ${f} } from ${JSON.stringify(spec.format)};\n` : ''}const ${code.map(([m, c]) => `${nsLocal(ns, m)} = ${c ?? call(m)}`).join(', ')};`;
}

/** a `{param}` text as a function of its parameters (a parameter missing at run time stays as written, as `t()` does) */
function fillFn(s: string): string {
  const parts = s.split(/\{(\w+)\}/);
  if (parts.length === 1) return `() => ${JSON.stringify(s)}`;
  return `(p = {}) => ${parts.map((x, i) => (i % 2 ? `(${JSON.stringify(x)} in p ? p[${JSON.stringify(x)}] : ${JSON.stringify(`{${x}}`)})` : JSON.stringify(x))).join(' + ')}`;
}
