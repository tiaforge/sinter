// Events, the first-render part (docs/proposals/next-backend.md §1.6, §2.1): one delegated capture listener per event
// type at the page's root (main's `IR.ev`), and the marks that let it find an element's handlers later. Nothing here
// runs a handler: the dispatcher (handlers.ts) is set on the page by code the generator imports only for pages that
// have handlers, and finds them lazily, at the event, from these marks. That code is the rest module's (task 1.12):
// before it ran (`pg.h` absent), an event goes to `pg.eq` (split.ts queues it).
//
// An element with handlers (or a model) gets `on(el, id)` in its make function or the mount: its handler record id in
// the page's table (`pg.H`, handlers.ts) and the scope it was made in (`sns`: the page's, a state scope, a row's, a
// branch's). It runs in both passes (the same id and an equal scope) and for rows painted and not wired yet, so an
// event finds an element's handlers and scope whatever state its row is in. A row of row code (list.ts) runs its
// `on()` calls lazily: its elements carry `RH` (the row) and `marks(el)` runs them at the first event that reaches the
// row (the dispatcher, `run()`, split.ts's queue), so a row costs one property, not one per element with handlers.
import { C, DRAW, type Page } from './core.js';
import { micro } from './env.js';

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

/**
 * On each element of a row of row code with handlers (list.ts `RowCode.h`): the row, until an event's walk meets it.
 * Its `h` runs then (`on()` for the row's elements with handlers), not when the row is made.
 */
export const RH = Symbol();

/** Runs `h` of each row around `el` (`RH`) that no event reached before: its elements' handler marks. */
export function marks(el: any): void {
  for (let r; el; el = el.parentElement) if ((r = el[RH])) { el[RH] = 0; r.h(r.f, r.s); }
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
  // the events the draw pass queued (CONTRACT.md "Draw pass" 6): its listener goes; each is passed on once the mount
  // and `split()` ran (an element with handlers: queued for the rest module, replayed after it)
  const g = globalThis as any, E = DRAW && g.sn$e;
  if (E) {
    g.sn$e = 0;
    for (const t of ['click', ...types]) document.removeEventListener(t, E.f, true);
    // a control changed before the runtime: its value stays until the event's replay reads it (model.ts `write`)
    for (const e of E) if (e.type == 'input' || e.type == 'change') e.target.snt = 1;
    micro(() => { for (const e of E) f(e); });
  }
}
