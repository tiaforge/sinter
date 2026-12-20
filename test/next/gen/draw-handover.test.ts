/// <reference types="vite/client" />
// The draw pass and the early script (the head file)'s responses (CONTRACT.md "Draw pass" 11, rt/handover.ts): a page like
// RealWorld's article, its head script run first (its requests answered when the test says), then the draw module (it
// reads each 2xx JSON response's body from a clone as it comes), drawn at the "end of parsing" with what has come,
// drawn again for what comes after. Equality: what is drawn is what the paint pass alone shows with the same responses
// loaded (and the others still loading). Then the first module mounts on the drawn page with handover.ts in the
// request core: at once (no task, no frame in between) it shows the same, every drawn node kept, and the page's
// requests are the script's: none goes out again; a response the draw did not use (a failure, a signature mismatch)
// is the runtime's, as without a draw.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';
import * as core from '../../../src/next/rt/core.js';
import { R } from '../../../src/next/rt/req.js';
import { setEnv } from '../../../src/next/rt/env.js';
import { generatePage, type GeneratedPage } from '../../../src/next/gen/index.js';
import { compileFixture, fixtureOpts, FIXTURES } from './fixtures.js';
import { TOKEN_SPEC } from '../../fixtures/token-spec.js';

const RT = '@tiaforge-ui/sinter/next/';
const g = globalThis as any;
// the inline script's map, there before handover.ts runs (it reads it once): the tests fill it
const MAP = new Map<string, any>();
g[Symbol.for('sinter.er')] = MAP;
const modules: Record<string, object> = {};
const sn$im = (s: string) => modules[s] ?? (() => { throw new Error(`no module ${s}`); })();

// (the Fetch standard's header iteration, names lowercase and sorted, as browsers have it: happy-dom keeps the case)
const iterate = Headers.prototype[Symbol.iterator];
beforeAll(async () => {
  Headers.prototype[Symbol.iterator] = function (this: Headers) {
    return [...iterate.call(this)].map(([k, v]) => [k.toLowerCase(), v] as [string, string]).sort((a, b) => (a[0] < b[0] ? -1 : 1))[Symbol.iterator]();
  };
  const rt = import.meta.glob('../../../src/next/rt/*.ts');
  for (const [p, load] of Object.entries(rt)) modules[RT + /([\w-]+)\.ts$/.exec(p)![1]] = (await load()) as object;
  // (handover.ts's sweep, in a microtask when the document is loaded: before any test fills the map)
  await tick();
  return () => { Headers.prototype[Symbol.iterator] = iterate; delete g[Symbol.for('sinter.er')]; };
});

const pages: core.Page[] = [];
afterEach(() => {
  for (const p of pages.splice(0)) core.destroy(p);
  document.body.innerHTML = '';
  setEnv(null);
  R.apis = [];
  R.mw = [];
  MAP.clear();
  localStorage.clear();
  g.sn$q = g.sn$T = g.sn$e = undefined;
});

const tick = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise<void>((r) => setTimeout(r, 0)); };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

FIXTURES['d-early'] = {
  html: `<!doctype html><html lang="en" data-sn-path="/article/:slug"><head><title>t</title></head><body>
<sn-resource name="user" src="/user" select="user"></sn-resource>
<sn-resource name="article" src="/articles/{$url.slug}" select="article"></sn-resource>
<sn-resource name="comments" src="/articles/{$url.slug}/comments" select="comments" key="id" order="-createdAt"></sn-resource>
<nav><template data-sn-if="user"><a href="/settings" data-sn-text="user.username"></a></template><template data-sn-else><a href="/login">Sign in</a></template></nav>
<main>
  <template data-sn-if="$meta.article.error"><p class="err" data-sn-text="'error ' + $meta.article.error.status"></p></template>
  <template data-sn-if="$meta.article.loading"><p class="loading">Loading…</p></template>
  <template data-sn-if="article"><h1 data-sn-text="article.title"></h1>
    <ul class="tag-list"><template data-sn-for="t in article.tagList"><li data-sn-text="t"></li></template></ul>
    <template data-sn-for="c in comments" data-sn-key="c.id"><div class="card"><p data-sn-text="c.body"></p><template data-sn-if="user && user.username == c.author"><button>delete</button></template></div></template>
  </template>
</main>
<p class="count" data-sn-text="comments.length + ' comments ' + $meta.comments.loading"></p>
</body></html>`,
  apis: { main: { base: '/api', default: true, token: { storage: 'local:jwt', scheme: 'Token', required: ['GET /user'] },
    operations: { 'GET /user': {}, 'GET /articles/{slug}': {}, 'GET /articles/{slug}/comments': {} } } },
};

