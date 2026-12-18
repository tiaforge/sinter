// The focus when what holds it is replaced (main's row focus and refocus in src/runtime/app.ts `reconcile` and
// `toggle`): core.ts's `C.fo` hook, which list.ts and if.ts call before nodes leave the document; set by `focus()`,
// the rest module's. What it decides runs in a microtask, once the list or branch is rendered (the flush's).
//
// - A list's row that goes with the focus in it (a deleted item, an optimistic `remove()`, a new list): the focus is
//   never left on <body>. It goes to the same control (by its place among the row's focusable elements) of the row now
//   where it was (the next one), else of the last row; else that row's first; else the list's parent, given
//   `tabindex="-1"` when it takes no focus itself.
// - Same id, same control: when an if's branch swap removes the focused element, the element with its `id` in the new
//   branch takes focus. Nothing else moves focus. An action running on an element of the old branch goes on as its
//   twin's (main's `TWIN` part): busy while it runs, and the twin's triggers follow the running one's concurrency.
import { C } from './core.js';
import { micro } from './env.js';

/** what takes the focus by itself */
const FOCUSABLE = 'a[href],button,input,select,textarea,summary,[tabindex],[contenteditable]';

/** the nodes of list.ts row `r`, first to last */
const range = (r: { f: Node; z: Node }) => { let f = r.f; const a = [f]; while (f != r.z && (f = f.nextSibling!)) a.push(f); return a; };

/** the elements of nodes `ns` that can take the focus now (not disabled, in a disabled fieldset, hidden or inert), in order */
const focusables = (ns: Node[]) => ns.flatMap((n) => (n.nodeType == 1 ? [n as Element, ...(n as Element).querySelectorAll(FOCUSABLE)] : []))
  .filter((e) => e.matches(FOCUSABLE) && !e.closest(':disabled,[hidden],[inert]')) as HTMLElement[];

/** whether `t` is between the comments `a` and `e` */
const inside = (a: Node, e: Node, t: Node) => { for (let n = a.nextSibling; n && n != e; n = n.nextSibling) if (n.contains(t)) return true; };

/** The hook, once (global: every page's lists and branches). */
export function focus(): void {
  C.fo ??= (box, gone, st) => {
    const d = (box as any).ownerDocument, f = d.activeElement;
    if (!gone) {
      // an action running on an element with an id in the branch that goes (act.ts `sna`, `n` its runs)
      const held: any[] = [], e = (box as any).sni.e;
      for (let n: any = box.nextSibling; n && n != e; n = n.nextSibling) if (n.nodeType == 1) for (const x of [n, ...n.querySelectorAll('[id]')]) if (x.id && x.sna?.n) held.push(x.sna);
      return (f?.id || held.length) && micro(() => {
        if (f?.id && !f.isConnected) d.getElementById(f.id)?.focus();
        // same id, same control: the action goes on as the state of the element with its id in the new branch (busy
        // while it runs; a toggle's second click queues behind the first, or is blocked, or kept as the latest, by the
        // twin's own concurrency)
        for (const st of held) {
          const t = d.getElementById(st.e.id);
          if (!t || t.sna || st.e.isConnected || !inside(box, e, t)) continue;
          t.sna = st;
          st.e = t;
          t.setAttribute('aria-busy', 'true');
          // a blocked form's controls stay disabled on its twin until the request ends
          if (st.off) for (const x of (st.off = [...t.elements ?? []].filter((x: any) => !x.disabled))) x.disabled = true;
        }
      });
    }
    if (!box.contains(f)) return;
    // where the row was among the rows that stay, and which of its focusable elements had it
    let g = 0;
    for (const r of gone.values()) {
      const ns = range(r);
      if (ns.some((x) => x.contains(f))) {
        const lost = r.x - g, at = focusables(ns).indexOf(f);
        return micro(() => {
          if (f.isConnected) return;
          const rows = st!.r, i = Math.min(lost, rows.length - 1), fs = i < 0 ? [] : focusables(range(rows[i])), b = box as HTMLElement;
          (fs[at] ?? fs[0] ?? (b.matches(FOCUSABLE) || (b.tabIndex = -1), b)).focus();
        });
      }
      g++;
    }
  };
}
