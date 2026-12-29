// `data-sn-signed-in` (docs/apis.md#pages-that-need-a-session): the page needs a session of its API's token. With
// none stored (and its condition over `$url` true), the visitor goes to the API's `signIn`, with the return URL, in
// the current history entry. The early script does it before anything paints and the page module then never mounts;
// this module does it at mount without one (`firstPaint: false`, a swap to the page), after a 401 that took the token,
// and when a `$url` change makes the condition true. An action's 401 that the page shows (its form reads `$error`, or it
// has a `data-sn-catch`) leaves the visitor on the page. A prerendered page waits until it is shown. An explicit
// `signOut()` leaves it to the handler (it navigates on). Convenience, not security: the server refuses the requests.
import type { App, Feature } from './runtime/app.js';
import { tokens } from './runtime/request.js';
import { read, signInOf } from './token.js';

const feature: Feature = {
  name: 'signed-in',
  install(app: App) {
    const g = app.ir.si!, env = app.env;
    let gone = false, kept = false;
    tokens.out = false;
    /** no token is stored, and the condition holds */
    const need = () => {
      if (read(g.t as Parameters<typeof read>[0], env) != null) return false;
      try { return g.f == null || !!app.fns[g.f]!(app.page); } catch { return false; }
    };
    // an action's 401 the page shows: it stays, with what was typed, until it has a token again or the condition ends
    tokens.keep = () => { kept = need(); };
    const check = () => {
      if (gone || tokens.out) return;
      if (!need()) kept = false;
      else if (!kept) {
        gone = true;
        env.replace(signInOf(g.i, env));
      }
    };
    app.shown(check);
    // after each change: a 401 that took the token, `$url` that makes the condition true
    app.afterFlush.push(() => app.shown(check));
  },
};
export default feature;