const BODIES: Record<string, unknown> = {
  user: { user: { username: 'ann' } },
  article: { article: { title: 'Hello <world>', tagList: ['a', 'b'] } },
  comments: { comments: [{ id: 1, body: 'first', author: 'bob', createdAt: '2026-01-01' }, { id: 2, body: 'second', author: 'ann', createdAt: '2026-01-02' }, { id: 1, body: 'dup', author: 'bob', createdAt: '2026-01-03' }] },
};
const nameOf = (u: string) => (u.endsWith('/user') ? 'user' : u.endsWith('/comments') ? 'comments' : 'article');
/** What a resource's request gets: a body (200), a status with a message, `fail` (network), or `wait` (never). */
type Answer = unknown | { status: number } | 'fail' | 'wait';
const answer = (a: Answer): Promise<Response> =>
  a === 'wait' ? new Promise(() => {}) : a === 'fail' ? Promise.reject(new TypeError('network')) : a && typeof a == 'object' && 'status' in a ? Promise.resolve(json({ message: 'no' }, (a as { status: number }).status)) : Promise.resolve(json(a));

interface Case {
  signedIn: boolean;
  /** answers to the head script's requests, by resource; `before`: answered before the document is parsed */
  early: Record<string, { a: Answer; before?: boolean }>;
  /** the app's middleware changes the requests (a header): the script's responses are not the page's */
  mismatch?: boolean;
  /** what the drawn page shows */
  has?: string[];
}

const HREF = () => new URL('/article/hello', location.href).href;
const gen = (draw = true): GeneratedPage => generatePage(compileFixture('d-early', { backend: 'next' }), { format: 'function', todo: 'skip', ...fixtureOpts('d-early'), early: {}, ...(draw ? { draw: true, shareT: true } : {}) });
const box = (gp: GeneratedPage): HTMLElement => {
  const b = document.createElement('div');
  b.innerHTML = /<body>([\s\S]*)<\/body>/.exec(gp.html)![1]!;
  // (these cases test the draw at the document's parse: not the earlier start once its templates are parsed)
  b.querySelector('#sn-d')?.remove();
  document.body.append(b);
  return b;
};
const mount = (gp: GeneratedPage, b: HTMLElement) => pages.push(new Function('sn$im', 'sn$o', gp.code!)(sn$im, { root: b, wire: "now", err: (e: unknown) => { console.log("ERR", e); } }) as core.Page);
/** Runs the page's head script, its requests answered by `fetch` (its map is handover.ts's: `MAP`, read once when it ran). */
const head = (gp: GeneratedPage, fetch: (u: string) => Promise<Response>) =>
  new Function('self', 'location', 'localStorage', 'fetch', 'Map', gp.early!.script!)(globalThis, new URL(HREF()), localStorage, fetch, function () { return MAP; });
// (the draw reads `location`, the runtime its env)
const env = (fetch: (r: Request) => Promise<Response>) => { history.replaceState(null, '', '/article/hello'); setEnv({ href: HREF, fetch, storage: () => localStorage }); };
const mw = () => { R.mw = [(r, next) => { const h = new Headers(r.headers); h.set('x-app', '1'); return next(new Request(r, { headers: h })); }]; };

