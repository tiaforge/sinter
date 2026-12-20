// Keyed lists (docs/proposals/next-backend.md §1.4, §2.3). See CONTRACT.md. Reconciliation and the generic row
// path (task 1.3); row code (`ListDef.r`) and rows wired only when a mark reaches them (task 1.21).
//
// A list's state is kept on its start comment (`snl`): the end comment and `r`, the rows of the last run that
// ended, in document order. A row owns the nodes from its first to its last (both stable: a template's first and last
// nodes are its own, what nested anchors render is between). A run computes every scope and key first, so a key that
// throws leaves the document and `r` as they were; then it takes the old rows by key, makes the new ones, and changes
// the document: a full replace of a list that is all its parent holds is one `replaceChildren`, rows with none kept
// go into the live parent one by one in item order (no fragment), else from the end backwards, the kept rows outside a
// longest increasing run of their old indexes moved (main's minimal moves).
//
// Rows are PAINTED first (§2.3: the template's make function with `bind()` in its paint mode, no effect, no owner
// kept) in the paint pass and while the page's first paint after them is ahead (`p.l` not 0): so data that arrives
// between the passes, which runs the wire pass at once, costs what the paint pass costs. They are wired after the
// paint (a frame, then a task); a mark that reaches a painted row before that wires that row alone: the list's
// watcher gathers the marks of the rows' dependencies (core.ts `Fx.g`, `ListDef.d`). Once that paint is over (`p.l`
// is 0), rows are made wired.
//
// A row of row code (`ListDef.r`, a simple template) has no effect at all, painted or wired: its values are written
// by dom.ts's value writers, and the list's one watcher gathers which values of which rows a mark reaches (the
// template's masks, the reach checks in each row's scope) and writes those.
import { C, DRAW, PROPS, bind, drop, under, type Fn, type Owner, type Page } from './core.js';
import type { Entry } from '../../shared/reach.js';
import { again, clone, endOf, put } from './dom.js';
import { frame, micro, timeout } from './env.js';
import { RH } from './events.js';

declare const __SN_DEV__: boolean | undefined;
/** the dev module's hooks are in (core.ts `DEV`: false in a build) */
const DEV = typeof __SN_DEV__ == 'undefined' || __SN_DEV__;
declare const __SN_SEL__: boolean | undefined;
/**
 * Whether the selection path is in (`RowCode[4]`): the build defines `__SN_SEL__` for each page's bundle, false for a
 * page with no row code that has one (build/plugin.ts), so its code goes from that page, as core.ts `PROPS`
 */
const SEL = typeof __SN_SEL__ == 'undefined' || __SN_SEL__;
declare const __SN_QR__: boolean | undefined;
/**
 * Whether the quick reconcile is in (`ListDef.q`): the build defines `__SN_QR__` for each page's bundle, false for a
 * page with no list that has it (build/plugin.ts), so its code goes from that page, as core.ts `PROPS`
 */
const QR = typeof __SN_QR__ == 'undefined' || __SN_QR__;
/**
 * Row code of a simple template (task 1.21; §1.4: elements with value bindings and handlers only, no anchor, state or
 * `$el`, ≤ 32 values): one watcher per list, no effect per row, the same code painted and wired.
 * - `find(first)`: the node of each value, from the first node of a row's content (fixed child steps, as `at`);
 * - `values`: each value's writer (dom.ts `setText`, `setAttr`, ...), its function of the row scope, and the writer's
 *   name argument; a throwing value keeps its node's old value (reported to `p.err`);
 * - `masks`: dependency node id → the bits of the values that read it (bit `i`: value `i`);
 * - `h`: marks the row's elements that have handlers (events.ts `on(el, id, $)`, task 1.10), from its first node in
 *   its scope. Not run when the row is made: each element of the row's own gets `RH` (the row), and the first event
 *   whose walk meets one runs it (events.ts `marks`), so a row costs one property, not one per element.
 * - `s`: the selection values (the compiler's `Binding.s`, main's select.ts: `row side === outer side`): by dependency
 *   node, the bits of the values whose outer side alone reads it; and each value's bit, row side and outer side. A mark
 *   on such a node writes that value only on the rows whose row side equals the outer side's value before or after
 *   (the value of no other row changes), not on every row. The outer side's last value is kept on the list once every
 *   row was rendered with it (a run that made every row, or the first such mark, which writes every row).
 */
