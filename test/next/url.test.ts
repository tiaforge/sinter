// @vitest-environment node
// `$url` of the next back end (src/next/rt/url.ts): read from the query and the first matching path pattern, array
// parameters as lists; writes normalized as a reload reads them; one history write after the flush, a push when the
// user's event (not `input`) or the compiler's kind asked for one, else a replace, nothing when the query is the
// same; Back / Forward read it again in place, mark `$url`, write nothing. (Behaviour: test/behaviour/url-history.)
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { IR } from '../../src/ir.js';
import { numberPaths } from '../../src/paths.js';
import { bind, destroy, mark, page, under, type Page } from '../../src/next/rt/core.js';
import { setEnv } from '../../src/next/rt/env.js';
import { PUSH, U, url, type Loc } from '../../src/next/rt/url.js';
import { writes } from '../../src/next/rt/url-write.js';

let at: string, hist: string[], pos: number, pop: Array<(e: Event) => void>, calls: string[];
const go = (u: string) => new URL(u, at).href;

beforeEach(() => {
  at = 'http://localhost/a/s?z=1&off=1&e=x&b=2';
  hist = [at]; pos = 0; pop = []; calls = [];
  setEnv({
    href: () => at,
    pushState: (u) => { calls.push('push ' + u); hist.splice(++pos, hist.length, (at = go(u))); },
    replaceState: (u) => { calls.push('replace ' + u); hist[pos] = at = go(u); },
    listen: (t, fn) => { if (t == 'popstate') pop.push(fn); return () => { pop = pop.filter((f) => f != fn); }; },
    trusted: (e) => (e as any).user,
  });
});
afterEach(() => { setEnv(null); U.e = null; });

const settle = () => new Promise((r) => setTimeout(r, 0));
const back = async () => { at = hist[--pos]!; for (const f of pop) f(new Event('popstate')); await settle(); };

/** A page reading `$url` (a binding on `$url.tab` and the whole object), with path pattern `/a/:slug` and array parameter `tag`. */
function mount() {
  const ir: IR = {
    v: 2, resources: [], actions: [], templates: [],
    roots: [{ id: 0, tag: 'p', b: [{ k: 'text', f: 0, d: ['$url.tab', '$url.**'] }, { k: 'on', n: 'click', f: 0, w: ['$url.tab', '$url.page', '$url.q', '$url.tag'] }] }],
  };
  const ps = numberPaths(ir), w = ir.roots[0]!.b[1]!.w as unknown as number[], seen: string[] = [];
  let n = 0;
  const pg = page(ps, [], (p, $) => {
    n++;
    url(p, ['/b/:id', '/a/:slug'], ['tag']);
    writes(p);
    bind(ir.roots[0]!.b[0]!.d as unknown as number[], () => seen.push(JSON.stringify($.$url)));
  }, { root: {} as ParentNode, wire: 'now' }) as Page & { ul: Loc };
  /** a handler: `$url.<name> = v` in event `e` (a user's click by default), its write marked */
  const write = (name: string, v: unknown, e: any = { user: true, type: 'click' }, k?: number, list?: boolean) => {
    U.e = e;
    const $ = pg.$;
    $[list ? '$l' : '$u'](name, ($.$url[name] = v), k);
    mark(pg, w[['tab', 'page', 'q', 'tag'].indexOf(name)]!);
    U.e = null;
  };
  return { pg, $url: pg.$.$url, seen, write, passes: () => n, d: ir.roots[0]!.b[0]!.d as unknown as number[] };
}

test('read at mount: the query (the last of a repeated name), the first matching pattern\'s segments, array parameters as lists; once though the mount runs twice', () => {
  at = 'http://localhost/a/x%20y?z=1&z=2&__proto__=1&tag=go&tag=js';
  const { $url, pg, passes } = mount();
  expect(passes()).toBe(2);
  expect({ ...$url }).toEqual({ z: '2', slug: 'x y', tag: ['go', 'js'] });
  expect(pg.$.$url).toBe($url);
  at = 'http://localhost/c';
  expect({ ...mount().$url }).toEqual({ tag: [] });
});

