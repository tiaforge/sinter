// The app-facing API of the next back end (src/next/rt/api.ts, docs/proposals/next-backend.md §1.7): configure()
// wires the middleware, origins and options; instance(root).resource(name) reads a page's resources as main's store
// handle does (RealWorld's islands.js); a failed load is an `sn-error` event, then `onError`; clearStored() (also on a
// token come or gone), signOut(), the sign-in redirect and the middleware helpers behave as main's (src/runtime/config.ts).
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { IR, PathTable } from '../../src/ir.js';
import { numberPaths } from '../../src/paths.js';
import { destroy, page, type Page } from '../../src/next/rt/core.js';
import { setEnv } from '../../src/next/rt/env.js';
import { R, SinterError, send, type Api, type Token } from '../../src/next/rt/req.js';
import { write } from '../../src/next/rt/req-token.js';
import { pages, resource, type ResOpts } from '../../src/next/rt/res.js';
import * as api from '../../src/next/rt/api.js';
import '../../src/next/rt/fail.js';
import * as helpers from '../../src/next/rt/helpers.js';

const fakeStorage = (): Storage => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const settle = () => new Promise((r) => setTimeout(r, 0));

let local: Storage, session: Storage, sent: Request[], answer: (r: Request) => Response | Promise<Response>, went: string[];
const saved = { mw: R.mw, origins: R.origins, cfg: { ...api.cfg } };
const TOKEN: Token = { s: 'l', k: 'jwt', h: 'Authorization', p: 'Token ', r: ['/user'], i: '/login' };
const API: Api = { n: 'rw', b: '/api', t: TOKEN };

beforeEach(() => {
  local = fakeStorage(); session = fakeStorage(); sent = []; went = [];
  answer = () => json({});
  setEnv({
    href: () => 'http://localhost/article/a?x=1#c',
    fetch: async (r) => { sent.push(r); return answer(r); },
    setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t as number),
    storage: () => local, session: () => session,
    navigate: (u) => void went.push('go ' + u), replace: (u) => void went.push('replace ' + u),
    now: () => 0, frame: (fn) => setTimeout(fn, 0), queueMicrotask: (fn) => queueMicrotask(fn),
  });
});
afterEach(() => {
  for (const pg of [...pages.values()]) destroy(pg);
  setEnv(null);
  R.apis = []; R.mw = saved.mw; R.origins = saved.origins;
  api.configure({ urlSchemes: [] });
  Object.assign(api.cfg, saved.cfg);
});

/** A path table with resources `user` (a single object) and `items` (a list). */
function table(): PathTable {
  const ir: IR = {
    v: 2, resources: [{ name: 'user', src: [] }, { name: 'items', src: [] }], actions: [], templates: [],
    roots: [{ id: 0, tag: 'p', b: [{ k: 'text', f: 0, d: ['$r.user', '$meta.user', '$r.items', '$meta.items'] }] }],
  };
  return numberPaths(ir);
}

/** A page on `root` with resources `user` (GET /api/user) and `items` (GET /api/items, keyed by `id`). */
function mount(root: Document | Element = document.createElement('div'), items: ResOpts = { k: ['id'] }): Page {
  return page(table(), [], (pg) => {
    resource(pg, 'user', () => '/api/user', { s: 'user' });
    resource(pg, 'items', () => '/api/items', items);
  }, { root, wire: 'now' });
}

