// Next-page data (main's src/prefetch.ts; phase 3: opt-in on this back end, `prefetch: { data: true }`; default on is
// phase 4). When a link to another page of the app is about to be followed (the pointer rests on it, a touch or a
// press starts on it, it gets focus), the data that page loads first is requested now and stored in sessionStorage
// (`sn:p:`, the page-load cache's key: `[url, select, total]`) for it: the next page shows it at once and revalidates
// (res-ahead.ts, the taking side). The pages are described as main's (`PrefetchPage`: the compiler's description).
// What a mutation changed is not what was prefetched before it: every entry goes after each write, and a prefetch that
// overlapped one is not kept; a 401 removes them too (req.ts removes the page-load cache's).
import type { Page } from './core.js';
import { clear, href, now, session, storage, timeout } from './env.js';
import { R, send, SinterError } from './req.js';
import { readUrl, segments, segsMatch } from '../../shared/url.js';
import { BAD_KEY } from '../../shared/keys.js';

/** One page of the app, as the build describes it (main's `PrefetchPage`). */
export interface PrefetchPage {
  /** path patterns (`/article/:slug`), or the paths the page's file is served at */
  m: string[];
  /** the resources whose request only `$url` decides: `u` its URL function, `i` select, `t` total, `k` a collection */
  r: Array<{ u: number; i?: string | null; t?: string | null; k?: 1 }>;
  /** the functions `u` and `g.f` index */
  f: Array<(s: any) => any>;
  /** the page's array parameters, read as lists */
  a?: string[];
  /** `data-sn-signed-in`: its API's token storage and condition (signed out: nothing is requested) */
  g?: { t: { s: 'l' | 's'; k: string }; f?: number };
}

/** prefetched data older than this is not shown (res-ahead.ts) */
export const MAX_AGE = 30_000;
/** how long the pointer rests on a link (or a link has focus) before its page's data is requested */
export const HOVER = 65;
/** the request header that marks a prefetch (api.ts: a 401 on one does not start the app's sign-in) */
export const MARK = 'x-sinter-prefetch';
const P = 'sn:p:';

const keyOf = (url: string, i?: string | null, t?: string | null) => P + JSON.stringify([url, i, t]);
const drop = () => { const s = session(), l: string[] = []; for (let i = s?.length ?? 0; i--;) l.push(s!.key(i)!); for (const k of l) k.startsWith(P) && s!.removeItem(k); };
const read = (k: string): { t: number } | null => { try { return JSON.parse(session()?.getItem(k) ?? 'null'); } catch { return null; } };
const write = (k: string, items: unknown, total: unknown) => { try { session()?.setItem(k, JSON.stringify({ t: now(), items, total: total == null ? null : +total })); } catch { /* full: a hint, not worth evicting for */ } };
const pick = (p: string | null | undefined, b: any) => (p ? p.split('.').reduce((x, k) => x?.[k], b) : b);
const clean = (o: any) => { if (!o || typeof o != 'object' || Array.isArray(o)) return o; const c: any = {}; for (const k of Object.keys(o)) if (!BAD_KEY.test(k)) c[k] = o[k]; return c; };

/** the writes the page shown has sent (`n`) and has out (`w`): a page's own count (a write a page left still has out is not this one's) */
let W = { n: 0, w: 0 }, wired = 0;

/** The request layer's part, once per runtime: writes counted (and the entries dropped after each), the mark taken off before fetch, a 401 drops them. */
const wire = () => {
  if (wired) return;
  wired = 1;
  R.wrap.push(async (call, go) => {
    const w = call.m != 'GET' && call.m != 'HEAD', c = W;
    if (w) c.w++;
    try {
      const res = await go();
      if (res.status == 401) drop();
      return res;
    } finally { if (w) { c.w--; c.n++; drop(); } }
  });
  // (first: the handover never takes a prefetch's response, nor sees its mark)
  R.inner.unshift(async (r, next) => {
    if (!r.headers.has(MARK)) return next(r);
    const h = new Headers(r.headers);
    h.delete(MARK);
    const res = await R.env.fetch(new Request(r, { headers: h }));
    if (!res.ok) throw new SinterError(res.status, null, 'prefetch failed');
    return res;
  });
};

