// Resources (docs/proposals/next-backend.md §1.5): load a URL, keep the data copy-on-write (a load replaces the array:
// a kept row is the same object only if an extension kept it), mark `$r.<name>` / `$meta.<name>`. A resource is made
// once per page and name: the mount runs twice (paint pass, wire pass), and the second call gets the same one back and
// only binds its reload on the URL's dependencies. Main's behaviour (src/runtime/app.ts `createLoader`): a URL that
// did not change loads nothing; a new one aborts the load it supersedes; `when` false (or no URL) empties it, not
// loaded; a load that needs the API's token, with none stored, is not sent and the resource is loaded, empty (the
// token module sets `R.so`); a failed load keeps the data and sets `$meta.<name>.error`; typing waits for a pause.
//
// Marks go through core's `mark()` whatever the pass: data that arrives before the wire pass is core's and list.ts's
// to render at paint-pass cost (DECISIONS: coordinator rule after 1.1); nothing here forces work.
//
// Extensions (`ResOpts.x`, e.g. res-cache.ts `cache(…)`) are called once, at creation, before the first load: they
// read `r.o`, `r.w()` (the URL now), set data with `r.set()` and hear each successful load through `r.ok` (with the
// response). An extension may replace `r.w` (res-pager.ts adds the page's parameters), `r.set`, and the load itself
// (`r.f`: res-call.ts, a resource an action function feeds).
//
// The URL and `when` are read in the scope current where the resource is made (the generator makes a resource
// declared inside a `data-sn-state` element inside that element's `state()`, so they read `$s<sid>`); `$r` and
// `$meta` are the page scope's.
import { C, DRAW, bind, mark, type Fn, type Page } from './core.js';
import { clear, now, timeout } from './env.js';
import { GONE, R, isAbort, send, toError, type DrawR, type SendInit, type SinterError } from './req.js';

/** A resource's state as bindings read it: `$.$r.<name>` is `data`, `$.$meta.<name>` is `meta`. */
export interface ResMeta {
  loading: boolean;
  /** the last load's error (`SinterError`), null after a load that worked */
  error: SinterError | null;
  /** when the server last answered (as main's: null before a load on this page, so cached data is not "loaded") */
  loadedAt?: Date | null;
  /** the count `total` names in the response; null without one (docs/diagnostics.md SN303: every field there from the mount, as main's) */
  total?: number | null;
  /** the worst state of the streams that feed it (sync.ts); null without one */
  live?: unknown;
}

/** A resource at run time (what extensions and `instance(doc).resource(name)` see). */
export interface Res {
  name: string;
  /** the data, copy-on-write: a kept row compares by identity */
  data: any;
  meta: ResMeta;
  /** loads again now (the URL as it is now) */
  load(): Promise<void>;
  /** what the generator wrote (extensions read `s`, `t`, `k`...) */
  o: ResOpts;
  /** the URL of the data: the last load's (null: none, `when` false) */
  u: string | null;
  /** the URL as it is now (null: `when` false or no URL) */
  w(): string | null;
  /** replaces the data (and the total, with `total`) and marks `$r.<name>` */
  set(data: any, total?: number | null): void;
  /**
   * called after each load that stored a response, with the response (`more`: res-pager.ts reads it) and the data that
   * load stored (a page of a paginated one: act.ts's `then` gives it as `$result`); res-cache.ts calls them with
   * neither for the data it shows
   */
  ok: Array<(body: unknown, data: unknown) => void>;
  /** the reload's binding: loads if the URL changed; `y`: only keystrokes changed it, so once typing pauses */
  c(y?: boolean): void;
  /** `page(name, target)`: res-pager.ts sets it on a paginated resource */
  p?: (target: string | number) => void;
  /** the load: `send` unless an extension replaced it (res-call.ts); a replaced load is never skipped signed out */
  f?: (u: string, i: SendInit) => Promise<unknown>;
}

