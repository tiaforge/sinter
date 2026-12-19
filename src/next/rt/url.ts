// `$url` (docs/proposals/next-backend.md §1.1; main's src/location.ts and the core's popstate): the page's query
// parameters, and the `:name` segments of the first of its path patterns that matches, as one object for the life of
// the page. Generated code writes a parameter through `$.$u(name, $.$url.name = v, kind?)` (`$.$l` for an array
// parameter: always a list), as main's compiler writes it: the value is normalized as a reload would read it and the
// write recorded. After the flush that follows, the query is written to the history once: a push when the strongest
// write of the pass asked for one (a user's event, not a keystroke; the compiler's kind for models and choices; the
// pager's `page()`), else a replace; nothing when the query did not change. Back and Forward read `$url` again in
// place, mark it, and write nothing (the pager reads `ul.b` to restore the URL's page there).
//
// Split (task 1.12): `url()` reads `$url` (the first render's); the writes, the history and Back / Forward are
// url-write.ts's `writes()`, which the page's rest module calls (or its mount, when code the first render runs writes
// `$url`: a resource's `then`).
import type { Page } from './core.js';
import { href } from './env.js';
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
  /** writes the changed parameters to the history with kind `k`; false when the query did not change (url-write.ts) */
  w(k: number): boolean;
  /** reads the URL's parameters and segments again (a new object), or `u`'s */
  r(u?: string): Record<string, any>;
  /** the path patterns' words joined (a `:name` segment is no query parameter) */
  g: string[];
  /** the typing module (typing.ts): takes a pass's kind (true: it commits later, or nothing); 0: Back drops its run */
  t?: (k: number) => boolean;
  /** what typing waits to commit, committed now; the run ends (typing.ts; query-links.ts calls it) */
  f?: () => void;
  /** `$url` read again from the URL (or from `u`) and marked, as after Back (url-write.ts; query-links.ts calls it) */
  p?: (u?: string) => void;
  /** a same-page navigation's URL until the address bar shows it (query-links.ts), and the page's URL (url-write.ts) */
  at?: string;
  h?: () => string;
  /** after the flush `$url` writes or Back caused, and its history write (signed-in.ts) */
  a?: () => void;
}

/**
 * `$url` on page `pg` (the mount's first call; the wire pass's call does nothing): `pats` the page's path patterns
 * (`/article/:slug`), `arr` its array parameters (main's `IR.urlArrays`: lists, `[]` when absent).
 */
export function url(pg: Page & { ul?: Loc }, pats: string[] = [], arr: string[] = []): void {
  const $ = pg.$;
  if ($.$url) return;
  // (src/shared/url.ts `readUrl`'s rule, with the array parameters: the last of a repeated name, then the lists, then
  // the segments of the first pattern with as many segments whose literal ones are equal)
  const read = (h = href()) => {
    const u = new URL(h), q = u.searchParams, o = Object.create(null), s = u.pathname.split('/').filter(Boolean);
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
  $.$url = read();
  pg.ul = { k: 0, b: 0, r: read, g: pats.join('/').split('/') } as Loc;
}
