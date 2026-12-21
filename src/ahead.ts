// A page that swaps, requested when its link is about to be followed (`prefetch.html`, docs/navigation.md#swaps): its
// HTML and its modules are fetched and nothing of them runs; the swap to it takes them (swap-run.ts), once. Beside it,
// the request a swap sends itself.
import { MAX_AGE, followed } from './followed.js';
import type { App } from './runtime/app.js';
import { pageAt, type SwapState } from './swap.js';

/** a page requested before the click: its URL (without the fragment), whether it can still be shown, what came of it, and what takes out the links it put in the head */
export interface Ahead { to: string; ok(): boolean; c: AbortController; res: Promise<Response>; p?: Promise<Read | false | null>; off?(): void }

/** a page's HTML, read (swap-run.ts) */
export interface Read { doc: Document; final: URL }

/** the document's streams registry, shared with sse-handover.ts and swap-run.ts */
export const streams = () => ((globalThis as unknown as Record<symbol, { w: unknown; at?: number } | undefined>)[Symbol.for('sinter.streams')] ??= { w: null });
let swaps = 0;

/**
 * A page's HTML is requested: its data is as old as the HTML, so the streams note which events reach the page shown
 * from now on; the next page reloads what those would have changed of its own (sse-handover.ts).
 */
export const streamsFrom = () => { streams().at = ++swaps; };

/** requests a page's HTML, as a load requests it */
export const request = (url: string, signal: AbortSignal) => {
  streamsFrom();
  return fetch(url, { headers: { accept: 'text/html' }, signal, credentials: 'same-origin' });
};

/**
 * Modules fetched, not run (module preloads), each once; what it returns takes the links out again (the document
 * keeps what they fetched)
 */
export function preload(urls: Iterable<string>): () => void {
  const nonce = document.querySelector<HTMLMetaElement>('meta[name=csp-nonce]')?.content;
  const links = [...new Set(urls)].map((href) => Object.assign(document.createElement('link'), { rel: 'modulepreload', href }, nonce ? { nonce } : {}));
  document.head.append(...links);
  return () => { for (const l of links) l.remove(); };
}

/**
 * The build names the listed pages' modules in the page (`sn-pages`, by the list's order, swap-build.ts), so they do not
 * wait for the page's HTML; `!` is a page in another language, which a swap cannot show. Not while a swap is on its way,
 * whose own events the streams note.
 */
export function ahead(app: App, s: SwapState): void {
  followed(app, (a, u) => {
    const to = u.href.split('#')[0]!, page = pageAt(s.list, u.pathname), was = s.ahead, w = app.req.writes, t = app.env.now();
    const names = page && document.querySelector<HTMLMetaElement>('meta[name=sn-pages]')?.content.split(' ')[s.list.indexOf(page)];
    if (s.run || streams().w || (was?.to == to && was.ok()) || !page || page.o || names == '!' || a.matches('[data-sn-swap=off],[rel~=nofollow]')) return;
    was?.c.abort();
    was?.off?.();
    const c = new AbortController(), x: Ahead = (s.ahead = {
      to, c, res: request(to, c.signal),
      off: preload(names && names != '-' ? names.split(',') : []),
      // (a mutation since: the page may predate it)
      ok: () => !c.signal.aborted && !app.req.writing && app.req.writes == w && app.env.now() - t <= MAX_AGE,
    });
    // (an answer that fails before that code is there to read it: `early` reads it as none)
    x.res.catch(() => {});
    x.p = import('./swap-run.js').then((m) => m.early(x)).catch(() => null);
  });
}