test('a user\'s click pushes once after the flush; the values are normalized; order kept; path parameters stay in the path', async () => {
  const { write, $url, seen } = mount();
  write('page', 0);
  write('q', true);
  write('tab', '');
  write('slug', 'other');
  expect(calls).toEqual([]);
  await settle();
  expect(calls).toEqual(['push http://localhost/a/s?z=1&off=1&e=x&b=2&page=0&q=1']);
  expect({ ...$url }).toEqual({ z: '1', off: '1', e: 'x', b: '2', slug: 'other', page: '0', q: '1', tag: [] });
  expect(JSON.parse(seen.at(-1)!).q).toBe('1');
  // a list keeps its last item; an object or false removes the parameter; z changes in place
  write('q', ['a', 'b']);
  write('page', { a: 1 });
  write('z', false);
  await settle();
  expect(at).toBe('http://localhost/a/s?off=1&e=x&b=2&q=b');
});

test('replace: not the user\'s event, `input`, or no event; the strongest kind of a pass wins; the same query writes nothing', async () => {
  const { write } = mount();
  write('tab', 'a', null);
  await settle();
  write('tab', 'b', { user: true, type: 'input' });
  await settle();
  write('tab', 'c', { user: false, type: 'click' });
  await settle();
  expect(calls.map((c) => c.split(' ')[0])).toEqual(['replace', 'replace', 'replace']);
  write('tab', 'd', null);
  write('q', 'x', null, PUSH);
  await settle();
  expect(calls.at(-1)).toBe('push http://localhost/a/s?z=1&off=1&e=x&b=2&tab=d&q=x');
  write('tab', 'd');
  await settle();
  expect(calls).toHaveLength(4);
  expect(hist).toHaveLength(2);
});

test('array parameters: always a list, written as repeated keys where the first was', async () => {
  at = 'http://localhost/?tag=a&x=1&tag=b';
  const { write, $url } = mount();
  write('tag', 'c', undefined, undefined, true);
  await settle();
  expect($url.tag).toEqual(['c']);
  expect(at).toBe('http://localhost/?tag=c&x=1');
  write('tag', ['d', null, false, 'e'], undefined, undefined, true);
  await settle();
  expect(at).toBe('http://localhost/?tag=d&tag=e&x=1');
  write('tag', null, undefined, undefined, true);
  await settle();
  expect($url.tag).toEqual([]);
  expect(at).toBe('http://localhost/?x=1');
});

test('Back: `$url` read again in place and marked, nothing written, `ul.b` set for the flush that follows; Forward the same', async () => {
  const { write, $url, seen, pg, d } = mount();
  write('tab', 'a');
  await settle();
  write('tab', 'b');
  await settle();
  expect(hist).toHaveLength(3);
  let b: number | undefined;
  under(pg, pg.$, pg.o, () => bind(d, () => { b = pg.ul.b; }));
  await back();
  expect($url.tab).toBe('a');
  expect(JSON.parse(seen.at(-1)!).tab).toBe('a');
  expect(b).toBe(1);
  expect(pg.ul.b).toBe(0);
  expect(calls).toHaveLength(2);
  // a write that waited is dropped by Back
  write('q', 'w');
  await back();
  expect(calls).toHaveLength(2);
  expect({ ...$url }).toEqual({ z: '1', off: '1', e: 'x', b: '2', slug: 's', tag: [] });
});

test('a history call the browser refuses is reported; `$url` keeps the value. Destroyed: no more popstate', async () => {
  const errs: unknown[] = [];
  const { write, $url, pg } = mount();
  pg.err = (e) => errs.push(e);
  setEnv({ href: () => at, pushState: () => { throw Error('SecurityError'); }, listen: (_, fn) => (pop.push(fn), () => { pop = pop.filter((f) => f != fn); }), trusted: () => true });
  write('tab', 'a');
  await settle();
  expect(errs).toHaveLength(1);
  expect($url.tab).toBe('a');
  destroy(pg);
  expect(pop).toHaveLength(0);
});

describe('the typing hook', () => {
  test('`ul.t` takes the pass\'s kind: true, it commits later', async () => {
    const { write, pg } = mount();
    const kinds: number[] = [];
    pg.ul.t = (k) => (kinds.push(k), true);
    write('q', 'a', { user: true, type: 'input' }, 2);
    await settle();
    expect(kinds).toEqual([2]);
    expect(calls).toEqual([]);
    expect(pg.ul.w(2)).toBe(true);
    expect(calls).toEqual(['replace http://localhost/a/s?z=1&off=1&e=x&b=2&q=a']);
  });
});
