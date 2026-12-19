// Next-page data, the taking side (prefetch.ts gives; main's `prefetch.take`): the extension of each resource the
// generator can restore, on a page of an app with `prefetch: { data: true }` (render(): always). The entry another
// page stored for this resource's request (`sn:p:` + `[url, select, total]`) is taken (removed) as the resource is
// made, and shown, if it is at most `MAX_AGE` old, as a load's data (the extensions made before this one hear it, the
// pager's meta): `loadedAt` stays null and the resource loads as usual (it revalidates).
import { now, session } from './env.js';
import type { ResExt } from './res.js';

export const ahead: ResExt = (r) => {
  const s = session(), u = r.w(), k = 'sn:p:' + JSON.stringify([u, r.o.s, r.o.t]);
  try {
    const e = u && s && JSON.parse(s.getItem(k)!);
    if (e) {
      s!.removeItem(k);
      if (now() - e.t <= 3e4) { r.set(e.items, e.total); for (const f of r.ok) f(void 0, void 0); }
    }
  } catch { /* none */ }
};
