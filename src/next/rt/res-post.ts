// `method="POST"` resources (main's loader, `ResourceDef.body`): loaded with a POST whose JSON body is the `body`
// function's value. The identity of a load is its URL and its body: the extension adds the body's JSON to `r.w()`'s
// URL (after a NUL), so res.ts's own rule loads again when either changes, and replaces the load (`r.f`) with the POST
// of that URL and body. Loads of one URL and body share one request (main's `loadShared`), aborted when no load waits.
import { C, type Fn } from './core.js';
import { send } from './req.js';
import type { ResExt } from './res.js';

/** The requests in flight by URL and body: how many loads wait, its controller, its body. */
const S = new Map<string, { n: number; c: AbortController; p: Promise<unknown> }>();

/** The extension: `b` the body's function (read in the scope the resource is made in). */
export const post = (b: Fn): ResExt => (r) => {
  const s = C.s, w = r.w;
  r.w = () => {
    const u = w();
    return u == null ? u : u + '\0' + JSON.stringify(b(s) ?? null);
  };
  r.f = (k, i) => {
    let e = S.get(k);
    if (!e) {
      const c = new AbortController(), j = k.indexOf('\0'), x = { n: 0, c, p: send(k.slice(0, j), { method: 'POST', body: JSON.parse(k.slice(j + 1)), signal: c.signal, priority: i.priority }) };
      x.p.catch(() => {}).finally(() => S.get(k) == x && S.delete(k));
      S.set(k, (e = x));
    }
    const x = e, g = i.signal!;
    x.n++;
    return new Promise((ok, no) => {
      let done = 0;
      const end = (f: (v: any) => void, v: unknown) => { if (!done) { done = 1; x.n--; g.removeEventListener('abort', ab); f(v); } };
      const ab = () => { end(no, g.reason); if (!x.n) { x.c.abort(g.reason); S.get(k) == x && S.delete(k); } };
      g.aborted ? ab() : g.addEventListener('abort', ab);
      x.p.then((v) => end(ok, v), (y) => end(no, y));
    });
  };
};
