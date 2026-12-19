// `$locale` (main's page scope accessor, src/runtime/app.ts): the locale the formatters read (helpers.ts `L`: the
// app's source, `configure({ locale })`, else the page's `$lang`), and its write: the app's source is set (none: the
// write only marks, as main's, whose `$lang` source ignores it). The generator imports this module only into a page
// whose code reads or writes `$locale`; the handler that writes it marks `$locale` itself (its `w`), so the bindings
// that depend on it run again.
//
// Ordered resources sort strings in the app's locale (main's store: a collator per locale). res.ts sorts with the
// default collator (a page without an ordered resource pays nothing for this); the generator gives each ordered
// resource the extension `ordered`, which sorts whatever the resource stores (a load, embedded data, an appended page,
// an item write) in the locale now, and a write of `$locale` sorts them again.
import type { Page } from './core.js';
import { cfg } from './api.js';
import { L } from './helpers.js';
import type { Res, ResExt } from './res.js';

/** `$.$locale` on page `pg` (the mount's two passes define it once). */
export function locale(pg: Page): void {
  if ('$locale' in pg.$) return;
  Object.defineProperty(pg.$, '$locale', {
    get: () => L.get?.(),
    set(v) {
      cfg.locale?.set(v);
      // ordered lists sort strings by the locale: each ordered resource again (`ordered`'s `set`), as main marks them;
      // under optimistic layers (res-optimistic.ts) its base, which that `set` takes for a re-sort, the layers kept
      for (const r of Object.values((pg as { rs?: Record<string, Res & { ls?: 1; L?: { b: unknown; t: any } }> }).rs ?? {})) if (r.ls) r.L ? r.set(r.L.b, r.L.t) : r.set(r.data, r.meta.total);
    },
  });
}

const K = new Map<string | undefined, Intl.Collator>();

/** The extension of an ordered resource on a page that writes `$locale`: what it stores, sorted in the locale now. */
export const ordered: ResExt = (r) => {
  const set = r.set, f = r.o.o!.replace(/^-/, ''), s = r.o.o![0] == '-' ? -1 : 1;
  (r as { ls?: 1 }).ls = 1;
  // (`so`: res-optimistic.ts sorts what the layers make with it too)
  const so = (r as { so?: (d: any) => any }).so = (d: any) => {
    if (!Array.isArray(d)) return d;
    const l = L.get?.();
    let k = K.get(l);
    if (!k) K.set(l, (k = new Intl.Collator(l, { numeric: true })));
    // (as res.ts's `sort`: nulls last, strings by the collator, stable; a copy, the data is copy-on-write)
    return [...d].sort((p: any, q: any) => {
      const x = p[f], y = q[f];
      return x == null || y == null ? +(x == null) - +(y == null)
        : s * (typeof x == 'string' && typeof y == 'string' ? k!.compare(x, y) : +(x > y) - +(x < y));
    });
  };
  r.set = (d, v) => set(so(d), v);
};
