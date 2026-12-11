// @ts-nocheck -- the lean runtime, ported from bench/lean (docs/proposals/redesign-notes/lean-direct.md); typed in a later pass
// The direct runtime's pagination (sinter's paginate.ts): imported only by pages with a paginated resource, whose
// resource options carry it as `pager`.
import { pick, sub, untrack, X } from './rt.js';
import { withParams } from '../runtime/url.js';
import { base as pageBase, pageParams, toPage } from '../runtime/pages.js';

export const pager = {
  toPage,
  /** the request URL of page `page` (`q`: a keyset page's own parameters) */
  request: (u, pg, page, q) => withParams(u, pg.mode == 'numbered' ? pageParams(pg, page) : q ?? pageBase(pg, 'first')),
  /** sinter's `received`: the items' positions and whether there is more either way, into `meta`; the first and last item */
  received(meta, v, body, page, dir, pg, total, picked) {
    const t = total ? (picked ? body : pick(body, total)) : null, n = Array.isArray(v) ? v.length : 0;
    const more = pg.more ? pick(body, pg.more) : undefined, full = more ?? n >= pg.size;
    const pages = t != null ? Math.max(1, Math.ceil(t / pg.size)) : null;
    let from, to, hasPrev, hasNext;
    if (pg.mode == 'numbered' || dir == 'page') {
      from = n ? (page - 1) * pg.size + 1 : 0; to = n ? from + n - 1 : 0;
      hasPrev = page > 1; hasNext = more ?? (pages != null ? page < pages : full);
    } else if (dir == 'next') {
      from = n && meta.to != null ? meta.to + 1 : n ? null : 0; to = n ? (from != null ? from + n - 1 : null) : 0;
      hasPrev = true; hasNext = full;
    } else if (dir == 'prev') {
      hasNext = true;
      if (!full) { from = n ? 1 : 0; to = n; hasPrev = false; }
      else { to = meta.from != null ? meta.from - 1 : null; from = to != null ? to - n + 1 : null; hasPrev = more ?? (from == null || from > 1); }
    } else { from = n ? 1 : 0; to = n; hasPrev = false; hasNext = full; }
    Object.assign(meta, { page, pages, total: t ?? null, from, to, hasPrev, hasNext });
    return [v?.[0] ?? null, v?.[n - 1] ?? null];
  },
  /** `page(name, target)`: a page number, or first, prev, next, last */
  turn(target, { $, o, meta, pg, ends, ident, pm, on, busy, go }) {
    const pages = meta.pages ?? null;
    if (pg.model) {
      // `model` (paginate): page() loads nothing; it writes the page it moves to (a push) and the pager follows. prev
      // and next count from the page last requested (after a failure, the page shown); past the ends, and `next`
      // while a page loads with no total known, they do nothing; `when` false: no list to move
      const from = pm.bad ? meta.page ?? 1 : pm.n;
      if (!on || (target == 'prev' ? from <= 1 : target == 'next' && (pages != null ? from >= pages : busy || !meta.hasNext)) || (target == 'last' && pages == null)) return;
      let n = Math.max(1, Math.floor(typeof target == 'number' ? target : target == 'first' ? 1 : target == 'prev' ? from - 1 : target == 'next' ? from + 1 : pages));
      if (pages != null) n = Math.min(n, pages);
      // the page asked for already: loaded again only after a failure (the URL does not change)
      if (n == pm.n && n == toPage($.$url[pg.model])) return void (pm.bad && go(ident(n, null), n, 'page'));
      return X.loc.set(pg.model, n > 1 ? '' + n : null, 4);
    }
    const cur = meta.page ?? 1;
    const n = typeof target == 'number' ? target : target == 'first' ? 1 : target == 'prev' ? cur - 1 : target == 'next' ? cur + 1 : pages ?? cur;
    if (n < 1 || (pages != null && n > pages)) return;
    let q;
    if (pg.mode == 'numbered' || typeof target == 'number' || target == 'first') q = pg.mode == 'numbered' ? null : pageBase(pg, 'first');
    else {
      const item = target == 'prev' ? ends[0] : ends[1];
      q = { ...(pg.cursor != null ? o.cursor(sub($, { $p: item })) : {}), ...pageBase(pg, target == 'prev' ? 'prev' : 'next') };
    }
    const id = untrack(() => ident(n, q));
    if (id != null) go(id, n, typeof target == 'number' ? 'page' : target);
  },
};
