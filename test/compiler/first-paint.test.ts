// First paint at compile time: build-time constants written into the HTML, and what the page's head (its early
// requests and links) and its draw module (the first frame, before the page's code) get.
import { expect, test } from 'vitest';
import type { CompileOptions } from '../../src/compiler/index.js';
import { nextCode, nextCompile } from '../helpers/next-code.js';

const page = (body: string, head = '') => `<!doctype html><html><head>${head}</head><body data-sn-state="{ here: '/a/', at: $now }">${body}</body></html>`;

/** the page as a build generates it: its HTML, its draw module, its head (early requests and links), its parts */
function build(html: string, helpers: Record<string, string[]> = {}, names: string[] = []) {
  const namespaces: CompileOptions['helpers']['namespaces'] = {};
  for (const [ns, members] of Object.entries(helpers)) namespaces[ns] = { module: `/${ns}.js`, members };
  const opts: CompileOptions = { file: '/app/index.html', root: '/app', dev: false, readFile: () => '', moduleSrc: '/page.js', helpers: { module: '/h.js', names, namespaces }, prerender: true };
  const n = nextCode(html, opts, { split: true, draw: true, shareT: true, early: {} });
  expect(n.parts.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return { html: n.parts.html, body: n.parts.html.slice(n.parts.html.indexOf('<body')), draw: n.page.draw ?? null, head: n.page.early!, parts: n.parts };
}

test('build-time constants: literal state fields and constants, not helpers, resources or the clock', () => {
  const { body } = build(page(`
    <sn-resource name="user" src="/api/user"></sn-resource>
    <a href="/a/" data-sn-attr="{'aria-current': here === '/a/' ? 'page' : null, 'data-tooltip': m.mail()}"><span data-sn-text="m.mail()"></span></a>
    <a href="/b/" data-sn-attr="{'aria-current': here === '/b/' ? 'page' : null}">B</a>
    <p data-sn-text="user.name">…</p>
    <p data-sn-text="at">…</p>
    <p data-sn-show="here === '/b/'" data-sn-class="{on: here.length > 1}" data-sn-style="{'--w': 2 + 'px'}">x</p>
    <input type="checkbox" data-sn-model="flag" data-sn-state="{ flag: true }">
    <a data-sn-attr="{href: 'javascript:alert(1)', title: 'ok'}">c</a>
    <p data-sn-text="Math.random()">f</p>
    <template data-sn-if="here"><b data-sn-text="here"></b></template>`), { m: ['mail'] });
  expect(body).toContain('<a href="/a/" data-sn="1" aria-current="page"><span data-sn="2"></span></a>');
  // `here` is never written: what reads only it is in the HTML, and not bound
  expect(body).toContain('<a href="/b/">B</a>');
  expect(body).toContain('<p data-sn="4">…</p>');
  expect(body).toContain('<p data-sn="5">…</p>');
  expect(body).toContain('<p hidden="" class="on" style="--w: 2px">x</p>');
  expect(body).toContain('<input type="checkbox" data-sn="7" checked="">');
  expect(body).toContain('<a data-sn="8" title="ok">c</a>');
  expect(body).toContain('<p data-sn="9">f</p>');
  // a `data-sn-if` over state nothing writes is decided at build time: its branch is page markup
  expect(body).toContain('<b>/a/</b>');
  expect(body).not.toContain('<template');
});

test('the draw module: the page\'s bindings, with only the helpers they call', () => {
  const { draw } = build(page(`
    <sn-resource name="user" src="/api/user"></sn-resource>
    <nav data-sn-state="{ collapsed: false }" data-sn-attr="{'aria-label': m.nav()}">
      <input type="checkbox" data-sn-model="collapsed" data-sn-persist="nav-collapsed">
      <span data-sn-text="m.mail()"></span>
      <span data-sn-text="user.name + m.hello()"></span>
      <span data-sn-text="date(at)"></span>
      <span data-sn-text="fmt(here)"></span>
    </nav>`), { m: ['nav', 'mail', 'hello', 'unused'] }, ['fmt', 'other']);
  // each helper from the module that declares it, only those its bindings call
  expect(draw).toMatch(/^import \{ fmt \} from "\/h\.js";$/m);
  expect(draw).toMatch(/^import \{ hello as m\$hello, mail as m\$mail, nav as m\$nav \} from "\/m\.js";$/m);
  expect(draw).not.toMatch(/\b(other|unused)\b/);
  // the persisted value, read before the bindings that show it
  expect(draw).toContain('PR("nav-collapsed")');
  // (`aria-label` is no URL attribute: written without the browser's URL check)
  expect(draw).toContain('ta(e3, ((m$nav())), "aria-label")');
});

test('built-in formatters: each imported only by a draw module whose bindings call it; an app helper of the same name from its module', () => {
  const html = (body: string) => `<!doctype html><html><head></head><body data-sn-state="{ d: '2026-01-26T00:00:00Z', n: 1234.5 }">${body}</body></html>`;
  const { draw } = build(html('<span data-sn-text="date(d, \'long\')"></span><span data-sn-text="number(n)"></span><span data-sn-text="relative(d)"></span>'));
  expect(draw).toMatch(/^import \{ date, number, relative \} from "@tiaforge-ui\/sinter\/next\/helpers";$/m);
  expect(draw).toContain('date(');
  // none called: none imported
  expect(build(html('<span data-sn-text="relative(d)"></span><span data-sn-text="d"></span>')).draw).not.toMatch(/\b(date|time|datetime|number|bytes)\b/);
  // the app's own `date`: imported from its helpers module, not the runtime's
  const own = build(html('<span data-sn-text="date(d)"></span>'), {}, ['date']).draw;
  expect(own).toMatch(/^import \{ date \} from "\/h\.js";$/m);
  expect(own).not.toContain('next/helpers');
});

test('state at the first frame: persisted values, fields over the clock and the URL, and the branch of a data-sn-if that reads them', () => {
  const { draw, parts } = build(`<!doctype html><html data-sn-state="{ view: 'week' }" data-sn-persist="view"><head></head>
    <body data-sn-state="{ here: '/c/', week: monday($now), q: $url.q }" data-sn-on-dblclick="here = '/d/'">
      <template data-sn-if="view === 'week'"><div data-sn-text="here"></div><template data-sn-for="d in here.split('/')" data-sn-key="d"><i data-sn-text="d"></i></template></template>
      <template data-sn-else><p data-sn-text="week"></p></template>
      <template data-sn-if="q"><p>search</p></template>
    </body></html>`, {}, ['monday']);
  // the persisted state: its stored value over the initial one
  expect(draw).toMatch(/S\(e\d*, 0, PK\(f\d+, "view"\), \$\)/);
  // the state's fields, the clock and the URL's `q` included (the clock handed over: `$now` is the draw's time)
  expect(draw).toContain("($) => ({ here: '/c/', week: monday($.$now), q: $.$url.q })");
  expect(draw).toMatch(/^import \{ monday \} from "\/h\.js";$/m);
  // the `data-sn-else` is its `if`'s `z`: no node of its own; the draw opens the one or the other
  const ifs = parts.ir.roots.flatMap((n) => n.b).filter((b) => b.k === 'if');
  expect(ifs).toHaveLength(2);
  expect(draw).toContain(`A(r[2], () => (($2.$s0.view === 'week')) ? ${ifs[0]!.x} : ${ifs[0]!.z}, $2);`);
  expect(parts.ir.roots[0]!.persist).toBe('view');
});

test('the draw module over resources: an embedded one\'s data, a fetched one\'s status and data (from its early answer)', () => {
  const { draw, head } = build(`<!doctype html><html><head><script type="application/json" data-sn-resource="a">{"name":"Ada"}</script></head>
    <body data-sn-state="{ q: 'x' }">
      <sn-resource name="a" src="/api/a"></sn-resource>
      <sn-resource name="b" src="/api/b"></sn-resource>
      <sn-resource name="c" src="/api/c?q={q}"></sn-resource>
      <p data-sn-text="a.name"></p>
      <p data-sn-text="b.label"></p>
      <p data-sn-text="a.name + b.label"></p>
      <template data-sn-if="$meta.b.loading"><i>loading b</i></template>
      <p data-sn-text="c.title"></p>
      <template data-sn-if="$meta.c.loading"><i>loading c</i></template>
      <p data-sn-text="$url.c ? c.title : a.name"></p>
    </body></html>`);
  // the embedded resource read from its placeholder (`e`), the others requested or taken over
  expect(draw).toMatch(/E\("a", f\d+, \{ e: \d+ \}/);
  expect(draw).toMatch(/E\("b", /);
  expect(draw).toMatch(/\$\d*\.\$r\.a\.name\)/);
  expect(draw).toMatch(/\$\d*\.\$url\.c \? \$\d*\.\$r\.c\.title : \$\d*\.\$r\.a\.name/);
  // `b`'s URL is fixed: the head preloads it
  expect(head.links).toEqual(['<link rel="preload" as="fetch" crossorigin href="/api/b">']);
});

test('a page with nothing to run ships no JavaScript: no draw module', () => {
  expect(build(page('<p data-sn-text="here"></p>')).draw).toBeNull();
});

test('without prerendering the compiler writes nothing ahead', () => {
  const out = nextCompile(page('<p data-sn-text="here"></p>'), { file: '/app/index.html', root: '/app', dev: false, readFile: () => '', helpers: { module: null, names: [], namespaces: {} } });
  expect(out.html).toContain('<p data-sn="1"></p>');
});

test('the head\'s requests: a URL fixed at build time is preloaded; one over state, a helper or another resource is the page code\'s', () => {
  const { head, parts } = build(`<!doctype html><html data-sn-state="{ view: 'week' }" data-sn-persist="view"><head></head>
    <body data-sn-state="{ week: monday($now), q: $url.q, sel: null }">
      <sn-resource name="user" src="/api/user"></sn-resource>
      <sn-resource name="days" src="/api/days?start={week}&q={q}" when="view === 'week'"></sn-resource>
      <sn-resource name="detail" src="/api/x/{sel.id}" when="sel || q"></sn-resource>
      <sn-resource name="closed" src="/api/c/{sel.id}" when="sel"></sn-resource>
      <sn-resource name="dep" src="/api/y?u={user.id}"></sn-resource>
      <sn-resource name="pg" src="/api/p?u={user.id}" paginate="{ numbered: true, size: 10 }" key="id"></sn-resource>
      <sn-resource name="fmt" src="/api/z?d={date($now)}"></sn-resource>
      <p data-sn-text="dep.x"></p>
    </body></html>`, {}, ['monday']);
  // (gen/inline.ts: the head's code requests what reads only `$url`, `location` and the token; a URL over state or a
  // helper loads when the page's code runs)
  expect((parts.prefetch?.res ?? []).map((r) => r.n)).toEqual(['user']);
  expect(head.links).toEqual(['<link rel="preload" as="fetch" crossorigin href="/api/user">']);
  expect(head.early).toEqual([]);
  expect(head.script).toBeNull();
});

test('paginated: a literal `src` is preloaded at its first page, with the query parameters the pager sends for it', () => {
  const { head, parts } = build(`<!doctype html><html data-sn-state="{ box: 'inbox' }" data-sn-persist="box"><head></head>
    <body>
      <sn-resource name="user" src="/api/user"></sn-resource>
      <sn-resource name="mail" src="/api/mail?box={box}" key="id" paginate="{ keyset: {after: $item.id}, size: 50, jump: true, params: { size: 'limit', offset: 'offset', direction: 'dir' }, directions: {first: 'forward', prev: 'backward', next: 'forward', last: 'last'} }" cache></sn-resource>
      <sn-resource name="lit" src="/api/lit?a=1" key="id" paginate="{ keyset: {after: $item.id}, size: 10 }"></sn-resource>
      <sn-resource name="dep" src="/api/dep?u={user.id}" key="id" paginate="{ keyset: {after: $item.id}, size: 10 }"></sn-resource>
      <ul><template data-sn-for="x in mail"><li data-sn-text="x.id"></li></template></ul>
      <ul><template data-sn-for="x in lit"><li data-sn-text="x.id"></li></template></ul>
      <ul><template data-sn-for="x in dep"><li data-sn-text="x.id"></li></template></ul>
    </body></html>`);
  expect(head.links).toEqual(['<link rel="preload" as="fetch" crossorigin href="/api/user">', '<link rel="preload" as="fetch" crossorigin href="/api/lit?a=1&#38;limit=10&#38;direction=first">']);
  expect(parts.prefetch?.res.find((r) => r.n === 'lit')).toMatchObject({ q: { limit: '10', direction: 'first' }, p: 1 });
  // the parameters are added as the runtime adds them (`withParams`)
  expect(parts.prefetch?.uses).toEqual(['withParams']);
});

test('preconnect: every origin a literal resource or stream `src` names gets one `<link rel="preconnect" crossorigin>` (anonymous, as the runtime connects); such a `src` is no preload', () => {
  const { head } = build(page(`
    <sn-resource name="user" src="https://api.example.com/api/user"></sn-resource>
    <sn-resource name="tags" src="https://api.example.com/api/tags?x={here}"></sn-resource>
    <sn-resource name="local" src="/api/local"></sn-resource>
    <sn-sync src="https://events.example.com/stream"><sn-event name="e" resource="local" op="refresh"></sn-event></sn-sync>`));
  expect(head.links.filter((l) => l.includes('preconnect'))).toEqual([
    '<link rel="preconnect" href="https://api.example.com" crossorigin>',
    '<link rel="preconnect" href="https://events.example.com" crossorigin>',
  ]);
  expect(head.links.some((l) => l.includes('api.example.com/api'))).toBe(false);
});

test('the draw module\'s attributes: the URL check only where the expression does not fix the scheme (persisted state)', () => {
  // (emit-draw.ts `safeStart`, tested in test/next/gen/draw.test.ts)
  const { draw } = build(`<!doctype html><html><head></head><body data-sn-state="{ to: 'a' }" data-sn-persist="nav"><a data-sn-attr="{href: '/x/' + to, title: to}">a</a><img data-sn-attr="{src: to}" alt=""></body></html>`);
  // (`ta` writes the attribute, `tu` checks its scheme first; `X(writer, …)` or a direct call)
  expect(draw).toMatch(/\bta\([^\n]*'\/x\/' \+ [^\n]*"href"\)/);
  expect(draw).not.toMatch(/\btu\b[^\n]*"href"/);
  expect(draw).toMatch(/\bta\b[^\n]*"title"\)/);
  expect(draw).toMatch(/\btu\b[^\n]*"src"\)/);
});

