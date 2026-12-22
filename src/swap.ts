// Swaps (`sinter({ swap: true })`, docs/proposals/swap-navigation.md): a navigation to another page of the
// app fetches that page's HTML (the request a load sends; nothing changes on the server) and swaps its body
// in, keeping the elements both pages name with `data-sn-permanent`; the new page's code mounts in the
// same step. This is the stub every page that swaps carries: it decides, intercepts the browser's
// `navigate` event, and loads the rest (swap-run.ts) after the page's `load`, or as soon as the pointer or the focus
// moves. What the next page needs (its HTML, its files, its data) is requested on the way to the click (swap-run.ts
// `intent`, prefetch.ts) and, what is not yet, at once as the navigation starts. Where the browser has no
// Navigation API, or one without `sourceElement` (Chromium 102 to 134, links.ts), it does nothing: every navigation
// stays a page load.
import { INFO, RANK, api, ask, asked, chain } from './links.js';
import type { Plan } from './swap-run.js';
import type { App, Feature, Intent } from './runtime/app.js';
import { segments, segsMatch } from './runtime/url.js';

/** one page of the build's list (swap-build.ts): the paths it answers at, the names it keeps; `o`: `data-sn-prefetch="off"`, not fetched before the click */
export interface SwapPage { m: string[]; k?: string[]; o?: 1 }

/** what the stub and the rest share, once per document (an app goes at each swap, this stays) */
export interface SwapState {
  list: SwapPage[];
  /** the path the body shows: a traversal within it is the page's own (`$url` history) */
  shown: string;
  /** the names the page shown keeps (its page module's `kept`) */
  kept: string[];
  /** the navigation in progress: a newer one aborts it */
  busy: AbortController | null;
  /** each entry's scroll position, by its key */
  y: Map<string, number>;
  /** a URL the swap could not take: the load that follows is the browser's */
  skip: string | null;
  /** the stylesheets the page's HTML brought (not those added at run time) */
  sheets: Set<Element>;
  /** the live region that announces each page's title */
  live?: HTMLElement;
  /** the index of the entry the navigation in progress leaves (a traversal's direction) */
  at?: number;
  /** the swap in progress (a newer one replaces it; cleared when it commits) */
  run?: object;
  /** a swap a history write aborted before the URL committed: the navigation to `to` again takes it on */
  held?: { to: string; c: AbortController; p: Promise<Prepared> };
  /** a page with nothing to run is shown (swapped in, no app mounted): Back and Forward load their entry */
  bare?: boolean;
  /** the HTML of a page a link is about to lead to: its URL (no fragment), when, the writes before it, what aborts it; once the link is pressed, the page read (`plan`) */
  doc?: { u: string; t: number; w: number; c: AbortController; p: Promise<[Response, string]>; plan?: Promise<Plan | false | null> };
}

/** what the stub reads of a `navigate` event */
export interface NavigateLike extends Event {
  cancelable: boolean; signal: AbortSignal;
  destination: { url: string; key: string; index: number };
  intercept(o: { handler(): Promise<void>; precommitHandler?(): Promise<void>; scroll?: 'manual'; focusReset?: 'manual' | 'after-transition' }): void;
}

/** what the rest gives back: the commit, which needs no network; false: a load instead; null: a newer navigation has the page */
export type Prepared = false | null | (() => Promise<void>);

const STATE = Symbol.for('sinter.swap');
export const KEPT = 'data-sn-permanent';
type Nav = EventTarget & { currentEntry: { key: string; index: number } | null };
const nav = () => (globalThis as { navigation?: Nav }).navigation;
/** the current entry's key */
export const entry = () => nav()?.currentEntry?.key ?? '';
/** records the page's position on the current entry */
export const track = (s: SwapState) => { s.y.set(entry(), scrollY); };

/** the page of the list that answers at `path` (a pattern's `:name` is one segment) */
export const pageAt = (list: SwapPage[], path: string) => { const h = segments(path); return list.find((p) => p.m.some((m) => segsMatch(segments(m), h))); };

/** no swap is under way: what a link would need is fetched ahead */
export const free = (s: SwapState) => !s.run || !!s.busy?.signal.aborted;

/** a traversal that loads its page (a reload of the entry): marked for the page that loads (cache.ts reads it once) */
export const back = () => { try { sessionStorage.setItem('sn:back', location.href); } catch { /* no storage: a plain load */ } };

/** the rest of the swap; tried again after a failure (offline) */
let run: Promise<typeof import('./swap-run.js')> | undefined;
const rest = () => (run ??= import('./swap-run.js').catch((e) => { run = undefined; throw e; }));

function state(list: SwapPage[], ahead: boolean): SwapState {
  const g = globalThis as Record<symbol, SwapState | undefined>;
  if (g[STATE]) return g[STATE]!;
  const s: SwapState = (g[STATE] = {
    list, shown: location.pathname, kept: pageAt(list, location.pathname)?.k ?? [], busy: null, y: new Map(), skip: null,
    // Vite's dev styles come from modules, not from the page
    sheets: new Set(document.head.querySelectorAll('link[rel~=stylesheet],style:not([data-vite-dev-id])')),
  });
  // a page with nothing to run, swapped in, has no app to take Back and Forward: each loads its entry
  nav()!.addEventListener('navigate', (ev) => {
    const e = ev as NavigateLike & { navigationType: string; canIntercept: boolean };
    // (marked as Back or Forward for the page that loads: its resources come back as they were left, cache.ts)
    if (s.bare && e.canIntercept && e.navigationType == 'traverse') e.intercept({ async handler() { back(); location.reload(); } });
  });
  // the rest, once the page is done loading: nothing of the page waits behind it; or sooner, at the first sign of a link
  // (then the files of the pages its links lead to)
  const idle = () => setTimeout(() => rest().then((m) => { if (ahead) m.around(s); }).catch(() => {}), IDLE);
  document.readyState == 'complete' ? idle() : addEventListener('load', idle, { once: true });
  if (ahead) for (const t of ['pointerover', 'pointerdown', 'pointercancel', 'focusin']) document.addEventListener(t, (e) => { rest().then((m) => m.intent(s, e)).catch(() => {}); }, { passive: true });
  // per-page app code listens for `sn-page`: after each mount, the first one included
  queueMicrotask(() => document.dispatchEvent(new CustomEvent('sn-page', { detail: { to: location.href, kind: 'load' } })));
  return s;
}