describe('configure()', () => {
  test('request: the middleware chain of every request; origins added to the allowlist; options kept for their modules', async () => {
    const seen: string[] = [];
    const fieldErrors = () => null;
    api.configure({ request: [async (r, next) => { seen.push(r.url); return next(r); }], origins: ['https://a.example'], fieldErrors });
    R.origins = [...R.origins, 'https://b.example'];
    api.configure({ origins: ['https://a.example', 'https://c.example'] });
    await send('https://a.example/x');
    await send('https://c.example/x');
    await send('/y');
    expect(seen).toEqual(['https://a.example/x', 'https://c.example/x', 'http://localhost/y']);
    expect(R.origins).toEqual(['https://a.example', 'https://b.example', 'https://c.example']);
    expect(api.cfg.fieldErrors).toBe(fieldErrors);
    await expect(send('https://d.example/x')).rejects.toThrow('origin not allowed');
  });

  test('a key that is not an option throws, as main; `apis` says where they go', () => {
    expect(() => api.configure({ requests: [] } as never)).toThrow('configure({ requests }) is not an option');
    expect(() => api.configure({ apis: [] } as never)).toThrow('the APIs are `sinter({ apis })`');
    expect(() => api.configure({ env: {} } as never)).toThrow('is not an option');
  });

  test('early: { safe: true } or { headers }, nothing else', () => {
    api.configure({ early: { safe: true } });
    expect(api.cfg.early).toEqual({ safe: true });
    api.configure({ early: { headers: { 'X-Client': 'web' } } });
    expect(api.cfg.early).toEqual({ headers: { 'X-Client': 'web' } });
    expect(() => api.configure({ early: {} as never })).toThrow('{ safe: true } or { headers');
    expect(() => api.configure({ early: { safe: true, headers: {} } as never })).toThrow('{ safe: true } or { headers');
  });
});

describe('instance(root).resource(name)', () => {
  test('not mounted: throws (islands.js reads that as loading); an unknown resource throws', () => {
    expect(() => api.instance(document)).toThrow('sinter: not mounted');
    const root = document.createElement('div');
    mount(root);
    expect(() => api.instance(root).resource('nope')).toThrow('sinter: no resource nope');
  });

  test("RealWorld's auth state: loading until the server answers, then the user's object", async () => {
    let done!: () => void;
    answer = (r) => (r.url.endsWith('/user') ? new Promise((ok) => (done = () => ok(json({ user: { username: 'jake' } })))) : json([]));
    mount(document);
    const user = api.instance(document).resource('user');
    expect(user.meta.loadedAt).toBeNull();
    expect(user.meta.error).toBeNull();
    expect(user.value()).toBeNull();
    done();
    await settle();
    expect(user.meta.loadedAt).toBeInstanceOf(Date);
    expect(user.value()).toEqual({ username: 'jake' });
    expect(user.get('x')).toEqual({ username: 'jake' });
    expect(user.isCollection).toBe(false);
    expect(user.all()).toEqual([]);
  });

  test('a keyed list: value, all, get / has by key or item, keyOf; replace (copy-on-write, one per key); refresh loads again', async () => {
    answer = (r) => json(r.url.endsWith('/items') ? [{ id: 1, n: 'a' }, { id: 2, n: 'b' }] : { user: null });
    const root = document.createElement('div'), pg = mount(root);
    await settle();
    const items = api.instance(root).resource('items');
    expect(api.instance(root).page).toBe(pg.$);
    expect(items.key).toEqual(['id']);
    expect(items.isCollection).toBe(true);
    expect(items.value()).toBe(pg.$.$r.items);
    expect(items.all()).toEqual([{ id: 1, n: 'a' }, { id: 2, n: 'b' }]);
    expect(items.get('2')).toEqual({ id: 2, n: 'b' });
    expect(items.has({ id: 1 })).toBe(true);
    expect(items.has('3')).toBe(false);
    expect(items.keyOf({ id: 7 })).toBe('7');
    const before = pg.$.$r.items;
    items.replace([{ id: 3, n: 'c' }, { id: 3, n: 'd' }]);
    expect(pg.$.$r.items).toEqual([{ id: 3, n: 'd' }]);
    expect(pg.$.$r.items).not.toBe(before);
    const n = sent.length;
    await items.refresh();
    expect(sent.length).toBe(n + 1);
    expect(items.all()).toEqual([{ id: 1, n: 'a' }, { id: 2, n: 'b' }]);
  });

  test('writes, request() and optimistic() come with api-writes.ts (task 1.11): without it a clear error; subscribe() is later; a destroyed page is not found', async () => {
    const root = document.createElement('div'), pg = mount(root), app = api.instance(root), items = app.resource('items');
    expect(() => items.upsert({ id: 1 })).toThrow('resource().upsert() needs @tiaforge-ui/sinter/next/api-writes');
    expect(() => items.merge('1', {})).toThrow('needs @tiaforge-ui/sinter/next/api-writes');
    expect(() => items.remove('1')).toThrow('needs @tiaforge-ui/sinter/next/api-writes');
    expect(() => app.optimistic(() => {}, async () => 1)).toThrow('optimistic() needs');
    expect(() => app.request('/api/x')).toThrow('request() needs');
    expect(() => items.subscribe(() => {})).toThrow('not in the next back end yet');
    await import('../../src/next/rt/api-writes.js');
    await settle();
    items.replace([{ id: 1, n: 'a' }, { id: 2, n: 'b' }]);
    // copy-on-write, keyed; the forbidden keys dropped (main's `clean`)
    items.merge('1', JSON.parse('{"__proto__": {"polluted": true}, "constructor": 1, "prototype": 2, "n": "A"}'));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.keys(items.get('1')!)).toEqual(['id', 'n']);
    items.upsert(JSON.parse('{"id": 3, "__proto__": {"x": 1}}'));
    expect(items.all()).toEqual([{ id: 1, n: 'A' }, { id: 2, n: 'b' }, { id: 3 }]);
    expect(Object.getPrototypeOf(items.get('3'))).toBe(Object.prototype);
    items.remove('2');
    expect(items.all().map((x: any) => x.id)).toEqual([1, 3]);
    // an optimistic change: shown at once, rolled back when the run throws
    const p = app.optimistic(() => items.remove('1'), () => Promise.reject(new Error('no'))).catch((e) => e.message);
    expect(items.all().map((x: any) => x.id)).toEqual([3]);
    expect(await p).toBe('no');
    expect(items.all().map((x: any) => x.id)).toEqual([1, 3]);
    destroy(pg);
    expect(() => api.instance(root)).toThrow('sinter: not mounted');
  });

  test('a page mounted again on the same root replaces the first; destroying the first then leaves it', () => {
    const root = document.createElement('div'), a = mount(root), b = mount(root);
    expect(api.instance(root).page).toBe(b.$);
    destroy(a);
    expect(api.instance(root).page).toBe(b.$);
  });
});

