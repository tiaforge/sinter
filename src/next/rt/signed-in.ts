// `data-sn-signed-in` as the page mounts (docs/apis.md#pages-that-need-a-session; main's src/signed-in.ts at mount):
// with no token of the page's API stored, and its condition over `$url` true, the visitor goes to the API's `signIn`
// (the return URL stored, api.ts `signInTarget`), in the current history entry, and the page does not mount. The
// first-render code runs before the first paint, so nothing of the page shows (the document is hidden meanwhile); the
// inline early script makes the same check first where it can (gen/inline.ts `guard`, `self.sn$si`).
// After a 401 that took the token (req-token.ts `T.changed`), the same, once the page has shown what that request
// ended in (main's: after the flush): an explicit `signOut()` does not call it, so it leaves the page to its handler.
// A `$url` change that makes the condition hold: the same, at once (after the flush it caused: url-write.ts `ul.a`).
// Convenience, not security: the server refuses the requests.
import type { Page } from './core.js';
import type { Loc } from './url.js';
import { env, frame, href, replace, session } from './env.js';
import { signInTarget, type LoginRedirectOptions } from './api.js';
import { T, read } from './req-token.js';

/**
 * True when the visitor was sent to sign in (the mount stops). `t`: the token's storage and key; `i`: the API's
 * `signIn`; `f`: the condition. The paint pass and the wire pass each ask (the same answer, unless the token went
 * between them); a page that stays asks again when the token goes or comes (`T.changed`), until it is destroyed.
 */
export const guard = (pg: Page & { si?: true; ul?: Loc }, t: { s: 'l' | 's'; k: string }, i: string | LoginRedirectOptions, f?: ($: any) => unknown): boolean => {
  // (the early script (the head file) sent the visitor already, gen/inline.ts `guard`: not again, which would restart the navigation)
  if (pg.si || (globalThis as { sn$si?: true }).sn$si) return (pg.si = true);
  const go = (): unknown => {
    try {
      if (!pg.si && !read(t as never) && (!f || f(pg.$))) {
        // (a test's environment navigates nowhere: its document stays as it is)
        if (!env.replace) document.documentElement.hidden = true;
        replace(signInTarget(i, href(), session()));
        return (pg.si = true);
      }
    } catch { /* a condition that throws: the page stays */ }
  };
  if (go()) return true;
  // (a `$url` change that makes the condition hold: after its flush, url-write.ts; the wire pass's replaces the paint pass's)
  if (f && pg.ul) pg.ul.a = go;
  const c = T.changed;
  // (after the page has shown what the request that took it ends in: an action's error, as main's after its flush)
  T.changed = () => { c(); frame(() => pg.x || go()); };
  return false;
};
