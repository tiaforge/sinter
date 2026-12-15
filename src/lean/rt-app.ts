// @ts-nocheck -- the lean runtime, typed in a later pass
// sinter's own feature modules that decide on navigations (same-page links, `sn-navigate` guards, transitions), installed
// unchanged on what they read of an app: the document, the environment, `$url`'s history (`ext.location`, `ext.typing`:
// rt.js `history`), the page scope and its IR's `urlReads` and `path`. Only pages with one of them load this.
import { onEnd, pageNow, X } from './rt.js';
import { appEnv } from './env.js';

/** the page's app, made once (`cl`: what goes with the page) */
export const appOf = (ir) => {
  if (X.app) return X.app;
  const cl = [];
  onEnd(() => { for (const f of cl.splice(0)) f(); });
  return (X.app = {
    root: document, env: appEnv(), ir, ext: { location: X.loc, typing: X.ty }, cl,
    get page() { return pageNow(); },
    addCleanup: (f) => cl.push(f),
    // (the store notifies of its writes itself)
    mark() {},
  });
};

/** installs `fs` (sinter `Feature`s) on the page's app; `ir`: what they read of the IR */
export function install(ir, ...fs) {
  const app = appOf(ir);
  for (const f of fs) f.install(app);
}
