// The next back end's reactivity (docs/proposals/next-backend.md §1.3, §2.3): a page, its path table, marks, one
// flush, effects. The compiler decided which written path reaches which dependency (`ps.r`); what is left here is
// the checks against runtime values (src/shared/reach.ts). No proxies, no read tracking: an effect subscribes once,
// at creation, to the node ids its binding lists.
//
// Two passes over the same generated code (§2.3). `page()` runs the page's mount function in the PAINT pass: every
// `bind()` writes its value once and keeps nothing (no effect, no subscription). The WIRE pass runs the same mount
// function again after the first paint (a frame, then a task), or at once when a mark is flushed or an event arrives
// first (`wire()`): `bind()` then makes effects, subscribes them and evaluates each once, so data that arrived
// between the passes is written. Marks made before the wire pass reach no effect (none exists yet, and the wire pass
// evaluates every binding after them); they are dropped.
//
// Runtime modules (dom, if, list, res...) call `bind()`, `under()`, `cleanup()` and read the current context `C`:
// the page, scope and owner that a running mount, branch, row or effect set (see CONTRACT.md).
import type { PathTable } from '../../ir.js';
import type { Cond, Entry } from '../../shared/reach.js';
import { frame, micro, timeout } from './env.js';

declare const __SN_DRAW__: boolean | undefined;
/**
 * Whether the draw pass's adoption is in (CONTRACT.md "Draw pass"): the build defines `__SN_DRAW__` for each page's
 * bundle, false without a draw module, so the code it guards goes from that page; unbundled (render(), dev) it is in,
 * inert without the draw's queue.
 */
export const DRAW = typeof __SN_DRAW__ == 'undefined' || __SN_DRAW__;

declare const __SN_PROPS__: boolean | undefined;
/**
 * Whether props.ts's hooks are called (a component whose props are the same values keeps its subtree): the build
 * defines `__SN_PROPS__` for each page's bundle, false for a page with no choice and no component used inside itself
 * (build/plugin.ts), so the calls go from that page; unbundled (render(), dev) they are in, inert until props.ts ran.
 */
export const PROPS = typeof __SN_PROPS__ == 'undefined' || __SN_PROPS__;

declare const __SN_KEEP__: boolean | undefined;
/**
 * Whether if.ts and list.ts adopt what a swap hands over in a kept element (swap.ts `handOver`: its branches and rows,
 * the same nodes): the build defines `__SN_KEEP__` for each page's bundle, true only for a page of a swap list whose
 * kept element binds (build/plugin.ts), so the code it guards goes from every other page; unbundled (render(), dev) it
 * is in, inert without a hand-over.
 */
export const KEEP = typeof __SN_KEEP__ == 'undefined' || __SN_KEEP__;

declare const __SN_DEV__: boolean | undefined;
/**
 * Whether the dev module's hooks are in (CONTRACT.md "Dev module"): a build defines `__SN_DEV__` false (build/plugin.ts),
 * so the code it guards goes, to the byte; unbundled (render(), the dev server) it is in, inert without `Page.dv`. Not
 * exported: a module that guards a hook has its own (an export would move the build's bridge keys, `s<module>_<export>`)
 */
const DEV = typeof __SN_DEV__ == 'undefined' || __SN_DEV__;

/** The dev module's hooks on a page (rt/dev.ts sets them; `DEV` guards every call). */
export interface DevHooks {
  /** a flush starts, with its marks; `a`: it ended */
  b(q: Dirty[]): void;
  a(): void;
  /** a runtime warning by code (main's `app.warn`: render()'s `app.warn` may replace it) */
  w(code: number, ...args: unknown[]): void;
  /** list.ts: a duplicate key of a `data-sn-for` run (renamed) */
  d(key: unknown): void;
  /** sync.ts: an EventSource stream opened (warning 18 when its origin is served over HTTP/1.1) */
  o?(url: string): void;
}

/** A compiled expression: reads the scope (main's `fns`, unchanged). */
export type Fn = ($: any) => any;
/** A page's mount: the generated code, run once per pass with the page and its scope. */
export type Mount = (pg: Page, $: any) => void;
/** A template's code: finds its nodes from the first node of its content by fixed child steps, binds them in scope `$`. */
export type Make = (first: Node, $: any) => void;

