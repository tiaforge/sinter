// @ts-nocheck -- the lean runtime, typed in a later pass
import * as sys from './env.js';
// The direct runtime's page-load cache and Back (sinter's cache.ts and back.ts, on their entries and limits): imported
// only by pages the compiler gives either feature. It fills in the core's hook `X.c`.
// - `cache` on a resource: the data it had on the last page load shows at once and revalidates; written after each
//   load, and as the page is left (its confirmed data, when it changed), in sessionStorage under `sn:c:`.
// - Back and Forward (a load the back/forward cache did not serve): every resource the cache can hold shows what the
//   page showed as it was left, at any age, and revalidates; one without `cache` is written as the page is left.
import { X, pageNow, raw, onEnd } from './rt.js';
import { keyOf, MAX_ENTRY, never, readEntry, writeEntry } from '../back.js';
import { CACHE_PREFIX, removeKeys } from '../runtime/config.js';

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
  if (text.length > MAX_ENTRY) return void (globalThis.__snNo_env || console.warn(`sinter: resource \`${d.name}\`: ${Math.round(text.length / 1024)} KB of data is over the page-load cache limit of 256 KB per entry; not cached`));
  if (globalThis.__snNo_lcache) { removeKeys(s, CACHE_PREFIX); try { s.setItem(key, text); } catch { /* too large for the storage */ } }
  else if (evict(s, key)) try { s.setItem(key, text); } catch { evict(s, key); }
}

/** what the server last confirmed of resource `n`: its data and total */
const base = (n) => X.base?.(n) ?? [raw(pageNow().$r[n]), pageNow().$meta[n]?.total ?? null];

/** `globalThis.__snNo_lcache`: no resource of the page has `cache` (sinter's smaller `back` module) */
export function cache() {
  const back = sys.traversal(), tracked = new Map();
  X.c = {
    /** the entry of request `url`, or null */
    read(d, url) {
      // without `cache`: only coming back
      if ((globalThis.__snNo_lcache || d.cache == null) && (!back || never(d))) return null;
      const e = readEntry(env, keyOf(d, url));
      return globalThis.__snNo_lcache || !e || back || !d.cache || sys.now() - e.t <= d.cache ? e : null;
    },
    /** loaded from `url`; `appended`: a page added to an `append` list, which would read as its first */
    loaded(d, url, appended) {
      if (never(d)) return;
      const t = tracked.get(d.name) ?? { d };
      tracked.set(d.name, Object.assign(t, { url, appended, off: false }));
      if (globalThis.__snNo_lcache || d.cache == null || appended) return;
      const [items, total] = base(d.name);
      write(d, url, items, total);
      t.s = JSON.stringify([items, total]);
    },
    /** emptied (`when` false): its last URL's entry stays */
    cleared(d) { const t = tracked.get(d.name); if (t) t.off = true; },
  };
  // as the page is left: what changed since (with `cache`), everything it can hold (without)
  const flush = () => {
    for (const t of tracked.values()) {
      if (t.off || t.appended || t.d.paginate?.mode == 'append') continue;
      const [items, total] = base(t.d.name), s = !globalThis.__snNo_lcache && t.d.cache != null && JSON.stringify([items, total]);
      if (s && s == t.s) continue;
      write(t.d, t.url, items, total);
      t.s = s;
    }
  };
  onEnd(sys.listen('pagehide', flush));
  // (the testing module's next page: no pagehide)
  onEnd(flush);
}
