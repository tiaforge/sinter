// `paginate` on a resource (docs/proposals/next-backend.md §1.5; main's src/paginate.ts), two extensions a page
// imports apart: `pager` for numbered pages (the page number, or with `numbered: 'offset'` the items to skip), the
// page kept in the URL or not (`model: $url.page`), and `append` (`next` adds the page after the last item, by its
// cursor). Each adds the page's query parameters to the resource's URL (`r.w`), so res.ts's own rule loads a page:
// the URL changed. `$meta.<name>` gets `page` (numbered), `pages`, `from`, `to`, `hasPrev`, `hasNext` when a page is
// stored; `page(name, target)` calls `r.p`.
//
// The resource's URL changing otherwise (a filter, `when`) starts again at the first page; with `model`, by deleting
// the parameter (a replace), except after Back or Forward (url.ts `ul.b`) and for the first URL after mount, which
// restore the URL's page. `model`: `page()` loads nothing itself, it writes the parameter (a push) and the pager
// follows it; the resource's dependencies include `$url.<model>` (the generator's part). Append: a reload asks for
// everything loaded so far in one request; appended data is not the URL's (`r.u` null), so res-cache.ts keeps only
// the first page. `page()` itself is res-page.ts's (task 1.12: the rest module's).
import { mark, type Page } from './core.js';
import { at, type Res, type ResExt, type ResMeta } from './res.js';
import type { Loc } from './url.js';

/**
 * What `page()` needs of a pager (res-page.ts, the rest module's, sets `r.p` from it): numbered, the `model`
 * parameter, the page of the last URL made, the page asked for (without `model`), the URL's page and its write;
 * append (`a`), the cursor of the `next` that loads.
 */
export interface Paged extends Res {
  pm?: { a?: 1; m?: string; q?: () => number; n?: (i: number) => void; u?: () => number; w?: (n: number, k: number) => void; x?: (v: Record<string, unknown>) => void; c?: ($: any) => Record<string, unknown> };
}

/** What the generator writes for `paginate: { numbered, size, model, params, more }` (from main's `Paginate`). */
export interface PagerOpts {
  /** `size`, and the parameter that sends it (`params.size`, `limit`) */
  z: number;
  l: string;
  /** the page parameter (`page`), or with `o` (`numbered: 'offset'`) the skip parameter (`offset`) */
  p: string;
  o?: 1;
  /** `model: $url.<m>` */
  m?: string;
  /** `more`: the response path that says whether more items follow */
  y?: string;
}

/** What the generator writes for `paginate: { append, size, params, directions, more }`. */
export interface AppendOpts {
  z: number;
  l: string;
  /** the cursor, read on the last item (`$.$p`) */
  c: ($: any) => Record<string, unknown>;
  /** the direction parameter, its `first` and `next` values */
  d: [string, string, string];
  y?: string;
}

/** `$meta.<name>` of a paginated resource. */
export interface PageMeta extends ResMeta {
  page?: number;
  pages: number | null;
  from: number | null;
  to: number | null;
  hasPrev: boolean;
  hasNext: boolean;
}

/** A property that keeps what is written and reads it through `g`. */
const kept = (g: (v: number | null) => number | null | undefined) => {
  let v: number | null = null;
  return { get: () => g(v), set: (x: number | null) => { v = x; } };
};

/**
 * Wraps `r.w`: `f` gives the page's parameters, added after the URL's own (the inline script's early request for a
 * page builds the same string: the resource's URL, `?` or `&`, then the parameters in `f`'s order); `reset` runs
 * when the URL without them changed, given whether it is not null and not the first URL made. Sets the meta's fields
 * (`from`, `to` read within `total`).
 */
export const wrap = (r: Res, reset: (h: boolean) => void, f: () => Record<string, unknown>): (() => boolean) => {
  const w = r.w, m = r.meta as PageMeta;
  let b: string | null | undefined, h = 0;
  // the range the last page received, read within the total, which removals lower (and a rollback raises again):
  // `to` cut to it, `from` 0 with it (`T > (total ?? T)`: false while either is null)
  Object.defineProperties(m, { from: kept((F) => m.to && F), to: kept((T) => (T! > (m.total ?? T!) ? m.total : T)) });
  Object.assign(m, { pages: null, hasPrev: false, hasNext: false });
  r.w = () => {
    const u = w();
    if (u !== b) {
      reset(!!h && u != null);
      h ||= +(u != null);
      b = u;
    }
    return u == null ? u : u + (u.includes('?') ? '&' : '?') + new URLSearchParams(f() as Record<string, string>);
  };
  // whether the URL without the page's parameters is the last one made
  return () => w() === b;
};

