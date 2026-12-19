// The store functions a handler's code calls (`$.$f.navigate(…)`, docs/proposals/next-backend.md §1.6), and the work
// the page waits for (`B`): apart from exec.ts so that a first render whose resource `then` calls none (exec.ts
// `afterOwn`) has none of it (size lever 3).
import type { Page } from './core.js';
import { href, navigate as go, replace } from './env.js';
import { marks } from './events.js';
import type { Rec, Pg } from './handlers.js';

declare const __SN_DEV__: boolean | undefined;
/** the dev module's hooks are in (core.ts `DEV`: false in a build) */
const DEV = typeof __SN_DEV__ == 'undefined' || __SN_DEV__;

/** Work the page waits for (debounced runs, queued actions): render()'s settle counts it; `s`: `run()` submits a form (its
 * `submit` is not the user's event). */
export const B = { n: 0, s: 0 };

/** The element `id` names in the page (without a selector: any id works). */
const byId = (pg: Page, id: string, s = '[id]') => [...pg.n.querySelectorAll(s)].find((d) => d.id === id) as any;

/** The element's handler records (the rows of row code around it marked first: events.ts `marks`). */
export const recs = (pg: Pg, el: any): Rec[] | undefined => (marks(el), el.snh != null ? pg.H?.[el.snh] : void 0);

/**
 * The store functions a handler's code calls (`$.$f.<name>`), for element `el` (null: a resource's `then`), with the
 * page's other ones (`pg.fx`).
 */
export const fns = (pg: Pg, el: Element | null) => ({
  // (on a page with the navigation chain, nav.ts's: the element is its trigger; else the browser goes, or the swap)
  navigate: (u: string, o?: { replace?: boolean }) => { const to = new URL(u, href()).href; pg.nv ? pg.nv(to, o, el) : o?.replace ? replace(to) : go(to); },
  openDialog: (id: string) => { const d = byId(pg, id, 'dialog'); if (d && !d.open) d.showModal(); },
  closeDialog: (id?: string) => (id ? byId(pg, id, 'dialog') : el?.closest('dialog'))?.close(),
  closePopover: (id?: string) => (id ? byId(pg, id, '[popover]') : el?.closest('[popover]'))?.hidePopover(),
  // (a resource a stream feeds: its refresh shares the stream's round in this task, sync.ts `rq`)
  refresh: (...n: string[]) => { for (const x of n) { const r: any = pg.rs?.[x]; (r?.rq ?? r?.load)?.(); } },
  page: (n: string, t: unknown) => pg.rs?.[n]?.p?.(t),
  // `emit()` in markup `k` components deep: marked with its level (compile.ts `callerEmit`)
  emitAt: (k: number) => (n: string, detail?: unknown) => el?.dispatchEvent(Object.assign(new CustomEvent(n, { detail, bubbles: true, cancelable: true }), { snAt: k })),
  // the element's action, as if its trigger fired (a form is submitted); disabled or inert: nothing
  run: (id: string): void => {
    // (a resource's `then` before the rest module ran, task 1.12: once it has)
    if (!pg.H) return void ((pg as Pg & { wt?: Array<() => void> }).wt ??= []).push(() => fns(pg, el).run(id)), (pg as { nd?: () => void }).nd?.();
    const t = byId(pg, id), a = t && recs(pg, t)?.find((r) => r.a)?.a;
    if (DEV && !a) pg.dv?.w(20, id);
    if (!a || t.matches(':disabled') || t.closest('[inert]')) return;
    if (t.localName != 'form') return a(pg, t, t.sns, null);
    B.s = 1;
    try { t.requestSubmit(); } finally { B.s = 0; }
  },
  ...pg.fx,
});
