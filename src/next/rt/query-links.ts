// Same-page links (main's src/query-links.ts and the link part of src/links.ts): a plain click on a link to this page
// that changes only query parameters the page reads is handled in the page. A new history entry, `$url` read again,
// and everything follows as after Back or Forward (url-write.ts's `pop`), which is what loading the URL would show (a
// `model` (paginate) list loads the link's page). A `#hash` stays the browser's. Any other click is the browser's:
// another path or origin, `download`, a `target`, `rel="external"`, a modifier key, a prevented default (the page's
// handlers run first: they listen in the capture phase, this in the bubble phase), or a parameter the page does not
// read. `navigate()` to such a URL is the same (`$f.navigate`). Imported by pages with a link the build sees goes to
// the page, or a `navigate()` call (main's `IR.urlReads`), the rest module's: a click before it ran is a load.
import type { Page } from './core.js';
import { env, href, navigate, pushState, replace, replaceState } from './env.js';
import type { Loc } from './url.js';

/**
 * Same-page links on page `pg` (after url-write.ts's `writes(pg)`): `reads` the parameters the page reads. Once; called
 * again (the rest module's, after its handlers set the store functions anew) it adds `navigate` again.
 */
export function same(pg: Page & { ul?: Loc; fx?: object; ql?: object }, reads: string[]): void {
  const l = pg.ul;
  if (!l?.p) return;
  if (pg.ql) return void (pg.fx = { ...pg.fx, ...pg.ql });
  /** a query without the parameters `drop`, each name's values together in their order: equal for equal queries */
  const key = (u: URL, drop: string[] = []) => {
    const q = new URLSearchParams(u.search);
    for (const n of drop) q.delete(n);
    q.sort();
    return '' + q;
  };
  /** goes to `to` in the page when it may (true: done here, the browser does nothing); `rep`: in the current entry */
  const follow = (to: URL, rep?: boolean): boolean => {
    // what typing waits to commit goes into its own entry first: the link is compared with that URL
    l.f?.();
    const at = new URL(href());
    if (to.origin != at.origin || to.pathname != at.pathname || key(at, reads) != key(to, reads)) return false;
    // the same query: a `#hash` (the link's or the address bar's) is the browser's; else nothing changes
    if (key(at) == key(to)) return !(to.hash || at.hash);
    // a history call the browser refuses (Safari, too often): the URL is loaded as the link wrote it (`?` stays),
    // without its hash
    const u = to.href.replace(/#.*/, '');
    try { (rep ? replaceState : pushState)(u); } catch { (rep ? replace : navigate)(u); return true; }
    l.p!();
    // a native fragment navigation in the new entry: `:target`, `scroll-margin` and focus as in any page
    if (to.hash) env.fragment ? env.fragment(to.hash) : location.replace(to.hash);
    return true;
  };
  const n = pg.n, click = (e: MouseEvent) => {
    const a = (e.target as Element | null)?.closest?.('a[href],area[href]');
    if (!a || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || a.matches('[download],[target]:not([target=_self]),[rel~=external]')) return;
    let to: URL;
    try { to = new URL(a.getAttribute('href')!, href()); } catch { return; }
    if (follow(to)) e.preventDefault();
  };
  n.addEventListener('click', click as EventListener);
  pg.o.push(() => n.removeEventListener('click', click as EventListener));
  // `navigate()`: the same, else the browser's (fns.ts)
  pg.fx = { ...pg.fx, ...(pg.ql = { navigate: (u: string, o?: { replace?: boolean }) => { const to = new URL(u, href()); follow(to, o?.replace) || (o?.replace ? replace : navigate)(to.href); } }) };
}
