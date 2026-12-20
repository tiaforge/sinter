// The split's first-render part (docs/proposals/next-backend.md §2.1, §2.2; task 1.12): what a page whose code is split
// needs before its rest module runs. The rest module (the page's handlers, actions, models' readers, the templates only
// an interaction or an error opens, and the runtime they call) is a function of the page, `Rest`; it arrives later
// (`arrive`) and runs once the first render has settled (no resource of the page loading, after the frame that shows
// it), or at once when something needs it first: an event on an element with handlers, a branch whose template it has
// (if.ts), a failure. Until then, events on elements with handlers are queued (a form's `submit` and a click on a link
// with handlers are held: done after the replay unless a handler prevents them) and replayed in order when it has run;
// an event elsewhere is left alone (a plain link navigates as it would), except on a page with same-page links the
// rest module handles: a plain click on one is held and clicked again once it ran (`hold`), as main, whose navigation
// was there from its mount.
//
// In a build, the first-render script calls `split(page(…), src)`: the rest module is requested then (a script, low
// priority, after the page's own requests have started); it calls `sn$.r(rest)` as it loads. render() delivers it
// itself (`arrive`, `split: 'eager' | 'late'`).
import { under, type Page } from './core.js';
import { frame, navigate, timeout } from './env.js';
import { marks } from './events.js';

/** The rest module of a page: run once, in the page's context (its `tpl()` calls register on the page). */
export type Rest = (pg: Page) => void;

/** What split.ts keeps on a page. */
export interface Split {
  /** the rest module, once it arrived; whether it should run (settled, or needed); whether it ran */
  f?: Rest;
  g?: 1;
  d?: 1;
  /** the events that came before it ran, in order */
  q: Event[];
}

type Pg = Page & {
  sp?: Split;
  /** the dispatcher (handlers.ts), set by the rest module; `eq`: what events.ts calls before it (here: the queue) */
  h?: (e: Event) => void;
  eq?: (e: Event) => void;
  /** asks for the rest module now (if.ts: a branch whose template it has; res.ts: a failure) */
  nd?: () => void;
  /** what waits for the rest module (if.ts: anchors whose template it has), run after it */
  wt?: Array<() => void>;
  rs?: Record<string, { meta: { loading: boolean } }>;
};

/** Runs the rest module if it arrived and should run, once: then what waited for it, then the queued events. */
function run(pg: Pg): void {
  const s = pg.sp!, f = s.f;
  if (!f || !s.g || s.d || pg.x) return;
  s.d = 1;
  under(pg, pg.$, pg.o, () => f(pg));
  for (const w of pg.wt?.splice(0) ?? []) w();
  for (const e of s.q.splice(0) as Held[]) {
    pg.h?.(e);
    const t = e.sf;
    if (t) t.href != null ? navigate(t.href) : t.submit();
  }
}

/** A queued event whose default was held: the link to follow or the form to send after it is replayed. */
type Held = Event & { sf?: any };

/** Whether a resource of the page is loading (the first render has not settled). */
const busy = (pg: Pg) => Object.values(pg.rs ?? {}).some((r) => r.meta.loading);

/**
 * The page's split: events on elements with handlers queue until its rest module ran; `src`, the rest module's URL
 * (a build), is requested now at low priority. Returns the page.
 */
export function split(pg: Pg, src?: string | number | null): Pg {
  const s: Split = (pg.sp = { q: [] }), go = () => { s.g = 1; run(pg); };
  pg.nd = go;
  pg.eq = (e) => {
    let el = e.target as any;
    if (el?.nodeType != 1) el = el?.parentElement;
    marks(el);
    for (let x = el; x; x = x.parentElement) if (x.snh != null) {
      // what cannot wait for the handler: a form sent, a link with handlers followed (a plain click: one with a
      // modifier key opens elsewhere) are held, and done after the replay unless the handler prevents them
      const a = e.type == 'click' && !(e as MouseEvent).button && !['ctrl', 'meta', 'shift', 'alt'].some((k) => (e as any)[k + 'Key']) && el.closest('a[href]:not([target]),a[href][target=_self]');
      if (e.type == 'submit' || a?.snh != null) {
        e.preventDefault();
        (e as Held).sf = a || e.target;
        e.preventDefault = () => { (e as Held).sf = null; };
      }
      // the control's value now: the replay reads each event's (typed, Enter, typed again), not the last (model.ts `read`)
      (e as any).snv ??= (e.target as any).value;
      s.q.push(e);
      return pg.nd!();
    }
  };
  // settled: checked each frame; then it runs in a task after that frame (its paint is not held up)
  const settle = () => { if (!s.d && !pg.x) busy(pg) ? frame(settle) : timeout(go, 0, 'task'); };
  frame(settle);
  if (src) {
    ((globalThis as any).sn$ ??= {}).r = (f: Rest) => arrive(pg, f);
    // (the page's `<template id="sn-r">` script, cloned: no script URL from a string, Trusted Types hold)
    document.head.append(document.importNode((document.getElementById('sn-r') as HTMLTemplateElement).content.firstChild!));
  }
  return pg;
}

/** The rest module arrived: it runs now if it should (`now`: it should, render()'s `split: 'eager'`), else when it should. */
export function arrive(pg: Pg, f: Rest, now?: boolean): void {
  pg.sp!.f = f;
  if (now) pg.sp!.g = 1;
  run(pg);
}

/**
 * Link clicks held until the rest module ran: a click listener (document, bubble phase) for the links `ok` takes. A
 * click the page held already (a link with handlers, above: its default prevented) or one the browser keeps (a
 * modifier key, another button, a `target`) is left alone. A held click asks for the rest module now; once it ran, each
 * link held is clicked again, in order, each in a task, so it goes as any later click would (a `download` or
 * `rel="external"` link: the browser's then). One call per page: a page that holds links of more than one kind (swaps'
 * links, later) gives one `ok` that takes each.
 */
export function links(pg: Pg, ok: (a: HTMLAnchorElement) => unknown): Pg {
  const s = pg.sp!, c = (e: MouseEvent) => {
    // (the test `eq` makes, written alike: gzip shares it; no `button` test: another button fires no `click`)
    const a = (e.target as Element).closest?.('a[href]:not([target]),a[href][target=_self]') as HTMLAnchorElement | null;
    if (!s.d && !pg.x && a && !e.defaultPrevented && !['ctrl', 'meta', 'shift', 'alt'].some((k) => (e as any)[k + 'Key']) && ok(a)) {
      e.preventDefault();
      // (in a task: the rest module may run within this click, where a link's own click() does nothing)
      (pg.wt ??= []).push(() => timeout(() => a.click()));
      pg.nd!();
    }
  };
  // (kept: once the rest module ran, or the page ended (a swap), it holds nothing; a removal cost RealWorld's home
  // page the bytes its cap has left)
  document.addEventListener('click', c);
  return pg;
}

/**
 * A page with same-page links (query-links.ts, the rest module's): until the rest module ran, a plain click on a link to
 * this page's path with another query is held (`links`), not a page load, and followed in the page once it ran
 * (e2e/links, Chromium at 4x CPU, a click at the first paint: 13 page loads in 20 without it; main installed its
 * navigation in its mount). The link as the browser resolved it, against the page's URL (another origin with the same
 * path: held, then the browser's). Returns the page.
 */
export const hold = (pg: Pg): Pg => links(pg, (a) => a.pathname == location.pathname && a.search != location.search);
