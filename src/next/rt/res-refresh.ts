// `refresh` on a resource (main's src/refresh.ts and src/versions.ts): the resource is loaded again in the background
// once its last load is `refresh` old, whatever caused that load (the first load, `refresh()`, its URL changing,
// embedded data). A background load is quiet: `$meta.loading` stays false, and a failure while the resource is failing
// already is not reported again. A response with the version (`ETag`, else `Last-Modified`) of the data shown, while
// nothing changed the data since (a write replaces `r.data`), is that data: not stored again, nothing re-renders;
// `then` runs as for any load (with what that data's load gave it) and `loadedAt` moves. A 304 that reaches the page (a
// middleware sent the condition) counts the same. Paused while the page is hidden: a refresh that fell due meanwhile
// runs when it is shown again. While `when` is falsy (or a load runs) nothing is loaded: the next load starts the
// clock again. A failure tries again later, the wait doubled each time up to 30 s (never less than `refresh`).
//
// The background load is this module's own (res.ts's loads show `loading`): it stores the response as res.ts does
// (`store`, a copy); a load res.ts starts meanwhile (the URL changed, `refresh()`) wins over it. The versions of res.ts's loads
// come from a request wrap (`R.wrap`) that keeps each GET response's version by URL. A resource whose load an extension
// replaced (`r.f`: a POST resource, a `call`) loads in the background through it, quiet as well; it has no version.
import type { Page } from './core.js';
import { clear, hidden, href, listen, now, random, timeout } from './env.js';
import { mark } from './core.js';
import { GONE, R, isAbort, raw, readBody, toError, type SinterError, type Wrap } from './req.js';
import { at, fail, sort, type Res, type ResExt } from './res.js';

/** A response's version: its `ETag`, else its `Last-Modified` (a 2xx or a 304 only). */
const versionOf = (res: Response) => (res.ok || res.status == 304 ? res.headers.get('ETag') ?? res.headers.get('Last-Modified') : null);

/** The version of the last GET response by absolute URL, which the wrap keeps (put in place with the first refresh). */
const V = new Map<string, string | null>();
const W: Wrap = async (c, go) => {
  const res = await go();
  if (c.m == 'GET') V.set(c.u, versionOf(res));
  return res;
};

/** Stores response body `b` as res.ts's load does (its own copy: a page without `refresh` pays nothing for it). */
const store = (r: Res, b: unknown) => {
  const o = r.o;
  let d = at(o.s, b);
  if (o.k || o.ls) {
    d = Array.isArray(d) ? d : [];
    if (o.k) d = [...new Map(d.map((x: any) => [o.k!.map((f) => x[f]).join('\x1f'), x])).values()];
    sort(o, d);
  }
  r.meta.error = null;
  r.meta.loadedAt = new Date(now());
  const v = o.t && at(o.t, b);
  r.set((d ??= null), v == null ? null : +v);
  for (const f of r.ok) f(b, d);
};

/** The extension: `ms`, the age at which the resource loads again. */
export const refresh = (ms: number): ResExt => (r, pg: Page) => {
  R.wrap.includes(W) || R.wrap.push(W);
  const m = r.meta, k = () => { const n = pg.ps.x['$meta.' + r.name]; n != null && mark(pg, n); };
  // `wait`: until the next refresh; `due`: one fell due while hidden; `s`: the version of the data shown (its URL,
  // version, the response, the data it stored and what `then` got)
  let t: unknown, wait = ms, due = 0, s: { u: string; v: string; b: unknown; d: unknown; x: unknown } | null = null;
  const c = new AbortController();
  const arm = () => { clear(t); t = timeout(fire, Math.round(wait * (0.9 + random() * 0.2)), 'clock'); };
  const fire = async () => {
    if (hidden()) return void (due = 1);
    const u = r.u, at = m.loadedAt, bg = (r as { bg?: () => Promise<boolean> }).bg;
    // an `each` resource (res-each.ts): every source in the background; a failure waits longer
    if (bg) {
      if (pg.x || m.loading) return;
      if (!(await bg())) { wait = Math.min(wait * 2, Math.max(ms, 30_000)); arm(); }
      return;
    }
    // a running load settles and starts the clock again; with `when` falsy (or signed out) there is nothing to load
    if (pg.x || m.loading || u == null || (!r.f && R.so?.(u))) return;
    // another load since (it stores its own response): this one is dropped
    const gone = () => r.u !== u || m.loadedAt !== at || pg.x;
    try {
      // a load an extension replaced (a POST resource, `call`): that load, in the background too, its result stored
      // (no version)
      const i = { signal: c.signal, priority: r.o.lo ? 'low' as const : void 0 }, res = r.f ? null : await raw(u, { ...i, retry: false });
      if (gone()) return;
      if (res && s && s.u == u && s.d === r.data && (res.status == 304 || versionOf(res) == s.v)) {
        // the data shown: a load that stored nothing (its `then` with what the stored load gave it)
        m.error = null;
        m.loadedAt = new Date(now());
        for (const f of r.ok) f(s.b, s.x);
        k();
      } else {
        const b = res ? await readBody(res) : await r.f!(u, i);
        if (gone()) return;
        store(r, b);
        k();
      }
      wait = ms;
    } catch (e) {
      if (gone() || isAbort(e)) return;
      // a 401 that took the token: signed out (res.ts's load says so)
      if ((e as SinterError).status == 401 && R.so?.(u)) return void r.load();
      const known = m.error;
      m.error = toError(e);
      k();
      known || fail(r, m.error, pg);
      wait = Math.min(wait * 2, Math.max(ms, 30_000));
    }
    arm();
  };
  // each load that stored data (res.ts's, embedded, this module's) starts the clock again, and its version is the data's
  r.ok.push((b, x) => {
    const u = r.u, v = u != null && b !== void 0 ? V.get(new URL(u, href()).href) : null;
    s = v ? { u: u!, v, b, d: r.data, x } : null;
    wait = ms;
    arm();
  });
  const off = listen('visibilitychange', () => { if (due && !hidden()) { due = 0; void fire(); } });
  pg.o.push(() => { clear(t); off(); c.abort(GONE); });
};
