// `$url` (docs/proposals/next-backend.md §1.1; main's src/location.ts and the core's popstate): the page's query
// parameters, and the `:name` segments of the first of its path patterns that matches, as one object for the life of
// the page. Generated code writes a parameter through `$.$u(name, $.$url.name = v, kind?)` (`$.$l` for an array
// parameter: always a list), as main's compiler writes it: the value is normalized as a reload would read it and the
// write recorded. After the flush that follows, the query is written to the history once: a push when the strongest
// write of the pass asked for one (a user's event, not a keystroke; the compiler's kind for models and choices; the
// pager's `page()`), else a replace; nothing when the query did not change. Back and Forward read `$url` again in
// place, mark it, and write nothing (the pager reads `ul.b` to restore the URL's page there).
import { mark, type Page } from './core.js';
import { env, href, listen, micro, pushState, replaceState } from './env.js';
import { BAD_KEY } from '../../shared/keys.js';

/** History kinds, weakest first: replace, push (2, 3: typing and a number field's burst, for the typing module) */
export const REPLACE = 1, PUSH = 4;

/**
 * The event whose handlers run, and what they cause (events.ts sets it; an action's `then` restores it): a `$url`
 * write it causes pushes when it is the user's (`isTrusted`, or the testing env's `trusted`) and not `input`.
 */
export const U: { e: Event | null } = { e: null };

/** A page's `$url` writes (`pg.ul`): the strongest kind, Back, the history write. */
export interface Loc {
  /** the strongest kind asked for since the last history write */
  k: number;
  /** the flush running follows Back or Forward: nothing it causes resets a page or writes */
  b: 0 | 1;
  /** writes the changed parameters to the history with kind `k`; false when the query did not change */
  w(k: number): boolean;
  /** the typing module (typing.ts): takes a pass's kind (true: it commits later, or nothing); 0: Back drops its run */
  t?: (k: number) => boolean;
}

/** A value as the URL holds it: a string, or null for none (`false`, `null`, `''`, an object). */
const one = (v: unknown): string | null =>
  Object(v) === v || v == null || v === false || v === '' ? null : v === true ? '1' : '' + v;

/**
 * `$url` on page `pg` (the mount's first call; the wire pass's call does nothing): `pats` the page's path patterns
 * (`/article/:slug`), `arr` its array parameters (main's `IR.urlArrays`: lists, `[]` when absent).
 */
export function url(pg: Page & { ul?: Loc }, pats: string[] = [], arr: string[] = []): void {
  const $ = pg.$;
  if ($.$url) return;
  // (src/shared/url.ts `readUrl`'s rule, with the array parameters: the last of a repeated name, then the lists, then
  // the segments of the first pattern with as many segments whose literal ones are equal)
  const read = () => {
    const u = new URL(href()), q = u.searchParams, o = Object.create(null), s = u.pathname.split('/').filter(Boolean);
    for (const [k, v] of q) if (!BAD_KEY.test(k)) o[k] = v;
    for (const n of arr) o[n] = q.getAll(n);
    pats.some((p) => {
      const w = p.split('/').filter(Boolean);
      return w.length == s.length && w.every((x, i) => x[0] == ':' || x == s[i]) && w.forEach((x, i) => {
        if (x[0] == ':') try { o[x.slice(1)] = decodeURIComponent(s[i]!); } catch { o[x.slice(1)] = s[i]; }
      }) == null;
    });
    return o;
  };
  const $url = ($.$url = read()), c = new Set<string>(), segs = pats.join('/').split('/');
  let s = 0;
  const sched = () => s || ((s = 1), micro(end));
  const end = (): void => {
    // after the flush the writes caused (and its rounds)
    if (pg.f) return micro(end);
    const k = l.k;
    s = l.k = l.b = 0;
    if (k && !l.t?.(k)) l.w(k < PUSH ? REPLACE : PUSH);
  };
  const note = (n: string, k: number) => {
    const e = U.e;
    if (!segs.includes(':' + n)) c.add(n);
    l.k = Math.max(l.k, k || (e && (env.trusted ? env.trusted(e) : e.isTrusted) && e.type != 'input' ? PUSH : REPLACE));
    sched();
  };
  const l: Loc = (pg.ul = {
    k: 0, b: 0,
    w(k) {
      const u = new URL(href()), q = new URLSearchParams();
      // a changed parameter's values where its first key was, else at the end
      const put = (n: string) => { if (!q.has(n)) for (const x of [$url[n] ?? []].flat()) q.append(n, x); };
      for (const [n, v] of u.searchParams) c.has(n) ? put(n) : q.append(n, v);
      c.forEach(put);
      c.clear();
      if ('' + q == '' + u.searchParams) return false;
      u.search = '' + q;
      // browsers refuse history calls made too often (Safari throws): `$url` keeps the value
      try { (k < PUSH ? replaceState : pushState)(u.href); } catch (e) { pg.err?.(e); }
      return true;
    },
  });
  // a list written to one value keeps its last item, as a reload of its repeated keys reads it
  $.$u = (n: string, v: unknown, k = 0) => {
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
  pg.o.push(listen('popstate', () => {
    // what typing waits to commit is dropped
    l.t?.(0);
    for (const k in $url) delete $url[k];
    Object.assign($url, read());
    c.clear();
    l.k = 0;
    l.b = 1;
    mark(pg, pg.ps.x.$url!);
    sched();
  }));
}
