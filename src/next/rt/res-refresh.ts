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
// (`store`, a copy); a load res.ts starts meanwhile (the URL changed, `refresh()`, aborting it) wins over it. The version of the data
// shown is `versions`' (the generator adds it to every resource of a page with `refresh` but `call`, `for`, POST,
// `file:`): a request wrap (`R.wrap`) keeps each GET response's version by URL. A resource whose load an extension
// replaced (`r.f`: a POST resource, a `call`) loads in the background through it, quiet as well; it has no version.
//
// `versions` (main's src/versions.ts, on a page with a stream or a `refresh`, whose resources reload as a matter of
// course: refresh events, reconnects, the first open): res.ts's loads of the resource follow the same rule, every
// reload, not only the background ones. Its `set` keeps the data shown for a response with that data's version, and
// the load's `ok` calls get what that data's load gave them. A version holds while the base is what its load stored:
// writes replayed on a response (the journal) or made since change it. Data shown before the wrap was in place
// (embedded, cached) has no version.
import type { Page } from './core.js';
import { clear, hidden, href, listen, now, random, timeout } from './env.js';
import { mark } from './core.js';
import { GONE, R, SinterError, isAbort, raw, readBody, toError, type Wrap } from './req.js';
import { at, fail, sort, type Res, type ResExt } from './res.js';

/** A response's version: its `ETag`, else its `Last-Modified` (a 2xx or a 304 only). */
const versionOf = (res: Response) => (res.ok || res.status == 304 ? res.headers.get('ETag') ?? res.headers.get('Last-Modified') : null);

/**
 * The version of the last GET response by absolute URL, which the wrap keeps (put in place with the first `versions`);
 * `304`: a 304 to a resource's load (`SendInit.v`: res.ts's, this module's) of a URL whose data has a version (`T`),
 * which the wrap answers with an empty 204 (the load stores nothing: the data shown, as main's versions.ts, which
 * marks its loads the same way); any other 304, an app's `request()` to that URL too, is the error it was.
 */
const V = new Map<string, string | null | 304>(), T = new Set<string>();
/**
 * GETs in flight by URL, `x` once two overlapped (until none is): a response that overlapped another of its URL keeps no
 * version (which one's body a load stores is not known), so a version is always the response the data came from, as
 * main's per load. (A resource has one load at a time; two resources of one URL share one request, req-dedupe.ts.)
 */
const F = new Map<string, { n: number; x?: 1 }>();
const W: Wrap = async (c, go) => {
  if (c.m != 'GET') return go();
  const u = c.u, f = F.get(u) ?? F.set(u, { n: 0 }).get(u)!;
  if (f.n++) f.x = 1;
  try {
    const res = await go();
    if (res.status == 304 && c.i.v && T.has(u)) return V.set(u, 304), new Response(null, { status: 204 });
    V.set(u, f.x ? null : versionOf(res));
    return res;
  } finally {
    --f.n || F.delete(u);
  }
};

/** The version of the data stored, its URL, the response, the base it stored and what `ok` got. */
type Ver = { u: string; v: string; b: unknown; d: unknown; x: unknown };
type VRes = Res & { vs?: Ver | null; L?: { b: unknown; t: any; j?: unknown } };

/** The data the server confirmed (under optimistic layers, their base). */
const base = (r: VRes) => (r.L ? r.L.b : r.data);
const abs = (u: string) => new URL(u, href()).href;

/** Whether resource `r` (URL `u`) has its data's version in its last response (a 304 counts), nothing changed since. */
const same = (r: VRes, u: string | null) => { const s = r.vs, v = u && V.get(abs(u)); return !!s && s.u == u && s.d === base(r) && (v == s.v || v === 304); };

/**
 * The extension `versions` (a page with a stream or a `refresh`): res.ts's loads too. Its `set` tells a load's response
 * from a write by `loadedAt`, which a load that stored a response has just moved (a write, a restore, an empty
 * signed-out load have not; `a`: the one last seen, by `set` or a load's `ok`).
 */
export const versions: ResExt = (r: VRes) => {
  R.wrap.includes(W) || R.wrap.push(W);
  let a: unknown;
  // each load that stored data (res.ts's, embedded, refresh's) is the data's version (a load that replayed writes on
  // its response stored no version of the server's; a 304 keeps the one it had)
  r.ok.push((b, x) => {
    const u = r.u;
    let v = u != null && b !== void 0 && (!r.L || r.L.j !== void 0) && V.get(abs(u));
    if (v === 304) v = r.vs?.v;
    r.vs = v ? (T.add(abs(u!)), { u: u!, v, b, d: base(r), x }) : null;
    a = r.meta.loadedAt;
  });
  const set = r.set;
  r.set = (d, t) => {
    const u = r.u, s = r.vs, l = a != (a = r.meta.loadedAt);
    if (l && same(r, u)) {
      const ok = r.ok, L = r.L;
      // the data shown: `ok` (`then`) with what that data's load gave
      r.ok = ok.map((f) => () => { r.ok = ok; f(s!.b, s!.x); });
      // (the journal's `set` around this one takes what this stores as the base: the base it has)
      if (L) set(L.b, L.t);
    } else if (l && u && V.get(abs(u)) === 304) throw new SinterError(304, null, '304 Not Modified');
    else set(d, t);
  };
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
export const refresh = (ms: number): ResExt => (r: VRes, pg: Page) => {
  const m = r.meta, k = () => { const n = pg.ps.x['$meta.' + r.name]; n != null && mark(pg, n); };
  // `wait`: until the next refresh; `due`: one fell due while hidden
  // `c`: the background load's request, if one runs
  let t: unknown, wait = ms, due = 0, c: AbortController | undefined;
  // a load of res.ts's (`refresh()`, a stream's reload) replaces the background one (main's: one load per resource at a
  // time): its request is aborted before the load's goes out, so a shared request (req-dedupe.ts) is not joined and
  // its older response is not stored, nor its version taken
  const load = r.load;
  r.load = () => (c?.abort(), load());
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
      const i = { signal: (c = new AbortController()).signal, priority: r.o.lo ? 'low' as const : void 0, v: 1 as const }, res = r.f ? null : await raw(u, { ...i, retry: false });
      if (gone()) return;
      const s = r.vs;
      if (res && s && same(r, u)) {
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
      // (replaced by a load of res.ts's: its clock, if it fails too, this one's)
      if (gone() || isAbort(e)) return void (pg.x || arm());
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
  // each load that stored data (res.ts's, embedded, this module's) starts the clock again
  r.ok.push(() => {
    wait = ms;
    arm();
  });
  const off = listen('visibilitychange', () => { if (due && !hidden()) { due = 0; void fire(); } });
  pg.o.push(() => { clear(t); off(); c?.abort(GONE); });
};
