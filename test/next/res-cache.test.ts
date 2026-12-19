// @vitest-environment node
// The page-load cache of the next back end (src/next/rt/res-cache.ts; main's src/cache.ts and its behaviour tests):
// a hit shows the entry as the resource is made (paint pass) and revalidates, not loaded until the server answers; a
// miss (no entry, another URL, older than `cache`'s age) shows nothing; written after each load and as the page is
// left when the data changed; not replaced while `when` is false; any 401 removes every entry; `clear()`; a full
// storage drops the older half and writes once more; over 256 KB, not written.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { IR, PathTable } from '../../src/ir.js';
import { numberPaths } from '../../src/paths.js';
import { destroy, mark, page } from '../../src/next/rt/core.js';
import { env, setEnv } from '../../src/next/rt/env.js';
import { R, send } from '../../src/next/rt/req.js';
import { cache, cacheEmbedded, cacheFor, clear } from '../../src/next/rt/res-cache.js';
import { embed } from '../../src/next/rt/res-embed.js';
import { pager } from '../../src/next/rt/res-pager.js';
import { puts } from '../../src/next/rt/res-cache-write.js';
import { resource, type ResOpts } from '../../src/next/rt/res.js';

function table(): { ps: PathTable; tag: number } {
  const ir: IR = {
    v: 2, resources: [{ name: 'items', src: [] }], actions: [], templates: [],
    roots: [{ id: 0, tag: 'p', sid: 0, state: 0, b: [{ k: 'text', f: 0, d: ['$r.items', '$s0.tag'] }, { k: 'on', n: 'click', f: 0, w: ['$s0.tag'] }] }],
  };
  const ps = numberPaths(ir);
  return { ps, tag: ir.roots[0]!.b[1]!.w![0] as unknown as number };
}

interface Sent { r: Request; ok(body: unknown, status?: number): void }
let sent: Sent[], session: Map<string, string>, now: number, hide: Array<() => void>, full: (m: Map<string, string>, k: string) => boolean;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const storage = (m: Map<string, string>): Storage => ({
  get length() { return m.size; },
  key: (i: number) => [...m.keys()][i] ?? null,
  getItem: (k: string) => m.get(k) ?? null,
  setItem(k: string, v: string) { if (full(m, k)) throw new DOMException('full', 'QuotaExceededError'); m.set(k, v); },
  removeItem: (k: string) => void m.delete(k),
  clear: () => m.clear(),
});
const T0 = Date.parse('2026-01-01T09:00:00Z');
const KEY = (u: string, s: string | null = 'items', t: string | null = null) => 'sn:c:' + JSON.stringify([u, s, t]);
const entries = () => [...session.keys()].filter((k) => k.startsWith('sn:c:')).map((k) => JSON.parse(k.slice(5))[0]);

beforeEach(() => {
  sent = []; session = new Map(); now = T0; hide = []; full = () => false;
  setEnv({
    href: () => 'http://localhost/page',
    now: () => now,
    fetch: (r) => new Promise((ok, no) => {
      sent.push({ r, ok: (b, s) => ok(json(b, s)) });
      r.signal.addEventListener('abort', () => no(r.signal.reason));
    }),
    setTimeout: () => 0, clearTimeout: () => {},
    session: () => storage(session),
    listen: (type, fn) => { if (type == 'pagehide') hide.push(fn as () => void); return () => { hide = hide.filter((f) => f != fn); }; },
  });
});
afterEach(() => setEnv(null));

const settle = () => new Promise((r) => setTimeout(r, 0));

/** A page with resource `items` (`select="items"`, cached for `ms`), its URL `/api/<tag>`. */
function visit(ms?: number, o: Omit<ResOpts, 'd' | 'x'> = { s: 'items', k: ['id'] }, s = { tag: 'a' }) {
  const t = table();
  let res: ReturnType<typeof resource> | undefined;
  const at: unknown[] = [];
  const pg = page(t.ps, [], (p, $) => {
    res = resource(p, 'items', () => (s.tag ? `/api/${s.tag}` : null), { ...o, d: [t.tag], x: [ms ? cacheFor(ms) : cache] });
    puts(p);
    // what the paint pass shows
    if (!p.w) at.push($.$r.items);
  }, { root: {} as ParentNode, wire: 'now' });
  return { pg, r: res!, painted: at[0], retag: (v: string) => { s.tag = v; mark(pg, t.tag); } };
}
const ADA = { items: [{ id: 1, name: 'Ada' }, { id: 2, name: 'Grace' }] };