describe('a failed load', () => {
  test('`sn-error` on the page root (bubbling, cancelable, with the resource), then onError', async () => {
    answer = (r) => (r.url.endsWith('/items') ? json({ message: 'down' }, 503) : json({}));
    const errors: unknown[] = [], events: CustomEvent[] = [], root = document.createElement('div');
    document.body.append(root);
    const on = (e: Event) => events.push(e as CustomEvent);
    document.addEventListener('sn-error', on);
    api.configure({ onError: (e, el) => errors.push([e.message, el]) });
    try {
      mount(root);
      await settle();
      expect(events).toHaveLength(1);
      expect(events[0]!.detail).toMatchObject({ resource: 'items', element: root });
      expect(events[0]!.detail.error).toBeInstanceOf(SinterError);
      expect(errors).toEqual([['down', root]]);
      expect(api.instance(root).resource('items').meta.error?.status).toBe(503);
    } finally {
      document.removeEventListener('sn-error', on);
      root.remove();
    }
  });

  test('a listener that prevents it: onError is not called', async () => {
    answer = () => json({}, 500);
    const errors: unknown[] = [], root = document.createElement('div');
    root.addEventListener('sn-error', (e) => e.preventDefault());
    api.configure({ onError: (e) => errors.push(e) });
    mount(root);
    await settle();
    expect(errors).toEqual([]);
  });
});

