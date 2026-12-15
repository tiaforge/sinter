// `upsert`, `merge` and `remove` in handler code (main's store functions, src/runtime/store.ts): a resource's items
// changed by the page, copy-on-write (a new list; a kept row is the same object only where its item did not change),
// marking `$r.<name>`. The generator passes them to handlers.ts (`handlers(pg, H, { upsert, merge, remove })`) on a
// page whose handlers (or optimistic changes) call them. Nested items (`upsert(c.replies, x)`) are phase 2's.
//
// Every write is an `Op` (task 1.11): the item of a key becomes what a function makes of it (`null`: gone), and `put`
// applies it. res-optimistic.ts hooks in through `O.w` (it records the ops of an optimistic change as a layer, and
// keeps a resource's base under its layers); res-write.ts (write-through) and api-writes.ts
// (`resource(name).merge(…)`) write through `put` too, so their writes land under the layers as main's do.
//
// What is written is cleaned as main's `clean` cleans it: an own key `__proto__`, `constructor` or `prototype`
// (src/shared/keys.ts `BAD_KEY`) is left out, so a server's or a user's object never puts one in the store.
import type { Page } from './core.js';
import { BAD_KEY } from '../../shared/keys.js';
import { sort, type Res } from './res.js';

type Pg = Page & { rs?: Record<string, Res> };

/**
 * A write: in resource `r`, the item of key `k` (null: a single resource's value) becomes `f(item)` (null or undefined:
 * removed; `total` one less). `a`: an item with no key in the list is added at the end (`upsert`).
 */
export type Op = [r: Res, k: string | null, f: (y?: any) => any, a?: 1];

/** res-optimistic.ts's hook: every `put` goes through it once an optimistic change ran on the page. */
export const O: { w?: (op: Op) => void } = {};

/** `x`'s own keys but the forbidden ones, in a plain object (non-objects as they are). */
export const clean = (x: any): any => {
  if (!x || typeof x != 'object' || Array.isArray(x)) return x;
  const o: any = {};
  for (const k of Object.keys(x)) if (!BAD_KEY.test(k)) o[k] = x[k];
  return o;
};

/** The resource `n` of page `pg`, or a clear error. */
const res = (pg: Pg, n: string): Res => {
  const r = pg.rs?.[n];
  if (!r) throw Error(`sinter: no resource ${n}`);
  return r;
};

/** `x`'s key in resource `r` (its key fields' values; `x` itself when a string), or null when one is missing. */
export const keyOf = (r: Res, x: any): string | null =>
  typeof x == 'string' ? x : x != null && r.o.k!.every((f) => x[f] !== void 0) ? r.o.k!.map((f) => x[f]).join('\x1f') : null;

/** The item of `x`'s key in list `d` of resource `r` (its index, -1 for none). */
export const find = (r: Res, d: any, x: any): number => {
  const k = keyOf(r, x);
  return k == null || !Array.isArray(d) ? -1 : d.findIndex((y) => keyOf(r, y) == k);
};

/** Data `d` and total `t` of resource `op[0]` after `op`. */
export function run(d: any, t: any, [r, k, f, a]: Op): [any, any] {
  let v;
  if (!r.o.k) {
    if (d == null && !a) return [d, t];
    v = f(d);
    return [v ?? (r.o.ls ? [] : null), v || t == null ? t : Math.max(0, t - 1)];
  }
  const l: any[] = d ?? [], i = k == null ? -1 : l.findIndex((y) => keyOf(r, y) == k);
  // (`order`: a written item takes its place; the others keep theirs, as main's patch of its sorted view)
  if (i < 0) return a ? [sort(r.o, [...l, f()]), t] : [d, t];
  v = f(l[i]);
  return [v ? sort(r.o, l.map((y, j) => (j == i ? v : y))) : l.filter((_, j) => j != i), v || t == null ? t : Math.max(0, t - 1)];
}

/** Applies a write (through res-optimistic.ts once it hooked in). */
export const put = (op: Op): void => {
  if (O.w) return O.w(op);
  const r = op[0];
  r.set(...run(r.data, r.meta.total, op));
};

/** `upsert`: `x` replaces the item with its key, or is added at the end; a single resource is replaced by it. */
export const upsert = (r: Res, x: any): void => put([r, r.o.k ? keyOf(r, x) : null, () => clean(x), 1]);
/** `merge`: `fields` go into the item of `x`'s key (a single resource: its value). */
export const merge = (r: Res, x: any, fields: any): void => put([r, r.o.k ? keyOf(r, x) : null, (y) => ({ ...y, ...clean(fields) })]);
/** `remove`: the item of `x`'s key goes (a single resource: its empty value). */
export const remove = (r: Res, x: any): void => put([r, r.o.k ? keyOf(r, x) : null, () => null]);

/** The page's store functions for handler code, bound to page `pg` (handlers.ts adds them to `$f`). */
export const items = (pg: Pg) => ({
  /** `upsert(name, item)`: the item replaces the one with its key, or is added at the end; a single resource is replaced */
  upsert(n: string | string[], item: any) {
    if (typeof n != 'string') throw Error('sinter: upsert() of a nested list is not in the next back end yet');
    upsert(res(pg, n), item);
  },
  /** `merge(item, fields)`: the fields go into the item, in the first of the resources `names` that holds it */
  merge(names: string[], item: any, fields: any) { change(pg, names, item, (r) => merge(r, item, fields)); },
  /** `remove(item)`: the item goes, from the first of the resources `names` that holds it (its `total` one less) */
  remove(names: string[], item: any) { change(pg, names, item, (r) => remove(r, item)); },
});

/** Runs `w` on the first of resources `names` that holds `item` (by key; a single resource: when it has a value). */
function change(pg: Pg, names: string[], item: any, w: (r: Res) => void): void {
  for (const n of names) {
    const r = res(pg, n);
    // one item (or a list without a key, as one value)
    if (!r.o.k) return void (r.data != null && w(r));
    if (find(r, r.data, item) >= 0) return w(r);
  }
}
