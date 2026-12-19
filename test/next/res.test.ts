// @vitest-environment node
// Resources of the next back end (src/next/rt/res.ts, docs/proposals/next-backend.md §1.5): made once per page and
// name though the mount runs twice; load, select, key, order, total; `$meta` loading / error / loadedAt; a reload when
// a mark reaches the URL's dependencies and the URL changed (the load it supersedes aborted, its late answer dropped);
// typing waits for a pause; `when` false empties without a request; signed out (req-token.ts's `needs()`), no request
// and loaded empty; the page destroyed aborts with GONE; the inline script's response adopted (handover.ts).
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type { IR, PathTable } from '../../src/ir.js';
import { numberPaths } from '../../src/paths.js';
import { bind, destroy, mark, page, under, type Page } from '../../src/next/rt/core.js';
import { call, type CallContext } from '../../src/next/rt/res-call.js';
import { setEnv } from '../../src/next/rt/env.js';
import { GONE, R, SinterError } from '../../src/next/rt/req.js';
import { L } from '../../src/next/rt/helpers.js';
import { ordered } from '../../src/next/rt/locale.js';
import { onFail, resource, TYPING, type Res, type ResOpts } from '../../src/next/rt/res.js';

/** A page's path table: `$r.items`, `$meta.items` (a resource named `items`), and `$s0.tag` (what the URL reads). */
function table(): { ps: PathTable; tag: number } {
  const ir: IR = {
    v: 2, resources: [{ name: 'items', src: [] }], actions: [], templates: [],
    roots: [{ id: 0, tag: 'p', sid: 0, state: 0, b: [{ k: 'text', f: 0, d: ['$r.items', '$meta.items', '$s0.tag'] }, { k: 'on', n: 'click', f: 0, w: ['$s0.tag'] }] }],
  };
  const ps = numberPaths(ir);
  return { ps, tag: ir.roots[0]!.b[1]!.w![0] as unknown as number };
}

interface Sent { r: Request; ok(body: unknown, status?: number): void }
interface Timer { fn: () => void; ms: number; kind?: string; off?: 1 }
let sent: Sent[], timers: Timer[], local: Map<string, string>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const store = (m: Map<string, string>) => ({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }) as unknown as Storage;
const NOW = Date.parse('2026-01-01T09:00:00Z');

beforeAll(async () => {
  // the inline script's map and the window, before handover.ts runs (as test/next/handover.test.ts)
  (globalThis as any)[Symbol.for('sinter.er')] = early;
  (globalThis as any).addEventListener = () => {};
  (globalThis as any).document = { readyState: 'interactive' };
  await import('../../src/next/rt/handover.js');
  await import('../../src/next/rt/req-token.js');
});
const early = new Map<string, { p: Promise<Response>; c: AbortController; h: Record<string, string> }>();

beforeEach(() => {
  sent = []; timers = []; local = new Map();
  setEnv({
    href: () => 'http://localhost/page',
    now: () => NOW,
    fetch: (r) => new Promise((ok, no) => {
      sent.push({ r, ok: (b, s) => ok(json(b, s)) });
      r.signal.addEventListener('abort', () => no(r.signal.reason));
    }),
    setTimeout: (fn, ms, kind) => { const t: Timer = { fn, ms, kind }; timers.push(t); return t; },
    clearTimeout: (t) => { if (t) (t as Timer).off = 1; },
    storage: () => store(local),
  });
});
afterEach(() => { setEnv(null); R.apis = []; onFail.f = undefined; early.clear(); });

/** Lets responses, parsing and the microtask flush run. */
const settle = () => new Promise((r) => setTimeout(r, 0));

