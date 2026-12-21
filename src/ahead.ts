// What a swap starts before the next page is there (docs/navigation.md#before-the-click; swap.ts, swap-run.ts,
// prefetch.ts), with swaps on (`SWAP`, runtime/flags.ts): the requests the page shown sent for the next one, which that
// page mounts with (swap-run.ts `given`), so that each is sent once; and since when the page shown has the events the
// next page's data may lack (sse-handover.ts).
import type { Window } from './sse-handover.js';

/**
 * a request sent for the next page: when (`t`), the writes before it (`w`), how many resources read it (`n`), where
 * next-page data has it once it is there (`k`), and its body then (`v`, `ok`); as it was sent, the middleware run
 * (`req`), its response and what aborts it (`c`); `x`: handed over
 */
export interface Asked { t: number; w: number; n: number; k: string; v?: unknown; ok?: boolean; req?: Request; res?: Promise<Response>; c?: AbortController; x?: boolean }
/** the page a link was last about to lead to (its URL, no fragment), and what was requested for it, by URL */
export interface Ahead { to: string; q: Map<string, Asked> }

/**
 * the document's streams registry (sse-handover.ts, which sets `close` when it first parks): `w`, the window of the swap
 * in progress; `at`, the number of the next page aimed at, `to` its URL and `t` since when: from then on the page shown
 * notes the events it applies, which that page's HTML and data may lack; `old`: the next page's loads in flight were sent
 * by the page before, so before the events held during the swap
 */
export interface Streams { w: Window | null; close?: (w: Window) => void; at?: number; to?: string; t?: number; n?: number; old?: boolean }
export const streams = (): Streams => ((globalThis as unknown as Record<symbol, Streams | undefined>)[Symbol.for('sinter.streams')] ??= { w: null });

/** how long the HTML fetched ahead is used */
export const AGE = 30_000;
/** The first request for the page at `to` (no fragment) leaves: one page at a time, the last one aimed at. */
export function aim(to: string) {
  const s = streams();
  if (s.at && s.to == to && Date.now() - s.t! < AGE) return;
  s.at = s.n = (s.n ?? 0) + 1;
  s.to = to;
  s.t = Date.now();
}
