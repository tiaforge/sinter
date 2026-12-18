// A dev build's page (CONTRACT.md "Dev module"; rt/dev.ts): what the generator does for a page compiled with `dev`
// (`CompiledParts.features` has `dev`). Nothing here runs for a production page: its code is the same, to the byte.
//
// Each function a binding, model, handler, action's or resource's `then`, or resource URL runs gets an index of its own
// per place (identical code shares one function in the compiler's table: here each use is told apart), with the same
// code for every analysis of the generator, and is written through rt/dev.ts `x(f, code, kind, tag, place)`, which names
// the place in the markup when it throws (main's warnings 6, 9, 24, 17; the place, `Binding.at`, from the dev IR).
// The compiler's dev calls (`$.$hv(…)`, `$.$hc(…)`, `$.$f.$snw`) read the page scope in main: here they call rt/dev.ts
// (`hv`, `hc`, `S.w`). The analyses read them as the plain calls a production build has (gen/index.ts `DEV_CALL`).
import type { Imports } from './imports.js';
import type { Cx } from './emit-dom.js';

/** How a function is written at one place: the warning's code, the binding's kind (a resource's name), the tag, the place. */
interface Wrap { c: 6 | 9 | 17 | 24; k: string; tag: string; at: string }

export interface DevPage {
  /** the page's IR with a function index per place (a copy) */
  ir: Cx['ir'];
  /** the functions by index, as the analyses read them */
  fns: string[];
  /** function `i` as the page's code writes it, its dev calls imported into `im` */
  text(i: number, im: Imports): string;
}

/**
 * The dev page of `ir`: `fns` are the functions as the analyses read them (the dev calls plain), `orig` as the compiler
 * wrote them.
 */
export function devPage(ir0: Cx['ir'], fns0: string[], orig0: string[]): DevPage {
  const ir = structuredClone(ir0) as Cx['ir'];
  const fns = [...fns0], orig = [...orig0], wraps = new Map<number, Wrap>();
  /** a new index for function `f` at this place */
  const own = (f: number, w: Wrap): number => {
    const i = fns.length;
    fns.push(fns[f]!);
    orig.push(orig[f]!);
    wraps.set(i, w);
    return i;
  };
  for (const nd of [...ir.roots, ...ir.templates.flatMap((t) => t.nodes)]) for (const b of nd.b) {
    const at = (f: number) => b.at?.[f] ?? '';
    if (b.f != null) b.f = own(b.f, b.k == 'on' ? { c: 24, k: '', tag: '', at: at(b.f) } : { c: 6, k: b.k, tag: nd.tag, at: at(b.f) });
    if (b.k == 'model' && b.a != null) b.a = own(b.a, { c: 9, k: '', tag: nd.tag, at: at(b.a) });
  }
  // an action's `then` and `catch` run for its trigger
  for (const a of ir.actions) for (const k of ['then', 'catch'] as const) {
    const f = a[k];
    if (f != null) a[k] = own(f, { c: 24, k: '', tag: '', at: a.at?.[f] ?? '' });
  }
  for (const r of ir.resources) {
    if (r.then != null) r.then = own(r.then, { c: 24, k: '', tag: '', at: r.at?.[r.then] ?? '' });
    if (r.u != null) r.u = own(r.u, { c: 17, k: r.name, tag: '', at: '' });
  }
  return {
    ir, fns,
    text(i, im) {
      const code = orig[i]!
        .replace(/\$\.\$hv\(/g, `${im.rt('dev', 'hv')}(`)
        .replace(/\$\.\$hc\(/g, `${im.rt('dev', 'hc')}(`)
        .replace(/\$\.\$f\.\$snw\b/g, `${im.rt('dev', 'S')}.w`);
      const w = wraps.get(i);
      return w ? `${im.rt('dev', 'x')}(${code}, ${w.c}, ${JSON.stringify(w.k)}, ${JSON.stringify(w.tag)}, ${JSON.stringify(w.at)})` : code;
    },
  };
}
