// @vitest-environment node
// Pagers of the next back end (src/next/rt/res-pager.ts): numbered (page number or items to skip), `model: $url.page`
// (the URL is the single source: page() writes it, a push; a filter change starts at page 1, a replace; Back restores
// the URL's page), append (`next` by cursor joins the items; a reload asks for all of them; not cached). Behaviour:
// test/behaviour/paginate.test.ts and page-model.test.ts.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { IR } from '../../src/ir.js';
import { numberPaths } from '../../src/paths.js';
import { bind, mark, page, type Page } from '../../src/next/rt/core.js';
import { setEnv } from '../../src/next/rt/env.js';
import { cache } from '../../src/next/rt/res-cache.js';
import { pagers } from '../../src/next/rt/res-page.js';
import { puts } from '../../src/next/rt/res-cache-write.js';
import { ordered } from '../../src/next/rt/locale.js';
import { append, pager, type AppendOpts, type PagerOpts, type PageMeta } from '../../src/next/rt/res-pager.js';
import { onFail, resource, type Res, type ResOpts } from '../../src/next/rt/res.js';
import { U, url } from '../../src/next/rt/url.js';
import { writes } from '../../src/next/rt/url-write.js';

interface Sent { url: string; ok(body: unknown, status?: number): void; aborted(): boolean }
let sent: Sent[], at: string, hist: string[], pos: number, pop: Array<(e: Event) => void>, ses: Map<string, string>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const go = (u: string) => new URL(u, at).href;

beforeEach(() => {
  sent = []; at = 'http://localhost/'; hist = [at]; pos = 0; pop = []; ses = new Map();
  setEnv({
    href: () => at,
    now: () => 0,
    fetch: (r) => new Promise((ok, no) => {
      sent.push({ url: r.url.replace('http://localhost', ''), ok: (b, s) => ok(json(b, s)), aborted: () => r.signal.aborted });
      r.signal.addEventListener('abort', () => no(r.signal.reason));
    }),
    pushState: (u) => { hist.splice(++pos, hist.length, (at = go(u))); },
    replaceState: (u) => { hist[pos] = at = go(u); },
    listen: (t, fn) => { if (t == 'popstate') pop.push(fn); return () => {}; },
    trusted: () => true,
    session: () => ({
      get length() { return ses.size; }, key: (i: number) => [...ses.keys()][i] ?? null,
      getItem: (k: string) => ses.get(k) ?? null, setItem: (k: string, v: string) => void ses.set(k, v), removeItem: (k: string) => void ses.delete(k),
    }) as unknown as Storage,
  });
});
afterEach(() => { setEnv(null); onFail.f = undefined; U.e = null; });

const settle = () => new Promise((r) => setTimeout(r, 0));
const urls = () => sent.map((s) => s.url);
const ALL = Array.from({ length: 7 }, (_, i) => ({ id: i + 1, at: 100 - i, tag: i % 2 ? 'js' : 'go' }));
/** Answers the last request as a server over ALL would: `page` / `offset` and `limit`, or a cursor `at` with `direction`. */
const answer = async (o: { total?: boolean; more?: boolean; status?: number } = {}) => {
  const s = sent.at(-1)!, q = new URL(s.url, 'http://x').searchParams, n = Number(q.get('limit'));
  const all = ALL.filter((x) => !q.get('tag') || x.tag == q.get('tag'));
  const skip = q.has('offset') ? Number(q.get('offset')) : (Number(q.get('page') || 1) - 1) * n;
  const run = q.get('direction') == 'next' ? all.filter((x) => x.at < Number(q.get('at'))) : all.slice(skip);
  s.ok(o.status ? {} : { items: run.slice(0, n), ...(o.total === false ? {} : { total: all.length }), ...(o.more ? { more: run.length > n } : {}) }, o.status);
  await settle();
};

