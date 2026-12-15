// @vitest-environment node
// An API's token on the next back end's requests (src/next/rt/req-token.ts; main's src/token.ts, whose behaviour
// test/behaviour/token.test.ts holds): attached as the API's scheme says, read on every request, the signed-out GET
// not sent, a 401 to a replaced token sent again once with the new one, a 401 clearing it, a response issuing one.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { R, SinterError, send, type Api, type ReqEnv } from '../../src/next/rt/req.js';
import { T, needs, pathOf, read, same, write } from '../../src/next/rt/req-token.js';
import '../../src/next/rt/req-token-issue.js';

const fakeStorage = (): Storage => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
};

let local: Storage, session: Storage, sent: Request[], answer: (r: Request) => Response | Promise<Response>, changed: number;
const saved = { ...R.env }, savedWrap = [...R.wrap];
const TOK = { s: 'l', k: 'jwt', h: 'Authorization', p: 'Token ' } as const;
const api = (t: Partial<Api['t']> = {}, b = '/api'): Api => ({ n: 'main', b, t: { ...TOK, ...t } });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const auth = () => sent.map((r) => r.headers.get('authorization'));

beforeEach(() => {
  local = fakeStorage(); session = fakeStorage(); sent = []; changed = 0;
  answer = () => json({});
  T.changed = () => { changed++; };
  R.env = { ...saved, href: () => 'http://localhost/page', fetch: async (r) => { sent.push(r); return answer(r); }, setTimeout: () => 0, clearTimeout: () => {}, storage: () => local, session: () => session } satisfies ReqEnv;
});
afterEach(() => { R.apis = []; R.wrap = [...savedWrap]; R.env = saved; });