/** An effect: `f` re-runs in scope `s` when a mark reaches one of the nodes it subscribed to. */
export interface Fx {
  f: Fn;
  s: any;
  p: Page;
  /** its owner: the current owner while it runs (what it creates is dropped with it) */
  o: Owner;
  /** creation order: a flush runs the effects it reached in this order */
  i: number;
  /** dropped: a flush skips it and forgets it */
  x?: 1;
  /**
   * a gatherer (list.ts's watcher, task 1.21): a flush gives it each reach entry and `{name}` values a mark reached it
   * by, in place of the scope check; it keeps what it needs (which rows, which values) and says whether to run
   */
  g?: (e: Entry, v: string[]) => unknown;
}
/**
 * What a branch, row or page owns: its effects, cleanups and the owners of what it holds (a branch's, a list's, its
 * rows'), all ended by `drop()`. dom.ts `again()` runs every effect in it again, nested owners included.
 */
export type Owner = Array<Fx | (() => void) | Owner>;
/** A mark: the written node (-1 for none), its `{name}` segments' values, and whether a keystroke made it. */
export interface Dirty { w: number; v: string[]; t?: boolean }

export interface PageOpts {
  /** where the page's roots are (default: the document) */
  root?: ParentNode;
  /**
   * when the wire pass runs: by default after the first paint (a frame, then a task) or at the first flush or event,
   * whichever comes first; `'now'` right after the paint pass (render()'s default); `'late'` only at a flush, an
   * event or `wire()` (render()'s `wire: 'late'`, for the window between the passes)
   */
  wire?: 'now' | 'late';
  /** the page's `err` from the start (the paint pass's throws too): render() and the dev module */
  err?: (e: unknown) => void;
}

export interface Page {
  /** the path table (main's `PathTable`, as the compiler wrote it) */
  ps: PathTable;
  /** the page scope: `$r` / `$meta` (res.ts), `$url`, `$now`, `$m` (list.ts), state scopes `$s<sid>`, added by their modules */
  $: any;
  /**
   * the templates the page has, by template id: 1 for one in the page's HTML (`<template id="sn-t-N">`), a function that
   * makes its content for one the rest module carries as data (tree.ts); none for one it has not yet (CONTRACT.md
   * "Templates"). `M`: their make functions, registered by dom.ts `tpl()` (absent before the first)
   */
  T: Array<1 | (() => Node)>;
  M?: Array<Make | undefined>;
  /** 0 until the wire pass starts, then 1 (`bind()` makes effects) */
  w: 0 | 1;
  /** the mount */
  u: Mount;
  /** the root the page's `data-sn` roots are found in; `r`: those roots by id, after dom.ts's first `root()` */
  n: ParentNode;
  r?: Array<Node | undefined>;
  /** what the page owns (`destroy()` drops it) */
  o: Owner;
  /** marks not flushed yet; `m`: those of the flush round running (the last one's after it: props.ts reads them) */
  q: Dirty[];
  m?: Dirty[];
  /** effects by subscribed node */
  s: Fx[][];
  /** whether the row of template `t` in scope `s` was written through a callback (`$.$m`) since the last flush: list.ts sets it */
  mk?: (t: number, s: any) => boolean;
  /** templates parsed, by id (dom.ts `clone()`) */
  c?: Node[];
  /**
   * the draw pass's instances not adopted yet (dom.ts, CONTRACT.md "Draw pass"): by template id, a stack of their
   * last and first nodes (the next one's first on top); `dz` removes those left, at the end of the paint pass
   */
  dq?: Node[][];
  dz?: () => void;
  /**
   * list.ts's rows painted and not wired yet (§2.3): a function per list that wires them, run after the paint (list.ts
   * schedules it); 0 once the first paint after them is over (list.ts then makes rows wired). A flush does not run
   * them (task 1.21): a list's watcher gathers the marks that reach its rows (`Fx.g`) and wires only those
   */
  l?: Array<() => void> | 0;
  /** a flush is scheduled or running (`f`); the page was destroyed (`x`) */
  f?: 1 | 0;
  x?: 1;
  /** a binding or mount threw (its element keeps its old value): the dev module and render() report it */
  err?: (e: unknown) => void;
  /** the dev module's hooks (dev builds) */
  dv?: DevHooks;
  /**
   * focus.ts's hook (the rest module sets it, CONTRACT.md "UI behaviour"): a list's run (list.ts, its rows `snl.r` not
   * replaced yet) or an if's branch replaced, before nodes leave the document; `a` the anchor's start comment
   */
  fo?: (a: Node) => void;
}

