// `data-sn-signed-in` as the page mounts (docs/apis.md#pages-that-need-a-session; main's src/signed-in.ts at mount):
// with no token of the page's API stored, and its condition over `$url` true, the visitor goes to the API's `signIn`
// (the return URL stored, api.ts `signInTarget`), in the current history entry, and the page does not mount. The
// first-render code runs before the first paint, so nothing of the page shows (the document is hidden meanwhile).
// After a 401 that took the token, and a `$url` change that makes the condition hold, are later (phase 2).
// Convenience, not security: the server refuses the requests.
import type { Page } from './core.js';
import { env, href, replace, session, storage } from './env.js';
import { signInTarget, type LoginRedirectOptions } from './api.js';

/**
 * True when the visitor was sent to sign in (the mount stops). `t`: the token's storage and key; `i`: the API's
 * `signIn`; `f`: the condition. Decided once per page: the wire pass runs the page's setup again and gets the answer
 * the paint pass had.
 */
export const guard = (pg: Page & { si?: boolean }, t: { s: 'l' | 's'; k: string }, i: string | LoginRedirectOptions, f?: ($: any) => unknown): boolean => {
  if (pg.si != null) return pg.si;
  try { if ((t.s == 's' ? session : storage)()?.getItem(t.k) || (f && !f(pg.$))) return (pg.si = false); } catch { return (pg.si = false); }
  // (a test's environment navigates nowhere: its document stays as it is)
  if (!env.replace) document.documentElement.hidden = true;
  replace(signInTarget(i, href(), session()));
  return (pg.si = true);
};
