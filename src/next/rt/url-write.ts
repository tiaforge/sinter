// `$url` writes (url.ts, docs/proposals/next-backend.md §1.1; main's src/location.ts and the core's popstate): the rest
// module's part (task 1.12). Generated code writes a parameter through `$.$u(name, $.$url.name = v, kind?)` (`$.$l` for
// an array parameter: always a list), as main's compiler writes it: the value is normalized as a reload would read it
// and the write recorded. After the flush that follows, the query is written to the history once: a push when the
// strongest write of the pass asked for one (a user's event, not a keystroke; the compiler's kind for models and
// choices; the pager's `page()`), else a replace; nothing when the query did not change. Back and Forward read `$url`
// again in place, mark it, and write nothing (the pager reads `ul.b` to restore the URL's page there); a Back before
// this ran is read as it runs.
import { mark, type Page } from './core.js';
import { env, href, listen, micro, pushState, replaceState } from './env.js';
import { PUSH, REPLACE, U, type Loc } from './url.js';

declare const __SN_DEV__: boolean | undefined;
/** the dev module's hooks are in (core.ts `DEV`: false in a build) */
const DEV = typeof __SN_DEV__ == 'undefined' || __SN_DEV__;

/** A value as the URL holds it: a string, or null for none (`false`, `null`, `''`, an object). */
const one = (v: unknown): string | null =>
  Object(v) === v || v == null || v === false || v === '' ? null : v === true ? '1' : '' + v;

/** `$url`'s writes and Back / Forward on page `pg` (after `url(pg)`), once. */
export function writes(pg: Page & { ul?: Loc }): void {
  const $ = pg.$, l = pg.ul;
  if (!l || $.$u) return;
  const $url = $.$url, c = new Set<string>(), segs = l.g;
  let s = 0;
  const sched = () => s || ((s = 1), micro(end));
  const end = (): void => {
    // after the flush the writes caused (and its rounds)
    if (pg.f) return micro(end);
    const k = l.k;
    s = l.k = l.b = 0;
    if (k && !l.t?.(k)) l.w(k < PUSH ? REPLACE : PUSH);
    l.a?.();
  };
  const note = (n: string, k: number) => {
    const e = U.e;
    if (!segs.includes(':' + n)) c.add(n);
    l.k = Math.max(l.k, k || (e && (env.trusted ? env.trusted(e) : e.isTrusted) && e.type != 'input' ? PUSH : REPLACE));
    sched();
  };
  // the page's URL: a same-page navigation's until the address bar shows it (query-links.ts)
  l.h = () => { const h = href(); return l.at && h != l.at ? l.at : ((l.at = ''), h); };
  l.w = (k) => {
    const u = new URL(l.h!()), q = new URLSearchParams();
    // a changed parameter's values where its first key was, else at the end
    const put = (n: string) => { if (!q.has(n)) for (const x of [$url[n] ?? []].flat()) q.append(n, x); };
    for (const [n, v] of u.searchParams) c.has(n) ? put(n) : q.append(n, v);
    c.forEach(put);
    c.clear();
    if ('' + q == '' + u.searchParams) return false;
    u.search = '' + q;
    // browsers refuse history calls made too often (Safari throws): `$url` keeps the value
    try { (k < PUSH ? replaceState : pushState)(u.href); } catch (e) { if (DEV && pg.dv) pg.dv.w(26, u.href, (e as Error)?.message ?? e); else pg.err?.(e); }
    return true;
  };
  // a list written to one value keeps its last item, as a reload of its repeated keys reads it
  $.$u = (n: string, v: unknown, k = 0) => {
    // (an object: the dev module's warning 27)
    if (DEV) { const y = [$url[n]].flat().pop(); if (Object(y) === y) pg.dv?.w(27, n); }
    const x = one([$url[n]].flat().pop());
    x == null ? delete $url[n] : ($url[n] = x);
    note(n, k);
    return v;
  };
  $.$l = (n: string, v: unknown, k = 0) => {
    $url[n] = [$url[n]].flat().map(one).filter((y) => y != null);
    note(n, k);
    return v;
  };
  const pop = (u?: unknown) => {
    // what typing waits to commit is dropped
    l.t?.(0);
    for (const k in $url) delete $url[k];
    // (`u`: a same-page navigation's URL, read before the address bar shows it: url.ts reads env's href)
    const e = env.href;
    if (typeof u == 'string') env.href = () => u;
    try { Object.assign($url, l.r()); } finally { env.href = e; }
    c.clear();
    l.k = 0;
    l.b = 1;
    mark(pg, pg.ps.x.$url!);
    sched();
  };
  pg.o.push(listen('popstate', (l.p = pop)));
  // Back or Forward before this ran: read now
  if (JSON.stringify(l.r()) != JSON.stringify($url)) pop();
}