/** A page with `$url` and paginated resource `a` (`/api/a?tag={$url.tag}`, key `id`), a binding on its data and meta. */
function mount(p: Partial<PagerOpts> | Partial<AppendOpts>, o: Omit<ResOpts, 'd'> = {}) {
  const ir: IR = {
    v: 2, actions: [], templates: [],
    resources: [{ name: 'a', src: [], paginate: { mode: 'numbered', size: 3, sizeParam: 'limit', cursor: null, directionParam: 'direction', pageParam: 'page', model: 'page' } }],
    roots: [{ id: 0, tag: 'p', b: [{ k: 'text', f: 0, d: ['$url.tag', '$url.page'] }, { k: 'text', f: 0, d: ['$r.a', '$meta.a'] }, { k: 'on', n: 'click', f: 0, w: ['$url.tag'] }] }],
  };
  const ps = numberPaths(ir), b = ir.roots[0]!.b, d = b[0]!.d as unknown as number[], tag = (b[2]!.w as unknown as number[])[0]!;
  let r!: Res;
  const pg = page(ps, [], (pg, $) => {
    url(pg);
    writes(pg);
    r = resource(pg, 'a', ($) => `/api/a${$.$url.tag ? '?tag=' + $.$url.tag : ''}`, { k: ['id'], s: 'items', t: 'total', ...o, d, x: [...(o.o ? [ordered] : []), 'c' in p ? append({ z: 3, l: 'limit', ...p } as AppendOpts) : pager({ z: 3, l: 'limit', ...p } as PagerOpts), ...(o.x ?? [])] });
    pagers(pg);
    puts(pg);
    bind(b[1]!.d as unknown as number[], () => void $.$r.a);
  }, { root: {} as ParentNode, wire: 'now' });
  const m = r.meta as PageMeta;
  const meta = () => [m.page, m.pages, m.from, m.to, m.hasPrev, m.hasNext].join();
  const ids = () => r.data.map((x: any) => x.id).join();
  /** a click handler `$url.tag = v` */
  const retag = async (v: string | null) => { U.e = {} as Event; pg.$.$u('tag', (pg.$.$url.tag = v)); mark(pg, tag); U.e = null; await settle(); };
  const back = async () => { at = hist[--pos]!; for (const f of pop) f(new Event('popstate')); await settle(); };
  return { pg: pg as Page, r, m, meta, ids, retag, back, page: async (t: string | number) => { r.p!(t); await settle(); } };
}

describe('numbered', () => {
  test('the page number and size; page(n), next, prev, first, last; nothing past the ends', async () => {
    const p = mount({ p: 'page' });
    expect(urls()).toEqual(['/api/a?page=1&limit=3']);
    expect(p.meta()).toBe('1,,,,false,false');
    await answer();
    expect([p.ids(), p.meta()]).toEqual(['1,2,3', '1,3,1,3,false,true']);
    await p.page(3);
    await answer();
    expect([p.ids(), p.meta()]).toEqual(['7', '3,3,7,7,true,false']);
    await p.page('next');
    expect(sent).toHaveLength(2);
    await p.page('prev');
    await answer();
    expect(p.meta()).toBe('2,3,4,6,true,true');
    // first and last load whatever the flags say
    await p.page('first');
    await answer();
    await p.page('first');
    await p.page('last');
    expect(urls().slice(2)).toEqual(['/api/a?page=2&limit=3', '/api/a?page=1&limit=3', '/api/a?page=1&limit=3', '/api/a?page=3&limit=3']);
  });

  test('`numbered: \'offset\'`: the items to skip; a total unknown: a full page offers the next, `last` does nothing', async () => {
    const p = mount({ p: 'offset', o: 1 });
    await answer({ total: false });
    expect(p.meta()).toBe('1,,1,3,false,true');
    await p.page('next');
    expect(urls().at(-1)).toBe('/api/a?offset=3&limit=3');
    await answer({ total: false });
    await p.page('last');
    expect(sent).toHaveLength(2);
  });

  test('`more` from the response; before the first load prev and next do nothing; a URL change starts at page 1', async () => {
    const p = mount({ p: 'page', y: 'more' });
    await p.page('next');
    expect(sent).toHaveLength(1);
    await answer({ total: false, more: true });
    await p.page(2);
    await answer({ total: false, more: true });
    expect(p.meta()).toBe('2,,4,6,true,true');
    await p.retag('go');
    expect(urls().at(-1)).toBe('/api/a?tag=go&page=1&limit=3');
    expect(hist).toEqual(['http://localhost/', 'http://localhost/?tag=go']);
  });

  test('a target it cannot go to: the error, reported, no request; the next load clears it', async () => {
    const failed: unknown[] = [];
    onFail.f = (_, e) => failed.push(e.message);
    const p = mount({ p: 'page' });
    await answer();
    await p.page('nex!');
    expect(sent).toHaveLength(1);
    expect(p.m.error?.message).toBe('page(a, "nex!"): not a direction');
    expect(failed).toEqual([p.m.error?.message]);
    await p.page(2);
    await answer();
    expect(p.m.error).toBeNull();
  });
});