describe('what sinter keeps, and the token', () => {
  const keep = () => {
    local.setItem('sn:s1.tab', '"a"'); local.setItem('jwt', 'tok'); local.setItem('other', '1');
    session.setItem('sn:c:["/x",null,null]', '{}'); session.setItem('sn:p:/x', '{}'); session.setItem('sn:return', '/a'); session.setItem('mine', '1');
  };
  const keys = (s: Storage) => Array.from({ length: s.length }, (_, i) => s.key(i));

  test('clearStored(): the persisted state, the page-load cache and the next-page data; nothing else', () => {
    keep();
    api.clearStored();
    expect(keys(local)).toEqual(['jwt', 'other']);
    expect(keys(session)).toEqual(['sn:return', 'mine']);
  });

  test('a token come or gone clears them too (req-token.ts `T.changed`); a token replaced by another does not', () => {
    keep();
    write(TOKEN, 'other');
    expect(keys(local)).toContain('sn:s1.tab');
    write(TOKEN, null);
    expect(keys(local)).toEqual(['other']);
    keep();
    local.removeItem('jwt');
    write(TOKEN, 'new');
    expect(keys(session)).toEqual(['sn:return', 'mine']);
  });

  test('signOut(): every API\'s token goes, with what sinter kept; their resources load again, signed out (no request)', async () => {
    R.apis = [API, { n: 's', b: '/s', t: { s: 's', k: 'sid', h: 'X-Sid', p: '' } }, { n: 'pub', b: '/pub' }];
    keep();
    session.setItem('sid', 'abc');
    answer = (r) => json(r.url.endsWith('/user') ? { user: { username: 'jake' } } : [{ id: 1 }]);
    const root = document.createElement('div');
    mount(root);
    await settle();
    expect(sent.map((r) => [new URL(r.url).pathname, r.headers.get('authorization')])).toEqual([['/api/user', 'Token tok'], ['/api/items', 'Token tok']]);
    const user = api.instance(root).resource('user');
    expect(user.value()).toEqual({ username: 'jake' });
    sent = [];
    api.signOut();
    await settle();
    expect(local.getItem('jwt')).toBeNull();
    expect(session.getItem('sid')).toBeNull();
    expect(keys(local)).toEqual(['other']);
    // /user needs the token (`r`): not sent, loaded empty; /items works without one: sent again, without it
    expect(sent.map((r) => [new URL(r.url).pathname, r.headers.get('authorization')])).toEqual([['/api/items', null]]);
    expect(user.value()).toBeNull();
    expect(user.meta.loadedAt).toBeInstanceOf(Date);
  });

  test('signedIn(url) and signIn(url): the API of the URL, its token and its sign-in page (return URL stored)', () => {
    R.apis = [API, { n: 'pub', b: '/pub' }];
    expect(api.signedIn('/api/user')).toBe(false);
    local.setItem('jwt', 'tok');
    expect(api.signedIn('/api/user')).toBe(true);
    expect(api.signedIn('/pub/x')).toBe(false);
    expect(api.signIn('/pub/x')).toBe(false);
    local.setItem('sn:s1.x', '1');
    expect(api.signIn('/api/articles')).toBe(true);
    expect(went).toEqual(['go /login']);
    expect(session.getItem('sn:return')).toBe('/article/a?x=1#c');
    expect(local.getItem('sn:s1.x')).toBeNull();
  });
});