/** A page whose mount makes resource `items` (with `o`) and a binding on its data and meta; `tag` is what its URL reads. */
function mount(o: Omit<ResOpts, 'd'> = {}, url = (s: { tag: string }) => `/api/items?tag=${s.tag}`, wire: 'now' | 'late' = 'now') {
  const t = table(), s = { tag: 'a' }, seen: unknown[] = [], made: Res[] = [];
  const pg = page(t.ps, [], (p, $) => {
    made.push(resource(p, 'items', () => url(s), { ...o, d: [t.tag] }));
    bind([t.ps.x['$r.items']!, t.ps.x['$meta.items']!], () => seen.push([$.$r.items, $.$meta.items.loading]));
  }, { root: {} as ParentNode, wire });
  const r = made[0]!;
  return { pg, r, s, seen, made, retag: (v: string, typed?: boolean) => { s.tag = v; mark(pg, t.tag, undefined, typed); } };
}

describe('loading', () => {
  test('made once per page though the mount runs twice; loads at once; select, key (a duplicate replaces the first), order, total', async () => {
    const { pg, r, made, seen } = mount({ s: 'data.items', k: ['id'], o: '-name', t: 'data.total' });
    expect(made).toHaveLength(2);
    expect(made[1]).toBe(r);
    expect(sent.map((x) => x.r.url)).toEqual(['http://localhost/api/items?tag=a']);
    expect(pg.$.$r.items).toEqual([]);
    expect(r.meta).toEqual({ loading: true, error: null, total: null, live: null, loadedAt: null });
    sent[0]!.ok({ data: { total: '7', items: [{ id: 1, name: 'b' }, { id: 2, name: null }, { id: 3, name: 'a10' }, { id: 1, name: 'a9' }, { id: 4, name: 'a2' }] } });
    await settle();
    expect(pg.$.$r.items.map((x: any) => x.id)).toEqual([3, 1, 4, 2]);
    expect(r.data).toBe(pg.$.$r.items);
    expect(pg.$.$meta.items).toBe(r.meta);
    expect(r.meta).toEqual({ loading: false, error: null, live: null, loadedAt: new Date(NOW), total: 7 });
    // the binding saw the data and the meta change (a mark reached it)
    expect(seen.at(-1)).toEqual([r.data, false]);
  });

  test('`ordered` (locale.ts) sorts strings in the app\'s locale (helpers.ts `L`, as main\'s store), the browser\'s without one', async () => {
    const names = async () => {
      const { r } = mount({ ls: 1, o: 'name', x: [ordered] });
      sent.at(-1)!.ok([{ name: 'z' }, { name: 'ä' }, { name: 'a' }]);
      await settle();
      return r.data.map((x: any) => x.name).join();
    };
    expect(await names()).toBe('a,ä,z');
    L.get = () => 'sv';
    try { expect(await names()).toBe('a,z,ä'); } finally { L.get = undefined; }
  });

  test('a single object; `ls` (a list without key) is [] empty and when the answer is not a list', async () => {
    const one = mount();
    expect(one.r.data).toBeNull();
    sent[0]!.ok({ a: 1 });
    await settle();
    expect(one.r.data).toEqual({ a: 1 });
    const ls = mount({ ls: 1, s: 'x' });
    expect(ls.r.data).toEqual([]);
    sent[1]!.ok({ x: 'no' });
    await settle();
    expect(ls.r.data).toEqual([]);
  });

  test('low priority; `load()` sends again with the URL as it is now', async () => {
    const asked: unknown[] = [];
    R.wrap.push((c, go) => (asked.push(c.i.priority), go()));
    const { r, s } = mount({ lo: 1 });
    mount();
    R.wrap.pop();
    expect(asked).toEqual(['low', undefined]);
    s.tag = 'z';
    const p = r.load();
    expect(sent[2]!.r.url).toBe('http://localhost/api/items?tag=z');
    sent[2]!.ok(1);
    await p;
    expect(r.data).toBe(1);
    expect(r.u).toBe('/api/items?tag=z');
  });
});

