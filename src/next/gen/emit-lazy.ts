// Component scripts, lazy packages, lets that wait for a lazy helper module, and helpers the server runs, in generated
// code (task 1.18; main's compiler/index.ts writes the same into its page module). What the compiler names in the page's
// functions is bound here:
// - a component script's class (`parts.scripts[].local`): imported from its module; one that loads with lazy packages
//   (`lazy`) is a loader, `later(() => import(module), [package loaders])` (rt/lazy.ts), which components.ts awaits;
// - `data-sn-import`'s loaders (`parts.lazy[].local`): the package's loader module (`/@sinter/lazy/<package>.js`, the
//   build's, one cached `import()` per package shared with the app's modules);
// - lazy helper modules (`parts.lazyHelpers[].local`): `later(() => import(module), [package loaders])`;
// - `IR.lm` (the functions that load them) to `lets(pg, …)`, `IR.cp` to `computed(pg, …)`, in the mount's setup.
// A build turns every `import()` into a chunk of its own, never part of the first-render script (build/plugin.ts).
// `function` format (render()): no `import()`; each loader is imported from a module the test gives, by its specifier.
import type { Cx } from './emit-dom.js';
import type { GenParts } from './index.js';
import { RT, type Format } from './imports.js';

/** where a lazy package's loader module is served (main's lazy-build.ts `LAZY`; the build resolves it) */
export const LAZY_LOADER = '/@sinter/lazy/';
/** `function` format: the name a lazy helper module's loader is imported by, from the module's own specifier */
export const LOAD = 'sn$load';

/**
 * The mount's setup lines for the page's lets that wait (`IR.lm`) and the server's results (`IR.cp`; a dev build's with
 * the helper as markup names it, for dev warning 39); `P()` names the page.
 */
export function lazySetup(cx: Cx, P: () => string): string[] {
  const { im, ir } = cx, out: string[] = [];
  if (ir.lm?.length) out.push(`${im.rt('lazy', 'lets')}(${P()}, [${ir.lm.map((f) => cx.fn(f)).join(', ')}]);`);
  if (ir.cp?.length) out.push(`${im.rt('computed', 'computed')}(${P()}, ${JSON.stringify(ir.cp.map(([id, m, n, h]) => (cx.dev && h ? [id, m, n, h] : [id, m, n])))});`);
  return out;
}

/** The imports and top-level declarations (returned, written after the imports) of what the used identifiers `ids` name. */
export function lazyBindings(cx: Cx, parts: GenParts, ids: Set<string>, format: Format): string[] {
  const { im } = cx, decl: string[] = [];
  const loaders = new Map<string, string>();
  // one loader per lazy package (the loader module's `load`, shared with the app's stubs and `data-sn-import`)
  const loader = (spec: string) => {
    let l = loaders.get(spec);
    if (!l) loaders.set(spec, (l = im.from(LAZY_LOADER + spec + '.js', 'load', parts.lazy?.find((x) => x.spec == spec)?.local ?? cx.name('$lp'))));
    return l;
  };
  const later = () => im.from(RT + 'lazy', 'later');
  for (const x of parts.scripts ?? []) {
    if (!ids.has(x.local)) continue;
    if (!x.lazy || format == 'function') { im.from(x.module, x.export, x.local); continue; }
    decl.push(`const ${x.local} = ${later()}(() => import(${JSON.stringify(x.module)}).then((m) => m[${JSON.stringify(x.export)}]), [${x.lazy.map(loader).join(', ')}]);`);
  }
  for (const x of parts.lazy ?? []) if (ids.has(x.local)) loader(x.spec);
  for (const x of parts.lazyHelpers ?? []) {
    if (!ids.has(x.local)) continue;
    if (format == 'function') { im.from(x.module, LOAD, x.local); continue; }
    decl.push(`const ${x.local} = ${later()}(() => import(${JSON.stringify(x.module)}), [${x.lazy.map(loader).join(', ')}]);`);
  }
  return decl;
}
