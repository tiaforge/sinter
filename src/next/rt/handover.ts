// Takes the responses of the page's early script (the head file) (docs/proposals/next-backend.md §3.1), imported only by pages
// that have one. The contract, which the script writes before the page's modules run:
//
//   globalThis[Symbol.for('sinter.er')] = new Map([[absoluteUrl, { p: fetchPromise, c: abortController, h: headers, k?: credentials }]])
//
// A GET it sent: `h` its headers as an object, lowercase names, sorted (Headers' order); `k` its credentials, absent for
// fetch's default `same-origin`. Its signature is `['GET', k, ...entries of h].join('|')` (each header `name,value`),
// e.g. `GET|include|accept,application/json|authorization,Token …`. `p` must not reject unhandled (the script adds a
// catch). A request at the end of the app's middleware chain (`R.inner`) takes the entry of its URL, once, when its
// own signature (`[method, credentials, ...headers]`) is the same; else the early request is aborted and this one goes
// out (a middleware changed it). At `load`, what nothing took is aborted; if the module runs after `load`
// (loaded late), in a microtask: after the requests the code importing it starts synchronously.
//
// The draw module (CONTRACT.md "Draw pass" 11) reads a 2xx JSON response's body from a clone and leaves it on the
// entry (`b`): a load's start (res.ts, `R.ed`) stores that body at once, so the paint pass renders what the draw drew;
// its request still takes the entry here (so `u` says the response stored is this one), or aborts it on a mismatch.
import { DRAW } from './core.js';
import { R, type DrawR } from './req.js';

interface Early { p: Promise<Response>; c: AbortController; h: Record<string, string>; k?: RequestCredentials; b?: unknown; u?: 1 }
const m: Map<string, Early> = (globalThis as any)[Symbol.for('sinter.er')] || new Map();

R.inner.push((r, next) => {
  const e = m.get(r.url), s = r.signal;
  m.delete(r.url);
  // the same request: its response, the caller's abort passed on (`onabort`: `s` is the signal req.ts's terminal made
  // for this request alone, so nothing else sets it); else the early one aborted and this one sent
  return e && ['GET', e.k || 'same-origin', ...Object.entries(e.h)].join('|') == [r.method, r.credentials, ...r.headers].join('|') ? (s.onabort = () => e.c.abort(s.reason), DRAW && (e.u = 1), e.p) : (e?.c.abort(), next(r));
});

if (DRAW) (R as DrawR).ed = (u) => { const e = m.get(new URL(u, R.env.href()).href); return e && 'b' in e && e; };

/** Aborts and forgets what nothing took. Not exported (bytes): nothing but `load` needs it. */
const sweep = () => { m.forEach((e) => e.c.abort()); m.clear(); };

document.readyState == 'complete' ? queueMicrotask(sweep) : addEventListener('load', sweep);