/** The paint pass alone (no draw: its own `T`; no map), its requests answered by `by` (by resource name): what it shows. */
async function paintAlone(by: (name: string) => Answer): Promise<string> {
  const gp = gen(false);
  env((r) => answer(by(nameOf(r.url))));
  const a = box(gp);
  mount(gp, a);
  await tick();
  const html = a.innerHTML;
  core.destroy(pages.pop()!);
  a.remove();
  return html;
}

describe('the draw draws from the inline script\'s responses', () => {
  const cases: Array<[string, Case]> = [
    ['all answered before the document is parsed', { signedIn: true, early: { user: { a: BODIES.user, before: true }, article: { a: BODIES.article, before: true }, comments: { a: BODIES.comments, before: true } }, has: ['Hello &lt;world&gt;', 'second', 'delete', 'ann'] }],
    ['all answered after', { signedIn: true, early: { user: { a: BODIES.user }, article: { a: BODIES.article }, comments: { a: BODIES.comments } }, has: ['Hello', '<li>a</li>', 'delete'] }],
    ['some before, some after, one never', { signedIn: true, early: { user: { a: BODIES.user, before: true }, article: { a: BODIES.article }, comments: { a: 'wait' } }, has: ['Hello', '0 comments true'] }],
    ['signed out (no user request)', { signedIn: false, early: { article: { a: BODIES.article, before: true }, comments: { a: BODIES.comments } }, has: ['Sign in', 'dup'] }],
    ['the article 404: not drawn (loading), the runtime shows the error', { signedIn: true, early: { user: { a: BODIES.user, before: true }, article: { a: { status: 404 } }, comments: { a: BODIES.comments } }, has: ['Loading…'] }],
    ['the article 500 and comments a network failure', { signedIn: true, early: { user: { a: BODIES.user }, article: { a: { status: 500 }, before: true }, comments: { a: 'fail' } }, has: ['Loading…', '0 comments true'] }],
    ['a middleware changes the requests: drawn, then the page\'s own requests\' answers', { signedIn: true, mismatch: true, early: { user: { a: BODIES.user, before: true }, article: { a: BODIES.article }, comments: { a: BODIES.comments } }, has: ['Hello'] }],
  ];
  for (const [what, c] of cases) {
    test(what, async () => {
      const gp = gen();
      expect(gp.drawReason).toBeUndefined();
      expect(gp.early?.early.sort()).toEqual(['article', 'comments', 'user']);
      if (c.signedIn) localStorage.setItem('jwt', 'T0k');
      const got = (n: string): Answer => (c.early[n] ? c.early[n]!.a : n == 'user' && !c.signedIn ? 'wait' : 'wait');
      // references: the paint pass with what the draw has (2xx JSON answers: the rest loading), and at the end
      const drawable = (n: string): Answer => { const a = got(n); return a === 'wait' || a === 'fail' || (a && typeof a == 'object' && 'status' in a) ? 'wait' : a; };
      const early = await paintAlone((n) => (c.early[n]?.before ? drawable(n) : 'wait'));
      const drawn = await paintAlone(drawable);
      const fresh = (n: string): Answer => { const a = got(n); return a && typeof a == 'object' && n == 'article' && !('status' in a) ? { article: { ...(a as any).article, title: 'Fresh' } } : a; };
      const end = await paintAlone(c.mismatch ? fresh : got);

      // the head script: its requests, answered later (`go`)
      const gate: Record<string, () => void> = {};
      const sent: string[] = [];
      env(async (r) => { sent.push(r.url); return answer(fresh(nameOf(r.url))); });
      head(gp, (u: string) => {
        const n = nameOf(u);
        return new Promise<Response>((ok, no) => { gate[n] = () => answer(got(n)).then(ok, no); });
      });
      expect(Object.keys(gate).sort()).toEqual(Object.keys(c.early).sort());
      // the draw module's top level (its responses' bodies read as they come), the "before" answers, the drawing
      const draw = new Function('sn$im', gp.draw!)(sn$im) as (r: ParentNode) => unknown[];
      for (const n in c.early) if (c.early[n]!.before) gate[n]!();
      await tick();
      const b = box(gp);
      draw(b);
      expect(b.innerHTML).toBe(early);
      // the rest come: each drawn as it comes
      for (const n in c.early) if (!c.early[n]!.before) gate[n]!();
      await tick();
      expect(b.innerHTML).toBe(drawn);
      for (const h of c.has ?? []) expect(b.innerHTML).toContain(h);
      // (the responses are the runtime's still: each in the map, none read)
      for (const e of MAP.values()) expect(e.u).toBeUndefined();

      // the runtime: mounted on the drawn page, it shows the same at once, every drawn element kept
      const nodes = [...b.querySelectorAll('*')];
      if (c.mismatch) mw();
      mount(gp, b);
      expect(g.sn$q).toBe(0);
      expect(b.innerHTML).toBe(drawn);
      for (const e of nodes) expect(b.contains(e)).toBe(true);
      // and after its loads: what the paint pass alone shows at the end; the script's requests taken, none sent
      // again (but on a mismatch: then each is the page's own)
      await tick();
      expect(b.innerHTML).toBe(end);
      expect(MAP.size).toBe(0);
      expect(sent.map(nameOf).sort()).toEqual(c.mismatch ? Object.keys(c.early).sort() : []);
      if (c.mismatch) expect(b.innerHTML).toContain('Fresh');
    });
  }

  test('a response that comes after the runtime took the queue is not drawn: the runtime renders it', async () => {
    const gp = gen();
    localStorage.setItem('jwt', 'T0k');
    const gate: Record<string, () => void> = {};
    env(async () => new Promise<Response>(() => {}));
    head(gp, (u: string) => {
      const n = nameOf(u);
      return new Promise<Response>((ok) => { gate[n] = () => ok(json(BODIES[n])); });
    });
    const draw = new Function('sn$im', gp.draw!)(sn$im) as (r: ParentNode) => unknown[];
    const b = box(gp);
    draw(b);
    expect(b.innerHTML).toContain('Loading…');
    mount(gp, b);
    expect(g.sn$q).toBe(0);
    const h1 = () => b.querySelectorAll('h1').length;
    for (const n in gate) gate[n]!();
    await tick();
    // (one article, drawn once: by the runtime)
    expect(h1()).toBe(1);
    expect(b.innerHTML).toContain('Hello');
    expect(b.querySelectorAll('.card').length).toBe(2);
  });

  test('a visitor\'s events queued: the page is not drawn again (the runtime renders the response)', async () => {
    const gp = gen();
    localStorage.setItem('jwt', 'T0k');
    const gate: Record<string, () => void> = {};
    head(gp, (u: string) => {
      const n = nameOf(u);
      return new Promise<Response>((ok) => { gate[n] = () => ok(json(BODIES[n])); });
    });
    const draw = new Function('sn$im', gp.draw!)(sn$im) as (r: ParentNode) => unknown[];
    const b = box(gp);
    draw(b);
    const before = b.innerHTML;
    g.sn$e = [new Event('click')];
    for (const n in gate) gate[n]!();
    await tick();
    expect(b.innerHTML).toBe(before);
  });
});