describe('meta', () => {
  test('a failed load sets the error (reported) and keeps the data; the next load that works clears it', async () => {
    const failed: unknown[] = [];
    onFail.f = (r, e) => failed.push([r.name, e]);
    const { r } = mount();
    sent[0]!.ok({ v: 1 });
    await settle();
    const p = r.load();
    sent[1]!.ok({ message: 'nope' }, 500);
    await p;
    expect(r.data).toEqual({ v: 1 });
    expect(r.meta.loading).toBe(false);
    expect(r.meta.error).toBeInstanceOf(SinterError);
    expect(r.meta.error).toMatchObject({ status: 500, detail: 'nope' });
    expect(failed).toEqual([['items', r.meta.error]]);
    const q = r.load();
    sent[2]!.ok({ v: 2 });
    await q;
    expect(r.meta.error).toBeNull();
    expect(r.data).toEqual({ v: 2 });
  });

  test('a network error is SinterError(0)', async () => {
    setEnv({ href: () => 'http://localhost/page', now: () => NOW, fetch: async () => { throw TypeError('offline'); } });
    const { r } = mount();
    await settle();
    expect(r.meta.error).toMatchObject({ status: 0, message: 'offline' });
  });
});

describe('reloads', () => {
  test('a mark that reaches the URL\'s dependencies loads again if the URL changed; the superseded load is aborted, its answer dropped', async () => {
    const { r, retag } = mount();
    retag('a');
    await settle();
    expect(sent).toHaveLength(1);
    retag('b');
    await settle();
    expect(sent.map((x) => x.r.url)).toEqual(['http://localhost/api/items?tag=a', 'http://localhost/api/items?tag=b']);
    expect(sent[0]!.r.signal.aborted).toBe(true);
    expect(r.meta.loading).toBe(true);
    sent[1]!.ok('b');
    await settle();
    expect(r.data).toBe('b');
    sent[0]!.ok('a');
    await settle();
    expect(r.data).toBe('b');
    expect(r.meta.error).toBeNull();
  });

  test('typing (only keystrokes reached it) waits for a pause; a later change that is not typing loads at once', async () => {
    const { r, retag } = mount();
    retag('ab', true);
    await settle();
    retag('abc', true);
    await settle();
    expect(sent).toHaveLength(1);
    const live = timers.filter((t) => !t.off && t.kind == 'debounce');
    expect(live.map((t) => t.ms)).toEqual([TYPING]);
    live[0]!.fn();
    expect(sent.at(-1)!.r.url).toBe('http://localhost/api/items?tag=abc');
    retag('x', true);
    await settle();
    retag('y');
    await settle();
    expect(timers.filter((t) => !t.off && t.kind == 'debounce')).toHaveLength(0);
    expect(sent.map((x) => x.r.url.split('=')[1])).toEqual(['a', 'abc', 'y']);
    expect(r.u).toBe('/api/items?tag=y');
  });

  test('`when` false: no request, empty and not loaded; true again: loads', async () => {
    let on = true;
    const { r, retag } = mount({ w: () => on, k: ['id'] });
    sent[0]!.ok([{ id: 1 }]);
    await settle();
    on = false;
    retag('b');
    await settle();
    expect(sent).toHaveLength(1);
    expect(r.data).toEqual([]);
    expect(r.meta).toMatchObject({ loading: false, error: null, loadedAt: null });
    on = true;
    retag('c');
    await settle();
    expect(sent.at(-1)!.r.url).toBe('http://localhost/api/items?tag=c');
  });

  test('a URL function that throws: reported to the page, no request', async () => {
    const err = vi.fn();
    const t = table();
    const pg = page(t.ps, [], (p) => { resource(p, 'items', () => { throw Error('bad'); }, {}); }, { root: {} as ParentNode, wire: 'now', err });
    expect(sent).toHaveLength(0);
    expect(err).toHaveBeenCalledWith(Error('bad'));
    expect(pg.$.$r.items).toBeNull();
  });

  test('the page destroyed: its load aborted with GONE, nothing it brings kept', async () => {
    const { pg, r } = mount();
    destroy(pg);
    expect(sent[0]!.r.signal.aborted).toBe(true);
    expect(sent[0]!.r.signal.reason).toBe(GONE);
    await settle();
    expect(r.meta.loading).toBe(true);
  });
});

