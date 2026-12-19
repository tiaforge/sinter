// Back and Forward without `cache` (main's back.ts): a resource the generator can restore shows, on Back or Forward,
// what the page showed as it was left (its `sn:c:` entry, the page-load cache's key: res-cache.ts), and revalidates as
// usual; the entry is written only as the page is left (res-cache-write.ts, `b`). Where it runs (CONTRACT.md
// "Resources", Back and Forward): on a page with a `cache` resource, at the mount (`back`, the resource's extension:
// the page carries res-cache.ts already); on any other page, as the rest module arrives (`backs`: no first-render
// bytes), where an entry is shown only while the resource's first load is out (a response that came first is newer).
import type { Page } from './core.js';
import { env, href, session } from './env.js';
import { cw, type Cached } from './res-cache.js';
import { pages, type Res, type ResExt } from './res.js';

/**
 * Whether the page is reached by Back or Forward (main's back.ts `traversal`): render()'s env says (tests), else a
 * swap (swap.ts sets `sn$b` for the page it mounts), else the load's navigation type; or the mark a swap's traversal
 * leaves as it reloads its entry instead (swap.ts `back()`; the rest module's writes remove it, res-cache-write.ts).
 */
export const traversal = (): boolean =>
  env.traversal?.() ?? (globalThis as any).sn$b ?? ((performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type == 'back_forward' || session()?.getItem('sn:back') == href());

/**
 * Restores resource `r` if the page is reached by Back or Forward and no load of it stored data yet (`rest`: and its
 * load is out).
 */
const restore = (r: Res & Cached, rest?: 1) => {
  const s = session(), u = r.w(), c = cw(r, +(r.meta.loadedAt != null));
  c.b = 1;
  try {
    const e = !c.l && (!rest || r.meta.loading) && u && s && traversal() && JSON.parse(s.getItem(c.k(u))!);
    if (e) { r.set(c.w = e.items, e.total); for (const f of r.ok) f(void 0, void 0); }
  } catch { /* none */ }
  r.ok.push(() => { c.l = 1; });
};

/** The extension (a page with a `cache` resource): at the mount. */
export const back: ResExt = (r) => restore(r);

/**
 * The rest module's (a page without one), as it arrives (the split's rest runs once the page settled: too late):
 * resources `names` of page `pg` (the document's page in res.ts `pages`, the first-render file's, else the last one made), before its writes
 * (res-cache-write.ts `puts`). A page built whole: after its resources.
 */
export const backs = (names: string[], pg: (Page & { rs?: Record<string, Res> }) | undefined = pages.get(document) ?? [...pages.values()].pop()): void => {
  for (const n of names) { const r = pg?.rs?.[n]; r && restore(r, 1); }
};