// A component with a script fills its element after the runtime's paint pass: a branch drawn from a response would
// paint without it, and what follows would move when the runtime fills it (RealWorld's article: `<md-doc>`). So the
// response of a resource whose data picks such a branch is not drawn (the others are); the runtime renders the branch
// whole, at its mount, from the body the draw read (no wait for the response's body).
test('a response whose data shows a component\'s script: not drawn; the runtime renders that branch whole at once', async () => {
  FIXTURES['d-early-cmp'] = { ...FIXTURES['d-early']!, html: FIXTURES['d-early']!.html.replace('<h1 data-sn-text="article.title"></h1>', '<h1 data-sn-text="article.title"></h1><x-fill data-sn-with="{ v: article.title }"></x-fill>'),
    components: { 'x-fill': '<template data-sn-props="{ v: string }"><div class="fill"></div></template><script>export class XFill { }</script>' } };
  modules['/src/components/x-fill.html.script.js'] = { XFill: class { declare root: Element; declare props: { v: string }; connected() { this.root.textContent = this.props.v; } } };
  try {
    const gp = generatePage(compileFixture('d-early-cmp', { backend: 'next' }), { format: 'function', todo: 'skip', ...fixtureOpts('d-early-cmp'), early: {}, draw: true, shareT: true });
    expect(gp.drawReason).toBeUndefined();
    localStorage.setItem('jwt', 'T0k');
    head(gp, (u) => Promise.resolve(json(BODIES[nameOf(u)])));
    const sent: string[] = [];
    env(async (r) => { sent.push(r.url); return new Promise<Response>(() => {}); });
    const draw = new Function('sn$im', gp.draw!)(sn$im) as (r: ParentNode) => unknown[];
    await tick();
    const b = box(gp);
    draw(b);
    // the user's response drawn, the article's not (its branch the runtime's)
    expect(b.querySelector('nav')!.textContent).toBe('ann');
    expect(b.querySelector('h1, .card')).toBeNull();
    mount(gp, b);
    expect(b.querySelector('h1')!.textContent).toBe('Hello <world>');
    expect(b.querySelectorAll('.card').length).toBe(2);
    await tick();
    expect(b.querySelector('.fill')?.textContent ?? b.querySelector('x-fill')?.textContent).toBe('Hello <world>');
    expect(sent).toEqual([]);
  } finally {
    delete FIXTURES['d-early-cmp'];
    delete modules['/src/components/x-fill.html.script.js'];
  }
});

