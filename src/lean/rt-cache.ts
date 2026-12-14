// @ts-nocheck -- the lean runtime, typed in a later pass
import * as sys from './env.js';
// The lean runtime's page-load cache (sinter's cache.ts, on its entries and limits): imported only by pages with a
// resource with `cache`. It fills in the core's hook `X.c`: the data a resource had on the last page load shows at
// once and revalidates; written after each load, and as the page is left (its confirmed data, when it changed), in
// sessionStorage under `sn:c:`. Not sinter's Back and Forward restoring (back.ts): with platform navigation the
// browser's back/forward cache restores the page itself.
import { X, pageNow, onEnd, tell } from './rt.js';
import { keyOf, MAX_ENTRY, never, readEntry, writeEntry } from '../back.js';
import { CACHE_PREFIX } from '../runtime/config.js';

/** drops the older half of the cache entries; false when there was nothing to drop */
function evict(s, keep) {
  const entries = [];
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    if (!k || !k.startsWith(CACHE_PREFIX) || k == keep) continue;
    let t = 0;
    try { t = JSON.parse(s.getItem(k)).t; } catch { /* unreadable: oldest */ }
    entries.push([k, t]);
  }
  if (!entries.length) return false;
  entries.sort((a, b) => a[1] - b[1]);
  for (const [k] of entries.slice(0, Math.ceil(entries.length / 2))) s.removeItem(k);
  return true;
}

/** what sinter's entries read of the environment */
const env = { session: sys.session, now: sys.now };

/** an entry: written, or (full) the older half of the others go (without `cache`: all of them) and it is written once more */
function write(d, url, items, total) {
  const key = keyOf(d, url), text = writeEntry(env, key, items, total), s = sys.session();
  if (!text) return;
  // (`tell` warns only in a dev build or a test: nothing of it in a production page)
  if (text.length > MAX_ENTRY) return void (globalThis.__snNo_dev && globalThis.__snNo_env || tell(19, [d.name, Math.round(text.length / 1024)], () => globalThis.__snNo_env || console.warn(`sinter: resource \`${d.name}\`: ${Math.round(text.length / 1024)} KB of data is over the page-load cache limit of 256 KB per entry; not cached`)));
  if (evict(s, key)) try { s.setItem(key, text); } catch { evict(s, key); }
}

/** what the server last confirmed of resource `n`: its data and total */
const base = (n) => X.base?.(n) ?? [(pageNow().$r[n]), pageNow().$meta[n]?.total ?? null];

export function cache() {
  const tracked = new Map();
  X.c = {
    /** the entry of request `url` no older than the resource's `cache`, or null */
    read(d, url) {
      if (d.cache == null || never(d)) return null;
      const e = readEntry(env, keyOf(d, url));
      return e && (!d.cache || sys.now() - e.t <= d.cache) ? e : null;
    },
    /** loaded from `url`; `appended`: a page added to an `append` list, which would read as its first */
    loaded(d, url, appended) {
      if (d.cache == null || never(d)) return;
      const t = tracked.get(d.name) ?? { d };
      tracked.set(d.name, Object.assign(t, { url, appended, off: false }));
      if (!globalThis.__snNo_pgappend && appended) return;
      const [items, total] = base(d.name);
      write(d, url, items, total);
      t.s = JSON.stringify([items, total]);
    },
    /** emptied (`when` false): its last URL's entry stays */
    cleared(d) { const t = tracked.get(d.name); if (t) t.off = true; },
  };
  // as the page is left: what changed since the last write
  const flush = () => {
    for (const t of tracked.values()) {
      if (t.off || !globalThis.__snNo_pgappend && (t.appended || t.d.paginate?.mode == 'append')) continue;
      const [items, total] = base(t.d.name), s = JSON.stringify([items, total]);
      if (s == t.s) continue;
      write(t.d, t.url, items, total);
      t.s = s;
    }
  };
  onEnd(sys.listen('pagehide', flush));
  // (the testing module's next page: no pagehide)
  onEnd(flush);
}
