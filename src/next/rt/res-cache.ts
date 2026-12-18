// `cache` on a resource (docs/proposals/next-backend.md §1.5; main's src/cache.ts): the page-load cache. The resource
// shows the data it had on the last page load as it is made (in the mount: not before the script, D2) and loads as
// usual (it revalidates; `$meta.<name>.loadedAt` stays null until the server answers). Entries live in sessionStorage
// under `sn:c:`, keyed by the request URL and the `select` / `total` paths (main's key: pages that load the same thing
// share them), written after each load, and as the page is left (`pagehide`, or destroyed) if the data changed since;
// not while `when` is false. Larger than 256 KB, not written; storage full, the older half of the entries goes and it
// is written once more (the writes: res-cache-write.ts, the rest module's). Any 401 removes every entry, also one the
// app's middleware answers itself; `clear()` too (api.ts: `clearStored()`, a token come or gone).
import { now, session } from './env.js';
import { R } from './req.js';
import type { ResExt } from './res.js';

const P = 'sn:c:';

/** `[key, written at]` of every entry (an entry starts `{"t":`; unreadable, the oldest). */
export const keys = (s: Storage) => {
  const l: Array<[string, number]> = [];
  for (let i = s.length, k; i--;) if ((k = s.key(i))?.startsWith(P)) l.push([k, parseInt(s.getItem(k)!.slice(5)) || 0]);
  return l;
};

/** Removes every entry of the page-load cache. */
export const clear = () => { try { const s = session()!; for (const [k] of keys(s)) s.removeItem(k); } catch { /* no storage */ } };

// any 401: the server's, inside the app's middleware (one it answers itself, a public read sent again without the
// token, still ends the session's data: main's terminal), and one the middleware makes (around the whole send)
const no = async (x: any, go: (x: any) => Promise<Response>) => {
  const res = await go(x);
  if (res.status == 401) clear();
  return res;
};
R.wrap.push(no);
R.inner.unshift(no);

/**
 * What the writes need of a cached resource (res-cache-write.ts, the rest module's, task 1.12): the data last written
 * (`w`), whether a load stored data on this page (`l`: only then is the page's data written as it is left), the
 * entry's key for a URL, the write once it is there (`f`).
 */
export interface Cached { cw?: { w: unknown; l: number; k: (u: string) => string; f?: () => void } }

/** The extension: entries older than `ms` (0: any age) are not shown. */
export const cache = (ms = 0): ResExt => (r) => {
  const s = session(), c: NonNullable<Cached['cw']> = (r as Cached).cw = { w: void 0, l: 0, k: (u) => P + JSON.stringify([u, r.o.s ?? null, r.o.t ?? null]) }, u = r.w();
  try {
    const e = u && s && JSON.parse(s.getItem(c.k(u))!);
    // shown as a load's data: the extensions made before this one hear it, without a response (the pager's meta)
    if (e && !(ms && now() - e.t > ms)) { r.set(c.w = e.items, e.total); for (const f of r.ok) f(void 0, void 0); }
  } catch { /* none */ }
  r.ok.push(() => { c.l = 1; c.f?.(); });
};

/**
 * The extension of a resource with embedded data (task F), after `embed` (res-embed.ts): once that stored it (the URL
 * is set before the first load), no entry is read (main's rule: no storage read, no parse) and the data counts as a
 * load's (written by the rest module's writes, as `cache`'s, the same key); else `cache(ms)`.
 */
export const cacheEmbedded = (ms?: number): ResExt => (r, pg) => {
  if (!r.u) return cache(ms)(r, pg);
  const c: NonNullable<Cached['cw']> = (r as Cached).cw = { w: void 0, l: 1, k: (u) => P + JSON.stringify([u, r.o.s ?? null, r.o.t ?? null]) };
  r.ok.push(() => c.f?.());
};