// A page whose drawing queues nothing (no list, no branch: e2e/navigation's item page): the runtime takes the queue
// (`sn$q` 0) and the queue the draw kept is empty. A response that comes after is the runtime's: the draw must not
// draw the page again over it (`[] == 0` is true: the test is `===`).
test('a page with an empty queue: a response after the runtime took it is not drawn again over the runtime\'s', async () => {
  FIXTURES['d-early-flat'] = {
    html: `<!doctype html><html lang="en" data-sn-path="/item/:id"><head><title>t</title></head><body>
<sn-resource name="item" src="/items/{$url.id}" select="item"></sn-resource>
<h1 id="title" data-sn-text="item?.title ?? ''"></h1>
</body></html>`,
    apis: { main: { base: '/api', default: true, operations: { 'GET /items/{id}': {} } } },
  };
  try {
    const gp = generatePage(compileFixture('d-early-flat', { backend: 'next' }), { format: 'function', todo: 'skip', ...fixtureOpts('d-early-flat'), early: {}, draw: true, shareT: true });
    expect(gp.drawReason).toBeUndefined();
    expect(gp.early?.early).toEqual(['item']);
    const href = () => new URL('/item/2', location.href).href;
    history.replaceState(null, '', '/item/2');
    setEnv({ href, fetch: () => new Promise<Response>(() => {}), storage: () => localStorage });
    let go = () => {};
    new Function('self', 'location', 'localStorage', 'fetch', 'Map', gp.early!.script!)(globalThis, new URL(href()), localStorage,
      () => new Promise<Response>((ok) => { go = () => ok(json({ item: { title: 'Item 2' } })); }), function () { return MAP; });
    const draw = new Function('sn$im', gp.draw!)(sn$im) as (r: ParentNode) => unknown[];
    const b = box(gen(false));
    b.innerHTML = /<body>([\s\S]*)<\/body>/.exec(gp.html)![1]!;
    b.querySelector('#sn-d')?.remove();
    draw(b);
    expect(b.querySelector('h1')!.textContent).toBe('');
    mount(gp, b);
    expect(g.sn$q).toBe(0);
    const h1 = b.querySelector('h1')!;
    go();
    await tick();
    // (not drawn again: the queue stays the runtime's, the text its own)
    expect(g.sn$q).toBe(0);
    expect(b.querySelector('h1')).toBe(h1);
    expect(h1.textContent).toBe('Item 2');
  } finally {
    delete FIXTURES['d-early-flat'];
    history.replaceState(null, '', '/');
  }
});

