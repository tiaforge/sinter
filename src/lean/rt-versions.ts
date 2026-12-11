// @ts-nocheck -- the lean runtime, ported from bench/lean (docs/proposals/redesign-notes/lean-direct.md); typed in a later pass
// The direct runtime's versions (sinter's versions module): imported only by pages that load it; each resource's
// options carry it. A reload whose `ETag` (or `Last-Modified`) is the shown data's, while nothing changed the data
// since (`snap`, its JSON then and now), stores nothing.
import { http } from './rt.js';
import { readBody } from '../runtime/request.js';

export const versions = (snap) => {
  let version = null, got = null;
  return {
    /** `{ same }` (what the unchanged load stored) or `{ v }` (the body) */
    async get(id, signal, quiet) {
      // (a background load: no retry policy, `refresh` tries again)
      const r = await http().raw(id, { signal, ...(!globalThis.__snNo_retry && quiet && { retry: false }) });
      got = r.ok || r.status == 304 ? r.headers.get('ETag') ?? r.headers.get('Last-Modified') : null;
      if (version && version.req == id && (r.status == 304 || got == version.v) && snap() == version.s) return { same: version.out };
      return { v: await readBody(r) };
    },
    stored(id, out) { version = got != null ? { req: id, v: got, s: snap(), out } : null; },
  };
};
