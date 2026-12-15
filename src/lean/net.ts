// @ts-nocheck -- the lean runtime, ported from bench/lean (docs/proposals/redesign-notes/lean-direct.md); typed in a later pass
import * as sys from './env.js';
// Lean back end (gate 0 prototype): the request core. What sinter's request layer, config and token modules do that
// RealWorld and the weather page use, in one module: the APIs and origins the build gives, `configure` (middleware,
// onError, confirm), the token of an API (sent where needed, stored from the responses the build names, cleared by a
// 401), the error shape (`SinterError`). Retries, timeouts per request, prefetch and the page-load cache are not here:
// a page that needs them would import them on its own.

// (`onError`, `confirm`, `fieldErrors`: absent until configure() sets them, which every reader takes as unset: `?.`, `??`)
export const config = { request: [], origins: [], apis: [] };

export function configure(o) {
  Object.assign(config, o);
  // sinter's modules this runtime reuses (retry, fields) read sinter's configuration; its formatters, the locale
  if (!globalThis.__snNo_retry || !globalThis.__snNo_fields) Object.assign(sinterConfig, o);
  else if (!globalThis.__snNo_locale && 'locale' in o) sinterConfig.locale = o.locale;
}
export const $origins = (l) => { config.origins = [...new Set([...config.origins, ...l])]; };
export const $apis = (l) => { config.apis = l; };

// sinter's own class: `instanceof SinterError` holds for the package's export, in pages and in tests
import { SinterError, removeKeys, CACHE_PREFIX, config as sinterConfig } from '../runtime/config.js';
export { SinterError };
import { apiBase, apiIn, handed } from './share.js';
export const isAbort = (e) => e?.name == 'AbortError';
export const toError = (e) => (e instanceof SinterError ? e : new SinterError(0, null, e?.message || 'network error'));

export const base = (a) => apiBase(a, sys.href());
/** the API a URL belongs to: the one with the longest base it starts with (./share.ts) */
export const apiFor = (url) => apiIn(config.apis, new URL(url, sys.href()).href, sys.href());

/** the token hooks: set by `$tokens()` (./net-token.js), which a page of an API with a token calls */
export const tok = {};

// ---- requests

// a response the page's early-requests script started (lean/vite.ts `earlyScript`), taken once by the same request
const terminal = (req) => {
  if (globalThis.__snNo_er) return fetch(req);
  const E = handed().er, e = E instanceof Map && E.get(req.url);
  if (!e) return fetch(req);
  E.delete(req.url);
  const h = [...req.headers];
  // a middleware that changed the request (a header, credentials): a request of its own
  if (req.method != 'GET' || req.credentials != e.cr || h.length != [...e.h].length || h.some(([k, v]) => e.h.get(k) !== v)) return fetch(req);
  const abort = () => e.c.abort(req.signal.reason);
  req.signal.aborted ? abort() : req.signal.addEventListener('abort', abort, { once: true });
  return e.r;
};
let run = null, flying = 0;
/** requests not settled (the testing module's `settle()`) */
export const inflight = () => flying;
/** the middleware chain is made again from `config.request` (the testing module, between pages) */
export const resetNet = () => { run = null; flying = 0; layer.waiting = 0; };

/** the response of a request through the app's middleware, with its API's token */
export async function raw(url, init = {}) {
  const target = new URL(url, sys.href());
  if (target.origin != new URL(sys.href()).origin && !config.origins.some((o) => new URL(o).origin == target.origin)) throw new SinterError(0, null, `request to ${target.origin} refused: origin not allowed`);
  run ??= config.request.reduceRight((next, mw) => (r) => mw(r, next), terminal);
  const method = (init.method ?? 'GET').toUpperCase(), headers = new Headers(init.headers);
  let body = method == 'GET' ? undefined : init.body;
  if (body instanceof URLSearchParams) { body = String(body); headers.set('Content-Type', 'application/x-www-form-urlencoded;charset=UTF-8'); }
  else if (body != null && !(body instanceof FormData)) { body = JSON.stringify(body); headers.set('Content-Type', 'application/json'); }
  headers.has('Accept') || headers.set('Accept', 'application/json');
  const a = !globalThis.__snNo_apis && config.apis.length ? apiFor(target.href) : null;
  if (a?.h) for (const k in a.h) headers.has(k) || headers.set(k, a.h[k]);
  // a retry policy (`configure({ retry })`, sinter's retry module): the tries it sends, with a write's idempotency key
  const r = !globalThis.__snNo_retry && init.retry !== false && config.retry ? config.retry.wrap(method, url, init, headers, layer, { setTimeout: sys.setTimeout, clearTimeout: sys.clearTimeout, listen: sys.listen, random: sys.random, now: sys.now }) : null;
  const req = () => run(new Request(target, { method, headers, body: body ?? null, credentials: a?.c ?? 'same-origin', signal: init.signal ?? null, keepalive: method != 'GET' && (body == null || body.length < 60000), ...(init.priority && { priority: init.priority }) }));
  // (no retry policy, no token, no cache to clear: the request, as it is)
  if (globalThis.__snNo_acache && globalThis.__snNo_retry && globalThis.__snNo_tokens) return req();
  const once = async () => {
    const res = await req();
    // any 401: the page-load cache goes (rt-cache.js)
    // (whether or not this page caches: another page's entries are the signed-in visitor's)
    if (!globalThis.__snNo_acache && res.status == 401) removeKeys(sys.session(), CACHE_PREFIX);
    return res;
  };
  const go = () => (r ? r(once) : once());
  return !globalThis.__snNo_tokens && a?.t && tok.send ? tok.send(a, method, target.href, headers, go) : go();
}

/** the parsed body of a request; rejects with SinterError unless 2xx */
export const send = globalThis.__snNo_env ? sent : async (url, init) => {
  flying++;
  try { return await sent(url, init); } finally { flying--; }
};

async function sent(url, init) {
  let res;
  try { res = await raw(url, init); } catch (e) { throw isAbort(e) ? e : toError(e); }
  const text = res.status == 204 ? '' : await res.text();
  let body = null;
  if (text) {
    if (!/[/+]json\b/i.test(res.headers.get('Content-Type') ?? '')) body = text;
    else try { body = JSON.parse(text); } catch { throw new SinterError(res.status, text, 'invalid JSON'); }
  }
  if (!res.ok) {
    const m = typeof body == 'string' ? body.length < 200 && body.trim() : body?.message ?? body?.error;
    const d = typeof m == 'string' && m ? m : null;
    throw new SinterError(res.status, body, d ?? `${res.status} ${res.statusText}`.trim(), d);
  }
  return body;
}

/** the request layer (what sinter's retry module is given: `raw` for its session probe, `waiting` its count) */
export const layer = { send, raw, waiting: 0 };
