// @vitest-environment node
// The early code (src/next/gen/inline.ts, task 1.15; the build's head file, CONTRACT.md "Draw pass" 12): which requests a page's head starts, and that each
// goes out with the URL, headers and credentials the page's own request has (rt/handover.ts adopts it only then).
// The script runs here against a stub `location`, storage and `fetch`; the URLs it makes are checked against the
// page's own URL functions (src/shared/url.ts, res-pager.ts's rule for the page parameters) for many URLs.
import { describe, expect, test } from 'vitest';
import { $hq, $hv, readUrl } from '../../../src/shared/url.js';
import type { IR } from '../../../src/ir.js';
import { earlyHead, fold, stableUrl } from '../../../src/next/gen/inline.js';
import { headScript, type Fact } from '../../../src/next/gen/branches.js';
import { generatePage } from '../../../src/next/gen/index.js';
import { signInTarget } from '../../../src/next/rt/api.js';
import { earlyDeclared } from '../../../src/request-hooks.js';
import { compileFixture, fixtureOpts } from './fixtures.js';

const ORIGIN = 'https://api.example.org';
const parts = (name: string) => compileFixture(name, { backend: 'next', origins: [ORIGIN] });
const ER = Symbol.for('sinter.er');

interface Sent { url: string; headers: Record<string, string>; priority?: string; signal?: AbortSignal }
/** Runs a page's script at `href` with `token` stored (`jwt`): the requests it sent, the handover map it left. */
function run(script: string, href: string, token: string | null = null) {
  const sent: Sent[] = [];
  const fetch = (url: string, o: { headers: Record<string, string>; priority?: string; signal?: AbortSignal }) => {
    sent.push({ url, ...o });
    return Promise.reject(new Error('offline'));
  };
  const storage = { getItem: (k: string) => (k == 'jwt' ? token : null) };
  try {
    new Function('self', 'location', 'localStorage', 'sessionStorage', 'fetch', script)(globalThis, new URL(href), storage, storage, fetch);
    const m = (globalThis as Record<symbol, unknown>)[ER] as Map<string, { p: Promise<Response>; c: AbortController; h: Record<string, string>; k?: string }> | undefined;
    return { sent, map: m ?? new Map() };
  } finally { delete (globalThis as Record<symbol, unknown>)[ER]; }
}

/** The page's own request URL of resource `name` at `href` (null: none), as the page module computes it. */
function pageUrl(p: ReturnType<typeof parts>, name: string, href: string): string | null {
  const ir = p.ir as IR, def = ir.resources.find((r) => r.name == name)!;
  const $ = { $url: readUrl(href, p.prefetch?.path ?? []) };
  const f = (i: number) => new Function('$hv', '$hq', `return (${p.fns[i]})`)($hv, $hq) as (s: unknown) => unknown;
  if (def.when != null && !f(def.when)($)) return null;
  let u = f(def.u!)($) as string | null;
  if (u == null) return null;
  // res-pager.ts: the URL, `?` or `&`, its page parameters (the first page's, or `model`'s)
  const pg = def.paginate;
  if (pg) {
    const z = pg.size, m = pg.model ? modelName(pg.model) : null, n = m ? Math.max(Number.parseInt(String($.$url[m] ?? '')) || 1, 1) : 1;
    const q = pg.mode == 'append' ? { [pg.sizeParam]: z, [pg.directionParam!]: pg.directionValues?.first ?? 'first' }
      : { [pg.skipParam ?? pg.pageParam!]: pg.skipParam ? (n - 1) * z : n, [pg.sizeParam]: z };
    u = u + (u.includes('?') ? '&' : '?') + new URLSearchParams(q as Record<string, string>);
  }
  return new URL(u, href).href;
}
/** the `$url` parameter of a pager's `model` */
const modelName = (m: unknown) => String(m).replace(/^\$url\./, '');

