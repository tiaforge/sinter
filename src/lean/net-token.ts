// @ts-nocheck -- the lean runtime, ported from bench/lean (docs/proposals/redesign-notes/lean-direct.md); typed in a later pass
import * as sys from './env.js';
// Lean back end: the token of an API (sinter's token.ts): sent to that API's requests where needed, stored from the
// responses the build names, cleared by a 401. A page whose APIs have a token calls `$tokens()`; others carry none of it.
import { config, apiFor, tok, base, SinterError } from './net.js';
import { signInTarget } from '../runtime/config.js';

const store = (t) => { try { return t.s == 's' ? sys.session() : sys.storage(); } catch { return null; } };
export const readToken = (t) => { try { return store(t)?.getItem(t.k) || null; } catch { return null; } };
/** what the page kept for the visitor (persisted state, `sn:` keys) goes when the token comes or goes */
export function clearStored() {
  for (const s of [sys.storage(), sys.session()]) try {
    // (by index: a Storage the app's environment gives may keep its entries elsewhere than its own fields)
    const ks = [];
    for (let i = 0; i < s.length; i++) ks.push(s.key(i));
    for (const k of ks) if (k?.startsWith('sn:') && k != 'sn:return') s.removeItem(k);
  } catch { /* storage refused */ }
}
function writeToken(t, v) {
  const had = readToken(t) != null;
  try { v == null ? store(t)?.removeItem(t.k) : store(t)?.setItem(t.k, v); } catch { /* refused */ }
  if (had != (v != null)) clearStored();
}
const match = (keys, method, path) => {
  const segs = path.split('/');
  return keys.find((k) => {
    const i = k.indexOf(' '), want = k.slice(i + 1).split('/');
    return k.slice(0, i) == method && want.length == segs.length && want.every((w, j) => w[0] == '{' || w == segs[j]);
  });
};
const pathOf = (a, url) => url.slice(base(a).length).split(/[?#]/)[0] || '/';
const needs = (t, method, path) => method == 'GET' && (!t.r || !!match(t.r.map((p) => 'GET ' + p), method, path));
const pick = (p, v) => { for (const k of p.split('.')) v = v?.[k]; return v; };

/** where the sign-in page is, the return URL kept (sinter's signInTarget: a path, or loginRedirect's options) */
export const signInOf = (i) => signInTarget(i, sys.href(), sys.session());
/** `signOut()` ran on this page: its sign-in guard leaves the visitor to the handler */
export const tokens = { out: false };
export function signOutAll() {
  let had = false;
  for (const a of config.apis) if (a.t && readToken(a.t) != null) { had = true; writeToken(a.t, null); }
  if (!had) clearStored();
  tokens.out = true;
}
/** an action's 401 that nothing showed: to the sign-in page of its API */
export function signIn(url) {
  const t = apiFor(url)?.t;
  if (!t?.i) return false;
  const u = signInOf(t.i);
  clearStored();
  sys.navigate(u);
  return true;
}


const send = async (a, method, href, headers, go) => {
  const t = a.t, path = pathOf(a, href), need = needs(t, method, path);
  let sent = readToken(t);
  if (sent == null && need) throw new SinterError(401, null, 'signed out: no token is stored');
  const own = sent != null && !headers.has(t.h);
  if (own) headers.set(t.h, t.p + sent);
  let res = await go();
  const now = own && res.status == 401 ? readToken(t) : null;
  if (now != null && now != sent) { sent = now; headers.set(t.h, t.p + now); res = await go(); }
  if (res.status == 401 && sent != null) {
    if (readToken(t) == sent) writeToken(t, null);
    if (!need && method == 'GET' && readToken(t) == null) { headers.delete(t.h); res = await go(); }
  } else if (res.ok && t.f) {
    const at = t.f[match(Object.keys(t.f), method, path) ?? ''];
    let x;
    if (at) try { x = pick(at, await res.clone().json()); } catch { /* no JSON */ }
    if (typeof x == 'string' && x) writeToken(t, x);
  }
  return res;
};
export const $tokens = () => Object.assign(tok, { send, read: readToken, signIn });
