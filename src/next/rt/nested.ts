// Nested items (main's src/nested.ts, docs/components.md): `merge(r, …)` and `remove(r)` for an item of a nested list
// (`r in comment.replies`, at any depth in a recursive component), `upsert(c.replies, x)`, and write-through to nested
// items (`ApplyDef.nt`). The compiler names a nested source `<resource>><field>,<field>…` (`comments>replies`): the
// lists the item can be in, under the resource's rows. The item is found there, through those lists at any depth, by
// identity first, then as a row of a resource by key, then by key under the rows; the objects along its path are
// replaced (copy-on-write) and the top row is merged with its new list (items.ts `merge`: through `put`, so optimistic
// layers record it). Imported only by pages that change nested items: the generator spreads `nested(pg)` after
// `items(pg)` in `$f`, and writes `throughNested` for an action whose write-through has nested targets.
import type { ApplyDef } from '../../ir.js';
import type { Page } from './core.js';
import { find, items, keyOf, merge, remove, res } from './items.js';
import { at, type Res } from './res.js';
import { changed, isObj, nest, through, trace } from './res-write.js';

declare const __SN_DEV__: boolean | undefined;
/** the dev module's hooks are in (core.ts `DEV`: false in a build, where the trace is compiled out) */
const DEV = typeof __SN_DEV__ == 'undefined' || __SN_DEV__;

type Obj = Record<string, any>;
type Op = 'merge' | 'remove';

/** The row (or single value) of `r` holding `item` under `fields`, at any depth, and the patch of that row; null when none does. */
function change(r: Res, fields: string[], op: Op, item: unknown, set: Obj | undefined, byId: boolean): [Obj, Obj] | null {
  const k = r.o.k && isObj(item) ? keyOf(r, item) : null;
  const same = (x: unknown) => x === item || (!byId && k != null && isObj(x) && keyOf(r, x) === k);
  const under = (x: Obj): Obj | null => {
    for (const f of fields) {
      const l = x?.[f];
      if (Array.isArray(l)) for (let i = 0; i < l.length; i++) {
        if (same(l[i])) return { [f]: op == 'remove' ? l.filter((_, j) => j != i) : l.with(i, { ...l[i], ...set }) };
        const d = isObj(l[i]) ? under(l[i]) : null;
        if (d) return { [f]: l.with(i, { ...l[i], ...d }) };
      }
    }
    return null;
  };
  for (const top of r.o.k ? r.data ?? [] : [r.data]) {
    const c = isObj(top) ? under(top) : null;
    if (c) return [top, c];
  }
  return null;
}

/** Applies a nested change in `r`; whether the item was found. */
const apply = (r: Res, fields: string[], op: Op, item: unknown, set: Obj | undefined, byId: boolean) => {
  const c = change(r, fields, op, item, set, byId);
  if (c) merge(r, c[0], c[1]);
  return !!c;
};

/** `merge(item, …)` / `remove(item)` from sources `names`: a nested one with the same object, then a row by key, then a nested one by key. */
const by = (pg: Page, op: Op, names: string[], item: any, set?: Obj): void => {
  const deep = (byId: boolean) => names.some((n) => {
    const [rn, f] = n.split('>');
    return f != null && apply(res(pg, rn!), f.split(','), op, item, set, byId);
  });
  const row = () => names.some((n) => {
    if (n.includes('>')) return false;
    const r = res(pg, n);
    if (r.o.k ? find(r, r.data, item) < 0 : r.data == null) return false;
    op == 'merge' ? merge(r, item, set) : remove(r, item);
    return true;
  });
  deep(true) || row() || deep(false);
};

/** The page's store functions with nested items (in `$f` after items.ts's, which they replace). */
export const nested = (pg: Page) => {
  const base = items(pg);
  return {
    /** `upsert(name, item)`, or `upsert(c.replies, x)`: the owner (`c`, from `names`) gets its list `field` with the item in it (its key's place, else last) */
    upsert(n: string | string[], owner: any, field?: string, item?: any) {
      if (typeof n == 'string') return base.upsert(n, owner);
      const r = res(pg, n[0]!.split('>')[0]!), l: any[] = Array.isArray(owner?.[field!]) ? owner[field!] : [],
        i = r.o.k && isObj(item) ? l.findIndex((x) => isObj(x) && keyOf(r, x) === keyOf(r, item)) : -1;
      by(pg, 'merge', n, owner, { [field!]: i < 0 ? [...l, item] : l.with(i, item) });
    },
    merge: (names: string[], item: any, fields: any) => by(pg, 'merge', names, item, fields),
    remove: (names: string[], item: any) => by(pg, 'remove', names, item),
  };
};

/**
 * Write-through with nested targets (`ap.nt`): res-write.ts's `through`, then main's rules for items under rows: 3
 * update (the body merges into the nested item the URL named), 1 confirm (objects of a named schema patch the nested
 * items of that schema), 4 delete (a DELETE of a nested item's URL, its list's URL plus one segment, removes it).
 */
export const throughNested = (ap: ApplyDef, S?: Record<string, string>) => {
  const f = through(ap, S), nt = ap.nt!;
  return (pg: Page, s: any, m: string, url: string, body: unknown, result: unknown): void => {
    f(pg, s, m, url, body, result);
    // (a dev build: its own trace line after the rows', as main's)
    const T = DEV ? trace(pg, m, url) : null;
    const wt = (t: (typeof nt)[number], fields: unknown) => {
      const r = (pg as Page & { rs: Record<string, Res> }).rs[t.r], item = at(t.v, s);
      if (!r || !isObj(item)) return;
      if (fields === null) return void (DEV ? apply(r, t.n!, 'remove', item, void 0, false) && T!.log(t.r, 'remove nested') : apply(r, t.n!, 'remove', item, void 0, false));
      const p = t.p ?? [], d = isObj(fields) && changed(item, p, fields);
      if (d && apply(r, t.n!, 'merge', item, nest(item, p, d), false) && DEV) T!.log(t.r, `merge ${t.n!.join(',')}${p.length ? ' .' + p.join('.') : ''}`);
    };
    // 3 update
    if ((m == 'PUT' || m == 'PATCH') && isObj(body)) {
      const b = ap.rq ? body[ap.rq] : body;
      if (ap.nu != null) wt(nt[ap.nu]!, b);
      else if (!ap.t && isObj(b)) for (const t of nt) { const item = at(t.v, s); if (!t.p && isObj(item) && Object.keys(b).every((k) => k in item)) wt(t, b); }
    }
    // 1 confirm
    for (const e of ap.rs ?? []) {
      const v = at(e.p, result);
      for (const o of e.a ? (Array.isArray(v) ? v : []) : [v]) if (isObj(o)) for (const t of nt) if (t.s == e.s) wt(t, o);
    }
    // 4 delete
    if (m == 'DELETE') for (const t of nt) {
      const lu = (pg as Page & { rs: Record<string, Res> }).rs[t.r]?.u, i = url.lastIndexOf('/');
      if (!t.p?.length && lu != null && i > 0 && url.slice(0, i) == lu) wt(t, null);
    }
    if (DEV) T!.end();
  };
};