/**
 * An extension of one resource (res-cache.ts `cache(…)`, res-pager.ts `pager(…)`, …): called once when the resource
 * is made, before its first load; it hooks into it through the fields of `Res`.
 */
export type ResExt = (r: Res, pg: Page) => void;

/** What the generator writes for a resource (from main's `ResourceDef`). */
export interface ResOpts {
  /** the dependency nodes of the URL and `when`: a mark that reaches them loads again if the URL changed */
  d?: number[];
  /** `when`: no request while false */
  w?: Fn;
  /** key fields (`ResourceDef.key`); absent: a single object */
  k?: string[];
  /** `select`: the path in the response where the data is */
  s?: string;
  /** `total`, `order` (`ResourceDef.total` / `order`) */
  t?: string;
  o?: string;
  /** empty, it is `[]` (`ResourceDef.ls`) */
  ls?: 1;
  /** low priority (`ResourceDef.lo`) */
  lo?: 1;
  /** extensions, in order */
  x?: ResExt[];
}

/** How long typing must pause before a URL it changed loads (main's `TYPING`). */
export const TYPING = 250;

/**
 * A failed load is reported here after `$meta.<name>.error` is set (fail.ts: the `sn-error` event, then `onError`; a
 * signed-out skip and an abort are not failures).
 */
export const onFail: { f?: (r: Res, e: SinterError, pg: Page) => void } = {};

/** Reports a failure through `onFail`; before fail.ts has loaded (the page's rest module), once it has (split.ts). */
export function fail(r: Res, e: SinterError, pg: Page & { wt?: Array<() => void>; nd?: () => void }): void {
  if (onFail.f) return onFail.f(r, e, pg);
  (pg.wt ??= []).push(() => onFail.f?.(r, e, pg));
  pg.nd?.();
}

/**
 * The live pages with resources, by root (`pg.n`): api.ts's `instance(root).resource(name)` and `signOut()` find
 * them here. A page is added when it makes its first resource and removed when it is destroyed. One map for the
 * document, whichever page's script holds this copy of the runtime: with swaps (rt/swap.ts), the next page's app code
 * runs before the commit and finds the page shown until then, as with main's one runtime.
 */
export const pages: Map<ParentNode, Page> = ((globalThis as any).sn$L ??= new Map());

/** The value at dotted `path` in `v` (`v` itself for none). */
export const at = (path: string | undefined, v: any): any => (path ? path.split('.').reduce((x, k) => x?.[k], v) : v);

let K: Intl.Collator | undefined;

/** Sorts list `d` in place by `o.o` (`order`: nulls last, strings by a numeric collator; stable); returns it. */
export function sort(o: ResOpts, d: any[]): any[] {
  if (o.o) {
    const f = o.o.replace(/^-/, ''), s = o.o[0] == '-' ? -1 : 1;
    d.sort((p: any, q: any) => {
      const x = p[f], y = q[f];
      return x == null || y == null ? +(x == null) - +(y == null)
        : s * (typeof x == 'string' && typeof y == 'string' ? (K ??= new Intl.Collator(void 0, { numeric: true })).compare(x, y) : +(x > y) - +(x < y));
    });
  }
  return d;
}

/**
 * Resource `name` of page `pg`: `url` (main's compiled `u`) gives the URL in the page scope. Made once per page (the
 * mount runs twice: the wire pass gets the same one back). Loads at once; marks `$r.<name>` / `$meta.<name>`
 * (`pg.ps.x`) when its data / meta change.
 */