/**
 * The current context (one object: the repository exports no `let`, test/compiler/module-state.test.ts): `p`, `s`,
 * `o` the page, scope and owner of the running mount, branch, row or effect; `t` while an effect runs, every mark
 * that reached it was a keystroke (res.ts waits for the next one).
 */
export interface Ctx {
  p: Page; s: any; o: Owner; t: boolean;
  /**
   * props.ts's hooks (the rest module sets them, main's walk of a component's row): `sp`, whether a component (owner
   * `o`: a choice's branch, a definition's row) whose props were `a` is kept as it is with props `b` (the same values,
   * none of `D`, the writes inside a value its binding reads, marked in the flush round; else its owner renders again,
   * deep or not); `ag`, dom.ts `again()` in its place, which does not go into a component's owner (its anchor's or list's
   * effect, which runs before it, compares its props) unless deep
   */
  sp?: (o: Owner, a: any, b: any, D: number[]) => boolean;
  ag?: (o: Owner) => void;
}
export const C = { t: false } as Ctx;

/**
 * Runs `f(s)` with `p`, `s`, `o` as the current context, then restores the caller's. A throw is reported (`p.err`)
 * and leaves what `f` had not written yet as it was (D10): one binding's error breaks nothing else.
 */
export function under(p: Page, s: any, o: Owner, f: ($: any) => void): void {
  const { p: a, s: b, o: c } = C;
  C.p = p; C.s = s; C.o = o;
  try { f(s); } catch (e) { p.err?.(e); }
  C.p = a; C.s = b; C.o = c;
}

let ids = 0;
/**
 * A binding in the current context: `f` reads its value and writes it. In the paint pass it runs once and nothing is
 * kept; in the wire pass (and after) it becomes an effect of the current owner, subscribed to the dependency nodes
 * `d` (path-table ids), and runs once now. A throw keeps the element's old value and breaks nothing else. `g`: the
 * effect's gatherer (`Fx.g`).
 */
export function bind(d: number[], f: Fn, g?: Fx['g']): void {
  const { p, s, o } = C;
  // (the paint pass: the context is the caller's already, `under`'s save and restore not needed; task F)
  if (!p.w) try { return f(s); } catch (e) { return p.err?.(e); }
  const e: Fx = { f, s, p, o, i: ids++, g };
  o.push(e);
  for (const n of d) (p.s[n] ??= []).push(e);
  run(e);
}
const run = (e: Fx) => under(e.p, e.s, e.o, e.f);

/** Registers `fn` to run when the current owner is dropped (a branch closes, a row goes, the page is destroyed). */
export const cleanup = (fn: () => void): void => void C.o.push(fn);

/** Ends what `o` owns: its effects stop (a flush forgets them), its cleanups run, its nested owners are dropped. `o` is empty after. */
export function drop(o: Owner): void {
  // (an owner is an array, a cleanup a function, else an effect)
  for (const x of o.splice(0) as any[]) x.map ? drop(x) : x.call ? x() : (x.x = 1);
}

/**
 * Marks written path node `w` on page `p` (-1: none; a fixed path's node is `p.ps.x[name]`: `$r.<name>`, `$url`...),
 * its `{name}` segments read from the writer's scope `s`; `t`: a keystroke made it. Schedules a flush (a microtask).
 */
export function mark(p: Page, w: number, s?: any, t?: boolean): void {
  const ps = p.ps, v: string[] = [];
  // (a `{name}` segment's value: the writer's scope's, or the segment itself with no scope)
  for (let n = w, k: string | undefined; n >= 0; n = ps.p[n]!) if ((k = ps.k?.[n])?.[0] == '{') v.unshift(s ? '' + s[k!.slice(1, -1)] : k!);
  p.q.push({ w, v, t });
  if (!p.f) { p.f = 1; micro(() => flush(p)); }
}

