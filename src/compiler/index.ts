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
 * (`SN_CANON` and `SN_LINK_AUDIT` apply in `compileParts`, which next builds and `render()` call too.)
 */
export function compile(html: string, options: CompileOptions): CompileResult {
  const parts = compileParts(html, options);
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