/** The listeners of page `pg` (its root's): links to `pages` request their data ahead. `lists`: the array parameters' reader, when a page has some. */
export function ahead(pg: Page & { rs?: Record<string, any> }, pages: PrefetchPage[], lists?: (h: string, names: string[], out: Record<string, unknown>) => Record<string, unknown>): void {
  wire();
  const busy = new Set<string>(), c = (W = { n: 0, w: 0 });
  // what an earlier page prefetched and no page took
  try {
    const s = session(), old: string[] = [];
    for (let i = 0; s && i < s.length; i++) { const k = s.key(i); if (k?.startsWith(P) && !(now() - (read(k)?.t ?? 0) <= MAX_AGE)) old.push(k); }
    for (const k of old) s!.removeItem(k);
  } catch { /* none */ }

  /** requests the data of the page `a` leads to, unless it is this page, another site, or not one of the app's pages */
  const go = (a: HTMLAnchorElement) => {
    const here = new URL(href());
    let u: URL;
    try { u = new URL(a.getAttribute('href')!, here); } catch { return; }
    // a link that stays in the page (query-links.ts asks the page): nothing to hand over
    if ((pg as { sm?: (to: URL, t: Element) => boolean }).sm?.(u, a)) return;
    if (u.origin != here.origin || a.hasAttribute('download') || (a.target && a.target != '_self')) return;
    if (u.pathname == here.pathname && u.search == here.search) return;
    const net = (globalThis as any).navigator?.connection;
    if (net?.saveData || /2g/.test(net?.effectiveType ?? '')) return;
    const segs = segments(u.pathname), page = pages.find((p) => p.m.some((m) => segsMatch(segments(m), segs)));
    if (!page) return;
    const $url = readUrl(u.href, page.m), scope = { $url: lists && page.a ? lists(u.href, page.a, $url) : $url };
    const g = page.g;
    if (g) try { if (!(g.t.s == 's' ? session() : storage())?.getItem(g.t.k) && (g.f == null || page.f[g.f]!(scope))) return; } catch { return; }
    // resources that read different parts of one response share its request, as on the page
    const sent = new Map<string, Promise<unknown>>();
    for (const r of page.r) {
      let url: string | false;
      try { url = page.f[r.u]!(scope); } catch { continue; }
      if (!url) continue;
      const key = keyOf(url, r.i, r.t), had = read(key);
      if (busy.has(key) || (had && now() - had.t < MAX_AGE / 3)) continue;
      // data this page has loaded from the same request: handed over, no request
      const own = Object.values(pg.rs ?? {}).find((x) => !x.p && (x.o.s ?? null) == (r.i ?? null) && (x.o.t ?? null) == (r.t ?? null) && x.u == url && x.meta.loadedAt != null);
      if (own) { write(key, own.data, own.meta.total); continue; }
      busy.add(key);
      const w = c.n;
      let q = sent.get(url);
      if (!q) sent.set(url, (q = send(url, { priority: 'low', retry: false, headers: { [MARK]: '1' } })));
      q.then((body) => {
        // a mutation ran meanwhile: the response may predate it
        if (c.w || c.n != w) return;
        let items = pick(r.i, body);
        if (r.k && !Array.isArray(items)) return;
        if (Array.isArray(items)) items = items.map(clean);
        write(key, items, r.t ? pick(r.t, body) : null);
      }, () => {}).finally(() => busy.delete(key));
    }
  };

  let timer: unknown = null, at: Element | null = null;
  const cancel = () => { if (timer != null) clear(timer); timer = null; at = null; };
  const link = (e: Event) => (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
  const later = (e: Event) => {
    const a = link(e);
    if (!a || a == at) return;
    cancel();
    at = a;
    timer = timeout(() => { timer = null; go(a); }, HOVER);
  };
  // a mouse or pen press is a click about to happen: at once; a touch may start a scroll: it waits as a hover does,
  // and the browser's pointercancel (it took the gesture for scrolling) ends the wait
  const press = (e: Event) => {
    if ((e as PointerEvent).pointerType == 'touch') return later(e);
    const a = link(e);
    if (a) { cancel(); go(a); }
  };
  const leave = (e: Event) => { if (at && !at.contains((e as PointerEvent).relatedTarget as Node | null)) cancel(); };
  const on: Array<[string, (e: Event) => void]> = [['pointerover', later], ['focusin', later], ['pointerout', leave], ['focusout', leave], ['pointerdown', press], ['pointercancel', cancel]];
  const n = pg.n as unknown as EventTarget;
  for (const [t, f] of on) n.addEventListener(t, f, { passive: true });
  pg.o.push(() => { cancel(); for (const [t, f] of on) n.removeEventListener(t, f); });
}
