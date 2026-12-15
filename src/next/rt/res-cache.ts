// `cache` on a resource (docs/proposals/next-backend.md §1.5; main's src/cache.ts): the page-load cache. The resource
// shows the data it had on the last page load as it is made (in the mount: not before the script, D2) and loads as
// usual (it revalidates; `$meta.<name>.loadedAt` stays null until the server answers). Entries live in sessionStorage
// under `sn:c:`, keyed by the request URL and the `select` / `total` paths (main's key: pages that load the same thing
// share them), written after each load, and as the page is left (`pagehide`, or destroyed) if the data changed since;
// not while `when` is false. Larger than 256 KB, not written; storage full, the older half of the entries goes and it
// is written once more. Any 401 removes every entry; `clear()` too (api.ts: `clearStored()`, a token come or gone).
import { listen, now, session } from './env.js';
import { R } from './req.js';
import type { ResExt } from './res.js';

const P = 'sn:c:';

/** `[key, written at]` of every entry (an entry starts `{"t":`; unreadable, the oldest). */
const keys = (s: Storage) => {
  const l: Array<[string, number]> = [];
  for (let i = s.length, k; i--;) if ((k = s.key(i))?.startsWith(P)) l.push([k, parseInt(s.getItem(k)!.slice(5)) || 0]);
  return l;
};

/** Removes every entry of the page-load cache. */
export const clear = () => { try { const s = session()!; for (const [k] of keys(s)) s.removeItem(k); } catch { /* no storage */ } };

R.wrap.push(async (_, go) => {
  const res = await go();
  if (res.status == 401) clear();
  return res;
});

/** The extension: entries older than `ms` (0: any age) are not shown. */
export const cache = (ms = 0): ResExt => (r, pg) => {
  // `w`: the data last written; `l`: a load stored data on this page (only then is the page's data written as it is left)
  let w: unknown, l = 0;
  const s = session(), key = (u: string) => P + JSON.stringify([u, r.o.s ?? null, r.o.t ?? null]), u = r.w(),
    put = () => {
      const u = r.u;
      if (!l || !u || !s || r.data === w) return;
      const k = key(u), v = JSON.stringify({ t: now(), items: (w = r.data), total: r.meta.total ?? null });
      if (v.length > 262144) return;
      try { s.setItem(k, v); } catch {
        try {
          const l = keys(s).sort((a, b) => a[1] - b[1]);
          for (const [k] of l.slice(0, l.length / 2 + 0.5)) s.removeItem(k);
          s.setItem(k, v);
        } catch { /* still full */ }
      }
    };
  try {
    const e = u && s && JSON.parse(s.getItem(key(u))!);
    // shown as a load's data: the extensions made before this one hear it, without a response (the pager's meta)
    if (e && !(ms && now() - e.t > ms)) { r.set(w = e.items, e.total); for (const f of r.ok) f(void 0, void 0); }
  } catch { /* none */ }
  r.ok.push(() => { l = 1; put(); });
  pg.o.push(listen('pagehide', put), put);
};
