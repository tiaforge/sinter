// `<sn-resource for="a in accounts">` (main's src/for.ts): one request per item of a list, merged into one keyed
// collection. Sources are keyed by their URL (the resource's URL with the item in scope). An item belongs to a source
// when it came in that source's last response, or when the URL with the item itself in place of the list item is the
// source's (an item a write added is replaced by the next response). The list or `when` changing: new items' sources
// load, removed ones are dropped with their items; nothing else reloads. `$meta.loading` while any source loads;
// `loadedAt` once every current source has answered (no sources: once the list's own resource is loaded); `then` once
// per source that answers, with its items.
//
// The extension takes over the resource's loading: its reload (`r.c`, the binding on the list's and `when`'s
// dependencies), `r.load()` (`refresh()`: every source), and `r.bg` (res-refresh.ts: every source in the background,
// quiet, no retry policy). `r.w()` says whether `when` holds (res-return.ts asks), `r.f` marks the load replaced.
import type { Fn, Page } from './core.js';
import { C, mark } from './core.js';
import { now } from './env.js';
import { isAbort, send, toError } from './req.js';
import { at, fail, type Res, type ResExt } from './res.js';

/** A source: its load's controller and number, the keys of its last response, whether it answered. */
interface Src { c: AbortController | null; n: number; k: Set<string>; a: boolean }

/**
 * The extension: `url` the resource's URL with the item in scope (as `i`), `list` the list, `i` the item's name, `of`
 * the list's own resource (`for="a in accounts"`: its `loadedAt` says an empty list is known).
 */
export const each = (url: Fn, list: Fn, i: string, of?: string): ResExt => (r, pg: Page & { rs?: Record<string, Res> }) => {
  // (the scope the resource is made in: `when`, the list and the URL read it)
  const $ = C.s ?? pg.$, o = r.o, m = r.meta, S = new Map<string, Src>();
  let pending = 0;
  const meta = () => { const n = pg.ps.x['$meta.' + r.name]; n != null && mark(pg, n); };
  const key = (x: any) => o.k!.map((f) => x[f]).join('\x1f');
  const urlOf = (x: unknown) => {
    if (!x || typeof x != 'object') return null;
    try { return url(Object.assign(Object.create($), { [i]: x })) as string; } catch { return null; }
  };
  /** the items minus those of source `u`, plus `items` (one per key) */
  const swap = (u: string, src: Src, items: any[]) => {
    const base = ((r as { L?: { b: any[] } }).L?.b ?? r.data) as any[];
    r.set([...new Map([...base.filter((x) => !src.k.has(key(x)) && urlOf(x) !== u), ...items].map((x) => [key(x), x])).values()], null);
  };
  const loading = (on: boolean) => { if (m.loading != on) { m.loading = on; meta(); } };
  /** loads source `u`; `q`: in the background (quiet, no retry policy); resolves with whether it stored a response */
  const load = async (u: string, q?: boolean): Promise<boolean> => {
    const src = S.get(u);
    if (!src || pg.x) return false;
    src.c?.abort();
    const c = (src.c = new AbortController()), n = ++src.n;
    if (!q) { pending++; loading(true); }
    let ok = false;
    try {
      const b = await send(u, { signal: c.signal, priority: o.lo ? 'low' : void 0, ...(q ? { retry: false } : {}) });
      if (n != src.n || S.get(u) != src) return false;
      let items = at(o.s, b);
      items = Array.isArray(items) ? items : [];
      swap(u, src, items);
      src.k = new Set(items.map(key));
      src.a = ok = true;
      m.error = null;
      if ([...S.values()].every((x) => x.a)) m.loadedAt = new Date(now());
      for (const f of r.ok) f(b, items);
    } catch (e) {
      if (n != src.n || isAbort(e)) return false;
      src.a = true;
      const known = q && m.error;
      m.error = toError(e);
      known || fail(r, m.error, pg);
    } finally {
      if (n == src.n) src.c = null;
      if (!q) loading(--pending > 0);
      else meta();
    }
    return ok;
  };
  const on = () => { try { return !o.w || !!o.w($); } catch (e) { pg.err?.(e); return false; } };
  r.w = () => (on() ? '' : null);
  r.f = send as Res['f'];
  r.c = () => {
    const y = on(), want = new Set<string>();
    let l: unknown = [];
    try { if (y) l = list($) ?? []; } catch (e) { pg.err?.(e); }
    for (const x of Array.isArray(l) ? l : [...(l as Iterable<unknown>)]) { const u = urlOf(x); u != null && want.add(u); }
    for (const [u, src] of S) {
      if (want.has(u)) continue;
      src.n++;
      src.c?.abort();
      S.delete(u);
      swap(u, src, []);
    }
    for (const u of want) if (!S.has(u)) { S.set(u, { c: null, n: 0, k: new Set(), a: false }); void load(u); }
    // `when` falsy: not loaded, as before the first load; else with no source, loaded once the list itself is (an empty
    // list is an answer, a pending one is not)
    if (!y) { if (m.loadedAt || m.error) { m.loadedAt = m.error = null; meta(); } }
    else if (!S.size && m.loadedAt == null && (!of || pg.rs?.[of]?.meta.loadedAt != null)) { m.loadedAt = new Date(now()); meta(); }
    loading(pending > 0);
  };
  r.load = () => Promise.all([...S.keys()].map((u) => load(u))).then(() => {});
  (r as Res & { bg?: () => Promise<boolean> }).bg = () => Promise.all([...S.keys()].map((u) => load(u, true))).then((v) => v.every(Boolean));
  // (a stream's refresh by source, sync.ts: the sources, a source's load, an item's URL)
  (r as Res & { ez?: unknown }).ez = [S, load, urlOf];
};
