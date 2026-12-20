// `data-sn-if` / else and choice anchors (docs/proposals/next-backend.md §1.1, §1.2). See CONTRACT.md.
//
// An anchor is a start comment (`<!--sn 4-->` at the page level, `<!--sn-->` in a template) and its end, the first
// `<!--/sn-->` that closes no anchor nested in between; a branch's nodes are between them. In the paint pass the
// branch the condition picks is cloned (dom.ts `clone`), its make function run (writing values only) and inserted;
// in the wire pass the anchor's effect finds the painted branch between the comments, runs the same make function on
// those nodes under the branch's own owner (core.ts `under`), and re-renders when the condition changes: the old
// branch's owner is dropped (core.ts `drop`), its nodes removed. A throwing condition keeps the branch shown.
//
// What an anchor shows is kept on its start comment (`sni`): the end, the branch, its scope and owner, and whether it
// is wired. So a branch painted in one pass is found in the next, and a row painted twice (its item changed before it
// was wired) paints its branches again in place. A branch whose template the page's rest module has (no HTML in `T`
// yet, task 1.12) waits for it: the anchor keeps what it shows and asks for the module.
import { C, DRAW, KEEP, PROPS, bind, drop, under, type Fn, type Owner, type Page } from './core.js';
import { again, clone, endOf, put } from './dom.js';

interface Anchor {
  /** the end comment */
  e: Node;
  /** the branch shown: 0 none, else its template + 1 (`-1`: not rendered yet) */
  b: number;
  /** the branch's owner, its scope (a choice's: a child of the anchor's with the props) */
  o: Owner;
  s?: any;
  /** wired: its effect exists, and the branch shown was made (or found) in the wire pass */
  w?: 1;
  /** which side is shown, the same on every page (`KEEP`: 0 the `if`'s, 1 its `else`, a choice's case): what a swap hands over (swap.ts `handOver`) */
  k?: number;
}

/**
 * The anchor's state, made at its first call; in the wire pass its effect is made once. `pick` gives the template to
 * show (-1: none) and its scope. Another template than the one shown replaces it; the same one is kept: painted again
 * in place in the paint pass, found and wired in the wire pass, and once wired, run again when its scope is a new one
 * (a choice's new props).
 */
/** the side the last `pick` chose (`KEEP`: `Anchor.k`), set by `when` / `choice` as they pick (nothing to carry otherwise) */
let K: number;

function anchor(a: Node, f: Fn, d: number[], pick: (v: any, $: any) => [number, any], ch?: number[]): void {
  const p: Page & { wt?: Array<() => void>; nd?: () => void } = C.p, st: Anchor = ((a as any).sni ??= { e: endOf(a), b: -1, o: [] });
  if (st.w) return;
  const r = ($: any) => {
    const [t, s] = pick(f($), $), make = (n: Node) => (under(p, st.s, st.o, ($) => p.M?.[t]?.(n, $)), n);
    // a template the rest module has (split.ts): what is shown stays until it ran, then this runs again in the same
    // pass (a paint pass's wait is dropped once the wire pass ran: that one waits too)
    if (t >= 0 && p.T[t] == null) {
      const { s: s0, o } = C, w = p.w;
      return void ((p.wt ??= []).push(() => p.w == w && under(p, s0, o, r)), p.nd?.());
    }
    if (st.b != t + 1) {
      // the branch of a kept element the page before showed, the same side (swap.ts `handOver`): its nodes are this
      // branch's, made in this page's scope (once: a later change replaces it)
      const h = KEEP && (a as any).snk;
      if (KEEP) (a as any).snk = 0, st.k = K;
      if (h && t >= 0 && h == K + 1 && a.nextSibling != st.e) {
        st.b = t + 1;
        st.s = s;
        make(a.nextSibling!);
        return void (st.w ||= p.w as 1);
      }
      // an if's branch replaced: same id, same control (focus.ts)
      ch || p.fo?.(a);
      drop(st.o);
      // (not a drawn branch the paint pass is about to adopt, dom.ts `clone`)
      for (let n: any; (n = a.nextSibling) != st.e && !(DRAW && n.snd);) n.remove();
      st.b = t + 1;
      st.s = s;
      if (t >= 0) put(make(clone(t)), st.e);
    // (a wired choice whose props are the same values, nothing written inside them: its subtree stays as it is, props.ts)
    } else if (t >= 0 && !(PROPS && ch && C.sp?.(st.o, st.w && st.s.$pp, s.$pp, ch))) {
      // the same branch with a new scope (a choice's new props) goes on in the scope it has: once wired, its effects run
      // again; painted, now wired, the painted rows inside it were made in that scope
      st.s ? s != st.s && Object.assign(st.s, s) : (st.s = s);
      st.w ? s != st.s && again(st.o) : make(a.nextSibling!);
    }
    st.w ||= p.w as 1;
  };
  bind(d, r);
  if (p.w) C.o.push(st.o);
}

/**
 * `data-sn-if`: template `t` while `f` is truthy, else template `z` (`data-sn-else`, `Binding.z`) or nothing. `f` is
 * the condition (main's `fns` entry), `d` its dependency nodes. Branch content runs in the anchor's scope.
 */
export function when(anchor_: Node, t: number, f: Fn, d: number[], z?: number): void {
  anchor(anchor_, f, d, (v, $) => (KEEP && (K = +!v), [v ? t : z ?? -1, $]));
}

/**
 * Choice (`<sn-component use>`, `Binding.k` `ch`): `f` returns `[case, props]` or null; template `c[case]` renders,
 * its scope a child of the anchor's with the props under the case template's item name `n[case]` (`$p<t>`, `$sl<t>`)
 * and `$pp`, its internal index name `x[case]` (optional) 0 (main's `setRow`). A new case replaces the branch; the same case with new props keeps it and runs
 * its effects again (its bindings read the props).
 */
export function choice(anchor_: Node, c: number[], f: Fn, d: number[], n: string[] = [], x: string[] = [], D?: number[]): void {
  anchor(anchor_, f, d, (v, $) => {
    if (!v) return [-1, $];
    const k = v[0], s = Object.create($);
    s.$pp = s[n[k] ?? '$pp'] = v[1];
    if (x[k]) s[x[k]] = 0;
    if (KEEP) K = k;
    return [c[k]!, s];
  }, D);
}
