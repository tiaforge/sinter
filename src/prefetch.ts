// Next-page data. When a link to another page of the app is about to be followed (the pointer
// rests on it, a touch or a press starts on it, it gets focus), the data that page loads first is
// requested now, and stored in sessionStorage for it: the next page shows it at once and
// revalidates, as with `cache`. The compiler describes each page (its `data-sn-path` patterns and
// the resources whose request only the URL decides); the build puts every page's description in
// one module, which every page gets.
//
// With swaps on, a page that is swapped in needs no second request: what was requested for it, on hover or as the swap
// starts (`ahead`), is what it mounts with (ahead.ts).
import type { ResourceDef } from './ir.js';
import type { App, Feature } from './runtime/app.js';
import { PREFETCH_MARK, PREFETCH_PREFIX } from './runtime/config.js';
import { clean, pick } from './runtime/store.js';
import { readEntry, writeEntry } from './back.js';
import { type Ahead, type Asked, aim } from './ahead.js';
import { SWAP } from './runtime/flags.js';
import { readUrl, segments, segsMatch } from './runtime/url.js';
import type { lists } from './runtime/lists.js';
import type { recall } from './runtime/remember.js';

export { lists } from './runtime/lists.js';
export { recall } from './runtime/remember.js';
/** what the prefetch module's URL functions call (compile.ts `requestUrl`), each imported only where one does */
export { $hq, $hv, $href, $rq, withParams } from './runtime/url.js';
export { toPage } from './runtime/pages.js';

/** One page of the app, as the build describes it. */
export interface PrefetchPage {
  /** path patterns (`/article/:slug`), or the paths the page's file is served at */
  m: string[];
  /**
   * the page's resources whose request only `$url` decides: `u` the function that makes its URL (a paginated one's first
   * page, or the page `model` names; false: its `when` is false), `select`, `total` (absent: none), `k` for a collection
   */
  r: Array<{ u: number; i?: string | null; t?: string | null; k?: 1 }>;
  /** the functions `u` and `g.f` index */
  f: Array<(s: any) => any>;
  /** the page's array parameters (`IR.urlArrays`), read as lists */
  a?: string[];
  /** `data-sn-remember`: its cookie and the parameters, which a link without a query opens the page with */
  c?: [cookie: string, names: string];
  /** `data-sn-signed-in`: its API's token storage (`l`ocal or `s`ession, key) and condition (`f`): signed out, the visitor is sent on, so nothing is requested */
  g?: { t: { s: 'l' | 's'; k: string }; f?: number };
}

/** prefetched data older than this is not shown */
export const MAX_AGE = 30_000;
/** how long the pointer rests on a link (or a link has focus) before its page's data is requested */
export const HOVER = 65;
/** a swapped-in page starts with data at most this old when the swap starts (older: shown, and requested again, as on a load) */
export const FRESH = 5000;

const keyOf = (url: string, select?: string | null, total?: string | null) => PREFETCH_PREFIX + JSON.stringify([url, select, total]);