describe('hit and miss', () => {
  test('a miss shows nothing; the load is written; the next visit shows it as it is made, then revalidates', async () => {
    const one = visit();
    expect(one.painted).toEqual([]);
    sent[0]!.ok(ADA);
    await settle();
    expect(entries()).toEqual(['/api/a']);
    expect(JSON.parse(session.get(KEY('/api/a'))!)).toEqual({ t: T0, items: ADA.items, total: null });
    now += 1000;
    const two = visit();
    expect(two.painted).toEqual(ADA.items);
    expect(two.r.meta).toEqual({ loading: true, error: null, total: null, live: null, loadedAt: null });
    expect(sent).toHaveLength(2);
    sent[1]!.ok({ items: [{ id: 3, name: 'Linus' }] });
    await settle();
    expect(two.r.data).toEqual([{ id: 3, name: 'Linus' }]);
    expect(two.r.meta.loadedAt).toEqual(new Date(now));
    expect(JSON.parse(session.get(KEY('/api/a'))!).items).toEqual([{ id: 3, name: 'Linus' }]);
  });

  test('another URL, another `select` or `total`: a miss; older than the age given: a miss', async () => {
    session.set(KEY('/api/a'), JSON.stringify({ t: T0, items: [1], total: null }));
    expect(visit(0, { s: 'items', k: ['id'] }, { tag: 'b' }).painted).toEqual([]);
    expect(visit(0, { s: 'other', k: ['id'] }).painted).toEqual([]);
    expect(visit(0, { s: 'items', t: 'n', k: ['id'] }).painted).toEqual([]);
    now = T0 + 60_000;
    expect(visit(60_000).painted).toEqual([1]);
    expect(visit(59_999).painted).toEqual([]);
    expect(visit().painted).toEqual([1]);
  });

  test('the total comes back with the data', async () => {
    session.set(KEY('/api/a', 'items', 'n'), JSON.stringify({ t: T0, items: [1], total: 9 }));
    const { r } = visit(0, { s: 'items', t: 'n', ls: 1 });
    expect(r.meta.total).toBe(9);
    sent[0]!.ok({ items: [2], n: 3 });
    await settle();
    expect(JSON.parse(session.get(KEY('/api/a', 'items', 'n'))!)).toEqual({ t: T0, items: [2], total: 3 });
  });

  test('a paginated resource shown from the cache has its page meta (task 1.9: the pager heard only loads)', () => {
    session.set(KEY('/api/a?page=1&size=2', 'items', 'n'), JSON.stringify({ t: T0, items: [{ id: 1 }, { id: 2 }], total: 5 }));
    const t = table();
    let res: ReturnType<typeof resource> | undefined;
    page(t.ps, [], (p) => {
      res = resource(p, 'items', () => '/api/a', { s: 'items', t: 'n', k: ['id'], d: [t.tag], x: [pager({ z: 2, l: 'size', p: 'page', y: 'more' }), cache] });
    }, { root: {} as ParentNode, wire: 'now' });
    expect(res!.data).toHaveLength(2);
    // (no response: `more` is not read, the total decides)
    expect(res!.meta).toMatchObject({ page: 1, pages: 3, from: 1, to: 2, hasPrev: false, hasNext: true });
  });

  test('an unreadable entry is a miss', () => {
    session.set(KEY('/api/a'), '{nope');
    expect(visit().painted).toEqual([]);
  });

  test('embedded data stored first (task F, main\'s rule): no entry read, nothing sent, the data written as a load\'s', async () => {
    session.set(KEY('/api/a'), JSON.stringify({ t: T0, items: [{ id: 9, name: 'Old' }], total: null }));
    const e0 = { ...env };
    let reads = 0;
    setEnv({ ...e0, session: () => (reads++, storage(session)) });
    const t = table(), head = { querySelector: (q: string) => (q == 'script[data-sn="7"]' ? { textContent: JSON.stringify(ADA) } : null) };
    let res: ReturnType<typeof resource> | undefined, painted: unknown;
    const pg = page(t.ps, [], (p, $) => {
      res = resource(p, 'items', () => '/api/a', { s: 'items', k: ['id'], d: [t.tag], x: [embed(7), cacheEmbedded()] });
      if (!p.w) painted = $.$r.items;
    }, { root: { head } as unknown as ParentNode, wire: 'now' });
    expect(painted).toEqual(ADA.items);
    expect(reads).toBe(0);
    expect(sent).toHaveLength(0);
    // (the rest module's writes: the embedded data is written as a load's)
    puts(pg as never);
    expect(JSON.parse(session.get(KEY('/api/a'))!).items).toEqual(ADA.items);
    expect(res!.meta.loadedAt).not.toBe(null);
  });

  test('cacheEmbedded without embedded data (a blank placeholder) is the cache: the entry shown', () => {
    session.set(KEY('/api/a'), JSON.stringify({ t: T0, items: ADA.items, total: null }));
    const t = table(), head = { querySelector: () => ({ textContent: ' ' }) };
    let painted: unknown;
    page(t.ps, [], (p, $) => {
      resource(p, 'items', () => '/api/a', { s: 'items', k: ['id'], d: [t.tag], x: [embed(7), cacheEmbedded()] });
      if (!p.w) painted = $.$r.items;
    }, { root: { head } as unknown as ParentNode, wire: 'now' });
    expect(painted).toEqual(ADA.items);
    expect(sent).toHaveLength(1);
  });
});

