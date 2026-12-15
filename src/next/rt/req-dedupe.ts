// One request per URL (main's `loadShared`): GETs of one URL with the same headers that overlap share one request; each
// caller gets its own copy of the response (`clone`), and a caller's abort ends only its own wait; the request is
// aborted when no caller waits any more. Imported (for its effect: a wrap on `R.wrap`, inside the token's, so the key
// has the token's header) only by pages with resources whose URLs can be the same (the generator's guess: the same
// literal path). Two resources over one response (Caley's contacts and address books) so send one request, and the
// inline script's early response (handover.ts: one taker) serves both.
import { R } from './req.js';

const S = new Map<string, { n: number; c: AbortController; p: Promise<Response> }>();

R.wrap.push((call, go) => {
  if (call.m != 'GET') return go();
  const k = call.u + '\n' + [...call.h].join('\n'), s = call.i.signal;
  let e = S.get(k);
  if (!e) {
    const c = new AbortController(), x = { n: 0, c, p: (call.i.signal = c.signal, go()) };
    S.set(k, (e = x));
    x.p.catch(() => {}).finally(() => S.get(k) == x && S.delete(k));
  }
  const x = e;
  x.n++;
  return new Promise<Response>((ok, no) => {
    let d = 0;
    const leave = () => { d = 1; x.n--; s?.removeEventListener('abort', ab); },
      ab = () => { if (d) return; leave(); if (!x.n) { x.c.abort(s!.reason); S.get(k) == x && S.delete(k); } no(s!.reason); };
    s?.aborted ? ab() : s?.addEventListener('abort', ab);
    x.p.then((r) => d || (leave(), ok(r.clone())), (er) => d || (leave(), no(er)));
  });
});
