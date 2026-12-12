import { canonical } from './canon.js';
import { proc, nodeFs } from './proc.js';
import { auditText, sameText } from './audit.js';
import { compileParts, pageHead } from './passes.js';
import { type CompileOptions, type CompileResult, type CompiledParts, type FnSource, type FnSources, type HelperManifest, type HelperOrigin, type EmbedSlot, type EmbedCond, type RuntimeReason, type ComputeCall } from './types.js';
import { localSignIn } from './url-code.js';
import { compactIR } from '../ir.js';
import { MappedLines, type SourceMap } from './sourcemap.js';
import { dateTablesCode } from './date-tables.js';
import { runtimeApi } from './apis.js';

export type { SourceMap };
export type { CompileOptions, CompileResult, CompiledParts, FnSource, FnSources, HelperManifest, HelperOrigin, EmbedSlot, EmbedCond, RuntimeReason, ComputeCall };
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
    return { ...linked, check: alone.check };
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
    diagnostics: parts.diagnostics, files: parts.files, ...(parts.globs ? { globs: parts.globs } : {}), ...(parts.pages ? { pages: parts.pages } : {}), ...(parts.axes ? { axes: parts.axes } : {}), ...(options.contentNs ? { contentNs: options.contentNs } : {}), styles: parts.styles, embed: parts.embed, ...(parts.compute ? { compute: parts.compute } : {}), path: parts.ir.path ?? [], ...(parts.ir.urlArrays ? { urlArrays: parts.ir.urlArrays } : {}), ...(parts.prefetchOff ? { prefetchOff: true as const } : {}), ...(parts.loadEffect ? { loadEffect: parts.loadEffect } : {}), ...(parts.permanent ? { permanent: parts.permanent, ...(parts.keptSource ? { keptSource: parts.keptSource } : {}), ...(parts.keptBound ? { keptBound: parts.keptBound } : {}) } : {}), ...(parts.swapOff ? { swapOff: true as const } : {}),
    ...(parts.ir.urlReads ? { sameLinks: true as const } : {}),
  };
  if (parts.check) out.check = parts.check;
  const lazy = parts.scripts.filter((x) => x.lazy);
  if (lazy.length) out.lazyScripts = lazy.map((x) => ({ module: x.module, lazy: x.lazy!, ...(x.of ? { of: x.of } : {}) }));
  const map = options.sourcemap ? page.map(parts.sources, css.split('\n').length - 1) : null;
  if (map) out.map = map;
  if (parts.images) out.images = parts.images;
  if (parts.paint !== undefined) out.paint = parts.paint;
  if (parts.unheld) out.unheld = parts.unheld;
  if (parts.waits) out.waits = parts.waits;
  if (parts.remoteWidths) out.remoteWidths = parts.remoteWidths;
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

export function pageModule(parts: CompiledParts, options: Pick<CompileOptions, 'helpers' | 'dev' | 'config' | 'actions' | 'origins' | 'locale' | 'apis' | 'swap' | 'swapList'> & Partial<Pick<CompileOptions, 'root'>>): string {
  return pageLines(parts, options).text();
}

function pageLines(parts: CompiledParts, options: Pick<CompileOptions, 'helpers' | 'dev' | 'config' | 'actions' | 'origins' | 'locale' | 'apis' | 'swap' | 'swapList'> & Partial<Pick<CompileOptions, 'root'>>): MappedLines {
  const lines = new MappedLines();
  // the page module is `async`: it waits for the parse
  // a page in one language: the locale the formatters use, the app's and the page's (an app without languages: the
  // page's literal `<html lang>`; an app's `configure({ locale })` wins over it)
  const lang = options.locale?.name ?? parts.lang;
  // its date styles are read off the build's tables (date-tables.ts): the page builds no `Intl` formatter for them
  const dates = lang && parts.helpers.builtin.includes('date') ? dateTablesCode(lang, parts.fns) : null;
  const core = ['mount', '$k', 'parsed', ...parts.helpers.builtin.filter((h) => !dates || h !== 'date'), ...(lang ? ['$lang'] : []), ...(dates ? ['$dates'] : [])];
  lines.push(`import { ${core.join(', ')} } from '${RUNTIME}';`);
  if (lang) lines.push(`$lang(${JSON.stringify(lang)});`);
  if (dates) lines.push(`const date = $dates(${JSON.stringify(lang)}, ${dates});`);
  // prefixed (a helper may be named as a feature: `keys`, `form`, …), and an identifier (`query-links` is `sn$query_links`)
  const local = (f: string) => `sn$${f.replace(/-/g, '_')}`;
  for (const f of parts.features) lines.push(`import ${local(f)} from '${RUNTIME}/${f}';`);
  // helpers the server runs: their results looked for in the page, beside the lets that wait (computed.ts; a module of
  // its own, so that the pages without such a call, whose lets wait too, load none of it)
  if (parts.ir.cp) lines.push(`import sn$computed from '${RUNTIME}/computed';`);
  // swaps: the stub with the build's list, on every page that swaps (not one that opts out)
  const swaps = !!options.swap && !parts.swapOff;
  const features = [...parts.features.map(local), ...(parts.ir.cp ? ['sn$computed'] : []), ...(swaps && options.swapList ? ['$swap'] : [])];
  if (swaps && options.swapList) lines.push(`import $swap from ${JSON.stringify(options.swapList)};`);
  // each helper from the module that declares it: past the helpers module and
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
  const opts = `{ ir, fns, features: [${features.join(', ')}] }`;
  const wait = 'await parsed();';
  if (swaps) {
    // swaps on (docs/proposals/swap-navigation.md §6): the mount is registered under the module's URL (an app
    // build keeps no exports of a page's entry), for the swap to call when it swaps this page in (the module
    // imported once, the mount run per visit), with the names the page keeps; the module mounts itself only
    // on a load, not when the swap imports it
    const body = `${cookie ? `${cookie} ` : ''}return mount(document, $page);`;
    lines.push(`const $page = ${opts};`, `const $boot = () => { ${body} };`);
    lines.push(`(globalThis[Symbol.for('sinter.pages')] ??= {})[import.meta.url] = { boot: $boot, kept: ${JSON.stringify(parts.permanent ?? [])} };`);
    lines.push(`if (!globalThis[Symbol.for('sinter.swapping')]) { ${wait} await $boot(); }`);
    return lines;
  }
  if (cookie) lines.push(cookie);
  lines.push(wait);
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
