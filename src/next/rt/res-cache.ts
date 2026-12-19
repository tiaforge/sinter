// `cache` on a resource (docs/proposals/next-backend.md §1.5; main's src/cache.ts): the page-load cache. The resource
// shows the data it had on the last page load as it is made (in the mount: not before the script, D2) and loads as
// usual (it revalidates; `$meta.<name>.loadedAt` stays null until the server answers). Entries live in sessionStorage
// under `sn:c:`, keyed by the request URL and the `select` / `total` paths (main's key: pages that load the same thing
// share them), written after each load, and as the page is left (`pagehide`, or destroyed) if the data changed since;
// not while `when` is false. Larger than 256 KB, not written; storage full, the older half of the entries goes and it
// is written once more (the writes: res-cache-write.ts, the rest module's). Any 401 removes every entry, on every
// page, also one the app's middleware answers itself (req.ts); `clear()` too (api.ts: `clearStored()`, a token come
// or gone).
import { now, session } from './env.js';
import { traversal } from './res-back.js';
import { clearCache } from './req.js';
import type { Res, ResExt } from './res.js';

const P = 'sn:c:';

/** `[key, written at]` of every entry (an entry starts `{"t":`; unreadable, the oldest). */
export const keys = (s: Storage) => {
  const l: Array<[string, number]> = [];
  for (let i = s.length, k; i--;) if ((k = s.key(i))?.startsWith(P)) l.push([k, parseInt(s.getItem(k)!.slice(5)) || 0]);
  return l;
};

/** Removes every entry of the page-load cache (req.ts: also on any 401, on every page). */
export const clear = () => void clearCache();

/**
 * What the writes need of a cached resource (res-cache-write.ts, the rest module's, task 1.12): the data last written
 * (`w`), whether a load stored data on this page (`l`: only then is the page's data written as it is left), the
 * entry's key for a URL, the write once it is there (`f`); `b`: a resource Back and Forward restore without `cache`
 * (res-back.ts), written only as the page is left.
 */
export interface Cached { cw?: { w?: unknown; l: number; k: (u: string) => string; f?: () => void; b?: 1 } }

/** The writes' state of resource `r` (`l`: a load stored data). */
export const cw = (r: Res & Cached, l: number): NonNullable<Cached['cw']> => (r.cw = { l, k: (u) => P + JSON.stringify([u, r.o.s, r.o.t]) });

/**
 * Shows the entry of resource `r` for its URL now as a load's data (the extensions made before this one hear it,
 * without a response: the pager's meta) if `ok(entry)`; then a load stored data (`l`) after each, and the write (`f`).
 */
const show = (r: Res & Cached, ok: (e: { t: number }) => unknown) => {
  const s = session(), u = r.w(), c = cw(r, 0);
  try {
    const e = u && s && JSON.parse(s.getItem(c.k(u))!);
    if (e && ok(e)) { r.set(c.w = e.items, e.total); for (const f of r.ok) f(void 0, void 0); }
  } catch { /* none */ }
  r.ok.push(() => { c.l = 1; c.f?.(); });
};

/** The extension: an entry of any age is shown (`cache` without a duration; `show`'s, written out: a page with only these carries no `show`). */
export const cache: ResExt = (r: Res & Cached) => {
  const s = session(), u = r.w(), c = cw(r, 0);
  try {
    const e = u && s && JSON.parse(s.getItem(c.k(u))!);
    if (e) { r.set(c.w = e.items, e.total); for (const f of r.ok) f(void 0, void 0); }
  } catch { /* none */ }
  r.ok.push(() => { c.l = 1; c.f?.(); });
};

/** The extension with a duration: entries older than `ms` are not shown, but on Back or Forward, any (res-back.ts). */
export const cacheFor = (ms: number): ResExt => (r) => show(r, (e) => now() - e.t <= ms || traversal());

/**
 * The extension of a resource with embedded data (task F), after `embed` (res-embed.ts): once that stored it (the URL
 * is set before the first load), no entry is read (main's rule: no storage read, no parse) and the data counts as a
 * load's (written by the rest module's writes, as `cache`'s, the same key); else `cache` / `cacheFor(ms)`.
 */
export const cacheEmbedded = (ms?: number): ResExt => (r, pg) => {
  if (!r.u) return (ms ? cacheFor(ms) : cache)(r, pg);
  const c = cw(r, 1);
  r.ok.push(() => c.f?.());
};
