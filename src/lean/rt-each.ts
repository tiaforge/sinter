// @ts-nocheck -- the lean runtime, typed in a later pass
import * as sys from './env.js';
// The lean runtime's fan-out resources (sinter's for.ts): `<sn-resource for="a in accounts">` loads one request per
// list item into one collection. Imported only by pages with one; the resource options carry it as `fan`.
import { http, pick, sub, raw, keyOf, effect, untrack, loaders, deps, marks } from './rt.js';
import { isAbort } from './net.js';

/**
 * Sources are keyed by their URL. An item belongs to a source when it came in that source's last response, or when
 * `src` resolves to the source's URL with the item itself in place of the list item, so an item a server event added
 * is replaced by the next response. `k`: the core's `sorted`, `failed(e)`, `hold(promise)`, `clock`
 */
export function fan($, o, meta, k) {
  const { name, each } = o, sources = new Map(), queued = new Set();
  let pending = 0, again = null, loud = false;
  // `refresh`: every source again, in the background
  const settled = k.clock(o, () => refresh(null, true));
  const urlOf = (item) => { if (!item || typeof item != 'object') return null; try { return o.url(sub($, { [each.item]: item })); } catch { return null; } };
  /** the items minus those of source `u`, plus `items` */
  const swap = (u, s, items) => {
    const mine = (x) => s.keys.has(keyOf(o, x)) || urlOf(x) === u;
    $.$r[name] = k.sorted([...(raw($.$r[name]) ?? []).filter((x) => !mine(x)), ...items], o.order);
  };
  /** `quiet`: a background reload, `$meta.loading` unchanged */
  async function load(u, quiet) {
    const s = sources.get(u);
    if (!s) return;
    s.c?.abort();
    const ac = (s.c = new AbortController()), n = ++s.seq;
    let items, ok;
    if (!quiet) { pending++; meta.loading = true; }
    try {
      const body = await http().send(u, { signal: ac.signal, ...(!globalThis.__snNo_retry && quiet && { retry: false }) });
      if (n != s.seq || sources.get(u) != s) return;
      items = pick(body, o.select);
      if (!Array.isArray(items)) items = [];
      swap(u, s, items);
      s.keys = new Set(items.map((x) => keyOf(o, x)));
      s.answered = ok = true;
      meta.error = null;
      // loaded: every current source has answered once
      if ([...sources.values()].every((x) => x.answered)) meta.loadedAt = new Date(sys.now());
    } catch (e) {
      if (n != s.seq || isAbort(e)) return;
      s.answered = true;
      k.failed(e);
    } finally {
      if (n == s.seq) s.c = null;
      if (!quiet) meta.loading = --pending > 0;
    }
    // once per source that answered: `$result` is its items
    if (ok && o.then) { o.then(sub($, { $result: items })); marks(o.w, $); }
    if (s.answered) settled?.(ok);
  }
  effect(() => {
    const on = !o.when || !!o.when($), list = on ? each.list($) ?? [] : [], want = new Set();
    for (const it of list) { const u = urlOf(it); if (u != null) want.add(u); }
    // nothing to load: loaded once the list itself is (an empty list is an answer, a pending one is not)
    const of = !each.of || $.$meta[each.of]?.loadedAt != null;
    untrack(() => {
      for (const [u, s] of sources) if (!want.has(u)) { s.seq++; s.c?.abort(); sources.delete(u); swap(u, s, []); }
      for (const u of want) if (!sources.has(u)) { sources.set(u, { c: null, seq: 0, keys: new Set(), answered: false }); k.hold(load(u)); }
      // `when` falsy: not loaded, as before the first load
      if (!on) meta.loadedAt = meta.error = null;
      else if (!sources.size && meta.loadedAt == null && of) meta.loadedAt = new Date(sys.now());
      meta.loading = pending > 0;
    });
    // (what its list and `when` read, and the list's own resource's state)
  }, [...deps($, o), ...(each.of ? [k.at('$meta.' + each.of)] : [])], $);
  // a hint (an event's payload) that resolves to one source's URL reloads only that source; several reloads in one
  // task share one round of requests
  const refresh = (hint, quiet) => {
    const u = hint ? urlOf(hint) : null;
    queued.add(u != null && sources.has(u) ? u : '*');
    if (!quiet) loud = true;
    return (again ??= Promise.resolve().then(() => {
      again = null;
      const urls = queued.has('*') ? [...sources.keys()] : [...queued], q = !loud;
      queued.clear();
      loud = false;
      return Promise.all(urls.map((x) => load(x, q)));
    }));
  };
  loaders[name] = { url: () => null, load: (quiet, hint) => k.hold(refresh(hint, quiet)), page: () => {} };
}
