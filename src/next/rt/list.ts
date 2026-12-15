// Keyed lists (docs/proposals/next-backend.md §1.4, §2.3). See CONTRACT.md. Reconciliation (task 1.3) and the
// generic row path; row code (`ListDef.r`) is task 1.21's and not read yet: such a list renders by the template's
// make function like any other.
//
// A list's state is kept on its start comment (`snl`): the end comment and `r`, the rows of the last run that
// ended, in document order. A row owns the nodes from its first to its last (both stable: a template's first and last
// nodes are its own, what nested anchors render is between). A run computes every scope and key first, so a key that
// throws leaves the document and `r` as they were; then it takes the old rows by key, makes the new ones, and changes
// the document: a full replace of a list that is all its parent holds is one `replaceChildren`, rows with none kept
// go into the live parent one by one in item order (no fragment), else rows are moved from the end backwards.
//
// Rows are PAINTED first (§2.3: the template's make function with `bind()` in its paint mode, no effect, no owner
// kept) in the paint pass and while the page's first paint after them is ahead (`p.l` not 0): so data that arrives
// between the passes, which runs the wire pass at once, costs what the paint pass costs. They are wired after the
// paint (a frame, then a task), or at once when a flush or an event comes first (core.ts `wire`, `flush`). Once that
// paint is over (`p.l` is 0), rows are made wired.
import { C, bind, drop, under, type Fn, type Owner, type Page } from './core.js';
import { again, clone, endOf, put } from './dom.js';
import { frame, micro, timeout } from './env.js';
/**
 * Row code of a simple template (value bindings and handlers only, one element, ≤ 32 values; §1.4): one watcher per
 * list, no effect per row.
 * - `make(rec, el)`: finds the row element's bound nodes and keeps them in `rec` (from a fresh clone, or from a row
 *   the paint pass drew);
 * - `update(rec, $, mask)`: writes the values whose bits are in `mask` (all bits: every value), in row scope `$`;
 * - `masks`: dependency node id → the bits of the values that read it;
 * - `h`: the handler ids of the template (the delegated listener finds them from the row);
 * - `paint(el, $)`: the paint pass's version (§2.3): writes every value into a fresh clone, keeps nothing.
 */
export type RowCode = [
  make: (rec: any[], el: Element) => void,
  update: (rec: any[], $: any, mask: number) => void,
  masks: Record<number, number>,
  h?: number[],
  paint?: (el: Element, $: any) => void,
];

/** What a list needs of its template (main's `TemplateDef` fields of a `for`). */
export interface ListDef {
  /** the item's name in the row scope, the index's name (absent: none), the internal index name (`$i<t>`) */
  i: string;
  x?: string;
  ii?: string;
  /** the key: a key function (`TemplateDef.key`, `$k`-escaped by the compiler's code) or the resource's key fields */
  k?: Fn | string[];
  /** row code for a simple template; absent: the generic path (the template's make function, one effect per binding) */
  r?: RowCode;
  /** the list is computed, not a path (`TemplateDef.dv`): kept rows render again when it is evaluated again */
  dv?: 1;
  /** a row binding reads the index (`TemplateDef.ri`): a row that only moved writes those again */
  ri?: 1;
}

/** A row: its key, item, index and scope, its first and last nodes, its owner; `w`: wired. */
interface Row { k: unknown; i: unknown; x: number; s: any; f: Node; z: Node; o: Owner; w?: 1 }

/** Runs `f` once the page's first paint after now is over (list.ts's row wiring), or now when that is past. */
function later(p: Page, f: () => void): void {
  if (p.l === 0) return f();
  if (!p.l) {
    const l: Array<() => void> = (p.l = []);
    frame(() => timeout(() => { p.l = 0; for (const g of l.splice(0)) g(); }, 0, 'task'));
  }
  p.l.push(f);
}

/** Calls `g` with each node of row `r`, first to last (read ahead: `g` may move or remove it). */
const each = (r: Row, g: (n: ChildNode) => void) => {
  for (let x: any = r.f, y; x; x = y) { y = x != r.z && x.nextSibling; g(x); }
};

/**
 * `data-sn-for`: one row of template `t` per item of `f`'s value (`d`: its dependency nodes), between the anchor's
 * comments, keyed by `def.k`. Rows run in a child scope of the anchor's with the item, index and `$i<t>`. Sets the
 * page's `mk` (core.ts: a row written through `$.$m`) and `$.$m` on the page scope. Reconciliation as §1.4.
 */
