// Pages the generator's tests compile (test/next/gen/*.test.ts): the compiler's golden fixtures
// (test/compiler/golden) and small pages in the style of main's behaviour tests, each picked for what the
// generator emits for it (roots, value writers, branches, choices, lists, lets, state, components, text runs,
// foreign content, resources). Compiled as `render()` compiles a page (`prerender: true`): a handler writes every state field
// that must stay a binding, so no branch is decided and no list unrolled at build time.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compileParts, type CompileOptions, type CompiledParts, type HelperManifest } from '../../../src/compiler/index.js';
import type { OpenApiSpec } from '../../../src/compiler/openapi.js';
import { resolveApis, type ApiOptions, type ApisDef } from '../../../src/compiler/apis.js';
import { compactIR } from '../../../src/ir.js';

const golden = resolve(__dirname, '../../compiler/golden');

export interface Fixture {
  html: string;
  /** component files by name (`src/components/<name>.html`) */
  components?: Record<string, string>;
  /** the app's helpers manifest (default: none) */
  helpers?: HelperManifest;
  /** the app's actions manifest (`<sn-resource call>`) */
  actions?: HelperManifest;
  /** `sinter({ apis })` as an app writes it */
  apis?: Record<string, ApiOptions>;
  /** files a `file:` resource reads, by their path from the root (`/data/x.json`) */
  files?: Record<string, string>;
}

/** a handler that writes `fields`: they stay bindings (nothing is a build-time constant) */
const W = (fields: string) => `<button id="w" data-sn-on-click="${fields}">w</button>`;
const page = (body: string) => `<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`;

const GOLDEN_COMPONENTS: Record<string, string> = {
  'article-card': `<template data-sn-props="{ article: { slug: string; title: string }; compact?: boolean }" data-sn-emits="{ select: string }">
  <article data-sn-class="{ compact }">
    <h2 tabindex="0" data-sn-text="article.title" data-sn-on-click="emit('select', article.slug)"></h2>
    <slot name="meta"></slot>
    <ul><template data-sn-for="a in [1, 2]" data-sn-key="a"><li data-sn-text="article.slug + a"></li></template></ul>
  </article>
</template>`,
  'rating-input': `<template data-sn-props="{ value: string | null }" data-sn-emits="{ change: string }">
  <button data-sn-on-click="emit('change', 'x')" data-sn-text="value ?? '-'"></button>
</template>`,
};

