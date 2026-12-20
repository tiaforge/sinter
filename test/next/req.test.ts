// @vitest-environment node
// The next back end's request core (src/next/rt/req.ts, docs/proposals/next-backend.md §1.5): the middleware chain and
// its extension points, aborts and their reasons, the timeout, bodies, the API table, the origin allowlist and the
// error shape main's request layer gives apps.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { setEnv } from '../../src/next/rt/env.js';
import { GONE, R, SinterError, TIMEOUT, apiFor, isAbort, raw, send, type Middleware, type ReqEnv } from '../../src/next/rt/req.js';

interface Timer { fn: () => void; ms: number; kind?: string; cleared?: boolean }
let timers: Timer[], sent: Request[], answer: (r: Request) => Promise<Response>;
const saved = { ...R.env };

beforeEach(() => {
  timers = []; sent = [];
  answer = async () => new Response('{"ok":1}', { headers: { 'Content-Type': 'application/json' } });
  R.env = {
    ...saved,
    href: () => 'http://localhost/page',
    fetch: (r) => { sent.push(r); return answer(r); },
    setTimeout: (fn, ms, kind) => { const t: Timer = { fn, ms, kind }; timers.push(t); return t; },
    clearTimeout: (t) => { (t as Timer).cleared = true; },
  } satisfies ReqEnv;
});
afterEach(() => { R.mw = []; R.inner = []; R.wrap = []; R.apis = []; R.origins = []; R.env = saved; });

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const fail = (p: Promise<unknown>) => p.then(() => { throw Error('resolved'); }, (e) => e);

describe('the chain', () => {
  test('wraps, then the app\'s middleware, then the back end\'s own, then fetch: in order, and back out', async () => {
    const log: string[] = [];
    const mw = (n: string): Middleware => async (r, next) => { log.push(n + '>'); const res = await next(r); log.push('<' + n); return res; };
    R.wrap = [async (_c, go) => { log.push('w1>'); const r = await go(); log.push('<w1'); return r; }, async (_c, go) => { log.push('w2>'); return go(); }];
    R.mw = [mw('a'), mw('b')];
    R.inner = [mw('in')];
    answer = async () => { log.push('fetch'); return json(1); };
    expect(await send('/x')).toBe(1);
    expect(log).toEqual(['w1>', 'w2>', 'a>', 'b>', 'in>', 'fetch', '<in', '<b', '<a', '<w1']);
  });

  test('a middleware sees the request as built and may replace it; the back end\'s own sees the replacement', async () => {
    let seen: Request | undefined;
    R.mw = [(r, next) => { expect(r.headers.get('accept')).toBe('application/json'); const h = new Headers(r.headers); h.set('X-A', '1'); return next(new Request(r, { headers: h })); }];
    R.inner = [(r, next) => { seen = r; return next(r); }];
    await send('/x');
    expect(seen!.headers.get('x-a')).toBe('1');
    expect(sent[0]!.headers.get('x-a')).toBe('1');
  });

  test('a middleware may answer itself; a wrap sees the call (API, method, URL, headers) and may send again', async () => {
    R.mw = [async () => json({ own: true })];
    expect(await send('/x')).toEqual({ own: true });
    expect(sent).toHaveLength(0);
    R.mw = [];
    let tries = 0;
    R.wrap = [async (c, go) => { expect([c.m, c.u, c.a]).toEqual(['POST', 'http://localhost/y', null]); const once = () => (c.h.set('X-Try', String(++tries)), go()); const r = await once(); return r.ok ? r : once(); }];
    answer = async (r) => (r.headers.get('x-try') == '1' ? new Response(null, { status: 503 }) : json(2));
    expect(await send('/y', { method: 'post' })).toBe(2);
    expect(sent.map((r) => r.headers.get('x-try'))).toEqual(['1', '2']);
  });

  test('requests in flight are counted', async () => {
    let release!: (r: Response) => void;
    answer = () => new Promise((r) => { release = r; });
    const p = send('/x');
    expect(R.inflight).toBe(1);
    await Promise.resolve(); await Promise.resolve();
    release(json(1));
    await p;
    expect(R.inflight).toBe(0);
  });
});