test('a content namespace in the page\'s one language: a binding that calls m over constants is written into the HTML', () => {
  const html = page(`<div data-sn-state="{ who: 'Ada' }"><h1 data-sn-text="m.title()"></h1><p data-sn-text="m.hello({ name: who })"></p><a data-sn-attr="{title: m.title()}">x</a><p data-sn-text="m.gone()"></p></div>`);
  const opts: CompileOptions = {
    file: '/app/index.html', root: '/app', dev: false, readFile: () => '', moduleSrc: '/page.js', prerender: true,
    helpers: { module: null, names: [], namespaces: { m: { module: 'sinter:content/m', members: ['title', 'hello', 'gone'] } } },
    contentNs: { m: { entries: { title: 'People', hello: 'Hello {name}' }, format: null } }, locale: { name: 'en', urls: null, base: '/', prefix: false },
  };
  const out = nextCompile(html, opts);
  const body = out.html.slice(out.html.indexOf('<body'));
  expect(body).toContain('People</h1>');
  expect(body).toContain('Hello Ada</p>');
  expect(body).toContain('title="People"');
  expect(body).not.toContain('data-sn-m');
  // an unknown key: left to the browser
  expect(body).toMatch(/<p data-sn="\d+"><\/p><\/div>/);
});

test('array parameters: the draw module reads a list parameter as a list', () => {
  const one = build(page('<input data-sn-model="$url.q"><p data-sn-text="$url.q"></p>')).draw!;
  const list = build(page('<select multiple data-sn-model="$url.t"><option>a</option></select><p data-sn-text="$url.t.join()"></p>')).draw!;
  expect(one).toContain('q: g("q")');
  expect(list).toContain('t: q.getAll("t")');
});