export const FIXTURES: Record<string, Fixture> = {
  // nothing bound: the page has no module
  static: { html: page('<main><h1>Hello</h1><p>A static page.</p></main>') },
  // one text binding over state
  text: { html: page(`<main data-sn-state="{ name: 'Ada' }">${W("name = 'Grace'")}<p data-sn-text="'Hello, ' + name"></p></main>`) },
  // every value writer on page roots
  values: {
    html: page(`<main data-sn-state="{ n: 1, t: 'x', on: false }">${W("n++; t = 'y'; on = !on")}
  <span data-sn-text="n" data-sn-class="{ big: n > 3, odd: n % 2 }" data-sn-attr="{ title: t, 'aria-busy': on }"></span>
  <p data-sn-show="on" data-sn-style="{ color: on ? 'red' : 'blue', width: n + 'px' }">shown</p>
  <input data-sn-attr="{ value: t }"><my-el data-sn-with="{ big: n }"></my-el>
</main>`),
  },
  // if / else at the page level and inside a branch
  branches: {
    html: page(`<main data-sn-state="{ on: true, deep: false, n: 0 }">${W('on = !on; deep = !deep; n++')}
  <template data-sn-if="on"><section><b data-sn-text="n"></b><template data-sn-if="deep"><i data-sn-text="'deep ' + n"></i></template></section></template>
  <template data-sn-else><p>off</p></template>
</main>`),
  },
  // keyed lists: an index, a nested list, state and a branch in a row
  lists: {
    html: page(`<main data-sn-state="{ xs: [{ id: 1, t: 'a', tags: ['x'] }], sel: 0 }">${W('xs = []; sel++')}
  <ul><template data-sn-for="(x, i) in xs" data-sn-key="x.id"><li data-sn-class="{ on: x.id == sel }"><span data-sn-text="i + ': ' + x.t"></span>
    <template data-sn-for="g in x.tags" data-sn-key="g"><em data-sn-text="g"></em></template>
    <div data-sn-state="{ open: false }"><button data-sn-on-click="open = !open">t</button><template data-sn-if="open"><p data-sn-text="x.t + sel"></p></template></div>
  </li></template></ul>
</main>`),
  },
  // lets (compiled into the expressions that read them), nested state scopes
  lets: {
    html: page(`<main data-sn-state="{ a: 2 }" data-sn-let="{ dbl: a * 2 }">${W('a++')}
  <p data-sn-text="dbl"></p>
  <section data-sn-state="{ b: 1 }" data-sn-let="{ sum: dbl + b }"><button data-sn-on-click="b++">b</button><em data-sn-text="sum"></em></section>
</main>`),
  },
  // a list of row code (task 1.21: a simple template, class / text / attr / show values) and one on the generic path
  // (a branch in its rows); `cs` and `sel` written by their own buttons
  rows: {
    html: page(`<main data-sn-state="{ cs: [{ id: 1, name: 'Ada', mail: 'ada@x.org' }], sel: 0 }"><button id="cs" data-sn-on-click="cs = []">c</button><button id="sel" data-sn-on-click="sel = 2">s</button>
  <ul id="rc"><template data-sn-for="c in cs" data-sn-key="c.id"><li data-sn-class="{ on: c.id == sel }"><b data-sn-text="c.name"></b> <a data-sn-attr="{ href: 'mailto:' + c.mail }" data-sn-text="c.mail" data-sn-show="c.mail"></a></li></template></ul>
  <ol id="gen"><template data-sn-for="c in cs" data-sn-key="c.id"><li data-sn-class="{ on: c.id == sel }"><b data-sn-text="c.name"></b><template data-sn-if="c.id == sel"><i>selected</i></template></li></template></ol>
</main>`),
  },
  // a choice: `<sn-component use>` over components
  choice: {
    html: page(`<div data-sn-state="{ bs: [{ id: 1, type: 'a' }] }">${W('bs = []')}<template data-sn-for="b in bs" data-sn-key="b.id"><sn-component use="\`\${b.type}-block\`" data-sn-with="{ block: b }"></sn-component></template></div>`),
    components: Object.fromEntries(['a', 'b'].map((k) => [`${k}-block`, `<template data-sn-props="{ block: { id: number; type: string } }"><p class="${k}" data-sn-text="block.id"></p></template>`])),
  },
  // a text run (`<template data-sn-text>`) and rows in foreign content
  runs: {
    html: page(`<main data-sn-state="{ ps: [{ x: 1, l: 'a' }], v: 'v' }">${W("ps = []; v = 'w'")}
  <p>Value: <template data-sn-text="v"></template>.</p>
  <template data-sn-for="p in ps" data-sn-key="p.x"><template data-sn-text="p.l"></template></template>
  <template data-sn-if="v == 'v'"><template data-sn-text="v + '!'"></template></template>
  <svg viewBox="0 0 10 10"><template data-sn-for="p in ps" data-sn-key="p.x"><circle r="1" data-sn-attr="{ cx: p.x }"></circle></template></svg>
</main>`),
  },
  // app helpers (imported from where they are declared), a built-in one, and a value that reads `$el`
  helpers: {
    html: page(`<main data-sn-state="{ n: 1, d: '2026-01-02' }">${W("n++; d = '2026-02-03'")}
  <p data-sn-text="fmt(n) + ' ' + math.twice(n)" data-sn-attr="{ title: $el.tagName + n }"></p>
  <time data-sn-text="date(d)"></time>
  <p data-sn-text="fmt('constant')"></p>
</main>`),
    helpers: { module: '/src/helpers.ts', names: ['fmt'], from: { fmt: { module: '/src/lib/fmt.ts', name: 'format' } }, namespaces: { math: { module: '/src/math.ts', members: ['twice'] } } },
  },
  // a RealWorld-like home: a list resource on an API with a token (select, key, total, order, cache, its URL reading
  // state), the signed-in user (a single object, cached), tags only a dialog reads (low priority), a built-in helper
  articles: {
    html: page(`<sn-resource name="user" src="/user" cache></sn-resource>
<div class="home" data-sn-state="{ tag: '', page: 1 }">${W("tag = 'dragons'; page++")}
  <sn-resource name="articles" src="/articles?tag={tag}&offset={(page - 1) * 10}&limit=10" select="articles" key="slug"
    total="articlesCount" order="-createdAt" cache="5m"></sn-resource>
  <sn-resource name="tags" src="/tags" select="tags"></sn-resource>
  <nav data-sn-show="user"><b data-sn-text="user?.username"></b></nav>
  <p class="loading" data-sn-show="$meta.articles.loading && !articles.length">Loading articles…</p>
  <ul><template data-sn-for="a in articles" data-sn-key="a.slug"><li><h2 data-sn-text="a.title"></h2><time data-sn-text="date(a.createdAt)"></time></li></template></ul>
  <p data-sn-text="($meta.articles.total ?? 0) + ' articles'"></p>
  <dialog id="tags"><template data-sn-for="t in tags" data-sn-key="t"><a data-sn-text="t"></a></template></dialog>
</div>`),
    apis: { main: { base: '/api', default: true, token: { storage: 'local:jwt', scheme: 'Token', required: ['GET /user'] }, operations: { 'GET /user': {}, 'GET /articles': { query: ['tag', 'offset', 'limit'] }, 'GET /tags': {} } } },
  },
  // RealWorld's home as it is (one language, `<html lang>`): `$url` (the tag, the feed, the page), a numbered pager kept
  // in `$url.page`, an append list ("load more"), the API table with a token, dates in the page's language
  home: {
    html: `<!doctype html><html lang="en"><head><title>t</title></head><body>
<sn-resource cache name="articles" when="$url.feed != 'following'" src="/articles?tag={$url.tag}" paginate="{ numbered: 'offset', size: 10, model: $url.page }"></sn-resource>
<sn-resource name="feed" when="$url.feed == 'following'" src="/articles/feed" paginate="{ append: { before: $item.id }, size: 20 }"></sn-resource>
<ul><template data-sn-for="a in articles" data-sn-key="a.slug"><li data-sn-text="a.title + ' ' + date(a.createdAt, 'long')"></li></template></ul>
<p data-sn-text="'page ' + $meta.articles.page + ' of ' + $meta.articles.pages"></p>
<ol><template data-sn-for="a in feed" data-sn-key="a.id"><li data-sn-text="a.title"></li></template></ol>
</body></html>`,
    apis: { main: { base: '/api', default: true, token: { storage: 'local:jwt', scheme: 'Token', required: ['GET /articles/feed'], signIn: '/login' },
      operations: { 'GET /articles': { select: 'articles', key: 'slug', total: 'articlesCount', query: ['tag', 'offset', 'limit'] }, 'GET /articles/feed': { select: 'articles', key: 'id', query: ['before', 'limit', 'direction'] } } } },
  },
  // the early script (the head file)'s page (task 1.15): `$url` from two path patterns and the query, an API on another origin
  // with a token (one request needs it), a constant URL (a preload link), a request whose URL reads state (not early)
  inline: {
    html: `<!doctype html><html lang="en" data-sn-path="/article/:slug /p/:user/:tab"><head><title>t</title></head><body>
<main data-sn-state="{ n: 1 }">${W('n++')}
<sn-resource cache name="article" src="/articles/{$url.slug}"></sn-resource>
<sn-resource name="comments" src="/articles/{$url.slug}/comments?sort={$url.sort}"></sn-resource>
<sn-resource name="profile" src="/profiles/{$url.user}/{$url.tab}"></sn-resource>
<sn-resource name="user" src="/user"></sn-resource>
<sn-resource name="tags" src="/tags"></sn-resource>
<sn-resource name="nth" src="/nth/{n}"></sn-resource>
<p data-sn-text="article?.title + comments.length + profile?.name + user?.name + tags.length + nth"></p>
</main>
</body></html>`,
    apis: { main: { base: 'https://api.example.org/api', default: true, token: { storage: 'local:jwt', scheme: 'Token', required: ['GET /user'] },
      operations: { 'GET /articles/{slug}': {}, 'GET /articles/{slug}/comments': { query: ['sort'] }, 'GET /profiles/{user}/{tab}': {}, 'GET /user': {}, 'GET /tags': {}, 'GET /nth/{n}': {} } } },
  },
  // a binding of an earlier root, and a state init, read resources declared in later state scopes: every resource is
  // made first, the scopes whose state a resource makes after it
  scopes: {
    html: page(`<p id="early" data-sn-text="($meta.items.loading ? 'loading ' : '') + items.length + ' / ' + (one?.name ?? '-')"></p>
<section data-sn-state="{ n: one?.name ?? 'none' }">${W("n = 'x'")}
  <sn-resource name="two" src="/api/two/{n}"></sn-resource>
  <b data-sn-text="n + ':' + (two?.v ?? '')"></b>
</section>
<div data-sn-state="{ q: 'a' }">
  <sn-resource name="items" src="/api/items?q={q}" key="id"></sn-resource>
  <sn-resource name="one" src="/api/one"></sn-resource>
  <i data-sn-text="q"></i>
</div>`),
  },
  // a single-object resource with `when`, one an action function feeds (`call`), one with a typed filter (a model's keystrokes)
  single: {
    html: page(`<main data-sn-state="{ slug: 'a', q: '' }">${W("slug = 'b'")}
  <sn-resource name="article" src="/api/articles/{slug}" select="article" when="slug"></sn-resource>
  <sn-resource name="digest" call="crypto.sha256(slug, 'hex')" when="slug"></sn-resource>
  <sn-resource name="hits" src="/api/search?q={q}" key="id"></sn-resource>
  <h1 data-sn-text="article?.title"></h1>
  <p data-sn-text="$meta.article.error?.message"></p>
  <code data-sn-text="digest"></code>
  <input data-sn-model="q"><output data-sn-text="hits.length"></output>
</main>`),
    actions: { module: '/src/sinter.actions.ts', names: [], namespaces: { crypto: { module: '/src/crypto.ts', members: ['sha256'] } } },
  },
  // state known before the page's script runs (CSS branches, task 1.16): a stored token, `$url` compared with literals
  early: {
    html: page(`<sn-resource name="user" src="/user"></sn-resource>
<sn-resource name="items" src="/items" select="items" key="id"></sn-resource>
<nav><template data-sn-if="!$meta.user.loading && !user"><a href="/login">Sign in</a></template><template data-sn-if="user"><a href="/me">Me</a></template></nav>
<template data-sn-if="$url.tab == 'mine'"><h2>Mine</h2></template><template data-sn-else><h2>All</h2></template>
<template data-sn-if="$meta.items.loading"><p>Loading…</p></template>
<ul><template data-sn-for="i in items" data-sn-key="i.id"><li data-sn-text="i.name"></li></template></ul>`),
    apis: { main: { base: '/api', default: true, token: { storage: 'local:jwt', scheme: 'Token', required: ['GET /user'] }, operations: { 'GET /user': {}, 'GET /items': {} } } },
  },
  // `data-sn-signed-in` (the early script (the head file)'s guard): the bare attribute, `signIn` a path; then a condition over
  // `$url` and `loginRedirect`'s options (a return parameter, allowed paths)
  guard: {
    html: `<!doctype html><html lang="en" data-sn-path="/edit /edit/:slug" data-sn-signed-in><head><title>t</title></head><body>
<sn-resource name="user" src="/user"></sn-resource><sn-resource name="article" src="/articles/{$url.slug}" when="$url.slug"></sn-resource>
<p data-sn-text="(user?.name ?? '') + (article?.title ?? '')"></p>
</body></html>`,
    apis: { main: { base: '/api', default: true, token: { storage: 'local:jwt', scheme: 'Token', signIn: '/login' }, operations: { 'GET /user': {}, 'GET /articles/{slug}': {} } } },
  },
  'guard-if': {
    html: `<!doctype html><html lang="en" data-sn-signed-in="$url.feed == 'following'"><head><title>t</title></head><body>
<sn-resource name="feed" src="/feed" when="$url.feed == 'following'"></sn-resource><sn-resource name="all" src="/all"></sn-resource>
<p data-sn-text="feed.length + all.length"></p>
</body></html>`,
    apis: { main: { base: '/api', default: true, token: { storage: 'session:jwt', scheme: 'Token', signIn: { to: '/login?x=1', returnUrl: { allow: ['/app', '/x'], param: 'next' } } }, operations: { 'GET /feed': {}, 'GET /all': {} } } },
  },
  // the compiler's golden pages: resources, streams, actions, pagination, components
  components: { html: readFileSync(`${golden}/components.html`, 'utf8'), components: GOLDEN_COMPONENTS },
  contacts: { html: readFileSync(`${golden}/contacts.html`, 'utf8') },
  messages: { html: readFileSync(`${golden}/messages.html`, 'utf8') },
};

