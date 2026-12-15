// @ts-nocheck -- the lean runtime's style (./rt.ts)
// What the token module (./net-token.ts) and the first-frame script (./ff.ts) both decide, written once (as ./share.ts,
// in a module of its own: a build whose APIs have no token carries none of it in its runtime): whether a GET is
// signed out, so that the first frame draws a resource as the runtime has it at its first render.
import { apiIn, apiBase } from './share.js';

/** of `keys` (`METHOD /path/{param}`), the one a request matches */
export const matchPath = (keys, method, path) => {
  const segs = path.split('/');
  return keys.find((k) => {
    const i = k.indexOf(' '), want = k.slice(i + 1).split('/');
    return k.slice(0, i) == method && want.length == segs.length && want.every((w, j) => w[0] == '{' || w == segs[j]);
  });
};
/** the path of the absolute `url` under its API `a` */
export const apiPath = (a, url, here) => url.slice(apiBase(a, here).length).split(/[?#]/)[0] || '/';
/** a request the token `t` is needed for: a GET, of the paths its `r` names (every GET without `r`) */
export const needsToken = (t, method, path) => method == 'GET' && (!t.r || !!matchPath(t.r.map((p) => 'GET ' + p), method, path));
/** the token `t` stored: in session storage (`s: 's'`) or local storage (`get(session)` gives the store), under its key; else null */
export const storedToken = (t, get) => { try { return get(t.s == 's')?.getItem(t.k) || null; } catch { return null; } };
/**
 * signed out for a GET of the absolute `url`: its API has a token, the request needs it and none is stored. The
 * request layer refuses such a request (net-token.ts `send`), so the resource reads as loaded and empty at once
 * (rt.ts `load`), and the first frame draws it so (ff.ts)
 */
export const signedOut = (apis, url, here, get) => {
  const a = apiIn(apis, url, here);
  return !!a?.t && needsToken(a.t, 'GET', apiPath(a, url, here)) && storedToken(a.t, get) == null;
};