describe('writes', () => {
  test('as the page is left (pagehide, or destroyed): only if the data changed since it was written', async () => {
    const { pg, r } = visit();
    sent[0]!.ok(ADA);
    await settle();
    session.clear();
    hide.forEach((f) => f());
    expect(entries()).toEqual([]);
    r.set([...r.data, { id: 9 }]);
    hide.forEach((f) => f());
    expect(JSON.parse(session.get(KEY('/api/a'))!).items).toHaveLength(3);
    session.clear();
    r.set([]);
    destroy(pg);
    expect(JSON.parse(session.get(KEY('/api/a'))!).items).toEqual([]);
    expect(hide).toHaveLength(0);
  });

  test('`when` false (no URL): the entry of the last URL is not replaced with nothing', async () => {
    const { r, retag } = visit();
    sent[0]!.ok(ADA);
    await settle();
    retag('');
    await settle();
    expect(r.data).toEqual([]);
    hide.forEach((f) => f());
    expect(JSON.parse(session.get(KEY('/api/a'))!).items).toEqual(ADA.items);
  });

  test('a page whose load never came writes nothing as it is left (task 1.9: an old entry it did not show stayed)', async () => {
    session.set(KEY('/api/a'), JSON.stringify({ t: T0, items: ADA.items, total: null }));
    now = T0 + 120_000;
    // older than the age: not shown, and the page is left before its load answers
    const { pg, r } = visit(60_000);
    expect(r.data).toEqual([]);
    hide.forEach((f) => f());
    destroy(pg);
    expect(JSON.parse(session.get(KEY('/api/a'))!)).toEqual({ t: T0, items: ADA.items, total: null });
  });

  test('over 256 KB: not written', async () => {
    visit();
    sent[0]!.ok({ items: [{ id: 1, s: 'x'.repeat(262_144) }] });
    await settle();
    expect(entries()).toEqual([]);
  });

  test('storage full: the older half of the entries goes, and it is written once more', async () => {
    let limit = 2;
    full = (m, k) => !m.has(k) && [...m.keys()].filter((x) => x.startsWith('sn:c:')).length >= limit;
    session.set('sn:return', '/x');
    for (const [i, tag] of ['a', 'b', 'c'].entries()) {
      now = T0 + i * 1000;
      visit(0, { s: 'items', k: ['id'] }, { tag });
      sent[i]!.ok({ items: [{ id: i }] });
      await settle();
    }
    expect(entries().sort()).toEqual(['/api/b', '/api/c']);
    expect(session.get('sn:return')).toBe('/x');
    limit = 0;
    visit(0, { s: 'items', k: ['id'] }, { tag: 'd' });
    sent[3]!.ok({ items: [] });
    await settle();
    // still full: not written, the older half gone all the same
    expect(entries()).toEqual(['/api/c']);
  });
});

describe('removal', () => {
  test('any 401 removes every entry (and nothing else)', async () => {
    session.set(KEY('/api/a'), JSON.stringify({ t: T0, items: [1], total: null }));
    session.set(KEY('/api/b'), JSON.stringify({ t: T0, items: [2], total: null }));
    session.set('sn:return', '/inbox');
    const p = send('/api/me').catch((e) => e);
    sent[0]!.ok({}, 401);
    expect(await p).toMatchObject({ status: 401 });
    expect(entries()).toEqual([]);
    expect(session.get('sn:return')).toBe('/inbox');
  });

  test('a 401 the app\'s middleware answers itself (a public read sent again without the token) removes them too (main: the terminal\'s)', async () => {
    session.set(KEY('/api/a'), JSON.stringify({ t: T0, items: [1], total: null }));
    // (RealWorld's `publicReads`: a GET answered 401 is sent again without the token; the page sees the 200)
    R.mw = [async (req, next) => { const res = await next(req); return res.status == 401 ? next(new Request(req, { headers: {} })) : res; }];
    try {
      const p = send('/api/me');
      sent[0]!.ok({}, 401);
      await settle();
      sent[1]!.ok({ me: 1 });
      expect(await p).toEqual({ me: 1 });
      expect(entries()).toEqual([]);
    } finally {
      R.mw = [];
    }
  });

  test('clear() removes every entry; without storage it does nothing', () => {
    session.set(KEY('/api/a'), '{}');
    session.set('other', '1');
    clear();
    expect([...session.keys()]).toEqual(['other']);
    setEnv({ session: () => null });
    expect(() => clear()).not.toThrow();
  });
});