describe('model: $url.page', () => {
  test('the URL\'s page restored at mount; page() writes it (a push), the pager follows; page 1 deletes it; past the start nothing', async () => {
    at = 'http://localhost/?page=2';
    hist = [at];
    const p = mount({ p: 'page', m: 'page', z: 2 });
    expect(urls()).toEqual(['/api/a?page=2&limit=2']);
    await answer();
    expect(p.meta()).toBe('2,4,3,4,true,true');
    await p.page('next');
    // `$url.page` is the page asked for at once, `$meta.page` the page shown when it arrives
    expect(p.pg.$.$url.page).toBe('3');
    expect(p.m.page).toBe(2);
    await answer();
    expect(p.m.page).toBe(3);
    await p.page('prev');
    await answer();
    await p.page('prev');
    await answer();
    expect(hist).toEqual(['http://localhost/?page=2', 'http://localhost/?page=3', 'http://localhost/?page=2', 'http://localhost/']);
    await p.page('prev');
    expect(hist).toHaveLength(4);
    expect(urls()).toEqual(['/api/a?page=2&limit=2', '/api/a?page=3&limit=2', '/api/a?page=2&limit=2', '/api/a?page=1&limit=2']);
  });

  test('?page=abc is page 1; a target past the last page is clamped, `next` there does nothing; fast `next` counts from the page asked for', async () => {
    at = 'http://localhost/?page=abc';
    const p = mount({ p: 'page', m: 'page', z: 2 });
    expect(urls()).toEqual(['/api/a?page=1&limit=2']);
    await answer();
    await p.page(9);
    expect(at).toBe('http://localhost/?page=4');
    await answer();
    await p.page('next');
    expect(sent).toHaveLength(2);
    await p.page(1);
    await p.page('next');
    await p.page('next');
    expect(urls().at(-1)).toBe('/api/a?page=3&limit=2');
  });

  test('no total: `next` while a page loads is ignored', async () => {
    const p = mount({ p: 'page', m: 'page', z: 2 });
    await answer({ total: false });
    await p.page('next');
    await p.page('next');
    await answer({ total: false });
    expect(p.m.page).toBe(2);
  });

  test('a failed page: `$meta.page` stays, `next` counts from it, the failed page asked again reloads it', async () => {
    const p = mount({ p: 'page', m: 'page', z: 2 });
    await answer();
    await p.page('next');
    await answer({ status: 500 });
    expect(p.m.page).toBe(1);
    await p.page('next');
    expect(urls()).toEqual(['/api/a?page=1&limit=2', '/api/a?page=2&limit=2', '/api/a?page=2&limit=2']);
    await answer();
    expect(p.m.page).toBe(2);
    expect(hist).toEqual(['http://localhost/', 'http://localhost/?page=2']);
  });

  test('a filter change starts at page 1 and deletes the parameter in the same entry; Back restores the page with the old filter', async () => {
    at = 'http://localhost/?page=3';
    hist = [at];
    const p = mount({ p: 'page', m: 'page', z: 2 });
    await answer();
    await p.retag('js');
    expect(hist).toEqual(['http://localhost/?page=3', 'http://localhost/?tag=js']);
    await answer();
    expect(p.ids()).toBe('2,4');
    await p.back();
    expect(urls().at(-1)).toBe('/api/a?page=3&limit=2');
    await answer();
    expect([p.ids(), p.m.page]).toEqual(['5,6', 3]);
    expect(hist).toEqual(['http://localhost/?page=3', 'http://localhost/?tag=js']);
    expect(at).toBe('http://localhost/?page=3');
  });

  test('`when` false: page() does nothing; turning true later is a change: page 1', async () => {
    at = 'http://localhost/?page=3';
    let on = false;
    const p = mount({ p: 'page', m: 'page', z: 2 }, { w: () => on });
    await p.page('next');
    expect(sent).toHaveLength(0);
    on = true;
    await p.retag(null);
    // the first URL after mount restores the URL's page
    expect(urls()).toEqual(['/api/a?page=3&limit=2']);
    on = false;
    await p.retag(null);
    on = true;
    await p.retag(null);
    expect(urls().at(-1)).toBe('/api/a?page=1&limit=2');
    expect(at).toBe('http://localhost/');
  });
});