describe('signed out', () => {
  const api = { n: 'api', b: '/api', t: { s: 'l' as const, k: 'tok', h: 'Authorization', p: 'Token ', r: ['/items'] } };

  test('a load that needs the token, none stored: no request, loaded and empty, no error', async () => {
    R.apis = [api];
    const { r, seen } = mount({ k: ['id'] });
    expect(sent).toHaveLength(0);
    expect(r.data).toEqual([]);
    expect(r.meta).toEqual({ loading: false, error: null, total: null, live: null, loadedAt: new Date(NOW) });
    expect(seen).toEqual([[[], false], [[], false]]);
  });

  test('a path that works without it is sent; with a token stored, sent with it', async () => {
    R.apis = [{ ...api, t: { ...api.t, r: ['/other'] } }];
    mount();
    expect(sent).toHaveLength(1);
    R.apis = [api];
    local.set('tok', 'abc');
    mount();
    await settle();
    expect(sent[1]!.r.headers.get('authorization')).toBe('Token abc');
  });

  test('a 401 that takes the token: signed out, loaded and empty, not a failure', async () => {
    R.apis = [api];
    local.set('tok', 'abc');
    const failed = vi.fn();
    onFail.f = failed;
    const { r } = mount({ k: ['id'] });
    await settle();
    sent[0]!.ok({ error: 'expired' }, 401);
    await settle();
    expect(local.has('tok')).toBe(false);
    expect(r.data).toEqual([]);
    expect(r.meta).toEqual({ loading: false, error: null, total: null, live: null, loadedAt: new Date(NOW) });
    expect(failed).not.toHaveBeenCalled();
    expect(sent).toHaveLength(1);
  });
});

describe('the inline script\'s response', () => {
  test('adopted: no second request, its data loaded', async () => {
    const c = new AbortController(), p = Promise.resolve(json({ from: 'early' }));
    early.set('http://localhost/api/items?tag=a', { p, c, h: { accept: 'application/json' } });
    const { r } = mount();
    await settle();
    expect(sent).toHaveLength(0);
    expect(r.data).toEqual({ from: 'early' });
    expect(early.size).toBe(0);
  });

  test('a different request (the URL changed before the load): the early one aborted, this one sent', async () => {
    const c = new AbortController();
    early.set('http://localhost/api/items?tag=a', { p: new Promise(() => {}), c, h: { accept: 'application/json', 'x-other': '1' } });
    mount();
    await settle();
    expect(c.signal.aborted).toBe(true);
    expect(sent).toHaveLength(1);
  });
});

describe('the passes', () => {
  test('wire late: the paint pass loads; data before the wire pass is there when it runs; one effect after', async () => {
    const { pg, r, made, seen } = mount({}, undefined, 'late');
    expect(made).toHaveLength(1);
    expect(pg.w).toBe(0);
    sent[0]!.ok({ v: 1 });
    await settle();
    // (core decides what a mark before the wire pass costs: res.ts only marks)
    expect(r.data).toEqual({ v: 1 });
    expect(made).toHaveLength(2);
    expect(seen.at(-1)).toEqual([{ v: 1 }, false]);
    expect(sent).toHaveLength(1);
  });
});

describe('the scope the URL reads', () => {
  test('the URL and `when` are read in the scope current where the resource is made (a state scope); $r and $meta are the page\'s', async () => {
    const t = table(), st = { tag: 'a', on: true }, scopes: unknown[] = [];
    let pg0: Page | undefined;
    const pg = page(t.ps, [], (p, $) => {
      pg0 = p;
      const child = Object.assign(Object.create($), { $s0: st });
      under(p, child, p.o, () => resource(p, 'items', ($) => (scopes.push($), `/api/items?tag=${$.$s0.tag}`), { d: [t.tag], w: ($) => $.$s0.on }));
    }, { root: {} as ParentNode, wire: 'now' });
    expect(pg).toBe(pg0);
    expect(sent.map((x) => x.r.url)).toEqual(['http://localhost/api/items?tag=a']);
    expect(scopes.every((s: any) => s.$s0 === st && s !== pg.$)).toBe(true);
    expect('items' in pg.$.$r && 'items' in pg.$.$meta).toBe(true);
    st.tag = 'b';
    mark(pg, t.tag);
    await settle();
    expect(sent.map((x) => x.r.url)).toEqual(['http://localhost/api/items?tag=a', 'http://localhost/api/items?tag=b']);
    st.on = false;
    mark(pg, t.tag);
    await settle();
    expect(sent[1]!.r.signal.aborted).toBe(true);
    expect(sent).toHaveLength(2);
  });
});