/** when a navigation the browser makes last started (a load), and what stops the requests for a next page then (swap-run.ts) */
export const leave = { t: 0, stop() {} };
const load = () => { leave.t = Date.now(); leave.stop(); };

/** how long after `load` the rest of the swap is loaded */
const IDLE = 1000;

/** `ahead` 0: nothing of a page is fetched before the click (`sinter({ prefetch: { html: false } })`) */
export function swap(list: SwapPage[], ahead: 0 | 1 = 1): Feature {
  return {
    name: 'swap',
    install(app: App) {
      // the page's app swaps the page (an app mounted on an element of it does not); none without the Navigation API
      if (!api() || app.root !== document) return;
      const s = state(list, !!ahead), c = chain(app);
      app.ext.swaps = () => free(s);
      // the position of the entry each navigation leaves (a swap's, a same-page link's, Back's), before
      // another entry is current
      c.onGo.push(() => { track(s); s.at = nav()?.currentEntry?.index; });
      c.add((i: Intent) => {
        if (i.source != 'event') return;
        const e = i.event as NavigateLike, u = new URL(i.to);
        if (u.origin != location.origin) return load();
        // the load after a swap that could not: the browser's, once
        if (s.skip == u.href) { s.skip = null; return load(); }
        // a link the page takes out; a traversal within the page shown (its `$url` entries)
        if (i.kind == 'traverse' && u.pathname == s.shown) return;
        if (i.trigger?.matches('[data-sn-swap=off]')) return load();
        // only to a page the build lists: any other URL is the browser's, requested once
        if (!pageAt(s.list, u.pathname)) return load();
        // the navigation again (a load, or the swap taking on what it fetched): with the link that started it, which
        // the page's `pageswap` morphs from (transition.ts); `location.assign()` would hand on none
        const go = (to: string) => {
          const r = (nav() as unknown as { navigate(u: string, o: object): { committed?: Promise<unknown>; finished?: Promise<unknown> } })
            .navigate(to, { history: i.kind == 'replace' ? 'replace' : 'push', info: { [INFO]: i.trigger } });
          r.committed?.catch(() => {});
          r.finished?.catch(() => {});
        };
        return {
          name: 'swap',
          run: () => {
            const me = (s.run = {});
            // the swap this navigation takes on (a history write aborted it before, see below), or its own: what is
            // fetched and prepared goes on, aborted by `c` (another navigation, Stop), not by a history write
            const held = s.held?.to == i.to ? s.held : undefined, c = held?.c ?? new AbortController();
            let p = held?.p;
            s.held = undefined;
            // the page's data, with its HTML and its files (`prepare`): it mounts with it
            app.ext.prefetch?.ahead?.(u);
            // aborted by a history write (a `$url` write, a script's `replaceState`), not by another navigation: the
            // swap goes on, as a page load would; before the URL committed, the navigation again, which takes on what
            // this one fetched (it is not fetched again at each write), after (Back) a load
            e.signal.addEventListener('abort', () => setTimeout(() => {
              const l = asked.last as NavigateLike & { navigationType?: string; destination: { sameDocument?: boolean } } | undefined;
              if (s.run !== me || !l?.destination.sameDocument || l.navigationType == 'traverse') return c.abort();
              if (location.pathname != s.shown) location.reload();
              else {
                s.held = p && { to: i.to, c, p };
                ask(i.to);
                go(i.to);
              }
            }));
            // a load instead, once: before the URL committed, of the URL; after, a reload (its guards were asked)
            const fail = async () => {
              // (a task later: with the page there before the click, the answer comes at once, and Firefox reports a
              // handler that rejects that early as an uncaught error)
              await new Promise((r) => setTimeout(r));
              if (e.signal.aborted) return;
              s.skip = u.href;
              setTimeout(() => {
                if (location.href == u.href) return location.reload();
                ask(u.href);
                go(u.href);
              });
              throw Error('sinter: loaded instead');
            };
            // the fetch and the plan before the URL changes where the browser waits (a second click before the page
            // is ready replaces this navigation, as with loads); else in the handler, after it changed
            const ready = () => (p ??= rest().then((m) => m.prepare(s, i, c.signal)).catch(() => (c.signal.aborted ? null : false)));
            // false: a load instead; null: a newer navigation has the page
            e.intercept({
              scroll: 'manual',
              // focus in a kept element stays there; else the browser resets it, as after a load
              focusReset: document.activeElement?.closest(`[${KEPT}]`) ? 'manual' : 'after-transition',
              // the URL held until the page is ready, where the browser can (one without it ignores the option); none
              // for a traversal (one that cannot swap must not become a new entry), nor for a navigation that cannot
              // be canceled (the browser's own Back without activation)
              // (an aborted navigation's: the one that takes it on loads instead, if one does)
              ...(i.kind != 'traverse' && e.cancelable ? { async precommitHandler() { if ((await ready()) === false && !e.signal.aborted) await fail(); } } : {}),
              async handler() {
                const commit = await ready();
                if (commit === false && !e.signal.aborted) await fail();
                if (commit) await commit();
              },
            });
          },
        };
      }, RANK.swap);
    },
  };
}