/** A fixture's resolved `apis` (null: none) and the specs they make (`operations`), as the project resolves them. */
function fixtureApis(name: string): { apis: ApisDef | null; specs: OpenApiSpec[] } {
  const a = FIXTURES[name]!.apis, specs: OpenApiSpec[] = [];
  if (!a) return { apis: null, specs };
  const r = resolveApis({ apis: a }, (doc) => { specs.push({ file: 'openapi.yml', doc } as OpenApiSpec); return specs.length - 1; }, specs, 'sinter.config.js');
  if (r.diagnostics.length) throw new Error(r.diagnostics.map((d) => d.message).join('; '));
  return { apis: r.apis, specs };
}

/** The generator's options for a fixture: its helpers, actions and APIs. */
export const fixtureOpts = (name: string) => ({ helpers: FIXTURES[name]!.helpers, actions: FIXTURES[name]!.actions, apis: fixtureApis(name).apis });

/** A fixture compiled as render() compiles a page, its IR as the page module carries it (`compactIR`); `o`: more compile options. */
export function compileFixture(name: string, o: Partial<CompileOptions> = {}): CompiledParts {
  const f = FIXTURES[name]!;
  const { apis, specs } = fixtureApis(name);
  const comps = f.components ?? {};
  const parts = compileParts(f.html, {
    file: `${golden}/${name}.html`, root: golden, dev: false, prerender: true, moduleSrc: `/@sinter/${name}.html.js`,
    helpers: f.helpers ?? { module: null, names: [], namespaces: {} }, componentNames: Object.keys(comps),
    ...(f.actions ? { actions: f.actions } : {}), ...(apis ? { apis, openapi: specs } : {}),
    readFile: (p: string) => {
      const m = /\/src\/components\/(.+)\.html$/.exec(p);
      if (m && m[1]! in comps) return comps[m[1]!]!;
      const f = p.startsWith(golden) ? FIXTURES[name]!.files?.[p.slice(golden.length)] : undefined;
      if (f != null) return f;
      throw new Error(`missing: ${p}`);
    },
    ...o,
  });
  const errors = parts.diagnostics.filter((d) => d.severity === 'error');
  if (errors.length) throw new Error(`${name}: ${errors.map((d) => d.message).join('; ')}`);
  return { ...parts, ir: compactIR(parts.ir) };
}
