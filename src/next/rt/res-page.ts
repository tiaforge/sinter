// `page(name, target)` on a paginated resource (res-pager.ts; main's src/paginate.ts): the rest module's part (task
// 1.12). `pagers(pg)` gives each of the page's pagers its `r.p`. Numbered: a computed target that is not a direction
// sets `$meta.<name>.error` and reports it; past the ends, and `next` while a page loads with no total known, nothing;
// with `model` the parameter is written (a push) and the pager follows it, else the page is loaded. Append: `next`
// loads the page after the last item, by its cursor.
import { mark, type Page } from './core.js';
import { SinterError } from './req.js';
import { fail } from './res.js';
import type { PageMeta, Paged } from './res-pager.js';

declare const __SN_DEV__: boolean | undefined;
/** the dev module's hooks are in (core.ts `DEV`) */
const DEV = typeof __SN_DEV__ == 'undefined' || __SN_DEV__;

/** `r.p` for every pager of page `pg` (once each). */
export function pagers(pg: Page & { rs?: Record<string, Paged> }): void {
  for (const r of Object.values(pg.rs ?? {})) {
    const s = r.pm, m = r.meta as PageMeta;
    if (!s || r.p) continue;
    r.p = s.a ? (g) => {
      if (g != 'next' || !m.hasNext || r.w() == null) return;
      const c = Object.create(pg.$);
      c.$p = r.data[r.data.length - 1];
      // null fields are left out, as a URL template's parameters
      s.x!(Object.fromEntries(Object.entries(s.c!(c) ?? {}).filter((e) => e[1] != null)));
      r.load();
    } : (g) => {
      // a computed target that is not a direction
      if (typeof g != 'number' && !/^(first|prev|next|last)$/.test(g)) {
        const e = (m.error = new SinterError(null, g, `page(${r.name}, ${JSON.stringify(g)}): not a direction`));
        fail(r, e, pg);
        return mark(pg, pg.ps.x['$meta.' + r.name]!);
      }
      if (r.w() == null) return;
      // `model`: from the page last asked for (after a failure, the page shown); past the ends, and `next` while a
      // page loads with no total known, nothing
      const M = s.m, q = s.q!(), from = M && !m.error ? q : m.page!, p = m.pages;
      if (g == 'prev' ? from <= 1 : g == 'next' ? (M && p != null ? from >= p : !m.hasNext || (!!M && m.loading)) : g == 'last' && p == null) {
        // (no total: the last page is not known, warning 30)
        if (DEV && g == 'last') pg.dv?.w(30, r.name);
        return;
      }
      let i = Math.max(1, Math.floor(typeof g == 'number' ? g : g == 'first' ? 1 : g == 'prev' ? from - 1 : g == 'next' ? from + 1 : p!));
      if (!M) { s.n!(i); r.load(); return; }
      if (p != null) i = Math.min(i, p);
      // the page asked for already: loaded again only after a failure
      if (i != q || i != s.u!()) s.w!(i, 4);
      else if (m.error) r.load();
    };
  }
}