/** The headers req.ts and req-token.ts send for a request (no API headers in these pages), lowercase, sorted. */
const headers = (token: string | null) => ({ accept: 'application/json', ...(token ? { authorization: `Token ${token}` } : {}) });
/** rt/handover.ts's signature of a GET request req.ts makes, and of an entry */
const signature = (h: Record<string, string>) => ['GET', 'same-origin', ...Object.entries(h).sort().map(([k, v]) => `${k},${v}`)].join('|');
const entrySignature = (e: { h: Record<string, string>; k?: string }) => ['GET', e.k || 'same-origin', ...Object.entries(e.h)].join('|');

describe('the early code', () => {
  test('home: `$url` from the query, a numbered pager on `$url.page`, `when` over `$url`, a token request', () => {
    const p = parts('home'), head = earlyHead(p);
    expect(head.early).toEqual(['articles', 'feed']);
    // every URL: the page's own string, for each request it makes, and none it does not
    const hrefs = ['/', '/?tag=dragons', '/?tag=a%20b&page=3', '/?tag=..&page=0', '/?tag=.', '/?page=-4', '/?page=2.7', '/?page=abc',
      '/?tag=%E2%9C%93&tag=last', '/?tag=', '/?feed=following', '/?feed=following&page=2', '/?feed=other', '/x/y?tag=a&b=c#h'];
    for (const h of hrefs) for (const token of [null, 'T0k']) {
      const href = 'https://app.example.org' + h, { sent, map } = run(head.script!, href, token);
      const want = ['articles', 'feed'].map((n) => pageUrl(p, n, href)).filter((u): u is string => u != null);
      // (the feed needs the token: not sent without one)
      const expected = token ? want : want.filter((u) => !u.includes('/feed'));
      expect(sent.map((s) => s.url), `${h} ${token}`).toEqual(expected);
      expect([...map.keys()]).toEqual(expected);
      for (const s of sent) {
        expect(s.priority).toBe('high');
        expect(s.headers).toEqual(headers(token));
        expect(entrySignature(map.get(s.url)!)).toBe(signature(headers(token)));
        expect(map.get(s.url)!.c.signal).toBe(s.signal);
      }
    }
  });

  test('path patterns, an API on another origin: each request its own, a refused path value skips only its request', () => {
    const p = parts('inline'), head = earlyHead(p);
    expect(head.links).toEqual([`<link rel="preconnect" href="${ORIGIN}" crossorigin>`]);
    // `nth` reads state: the page makes it
    expect(head.early).toEqual(['article', 'comments', 'profile', 'user', 'tags']);
    expect(head.left).toEqual([]);
    const at = (h: string, token: string | null = null) => run(head.script!, 'https://app.example.org' + h, token).sent.map((s) => s.url);
    const page = (h: string, names: string[]) => names.map((n) => pageUrl(p, n, 'https://app.example.org' + h));
    expect(at('/article/how%20to')).toEqual(page('/article/how%20to', ['article', 'comments', 'tags']));
    expect(at('/article/how%20to')).toEqual([`${ORIGIN}/api/articles/how%20to`, `${ORIGIN}/api/articles/how%20to/comments`, `${ORIGIN}/api/tags`]);
    expect(at('//article//x/', 'T')).toEqual(page('//article//x/', ['article', 'comments', 'user', 'tags']));
    expect(at('/p/ada/posts?x=1')).toEqual(page('/p/ada/posts', ['profile', 'tags']));
    // a dot segment the page refuses too; a path that matches no pattern: the others still go
    expect(at('/article/..')).toEqual([`${ORIGIN}/api/tags`]);
    expect(at('/p/ada/.', 'T')).toEqual([`${ORIGIN}/api/user`, `${ORIGIN}/api/tags`]);
    expect(at('/elsewhere')).toEqual([`${ORIGIN}/api/tags`]);
    // a segment that does not decode: nothing early (the page sends its own)
    expect(at('/article/%E0%A4%A')).toEqual([]);
    // the URLs the build proves the parser keeps (no `new URL` in the script): the map's key is `Request.url` for any
    // path value, the characters encodeURIComponent leaves and the ones it encodes (`comments`, with a query value,
    // keeps `new URL`)
    expect(head.script).toContain('new URL');
    const stable = earlyHead({ ...p, prefetch: { ...p.prefetch!, res: p.prefetch!.res.filter((x) => x.n != 'comments') } }).script!;
    expect(stable).not.toContain('new URL');
    for (const v of ["it's", 'a(b)*!~', '%2e', '%2E%2e', '.a.', '%E2%9C%93', 'x%2Fy', '%3F%23', 'a%20b', "''", '_-'])
      for (const h of [`/article/${v}`, `/p/${v}/posts`])
        for (const sc of [stable, head.script!]) for (const u of run(sc, 'https://app.example.org' + h, 'T').map.keys()) expect(u, h).toBe(new Request(u).url);
  });

  test('a refused path value: no `try` of its own where every later request reads the same value (each would throw)', () => {
    const p = parts('inline'), only = (ns: string[]) => ({ ...p, prefetch: { ...p.prefetch!, res: p.prefetch!.res.filter((x) => ns.includes(x.n!)) } });
    const both = earlyHead(only(['article', 'comments'])).script!, apart = earlyHead(only(['article', 'tags'])).script!;
    expect(both).not.toContain('try{F(');
    expect(apart).toContain('try{F("articles/"+H(');
    const at = (sc: string, h: string) => run(sc, 'https://app.example.org' + h).sent.map((x) => x.url);
    expect(at(both, '/article/..')).toEqual([]);
    expect(at(both, '/article/x')).toEqual([`${ORIGIN}/api/articles/x`, `${ORIGIN}/api/articles/x/comments`]);
    expect(at(apart, '/article/..')).toEqual([`${ORIGIN}/api/tags`]);
  });

  test('stableUrl: literals and path values the URL parser keeps; anything it may change keeps `new URL`', () => {
    expect(stableUrl('"articles/"+H(b)+"/comments"', 'https://api.example.org/api/')).toBe(true);
    expect(stableUrl('"user"', '/api/')).toBe(true);
    expect(stableUrl('"https://api.example.org/api/user"', '')).toBe(true);
    // a query (`'` would be encoded there), a dot segment, an encoded byte, a host the parser rewrites, another term
    for (const [c, s] of [['"articles?x="+H(b)', '/api/'], ['"a/../b"', '/api/'], ['"a/./b"', '/'], ['"a%41"', '/'], ['"x"', 'https://API.example.org/'],
      ['"x"+E(b)', '/'], ['"x"+b*10', '/'], ['"x"+H(b||c)', '/'], ['"x y"', '/'], ['"x"', '/a.b/'], ['"https://a.org/x/../y"', '']] as const)
      expect(stableUrl(c, s), c + ' ' + s).toBe(false);
  });

  test('storage that throws: nothing early, and no error', () => {
    const head = earlyHead(parts('inline'));
    const sent: string[] = [];
    expect(() => new Function('self', 'location', 'localStorage', 'fetch', head.script!)(globalThis, new URL('https://a.org/article/x'), { getItem() { throw new Error('denied'); } }, (u: string) => { sent.push(u); return Promise.resolve(); })).not.toThrow();
    delete (globalThis as Record<symbol, unknown>)[ER];
    expect(sent).toEqual([]);
  });

  test('a constant URL a link can request as the page will: a preload link, no script', () => {
    const head = earlyHead(parts('scopes'));
    expect(head).toEqual({ script: null, links: ['<link rel="preload" as="fetch" crossorigin href="/api/one">'], early: [], linked: ['one'], left: [] });
  });

  test('the middleware\'s declared headers: sent early too, in the signature; no preload link then', () => {
    const head = earlyHead(parts('scopes'), { headers: { 'X-App': 'v1' } });
    expect(head.links).toEqual([]);
    expect(head.early).toEqual(['one']);
    const { sent, map } = run(head.script!, 'https://app.example.org/');
    const h = { accept: 'application/json', 'x-app': 'v1' };
    expect(sent.map((s) => [s.url, s.headers])).toEqual([['https://app.example.org/api/one', h]]);
    expect(entrySignature(map.get('https://app.example.org/api/one')!)).toBe(signature(h));
  });

  test('a page without resources, a resource that loads late: no script, no handover module', () => {
    expect(earlyHead(parts('lists'))).toEqual({ script: null, links: [], early: [], left: [] });
    const out = generatePage(parts('articles'), { todo: 'skip', ...fixtureOpts('articles'), early: {} });
    // (`tags` is read only in a dialog: it waits for the page)
    expect(out.early!.early).toEqual(['user']);
    expect(out.imports).toContain('@tiaforge-ui/sinter/next/handover');
    const none = generatePage(parts('scopes'), { todo: 'skip', ...fixtureOpts('scopes'), early: {} });
    expect(none.early!.script).toBeNull();
    expect(none.imports).not.toContain('@tiaforge-ui/sinter/next/handover');
    expect(generatePage(parts('articles'), { todo: 'skip', ...fixtureOpts('articles') }).early).toBeUndefined();
  });

  test('the CSS branches\' facts: set by the script as branches.ts\'s own head script sets them, before the requests', () => {
    const facts: Fact[] = [{ k: 'token', api: 'main', storage: 'local', key: 'jwt' }, { k: 'set', p: 'slug' }, { k: 'eq', p: 'tab', v: 'posts' }, { k: 'set', p: 'q' }, { k: 'eq', p: 'user', v: 'a b' }];
    const p = parts('inline'), head = earlyHead(p, {}, facts), own = headScript(facts, p.prefetch!.path);
    expect(head.facts).toBe(true);
    // (no request dropped for them here: the facts cost less than their own script)
    const attrs = (src: string, href: string, token: string | null) => {
      const set: string[] = [], u = new URL(href);
      const document = { documentElement: { setAttribute: (n: string) => set.push(n) } };
      const storage = { getItem: (k: string) => (k == 'jwt' ? token : null) };
      new Function('self', 'document', 'location', 'localStorage', 'sessionStorage', 'fetch', src)(globalThis, document, u, storage, storage, () => Promise.reject(new Error('offline')));
      delete (globalThis as Record<symbol, unknown>)[ER];
      return set;
    };
    for (const h of ['/', '/article/x', '/article/x?slug=y', '/?slug=', '/?slug=0&q=1', '/p/a%20b/posts', '/p/u/other?tab=posts', '/x/y/z?tab=posts&q=&user=a+b'])
      for (const token of [null, '', 't']) expect(attrs(head.script!, 'https://a.org' + h, token), `${h} ${token}`).toEqual(attrs(own, 'https://a.org' + h, token));
    // a fact over a list parameter: the page keeps its own facts script
    expect(earlyHead({ ...p, ir: { ...p.ir, urlArrays: ['q'] } }, {}, facts).facts).toBeUndefined();
  });

  test('a page with CSS branches: one head script, the facts in the early script; its own facts script only without one', () => {
    const g = (early: boolean) => generatePage(parts('early'), { todo: 'skip', ...fixtureOpts('early'), branches: true, ...(early ? { early: {} } : {}) });
    const both = g(true), alone = g(false);
    expect(alone.head).toMatch(/data-sn-f/);
    expect(both.head).toBeNull();
    expect(both.early!.facts).toBe(true);
    expect(both.early!.script).toContain('b=q("tab")=="mine";[a,b].map((v,n)=>v&&document.documentElement.setAttribute("data-sn-f"+n,""));a&&F("user");F("items")}catch{}');
  });

  test('`data-sn-signed-in`: signed out, the script sends the visitor to sign in first, as rt/signed-in.ts would, and requests nothing', () => {
    /** Runs a page's script at `href` (token in `local:jwt` / `session:jwt`): where it went, what it stored and sent. */
    const go = (script: string, href: string, token: string | null) => {
      const sent: string[] = [], kept = new Map<string, string>(), self: Record<string | symbol, unknown> = {}, root: Record<string, unknown> = {};
      let to: string | null = null;
      const location = Object.assign(new URL(href), { replace: (u: string) => { to = u; } });
      const store = (own: boolean) => ({ getItem: (k: string) => (k == 'jwt' && own ? token : kept.get(k) ?? null), setItem: (k: string, v: string) => kept.set(k, v) });
      new Function('self', 'document', 'location', 'localStorage', 'sessionStorage', 'fetch', script)(self, { documentElement: root }, location, store(true), store(true), (u: string) => { sent.push(u); return Promise.reject(new Error('offline')); });
      return { to, kept: Object.fromEntries(kept), sent, hidden: root.hidden ?? false, si: self.sn$si ?? false };
    };
    // (the runtime's target and stored return URL for the same visit)
    const want = (i: Parameters<typeof signInTarget>[0], href: string) => {
      const kept = new Map<string, string>();
      const to = signInTarget(i, href, { setItem: (k: string, v: string) => kept.set(k, v) } as unknown as Storage);
      return { to, kept: Object.fromEntries(kept), sent: [], hidden: true, si: true };
    };
    const G = { guard: true };
    // (only when asked: a build's head file asks, `EarlyConfig.guard`)
    expect(earlyHead(parts('guard')).si).toBeUndefined();
    const a = earlyHead(parts('guard'), G);
    expect(a.si).toBe(true);
    expect(a.early).toEqual(['user', 'article']);
    for (const h of ['/edit', '/edit/x?y=1#h', '/edit/%E2%9C%93'])
      expect(go(a.script!, 'https://app.example.org' + h, null), h).toEqual(want('/login', 'https://app.example.org' + h));
    // (after a guard with no condition the token is there: no test of it left, the header written as it is)
    expect(a.script).toMatch(/authorization:"Token "\+(\w+)\}/);
    expect(a.script).not.toMatch(/\.\.\.\w+&&\{authorization/);
    // signed in: no guard, the requests go
    expect(go(a.script!, 'https://app.example.org/edit/x', 'T')).toMatchObject({ to: null, hidden: false, si: false, sent: ['https://app.example.org/api/user', 'https://app.example.org/api/articles/x'] });
    // a condition over `$url`, `loginRedirect`'s options: a return parameter on allowed paths, none elsewhere
    const b = earlyHead(parts('guard-if'), G), opts = { to: '/login?x=1', returnUrl: { allow: ['/app', '/x'], param: 'next' } };
    for (const h of ['/app/a?feed=following', '/x?feed=following#top', '/other?feed=following', '/?feed=following&feed=following'])
      expect(go(b.script!, 'https://app.example.org' + h, null), h).toEqual(want(opts, 'https://app.example.org' + h));
    expect(go(b.script!, 'https://app.example.org/app/a?feed=all', null)).toMatchObject({ to: null, si: false });
    // (a guard with a condition: the token may be missing after it, the requests test it)
    expect(b.script).toMatch(/\.\.\.\w+&&\{authorization/);
    // a condition the script cannot print: no guard there (the page's own)
    const ir = parts('guard-if').ir as IR;
    expect(earlyHead({ ...parts('guard-if'), fns: parts('guard-if').fns.map((f, i) => (i == ir.si!.f ? '($) => $.n == 1' : f)) }, G).si).toBeUndefined();
  });

  // rt/swap.ts: the same requests for a swap's start, from the next page's URL, into the swap's map: no facts, no
  // navigation, nothing hidden (the guard stops it; the page's own runs at the commit)
  test('a swap\'s early requests (`nav`): a function of the URL and a map, the same requests as the head file\'s', () => {
    const run = (code: string, href: string, token: string | null) => {
      const sent: string[] = [], m = new Map<string, { h: object }>(), root: Record<string, unknown> = {}, self: Record<string, unknown> = {};
      const store = { getItem: (k: string) => (k == 'jwt' ? token : null), setItem() { throw new Error('stored'); } };
      new Function('self', 'document', 'location', 'localStorage', 'sessionStorage', 'fetch', `return (${code})`)(self, { documentElement: root }, null, store, store, (u: string) => { sent.push(u); return Promise.reject(new Error('offline')); })(new URL(href), m);
      return { sent, keys: [...m.keys()], root, self };
    };
    for (const name of ['guard', 'guard-if', 'early']) {
      const own = earlyHead(parts(name), { guard: true }), nav = earlyHead(parts(name), { guard: true, nav: true });
      expect(own.nav, name).toBeUndefined();
      expect(nav.script).toBe(own.script);
      expect(nav.nav, name).toMatch(/^function\(L,M\)\{try\{/);
      expect(nav.nav).not.toContain('location');
      expect(nav.nav).not.toContain('sn$si');
      expect(nav.nav).not.toContain('setAttribute');
    }
    const a = earlyHead(parts('guard'), { guard: true, nav: true });
    // signed out: the guard stops it, nothing else happens
    expect(run(a.nav!, 'https://app.example.org/edit/x', null)).toEqual({ sent: [], keys: [], root: {}, self: {} });
    // signed in: the requests, each in the map by its URL
    const want = ['https://app.example.org/api/user', 'https://app.example.org/api/articles/x'];
    expect(run(a.nav!, 'https://app.example.org/edit/x', 'T')).toMatchObject({ sent: want, keys: want, root: {} });
  });

  // CONTRACT.md "Draw pass" 12: the early code is the head file's (no inline script, no cap), and a draw module's own
  // sign-in guard only reads its flag
  test('a page with a draw module: the early code stays `early.script` (the head file), the drawing reads `self.sn$si`', () => {
    for (const name of ['guard', 'guard-if']) {
      const g = generatePage(parts(name), { todo: 'skip', ...fixtureOpts(name), early: { guard: true }, draw: true, branches: false });
      expect(g.draw, name).toBeTruthy();
      const own = earlyHead(parts(name), { guard: true });
      expect(own.si).toBe(true);
      expect(g.early!.script).toBe(own.script);
      expect(g.draw).not.toContain(own.script!);
      expect(g.draw).toContain('if (self.sn$si) return ');
      expect(g.draw).not.toMatch(/localStorage\.getItem\("jwt"\) \|\| null/);
    }
    // every request early (no cap)
    const g = generatePage(parts('guard-if'), { todo: 'skip', ...fixtureOpts('guard-if'), early: { guard: true }, draw: true, branches: false });
    expect(g.early!.early).toEqual(['feed', 'all']);
  });

  test('fold joins adjacent string literals at the top level only', () => {
    expect(fold('"/a"+"?"+x')).toBe('"/a?"+x');
    expect(fold('x+"a"+"b"')).toBe('x+"ab"');
    expect(fold('F("a"+"b")+"c"')).toBe('F("a"+"b")+"c"');
    expect(fold('"a\\"+"+"b"')).toBe('"a\\"+b"');
  });
});

describe('compiler addition 1: the next back end\'s prefetch fields', () => {
  test('only with `backend: \'next\'`: main\'s parts are as they were', () => {
    const main = compileFixture('home'), next = parts('home');
    expect(main.prefetch?.res.some((r) => 'n' in r || 'a' in r || 'r' in r)).toBe(false);
    expect(main.prefetch && 'as' in main.prefetch).toBe(false);
    expect(next.prefetch!.res.map((r) => [r.n, r.a, r.r])).toEqual([['articles', 0, undefined], ['feed', 0, 1]]);
    expect(next.prefetch!.as).toEqual([{ t: { s: 'l', k: 'jwt', h: 'Authorization', p: 'Token ' } }]);
  });
});

describe('configure({ early }) as the build reads it', () => {
  const cfg = (body: string) => `import { configure } from '@tiaforge-ui/sinter';\n${body}`;
  test('safe, constant headers; anything else is no declaration', () => {
    expect(earlyDeclared(cfg('configure({ early: { safe: true } });'))).toEqual({ safe: true });
    expect(earlyDeclared(cfg('configure({ middleware: [m], early: { headers: { "X-App": "1", b: \'2\' } } });'))).toEqual({ headers: { 'X-App': '1', b: '2' } });
    expect(earlyDeclared(cfg('configure({ early: { headers: { a: v } } });'))).toBeNull();
    expect(earlyDeclared(cfg('configure({ early: { safe: false } });'))).toBeNull();
    expect(earlyDeclared(cfg('configure({ early: { safe: true, headers: {} } });'))).toBeNull();
    expect(earlyDeclared('import { configure } from "./mine";\nconfigure({ early: { safe: true } });')).toBeNull();
    expect(earlyDeclared(cfg('configure({ middleware: [m] });'))).toBeNull();
  });
});
