// The code a handler, an action's `then` / `catch` and a resource's `then` run (docs/proposals/next-backend.md §1.6;
// size lever 3): `exec` (a child scope with `$el`, `$f`, then the marks), the store functions (`fns`), the event whose
// handlers run (`as`, url.ts `U.e`), the work the page waits for (`B`), and a resource's `then` (`after`). Apart from
// handlers.ts (the dispatcher, key filters, debounce) and act.ts so that a page whose first render runs a resource's
// `then` keeps those two in its rest module (task 1.12): this module is all the first render needs of them.
import { C, mark, type Fn, type Page } from './core.js';
import { href, navigate as go, replace } from './env.js';
import type { Rec, Pg } from './handlers.js';
import type { Res, ResExt } from './res.js';
import { U } from './url.js';

/** Work the page waits for (debounced runs, queued actions): render()'s settle counts it; `s`: `run()` submits a form (its
 * `submit` is not the user's event). */
export const B = { n: 0, s: 0 };

/** Runs `f` with `u` as the event whose handlers run (url.ts `U.e`), then restores the one before. */
export function as(u: Event | null, f: () => void): void {
  const w = U.e;
  U.e = u;
  try { f(); } finally { U.e = w; }
}

/** The element `id` names in the page (without a selector: any id works). */
const byId = (pg: Page, id: string, s = '[id]') => [...pg.n.querySelectorAll(s)].find((d) => d.id === id) as any;

/** The element's handler records. */
export const recs = (pg: Pg, el: any): Rec[] | undefined => (el.snh != null ? pg.H?.[el.snh] : void 0);

/**
 * The store functions a handler's code calls (`$.$f.<name>`), for element `el` (null: a resource's `then`), with the
 * page's other ones (`pg.fx`).
 */
export const fns = (pg: Pg, el: Element | null) => ({
  // (the swap's navigation is phase 3's: the browser goes)
  navigate: (u: string, o?: { replace?: boolean }) => { const to = new URL(u, href()).href; o?.replace ? replace(to) : go(to); },
  openDialog: (id: string) => { const d = byId(pg, id, 'dialog'); if (d && !d.open) d.showModal(); },
  closeDialog: (id?: string) => (id ? byId(pg, id, 'dialog') : el?.closest('dialog'))?.close(),
  closePopover: (id?: string) => (id ? byId(pg, id, '[popover]') : el?.closest('[popover]'))?.hidePopover(),
  refresh: (...n: string[]) => { for (const x of n) pg.rs?.[x]?.load(); },
  page: (n: string, t: unknown) => pg.rs?.[n]?.p?.(t),
  // `emit()` in markup `k` components deep: marked with its level (compile.ts `callerEmit`)
  emitAt: (k: number) => (n: string, detail?: unknown) => el?.dispatchEvent(Object.assign(new CustomEvent(n, { detail, bubbles: true, cancelable: true }), { snAt: k })),
  // the element's action, as if its trigger fired (a form is submitted); disabled or inert: nothing
  run: (id: string): void => {
    // (a resource's `then` before the rest module ran, task 1.12: once it has)
    if (!pg.H) return void ((pg as Pg & { wt?: Array<() => void> }).wt ??= []).push(() => fns(pg, el).run(id)), (pg as { nd?: () => void }).nd?.();
    const t = byId(pg, id), a = t && recs(pg, t)?.find((r) => r.a)?.a;
    if (!a || t.matches(':disabled') || t.closest('[inert]')) return;
    if (t.localName != 'form') return a(pg, t, t.sns, null);
    B.s = 1;
    try { t.requestSubmit(); } finally { B.s = 0; }
  },
  ...pg.fx,
});

/**
 * Runs code `f` for element `el` in a child of scope `s` with `$el`, `$f` and `x` (`$event`, `$result`, `$error`), then
 * marks the paths `w` it may have written. A throw is the page's error (`pg.err`); the marks still go.
 */
export function exec(pg: Pg, f: Fn, s: any, w: number[] | undefined, el: Element | null, x?: object): void {
  const c = Object.assign(Object.create(s), { $el: el, $f: fns(pg, el) }, x);
  try { f(c); } catch (e) { pg.err?.(e); }
  for (const n of w ?? []) mark(pg, n, c);
}


/**
 * A resource's `then` (`ResourceDef.then`), an extension named `after` (an export `then` would make the module a
 * thenable: `await import()` of it would never settle): `f` runs after each load that stored a response, in the
 * scope the resource was made in, with `$result` the data that load stored (a page of a paginated one), then marks
 * the paths `w` it writes. No user event causes a load: its `$url` writes replace. Not for data a cache showed.
 */
export const after = (f: Fn, w?: number[]): ResExt => (r: Res, pg) => {
  const s = C.s ?? pg.$;
  r.ok.push((_, d) => { if (d !== void 0) as(null, () => exec(pg, f, s, w, null, { $result: d })); });
};
