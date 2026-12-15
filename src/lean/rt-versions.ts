// @ts-nocheck -- the lean runtime, ported from bench/lean (docs/proposals/redesign-notes/lean-direct.md); typed in a later pass
// The direct runtime's versions (sinter's versions module): imported only by pages that load it; each resource's
// options carry it. A reload whose `ETag` (or `Last-Modified`) is the shown data's, while nothing changed the data
// since (`snap`, its JSON then and now), stores nothing.
import { http, GONE } from './rt.js';
import { readBody } from '../runtime/request.js';

/** loads of one URL at once share one request (as rt.ts `shared`): each reads its own copy of the response */
const flying = new Map();
const raw = (id, signal, quiet) => {
  const init = !globalThis.__snNo_retry && quiet && { retry: false };
  if (globalThis.__snNo_share) return http().raw(id, { signal, ...init });
  const k = (quiet ? '\u0001' : '') + id;
  let e = flying.get(k);
  if (!e) {
    const ac = new AbortController();
    flying.set(k, (e = { n: 0, ac, p: http().raw(id, { signal: ac.signal, ...init }).finally(() => flying.get(k) == e && flying.delete(k)) }));
  }
  e.n++;
  signal.addEventListener('abort', () => { if (!--e.n) { e.ac.abort(GONE); flying.get(k) == e && flying.delete(k); } });
  return e.p.then((r) => r.clone());
};

export const versions = (snap) => {
  let version = null, got = null;
  return {
    /** `{ same }` (what the unchanged load stored) or `{ v }` (the body) */
    async get(id, signal, quiet) {
      // (a background load: no retry policy, `refresh` tries again)
      const r = await raw(id, signal, quiet);
      got = r.ok || r.status == 304 ? r.headers.get('ETag') ?? r.headers.get('Last-Modified') : null;
      if (version && version.req == id && (r.status == 304 || got == version.v) && snap() == version.s) return { same: version.out };
      return { v: await readBody(r) };
    },
    stored(id, out) { version = got != null ? { req: id, v: got, s: snap(), out } : null; },
  };
};
