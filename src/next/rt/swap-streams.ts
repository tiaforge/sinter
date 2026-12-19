// Streams across a swap, the nav file's part (main's sse-handover.ts and the window in swap-run.ts; CONTRACT.md
// "Swaps"): in a nav file only when a page of the swap list has a stream (plugin.ts), given to swap.ts's `swap(list, h)`.
// The pages' part is sync.ts (park, take over) and sync-open.ts (the registry, `Symbol.for('sinter.es')`).
import type { SwapPage } from './swap.js';

/**
 * the document's streams (sync-open.ts `Es`): by absolute URL, each one's EventSource, names, the page's (`f`) or parked
 * by a swap (`k`); `L` listens to a name on one, `v` when the next page's data was asked, `w` the swap committing
 */
type Streams = Map<string, { s: EventSource; n: string[]; f?: unknown; k?: object }> & { L?: (o: object, n: string) => void; v?: number; w?: object };

/** What swap.ts calls (`StreamHooks`). */
export interface StreamHooks {
  /** the navigation's start (`v`: when the next page's data is asked) or the HTML fetched ahead (none) */
  a(pg: SwapPage, u: URL, v?: number): void;
  /** the commit: the page shown destroyed by `f`, its streams parked; then, once the next page has mounted, `u` */
  d(f: () => void): (pg: SwapPage, u: URL) => void;
}

const g = globalThis as any;
/** the document's streams, if a page opened any */
const reg = (): Streams | undefined => g[Symbol.for('sinter.es')];

/** closes the streams parked (`w`: in that swap) that nobody took over, but those `keep` names (`0`: any) */
const unpark = (w?: object, keep?: Set<string | 0>) => {
  const m = reg();
  if (m) for (const [u, o] of m) if (o.k && !o.f && (!w || o.k == w) && !keep?.has(u) && !keep?.has(0)) { o.s.close(); m.delete(u); }
};

let on = 0;

export const streams: StreamHooks = {
  // the next page's streams open on the page shown (its constant URLs `y`) listen to its names from now on: the events
  // the page shown gets are noted (sync.ts `z`), and the next page reloads what they feed (sync.ts, `v`)
  a(pg, u, v) {
    const m = reg();
    if (!m) return;
    if (v) m.v = v;
    for (const y of pg.y ?? []) if (y) { const o = m.get(new URL(y[0], u).href); if (o) for (const n of y[1]) o.n.includes(n) || m.L?.(o, n); }
  },
  d(f) {
    const m = reg(), w = {};
    // (the page left for a load: what is parked closes; an open stream keeps a page out of the back/forward cache)
    if (!on) { on = 1; addEventListener('pagehide', () => unpark()); }
    // parked in this swap (`w`, sync.ts), with what a swap before parked and nobody took yet
    if (m) { for (const o of m.values()) if (o.k && !o.f) o.k = w; m.w = w; }
    try { f(); } finally { if (m) m.w = void 0; }
    // what the next page does not declare closes once it has mounted; what it does, once its streams start (sync.ts
    // takes it over), at the latest after 10 s (a page whose code did not run)
    return (pg, u) => {
      if (!m) return;
      const keep = new Set(pg.y?.map((y) => y && new URL(y[0], u).href));
      setTimeout(() => unpark(w, keep));
      setTimeout(() => unpark(w), 1e4);
    };
  },
};
