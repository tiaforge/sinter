// Components with a script on the next back end (docs/components.md; main's src/components.ts, the same contract):
// sinter creates the script's object once per instance, on the instance's root, when the root is first rendered
// (painted or wired), and ends it when the root leaves the page. The markup is rendered by sinter; the script does
// browser work and writes the component's state. The compiler gives the root a `cmp` binding (`[class, props, state
// keys]`) and each `data-sn-ref` element one (`[the root's state, the ref's name]`); the generator writes both as
// `cmp(el, value, deps, writes?)`.
//
// The hooks run after the render that caused them, in a microtask (main ran them after its flush): `connected()` once
// the markup is rendered (refs set), `propsChanged()` once per render in which a prop is another value,
// `disconnected()` when the root left the page (its row, its branch, or the page). Imported only by pages with a
// component script, and by the base classes the build generates for them (`<Name>Component`).
import { C, bind, cleanup, mark, type Fn, type Page } from './core.js';
import { micro } from './env.js';
import { stateOf } from './scope.js';

declare const __SN_ER__: boolean | undefined;
/**
 * Whether the page's draw module runs a component's early renderer (CONTRACT.md "Draw pass" 13): the build defines
 * `__SN_ER__` for each page's first-render bundle (build/plugin.ts), false for a page whose draw runs none, so the
 * adoption goes from that page; unbundled (render(), dev) it is in, inert without the draw's mark (`snE`).
 */
const ER = typeof __SN_ER__ == 'undefined' || __SN_ER__;

/**
 * The base of a component's script. A component's script extends the class generated from its HTML
 * (`import { TaskRingComponent } from './task-ring.html'`), which extends this one with its types.
 * `this` is not an element: it is an object sinter creates per instance.
 */
export class Component<P = Record<string, unknown>, E = Record<string, unknown>, R = Record<string, Element | undefined>, S = Record<string, unknown>> {
  /** the props, live: read them when needed (`propsChanged()` runs when one changed) */
  declare readonly props: Readonly<P>;
  /** the component's `data-sn-state`: assigning a field renders that field, as a handler does */
  declare readonly state: S;
  /** elements of the component's markup with `data-sn-ref="name"`; one inside a template that is not rendered is undefined */
  declare readonly refs: Readonly<R>;
  /** the instance's root element */
  declare readonly root: HTMLElement;
  /**
   * whether the root was filled by the component's early renderer (`<name>.early.ts`, docs/components.md#early-renderers),
   * which the draw module ran with the same props: the instance keeps what is there
   */
  declare readonly early: boolean;
  /** dispatches a declared event (`data-sn-emits`) from the root: bubbling and cancelable, as `emit()` in markup */
  emit<K extends keyof E & string>(name: K, ...detail: undefined extends E[K] ? [E[K]?] : [E[K]]): boolean {
    return this.root.dispatchEvent(new CustomEvent(name, { detail: detail[0], bubbles: true, cancelable: true }));
  }
}

/** an instance: the script's object, its props, and 0 not connected yet, 1 connected, 2 a prop changed since */
interface Inst { o: any; p: Record<string, unknown>; c: 0 | 1 | 2 }
/** a page's instances by root, the roots whose script loads lazily (their latest props), the refs by root state */
interface Reg { i: Map<Element, Inst>; w: Map<Element, Record<string, unknown>>; r: WeakMap<object, Record<string, Element>>; q?: 1 }
const regs = new WeakMap<Page, Reg>();

const hook = (i: Inst, h: 'connected' | 'propsChanged' | 'disconnected') => {
  // a production build warns nothing: the error still reaches the console, or a broken script would leave its
  // component empty without a word (main's)
  try { i.o[h]?.(); } catch (e) { console.error(e); }
};

/** A page's instances: made at its first component, ended with the page. */
function reg(p: Page): Reg {
  let g = regs.get(p);
  if (!g) {
    regs.set(p, (g = { i: new Map(), w: new Map(), r: new WeakMap() }));
    const x = g;
    p.o.push(() => { for (const i of x.i.values()) if (i.c) hook(i, 'disconnected'); x.i.clear(); x.w.clear(); });
  }
  return g;
}