test('OpenAPI `security` decides preloads and early requests: public and cookie operations are preloaded even with request middleware; a token one is not requested early', () => {
  // the benchmark's sign-in: a preload's response goes to the page's request whatever headers middleware adds
  const json = { content: { 'application/json': { schema: { type: 'object' } } } };
  const get = (security?: unknown[]) => ({ get: { ...(security ? { security } : {}), responses: { '200': { description: 'ok', ...json } } } });
  const doc = {
    openapi: '3.0.3',
    components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' }, session: { type: 'apiKey', in: 'cookie', name: 'sid' } } },
    paths: { '/api/tags': get([]), '/api/me': get([{ bearer: [] }]), '/api/cart': get([{ session: [] }]), '/api/feed': get([{ bearer: [] }, {}]), '/api/plain': get(), '/api/search': get([{ bearer: [] }]) },
  };
  const html = `<!doctype html><html><head></head><body data-sn-state="{ q: $url.q }">
    ${['tags', 'me', 'cart', 'feed', 'plain'].map((n) => `<sn-resource name="${n}" src="/api/${n}" type="any"></sn-resource><p data-sn-text="${n}"></p>`).join('\n')}
    <sn-resource name="search" src="/api/search?q={q}" type="any"></sn-resource><p data-sn-text="search"></p>
  </body></html>`;
  const opts = (changesRequests: boolean): CompileOptions => ({ file: '/app/index.html', root: '/app', dev: false, readFile: () => '', moduleSrc: '/page.js', helpers: { module: null, names: [], namespaces: {} }, prerender: true, openapi: [{ file: '/app/openapi.json', doc }], changesRequests });
  const head = (o: CompileOptions) => nextCode(html, o, { split: true, draw: true, shareT: true, early: {} }).page.early!;
  const preloaded = (o: CompileOptions) => head(o).links.flatMap((l) => /rel="preload" as="fetch" crossorigin href="\/api\/(\w+)"/.exec(l)?.[1] ?? []).sort();
  const early = (o: CompileOptions) => head(o).early.slice().sort();
  // with middleware: public (`[]`) and cookie operations keep their preload; an undeclared one is not requested early
  // (the middleware may add a token: an early request would only be sent again), nor is a token one or a token search,
  // nor one whose token is optional (`[{ bearer: [] }, {}]`): a preload carries no token, and the browser would hand its
  // anonymous answer to the signed-in visitor's request
  expect(preloaded(opts(true))).toEqual(['cart', 'tags']);
  expect(early(opts(true))).toEqual([]);
  // without middleware: a token operation still has no early request (it would be refused)
  expect(preloaded(opts(false))).toEqual(['cart', 'feed', 'plain', 'tags']);
  expect(early(opts(false))).toEqual([]);
});

test('the draw module imports the key guard only where a function it runs has a computed key', () => {
  const plain = `<!doctype html><html><head></head><body data-sn-state="{ tab: 'a', names: { a: 'A' } }" data-sn-persist="ui"><p data-sn-text="tab"></p></body></html>`;
  expect(build(plain).draw).not.toContain('$k');
  const keyed = build(plain.replace('data-sn-text="tab"', 'data-sn-text="names[tab]"')).draw!;
  expect(keyed).toMatch(/^import \{[^}]*\$k[^}]*\} from "@tiaforge-ui\/sinter\/next\/helpers";$/m);
  expect(keyed).toContain('$k(');
});