export function resource(pg: Page, name: string, url: Fn, o: ResOpts): Res {
  let all: Record<string, Res> = (pg as any).rs;
  if (!all) {
    all = (pg as any).rs = {};
    pages.set(pg.n, pg);
    pg.o.push(() => { pages.get(pg.n) == pg && pages.delete(pg.n); });
  }
  let r = all[name];
  if (!r) {
    const $ = pg.$, s = C.s ?? $, meta: ResMeta = { loading: false, error: null, total: null, live: null, loadedAt: null },
      mk = (p: string) => { const n = pg.ps.x[p + name]; n != null && mark(pg, n); },
      empty = () => (o.k || o.ls ? [] : null),
      m = () => mk('$meta.'),
      so = (u: string) => !r!.f && R.so?.(u);
    // `n`: the current load (a response of another is dropped); `t`: the typing timer
    let c: AbortController | null = null, n = 0, t: unknown;
    const go = async (u: string | null): Promise<void> => {
      // a page gone loads nothing (a refresh afterwards: a timer, app code)
      if (pg.x) return;
      r!.u = u;
      c?.abort();
      c = null;
      const k = ++n;
      // off, or signed out: no request; signed out is loaded (empty), off is not
      if (u == null || so(u)) {
        r!.set(empty(), null);
        meta.error = null;
        meta.loadedAt = u == null ? null : new Date(now());
        meta.loading = false;
        return m();
      }
      const a = (c = new AbortController()),
        // the inline script's response the draw module drew (handover.ts): stored now, as loaded, so the paint pass
        // renders (and adopts) what the draw drew; the load below still takes the response (signature checked), and
        // the same response is not stored twice (`u` set: taken)
        e = DRAW && !r!.f && (R as DrawR).ed?.(u);
      e ? got(e.b) : meta.loading || ((meta.loading = true), m());
      try {
        const b = await (r!.f ?? send)(u, { signal: a.signal, priority: o.lo ? 'low' : void 0, v: 1 });
        if (k == n && !(e && e.u)) got(b);
      } catch (x) {
        if (k != n || isAbort(x)) return;
        // a 401 that took the token: signed out, as if not sent
        if ((x as SinterError).status == 401 && so(u)) return go(u);
        meta.error = toError(x);
        fail(r!, meta.error, pg);
      } finally {
        if (k == n) { c = null; meta.loading = false; m(); }
      }
    };
    /** stores a response's body `b` (select, keys, order, total), loaded */
    const got = (b: unknown) => {
      let d = at(o.s, b);
      if (o.k || o.ls) {
        d = Array.isArray(d) ? d : [];
        // one row per key (a duplicate replaces the first); then `order`, nulls last, strings by a numeric collator
        if (o.k) d = [...new Map(d.map((x: any) => [o.k!.map((f) => x[f]).join('\x1f'), x])).values()];
        sort(o, d);
      }
      meta.error = null;
      meta.loadedAt = new Date(now());
      const v = o.t && at(o.t, b);
      r!.set((d ??= null), v == null ? null : +v);
      for (const f of r!.ok) f(b, d);
    };
    const changed = (y?: boolean) => {
      t && clear(t);
      t = y ? timeout(() => changed(), TYPING, 'debounce') : 0;
      if (y) return;
      const u = r!.w();
      u !== r!.u && go(u);
    };
    r = all[name] = {
      name, data: empty(), meta, o, u: null, ok: [], c: changed,
      load: () => go(r!.w()),
      w() {
        try { return o.w && !o.w(s) ? null : url(s); } catch (e) { pg.err?.(e); return null; }
      },
      set(d, v) {
        r!.data = d;
        // (a write that removes an item changes the total: `$meta.<name>` too)
        if (o.t && meta.total !== v) { meta.total = v; m(); }
        mk('$r.');
      },
    };
    Object.defineProperty(($.$r ??= {}), name, { get: () => r!.data, enumerable: true });
    ($.$meta ??= {})[name] = meta;
    // the page is gone: its loads end with the shared reason and nothing they bring is kept
    pg.o.push(() => { n++; t && clear(t); c?.abort(GONE); });
    for (const x of o.x ?? []) x(r, pg);
  }
  // paint pass: the first load; wire pass and after: an effect on the URL's dependencies (`C.t`: only keystrokes)
  bind(o.d ?? [], () => r!.c(C.t));
  return r;
}
