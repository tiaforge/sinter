// Next-page data, the taking side (prefetch.ts gives; main's `prefetch.take`): the extension of each resource the
// generator can restore that another page can request ahead (a build: the resources the page's description lists, in
// an origin of more pages; render(): every one). The entry another page stored for this resource's request (`sn:p:` +
// `[url, select, total]`) is taken (removed) as the resource is made, and shown, if it is under `MAX_AGE` old, as a
// load's data (the extensions made before this one hear it, the pager's meta): `loadedAt` stays null and the resource
// loads as usual (it revalidates). No entry, no storage, no URL: the parse or the read throws, nothing is shown.
import { now, session } from './env.js';
import type { ResExt } from './res.js';

export const ahead: ResExt = (r) => {
  try {
    const s = session()!, k = 'sn:p:' + JSON.stringify([r.w(), r.o.s, r.o.t]), e = JSON.parse(s.getItem(k)!);
    s.removeItem(k);
    if (now() - e.t < 3e4) { r.set(e.items, e.total); for (const f of r.ok) f(void 0, void 0); }
  } catch { /* none */ }
};