describe('append', () => {
  const A = { c: ($: any) => ({ at: $.$p.at, no: null }), d: ['direction', 'first', 'next'] as [string, string, string] };

  test('next joins the page after the last item (its cursor); nothing more: no request; a reload asks for everything in one request', async () => {
    const p = mount(A);
    expect(urls()).toEqual(['/api/a?limit=3&direction=first']);
    await answer();
    expect([p.ids(), p.meta()]).toEqual(['1,2,3', ',3,1,3,false,true']);
    const first = p.r.data[0];
    await p.page('next');
    expect(urls().at(-1)).toBe('/api/a?at=98&limit=3&direction=next');
    await answer();
    expect([p.ids(), p.meta()]).toEqual(['1,2,3,4,5,6', ',3,1,6,false,true']);
    expect(p.r.data[0]).toBe(first);
    expect(p.r.u).toBeNull();
    await p.page('prev');
    await p.page('next');
    await answer();
    expect([p.ids(), p.meta()]).toEqual(['1,2,3,4,5,6,7', ',3,1,7,false,false']);
    await p.page('next');
    expect(sent).toHaveLength(3);
    void p.r.load();
    await settle();
    expect(urls().at(-1)).toBe('/api/a?limit=7&direction=first');
    await answer();
    expect([p.ids(), p.m.hasNext]).toEqual(['1,2,3,4,5,6,7', false]);
  });

  test('`more`; a URL change starts from the first page', async () => {
    const p = mount({ ...A, y: 'more' }, { t: undefined });
    await answer({ more: true });
    await p.page('next');
    await answer({ more: true });
    expect(p.m.hasNext).toBe(true);
    await p.retag('go');
    expect(urls().at(-1)).toBe('/api/a?tag=go&limit=3&direction=first');
    await answer({ more: true });
    expect(p.ids()).toBe('1,3,5');
  });

  test('after appending, a dependency\'s mark that leaves the URL as it was loads nothing (main\'s); a change starts again', async () => {
    const p = mount(A);
    await answer();
    await p.page('next');
    await answer();
    await p.retag(null);
    expect(sent).toHaveLength(2);
    expect(p.ids()).toBe('1,2,3,4,5,6');
    await p.retag('go');
    expect(urls().at(-1)).toBe('/api/a?tag=go&limit=3&direction=first');
  });

  test('appended pages are merged in `order` (locale.ts `ordered`, as the generator writes it: before the pager)', async () => {
    const p = mount(A, { o: '-id' });
    await answer();
    expect(p.ids()).toBe('3,2,1');
    await p.page('next');
    expect(urls().at(-1)).toBe('/api/a?at=100&limit=3&direction=next');
    await answer();
    expect(p.ids()).toBe('4,3,2,1');
  });

  test('cached: the first page is, appended pages are not', async () => {
    const p = mount(A, { x: [cache()] });
    await answer();
    const key = [...ses.keys()];
    expect(key).toHaveLength(1);
    expect(JSON.parse(key[0]!.slice(5))[0]).toBe('/api/a?limit=3&direction=first');
    await p.page('next');
    await answer();
    expect(JSON.parse(ses.get(key[0]!)!).items).toHaveLength(3);
    expect(ses.size).toBe(1);
  });
});