/**
 * Applies page `p`'s marks: runs the wire pass first if it has not run, then, round by round while marks remain
 * (an effect may mark), runs each effect a mark reaches through `ps.r` and the scope checks (or its gatherer), once,
 * in creation order.
 */
export function flush(p: Page): void {
  // (a destroyed page's effects are all dropped: nothing runs. While it runs, `p.f` is set: marks made meanwhile are
  // its next round, not another flush)
  p.f = 1;
  wire(p);
  // (the dev checks look at each round, as main's `beforeFlush` / `afterFlush` at each pass: a handler an effect runs,
  // an island's event in the middle of a binding's write, marks its writes for the next round)
  for (let round = 0; p.q.length && round < 100; round++) {
    if (DEV) p.dv?.b(p.q);
    const hit = new Map<Fx, boolean>();
    const q = PROPS ? (p.m = p.q) : p.q;
    p.q = [];
    for (const d of q) for (const e of (p.ps.r[d.w] || []) as Entry[]) {
      const l = p.s[typeof e == 'number' ? e : e[0]] ?? [];
      // dropped effects are forgotten here, in place; the value: only keystrokes reached it so far
      let j = 0;
      for (const f of l) if (!f.x) {
        l[j++] = f;
        if (f.g ? f.g(e, d.v) : reaches(p, e, d.v, f.s)) hit.set(f, !!d.t && hit.get(f) != false);
      }
      l.length = j;
    }
    for (const f of [...hit.keys()].sort((a, b) => a.i - b.i)) if (!f.x) { C.t = hit.get(f)!; run(f); }
    C.t = false;
    if (DEV) p.dv?.a();
  }
  p.f = 0;
}

/**
 * Whether a mark with `{name}` values `v` reaches an effect in scope `s` through reach entry `e`: its checks
 * (src/shared/reach.ts `Cond`, every one of them; an effect always has a scope) are `[0, k, lit]` the mark's `k`th
 * value is `lit`, `[1, name, k]` the scope's `name` loosely equals it, `[2, name, lit]` the scope's `name` loosely
 * equals `lit`, `[3, t]` the row of template `t` in `s` was marked (`p.mk`). The same answer as
 * `passes(decode(e), v) && level(decode(e), v, s, marked) > 0` (test/next/core.test.ts checks), without decoding.
 */
export function reaches(p: Page, e: Entry, v: string[], s: any): boolean {
  if (typeof e != 'number') for (let i = 2; i < e.length; i++) {
    const c = e[i] as Cond;
    if (c[0] ? (c[0] == 1 ? s[c[1]] != v[c[2]] : c[0] == 2 ? s[c[1]] != c[2] : !p.mk?.(c[1], s)) : v[c[1]] !== c[2]) return false;
  }
  return true;
}

/** The wire pass (§2.3), once: the mount runs again with `bind()` making effects. Marks made before it are dropped. */
export function wire(p: Page): void {
  if (p.w || p.x) return;
  p.w = 1;
  p.q = [];
  pass(p);
}
/** One pass of the page's mount. */
const pass = (p: Page) => under(p, p.$, p.o, ($) => p.u(p, $));

/**
 * Mounts a page: the generated first-render module's one call. `T`: the templates it has (`Page.T`); `mount` runs in the paint
 * pass now and in the wire pass after the first paint (`o.wire`). Returns the page.
 */
export function page(ps: PathTable, T: Page['T'], mount: Mount, o: PageOpts = {}): Page {
  const p: Page = { ps, $: {}, T, w: 0, u: mount, n: o.root ?? document, o: [], q: [], s: [], err: o.err };
  // the templates the draw module carries (CONTRACT.md "Draw pass" 9): a build left them out of `T`
  if (DRAW) (globalThis as any).sn$T?.forEach((x: 1, i: number) => (T[i] ??= x));
  pass(p);
  // (what the draw pass drew and the paint pass did not adopt goes in this task: no frame shows it)
  if (DRAW) p.dz?.();
  if (!o.wire) frame(() => timeout(() => wire(p), 0, 'task'));
  else if (o.wire == 'now') wire(p);
  return p;
}

/** Ends the page: every effect stops, every cleanup runs; marks and scheduled passes after this do nothing. */
export function destroy(p: Page): void {
  p.x = 1;
  drop(p.o);
}
