// Takes the responses of the page's inline early script (docs/proposals/next-backend.md §3.1), imported only by pages
// that have one. The contract, which the script writes before the page's modules run:
//
//   globalThis[Symbol.for('sinter.er')] = new Map([[absoluteUrl, { p: fetchPromise, c: abortController, s: signature }]])
//
// `s` is the request it sent, as `[method, credentials, ...headers].join('|')`: each header `name,value` (Headers
// iterates lowercase names, sorted), e.g. `GET|include|accept,application/json|authorization,Token …`. `p` must not
// reject unhandled (the script adds a catch). A request at the end of the app's middleware chain (`R.inner`) takes
// the entry of its URL, once, when its own signature is the same; else the early request is aborted and this one goes
// out (a middleware changed it). At `load`, what nothing took is aborted; if the module runs after `load`
// (loaded late), in a microtask: after the requests the code importing it starts synchronously.
import { R } from './req.js';

interface Early { p: Promise<Response>; c: AbortController; s: string }
const m: Map<string, Early> = (globalThis as any)[Symbol.for('sinter.er')] || new Map();

R.inner.push((r, next) => {
  const e = m.get(r.url), s = r.signal;
  m.delete(r.url);
  // the same request: its response, the caller's abort passed on (`onabort`: `s` is the signal req.ts's terminal made
  // for this request alone, so nothing else sets it); else the early one aborted and this one sent
  return e?.s == [r.method, r.credentials, ...r.headers].join('|') ? (s.onabort = () => e.c.abort(s.reason), e.p) : (e?.c.abort(), next(r));
});

/** Aborts and forgets what nothing took. Not exported (bytes): nothing but `load` needs it. */
const sweep = () => { m.forEach((e) => e.c.abort()); m.clear(); };

document.readyState == 'complete' ? queueMicrotask(sweep) : addEventListener('load', sweep);
