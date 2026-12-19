// The page-load cache's writes (res-cache.ts; main's src/cache.ts): the rest module's part (task 1.12). `puts(pg)`
// gives each cached resource of page `pg` its write: after each load that stored data, and as the page is left
// (`pagehide`, or destroyed) if the data changed since; a load stored before the rest module came is written as it
// comes, without the optimistic changes still waiting; a resource Back and Forward restore without `cache` (`b`), only as the page is left. Larger than 256 KB, not written; storage full, the older half of the entries goes and it is written once more.
import type { Page } from './core.js';
import { listen, now, session } from './env.js';
import { keys, type Cached } from './res-cache.js';
import type { Res } from './res.js';

/** The writes of every cached resource of page `pg` (once each). */
export function puts(pg: Page & { rs?: Record<string, Res & Cached> }): void {
  const s = session();
  // the mark a swap's traversal left as it reloaded this page (swap.ts `back()`): read by the mount (res-cache.ts)
  try { s?.removeItem('sn:back'); } catch { /* none */ }
  for (const r of Object.values(pg.rs ?? {})) {
    const c = r.cw;
    if (!c || c.f) continue;
    const put = (c.f = () => {
      // (what the server confirmed: optimistic changes still waiting are not written, res-optimistic.ts's base `L`)
      const u = r.u, L = (r as { L?: { b: unknown; t: number | null } }).L, d = L ? L.b : r.data;
      if (!c.l || !u || !s || d === c.w) return;
      const k = c.k(u), v = JSON.stringify({ t: now(), items: (c.w = d), total: (L ? L.t : r.meta.total) ?? null });
      if (v.length > 262144) return;
      try { s.setItem(k, v); } catch {
        try {
          const l = keys(s).sort((a, b) => a[1] - b[1]);
          for (const [k] of l.slice(0, l.length / 2 + 0.5)) s.removeItem(k);
          s.setItem(k, v);
        } catch { /* still full */ }
      }
    });
    pg.o.push(listen('pagehide', put), put);
    // (Back and Forward without `cache`: only as the page is left)
    c.b || put();
  }
}
