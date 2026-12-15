// `upsert`, `merge` and `remove` in handler code (main's store functions, src/runtime/store.ts): a resource's items
// changed by the page, copy-on-write (a new list; a kept row is the same object only where its item did not change),
// marking `$r.<name>`. The generator passes them to handlers.ts (`handlers(pg, H, { upsert, merge, remove })`) on a
// page whose handlers call them. Optimistic layers and nested items (`upsert(c.replies, x)`) are not here (tasks 1.11,
// phase 2).
//
// What a handler writes is cleaned as main's `clean` cleans it: an own key `__proto__`, `constructor` or `prototype`
// (src/shared/keys.ts `BAD_KEY`) is left out, so a server's or a user's object never puts one in the store.
import type { Page } from './core.js';
import { BAD_KEY } from '../../shared/keys.js';
import type { Res } from './res.js';

type Pg = Page & { rs?: Record<string, Res> };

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

/** `x`'s key in resource `r` (its key fields' values), or null when one is missing. */
const keyOf = (r: Res, x: any): string | null => (x != null && r.o.k!.every((f) => x[f] !== void 0) ? r.o.k!.map((f) => x[f]).join('\x1f') : null);

/** The page's store functions for handler code, bound to page `pg` (handlers.ts adds them to `$f`). */
export const items = (pg: Pg) => ({
  /** `upsert(name, item)`: the item replaces the one with its key, or is added at the end; a single resource is replaced */
  upsert(n: string | string[], item: any) {
    if (typeof n != 'string') throw Error('sinter: upsert() of a nested list is not in the next back end yet');
    const r = res(pg, n), x = clean(item);
    if (!r.o.k) return r.set(x, r.meta.total);
    const k = keyOf(r, x), l: any[] = r.data ?? [], i = k == null ? -1 : l.findIndex((y) => keyOf(r, y) == k);
    r.set(i < 0 ? [...l, x] : l.map((y, j) => (j == i ? x : y)), r.meta.total);
  },
  /** `merge(item, fields)`: the fields go into the item, in the first of the resources `names` that holds it */
  merge(names: string[], item: any, fields: any) { change(pg, names, item, (y) => ({ ...y, ...clean(fields) })); },
  /** `remove(item)`: the item goes, from the first of the resources `names` that holds it (its `total` one less) */
  remove(names: string[], item: any) { change(pg, names, item, () => null); },
});

/** Changes `item` with `f` (null: removes it) in the first of resources `names` that holds it, by key. */
function change(pg: Pg, names: string[], item: any, f: (y: any) => any): void {
  for (const n of names) {
    const r = res(pg, n), t = r.meta.total;
    // one item (or a list without a key, as one value): removed, it is the resource's empty value
    if (!r.o.k) {
      if (r.data == null) return;
      const v = f(r.data);
      return r.set(v ?? (r.o.ls ? [] : null), v || t == null ? t : Math.max(0, t - 1));
    }
    const k = keyOf(r, item), l: any[] = r.data ?? [], i = k == null ? -1 : l.findIndex((y) => keyOf(r, y) == k);
    if (i < 0) continue;
    const v = f(l[i]);
    return r.set(v ? l.map((y, j) => (j == i ? v : y)) : l.filter((_, j) => j != i), v || t == null ? t : Math.max(0, t - 1));
  }
}