export type RowCode = [
  find: (first: Node) => Node[],
  values: Array<[w: (el: any, v: any, n: any) => void, f: Fn, n?: unknown]>,
  masks: Record<number, number>,
  h?: ((first: Node, $: any) => void) | 0,
  s?: [d: Record<number, number>, v: Array<[i: number, r: Fn, o: Fn]>],
];

/** What a list needs of its template (main's `TemplateDef` fields of a `for`). */
export interface ListDef {
  /** the item's name in the row scope, the index's name (absent: none), the internal index name (absent: `$i<t>`, as the compiler names it) */
  i: string;
  x?: string;
  ii?: string;
  /** the key: a key function (`TemplateDef.key`, `$k`-escaped by the compiler's code) or the resource's key fields */
  k?: Fn | string[];
  /** row code for a simple template; absent: the generic path (the template's make function, one effect per binding) */
  r?: RowCode;
  /**
   * the generic path: the dependency nodes of the row template's bindings, its nested templates' included. A mark on
   * one of them that reaches a row painted and not wired yet wires that row (with what it holds) before its effects run
   */
  d?: number[];
  /**
   * the generic path, a template with handlers or models (its nested templates' too, task 1.10): a painted row's scope
   * holds `ROW`, which wires that row (an event that reaches one of its handlers runs it first)
   */
  h?: 1;
  /** the list is computed, not a path (`TemplateDef.dv`): kept rows render again when it is evaluated again */
  dv?: 1;
  /** a row binding reads the index (`TemplateDef.ri`): a row that only moved writes those again */
  ri?: 1;
  /**
   * a component's definition (its one row's item the props, `$p<t>`): the writes inside a value the list reads; a row
   * whose props are the same values again, none of these written, is kept as it is (props.ts)
   */
  pd?: number[];
  /**
   * row code of a list of a state path without a key (objects keyed by identity), not computed: a run that only removes
   * a run of rows, or swaps two, matched by item identity at the ends, changes the rows found that way (main's
   * reconcile fast path), without the keys of every row
   */
  q?: 1;
}

/**
 * A row: its key, item, index and scope, its first and last nodes, its owner (row code: `NO`, it has nothing to own);
 * `h`: row code's `h` (events.ts `marks` runs it); `w`: wired; `m`: what a mark reached and the watcher writes next
 * (row code: the values' bits; generic: 1, wire it). Every field is in the literal (one shape, no property array).
 */
interface Row { k: unknown; i: unknown; x: number; s: any; f: Node; z: Node; o: Owner; h?: RowCode[3]; w: 0 | 1; m: number }

/** The owner of every row of row code: it owns nothing (never written to). */
const NO: Owner = [];

/**
 * Marks the rows that stay where they are: of `a` (each kept row's index in the last run, by its index now; -1: a new
 * row), a longest increasing run (main's keyed reconcile: minimal moves) becomes -2; the other kept rows are moved.
 */
function lis(a: number[]): void {
  // `m[l]`: the position that ends the best run of length `l + 1` so far; `p[i]`: the one before `i` in its run
  const p: number[] = [], m: number[] = [];
  a.forEach((v, i) => {
    let lo = 0, hi = m.length;
    if (v < 0) return;
    while (lo < hi) { const h = (lo + hi) >> 1; a[m[h]!]! < v ? (lo = h + 1) : (hi = h); }
    p[i] = m[lo - 1]!;
    m[lo] = i;
  });
  for (let i = m[m.length - 1]; i != null; i = p[i]) a[i] = -2;
}

/**
 * Whether reach entry `e` with `{name}` values `v` may reach a binding in a row of scope `s`: core.ts's checks
 * (`reaches`), except that a name the row's scope does not have (a nested row's item, a choice's props) passes.
 */
