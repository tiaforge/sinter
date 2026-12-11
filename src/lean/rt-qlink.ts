// @ts-nocheck -- the lean runtime, typed in a later pass
// Same-page links (sinter's query-links.ts, its rules without sinter's link chain): a plain click on a link to this
// page that changes only query parameters the page reads (`reads`, the IR's `urlReads`) is handled in the page: a new
// history entry, `$url` read again, and everything follows as after Back. A `#hash` with the same query stays the
// browser's; so does any other click: another path or origin, `download`, a `target`, `rel="external"`, a modifier
// key, a prevented default, a parameter the page does not read, a history call the browser refuses. What typing waits
// to commit goes into its own entry first. Imported only by pages with such a link and without `sn-navigate` guards
// (those load sinter's module, which asks them).
import { X, onEnd } from './rt.js';
import * as sys from './env.js';

/** a query without the parameters `drop`, each name's values in their order: equal for equal queries */
const key = (u, drop = []) => {
  const q = new URLSearchParams(u.search);
  for (const n of drop) q.delete(n);
  q.sort();
  return '' + q;
};

export function qlinks(reads) {
  /** goes to `to` in the page when it may: true when done here (or nothing to do), false when the browser should follow it */
  const follow = (to, replace, trigger) => {
    X.ty?.finish();
    const at = new URL(X.loc.href());
    if (to.origin != at.origin || to.pathname != at.pathname || key(at, reads) != key(to, reads)) return false;
    // the same query: a `#hash` is the browser's; else nothing changes (a script's navigate() to the URL shown, without
    // an element, is a reload: the browser's)
    if (key(at) == key(to)) return !(to.hash || at.hash) && !!trigger;
    const href = to.href.replace(/#.*/, '');
    // a history call the browser refuses (Safari, too often): the URL loads, as the link wrote it
    try { replace ? sys.replaceState(href) : X.loc.push(href); } catch { sys.navigate(href); return true; }
    X.loc.arrive(to.href);
    // a native fragment navigation in the new entry: `:target`, `scroll-margin` and focus as in any page
    if (to.hash) sys.fragment(to.hash);
    return true;
  };
  X.ql = follow;
  const click = (e) => {
    const a = e.target?.closest?.('a[href],area[href]');
    if (!a || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || a.matches('[download],[target]:not([target=_self]),[rel~=external]')) return;
    let to;
    try { to = new URL(a.getAttribute('href'), X.loc.href()); } catch { return; }
    if (follow(to, false, a)) e.preventDefault();
  };
  document.addEventListener('click', click);
  onEnd(() => { document.removeEventListener('click', click); X.ql = null; });
}