describe('aborts and the timeout', () => {
  const hang = (r: Request) => new Promise<Response>((_, reject) => r.signal.addEventListener('abort', () => reject(r.signal.reason)));

  test('an abort rejects with its reason, the same object; fetch\'s signal is aborted with it', async () => {
    answer = hang;
    const c = new AbortController(), why = new DOMException('replaced', 'AbortError');
    const p = fail(send('/x', { signal: c.signal }));
    await Promise.resolve(); await Promise.resolve();
    c.abort(why);
    expect(await p).toBe(why);
    expect(sent[0]!.signal.aborted).toBe(true);
    expect(sent[0]!.signal.reason).toBe(why);
    expect(timers[0]!.cleared).toBe(true);
  });

  test('GONE: one shared reason, an AbortError, passed through as it is', async () => {
    answer = hang;
    const c = new AbortController();
    const p = fail(raw('/x', { signal: c.signal }));
    await Promise.resolve(); await Promise.resolve();
    c.abort(GONE);
    const e = await p;
    expect(e).toBe(GONE);
    expect(isAbort(e)).toBe(true);
    expect(isAbort(new SinterError(0, null, 'x'))).toBe(false);
  });

  test('aborted before it reaches the end of the chain: rejects with the reason, nothing fetched', async () => {
    const c = new AbortController();
    c.abort(GONE);
    expect(await fail(send('/x', { signal: c.signal }))).toBe(GONE);
    expect(sent).toHaveLength(0);
  });

  test('a reason that is no AbortError becomes a network error (as main)', async () => {
    answer = hang;
    const c = new AbortController();
    const p = fail(send('/x', { signal: c.signal }));
    await Promise.resolve(); await Promise.resolve();
    c.abort('plain');
    const e = await p;
    expect(e).toBeInstanceOf(SinterError);
    expect([e.status, e.message]).toEqual([0, 'network error']);
  });

  test('30 s: the request is aborted and rejects with SinterError(0, "request timed out")', async () => {
    answer = hang;
    const p = fail(send('/slow', { method: 'POST' }));
    await Promise.resolve(); await Promise.resolve();
    expect([timers[0]!.ms, timers[0]!.kind]).toEqual([TIMEOUT, 'timeout']);
    expect(TIMEOUT).toBe(30_000);
    timers[0]!.fn();
    const e = await p;
    expect(e).toBeInstanceOf(SinterError);
    expect([e.status, e.body, e.message, e.detail]).toEqual([0, null, 'request timed out', null]);
  });
});

describe('the error shape (main\'s SinterError)', () => {
  test('fields, name, instanceof', () => {
    const e = new SinterError(404, { a: 1 }, 'm', 'd', true);
    expect(e).toBeInstanceOf(Error);
    expect([e.name, e.status, e.body, e.message, e.detail, e.stale]).toEqual(['SinterError', 404, { a: 1 }, 'm', 'd', true]);
    const n = new SinterError(null, 1, 'x');
    expect([n.status, n.detail, n.stale]).toEqual([null, null, false]);
  });

  test('non-2xx: the server\'s words as message and detail, else the status', async () => {
    const cases: Array<[Response, unknown[]]> = [
      [new Response('Name taken', { status: 400, headers: { 'Content-Type': 'text/plain' } }), [400, 'Name taken', 'Name taken', 'Name taken']],
      [json({ error: 'Bad date' }, 422), [422, { error: 'Bad date' }, 'Bad date', 'Bad date']],
      [json({ message: 'Nope', error: 'x' }, 403), [403, { message: 'Nope', error: 'x' }, 'Nope', 'Nope']],
      [new Response(null, { status: 500 }), [500, null, '500', null]],
      [new Response(null, { status: 503, statusText: 'Service Unavailable' }), [503, null, '503 Service Unavailable', null]],
      [new Response('x'.repeat(200), { status: 400 }), [400, 'x'.repeat(200), '400', null]],
    ];
    for (const [res, want] of cases) {
      answer = async () => res;
      const e = await fail(send('/x'));
      expect(e).toBeInstanceOf(SinterError);
      expect([e.status, e.body, e.message, e.detail]).toEqual(want);
    }
  });

  test('replies: JSON parsed, 204 and empty null, other types text, invalid JSON a SinterError of its status', async () => {
    answer = async () => new Response(null, { status: 204 });
    expect(await send('/x')).toBeNull();
    answer = async () => new Response('hi', { headers: { 'Content-Type': 'text/plain' } });
    expect(await send('/x')).toBe('hi');
    answer = async () => new Response('{"a":1}', { headers: { 'Content-Type': 'application/problem+json' } });
    expect(await send('/x')).toEqual({ a: 1 });
    answer = async () => new Response('{nope', { headers: { 'Content-Type': 'application/json' } });
    const e = await fail(send('/x'));
    expect([e.status, e.body, e.message]).toEqual([200, '{nope', 'invalid JSON']);
  });

  test('a network error is SinterError(0) with its message; a SinterError thrown by a middleware passes as it is', async () => {
    answer = async () => { throw new TypeError('Failed to fetch'); };
    const e = await fail(send('/x'));
    expect([e instanceof SinterError, e.status, e.message]).toEqual([true, 0, 'Failed to fetch']);
    const own = new SinterError(418, null, 'teapot');
    R.mw = [async () => { throw own; }];
    expect(await fail(send('/x'))).toBe(own);
    R.mw = [async () => { throw {}; }];
    expect((await fail(send('/x'))).message).toBe('network error');
  });

  test('another origin is refused unless allowed; nothing is sent', async () => {
    const e = await fail(send('https://api.example.com/x'));
    expect([e instanceof SinterError, e.status, e.message]).toEqual([true, 0, 'request to https://api.example.com refused: origin not allowed']);
    expect(sent).toHaveLength(0);
    R.origins = ['https://api.example.com/'];
    expect(await send('https://api.example.com/x')).toEqual({ ok: 1 });
  });
});

