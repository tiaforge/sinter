// An API's token on requests (docs/apis.md#a-token; main's src/token.ts), imported only by pages whose APIs have one:
// read from its storage on every request (a token stored at sign-in is used at once), sent to that API only; a GET
// that needs it is not sent while none is stored; a 401 to a token another request replaced meanwhile is sent again
// with the new one, once; a 401 clears it (and a GET that works without one is sent again without it); a response the
// config names (`f`) stores a new one. Importing this module puts its wrap first on `R.wrap`.
// Signing in and out, the signed-out loads and the sign-in page are the API's and the resources' (api.ts, res.ts):
// they use `read`, `write`, `needs` and `pathOf` from here (and `T.changed`).
import { R, SinterError, type Api, type Token, type Wrap } from './req.js';

const at = (t: Token) => R.env[t.s == 's' ? 'session' : 'storage']();

/** The stored token, or null (no storage, nothing stored, or storage refused). */
export const read = (t: Token): string | null => {
  try { return at(t)?.getItem(t.k) || null; } catch { return null; }
};

/** Called when a token comes or goes (none ↔ one): what the page kept for the visitor goes (api.ts sets main's `clearStored`). */
export const T = { changed() {} };

/** Stores (or, `null`, removes) the token. */
export const write = (t: Token, v: string | null) => {
  const had = read(t);
  try { v == null ? at(t)?.removeItem(t.k) : at(t)?.setItem(t.k, v); } catch { /* storage refused: nothing kept */ }
  if ((had == null) != (v == null)) T.changed();
};

/** Whether `path` matches the operation path `op` (a `{…}` segment matching any one). */
const same = (op: string, path: string) => {
  const a = op.split('/'), b = path.split('/');
  return a.length == b.length && a.every((w, j) => w[0] == '{' || w == b[j]);
};

/** The operation of `keys` (`METHOD /path`) that `method path` calls. */
const match = (keys: string[], method: string, path: string) => keys.find((k) => k.startsWith(method + ' ') && same(k.slice(method.length + 1), path));

/** A URL's path relative to its API's base, without the query. */
export const pathOf = (a: Api, url: string) => url.slice(new URL(a.b || '/', R.env.href()).href.replace(/\/$/, '').length).split(/[?#]/)[0] || '/';

/** Whether a request needs the token (only GETs can; `r`: the paths that do, absent every one): signed out it is not sent. */
export const needs = (t: Token, method: string, path: string) => method == 'GET' && (!t.r || t.r.some((p) => same(p, path)));

const wrap: Wrap = async ({ a, m, u, h }, go) => {
  const t = a?.t;
  if (!t) return go();
  const path = pathOf(a!, u), need = needs(t, m, path), v = read(t);
  if (v == null && need) throw new SinterError(401, null, 'signed out: no token is stored');
  // a header the request set itself is kept
  const own = v != null && !h.has(t.h);
  if (own) h.set(t.h, t.p + v);
  let sent = v, res = await go();
  // a 401 to a token another request replaced meanwhile (a sign-in while this one was slow): sent again, once, with it
  const now = own && res.status == 401 ? read(t) : null;
  if (now != null && now != sent) { sent = now; h.set(t.h, t.p + now); res = await go(); }
  if (res.status == 401 && sent != null) {
    // the token is no good: gone (unless it changed again meanwhile); a GET that works without one, sent again so
    if (read(t) == sent) write(t, null);
    if (!need && m == 'GET' && read(t) == null) { h.delete(t.h); res = await go(); }
  } else if (res.ok && t.f) {
    // the refresh hook: a response the config names issues a new token
    const p = t.f[match(Object.keys(t.f), m, path) ?? ''];
    let x: any;
    if (p) try { x = p.split('.').reduce((o, k) => o?.[k], await res.clone().json()); } catch { /* no JSON: no token */ }
    if (typeof x == 'string' && x) write(t, x);
  }
  return res;
};

R.wrap.unshift(wrap);
