// First paint at compile time: build-time constants written into the HTML, and what the early
// chunk renders.
import { expect, test } from 'vitest';
import { compileParts } from '../../src/compiler/passes.js';
import { compile, type CompileOptions } from '../../src/compiler/index.js';
import { PRELOAD_MEDIA } from '../../src/compiler/bindings.js';

const page = (body: string, head = '') => `<!doctype html><html><head>${head}</head><body data-sn-state="{ here: '/a/', at: $now }">${body}</body></html>`;

function build(html: string, helpers: Record<string, string[]> = {}, names: string[] = [], early: CompileOptions['early'] = { module: null }) {
  const namespaces: CompileOptions['helpers']['namespaces'] = {};
  for (const [ns, members] of Object.entries(helpers)) namespaces[ns] = { module: `/${ns}.js`, members };
  const opts: CompileOptions = { file: '/app/index.html', root: '/app', dev: false, readFile: () => '', moduleSrc: '/page.js', helpers: { module: '/h.js', names, namespaces }, prerender: true, early };
  const out = compile(html, opts);
  expect(out.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  // the compiler's early IR, which the early module renders from compiled code (early-render.ts)
  const ir = compileParts(html, opts).early?.ir as any;
  return { html: out.html, body: out.html.slice(out.html.indexOf('<body')), early: out.early, ir };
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

test('the early module: the app\'s early module first, then the bindings that need no data, with only the helpers they call', () => {
  const { early, html } = build(page(`
    <sn-resource name="user" src="/api/user"></sn-resource>
    <nav data-sn-state="{ collapsed: false }" data-sn-attr="{'aria-label': m.nav()}">
      <input type="checkbox" data-sn-model="collapsed" data-sn-persist="nav-collapsed">
      <span data-sn-text="m.mail()"></span>
      <span data-sn-text="user.name + m.hello()"></span>
      <span data-sn-text="date(at)"></span>
      <span data-sn-text="fmt(here)"></span>
    </nav>`), { m: ['nav', 'mail', 'hello', 'unused'] }, ['fmt', 'other'], { module: '/src/sinter.early.ts', src: '/@sinter/early/index.html.js' });
  // the early runtime's parts the compiled renderer calls: the writers of the kinds it has, nothing else
  // (`aria-label` is no URL attribute: written without the browser's URL check)
  expect(early).toMatch(/^import "\/src\/sinter\.early\.ts";\nimport \{ run, byId, model, pm, set, st, text, w \} from '@tiaforge-ui\/sinter\/runtime\/early';\nimport \{ fmt \} from "\/h\.js";\nimport \{ nav as m\$nav, mail as m\$mail \} from "\/m\.js";\n/);
  expect(early).not.toContain('hello');
  expect(early).not.toContain('user.name');
  expect(early).not.toContain('date(');
  // started by the early runtime: it renders once the document is parsed, and tells the page module
  expect(early).toContain('const page = () => {');
  // nothing to wait for (no early request, no messages): rendered in one step
  expect(early!.endsWith('run(page);\n')).toBe(true);
  // the early chunk loads render-blocking before the page module
  expect(html).toContain('<script type="module" src="/@sinter/early/index.html.js" blocking="render"></script><script type="module" src="/page.js"></script>');
});

test('built-in formatters: early, each imported only by an early file whose bindings call it; `relative` (the clock) and an app helper of the same name as before', () => {
  const html = (body: string) => `<!doctype html><html><head></head><body data-sn-state="{ d: '2026-01-26T00:00:00Z', n: 1234.5 }">${body}</body></html>`;
  const { early } = build(html('<span data-sn-text="date(d, \'long\')"></span><span data-sn-text="number(n)"></span><span data-sn-text="relative(d)"></span>'));
  expect(early).toMatch(/^import \{ run, byId, st, text, w \} from '@tiaforge-ui\/sinter\/runtime\/early';\nimport \{ date, number \} from '@tiaforge-ui\/sinter\/runtime';\n/);
  expect(early).toContain('date(');
  expect(early).not.toContain('relative(');
  // none called early: none imported
  expect(build(html('<span data-sn-text="relative(d)"></span><span data-sn-text="d"></span>')).early ?? '').not.toMatch(/\b(date|time|datetime|number|bytes)\b/);
  // the app's own `date`: imported from its helpers module, not the early module
  expect(build(html('<span data-sn-text="date(d)"></span>'), {}, ['date']).early).toMatch(/import \{ run, byId, st, text, w \} from '@tiaforge-ui\/sinter\/runtime\/early';\nimport \{ date \} from "\/h\.js";/);
});

test('early state: fields that need no data, persisted values, and the branch of a data-sn-if that reads them', () => {
  const { early, ir } = build(`<!doctype html><html data-sn-state="{ view: 'week' }" data-sn-persist="view"><head></head>
    <body data-sn-state="{ here: '/c/', week: monday($now), q: $url.q }" data-sn-on-dblclick="here = '/d/'">
      <template data-sn-if="view === 'week'"><div data-sn-text="here"></div><template data-sn-for="d in here.split('/')" data-sn-key="d"><i data-sn-text="d"></i></template></template>
      <template data-sn-else><p data-sn-text="week"></p></template>
      <template data-sn-if="q"><p>search</p></template>
    </body></html>`, {}, ['monday']);
  // state: `here` and the URL's `q` are known before data (the clock is not)
  expect(early).toContain('($) => ({ "here": (\'/c/\'), "q": ($.$url.q) })');
  expect(early).toContain('($) => ({ "view": (\'week\') })');
  // the `data-sn-else` is its `if`'s `z`: no node of its own
  expect(ir.roots.map((n: { tag: string; b: Array<{ k: string }> }) => [n.tag, n.b.map((b) => b.k)])).toEqual([['html', []], ['body', []], ['#', ['if']], ['#', ['if']]]);
  expect(ir.roots[2].b[0].z).toBe(2);
  expect(ir.roots[0].persist).toBe('view');
  // the if branch: its `here` text, not the row template inside it; the else branch: `week` is not known
  expect(ir.templates[0].nodes.map((n: { tag: string; path: number[] }) => [n.tag, n.path])).toEqual([['div', [0]]]);
  expect(ir.templates[2].nodes).toEqual([]);
  expect(early).not.toContain('monday');
  // compiled: the persisted state, the branch with its one text binding, no renderer for the empty else branch
  expect(early).toContain('s[0] = sp($, f[3], 0, "view");');
  // a node that opens no state has its ancestor's scope (no slot of its own): the template reads `$s1`'s
  expect(early).toContain('s[1] = st(s[0], f[4], 1); return s;');
  // each template it renders is written once into the table, the anchor's call names it
  expect(early).toContain('const B = []; B[0] = (ns, b) => { const n = [at(ns, [0], "div")]; w(n[0], f[1], b, text); };');
  expect(early).toContain('w(n[2], f[0], s[1], (t, v) => iff(t, v, 0, 2, B[0], 0, s[1]));');
  expect(early).toContain("import { run, at, byId, iff, sp, st, text, w } from '@tiaforge-ui/sinter/runtime/early';");
});

test('early bindings over resources, per resource: an embedded one\'s data, a fetched one\'s status, nothing of a fetched one\'s data', () => {
  const { early, ir } = build(`<!doctype html><html><head><script type="application/json" data-sn-resource="a">{"name":"Ada"}</script></head>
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
  // the embedded resource's data, and the fetched predictable one's status (written in: loading at mount)
  expect(early).toContain('$.$r.a.name');
  expect(ir.emb).toEqual({ a: expect.objectContaining({ select: null }) });
  // and a binding that reads a fetched one's data in one branch only: it paints early when the URL picks the other
  expect(ir.roots.flatMap((n: { b: Array<{ k: string }> }) => n.b.map((b) => b.k))).toEqual(['text', 'if', 'text']);
  expect(early).toContain('$.$url.c ? $.$r.c.title : $.$r.a.name');
  // not what reads a fetched one's data on every path, also beside embedded data (it would throw early: b's data is
  // null at mount, c's is not there); not the status of one whose URL reads state
  expect(early).not.toContain('label');
  expect(early).not.toContain('$meta');
});

test('no early module when nothing runs early and the app has no early module', () => {
  expect(build(page('<sn-resource name="u" src="/api/u?d={date(at)}"></sn-resource><p data-sn-text="u.x"></p>')).early).toBeNull();
  // the app's early module, on a page that has something to run (later, not early)
  expect(build(page('<sn-resource name="u" src="/api/u?d={date(at)}"></sn-resource><p data-sn-text="u.x"></p>'), {}, [], { module: '/src/sinter.early.ts' }).early).toBe('import "/src/sinter.early.ts";\nimport { start } from \'@tiaforge-ui/sinter/runtime/early\';\n\nstart(null);\n');
  // a page with nothing to run ships no JavaScript: not the app's early module either
  expect(build(page('<p data-sn-text="here"></p>'), {}, [], { module: '/src/sinter.early.ts' }).early).toBeNull();
});

test('without the options the compiler writes nothing ahead and makes no early module', () => {
  const out = compile(page('<p data-sn-text="here"></p>'), { file: '/app/index.html', root: '/app', dev: false, readFile: () => '', helpers: { module: null, names: [], namespaces: {} } });
  expect(out.html).toContain('<p data-sn="1"></p>');
  expect(out.early).toBeUndefined();
});

test('early requests: resources whose URL reads only what is known early (state, persisted values, $now, $url, helpers); a URL fixed at build time is preloaded from the HTML', () => {
  const { early, html, ir } = build(`<!doctype html><html data-sn-state="{ view: 'week' }" data-sn-persist="view"><head></head>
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
  // not: one that reads another resource (paginated or not), one that calls a built-in formatter, one whose `when` the
  // state's initial values make false (`closed`: the early script would not send it; `detail`'s also reads the URL)
  expect(ir.res.map((r: { src: string[] }) => r.src[0])).toEqual(['/api/days?start=', '/api/x/']);
  // `user` is fixed at build time: a preload link in the head, first, and not requested again by the early file
  expect(html).toMatch(/<head><link rel="preload" as="fetch" crossorigin="" href="\/api\/user" media="[^"]*"><script/);
  expect(html.match(/rel="preload"/g)).toHaveLength(1);
  expect(ir.res[0]).toMatchObject({ src: ['/api/days?start=', expect.any(Number), '&q=', expect.any(Number)], when: expect.any(Number), scope: 1 });
  // the fields a request reads, the clock and the URL included (no binding shows them early)
  expect(early).toContain('"week": (monday($.$now))');
  expect(early).toContain('"q": ($.$url.q)');
  expect(early).toContain('import { monday } from "/h.js";');
  // the request machinery only on a page with early requests
  expect(early).toContain("import { start, $hq, $hv, sp, st, requests } from '@tiaforge-ui/sinter/runtime/early';");
  // the requests read the root scopes the compiled `scopes` makes; there is nothing to render
  expect(early).toContain('render: () => {}');
  // each request compiled: its `when`, then its URL as the page module makes it (a whole query value through `$hq`)
  expect(early).toContain('req: (q, n, b) => { q(() => f[2](n[1]) && "/api/days" + $hq([["start", f[0](n[1])], ["q", f[1](n[1])]]), 0, 0, 1); q(() => f[4](n[1]) && "/api/x/" + $hv(f[3](n[1])), 0, 0, 1); }');
  expect(early!.endsWith('start(page, requests());\n')).toBe(true);
});

test('early requests, paginated: the first page, with the query parameters the pager sends for it (page size, the `first` direction value, the page number in offset mode, no cursor); a literal `src` is preloaded at its first page', () => {
  const { early, html, ir } = build(`<!doctype html><html data-sn-state="{ box: 'inbox' }" data-sn-persist="box"><head></head>
    <body>
      <sn-resource name="user" src="/api/user"></sn-resource>
      <sn-resource name="mail" src="/api/mail?box={box}" key="id" paginate="{ keyset: {after: $item.id}, size: 50, jump: true, params: { size: 'limit', offset: 'offset', direction: 'dir' }, directions: {first: 'forward', prev: 'backward', next: 'forward', last: 'last'} }" cache></sn-resource>
      <sn-resource name="pages" src="/api/pages?box={box}" key="id" paginate="{ numbered: true, size: 20, params: { size: 'n', page: 'p' } }"></sn-resource>
      <sn-resource name="more" src="/api/more?box={box}#x" key="id" paginate="{ append: {after: $item.id}, size: 5 }"></sn-resource>
      <sn-resource name="lit" src="/api/lit?a=1" key="id" paginate="{ keyset: {after: $item.id}, size: 10 }"></sn-resource>
      <sn-resource name="dep" src="/api/dep?u={user.id}" key="id" paginate="{ keyset: {after: $item.id}, size: 10 }"></sn-resource>
      <ul><template data-sn-for="x in mail"><li data-sn-text="x.id"></li></template></ul>
      <ul><template data-sn-for="x in pages"><li data-sn-text="x.id"></li></template></ul>
      <ul><template data-sn-for="x in more"><li data-sn-text="x.id"></li></template></ul>
      <ul><template data-sn-for="x in lit"><li data-sn-text="x.id"></li></template></ul>
      <ul><template data-sn-for="x in dep"><li data-sn-text="x.id"></li></template></ul>
    </body></html>`);
  // not `dep` (it reads another resource), not `lit` (preloaded from the HTML)
  expect(ir.res.map((r: { src: string[]; q: unknown }) => [r.src[0], r.q])).toEqual([
    ['/api/mail?box=', { limit: '50', dir: 'forward' }],
    ['/api/pages?box=', { p: '1', n: '20' }],
    ['/api/more?box=', { limit: '5', direction: 'first' }],
  ]);
  expect(html).toContain(`<link rel="preload" as="fetch" crossorigin="" href="/api/lit?a=1&amp;limit=10&amp;direction=first" media="${PRELOAD_MEDIA}">`);
  expect(html.match(/rel="preload"/g)).toHaveLength(2);
  // the parameters are added as the runtime adds them; only a page with such a request imports that
  expect(early).toContain("import { start, $hq, $rq, sp, withParams, requests } from '@tiaforge-ui/sinter/runtime/early';");
  // a query of whole values: with the parameters, one list
  expect(early).toContain('q(() => $rq("/api/mail", [["box", f[0](n[0])], ["limit", "50"], ["dir", "forward"]]));');
  // a template with a fragment (or a query that is no list of values): the parameters merged into it (`withParams`)
  expect(early).toContain('q(() => withParams("/api/more" + $hq([["box", f[0](n[0])]]) + "#x", { "limit": "5", "direction": "first" }));');
  expect(early!.endsWith('start(page, requests());\n')).toBe(true);
});

test('preconnect: every origin a literal resource or stream `src` names gets one `<link rel="preconnect" crossorigin>` (anonymous, as the runtime connects), before the preloads; such a `src` is no preload', () => {
  const { html } = build(page(`
    <sn-resource name="user" src="https://api.example.com/api/user"></sn-resource>
    <sn-resource name="tags" src="https://api.example.com/api/tags?x={here}"></sn-resource>
    <sn-resource name="local" src="/api/local"></sn-resource>
    <sn-sync src="https://events.example.com/stream"><sn-event name="e" resource="local" op="refresh"></sn-event></sn-sync>`));
  const head = html.slice(0, html.indexOf('<body'));
  expect(head.match(/<link rel="preconnect" href="([^"]+)" crossorigin="">/g)).toEqual([
    '<link rel="preconnect" href="https://api.example.com" crossorigin="">',
    '<link rel="preconnect" href="https://events.example.com" crossorigin="">',
  ]);
  expect(head.match(/rel="preload"/g)).toHaveLength(1);
  expect(head.indexOf('rel="preconnect"')).toBeLessThan(head.indexOf('rel="preload"'));
  // off with first paint
  const plain = compile(page('<sn-resource name="u" src="https://api.example.com/u"></sn-resource>'), { file: '/app/index.html', root: '/app', dev: false, readFile: () => '', helpers: { module: null, names: [], namespaces: {} } });
  expect(plain.html).not.toContain('preconnect');
});

test('early attributes: the URL check only where the expression does not fix the scheme', async () => {
  const { fixedScheme } = await import('../../src/compiler/early-render.js');
  for (const ok of [`($) => ('/article/' + $.a.slug)`, '($) => (`/p/${$.u}`)', `($) => ($.x ? '#top' : null)`, `($) => ($.on && '?q=' + $.q)`, `($) => ('https://cdn.example/' + $.f)`, `($) => ('./x' + $.y || '/home')`, `($) => ('.\\\\' + $.y)`, `($) => ('/a' + $.y)`,
    // a link's URL template: its start checked at build time, its values encoded (a `/` in one is `%2F`)
    `($) => ($href(["/", 0], [($.u)]))`, `($) => ($href(["?page=", 0], [($.n)]))`, `($) => ("/" + $hv(($.u)) + "/x")`])
    expect(fixedScheme(ok), ok).toBe(true);
  // a lone leading `/` does not count: `'/' + '/evil.com'` and `'/' + '\\evil.com'` are `//evil.com`, another origin
  for (const no of [`($) => ('/' + $.u)`, '($) => (`/${$.u}`)', `($) => ('/\\\\' + $.u)`, `($) => ('//' + $.u)`, `($) => ('/\t' + $.u)`, `($) => ($.x ? '/' + $.y : null)`, `($) => ('/' + hv($.u))`])
    expect(fixedScheme(no), no).toBe(false);
  for (const no of [`($) => ($.a.url)`, `($) => (avatar($.a.image))`, `($) => ('' + $.u)`, '($) => (`${$.u}/x`)', `($) => ($.x ? '/a' : $.y)`, `($) => ('java' + 'script:x')`, `($) => ($.u + '/x')`])
    expect(fixedScheme(no), no).toBe(false);
  // persisted state: rendered early, not written into the HTML at build time
  const { early } = build(`<!doctype html><html><head></head><body data-sn-state="{ to: 'a' }" data-sn-persist="nav"><a data-sn-attr="{href: '/x/' + to, title: to}">a</a><img data-sn-attr="{src: to}" alt=""></body></html>`);
  expect(early).toContain('set, "href"');
  expect(early).toContain('set, "title"');
  expect(early).toContain('attr, "src"');
  // a link's URL template needs no check either: its start is literal, its values encoded
  const tpl = build(`<!doctype html><html><head></head><body data-sn-state="{ to: 'a' }" data-sn-persist="nav"><a data-sn-href="/{to}">a</a></body></html>`).early;
  expect(tpl).toContain('set, "href"');
});

test('a content namespace in the page\'s one language: a binding that calls m over constants is written into the HTML', () => {
  const html = page(`<div data-sn-state="{ who: 'Ada' }"><h1 data-sn-text="m.title()"></h1><p data-sn-text="m.hello({ name: who })"></p><a data-sn-attr="{title: m.title()}">x</a><p data-sn-text="m.gone()"></p></div>`);
  const opts: CompileOptions = {
    file: '/app/index.html', root: '/app', dev: false, readFile: () => '', moduleSrc: '/page.js', prerender: true, early: { module: null },
    helpers: { module: null, names: [], namespaces: { m: { module: 'sinter:content/m', members: ['title', 'hello', 'gone'] } } },
    contentNs: { m: { entries: { title: 'People', hello: 'Hello {name}' }, format: null } }, locale: { name: 'en', urls: null, base: '/', prefix: false },
  };
  const out = compile(html, opts);
  const body = out.html.slice(out.html.indexOf('<body'));
  expect(body).toContain('People</h1>');
  expect(body).toContain('Hello Ada</p>');
  expect(body).toContain('title="People"');
  expect(body).not.toContain('data-sn-m');
  // an unknown key: left to the browser
  expect(body).toMatch(/<p data-sn="\d+"><\/p><\/div>/);
});

test('array parameters: only a page that has them passes `lists` to its early file (and carries it)', () => {
  const o: CompileOptions = { file: '/app/index.html', root: '/app', dev: false, readFile: () => '', moduleSrc: '/page.js', prerender: true, early: { module: null }, helpers: { module: null, names: [], namespaces: {} } };
  const one = compile(page('<input data-sn-model="$url.q"><p data-sn-text="$url.q"></p>'), o).early ?? '';
  const list = compile(page('<select multiple data-sn-model="$url.t"><option>a</option></select><p data-sn-text="$url.t.join()"></p>'), o).early ?? '';
  expect(one).toContain('$url');
  expect(one).not.toMatch(/\blists\b/);
  expect(list).toMatch(/\blists\b/);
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
  const opts = (changesRequests: boolean): CompileOptions => ({ file: '/app/index.html', root: '/app', dev: false, readFile: () => '', moduleSrc: '/page.js', helpers: { module: null, names: [], namespaces: {} }, prerender: true, early: { module: null }, openapi: [{ file: '/app/openapi.json', doc }], changesRequests });
  const preloaded = (o: CompileOptions) => [...compile(html, o).html.matchAll(/rel="preload" as="fetch" crossorigin="" href="\/api\/(\w+)"/g)].map((m) => m[1]).sort();
  const early = (o: CompileOptions) => ((compileParts(html, o).early?.ir as any)?.res ?? []).map((r: { src: string[] }) => r.src[0]).sort();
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

test('the early file imports the key guard only where an early function has a computed key; a page says which parts of the early runtime it uses', () => {
  const imports = (html: string) => /import \{([^}]*)\} from '@tiaforge-ui\/sinter\/runtime\/early'/.exec(build(html).early!)![1]!.split(',').map((x) => x.trim());
  const plain = `<!doctype html><html><head></head><body data-sn-state="{ tab: 'a', names: { a: 'A' } }" data-sn-persist="ui"><p data-sn-text="tab"></p></body></html>`;
  expect(imports(plain)).toEqual(['run', 'byId', 'sp', 'text', 'w']);
  const keyed = plain.replace('data-sn-text="tab"', 'data-sn-text="names[tab]"');
  expect(build(keyed).early).toContain('$k(');
  expect(imports(keyed)).toEqual(['run', '$k', 'byId', 'sp', 'text', 'w']);
  // embedded data: the reader (src/runtime/early-flags.ts), which a build keeps in the head script when a page uses it
  const embedded = `<!doctype html><html><head><script type="application/json" data-sn-resource="a">{"name":"Ada"}</script></head><body><sn-resource name="a" src="/api/a"></sn-resource><p data-sn-text="a.name"></p></body></html>`;
  const opts: CompileOptions = { file: '/app/index.html', root: '/app', dev: false, readFile: () => '', moduleSrc: '/page.js', helpers: { module: '/h.js', names: [], namespaces: {} }, prerender: true, early: { module: null } };
  expect(compile(embedded, opts).earlyRuntime).toEqual(['EMBEDDED']);
  expect(compile(plain, opts).earlyRuntime).toEqual([]);
});