describe('navigation and the middleware helpers', () => {
  test('navigate(url) and navigate(url, { replace: true })', () => {
    api.navigate('/a');
    api.navigate('/b', { replace: true });
    expect(went).toEqual(['go /a', 'replace /b']);
  });

  test("header(): same-origin only (or `origin`'s), a function read per request, null sends none", async () => {
    let v: string | null = 'one';
    R.origins = ['https://api.example'];
    api.configure({ request: [api.header('X-A', () => v), api.header('X-B', 'b', { origin: 'https://api.example' })] });
    await send('/x');
    v = null;
    await send('/y');
    await send('https://api.example/z');
    expect(sent.map((r) => [r.headers.get('x-a'), r.headers.get('x-b')])).toEqual([['one', null], [null, null], [null, 'b']]);
  });

  test('onUnauthorized() + loginRedirect(): a 401 stores the return URL, clears what sinter kept, goes to sign in; a prefetch is passed by', async () => {
    answer = () => json({}, 401);
    const mw = api.onUnauthorized(api.loginRedirect({ to: '/login', returnUrl: { allow: ['/article'], param: 'next' } }));
    local.setItem('sn:s1.x', '1');
    const marked = await mw(new Request('http://localhost/p', { headers: { 'x-sinter-prefetch': '1' } }), async () => json({}, 401));
    expect(marked.status).toBe(401);
    let settled = false;
    void mw(new Request('http://localhost/p'), async () => json({}, 401)).then(() => { settled = true; });
    await settle();
    expect(settled).toBe(false);
    expect(went).toEqual(['go /login?next=%2Farticle%2Fa%3Fx%3D1%23c']);
    expect(session.getItem('sn:return')).toBe('/article/a?x=1#c');
    expect(local.getItem('sn:s1.x')).toBeNull();
    expect(api.signInTarget({ to: '/login', returnUrl: { allow: ['/settings'] } }, 'http://localhost/article/a', null)).toBe('/login');
    expect(api.signInTarget({ to: 'https://sso.example/in', returnUrl: { allow: ['/'], param: 'r' } }, 'http://localhost/a', null)).toBe('https://sso.example/in');
  });

  test('takeReturnUrl(): same-origin, allowlisted, taken once', () => {
    session.setItem('sn:return', '/settings?tab=1');
    expect(api.takeReturnUrl(['/article'])).toBeNull();
    session.setItem('sn:return', '/settings?tab=1');
    expect(api.takeReturnUrl(['/settings'])).toBe('/settings?tab=1');
    expect(api.takeReturnUrl(['/settings'])).toBeNull();
    session.setItem('sn:return', '//evil.example/settings');
    expect(api.takeReturnUrl(['/'])).toBeNull();
  });

  test('apiOf(): the API with the longest base the URL starts with', () => {
    R.apis = [{ n: 'rw', b: '/api' }, { n: 'admin', b: '/api/admin' }, { n: 'ext', b: 'https://x.example/v1' }];
    expect(api.apiOf('http://localhost/api/user')).toBe('rw');
    expect(api.apiOf('/api/admin/users')).toBe('admin');
    expect(api.apiOf('/apix')).toBeNull();
    expect(api.apiOf('https://x.example/v1/a')).toBe('ext');
  });
});

describe('for component scripts, and what comes later', () => {
  test('attrAllowed(): URL schemes as data-sn-attr checks them, configure({ urlSchemes }) read; styleAllowed()', () => {
    const a = document.createElement('a'), img = document.createElement('img');
    expect(api.attrAllowed(a, 'href', 'javascript:alert(1)')).toBe(false);
    expect(api.attrAllowed(a, 'href', '/x')).toBe(true);
    expect(api.attrAllowed(a, 'title', 'javascript:x')).toBe(true);
    expect(api.attrAllowed(img, 'src', 'data:image/png;base64,AA')).toBe(true);
    expect(api.attrAllowed(a, 'href', 'webcal://x')).toBe(false);
    api.configure({ urlSchemes: ['webcal'] });
    expect(api.attrAllowed(a, 'href', 'webcal://x')).toBe(true);
    expect(api.styleAllowed('red')).toBe(true);
    expect(api.styleAllowed('url(x)')).toBe(false);
  });

  test('the formatters are helpers.ts\'s; configure({ locale }) is their locale (over the page\'s $lang)', () => {
    helpers.L.get = undefined;
    helpers.$lang('de-DE');
    expect(api.number(1234.5)).toBe(new Intl.NumberFormat('de-DE').format(1234.5));
    let l = 'en-US';
    api.configure({ locale: { get: () => l, set: (x) => { l = x; } } });
    expect(api.number(1234.5)).toBe('1,234.5');
    l = 'fr-FR';
    expect(api.number(1234.5)).toBe(new Intl.NumberFormat('fr-FR').format(1234.5));
    expect(api.date).toBe(helpers.date);
    expect(api.bytes(2048)).toBe(helpers.bytes(2048));
    api.configure({ locale: null });
    expect(helpers.L.get).toBeUndefined();
  });

  test('$apis: the page\'s API table and origins (generated code)', () => {
    const was = [R.apis, R.origins];
    api.$apis([{ n: 'main', b: '/api' }], ['https://cdn.example']);
    expect(R.apis).toEqual([{ n: 'main', b: '/api' }]);
    expect(R.origins).toContain('https://cdn.example');
    api.$apis([]);
    expect(R.apis).toEqual([]);
    [R.apis, R.origins] = was as [typeof R.apis, string[]];
  });
});