/** `l`: `lists`, passed by an app with a page that has array parameters, `rc`: `recall`, by one with remembered parameters (others carry none of it) */
export function prefetch(pages: PrefetchPage[], l?: typeof lists, rc?: typeof recall): Feature {
  return {
    name: 'prefetch',
    install(app: App) {
      const env = app.env, busy = new Set<string>();
      // with swaps on, what was requested for the next page (swap-run.ts gives it what is still good)
      let log: Ahead = { to: '', q: new Map() };
      const good = (x?: Asked) => !!x && env.now() - x.t < FRESH && x.w == app.req.writes && !app.req.writing;
      if (SWAP) app.req.ahead = (req, res, c) => {
        const a = log.q.get(req.url);
        if (a && !a.req) { Object.assign(a, { req, c, res: res.then((r) => r.clone()) }); a.res!.catch(() => {}); }
      };
      // what an earlier page prefetched and no page took
      try {
        const s = env.session(), old: string[] = [];
        for (let i = 0; s && i < s.length; i++) {
          const k = s.key(i);
          if (k?.startsWith(PREFETCH_PREFIX) && !((env.now() - (readEntry(env, k)?.t ?? 0)) <= MAX_AGE)) old.push(k);
        }
        for (const k of old) s!.removeItem(k);
      } catch { /* storage failures are ignored */ }

      app.ext.prefetch = {
        take(def: ResourceDef, url: string) {
          const key = keyOf(url, def.select, def.total), e = readEntry(env, key);
          if (!e) return null;
          try { env.session()?.removeItem(key); } catch { /* ignored */ }
          return env.now() - e.t <= MAX_AGE ? e : null;
        },
        ...(SWAP ? { ahead(u: URL) { if (app.ext.swaps) request(u, true); }, log: () => log, good } : {}),
      };

      /** requests the data of the page `href` leads to, unless it is this page, another site, or not one of the app's pages */
      const go = (a: HTMLAnchorElement) => {
        const here = new URL(env.href());
        let u: URL;
        try { u = new URL(a.getAttribute('href')!, here); } catch { return; }
        // a link that stays in the page (query-links.ts: the navigation handlers, asked): nothing to hand over
        if (app.decide?.({ from: here.href, to: u.href, kind: 'push', source: 'link', trigger: a })?.name == 'same') return;
        if (u.origin != here.origin || a.hasAttribute('download') || (a.target && a.target != '_self')) return;
        if (u.pathname == here.pathname && u.search == here.search) return;
        const net = (globalThis as any).navigator?.connection;
        if (net?.saveData || /2g/.test(net?.effectiveType ?? '')) return;
        request(u);
      };
      /** `now`: a swap to `u` starts, so what its page loads is requested unless it has just been */
      const request = (u: URL, now?: boolean) => {
        const segs = segments(u.pathname), page = pages.find((p) => p.m.some((m) => segsMatch(segments(m), segs)));
        if (!page) return;
        // (a hover while a swap is under way does not take its page's place)
        const to = u.href.split('#')[0]!, mine = SWAP && !!app.ext.swaps && (now || log.to == to || app.ext.swaps());
        if (mine) {
          if (log.to != to) log = { to, q: new Map() };
          aim(to);
        }
        // (the URL the page will have, `remember`: its requests are for that one)
        const kept = rc && page.c && !u.search ? rc(document.cookie, ...page.c) : '', at = kept ? `${u.origin}${u.pathname}?${kept}` : u.href;
        const scope = { $url: l && page.a ? l(at, page.a, readUrl(at, page.m)) : readUrl(at, page.m) };
        const g = page.g;
        if (g) try { if (!(g.t.s == 's' ? env.session() : env.storage())?.getItem(g.t.k) && (g.f == null || page.f[g.f]!(scope))) return; } catch { return; }
        // resources that read different parts of one response (`select`) share its request, as on the page
        const reqs = new Map<string, Promise<unknown>>(), q = log.q;
        for (const r of page.r) {
          // the request its first load sends, as the pager writes it (keyset and append: the first page)
          let url: string | false;
          try { url = page.f[r.u]!(scope); } catch { continue; }
          if (!url) continue;
          const key = keyOf(url, r.i, r.t), had = readEntry(env, key), abs = mine ? new URL(url, u).href : '';
          if (now ? !reqs.has(url) && good(q.get(abs)) : busy.has(key) || (had && env.now() - had.t < MAX_AGE / 3)) continue;
          // data this page has loaded from the same request: handed over, no request
          const own = app.ir.resources.find((d) => !d.paginate && d.select == r.i && d.total == r.t && app.resource(d.name).loader?.url?.() == url && app.resource(d.name).meta.loadedAt != null);
          if (own) { const b = app.resource(own.name).base(); writeEntry(env, key, b.items, b.total); if (!now) continue; }
          busy.add(key);
          const w = app.req.writes;
          let req = reqs.get(url), a = mine ? req && q.get(abs) : undefined;
          if (a) a.n++;
          else if (mine) q.set(abs, a = { t: env.now(), w, n: 1, k: key });
          if (!req) reqs.set(url, req = app.req.send(abs || url, { ...(now ? {} : { priority: 'low' as const }), retry: false, headers: { [PREFETCH_MARK]: '1' } }));
          req.then((body) => {
            // (the page it is for has mounted: it took the response)
            if (a?.x) return;
            // a mutation ran meanwhile: the response may predate it
            if (app.req.writing || app.req.writes != w) return;
            let items = pick(r.i, body);
            if (r.k && !Array.isArray(items)) return;
            if (Array.isArray(items)) items = items.map(clean);
            const t = r.t ? pick(r.t, body) : null;
            // not written when the storage is full: next-page data is a hint, not worth evicting the cache for
            writeEntry(env, key, items, t == null ? null : +t);
            if (a) { a.v = body; a.ok = true; }
          }, () => { if (q.get(abs) === a) q.delete(abs); }).finally(() => busy.delete(key));
        }
      };

      let timer: unknown = null, at: Element | null = null;
      const cancel = () => { if (timer != null) env.clearTimeout(timer); timer = null; at = null; };
      const link = (e: Event) => (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      const later = (e: Event) => {
        const a = link(e);
        if (!a || a == at) return;
        cancel();
        at = a;
        timer = env.setTimeout(() => { timer = null; go(a); }, HOVER);
      };
      // a mouse or pen press is a click about to happen: at once. A touch may start a scroll: it waits as
      // a hover does, and the browser's pointercancel (it took the gesture for scrolling) ends the wait
      const press = (e: Event) => {
        if ((e as PointerEvent).pointerType == 'touch') return later(e);
        const a = link(e);
        if (a) { cancel(); go(a); }
      };
      const leave = (e: Event) => { if (at && !at.contains((e as PointerEvent).relatedTarget as Node | null)) cancel(); };
      const on: Array<[string, (e: Event) => void]> = [['pointerover', later], ['focusin', later], ['pointerout', leave], ['focusout', leave], ['pointerdown', press], ['pointercancel', cancel]];
      for (const [type, fn] of on) app.root.addEventListener(type, fn, { passive: true });
      app.addCleanup(() => { cancel(); for (const [type, fn] of on) app.root.removeEventListener(type, fn); });
    },
  };
}
