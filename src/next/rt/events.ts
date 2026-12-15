// Events, the first-render part (docs/proposals/next-backend.md §1.6, §2.1): one delegated capture listener per event
// type at the page's root (main's `IR.ev`), and the marks that let it find an element's handlers later. Nothing here
// runs a handler: the dispatcher (handlers.ts) is set on the page by code the generator imports only for pages that
// have handlers, and finds them lazily, at the event, from these marks. That code is the rest module's (task 1.12):
// before it ran (`pg.h` absent), an event goes to `pg.eq` (split.ts queues it).
//
// An element with handlers (or a model) gets `on(el, id)` in its make function or the mount: its handler record id in
// the page's table (`pg.H`, handlers.ts) and the scope it was made in (`sns`: the page's, a state scope, a row's, a
// branch's). It runs in both passes (the same id and an equal scope) and for rows painted and not wired yet, so an
// event finds an element's handlers and scope whatever state its row is in.
import { C, type Page } from './core.js';

/** What events.ts and handlers.ts keep on a page. */
export interface Ev {
  /** the dispatcher (handlers.ts `handlers`); absent until the code that has the page's handlers ran */
  h?: (e: Event) => void;
  /** what an event meets before the dispatcher is there (split.ts: the queue of the rest module) */
  eq?: (e: Event) => void;
  /** the root listeners are registered */
  ev?: 1;
}

/** Marks `el` as holding handler record `h` of the page's table, in scope `s` (default: the current one). */
export function on(el: Node, h: number, s: any = C.s): void {
  const e = el as any;
  e.snh = h;
  e.sns = s;
}

/** The root listeners of page `pg`, one per event type (capture: `blur` and `focus` do not bubble), once per page. */
export function listen(pg: Page & Ev, types: string[]): void {
  if (pg.ev) return;
  pg.ev = 1;
  const f = (e: Event) => (pg.h ?? pg.eq)?.(e), n = pg.n;
  for (const t of types) {
    n.addEventListener(t, f, true);
    pg.o.push(() => n.removeEventListener(t, f, true));
  }
}
