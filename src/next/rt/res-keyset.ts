// Keyset pages (`paginate: { keyset, … }`; main's src/paginate.ts, its keyset mode): `first`, `prev`, `next`, `last`
// by the cursor read on the first or last item shown (null fields left out, as a URL template's parameters), each
// with its direction value; with `jump: true` (`j`, the parameter of the items to skip) `page(name, n)` jumps to page
// n by the skip and the `first` direction, and `$meta.<name>.page` is the page that holds the last item shown. The
// page's parameters join the URL through res-pager.ts's `wrap` (a reload repeats the page shown; the URL changing
// otherwise starts again at the first page). Positions (`from`, `to`) follow main's: counted from where the move
// started, null where they cannot be known. `page()` (`r.p`) is set here: no page with keyset is split for it yet.
import { mark, type Page } from './core.js';
import { SinterError } from './req.js';
import { fail, type ResExt } from './res.js';
import { more, pages, wrap, type PageMeta } from './res-pager.js';

/** What the generator writes for `paginate: { keyset, size, jump, params, directions, more }`. */
export interface KeysetOpts {
  z: number;
  l: string;
  /** the cursor, read on the boundary item (`$.$p`) */
  c: ($: any) => Record<string, unknown>;
  /** the direction parameter, then its `first`, `prev`, `next`, `last` values */
  d: [string, string, string, string, string];
  /** `jump: true`: the parameter of the items to skip */
  j?: string;
  y?: string;
}

/** A move: its direction (`page`: a jump), page, parameters, and the positions before it. */
interface Move { d: string; n: number; p: Record<string, unknown>; f: number | null; t: number | null }

const DIRS = ['first', 'prev', 'next', 'last'];

export const keyset = (o: KeysetOpts): ResExt => (r, pg: Page) => {
  const m = r.meta as PageMeta, z = o.z, d = o.d,
    to = (g: string, c?: Record<string, unknown>): Move => ({ d: g, n: 1, p: { ...c, [o.l]: z, [d[0]]: d[DIRS.indexOf(g) + 1] }, f: m.from, t: m.to });
  // `q`: the move the URL asks for; `v`: the move of the page shown
  let q = to('first'), v = q;
  wrap(r, () => { q = to('first'); }, () => q.p);
  if (o.j) m.page = 1;
  r.ok.unshift((b) => {
    v = q;
    const n = r.data.length, y = more(o.y, b), full = y ?? n >= z, p = pages(r, z), T = m.total;
    let f: number | null = null, t: number | null = null, hp = false, hn = false;
    if (v.d == 'page') {
      f = n ? (v.n - 1) * z + 1 : 0; t = n ? f + n - 1 : 0; hp = v.n > 1; hn = y ?? (p != null ? v.n < p : full);
      m.page = v.n;
    } else if (v.d == 'first') { f = +!!n; t = n; hn = full; }
    else if (v.d == 'next') {
      // past the end: nothing to count
      f = n && v.t != null ? v.t + 1 : n ? null : 0; t = n ? (f != null ? f + n - 1 : null) : 0; hp = true; hn = full;
    } else if (v.d == 'prev') {
      hn = true;
      if (!full) { f = +!!n; t = n; }
      else { t = v.f != null ? v.f - 1 : null; f = t != null ? t - n + 1 : null; hp = y ?? (f == null || f > 1); }
    } else if (T != null) { t = T; f = T - n + 1; hp = f > 1; }
    else hp = full;
    // with jumps: the page that holds the last item shown
    if (o.j && v.d != 'page') m.page = t != null ? Math.max(1, Math.ceil(t / z)) : null!;
    Object.assign(m, { pages: p, from: f, to: t, hasPrev: hp, hasNext: hn });
  });
  r.p = (g) => {
    const why = typeof g == 'number' ? !o.j && 'keyset pagination cannot jump to a page number; add `jump: true` to paginate'
      : !DIRS.includes(g) && 'not a direction';
    if (why) {
      const e = (m.error = new SinterError(null, g, `page(${r.name}, ${JSON.stringify(g)}): ${why}`));
      console.warn('sinter: ' + e.message);
      fail(r, e, pg);
      return mark(pg, pg.ps.x['$meta.' + r.name]!);
    }
    // nowhere to go: prev and next do nothing past the ends (before the first load too)
    if (r.w() == null || (g == 'prev' ? !m.hasPrev : g == 'next' && !m.hasNext)) return;
    if (typeof g == 'number') {
      let i = Math.max(1, Math.floor(g));
      if (m.pages != null) i = Math.min(i, m.pages);
      q = { d: 'page', n: i, p: { [o.j!]: (i - 1) * z, [o.l]: z, [d[0]]: d[1] }, f: null, t: null };
    } else {
      const x = g == 'next' ? r.data[r.data.length - 1] : g == 'prev' ? r.data[0] : undefined;
      let c: Record<string, unknown> | undefined;
      if (x !== undefined) {
        const s = Object.create(pg.$);
        s.$p = x;
        c = Object.fromEntries(Object.entries(o.c(s) ?? {}).filter((e) => e[1] != null));
      }
      q = to(g, c);
    }
    r.load();
  };
};
