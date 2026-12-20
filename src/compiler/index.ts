import { canonical } from './canon.js';
import { proc, nodeFs } from './proc.js';
import { auditText, sameText } from './audit.js';
import { compileParts, pageHead } from './passes.js';
import { type CompileOptions, type CompileResult, type CompiledParts, type FnSource, type FnSources, type HelperManifest, type HelperOrigin, type PrefetchParts, type EmbedSlot, type EmbedCond, type RuntimeReason, type ComputeCall } from './types.js';
import { type SourceMap } from './sourcemap.js';

export type { SourceMap };
export type { CompileOptions, CompileResult, CompiledParts, FnSource, FnSources, HelperManifest, HelperOrigin, PrefetchParts, EmbedSlot, EmbedCond, RuntimeReason, ComputeCall };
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
/** the built-in messages: a helper namespace with this module is sinter's `m` */
export const MESSAGES = `${PACKAGE}/messages`;
/**
 * The module a content namespace (`namespace()` in the content module, docs/proposals/messages.md §1) is registered
 * under in the helpers manifest: no module of its own, its members are its entries, which the page compiles in
 */
export const CONTENT_NS = 'sinter:content/';
/** whether a helpers manifest namespace's module is a content namespace's (the built-in messages included) */
export const isContentModule = (module: string) => module.startsWith(CONTENT_NS);


/**
 * Compiles annotated HTML: the rewritten page, its diagnostics and what a build reads of it (its paths, its requests,
 * its placeholders, …). Pure and deterministic. The page's code is the next back end's to generate (next/gen).
 */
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

function compileOne(html: string, options: CompileOptions): CompileResult {
  const raw = compileParts(html, options);
  // `SN_CANON=1` (redesign-notes/stage5-assembly.md, step 0): the output in its canonical numbering, to count what a
  // step that renumbers would change, and to compare two builds up to numbering (the app audits' `--canon`)
  const parts = proc?.env.SN_CANON === '1' && !options.dev ? { ...canonical(raw), ...(raw.check ? { check: raw.check } : {}) } : raw;
  const out = compileResult(parts, parts.html);
  // (what the page does as it loads, which a description reads: prerendering; a next build's result goes without it)
  if (parts.loadEffect) out.loadEffect = parts.loadEffect;
  // (the content namespaces it was compiled with, where the compile resolved none of its own)
  return !out.contentNs && options.contentNs ? { ...out, contentNs: options.contentNs } : out;
}

/**
 * A compile's result from its parts (`html`: the page as written, which a build may have changed from `parts.html`;
 * `paint`: its reserved-space rules, likewise): what the Vite plugin, `sinter check` and the editor read of a page.
 */
export function compileResult(parts: CompiledParts, html: string, paint = parts.paint): CompileResult {
  return {
    html, runtime: parts.runtime, preload: parts.preload, ...(parts.static ? { static: true as const } : {}),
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
 * The imports of the helpers and namespace members compiled code calls (`h`, `ns$m`), each from the module that
 * declares it: past the helpers module and barrels, so a module that reaches a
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

