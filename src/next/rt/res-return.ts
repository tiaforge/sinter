// Back from the bfcache (`pageshow` with `persisted`), or online again (main's src/runtime/app.ts): the data may have
// changed meanwhile, so every resource with a URL loads again (as `refresh()`: `$meta.loading` shows). Resources a
// stream feeds (`fed`: their names) are left to the stream, which loads them as it reconnects. The generator calls
// `returns(pg, fed?)` on every page with resources (in the rest module of a split page: nothing comes back before it).
import type { Page } from './core.js';
import { listen } from './env.js';
import type { Res } from './res.js';

/** Loads page `pg`'s resources again at a bfcache restore and at `online`, but the `fed` ones. */
export function returns(pg: Page & { rs?: Record<string, Res> }, fed?: string[]): void {
  const again = () => { for (const r of Object.values(pg.rs ?? {})) if (!fed?.includes(r.name) && r.w() != null) void r.load(); };
  pg.o.push(listen('pageshow', (e) => { (e as PageTransitionEvent).persisted && again(); }), listen('online', again));
}
