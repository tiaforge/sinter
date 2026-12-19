// A component whose props are the same values again keeps its subtree (main's props comparison and its walk with
// forces 3 and 2: `sameProps`, `inside` and `walk` in src/runtime/app.ts). Each evaluation of a choice
// (`<sn-component use>`) or of a component's definition (a component used inside itself: one row, its item the props)
// makes a new props object; without this, a recursive component renders its whole subtree again whenever any prop's
// dependency changes. Core.ts's hooks (`Ctx.sp`, `Ctx.ag`), which if.ts, list.ts and dom.ts call; set by `props()`,
// the rest module's (before it ran, everything renders again, as without it).
//
// - A component is kept as it is when its new props are the same values and no mark of the flush round reached it from
//   inside a value it reads (a write below the dependency: `D`, the generator's list of those writes): what the props
//   hold may have changed in place.
// - `again()` (a row's item changed, a choice's new props) runs the effects of an owner and its nested owners, but not
//   a component's (its anchor's or list's effect, which runs before it, compares its props), unless deep: a component
//   that renders again because of a change inside its props renders everything below it, components included.
// - An owner runs once per outermost `again()`: a row a list's effect ran again is not run again after it.
import { C, under, type Owner } from './core.js';

/** Two objects with the same keys, each the same value (`Object.is`, or `same`). */
const entries = (a: any, b: any, same: (x: any, y: any, k: string) => boolean = Object.is): boolean => {
  let n = 0;
  for (const k in a) { if (!same(a[k], b[k], k)) return false; n++; }
  for (const _ in b) n--;
  return n == 0;
};

/**
 * Two props objects with the same keys, each the same value. The compiler's own entries (`$f`, the tree slots' fills a
 * component passes down; `$a`, its tag's attributes) are objects it builds at each evaluation: the same when their
 * entries are.
 */
const same = (a: any, b: any): boolean => !!a && !!b && typeof a == 'object' && typeof b == 'object'
  && entries(a, b, (x, y, k) => Object.is(x, y) || (k[0] == '$' && x && y && typeof x == 'object' && typeof y == 'object' && entries(x, y)));

/**
 * The walk's state: `n` the depth of `again()` calls, `g` the count of outermost ones (an owner's `a`: the one it ran
 * in), `d` a deep run is around.
 */
const W = { n: 0, g: 0, d: 0 };

/**
 * `again()`: an owner that is a component's (`c`, set by the hook) is left to its anchor's or list's effect unless
 * deep; one the hook found deep (`d`) runs deep, everything below it.
 */
function again(o: Owner & { a?: number; d?: boolean }): void {
  const d = W.d;
  if (o.d) W.d = 1, o.d = false;
  W.n++ || W.g++;
  o.a = W.g;
  // (an owner is an array, an effect has `f`, a cleanup neither)
  for (const x of [...o] as any[]) x.map ? x.a == W.g || (x.c && !W.d) || again(x) : x.f && !x.x && under(x.p, x.s, x.o, x.f);
  W.n--;
  W.d = d;
}

/** The hooks, once (global): core.ts `Ctx.sp`, `Ctx.ag`. */
export function props(): void {
  C.ag ??= again;
  C.sp ??= (o: Owner & { c?: 1; d?: boolean }, a, b, D) => {
    o.c = 1;
    const deep = !!W.d || !!C.p.m?.some((m) => m.w < 0 || D.includes(m.w));
    return !(o.d = deep) && same(a, b);
  };
}
