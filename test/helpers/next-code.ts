// The next back end's generated code for a page, for tests that read what a page compiles to (phase 5: main's page
// module, `compile(...).module`, is gone). The page is compiled as a build compiles it (`compileParts` with
// `backend: 'next'`, next/build/plugin.ts `compile`) and generated with the compile options a build hands the
// generator; `gen` adds or overrides generator options (`split`, `draw`, `early`, …).
import { compileParts, type CompileOptions, type CompiledParts } from '../../src/compiler/index.js';
import { canonical } from '../../src/compiler/canon.js';
import { generatePage, type GenOpts, type GeneratedPage } from '../../src/next/gen/index.js';
import { drawSources, pageMap } from '../../src/next/gen/map.js';
import type { SourceMap } from '../../src/compiler/sourcemap.js';
import { compactIR, type IR } from '../../src/ir.js';

export interface NextCode {
  /** what the compiler decided (`compileParts`, `backend: 'next'`) */
  parts: CompiledParts;
  /** the generator's output */
  page: GeneratedPage;
  /** every module the page has, joined: the first-render module, the rest module, the draw module ('' for none) */
  code: string;
}

/** the generator options a build derives from the compile options (plugin.ts `compile`), with `todo: 'skip'` */
export function genOpts(opts: Partial<CompileOptions>): GenOpts {
  return {
    helpers: opts.helpers, todo: 'skip',
    ...(opts.actions ? { actions: opts.actions } : {}), ...(opts.apis !== undefined ? { apis: opts.apis } : {}),
    ...(opts.origins ? { origins: opts.origins } : {}), ...(opts.locale ? { locale: opts.locale } : {}),
    ...(opts.appLocale ? { appLocale: true } : {}), ...(opts.contentNs ? { contentNs: opts.contentNs } : {}),
  };
}

/**
 * `html` compiled for the next back end and generated (one module unless `gen` splits it or draws it). With
 * `SN_CANON=1` (and not `dev`) the parts are put in their canonical numbering first, as `compile()` does under that
 * switch (compiler/index.ts `compileOne`), so tests that compare pages "up to numbering" keep doing so.
 */
export function nextCode(html: string, opts: CompileOptions, gen: GenOpts = {}): NextCode {
  const raw = compileParts(html, { ...opts, backend: 'next' });
  const parts = process.env.SN_CANON === '1' && !opts.dev ? { ...canonical(raw), ...(raw.check ? { check: raw.check } : {}) } : raw;
  return nextOf(parts, opts, gen);
}

/** `parts` (compiled with `backend: 'next'`) generated as `nextCode` generates them */
export function nextOf(parts: CompiledParts, opts: Partial<CompileOptions>, gen: GenOpts = {}): NextCode {
  const page = generatePage(parts, { ...genOpts({ ...opts, ...(parts.contentNs ? { contentNs: parts.contentNs } : {}) }), ...gen });
  return { parts, page, code: [page.code, page.rest, page.draw].filter((x): x is string => !!x).join('\n') };
}

/** the source map of `code` (one of `n`'s modules) back to the page's HTML, as a build with `build.sourcemap` writes it */
export function nextMap(n: NextCode, code = n.page.code ?? ''): SourceMap | null {
  if (!n.parts.sources) return null;
  // (the draw module: with the functions it inlined, as the build maps it, plugin.ts `drawSrc`)
  const s = code === n.page.draw && n.page.drawTexts ? drawSources(n.parts.fns, n.parts.sources, n.page.drawTexts) : { fns: n.parts.fns, sources: n.parts.sources };
  return pageMap(code, s.fns, s.sources);
}

/**
 * `compile()`'s shape for tests ported off main's page module: what the compiler decided (the parts: `html`,
 * `diagnostics`, `ir`, `fns`, …) with next's code for the page as `code` (`NextCode.code`) and the generator's output
 */
export function nextCompile(html: string, opts: CompileOptions, gen: GenOpts = {}): CompiledParts & NextCode {
  const n = nextCode(html, opts, gen);
  return { ...n.parts, ...n };
}

/** the page's IR as main's page module held it (`compactIR`, numbered paths), as JSON: what the compiler decided */
export const irText = (n: { ir: IR }, o: { names?: boolean } = {}): string => JSON.stringify(compactIR(n.ir, o));