/** The page count a total makes (none: null); whether the response says more items follow (no `more` path: null). */
export const pages = (r: Res, z: number) => (r.meta.total != null ? Math.max(1, Math.ceil(r.meta.total / z)) : null);
export const more = (y: string | undefined, b: unknown) => (y && b ? !!at(y, b) : null);

/** Numbered pages (`paginate: { numbered, … }`). */
export const pager = (o: PagerOpts): ResExt => (r, pg: Page & { ul?: Loc }) => {
  const $ = pg.$, m = r.meta as PageMeta, z = o.z, M = o.m,
    // the URL's page (`?page=abc` is page 1)
    url = () => Math.max(parseInt($.$url[M!]) || 1, 1),
    write = (n: number, k: number) => { $.$u(M, ($.$url[M!] = n > 1 ? '' + n : null), k); mark(pg, pg.ps.x['$url.' + M]!); };
  // `n`: the page asked for (without `model`); `q`: the page of the last URL made
  let n = 1, q = 1;
  wrap(r, (h) => {
    n = 1;
    if (h && M && !pg.ul?.b && url() > 1) write(1, 1);
  }, () => ((q = M ? url() : n), { [o.p]: o.o ? (q - 1) * z : q, [o.l]: z }));
  m.page = 1;
  // (also called with no response when the page-load cache shows the last visit's page)
  r.ok.unshift((b) => {
    const k = r.data.length, p = pages(r, z), f = k ? (q - 1) * z + 1 : 0;
    Object.assign(m, { page: q, pages: p, from: f, to: k ? f + k - 1 : 0, hasPrev: q > 1, hasNext: more(o.y, b) ?? (p != null ? q < p : k >= z) });
  });
  // `page()` (r.p): res-page.ts, the rest module's (task 1.12)
  (r as Paged).pm = { m: M, q: () => q, n: (i) => { n = i; }, u: url, w: write };
};

/** Append (`paginate: { append, … }`): `page(name, 'next')` only (the compiler refuses any other target). */
export const append = (o: AppendOpts): ResExt => (r, pg) => {
  const m = r.meta as PageMeta, z = o.z, set = r.set, d = o.d,
    key = (x: any) => (r.o.k ? r.o.k.map((f) => x[f]).join('\x1f') : x);
  // `x`: the cursor of the `next` that loads; `a`: pages were appended; `k`: the items the last load brought
  let x: Record<string, unknown> | null = null, a = 0, k = 0;
  const same = wrap(r, () => { x = null; a = 0; }, () => ({ ...x, [o.l]: a ? Math.max(z, r.data.length) : z, [d[0]]: x ? d[2] : d[1] }));
  // a `next` page joins the items loaded (a key's item replaced where it was; in `order`: locale.ts `ordered`, the
  // extension before this one, sorts what it stores)
  r.set = (v, t) => {
    k = v?.length ?? 0;
    set(x && Array.isArray(v) ? [...new Map([...r.data, ...v].map((y) => [key(y), y])).values()] : v, t);
  };
  // after appending, a dependency's mark that leaves the URL as it was loads nothing (main's): the reload URL is not
  // the data's (`r.u` null)
  const c = r.c;
  r.c = (y) => { if (!a || !same()) c(y); };
  r.ok.unshift((b) => {
    const y = more(o.y, b), all = r.data.length;
    Object.assign(m, { pages: pages(r, z), from: +!!all, to: all, hasNext: x || !a ? y ?? k >= z : y ?? m.hasNext });
    if (x) { x = null; a = 1; }
    if (a) r.u = null;
  });
  // `page(name, 'next')` (r.p): res-page.ts, the rest module's (task 1.12)
  (r as Paged).pm = { a: 1, x: (v) => { x = v; }, c: o.c };
};