export function list(a: Node, t: number, f: Fn, d: number[], def: ListDef): void {
  const p = C.p, k = def.k, P = p.$, lo: Owner = [];
  const st: { e: Node; r: Row[]; w?: 1; q?: 1 | 0 } = ((a as any).snl ??= { e: endOf(a), r: [] });
  if (st.w) return;
  // `$.$m(item, v)`: the item was written through a callback; `p.mk` tells a row of template `t` by its item name.
  // Cleared after the flush that follows the write (a microtask queued after the flush's)
  if (!P.$m) {
    const m = new Set<unknown>(), n: string[] = [];
    P.$m = Object.assign((x: unknown, v: unknown) => (m.size || micro(() => micro(() => m.clear())), m.add(x), v), { n });
    p.mk = (t, s) => m.has(s[n[t]!]);
  }
  P.$m.n[t] = def.i;
  /** a row's scope */
  const scope = (s: any, item: unknown, x: number) => {
    s[def.i] = item;
    if (def.i[1] == 'p') s.$pp = item;
    if (def.x) s[def.x] = x;
    if (def.ii) s[def.ii] = x;
    return s;
  };
  /** runs the template's make function on a row's nodes: wired (`w`), or painted (`bind()` in its paint mode) */
  const make = (r: Row, w: any) => {
    const v = p.w;
    p.w = w;
    under(p, r.s, w ? r.o : [], ($) => p.M?.[t]?.(r.f, $));
    p.w = v;
    r.w = w;
  };
  const run = ($: any) => {
    const items = Array.from(f($) ?? []) as unknown[], old = st.r, e = st.e, box = e.parentNode!, ks = new Set<unknown>(), byKey = new Map<unknown, Row>();
    // the page's first paint after these rows is ahead: they are painted, wired after it
    const wire = p.w && p.l !== 0 ? 0 : p.w;
    // scopes (for a key function) and keys first: a key that throws ends the run before anything changed. A key
    // the run has given already is renamed, until the name is free
    const ss = items.map((x, i) => {
      const s = typeof k == 'function' && scope(Object.create($), x, i);
      let y: unknown = s ? 'k' + (k as Fn)(s) : Object(x) !== x ? 'p' + typeof x + x : k && (k as string[]).every((n) => (x as any)[n] != null) ? 'r' + (k as string[]).map((n) => (x as any)[n]).join('\x1f') : x, c = 0;
      while (ks.has(y)) y = (typeof y == 'string' ? y : '') + '\0' + ++c;
      ks.add(y);
      return [y, s] as const;
    });
    for (const r of old) byKey.set(r.k, r);
    let kept = 0;
    const rows = items.map((x, i): Row => {
      const [y, s] = ss[i]!;
      let r = byKey.get(y);
      if (r) {
        byKey.delete(y);
        kept++;
        // the item or (rows that read it) the index changed, or a computed list's item may have changed in place
        const re = r.i !== x || (def.ri && r.x != i) || def.dv;
        scope(r.s, (r.i = x), (r.x = i));
        if (re) r.w ? again(r.o) : make(r, 0);
      } else {
        const f = clone(t)[0]!, top = f.parentNode;
        r = { k: y, i: x, x: i, s: s || scope(Object.create($), x, i), f, z: f, o: [] };
        make(r, wire);
        // the last node, once the make function rendered (a branch or rows go before an anchor's end, not after it)
        if (top) r.z = top.lastChild!;
      }
      return r;
    });
    // the document: rows that go (all of a list alone in its parent: at once), then the rows in item order
    if (old.length && !kept && box.firstChild == a && box.lastChild == e) box.replaceChildren(a, e);
    else for (const r of byKey.values()) each(r, (x) => x.remove());
    for (const r of byKey.values()) drop(r.o);
    if (!kept) for (const r of rows) put(r.f, e);
    else for (let i = rows.length, at: Node = e; i--; at = rows[i]!.f) {
      const r = rows[i]!;
      if (r.f.parentNode != box) put(r.f, at);
      else if (r.z.nextSibling != at) each(r, (x) => box.insertBefore(x, at));
    }
    st.r = rows;
    if (p.w) {
      lo.length = 1;
      for (const r of rows) lo.push(r.o);
      // rows painted in the wire pass or since: wired after the paint
      if (!st.q && rows.some((r) => !r.w)) {
        st.q = 1;
        later(p, () => { st.q = 0; if (!p.x) for (const r of st.r) r.w || make(r, 1); });
      }
    }
  };
  if (!p.w) return bind(d, run);
  st.w = 1;
  under(p, C.s, lo, () => bind(d, run));
  C.o.push(lo);
}
