// The focus when what holds it is replaced (main's row focus and refocus in src/runtime/app.ts `reconcile` and
// `toggle`): the page's `fo` hook (core.ts `Page`), which list.ts and if.ts call before nodes leave the document; set
// by `focus(pg)`, the rest module's. What it decides runs in a microtask, once the list or branch is rendered (the flush's).
//
// - A list's row that goes with the focus in it (a deleted item, an optimistic `remove()`, a new list): the focus is
//   never left on <body>. It goes to the same control (by its place among the row's focusable elements) of the row now
//   where it was (the next one), else of the last row; else that row's first; else the list's parent, given
//   `tabindex="-1"` when it takes no focus itself.
// - Same id, same control: when an if's branch swap removes the focused element, the element with its `id` in the new
//   branch takes focus. Nothing else moves focus. On a page with actions (`twins(pg)`), an action running on an element
//   of the old branch goes on as its twin's (main's `TWIN` part): busy while it runs, and the twin's triggers follow
//   the running one's concurrency.
import type { Page } from './core.js';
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

/** The hook of page `pg`, once (its lists and branches): `a` the anchor's start comment, a list's (`snl`) or an if's. */
export function focus(pg: Page): void {
  pg.fo ??= (a: any) => {
    const d = a.ownerDocument, f = d.activeElement, st = a.snl, box = a.parentNode, old = st?.r;
    // an if's branch: the focused element's twin by id takes the focus
    if (!st) return f?.id && micro(() => f.isConnected || d.getElementById(f.id)?.focus());
    if (!box.contains(f)) return;
    // the rows rendered: the row that held the focus went with it (`old`, the rows before; `st.r` now), and where it
    // was among the rows that stay, and which of its focusable elements had it
    micro(() => {
      if (f.isConnected) return;
      const rows = st.r, gone = old.filter((r: any) => !rows.includes(r)), r = gone.find((r: any) => range(r).some((x) => x.contains(f)));
      if (!r) return;
      const at = focusables(range(r)).indexOf(f), i = Math.min(r.x - gone.filter((x: any) => x.x < r.x).length, rows.length - 1);
      const fs = i < 0 ? [] : focusables(range(rows[i])), b = box as HTMLElement;
      (fs[at] ?? fs[0] ?? (b.matches(FOCUSABLE) || (b.tabIndex = -1), b)).focus();
    });
  };
}

/**
 * Same id, same control for actions (a page with actions, after `focus(pg)`; once): an action running on an element with
 * an id in an if's branch that goes (act.ts `sna`, `n` its runs) goes on as the state of the element with its id in the
 * new branch: busy while it runs; a toggle's second click queues behind the first, or is blocked, or kept as the
 * latest, by the twin's own concurrency. After the focus's move (a twin's controls disabled after it took the focus).
 */
export function twins(pg: Page): void {
  const fo = pg.fo! as Page['fo'] & { t?: 1 };
  if (fo.t) return;
  pg.fo = Object.assign((box: any) => {
    const held: any[] = [], e = box.sni?.e;
    if (!box.snl) for (let n: any = box.nextSibling; n && n != e; n = n.nextSibling) if (n.nodeType == 1) for (const x of [n, ...n.querySelectorAll('[id]')]) if (x.id && x.sna?.n) held.push(x.sna);
    fo!(box);
    if (held.length) micro(() => {
      const d = (box as any).ownerDocument;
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
  }, { t: 1 as const });
}