/** After the render: new instances connect, changed ones hear of it, those whose root left the page end; refs that left go. */
function settle(g: Reg): void {
  g.q = undefined;
  for (const [el, i] of g.i) {
    if (!el.isConnected) { g.i.delete(el); if (i.c) hook(i, 'disconnected'); continue; }
    const r = i.o.refs as Record<string, Element>;
    for (const k in r) if (!r[k]!.isConnected) delete r[k];
    if (!i.c) { i.c = 1; hook(i, 'connected'); } else if (i.c == 2) { i.c = 1; hook(i, 'propsChanged'); }
  }
}
const later = (g: Reg) => { if (!g.q) { g.q = 1; micro(() => settle(g)); } };

/**
 * A component's root (`f` gives `[class, props, state keys]`; the class may be a lazy script's loader, marked `l`)
 * or a ref (`f` gives `[the root's state, name]`), on element `el`. `w`: the root's state paths, in the order of its
 * keys: a script's write to `this.state.<key>` marks the path.
 */
export function cmp(el: Element, f: Fn, d: number[], w?: number[]): void {
  const p = C.p, g = reg(p);
  // (the branch or row it is in closing: the root may have left the page)
  cleanup(() => later(g));
  // (`n`: the runs of this pass; the wire pass's first evaluates again what the paint pass had, a prop's object anew)
  let n = 0;
  bind(d, ($) => {
    const again = ER && n++;
    const [a, b, keys] = f($) as [any, any, string[] | undefined];
    if (!keys) return void ((g.r.get(a) ?? (g.r.set(a, {}), g.r.get(a)!))[b] = el);
    later(g);
    const i = g.i.get(el);
    if (i) {
      // after the render: `propsChanged()` once, when a prop is another value
      if (i.c && Object.keys(b).some((k) => !Object.is(b[k], i.p[k]))) i.c = 2;
      i.p = b;
      return;
    }
    // a script that loads with lazy packages: the instance starts once it has loaded, with the props of that moment,
    // and connects at once; one whose root left the page meanwhile never starts
    if (a.l) {
      // (a prop changed while the script loads: what an early renderer built is not for the props it starts with)
      if (g.w.has(el)) return void (again && Object.keys(b).some((k) => !Object.is(b[k], g.w.get(el)![k])) && delete (el as any).snE, g.w.set(el, b));
      g.w.set(el, b);
      a().then((cls: any) => {
        const pr = g.w.get(el);
        if (!pr || !g.w.delete(el) || !el.isConnected || p.x) return;
        const n = make(p, g, el, cls, pr, keys, w, $);
        n.c = 1;
        hook(n, 'connected');
      }, (e: unknown) => { g.w.delete(el); a.u?.(e, el); });
      return;
    }
    make(p, g, el, a, b, keys, w, $);
  });
}

/** Whether the draw's early renderer filled root `el` (its mark, taken: once, for the instance that adopts the root). */
const adopt = (el: any): boolean => { const e = !!el.snE; delete el.snE; return e; };

/** The script's object for root `el`: its props, its state written through (each write marks its path), refs, root. */
function make(p: Page, g: Reg, el: Element, cls: any, b: Record<string, unknown>, keys: string[], w: number[] | undefined, $: any): Inst {
  let obj = stateOf(el) as Record<string, unknown> | undefined;
  if (!obj) obj = {};
  const state = {}, o = new cls(), x: Inst = { o, p: b, c: 0 }, s = obj;
  keys.forEach((k, j) => Object.defineProperty(state, k, { get: () => s[k], set: (v) => { s[k] = v; if (w?.[j] != null) mark(p, w[j]!, $); }, enumerable: true }));
  const refs = g.r.get(obj) ?? (g.r.set(obj, {}), g.r.get(obj)!);
  Object.defineProperties(o, { props: { get: () => x.p }, state: { value: state }, refs: { value: refs }, root: { value: el }, early: { value: ER ? adopt(el) : false } });
  g.i.set(el, x);
  return x;
}