// An operation whose token is optional (`security: [{}, { Token: [] }]`), embedded: the page carries the signed-out
// answer; a signed-in visitor's own is requested by the head script with the token (main's early file did; the
// placeholder is then left, res-embed.ts `si`), drawn as it comes and handed to the runtime: none sent again.
test('an optional token\'s embedded operation, signed in: requested early with the token, drawn, the runtime\'s', async () => {
  const spec = structuredClone(TOKEN_SPEC) as any;
  spec.paths['/articles'].get.security = [{}, { Token: [] }];
  FIXTURES['d-early-so'] = {
    html: `<!doctype html><html lang="en"><head><title>t</title></head><body>
<sn-resource name="articles" src="/articles" select="articles" key="slug"></sn-resource>
<ul id="list"><template data-sn-for="a in articles" data-sn-key="a.slug"><li data-sn-text="a.slug"></li></template></ul>
</body></html>`,
    apis: { main: { openapi: spec, default: true, token: { storage: 'local:jwt', scheme: 'Token', from: { 'POST /users/login': 'user.token' } } } } as never,
  };
  const placed: Element[] = [];
  try {
    const gp = generatePage(compileFixture('d-early-so', { backend: 'next', embed: true, origins: ['https://api.example.com'] }), { format: 'function', todo: 'skip', ...fixtureOpts('d-early-so'), early: {}, draw: true, shareT: true });
    expect(gp.drawReason).toBeUndefined();
    expect(gp.early?.early).toEqual(['articles']);
    // the server's signed-out answer in the head's placeholder
    const ph = /<script type="application\/json" data-sn="(\d+)"><\/script>/.exec(gp.html);
    expect(ph, gp.html).not.toBeNull();
    const s = document.createElement('script');
    s.type = 'application/json'; s.setAttribute('data-sn', ph![1]!); s.textContent = JSON.stringify({ articles: [{ slug: 'public' }] });
    document.head.append(s); placed.push(s);
    for (const signedIn of [false, true]) {
      localStorage.clear();
      if (signedIn) localStorage.setItem('jwt', 'T0k');
      const asked: Array<string | null> = [], sent: string[] = [];
      const href = () => new URL('/', location.href).href;
      history.replaceState(null, '', '/');
      setEnv({ href, fetch: async (r) => { sent.push(r.url); return new Promise<Response>(() => {}); }, storage: () => localStorage });
      new Function('self', 'location', 'localStorage', 'fetch', 'Map', gp.early!.script!)(globalThis, new URL(href()), localStorage,
        (u: string, o: RequestInit) => { asked.push(new Headers(o?.headers).get('Authorization')); return Promise.resolve(json({ articles: [{ slug: 'mine' }] })); }, function () { return MAP; });
      // signed out: nothing requested (the placeholder's answer is the visitor's); signed in: with the token
      expect(asked).toEqual(signedIn ? ['Token T0k'] : []);
      const draw = new Function('sn$im', gp.draw!)(sn$im) as (r: ParentNode) => unknown[];
      await tick();
      const b = box(gp);
      draw(b);
      expect(b.querySelector('#list')!.textContent).toBe(signedIn ? 'mine' : 'public');
      mount(gp, b);
      await tick();
      expect(b.querySelector('#list')!.textContent).toBe(signedIn ? 'mine' : 'public');
      expect(sent).toEqual([]);
      core.destroy(pages.pop()!);
      b.remove();
      MAP.clear();
      g.sn$q = g.sn$T = g.sn$e = undefined;
    }
  } finally {
    delete FIXTURES['d-early-so'];
    for (const e of placed) e.remove();
  }
});