describe('the token wrap', () => {
  test('importing the module puts it first on R.wrap, ahead of wraps registered later', async () => {
    expect(R.wrap).toHaveLength(1);
    const order: string[] = [];
    R.wrap.push(async (c, go) => { order.push('retry:' + c.h.get('authorization')); return go(); });
    R.apis = [api()];
    local.setItem('jwt', 'abc');
    await send('/api/user');
    expect(order).toEqual(['retry:Token abc']);
  });

  test('stored: sent to its API with its scheme, read on every request; not to another API; a header the request set is kept', async () => {
    R.apis = [api(), { n: 'other', b: '/other' }];
    local.setItem('jwt', 'abc');
    await send('/api/user');
    local.setItem('jwt', 'def');
    await send('/api/user', { method: 'PUT', body: {} });
    await send('/other/x');
    await send('/api/x', { headers: { Authorization: 'Bearer mine' } });
    expect(auth()).toEqual(['Token abc', 'Token def', null, 'Bearer mine']);
  });

  test('session storage', async () => {
    R.apis = [api({ s: 's' })];
    session.setItem('jwt', 's1');
    await send('/api/user');
    expect(auth()).toEqual(['Token s1']);
  });

  test('signed out: a GET that needs it is not sent (401 SinterError); one `r` leaves out, and every write, go without it', async () => {
    R.apis = [api({ r: ['/user', '/articles/{slug}/comments'] })];
    for (const u of ['/api/user', '/api/articles/a-b/comments?x=1']) {
      const e: any = await send(u).catch((x: any) => x);
      expect(e).toBeInstanceOf(SinterError);
      expect([e.status, e.message]).toEqual([401, 'signed out: no token is stored']);
    }
    await send('/api/articles');
    await send('/api/articles/a-b');
    await send('/api/users/login', { method: 'POST', body: {} });
    expect(sent.map((r) => r.url)).toEqual(['http://localhost/api/articles', 'http://localhost/api/articles/a-b', 'http://localhost/api/users/login']);
    expect(auth()).toEqual([null, null, null]);
  });

  test('a 401 clears the token (T.changed once); a GET that works without one is sent again without it', async () => {
    R.apis = [api({ r: ['/user'] })];
    local.setItem('jwt', 'old');
    answer = (r) => (r.headers.has('authorization') ? new Response(null, { status: 401 }) : json([1]));
    expect(await send('/api/articles')).toEqual([1]);
    expect(auth()).toEqual(['Token old', null]);
    expect([read(TOK), changed]).toEqual([null, 1]);
    // one that needs it: the 401 stays
    local.setItem('jwt', 'old');
    sent = [];
    const e: any = await send('/api/user').catch((x: any) => x);
    expect([e.status, auth()]).toEqual([401, ['Token old']]);
    expect(read(TOK)).toBeNull();
  });

  test('a 401 to a token replaced meanwhile: sent again once with the new one, which is kept', async () => {
    R.apis = [api()];
    local.setItem('jwt', 'old');
    answer = (r) => {
      if (r.headers.get('authorization') == 'Token old') { local.setItem('jwt', 'new'); return new Response(null, { status: 401 }); }
      return json({ ok: 1 });
    };
    expect(await send('/api/user')).toEqual({ ok: 1 });
    expect(auth()).toEqual(['Token old', 'Token new']);
    expect(read(TOK)).toBe('new');
  });

  test('a 401 to the new token too clears it: sent again once, not more', async () => {
    R.apis = [api()];
    local.setItem('jwt', 'old');
    answer = (r) => { if (r.headers.get('authorization') == 'Token old') local.setItem('jwt', 'new'); return new Response(null, { status: 401 }); };
    const e: any = await send('/api/user').catch((x: any) => x);
    expect(e.status).toBe(401);
    expect(auth()).toEqual(['Token old', 'Token new']);
    expect(read(TOK)).toBeNull();
  });

  test('without req-token-issue.ts (T.issue unset) a response issues nothing', async () => {
    const issue = T.issue;
    T.issue = undefined;
    try {
      R.apis = [api({ f: { 'POST /users/login': 'user.token' } })];
      answer = () => json({ user: { token: 't1' } });
      await send('/api/users/login', { method: 'POST', body: {} });
      expect(read(TOK)).toBeNull();
    } finally { T.issue = issue; }
  });

  test('req-token-issue.ts: a response the config names stores the token it issues (T.changed between none and one)', async () => {
    R.apis = [api({ f: { 'POST /users/login': 'user.token', 'PUT /user': 'user.token' } })];
    answer = () => json({ user: { token: 't1' } });
    await send('/api/users/login', { method: 'POST', body: {} });
    expect([read(TOK), changed]).toEqual(['t1', 1]);
    answer = () => json({ user: { token: 't2' } });
    await send('/api/user', { method: 'PUT', body: {} });
    expect([read(TOK), changed, auth()[1]]).toEqual(['t2', 1, 'Token t1']);
    // not a named operation, not JSON, no string there: nothing stored
    await send('/api/articles', { method: 'POST', body: {} });
    answer = () => new Response('x', { headers: { 'Content-Type': 'application/json' } });
    await send('/api/users/login', { method: 'POST', body: {} }).catch(() => {});
    answer = () => json({ user: {} });
    await send('/api/users/login', { method: 'POST', body: {} });
    expect(read(TOK)).toBe('t2');
  });
});

describe('the helpers api.ts and res.ts use', () => {
  test('read / write, with storage that refuses', () => {
    write(TOK, 'a');
    expect([read(TOK), changed]).toEqual(['a', 1]);
    write(TOK, 'b');
    expect(changed).toBe(1);
    write(TOK, null);
    expect([read(TOK), changed]).toEqual([null, 2]);
    local.getItem = () => { throw Error('denied'); };
    local.setItem = () => { throw Error('denied'); };
    expect(read(TOK)).toBeNull();
    expect(() => write(TOK, 'x')).not.toThrow();
  });

  test('pathOf and needs', () => {
    expect(pathOf(api(), 'http://localhost/api/articles/x?y=1')).toBe('/articles/x');
    expect(pathOf(api({}, ''), 'http://localhost/')).toBe('/');
    expect(pathOf(api({}, 'https://h.example/v1/'), 'https://h.example/v1/a#b')).toBe('/a');
    const t = { ...TOK, r: ['/user', '/a/{id}'] };
    expect([same('POST /users/login', 'POST /users/login'), same('PUT /articles/{slug}', 'PUT /articles/x'), same('PUT /articles/{slug}', 'POST /articles/x'), same('/a/{id}', '/a')]).toEqual([true, true, false, false]);
    expect([needs(t, 'GET', '/user'), needs(t, 'GET', '/a/3'), needs(t, 'GET', '/a/3/b'), needs(t, 'POST', '/user'), needs(TOK, 'GET', '/x')]).toEqual([true, true, false, false, true]);
  });
});
