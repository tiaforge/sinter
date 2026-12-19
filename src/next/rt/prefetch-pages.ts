// Next-page data, the pages as a build describes them (prefetch.ts `PrefetchPage`) and what reads a link's URL and a
// response for them: the build's module of the pages (build/plugin.ts, src/prefetch-build.ts `nextPrefetchModule`, a
// chunk of its own every page's rest module loads, prefetch.ts `load`) is made of this module's exports, so the page's
// own script carries none of it. Pure: nothing here runs the runtime (the chunk is built apart from the page's).
import type { PrefetchPage } from './prefetch.js';
import { readUrl, segments, segsMatch } from '../../shared/url.js';
import { BAD_KEY } from '../../shared/keys.js';

export { $k } from '../../shared/keys.js';
export { $hq, $hv, $href, withParams } from '../../shared/url.js';

/** main's runtime/pages.ts `toPage` (a page number from a value: 1 for anything else), as written */
export function toPage(v: unknown): number {
  const n = typeof v == 'number' ? Math.floor(v) : Number.parseInt(String(v ?? ''), 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

/** main's runtime/lists.ts `lists` (the array parameters of `href` as lists in `out`), as written */
export function lists(href: string, names: string[], out: Record<string, unknown>): Record<string, unknown> {
  const q = new URL(href).searchParams;
  for (const n of names) if (!BAD_KEY.test(n)) out[n] = q.getAll(n);
  return out;
}

type Lists = (h: string, names: string[], out: Record<string, unknown>) => Record<string, unknown>;
type R = PrefetchPage['r'][number];

/** What prefetch.ts `ahead` reads: the page a URL is one of with its scope (`at`), a resource's data in a response (`x`). */
export interface Pages {
  at(u: URL): [PrefetchPage, { $url: Record<string, unknown> }] | null;
  x(r: R, body: unknown): [unknown, unknown] | null;
}

const pick = (p: string | null | undefined, b: any) => (p ? p.split('.').reduce((x, k) => x?.[k], b) : b);
const clean = (o: any) => { if (!o || typeof o != 'object' || Array.isArray(o)) return o; const c: any = {}; for (const k of Object.keys(o)) if (!BAD_KEY.test(k)) c[k] = o[k]; return c; };

/** The pages (main's `prefetch(pages, lists)`): `l` reads the array parameters, when a page has some. */
export const prefetch = (p: PrefetchPage[], l?: Lists): Pages => ({
  at(u) {
    const segs = segments(u.pathname), page = p.find((x) => x.m.some((m) => segsMatch(segments(m), segs)));
    if (!page) return null;
    const $url = readUrl(u.href, page.m);
    return [page, { $url: l && page.a ? l(u.href, page.a, $url) : $url }];
  },
  x(r, body) {
    let items = pick(r.i, body);
    if (r.k && !Array.isArray(items)) return null;
    if (Array.isArray(items)) items = items.map(clean);
    return [items, r.t ? pick(r.t, body) : null];
  },
});
