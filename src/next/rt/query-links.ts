// Same-page links (main's src/query-links.ts and the link part of src/links.ts): a plain click on a link to this page
// that changes only query parameters the page reads is handled in the page. A new history entry, `$url` read again,
// and everything follows as after Back or Forward (url-write.ts's `pop`), which is what loading the URL would show (a
// `model` (paginate) list loads the link's page). A `#hash` stays the browser's. Any other click is the browser's:
// another path or origin, `download`, a `target`, `rel="external"`, a modifier key, a prevented default (the page's
// handlers run first: they listen in the capture phase, this in the bubble phase), or a parameter the page does not
// read. `navigate()` to such a URL is the same (`$f.navigate`). On the navigation chain (nav.ts): with the Navigation
// API, from the browser's `navigate` event, which it intercepts; `$url` is read from the URL navigated to, which the
// page's URL is until the address bar shows it (`ul.at`: WebKit may commit it after the handler ran). Imported by pages
// with a link the build sees goes to the page, or a `navigate()` call (main's `IR.urlReads`), the rest module's: a
// click on such a link before it ran is held by the first render (split.ts `hold`) and followed here once it ran.
import type { Page } from './core.js';
import { env, navigate, pushState, replace, replaceState } from './env.js';
import { ask, api, chain, via, type Intent, type NavEv } from './nav.js';
import { REPLACE, type Loc } from './url.js';

/** Same-page links on page `pg` (after url-write.ts's `writes(pg)`): `reads` the parameters the page reads. Once. */
export function same(pg: Page & { ul?: Loc; ql?: 1 }, reads: string[]): void {
  const l = pg.ul;
  if (!l?.p || pg.ql) return;
  pg.ql = 1;
  /** a query without the parameters `drop`, each name's values together in their order: equal for equal queries */
  const key = (u: URL, drop: string[] = []) => {
    const q = new URLSearchParams(u.search);
    for (const n of drop) q.delete(n);
    q.sort();
    return '' + q;
  };
  /**
   * Whether intent `i` is the page's: 0 not (another page, a parameter the page does not read, a `#hash` with the same
   * query, the URL shown again without a trigger: a script's reload), 1 the URL shown (nothing changes), 2 another query.
   */
  const mine = (i: Intent, to: URL): number => {
    const at = new URL(l.h!());
    if (to.origin != at.origin || to.pathname != at.pathname || key(at, reads) != key(to, reads)) return 0;
    return key(at) != key(to) ? 2 : to.hash || at.hash || !i.trigger ? 0 : 1;
  };
  /** the new entry is there: `$url` read again from `to` (not from the address bar, which the browser may update later) */
  const arrive = (to: URL) => {
    l.at = to.href.replace(/#.*/, '');
    l.p!(l.at);
    // a native fragment navigation in the new entry: `:target`, `scroll-margin` and focus as in any page
    if (to.hash) env.fragment ? env.fragment(to.hash) : location.replace(to.hash);
  };
  // (next-page data asks it: a link this page answers itself requests nothing ahead, prefetch.ts)
  (pg as { sm?: (to: URL, t: Element) => boolean }).sm = (to, t) => mine({ to: to.href, trigger: t } as Intent, to) > 0;
  const c = chain(pg);
  // a link or `navigate()` (without the Navigation API): done here when it may (true: the browser does nothing)
  c.s = (i) => {
    // what typing waits to commit goes into its own entry first: the link is compared with that URL
    l.f?.();
    const to = new URL(i.to), m = mine(i, to);
    if (m < 2) return !!m;
    // a history call the browser refuses (Safari, too often): the URL is loaded as the link wrote it (`?` stays),
    // without its hash
    const u = to.href.replace(/#.*/, ''), rep = i.kind == 'replace';
    try { (rep ? replaceState : pushState)(u); } catch { (rep ? replace : navigate)(u); return true; }
    arrive(to);
    return true;
  };
  // the browser's `navigate` event: it makes the entry (`intercept()`); the scroll position and focus stay
  c.e = (e: NavEv, i) => {
    const to = new URL(i.to), m = mine(i, to), N = api();
    if (!m) return;
    // what typing waits to commit goes into its own entry first, which a history call inside this event would abort:
    // this one is cancelled, typing commits, and the link is followed again (its guards were asked)
    if (l.t?.(REPLACE) && N) {
      e.preventDefault();
      l.f!();
      ask(i.to);
      via(N, i.to, i.kind, i.trigger);
    } else if (m < 2) e.preventDefault();
    else e.intercept({ scroll: 'manual', focusReset: 'manual', handler: async () => arrive(to) });
    return true;
  };
}