describe('`call`: a resource an action function feeds (res-call.ts)', () => {
  /** an action function whose calls the test answers: each call's arguments, context and answer */
  function fn() {
    const calls: Array<{ args: unknown[]; c: CallContext; ok(v: unknown): void; no(e: unknown): void }> = [];
    const run = (args: unknown[], c: CallContext) => new Promise((ok, no) => { calls.push({ args, c, ok, no }); });
    return { calls, run };
  }

  test('loads by calling the function with the arguments as they are; the same arguments again load nothing; new ones abort the call they supersede', async () => {
    const { calls, run } = fn(), file = { name: 'f' };
    const { r, s, retag } = mount({ x: [call(run)] }, ((st: { tag: string }) => [st.tag, file]) as never);
    expect(sent).toHaveLength(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args).toEqual(['a', file]);
    expect(calls[0]!.args[1]).toBe(file);
    expect(calls[0]!.c.el).toBeNull();
    expect(typeof calls[0]!.c.request).toBe('function');
    expect(r.meta.loading).toBe(true);
    calls[0]!.ok({ text: 'A' });
    await settle();
    expect(r.data).toEqual({ text: 'A' });
    expect(r.u).toBe('call:["a",{"name":"f"}]');
    retag('a');
    await settle();
    expect(calls).toHaveLength(1);
    retag('b');
    await settle();
    retag('c');
    await settle();
    expect(calls.map((c) => c.args[0])).toEqual(['a', 'b', 'c']);
    expect(calls[1]!.c.signal.aborted).toBe(true);
    calls[2]!.ok({ text: 'C' });
    calls[1]!.ok({ text: 'B (late)' });
    await settle();
    expect(r.data).toEqual({ text: 'C' });
    expect(s.tag).toBe('c');
  });

  test('what the function throws: a SinterError as it is, anything else with status null; never skipped signed out', async () => {
    R.apis = [{ n: 'site', b: '', t: { s: 'l' as const, k: 'tok', h: 'Authorization', p: '' } }];
    const failed: unknown[] = [];
    onFail.f = (_, e) => failed.push(e);
    const { calls, run } = fn();
    const { r } = mount({ x: [call(run)] }, ((st: { tag: string }) => [st.tag]) as never);
    // (a URL there would not be sent, signed out: a call is not a request)
    expect(calls).toHaveLength(1);
    calls[0]!.no(new Error('locked'));
    await settle();
    expect(r.meta.error).toMatchObject({ status: null, message: 'locked', detail: 'locked' });
    expect(failed).toHaveLength(1);
    const own = new SinterError(401, null, 'mine');
    const p = r.load();
    calls[1]!.no(own);
    await p;
    expect(r.meta.error).toBe(own);
    const q = r.load();
    calls[2]!.no('just text');
    await q;
    expect(r.meta.error).toMatchObject({ status: null, message: 'just text' });
    const z = r.load();
    calls[3]!.no(42);
    await z;
    expect(r.meta.error).toMatchObject({ status: null, message: '42', detail: null });
  });

  test('arguments with no JSON: the same values load nothing again (the wire pass too), other ones load', async () => {
    const { calls, run } = fn();
    const { retag } = mount({ x: [call(run)] }, ((st: { tag: string }) => [BigInt(st.tag.length)]) as never);
    expect(calls).toHaveLength(1);
    retag('b');
    await settle();
    expect(calls).toHaveLength(1);
    retag('bb');
    await settle();
    expect(calls.map((c) => c.args[0])).toEqual([1n, 2n]);
  });
});

// (types only: a Page is what resource() takes)
export type { Page };