describe('what goes out', () => {
  test('JSON body, form body, FormData as it is; a GET drops its body; Accept JSON unless set', async () => {
    await send('/x', { method: 'post', body: { a: 1 } });
    await send('/x', { method: 'PUT', body: new URLSearchParams({ a: '1', b: '&' }) });
    const fd = new FormData(); fd.set('f', 'v');
    await send('/x', { method: 'POST', body: fd });
    await send('/x', { body: { a: 1 }, headers: { Accept: 'text/csv' } });
    expect(sent[0]!.method).toBe('POST');
    expect(sent[0]!.headers.get('content-type')).toBe('application/json');
    expect(await sent[0]!.text()).toBe('{"a":1}');
    expect(sent[0]!.headers.get('accept')).toBe('application/json');
    expect(sent[1]!.headers.get('content-type')).toBe('application/x-www-form-urlencoded;charset=UTF-8');
    expect(await sent[1]!.text()).toBe('a=1&b=%26');
    expect(sent[2]!.headers.get('content-type')).toMatch(/^multipart\/form-data/);
    expect([sent[3]!.method, sent[3]!.body, sent[3]!.headers.get('accept')]).toEqual(['GET', null, 'text/csv']);
  });

  test('a write is keepalive when small; a GET and a large write are not', async () => {
    await send('/x');
    await send('/x', { method: 'POST', body: { a: 1 } });
    await send('/x', { method: 'POST', body: 'x'.repeat(70_000) });
    expect(sent.map((r) => r.keepalive)).toEqual([false, true, false]);
  });

  test('the keepalive limit is measured in bytes, not characters', async () => {
    await send('/x', { method: 'POST', body: { a: 'ä'.repeat(25_000) } });   // 50 KB of UTF-8
    await send('/x', { method: 'POST', body: { a: 'ä'.repeat(40_000) } });   // 80 KB: over the limit
    expect(sent.map((r) => r.keepalive)).toEqual([true, false]);
  });

  test('the API table: the longest base wins; its credentials and static headers (a header the request set, Accept too, is kept)', async () => {
    R.apis = [{ n: 'main', b: '/api' }, { n: 'admin', b: '/api/admin', c: 'include', h: { 'X-App': 'web', Accept: 'x/y' } }];
    expect(apiFor('/api/admin/users')?.n).toBe('admin');
    expect(apiFor('http://localhost/api/adminx')?.n).toBe('main');
    expect(apiFor('/api?q=1')?.n).toBe('main');
    expect(apiFor('/apis')).toBeNull();
    await send('/api/admin/users', { headers: { 'X-App': 'own' } });
    await send('/api/x');
    expect([sent[0]!.credentials, sent[0]!.headers.get('x-app'), sent[0]!.headers.get('accept')]).toEqual(['include', 'own', 'application/json']);
    expect([sent[1]!.credentials, sent[1]!.headers.get('x-app')]).toEqual(['same-origin', null]);
  });
});

describe('a 401 removes the page-load cache on every page (main\'s `clearCached`)', () => {
  // this file's page has no cached resource (res-cache.ts is not loaded): another page's entries go all the same
  let m: Map<string, string>;
  const store = (): Storage => ({
    get length() { return m.size; },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  });
  beforeEach(() => {
    m = new Map([['sn:c:["/api/a","items",null]', '{"t":1}'], ['sn:c:["/api/b",null,null]', '{"t":2}'], ['sn:return', '/inbox']]);
    setEnv({ session: store });
  });
  afterEach(() => setEnv(null));
  const left = () => [...m.keys()];

  test('the server\'s 401: every `sn:c:` entry goes, nothing else', async () => {
    expect(R.inner).toEqual([]);
    answer = async () => json({}, 401);
    expect(await fail(send('/api/me'))).toMatchObject({ status: 401 });
    expect(left()).toEqual(['sn:return']);
  });

  test('one the app\'s middleware answers itself (a public read sent again without the token): gone before it does', async () => {
    R.mw = [async (r, next) => { const res = await next(r); expect(left()).toEqual(['sn:return']); return res.status == 401 ? next(new Request(r, { headers: {} })) : res; }];
    answer = async (r) => (r.headers.has('authorization') ? json({}, 401) : json({ me: 1 }));
    expect(await send('/api/me', { headers: { Authorization: 'Token x' } })).toEqual({ me: 1 });
    expect(left()).toEqual(['sn:return']);
  });

  test('one the app\'s middleware makes (around the whole send); any other status keeps them', async () => {
    answer = async () => json({}, 403);
    await fail(send('/api/me'));
    expect(left()).toHaveLength(3);
    R.mw = [async () => json({}, 401)];
    await fail(send('/api/me'));
    expect(sent).toHaveLength(1);
    expect(left()).toEqual(['sn:return']);
  });
});
