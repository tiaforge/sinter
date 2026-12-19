// `data-sn-transition` (phase 3; main's src/transition.ts and src/vt-types.ts): the same thing on two pages morphs from
// one into the other across a navigation. Only the pair is named, at the last moment: the element of the followed link's
// row on the page left (`pageswap`), the element with the same name on the next one (`pagereveal`); going back, the one
// named element of a detail page. The generator binds the name to `data-sn-vt`; the name pending for the next page is
// in sessionStorage (`sn:vt`, with the time). `transition(pg)` is the rest module's, for page loads (and their view
// transition types); a swap names the pair itself (swap.ts, with these helpers), as its rest module comes later.
import type { Page } from './core.js';
import { env, href, listen, now, session } from './env.js';

/** sessionStorage: the name pending for the next page; older than PENDING_MAX, ignored */
export const KEY = 'sn:vt', PENDING_MAX = 1e4, ATTR = 'data-sn-vt';

/** A `<custom-ident>` for any name, the same on both pages. */
export const ident = (v: string) => {
  let h = 2166136261;
  for (let i = 0; i < v.length; i++) h = Math.imul(h ^ v.charCodeAt(i), 16777619);
  return 'sn-' + (h >>> 0).toString(36);
};

/** Less motion asked for: nothing is named (the page's own fade is its CSS's). */
export const still = () => (env.reducedMotion ? env.reducedMotion() : !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

interface VT { finished: Promise<unknown>; ready?: Promise<unknown>; updateCallbackDone?: Promise<unknown>; types?: Set<string> }
const none = () => {};

/** Names `el` `v` for transition `vt` (and the class the app's CSS styles every morph by), until it finishes. */
export const name = (el: HTMLElement, v: string, vt: VT) => {
  el.style.viewTransitionName = ident(v);
  el.style.setProperty('view-transition-class', 'sn-transition');
  const off = () => { el.style.viewTransitionName = ''; el.style.removeProperty('view-transition-class'); };
  vt.finished.then(off, off);
  // an aborted transition rejects these too: reported as unhandled once a script holds the transition
  vt.ready?.catch(none);
  vt.updateCallbackDone?.catch(none);
};

/** The named elements under `n`. */
export const named = (n: ParentNode) => [...n.querySelectorAll(`[${ATTR}]`)] as HTMLElement[];

/**
 * The page left: the element to name for a navigation to `to` of kind `kind` that `last` started (a followed link: the
 * named element it is in or holds, else the one of its row; Back or Forward: a page's one named element), and the
 * pending name stored (or removed).
 */
export function leave(n: ParentNode, last: Element | null | undefined, to: string | undefined, kind: string | undefined, vt: VT): void {
  const els = named(n), a = last?.closest('a[href]');
  let el: HTMLElement | undefined;
  if (a && to == new URL(a.getAttribute('href')!, href()).href) el = els.find((x) => x.contains(a) || a.contains(x)) ?? ofRow(a, els);
  else if (kind == 'traverse' && els.length == 1) el = els[0];
  const v = still() ? null : el?.getAttribute(ATTR);
  try { v ? session()?.setItem(KEY, JSON.stringify({ v, t: now() })) : session()?.removeItem(KEY); } catch { /* none */ }
  if (el && v) name(el, v, vt);
}

/** The name pending for this page (read once: removed), unless too old or less motion is asked for. */
export const pending = (keep?: 1): string | undefined => {
  try {
    const s = session(), e = JSON.parse(s?.getItem(KEY) ?? 'null');
    keep || s?.removeItem(KEY);
    if (e && now() - e.t <= PENDING_MAX && !still()) return e.v;
  } catch { /* none */ }
};

/** The next page: its element of the pending name, named. */
export function arrive(n: ParentNode, vt: VT | null | undefined): void {
  const v = pending(), el = v ? named(n).find((x) => x.getAttribute(ATTR) == v) : undefined;
  if (vt && el) name(el, v!, vt);
}

/** The named element of `a`'s row: the first ancestor of `a` that holds any, if it holds exactly one (not past a link elsewhere). */
const ofRow = (a: Element, els: HTMLElement[]) => {
  const h = a.getAttribute('href');
  for (let p = a.parentElement; p; p = p.parentElement) {
    if ([...p.querySelectorAll('a[href]')].some((x) => x.getAttribute('href') != h)) return;
    const inside = els.filter((x) => p.contains(x));
    if (inside.length) return inside.length == 1 ? inside[0] : undefined;
  }
};

/** The types of a view transition for a navigation: `sn-push`, `sn-replace` or `sn-traverse`, and a traversal's direction. */
export const vtTypes = (kind: string, from?: number, to?: number) =>
  ['sn-' + kind, ...(kind == 'traverse' && from != null && to != null && from != to ? [to < from ? 'sn-back' : 'sn-forward'] : [])];

interface Activation { navigationType: string; from?: { index: number } | null; entry?: { index: number; url?: string } | null }
type Ev = Event & { viewTransition?: VT | null; activation?: Activation | null };

/** Page loads on page `pg`: the pair named on `pageswap` and `pagereveal`, and sinter's types on their transitions. Once. */
export function transition(pg: Page & { vt?: 1 }): void {
  if (pg.vt) return;
  pg.vt = 1;
  const n = pg.n, N = (globalThis as { navigation?: { activation?: Activation | null; currentEntry?: { index: number } } }).navigation;
  // what started a navigation: the element clicked (a link, or a link inside it)
  let last: Element | null = null;
  const click = (e: Event) => { last = e.target as Element; };
  n.addEventListener('click', click, true);
  const types = (e: Ev, a?: Activation | null) => {
    const t = e.viewTransition?.types;
    if (t && a) for (const x of vtTypes(a.navigationType, a.from?.index, a.entry?.index)) t.add(x);
  };
  pg.o.push(
    () => n.removeEventListener('click', click, true),
    listen('pageswap', (ev) => {
      const e = ev as Ev, a = e.activation;
      // (the page left is the current entry; `activation` is a platform object: its fields, not a copy)
      types(e, a && { navigationType: a.navigationType, entry: a.entry, from: N?.currentEntry });
      if (e.viewTransition) leave(n, last, a?.entry?.url, a?.navigationType, e.viewTransition);
      last = null;
    }),
    listen('pagereveal', (ev) => {
      types(ev as Ev, N?.activation);
      arrive(n, (ev as Ev).viewTransition);
    }),
  );
}