const near = (p: Page, e: Entry, v: string[], s: any) => typeof e == 'number' || e.slice(2).every(([a, b, c]: any) =>
  a ? !((a > 2 ? p.$.$m.n[b] : b) in s) || (a > 2 ? p.mk!(b, s) : s[b] == (a < 2 ? v[c] : c)) : v[b] === c);

/**
 * On the scope of a painted row of a generic list with handlers (`ListDef.h`): wires that row. handlers.ts calls the
 * outermost one on an event's way (CONTRACT.md: an event wires its row, not all of `pg.l`).
 */
export const ROW = Symbol();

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
  const p = C.p, k = def.k, P = p.$, lo: Owner = [], ii = def.ii ?? '$i' + t;
  const st: { e: Node; r: Row[]; w?: 1; q?: 1 | 0; o?: any; sp?: number } = ((a as any).snl ??= { e: endOf(a), r: [] });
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
    s[ii] = x;
    return s;
  };
  const rc = def.r, sl = SEL ? rc?.[4] : 0;
  /** row code: writes the values of row `r` whose bits are in `m` (-1: all); its nodes found again (none kept) */
  const up = (r: Row, m: number) => {
    const c = rc![0](r.f), v = rc![1];
    for (let i = 0; i < v.length; i++) if (m >> i & 1) try { v[i]![0](c[i], v[i]![1](r.s), v[i]![2]); } catch (e) { p.err?.(e); }
  };
  /**
   * renders a row's values: row code writes them all (wired from the wire pass on: it has nothing else to make);
   * else the template's make function runs on its nodes, wired (`w`), or painted (`bind()` in its paint mode)
   */
  const make = (r: Row, w: any) => {
    const v = p.w;
    if (rc) { up(r, -1); w = v; }
    else {
      p.w = w;
      under(p, r.s, w ? r.o : [], ($) => p.M?.[t]?.(r.f, $));
      p.w = v;
      // (a painted row with handlers: events.ts's dispatcher wires it before one runs)
      if (def.h && !w) r.s[ROW] = () => r.w || wire(r);
    }
    r.w = w;
  };
  /** wires a painted generic row now, whole (its nested lists' rows too, not after the paint) */
  const wire = (r: Row) => { const l = p.l; p.l = 0; make(r, 1); p.l = l; };
  // the wire pass's first run (this call is the wired one): a mark made before the wire pass was dropped (core.ts
  // `wire`), so the rows the paint pass drew, kept by this run, render again (painted again, compared)
  /** the selection values' outer sides now (`RowCode[4]`; its own function, as `quick`) */
  const outer = ($: any) => {
    st.o = {};
    for (const [i, , o] of (sl as NonNullable<RowCode[4]>)[1]) try { st.o[i] = o($); } catch {}
  };  // the quick reconcile (`ListDef.q`; its own function: `run` stays small enough to be optimized as before): rows
  // matched by item identity from both ends; what is between them removed, new rows inserted there, or two rows
  // swapped with the rest the same
  const quick = (items: unknown[], $: any) => {
    const old = st.r, e = st.e, box = e.parentNode!, same = (r: Row, x: unknown) => r.k === x && typeof x == 'object';
    let i0 = 0, oe = old.length, ne = items.length, j, rows: Row[] | 0 = 0;
    // (all rows go, the list alone in its parent: at once)
    if (!ne && box.firstChild == a && box.lastChild == e) return p.fo?.(a), box.replaceChildren(a, e), st.r = [], 1;
    while (i0 < oe && i0 < ne && same(old[i0]!, items[i0])) i0++;
    while (oe > i0 && ne > i0 && same(old[oe - 1]!, items[ne - 1])) oe--, ne--;
    if (ne == i0) rows = old.slice(0, i0).concat(old.slice(oe));
    else if (oe == i0) {
      // rows inserted (an append): new objects, none twice nor a kept row's item (else the full reconcile renames)
      const nw = items.slice(i0, ne), ks = new Set(nw), at = old[oe]?.f ?? e;
      if (ks.size < nw.length || nw.some((x) => !x || typeof x != 'object') || old.some((r) => ks.has(r.k))) return;
      rows = old.slice(0, i0).concat(nw.map((x, i) => {
        const f = clone(t), top = f.parentNode, r: Row = { k: x, i: x, x: i += i0, s: scope(Object.create($), x, i), f, z: f, o: NO, h: rc![3], w: 0, m: 0 };
        make(r, 0);
        if (top) r.z = (DRAW && (f as any).snz) || top.lastChild!;
        if (r.h) each(r, (n: any) => n.nodeType == 1 && (n[RH] = r));
        put(f, at);
        return r;
      }), old.slice(oe));
    }
    else if (oe == ne && ne - i0 > 1 && same(old[i0]!, items[ne - 1]) && same(old[oe - 1]!, items[i0])) {
      for (j = i0 + 1; j < oe - 1 && same(old[j]!, items[j]); ) j++;
      if (j == oe - 1) { (rows = old.slice())[i0] = old[j]!; rows[j] = old[i0]!; }
    }
    if (rows) {
      p.fo?.(a);
      if (ne == i0) for (const r of old.slice(i0, oe)) { each(r, (x) => x.remove()); drop(r.o); }
      else if (j) { const x = old[i0]!, at = old[oe]?.f ?? e; each(old[oe - 1]!, (n) => box.insertBefore(n, x.f)); each(x, (n) => box.insertBefore(n, at)); }
      for (let i = i0; i < rows.length; i++) {
        const r = rows[i]!;
        if (r.x != i) { scope(r.s, r.i, (r.x = i)); if (def.ri) make(r, 0); }
      }
      st.r = rows;
      // (every row new: the selection values' outer sides now)
      if (SEL && sl && !old.length) outer($);
      return 1;
    }
  };

  let first = p.w;
  const run = ($: any) => {
    const items = Array.from(f($) ?? []) as unknown[], old = st.r, e = st.e, box = e.parentNode!, ks = new Set<unknown>(), byKey = new Map<unknown, Row>();
    if (QR && def.q && !first && quick(items, $)) return;
    // the page's first paint after these rows is ahead: they are painted, wired after it
    const wire = p.w && p.l !== 0 ? 0 : p.w;
    // scopes (for a key function) and keys first: a key that throws ends the run before anything changed. A key
    // the run has given already is renamed, until the name is free. An object item without a key keys by identity,
    // except in the wire pass's first run: the key of the row painted at its position, if any (main's adoption by
    // position at the takeover: a let over a helper, evaluated again, gives new objects with the same contents)
    const ss: any[] = [], ys = items.map((x, i) => {
      const s = typeof k == 'function' && (ss[i] = scope(Object.create($), x, i));
      let y: unknown = s ? 'k' + (k as Fn)(s) : Object(x) !== x ? 'p' + typeof x + x : k && (k as string[]).every((n) => (x as any)[n] != null) ? 'r' + (k as string[]).map((n) => (x as any)[n]).join('\x1f') : first && old[i]?.k || x, c = 0;
      if (DEV && ks.has(y)) p.dv?.d(y);
      while (ks.has(y)) y = (typeof y == 'string' ? y : '') + '\0' + ++c;
      ks.add(y);
      return y;
    });
    for (const r of old) byKey.set(r.k, r);
    // `src`: each row's index in the last run (-1: new)
    let kept = 0;
    const src: number[] = [], rows = items.map((x, i): Row => {
      const y = ys[i];
      let r = byKey.get(y);
      src[i] = r ? r.x : -1;
      if (r) {
        byKey.delete(y);
        kept++;
        // the item or (rows that read it) the index changed, or a computed list's item may have changed in place; a
        // definition's props the same values again: kept (props.ts)
        const sp = PROPS && def.pd && C.sp?.(r.o, r.i, x, def.pd);
        if (sp) x = r.i;
        const re = r.i !== x || (def.ri && r.x != i) || (def.dv && !sp) || (first && !r.w);
        // (the same values again when neither changed: written anyway, a few bytes less)
        scope(r.s, (r.i = x), (r.x = i));
        if (re) r.w && !rc ? again(r.o) : make(r, 0);
      } else {
        const f = clone(t), top = f.parentNode;
        r = { k: y, i: x, x: i, s: ss[i] || scope(Object.create($), x, i), f, z: f, o: rc ? NO : [], h: rc?.[3], w: 0, m: 0 };
        make(r, wire);
        // the last node, once the make function rendered (a branch or rows go before an anchor's end, not after it);
        // a drawn row adopted: the draw pass's (dom.ts `clone`)
        if (top) r.z = (DRAW && (f as any).snz) || top.lastChild!;
        // row code with handlers: its elements are marked at the first event that reaches the row (events.ts `marks`)
        if (r.h) each(r, (n: any) => n.nodeType == 1 && (n[RH] = r));
      }
      return r;
    });
    // the document: rows that go (all of a list alone in its parent: at once), then the rows in item order; the
    // focus in a row that goes moves to its neighbour (focus.ts)
    p.fo?.(a);
    const all = old.length && !kept && box.firstChild == a && box.lastChild == e && (box.replaceChildren(a, e), 1);
    for (const r of byKey.values()) { all || each(r, (x) => x.remove()); drop(r.o); }
    // from the end backwards, before the row after it: new rows put, kept ones outside the longest run (`lis`) moved
    // (no row kept: each new row before the one after it, the same order as each before the end)
    lis(src);
    for (let i = rows.length, at: Node = e; i--; at = rows[i]!.f) {
      const r = rows[i]!, x = src[i]!;
      if (x == -1) put(r.f, at);
      else if (x >= 0) each(r, (n) => box.insertBefore(n, at));
    }
    st.r = rows;
    // every row rendered now: the selection values' outer sides as they are (`RowCode[4]`)
    if (SEL && sl && (!kept || first)) outer($);
    first = 0;
    if (p.w) {
      lo.length = 1;
      if (!rc) for (const r of rows) lo.push(r.o);
      // rows painted in the wire pass or since: wired after the paint
      if (!st.q && rows.some((r) => !r.w)) {
        st.q = 1;
        later(p, () => { st.q = 0; if (!p.x) for (const r of st.r) r.w || make(r, 1); });
      }
    }
  };
  if (!p.w) return bind(d, run);
  st.w = 1;
  // the list's watcher, and its rows' (a mark on a row's dependency: row code's masks, a painted row's `def.d`):
  // this one gathers which rows the mark reaches, then writes the values it reached (row code) or wires the
  // painted rows it reached, and nothing else
  const ms = rc?.[2] ?? {};
  under(p, C.s, lo, () => {
    bind(d, run);
    bind(rc ? Object.keys(ms).map(Number) : def.d ?? [], () => {
      // a selection value's outer side changed: the rows its row side matched or matches (unknown: every row; the
      // outer side read in a row's scope, none without rows: unknown until a run makes every row)
      if (SEL && st.sp) {
        for (const [i, rs, os] of (sl as NonNullable<RowCode[4]>)[1]) if (st.sp >> i & 1) {
          const b = 1 << i, l = (st.o ??= {}), was = i in l ? l[i] : l;
          let o: unknown = l, k: unknown;
          try { o = os(st.r[0]!.s); } catch {}
          for (const r of st.r) {
            try { k = rs(r.s); } catch { k = was; }
            if (k === was || k === o || was === l || o === l) r.m |= b;
          }
          o === l ? delete l[i] : (l[i] = o);
        }
        st.sp = 0;
      }
      for (const r of st.r) if (r.m) {
        // (a generic row wired by a mark is wired whole: its nested lists' rows too, not after the paint)
        if (rc) up(r, r.m);
        else if (!r.w) wire(r);
        r.m = 0;
      }
    }, (e, v) => {
      let m = ms[typeof e == 'number' ? e : e[0]], hit;
      const q = SEL && sl && sl[0][typeof e == 'number' ? e : e[0]];
      if (q) { st.sp = st.sp! | q; m &= ~q; if (!m) return 1; hit = 1; }
      if (m || st.q) for (const r of st.r) if ((m || !r.w) && near(p, e, v, r.s)) { r.m = m ? r.m | m : 1; hit = 1; }
      return hit;
    });
  });
  C.o.push(lo);
}
