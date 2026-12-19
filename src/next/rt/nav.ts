// The navigation chain of a page (main's src/links.ts and src/navigate.ts, phase 3): the rest module's, on pages with
// a `data-sn-on-sn-navigate` handler (`guards`) or same-page links (query-links.ts `same`). A navigation (a link, a
// handler's or app code's `navigate()`, `location.assign()`, Back and Forward) is first offered to the guards, every
// one of them: one that refuses (`$event.preventDefault()`) cancels it. Then a same-page link is the page's
// (query-links.ts); anything else is the swap's (swap.ts), else the browser's.
// Where the browser has the Navigation API with `sourceElement` (Chromium 135 on), its `navigate` event is the one
// source: the page's own listener, or the swap's, which asks the page first (`sn$c.t`), so each event is offered once.
// Where it does not, a plain click on a link is the intent (the page's handlers run first: they listen in the capture
// phase, this in the bubble phase) and `navigate()` asks the guards itself; Back and Forward cannot be refused then.
// Not asked: a reload, a form's navigation, a download, another target, a `#hash` in the page, a history write.
import type { Page } from './core.js';
import { href, navigate as load, replace } from './env.js';

export type Kind = 'push' | 'replace' | 'traverse';
/** What a guard and the same-page links see of a navigation (`$event` of `sn-navigate`: `to`, `from`, `kind`, `trigger`). */
export interface Intent { to: string; from: string; kind: Kind; trigger: Element | null }

/** What the chain reads of a `navigate` event. */
export interface NavEv extends Event {
  canIntercept: boolean; hashChange: boolean; downloadRequest: string | null; formData: FormData | null;
  navigationType: Kind | 'reload'; info?: { t?: Element | null }; sourceElement?: Element | null;
  destination: { url: string; sameDocument: boolean };
  intercept(o: object): void;
}

/** A page's chain: its guards (true: refused), and the same-page links' by a link or a call (`s`) and by an event (`e`). */
export interface Chain {
  g: Array<(i: Intent) => boolean>;
  /** done in the page (true), else the browser's */
  s?: (i: Intent) => boolean;
  /** the event taken (intercepted or cancelled: true) */
  e?: (e: NavEv, i: Intent) => boolean | void;
  /** the event offered to the page (true: taken or refused; the swap leaves it) */
  t(e: NavEv): boolean | void;
  /** app code's `navigate()` (api.ts) */
  n?: (u: string, o?: { replace?: boolean }) => void;
}

const g = globalThis as any;
type Nav = EventTarget & { navigate(u: string, o: object): { committed?: Promise<unknown>; finished?: Promise<unknown> } };

/** The Navigation API, where its `navigate` event says which element started it (`sourceElement`). */
export const api = (): Nav | undefined => (g.NavigateEvent && 'sourceElement' in g.NavigateEvent.prototype ? g.navigation : undefined);

/** A navigation whose guards were asked just now (a link to another site, typing's retry, the swap's own): its event asks none. */
export const ask = (to: string) => { g.sn$a = [to, Date.now()]; };
const asked = (to: string) => { const a = g.sn$a, y = a?.[0] == to && Date.now() - a[1] < 1000; if (y) g.sn$a = 0; return y; };

/** The browser's navigation to `to` (its promises reject when refused or replaced: expected). */
export const via = (N: Nav, to: string, kind: Kind, t?: Element | null) => {
  const r = N.navigate(to, { history: kind == 'replace' ? 'replace' : 'push', info: { t } });
  const none = () => {};
  r.committed?.catch(none);
  r.finished?.catch(none);
};

/** A plain click on a link, the URL it goes to; else nothing. */
const link = (e: MouseEvent): [Element, string] | void => {
  const a = (e.target as Element | null)?.closest?.('a[href],area[href]');
  if (!a || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || a.matches('[download],[target]:not([target=_self])')) return;
  try { return [a, new URL(a.getAttribute('href')!, href()).href]; } catch { /* not a URL */ }
};

/** The chain of page `pg`, made once: its click listener, its `navigate` listener, its `navigate()`. */
export function chain(pg: Page & { ch?: Chain; nv?: (u: string, o: { replace?: boolean } | undefined, t: Element | null) => void }): Chain {
  if (pg.ch) return pg.ch;
  const N = api(), n = pg.n, refuses = (i: Intent) => c.g.reduce((no, f) => f(i) || no, false);
  const c: Chain = (pg.ch = {
    g: [],
    t(e) {
      const k = e.navigationType, from = e.sourceElement, to = e.destination.url;
      if (e.hashChange || e.downloadRequest != null || e.formData || k == 'reload' || (e.destination.sameDocument && k != 'traverse')) return;
      if (from && (from.localName == 'form' || (from as HTMLButtonElement).form || from.matches('[download],[target]:not([target=_self])'))) return;
      const i: Intent = { to, from: href(), kind: k, trigger: from ?? e.info?.t ?? null };
      if (!asked(to) && e.cancelable && refuses(i)) return e.preventDefault(), true;
      // another site, `rel="external"`: the browser's; Back and Forward in the page: the popstate's
      if (e.canIntercept && k != 'traverse' && !from?.matches('[rel~=external]')) return c.e?.(e, i);
    },
  });
  const click = (e: MouseEvent) => {
    const l = link(e);
    if (!l) return;
    const [a, to] = l, i: Intent = { to, from: href(), kind: 'push', trigger: a };
    // with the API, its event is the intent; but WebKit fires none for another site: its click asks the guards
    if (N) { if (new URL(to).origin != location.origin) refuses(i) ? e.preventDefault() : ask(to); }
    else if (refuses(i) || (!a.matches('[rel~=external]') && c.s?.(i))) e.preventDefault();
  };
  n.addEventListener('click', click as EventListener);
  const on = (e: Event) => g.sn$N || c.t(e as NavEv);
  N?.addEventListener('navigate', on);
  g.sn$c = c;
  pg.o.push(() => {
    n.removeEventListener('click', click as EventListener);
    N?.removeEventListener('navigate', on);
    if (g.sn$c == c) g.sn$c = void 0;
  });
  // `navigate()` (fns.ts; app code's, api.ts: `sn$c.n`): with the API, the browser's navigation, whose event is the intent
  pg.nv = (u, o, t) => {
    const to = new URL(u, href()).href, kind = o?.replace ? 'replace' : 'push';
    if (N) return via(N, to, kind, t);
    const i: Intent = { to, from: href(), kind, trigger: t };
    if (!refuses(i) && !c.s?.(i)) (o?.replace ? replace : load)(to);
  };
  c.n = (u, o) => pg.nv!(u, o, null);
  return c;
}

/**
 * `data-sn-on-sn-navigate` on page `pg`: before a navigation goes, an `sn-navigate` event (not bubbling) to each
 * element marked `data-sn-navigate`, whose `$event` has the intent; one handler's `preventDefault()` refuses it.
 */
export function guards(pg: Page): void {
  chain(pg).g.push((i) => {
    let no = false;
    for (const el of pg.n.querySelectorAll('[data-sn-navigate]')) {
      const e = Object.assign(new Event('sn-navigate', { cancelable: true }), i);
      el.dispatchEvent(e);
      no ||= e.defaultPrevented;
    }
    return no;
  });
}
