/// <reference types="vite/client" />
// The draw module's equality test (decision D-draw: the guard that allows a second renderer). For every fixture page
// and state, the page's draw module (gen/emit-draw.ts) runs on the page's HTML in one container and the paint pass
// (the page module, `wire: 'late'`) in another; the two DOMs must be the same, byte for byte (serialized), with the
// same form controls' values. A page the emitter does not cover must say why (`Draw.reason`): the list of those is
// checked too, so coverage only grows on purpose.
import { afterEach, describe, expect, test } from 'vitest';
import * as core from '../../../src/next/rt/core.js';
import { R } from '../../../src/next/rt/req.js';
import { setEnv } from '../../../src/next/rt/env.js';
import { generatePage, type GeneratedPage } from '../../../src/next/gen/index.js';
import { FIRST_MARK, needsToken, safeStart, selfStart } from '../../../src/next/gen/emit-draw.js';
import { compileFixture, fixtureOpts, FIXTURES, type Fixture } from './fixtures.js';

const RT = '@tiaforge-ui/sinter/next/';
const rt = import.meta.glob('../../../src/next/rt/*.ts', { eager: true }) as Record<string, object>;
const modules: Record<string, object> = Object.fromEntries(Object.entries(rt).map(([p, m]) => [RT + /([\w-]+)\.ts$/.exec(p)![1], m]));
// the fixtures' app helpers and action modules
modules['/src/lib/fmt.ts'] = { format: (x: unknown) => `<${x}>` };
modules['/src/math.ts'] = { twice: (n: number) => n * 2 };
modules['/src/crypto.ts'] = { sha256: async (s: string) => `#${s}` };
const sn$im = (s: string) => modules[s] ?? (() => { throw new Error(`no module ${s}`); })();

// (a page with a server-event stream, `messages`: the paint pass opens it; nothing is sent here)
(globalThis as any).EventSource ??= class { readyState = 0; close() {} addEventListener() {} removeEventListener() {} };

const page = (body: string, lang = '') => `<!doctype html><html${lang}><head><title>t</title></head><body>${body}</body></html>`;
const W = (fields: string) => `<button id="w" data-sn-on-click="${fields}">w</button>`;

// pages for the states the draw must get right: when true / false, empty and nested lists, embedded data present or
// absent, signed in / out
const EXTRA: Record<string, Fixture> = {
  'd-when': {
    html: page(`<main data-sn-state="{ on: true, off: false, n: 2, xs: [] }">${W('on = !on; off = !off; n++; xs = [1]')}
  <template data-sn-if="on"><b data-sn-text="'on ' + n"></b></template><template data-sn-else><i>no</i></template>
  <template data-sn-if="off"><b>never</b></template><template data-sn-else><i data-sn-text="'else ' + n"></i></template>
  <template data-sn-if="off"><b>never</b></template>
  <ul><template data-sn-for="x in xs"><li data-sn-text="x"></li></template></ul>
  <p data-sn-text="xs[0].deep.value">kept</p>
  <p data-sn-attr="{ title: n > 1 ? 'big' : null, href: 'javascript:alert(1)' }" data-sn-class="{ on, off }" class="off x"></p>
  <input data-sn-attr="{ value: n }"><input value="x" data-sn-attr="{ value: off }"><input data-sn-attr="{ value: on }"><input value="y" data-sn-attr="{ value: xs[0] }"><select><option value="a">a</option><option data-sn-attr="{ value: 'b' + n }">b</option></select><select data-sn-attr="{ value: n > 1 ? 'b' : 'a' }"><option value="a">a</option><option value="b">b</option></select>
  <template data-sn-for="v in ['red', 'url(a)', 'IMAGE-set(x)', 'a\\\\b', null, false, 3]"><p data-sn-style="{ 'background-image': v }" style="background-image: none">s</p><i data-sn-style="{ color: v }">i</i><b data-sn-style="{ color: v, 'background-image': v }">b</b></template>
</main>`),
  },
  'd-nested': {
    html: page(`<main data-sn-state="{ groups: [{ id: 1, name: 'A', items: [{ id: 1, t: 'a1' }, { id: 2, t: 'a2' }] }, { id: 2, name: 'B', items: [] }, { id: 3, name: 'C', items: [{ id: 3, t: 'c1', tags: ['x', 'y'] }] }] }">${W('groups = []')}
  <template data-sn-for="(g, gi) in groups" data-sn-key="g.id"><section><h2 data-sn-text="gi + '. ' + g.name"></h2>
    <template data-sn-if="!g.items.length"><p>empty</p></template>
    <template data-sn-for="(it, i) in g.items" data-sn-key="it.id"><article data-sn-state="{ open: i == 0 }"><button data-sn-on-click="open = !open">t</button>
      <span data-sn-text="g.name + '/' + it.t + ' ' + i"></span><template data-sn-if="open"><em data-sn-text="'open ' + it.t"></em></template>
      <template data-sn-for="tag in it.tags ?? []"><small data-sn-text="tag"></small></template>
    </article></template>
  </section></template>
</main>`),
  },
  'd-models': {
    html: page(`<form data-sn-state="{ name: 'Ada', on: true, pick: 'b', n: 3, many: ['x'] }">${W("name = 'x'; on = false; pick = 'a'; n = 1; many = []")}
  <input data-sn-model="name"><input type="checkbox" data-sn-model="on"><input type="number" data-sn-model="n">
  <select data-sn-model="pick"><option value="a">a</option><option value="b">b</option></select>
  <select multiple data-sn-model="many"><option value="x">x</option><option value="y">y</option></select>
</form>`),
  },
  // embedded data (compiled with `embed`): a list with a key (dedupe), select and order (numeric collation, nulls
  // last, descending); a single object; one with `when` false; `refresh` (nothing of the first frame)
  'd-embed': {
    html: page(`<sn-resource name="people" src="/api/people" select="people" key="id" order="name"></sn-resource>
<sn-resource name="recent" src="/api/recent" key="id" order="-n" total="count" select="items"></sn-resource>
<sn-resource name="me" src="/api/me" refresh="30s"></sn-resource>
<sn-resource name="off" src="/api/off" when="$url.x == 'y'"></sn-resource>
<ul><template data-sn-for="p in people" data-sn-key="p.id"><li data-sn-text="p.name ?? '?'"></li></template></ul>
<ol><template data-sn-for="r in recent" data-sn-key="r.id"><li data-sn-text="r.n"></li></template></ol>
<p data-sn-text="($meta.recent.total ?? '-') + ' ' + $meta.people.loading + ' ' + !!$meta.people.loadedAt"></p>
<h1 data-sn-text="me?.name ?? 'nobody'"></h1><b data-sn-text="$meta.off.loading + ' ' + off"></b>
<template data-sn-if="$meta.me.loading"><p>Loading…</p></template>`),
  },
  // an API with a token: a resource that needs it (signed out: not requested, loaded empty) and one that does not
  'd-token': {
    html: page(`<sn-resource name="user" src="/user"></sn-resource><sn-resource name="tags" src="/tags" select="tags"></sn-resource>
<nav><template data-sn-if="!$meta.user.loading && !user"><a href="/login">Sign in</a></template><template data-sn-if="user"><a href="/me" data-sn-text="user.name"></a></template></nav>
<p data-sn-text="$meta.tags.loading ? 'loading' : tags?.join(',')"></p>`),
    apis: { main: { base: '/api', default: true, token: { storage: 'local:jwt', scheme: 'Token', required: ['GET /user'] }, operations: { 'GET /user': {}, 'GET /tags': {} } } },
  },
  // numbered and append pagers (res-pager.ts), embeddable (their URLs read `$url` only)
  'd-pager': {
    html: `<!doctype html><html lang="en"><head><title>t</title></head><body>
<sn-resource name="articles" src="/articles?tag={$url.tag}" paginate="{ numbered: 'offset', size: 10, model: $url.page }"></sn-resource>
<sn-resource name="feed" src="/feed" paginate="{ append: { before: $item.id }, size: 2 }"></sn-resource>
<ul><template data-sn-for="a in articles" data-sn-key="a.slug"><li data-sn-text="a.title"></li></template></ul>
<p data-sn-text="'page ' + $meta.articles.page + ' of ' + $meta.articles.pages + ' ' + $meta.articles.from + '-' + $meta.articles.to + ' ' + $meta.articles.hasPrev + $meta.articles.hasNext"></p>
<ol><template data-sn-for="a in feed" data-sn-key="a.id"><li data-sn-text="a.title"></li></template></ol><i data-sn-text="$meta.feed.hasNext + ' ' + $meta.feed.to"></i>
</body></html>`,
    apis: { main: { base: '/api', default: true, operations: { 'GET /articles': { select: 'articles', key: 'slug', total: 'articlesCount', query: ['tag', 'offset', 'limit'] }, 'GET /feed': { select: 'items', key: 'id', query: ['before', 'limit', 'direction'] } } } },
  },
  // an edit form only a click opens (state with a constant init): not in the draw module; a list over constant
  // items: its rows drawn; a closed dialog's list: the runtime's
  'd-click': {
    html: page(`<main data-sn-state="{ editing: false, tabs: ['a', 'b'], none: [] }">
  <button id="edit" data-sn-on-click="editing = !editing">edit</button>
  <template data-sn-if="editing"><form class="edit-form"><input name="title"></form></template><template data-sn-else><p class="view">view</p></template>
  <ul><template data-sn-for="t in tabs"><li data-sn-text="t"></li></template></ul>
  <ol><template data-sn-for="n in none"><li class="never-row" data-sn-text="n"></li></template></ol>
  <dialog><ul><template data-sn-for="t in tabs"><li class="in-dialog" data-sn-text="t"></li></template></ul></dialog>
</main>`),
  },
  // persisted state and a persisted model (persist.ts): stored fields read at mount
  'd-persist': {
    html: page(`<main data-sn-state="{ tab: 'a', n: 1 }" data-sn-persist="prefs">${W("tab = 'b'; n++")}
  <p data-sn-text="tab + n"></p>
  <section data-sn-state="{ q: '' }"><input data-sn-model="q" data-sn-persist="query"><b data-sn-text="'q=' + q"></b></section>
</main>`),
  },
  // forms whose markup reads `$error` (compiler/walk.ts): null until a send fails, whatever the rest of the state's init
  // reads (a resource: not known at build; one whose init throws: `{}`, `$error` undefined); the error list is never in
  // the first frame
  'd-form': {
    html: page(`<sn-resource name="me" src="/api/me"></sn-resource>
<form data-sn-state="{ d: me ? me.name : '' }" data-sn-on-submit="d = 'x'"><template data-sn-if="$error"><ul class="errs"><li data-sn-text="$error.message"></li></ul></template>
  <input data-sn-model="d"><template data-sn-if="!$error"><i>no error</i></template></form>
<form data-sn-state="{ n: me.name.length }" data-sn-on-submit="n = 1"><template data-sn-if="$error"><b class="errs2">e</b></template><template data-sn-if="$error === null"><b>null</b></template><p data-sn-text="'n' + n"></p></form>`),
  },
  // `$url` from path patterns (the first that matches decides; one without the name: the query's) and the query (the
  // last value of a name; a list for an array parameter)
  'd-url': {
    html: `<!doctype html><html lang="en" data-sn-path="/p/:user/:tab /x/:tab /p/:user"><head><title>t</title></head><body>
<p data-sn-text="[$url.user, $url.tab, $url.q, $url.tags].join('|')"></p><input type="checkbox" value="a" data-sn-model="$url.tags"></body></html>`,
  },
  // `date` on a page in one language: off the build's tables in their range, else `Intl` (a time, a style without a
  // table, a year the tables do not serve, a calendar date in UTC)
  'd-dates': {
    html: `<!doctype html><html lang="en"><head><title>t</title></head><body><main data-sn-state="{ ds: ['2026-03-04', '2026-03-04T23:30:00Z', '1500-06-01T00:00:00Z', 'x', null, 0] }">
<ul><template data-sn-for="d in ds"><li data-sn-text="date(d, 'long') + ' / ' + date(d) + ' / ' + date(d, 'medium', 'short') + ' / ' + date(d, null, 'short') + ' / ' + date(d, 'full')"></li></template></ul></main></body></html>`,
  },
  // `data-sn-signed-in` with a condition: signed out and the condition true, nothing is drawn (the visitor goes to sign in)
  'd-guard': {
    html: `<!doctype html><html data-sn-signed-in="$url.feed == 'following'"><head><title>t</title></head><body><sn-resource name="user" src="/user"></sn-resource><p data-sn-text="'feed ' + ($url.feed ?? '-') + ' ' + !!user"></p></body></html>`,
    apis: { main: { base: '/api', default: true, token: { storage: 'local:jwt', scheme: 'Token', signIn: '/login' }, operations: { 'GET /user': {} } } },
  },
  // a page like Caley's contacts: a kept rail (its constant values written by the build, `Binding.pw`) with a
  // persisted model and a branch over a resource the first frame knows (not embedded: not loaded yet); embedded lists
  // with keys and order; URL attributes fed by data; the empty and loading states
  'd-contacts': {
    html: page(`<sn-resource name="user" src="/api/user"></sn-resource>
<sn-resource name="contacts" src="/api/contacts" select="contacts" key="account,uid" order="fn_name"></sn-resource>
<sn-resource name="books" src="/api/contacts" select="books" key="href"></sn-resource>
<nav data-sn-permanent="rail" data-sn-state="{ collapsed: false, mode: '' }">
  <sn-resource name="bell" src="/api/bell/{mode}" when="mode"></sn-resource>
  <input type="checkbox" data-sn-model="collapsed" data-sn-persist="nav-collapsed">
  <a href="/c/" data-sn-attr="{ 'aria-current': '/c/' == '/c/' ? 'page' : null, 'data-tip': 'Contacts' }"><span data-sn-text="'Contacts'">Contacts</span></a>
  <template data-sn-if="user?.display_name"><span class="who" data-sn-text="user.display_name"></span></template>
  <template data-sn-if="bell?.supported"><button class="bell">bell</button></template>
  <a data-sn-attr="{ href: '/logout' + (user?.logout_token ? '?t=' + user.logout_token : '') }">Logout</a>
</nav>
<main data-sn-state="{ q: '', hidden: [] }">
  <input type="search" data-sn-model="q">
  <template data-sn-if="books.length > 1"><button class="menu" data-sn-text="books.length + ' books'"></button></template>
  <template data-sn-for="c in contacts.filter((x) => !hidden.includes(x.book) && x.fn_name.includes(q))" data-sn-key="c.uid"><article>
    <span data-sn-attr="{ 'data-hue': c.uid.length % 12 }"></span>
    <template data-sn-if="c.photo"><img alt="" data-sn-attr="{ src: c.photo }"></template><template data-sn-else><span data-sn-text="(c.fn_name[0] || '?').toUpperCase()"></span></template>
    <strong data-sn-text="c.fn_name || '-'"></strong>
    <template data-sn-if="c.email"><a data-sn-attr="{ href: c.email }" data-sn-text="c.email"></a></template>
    <template data-sn-if="books.length > 1"><small data-sn-text="c.book"></small></template>
  </article></template>
  <template data-sn-if="$meta.contacts.loadedAt && !contacts.length"><p>No contacts.</p></template>
  <template data-sn-if="!$meta.contacts.loadedAt"><p class="loading">Loading</p></template>
</main>`),
  },
  // `for` resources (res-each.ts): loading while an item of its list has a URL, loaded once the list's resource is with
  // none, not loaded with `when` false; a POST resource (loading, as a GET); keyset pages before the first (res-keyset.ts)
  'd-each': {
    html: page(`<sn-resource name="accounts" src="/api/accounts" key="id"></sn-resource>
<sn-resource name="boxes" for="a in accounts" src="/api/boxes?account={a.id}" select="boxes" key="account,name"></sn-resource>
<sn-resource name="off" for="a in accounts" src="/api/off/{a.id}" key="id" when="$url.x == 'y'"></sn-resource>
<sn-resource name="hits" src="/api/search" method="POST" body="{ q: $url.q }" key="id"></sn-resource>
<p data-sn-text="[$meta.boxes.loading, !!$meta.boxes.loadedAt, boxes.length, $meta.off.loading, !!$meta.off.loadedAt, $meta.hits.loading, hits.length].join()"></p>
<section data-sn-state="{ on: true }">${W('on = !on')}
<sn-resource name="msgs" src="/api/msgs" key="id" when="on" paginate="{ keyset: { at: $item.at }, size: 3, jump: true }"></sn-resource>
<sn-resource name="logs" src="/api/logs" key="id" when="on" paginate="{ keyset: { at: $item.at }, size: 3 }"></sn-resource>
<p data-sn-text="[$meta.msgs.loading, $meta.msgs.page, $meta.msgs.pages, $meta.msgs.from, $meta.msgs.to, $meta.msgs.hasPrev, $meta.msgs.hasNext, $meta.logs.hasNext, $meta.logs.from].join()"></p></section>
<template data-sn-if="$meta.boxes.loading"><p class="l">boxes loading</p></template>
<ul><template data-sn-for="b in boxes"><li data-sn-text="b.name"></li></template></ul>
<ol><template data-sn-for="a in accounts"><li data-sn-text="a.id"></li></template></ol>`),
  },
  // a `file:` resource (res-embed.ts `fixed`): its constant, `loadedAt` null, never loading
  'd-file': {
    html: page(`<sn-resource name="tags" src="file:/data/tags.json" select="tags" key="id"></sn-resource><main data-sn-state="{ hide: 0 }">${W('hide = 1')}
<ul><template data-sn-for="t in tags.filter((x) => x.id != hide)"><li data-sn-text="t.name"></li></template></ul><p data-sn-text="[$meta.tags.loading, !!$meta.tags.loadedAt, tags.length, hide].join()"></p></main>`),
    files: { '/data/tags.json': JSON.stringify({ tags: [{ id: 2, name: 'b' }, { id: 1, name: 'a' }] }) },
  },
  // a `then` over cached data: drawn from the entry, as the paint pass (no `then` for data a cache showed); over
  // embedded data: drawn loading (gen/index.ts `drawIR`; draw-adopt.test.ts: the runtime shows it and runs `then`)
  'd-then': {
    html: page(`<main data-sn-state="{ n: 0 }">${W('n = 5')}
<sn-resource name="accounts" src="/api/accounts" key="id" cache order="name" then="n = $result ? $result.length : -1"></sn-resource>
<sn-resource name="me" src="/api/me" then="n = n + 1"></sn-resource>
<p data-sn-text="'n ' + n + ' ' + $meta.accounts.loading + ' ' + !!$meta.me.loadedAt"></p>
<ul><template data-sn-for="a in accounts" data-sn-key="a.id"><li data-sn-text="a.name"></li></template></ul>
<template data-sn-if="$meta.accounts.loading"><p class="l">loading accounts</p></template><template data-sn-if="n"><b>then ran</b></template>
</main>`),
  },
  // a spread's `...` before the scope (`[...$.$s0.xs]`): the inlined function's `$` is the scope's, as any other read
  // (persisted: not known at build, so drawn)
  'd-spread': {
    html: page(`<main data-sn-state="{ xs: [1, 2], o: { a: 1 } }" data-sn-persist="sp">${W('xs = [3]; o = { b: 2 }')}
<p data-sn-text="[...xs].length"></p><p data-sn-text="JSON.stringify({ ...o, n: [...xs] })"></p></main>`),
  },
};
Object.assign(FIXTURES, EXTRA);

interface State {
  /** embedded data by resource name (the page compiled with `embed`) */
  data?: Record<string, unknown>;
  /** `localStorage` entries */
  storage?: Record<string, string>;
  /** `sessionStorage` entries */
  session?: Record<string, string>;
  href?: string;
  /** the placeholders' ids by resource name (set by the test) */
  ids?: Record<string, number>;
}

/** The fixture `name` generated with its draw module. */
const gen = (name: string, embed = false, split = false): GeneratedPage =>
  generatePage(compileFixture(name, embed ? { embed: true } : {}), { format: 'function', todo: 'skip', draw: true, split, ...fixtureOpts(name) });

let pg: core.Page | null = null;
afterEach(() => {
  if (pg) core.destroy(pg);
  pg = null;
  document.body.innerHTML = '';
  for (const s of document.head.querySelectorAll('script[data-sn]')) s.remove();
  setEnv(null);
  R.apis = [];
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.hidden = false;
  at('http://localhost/');
  // (a drawing's time, env.ts `now`: the runtime that would clear it did not always mount)
  (globalThis as any).sn$t = undefined;
});

/** The document's URL: `href`'s path and query (the test's origin is its own). */
const at = (href: string) => { const u = new URL(href); history.replaceState(null, '', u.pathname + u.search); };

/** A container with the page's body. */
function box(g: GeneratedPage): HTMLElement {
  const b = document.createElement('div');
  b.innerHTML = /<body>([\s\S]*)<\/body>/.exec(g.html)![1]!;
  document.body.append(b);
  return b;
}

/** What a container shows: its HTML and its form controls' values. */
function shown(b: HTMLElement): string {
  // (a closed <dialog>, with what it holds, is the runtime's, not the draw's: left out of the comparison)
  const ctl = [...b.querySelectorAll('input, select, textarea, option')].filter((e) => !e.closest('dialog:not([open])')).map((e: any) => (e.localName == 'option' ? `o${+e.selected}` : e.type == 'checkbox' || e.type == 'radio' ? `c${+e.checked}` : `v${e.value}`));
  b = b.cloneNode(true) as HTMLElement;
  for (const d of b.querySelectorAll('dialog:not([open])')) d.replaceWith(new Comment('dialog'));
  return b.innerHTML + '\n' + ctl.join(' ');
}

/** The page painted (paint pass) and drawn, each in its container, in state `st`: what each shows. */
function both(g: GeneratedPage, st: State = {}): { paint: string; draw: string } {
  for (const [k, v] of Object.entries(st.storage ?? {})) localStorage.setItem(k, v);
  for (const [k, v] of Object.entries(st.session ?? {})) sessionStorage.setItem(k, v);
  // the placeholders the page's head has (by resource name), filled with the state's data
  for (const [name, v] of Object.entries(st.data ?? {})) {
    const id = st.ids?.[name];
    if (id == null) throw new Error(`no placeholder for ${name}`);
    const s = document.createElement('script');
    s.type = 'application/json';
    s.setAttribute('data-sn', String(id));
    s.textContent = typeof v == 'string' && v.startsWith('RAW:') ? v.slice(4) : JSON.stringify(v);
    document.head.append(s);
  }
  // (the page's head data the build wrote: a `file:` resource's constant)
  for (const m of g.html.matchAll(/<script type="application\/json" data-sn="(\d+)">([^<]+)<\/script>/g)) {
    if (document.head.querySelector(`script[data-sn="${m[1]}"]`)) continue;
    const s = Object.assign(document.createElement('script'), { type: 'application/json', textContent: m[2] });
    s.setAttribute('data-sn', m[1]!);
    document.head.append(s);
  }
  setEnv({ href: () => st.href ?? 'http://localhost/', fetch: () => new Promise<Response>(() => {}) });
  // (the draw reads `location`, the runtime its env)
  at(st.href ?? 'http://localhost/');
  const a = box(g);
  // (no queue of an earlier test's draw: the runtime would adopt it, CONTRACT.md "Draw pass")
  (globalThis as any).sn$q = 0;
  if (g.code) pg = new Function('sn$im', 'sn$o', g.code)(sn$im, { root: a, wire: 'late', err: () => {} }) as core.Page;
  const b = box(g);
  // (again: the paint pass's guard may have sent the visitor away)
  at(st.href ?? 'http://localhost/');
  if (process.env.DRAW_DUMP) console.log(g.draw);
  const draw = new Function('sn$im', g.draw!)(sn$im) as (root: ParentNode) => unknown[];
  draw(b);
  return { paint: shown(a), draw: shown(b) };
}

/** The pages the draw covers, and why the others are not. */
const COVERED = ['text', 'values', 'branches', 'lists', 'lets', 'rows', 'choice', 'runs', 'helpers', 'early', 'inline', 'single', 'd-guard', 'home', 'articles', 'd-pager', 'd-persist', 'components', 'contacts', 'd-click', 'd-when', 'd-nested', 'd-models', 'd-embed', 'd-token', 'd-contacts', 'guard', 'guard-if', 'd-form', 'd-url', 'd-dates', 'messages', 'd-each', 'd-file', 'd-then', 'd-spread'];

describe('the draw module draws what the paint pass paints', () => {
  for (const name of Object.keys(FIXTURES)) {
    if (name == 'static') continue;
    test(name, () => {
      const g = gen(name);
      if (!COVERED.includes(name)) {
        expect(g.draw, `${name} has a draw module: add it to COVERED`).toBeNull();
        expect(g.drawReason).toBeTruthy();
        return;
      }
      expect(g.drawReason).toBeUndefined();
      const { paint, draw } = both(g);
      expect(draw).toBe(paint);
    });
    // split as a build splits (the rest module's templates are not in the first module's `T`: their anchors wait)
    if (COVERED.includes(name)) test(`${name}, split`, () => {
      const g = gen(name, false, true);
      const { paint, draw } = both(g);
      expect(draw).toBe(paint);
    });
  }

  // (CONTRACT.md "Draw pass" 1, 12, a build: the CSS branches stay in the HTML, the draw removes their
  // variants as the mount's `unvary()` and a held placeholder once its condition holds or its resources have loaded)
  describe('with CSS branches in the HTML', () => {
    const gb = (name: string) => generatePage(compileFixture(name), { format: 'function', todo: 'skip', draw: true, branches: true, ...fixtureOpts(name) });
    for (const name of ['early', 'd-token', 'd-guard', 'home', 'articles']) for (const signed of [false, true]) test(`${name}, signed ${signed ? 'in' : 'out'}`, () => {
      const g = gb(name);
      expect(g.drawReason).toBeUndefined();
      const { paint, draw } = both(g, { storage: signed ? { jwt: 't' } : {}, href: 'http://localhost/?tab=mine' });
      // (held placeholders: the paint pass's `hold()` is a binding, which `wire: 'late'` leaves for later; the draw
      // tests them at once, below)
      const held = (x: string) => x.replace(/<(\w+) data-sn-v="[^"]*" data-sn-h="\d+"[^>]*>[\s\S]*?<\/\1>/g, '');
      expect(held(draw)).toBe(held(paint));
      expect(draw).not.toMatch(/data-sn-v="[^"]*"(?! data-sn-h)/);
    });
    test('a held placeholder: kept while its resource loads (signed in), gone signed out', () => {
      const g = gb('early');
      expect(g.html).toContain('data-sn-h="1"');
      expect(both(g).draw).not.toContain('data-sn-h');
      document.body.innerHTML = '';
      expect(both(g, { storage: { jwt: 't' } }).draw).toContain('data-sn-h="1"');
    });
  });

  test('a template instance recorded per clone, in the paint pass\'s order: `t, first, last`', () => {
    const g = gen('d-nested');
    const b = box(g);
    const q = (new Function('sn$im', g.draw!)(sn$im) as (r: ParentNode) => unknown[])(b);
    expect(q).toBe((globalThis as any).sn$q);
    expect(q.length % 3).toBe(0);
    // groups A (two items, the first open), B (empty: its `if`), C (one item, two tags): group rows, then what each clones
    const ts = q.filter((_, i) => i % 3 == 0);
    expect(ts.length).toBe(3 + 3 + 1 + 1 + 1 + 2);
    for (let i = 0; i < q.length; i += 3) {
      const [t, first, last] = q.slice(i, i + 3) as [number, Node, Node];
      expect(g.templates[t]).toBeTruthy();
      expect(b.contains(first) && b.contains(last)).toBe(true);
      expect(first.parentNode).toBe(last.parentNode);
    }
  });
});

describe('the first frame only', () => {
  test('`$url`: only the names the drawn code reads, from `location` (url.ts `url()` where it reads `$url` whole)', () => {
    expect(gen('d-url').draw).toMatch(/\$\.\$url = \{ __proto__: null, user: /);
    expect(gen('d-url').draw).not.toContain('sinter/next/url');
  });
  test('`date` off the tables without the formatters\' locale source and cache (`$datesDraw`)', () => {
    const d = gen('d-dates').draw!;
    expect(d).toContain('$datesDraw');
    expect(d).not.toContain('$lang');
  });
  test('a form\'s `$error` is null in the first frame: its error branch is not drawn, a test of null exactly is the data\'s', () => {
    const g = gen('d-form'), drawn = g.drawT!.map((t) => g.templates[t]).join('');
    expect(drawn).not.toContain('class="errs"');
    expect(drawn).not.toContain('errs2');
    expect(drawn).toContain('no error');
    expect(drawn).toContain('<b>null</b>');
  });

  test('an interaction-only template is not in the draw module; the runtime renders it after a click', async () => {
    const g = gen('d-click'), drawn = g.drawT!.map((t) => g.templates[t]).join('');
    expect(g.templates.join('')).toContain('edit-form');
    expect(drawn).not.toContain('edit-form');
    // (nor a list's row over constant empty items, nor a closed dialog's rows)
    expect(drawn).not.toContain('never-row');
    expect(drawn).not.toContain('in-dialog');
    expect(drawn).toContain('class="view"');
    // the drawn templates first in the page's HTML, then `<template id="sn-d">` (the draw starts once it is parsed)
    const ids = [...g.html.matchAll(/<template id="sn-([td])(?:-(\d+))?">/g)].map((m) => (m[1] == 'd' ? 'd' : +m[2]!));
    expect(ids.slice(0, g.drawT!.length + 1)).toEqual([...g.drawT!, 'd']);
    // `T` keeps the paint pass's indices: the drawn templates' ids, holes elsewhere (`self.sn$T`)
    new Function('sn$im', g.draw!)(sn$im);
    const T = (globalThis as any).sn$T as number[];
    for (const t of g.drawT!) expect(T[t]).toBe(1);
    expect(g.templates.some((x, i) => x != null && T[i] == null)).toBe(true);
    // the runtime: drawn first, then the page module mounted on the drawn page renders the form at a click
    setEnv({ href: () => 'http://localhost/' });
    const b = box(g);
    (new Function('sn$im', g.draw!)(sn$im) as (r: ParentNode) => unknown)(b);
    expect(b.querySelector('.view')).not.toBeNull();
    // (no adoption here yet: the drawn nodes go, the paint pass draws them again; DP-B's runtime adopts them)
    b.innerHTML = /<body>([\s\S]*)<\/body>/.exec(g.html)![1]!;
    pg = new Function('sn$im', 'sn$o', g.code!)(sn$im, { root: b, wire: 'now', err: (e: unknown) => { throw e; } }) as core.Page;
    expect(b.querySelector('.edit-form')).toBeNull();
    b.querySelector<HTMLButtonElement>('#edit')!.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(b.querySelector('.edit-form')).not.toBeNull();
    expect(b.querySelectorAll('.in-dialog').length).toBe(2);
  });
});

describe('states', () => {
  const people = { people: [{ id: 2, name: 'item 10' }, { id: 1, name: 'item 9' }, { id: 3, name: null }, { id: 2, name: 'Ada' }, { id: 4, name: 'bob' }] };
  const recent = { count: 7, items: [{ id: 1, n: 3 }, { id: 2, n: 10 }, { id: 3, n: null }, { id: 4, n: 1 }] };
  const who = { display_name: 'Ann <b>', logout_token: 'x&y' }, books2 = { books: [{ href: '/h', name: 'Home' }, { href: '/w', name: 'Work' }] };
  const people2 = { contacts: [{ account: 'a', uid: '1', fn_name: 'zara', email: 'z@x.org', book: '/h' }, { account: 'a', uid: '2', fn_name: 'Ärger', photo: '/p/2.jpg', book: '/w' },
    { account: 'a', uid: '3', fn_name: 'bob', email: ' javascript:alert(1)', book: '/h' }, { account: 'a', uid: '4', fn_name: '', photo: 'data:image/png;base64,AA', book: '/h' },
    { account: 'a', uid: '1', fn_name: 'zara 2', email: 'mailto:z@x.org', book: '/w' }, { account: 'b', uid: '1', fn_name: 'Bob 10', book: '/w' }, { account: 'b', uid: '5', fn_name: 'Bob 9', photo: 'javascript:x', book: '/h' },
    // (a scheme's case: the check reads it either way)
    { account: 'b', uid: '6', fn_name: 'Cy', email: 'MailTo:c@x.org', photo: 'DATA:image/png;base64,AA', book: '/h' }, { account: 'b', uid: '7', fn_name: 'Di', email: 'JavaScript:x', photo: 'Blob:x', book: '/h' }] };
  const cases: Array<[string, string, State, string?]> = [
    ['embedded data present', 'd-embed', { data: { people, recent, me: { name: 'Ada' }, off: { x: 1 } } }],
    ['embedded data absent (loading)', 'd-embed', {}],
    ['embedded data empty lists', 'd-embed', { data: { people: { people: [] }, recent: { items: [] }, me: null, off: null } }],
    ['embedded data not JSON', 'd-embed', { data: { people: 'RAW:{x' } }],
    ['signed out', 'd-token', {}],
    ['signed in', 'd-token', { storage: { jwt: 'abc' } }, 'loading'],
    ['embedded, shown', 'd-embed', { data: { people, recent, me: { name: 'Ada' }, off: { x: 1 } } }, '<li>Ada</li><li>bob</li><li>item 9</li><li>?</li>'],
    ['`$url` read', 'early', { href: 'http://localhost/?tab=mine' }],
    ['guarded, signed out, condition false', 'd-guard', {}],
    ['a spread before the scope, persisted', 'd-spread', { storage: { 'sn:sp': JSON.stringify({ xs: [4, 5, 6], o: { c: 3 } }) } }, '>3</p><p data-sn="3">{"c":3,"n":[4,5,6]}</p>'],
    ['persisted, stored', 'd-persist', { storage: { 'sn:prefs': JSON.stringify({ tab: 'z', n: 7, __proto__x: 1 }), 'sn:query': JSON.stringify('hello') } }, 'q=hello'],
    ['pagers, embedded, page 3', 'd-pager', { href: 'http://localhost/?page=3', data: { articles: { articles: [{ slug: 'a', title: 'A', createdAt: '2026-01-02T00:00:00Z' }, { slug: 'b', title: 'B', createdAt: '2026-01-03T00:00:00Z' }], articlesCount: 42 }, feed: { items: [{ id: 1, title: 'f1' }, { id: 2, title: 'f2' }] } } }, 'page 3 of 5'],
    ['pagers, not embedded', 'home', { href: 'http://localhost/?tag=x' }],
    ['the page-load cache: an entry', 'articles', { session: { [`sn:c:${JSON.stringify(['/api/articles?tag=&offset=0&limit=10', 'articles', 'articlesCount'])}`]: JSON.stringify({ t: Date.now(), items: [{ slug: 'c', title: 'Cached', createdAt: '2026-01-01' }], total: 1 }) } }, 'Cached'],
    ['guarded, signed out, condition true', 'd-guard', { href: 'http://localhost/?feed=following' }],
    ['guarded, signed in', 'd-guard', { href: 'http://localhost/?feed=following', storage: { jwt: 'x' } }],
    // (Caley's contacts' states: two address books, a user with no name or token, no contacts, the rail kept
    // collapsed, no data embedded)
    ['two books', 'd-contacts', { data: { user: who, contacts: people2, books: books2 } }, 'javascript'],
    ['no name, no token', 'd-contacts', { data: { user: { display_name: null, logout_token: null }, contacts: people2, books: { books: books2.books.slice(0, 1) } } }, 'href="/logout"'],
    ['no contacts', 'd-contacts', { data: { user: who, contacts: { contacts: [] }, books: books2 } }, 'No contacts.'],
    ['the rail collapsed', 'd-contacts', { data: { user: who, contacts: people2, books: books2 }, storage: { 'sn:nav-collapsed': 'true' } }, 'c1'],
    ['nothing embedded', 'd-contacts', { data: {} }, 'Loading'],
    ['`$url`: two segments, the query\'s last', 'd-url', { href: 'http://localhost/p/ann%20b/fav?q=1&q=2&tags=a&tags=b&user=no' }, 'ann b|fav|2|a,b'],
    ['`$url`: a segment that does not decode', 'd-url', { href: 'http://localhost/x/%E0%A4%A?tab=z&user=u' }, 'u|%E0%A4%A||'],
    ['`$url`: the last pattern', 'd-url', { href: 'http://localhost/p/bob?tab=t' }, 'bob|t||'],
    ['`$url`: no pattern', 'd-url', { href: 'http://localhost/y?user=u&tab=v&tags=c' }, 'u|v||c'],
    ['forms: no error yet', 'd-form', {}, 'no error'],
    ['forms: their data embedded', 'd-form', { data: { me: { name: 'Ada' } } }, 'n3'],
    // (`for`: its list's resource embedded, two items: loading; none: loaded; `when` true: loading; not embedded: neither)
    ['`for`: two items, loading', 'd-each', { data: { accounts: [{ id: 'a' }, { id: 'b' }, { id: 'a' }] } }, 'boxes loading'],
    ['`for`: no items, loaded', 'd-each', { data: { accounts: [] } }, '>false,true,0,false,false,true,0</p>'],
    ['`for`: `when` true', 'd-each', { data: { accounts: [{ id: 'a' }] }, href: 'http://localhost/?x=y&q=z' }, '>true,false,0,true,false,true,0</p>'],
    ['`for`: its list not loaded; keyset before the first page', 'd-each', {}, 'true,1,,,,false,false,false,</p>'],
    ['`file:`: its constant, never loaded', 'd-file', {}, '<li>b</li><li>a</li><!--/sn--></ul><p data-sn="4">false,false,2,0</p>'],
    ['`then` over the cache: no entry', 'd-then', {}, 'loading accounts'],
    // (exec.ts: no `then` for data a cache showed: the entry is drawn as the paint pass shows it)
    ['`then` over the cache: an entry', 'd-then', { session: { [`sn:c:${JSON.stringify(['/api/accounts', null, null])}`]: JSON.stringify({ t: Date.now(), items: [{ id: 1, name: 'a' }, { id: 2, name: 'b' }] }) } }, '<li>a</li><li>b</li>'],
  ];
  for (const [what, name, st, has] of cases) {
    test(`${name}: ${what}`, () => {
      const embed = name == 'd-embed' || !!st.data, g = gen(name, embed);
      if (embed) st.ids = Object.fromEntries(compileFixture(name, { embed: true }).ir.resources.filter((r) => r.data != null).map((r) => [r.name, r.data!]));
      expect(g.drawReason).toBeUndefined();
      const { paint, draw } = both(g, st);
      expect(draw).toBe(paint);
      if (has) expect(draw).toContain(has);
    });
  }
});

describe('a resource\'s need of the token, decided at build where its URL\'s path says (req-token.ts `needs`)', () => {
  const t = { b: 'https://api.x.org/api', r: ['/user', '/articles/feed', '/profiles/{username}/follow'] };
  test.each([
    ['"https://api.x.org/api/user"', true],
    ['"https://api.x.org/api/tags"', false],
    ['"https://api.x.org/api/user?x=1"', true],
    ['"https://api.x.org/api/articles/feed" + $hq([["tag", $.$url.tag]])', true],
    ['"https://api.x.org/api/articles" + $hq([["tag", $.$url.tag]])', false],
    ['"https://api.x.org/api/profiles/" + $hv($.$url.u)', false],
    ['"https://api.x.org/api/profiles/" + $hv($.$url.u) + "/follow"', true],
    // (a value where a path has a word: the URL at run time tells)
    ['"https://api.x.org/api/articles/" + $hv($.$url.slug)', null],
    ['"https://api.x.org/api/" + $hv($.$url.a)', null],
    ['"https://api.x.org/api/art" + $hv($.$url.a) + "/feed"', null],
    // (any other shape, a base it does not start with, characters a URL may change)
    ['"https://api.x.org/api/" + $.$url.a', null],
    ['"https://api.x.org/apix/user"', null],
    ['"https://api.x.org/api/us%65r"', null],
    ['"https://api.x.org/api/a/../user"', null],
  ])('%s: %s', (u, want) => expect(needsToken(`($) => ${u}`, t)).toBe(want));
  test('no paths: every GET needs it', () => expect(needsToken('($) => "/x"', { b: '' })).toBe(true));
  test('the page\'s origin as the base', () => {
    expect(needsToken('($) => "/user"', { b: '', r: ['/user'] })).toBe(true);
    expect(needsToken('($) => "https://o.org/user"', { b: '', r: ['/user'] })).toBe(null);
  });
});

// the draw module's size, by what makes it: each guard keeps one kind of code out that a page does not need
describe('only what the page needs', () => {
  const nodesOf = (ir: ReturnType<typeof compileFixture>['ir']) => [...ir.roots, ...ir.templates.flatMap((t) => t?.nodes ?? [])];

  test('the generic writers only where a writer by kind does not fit', () => {
    for (const name of COVERED) {
      const parts = compileFixture(name), g = gen(name), nodes = nodesOf(parts.ir);
      // (setText: an anchor's text or a '+' run; setAttr: `value` or `srcset`)
      if (/\bsetText\b/.test(g.draw!)) expect(nodes.some((nd) => nd.b.some((b) => b.k == 'text' && (nd.tag == '#' || b.n == '+'))), `${name}: setText`).toBe(true);
      if (/\bsetAttr\b/.test(g.draw!)) expect(nodes.some((nd) => nd.b.some((b) => b.k == 'attr' && /^(value|.*srcset)$/i.test(b.n!))), `${name}: setAttr`).toBe(true);
      // (the URL check only with a URL attribute whose value does not start with a literal that settles its scheme)
      if (/\btu\b\(/.test(g.draw!)) expect(nodes.some((nd) => nd.b.some((b) => b.k == 'attr' && /^(href|src|action|formaction|poster|cite|data|ping|xlink:href)$/i.test(b.n!) && !safeStart(parts.fns[b.f!]!))), `${name}: URL check`).toBe(true);
    }
  });

  test('no write of a value the build wrote into the HTML (`Binding.pw`)', () => {
    const parts = compileFixture('d-contacts'), g = gen('d-contacts', true), nodes = nodesOf(parts.ir);
    const pw = nodes.flatMap((nd) => nd.b.filter((b) => b.pw));
    expect(pw.length).toBeGreaterThan(0);
    for (const b of pw) expect(g.draw).not.toContain(parts.fns[b.f!]!.replace(/^\(\$\) => /, ''));
    expect(g.draw).not.toContain('data-tip');
  });

  test('no code for resource features, model kinds or state the page does not use', () => {
    const g = gen('d-contacts', true).draw!;
    // (embedded data, keys and order: no page-load cache, pager, token or `then` code)
    for (const x of ['sessionStorage', 'hasPrev', 'URLSearchParams', 'o.a', '"radio"', 'el.options']) expect(g, x).not.toContain(x);
    // (a resource the first frame knows is not loaded, read by nothing drawn: no code; its branch's template not drawn)
    expect(g).not.toContain('"bell"');
    expect(g).not.toContain('class=\\"bell\\"');
    // positive controls: a page with the page-load cache, a page with a token
    expect(gen('articles').draw).toContain('sessionStorage');
    expect(gen('d-token').draw).toContain('localStorage');
    // (no resources: no resource code)
    expect(gen('d-models').draw).not.toContain('const E =');
  });

  test('a URL attribute whose value starts with a literal path or allowed scheme is not checked', () => {
    const t = (f: string) => safeStart('($) => ' + f);
    expect(t('("/logout" + $hq([["t", ($.$r.user?.logout_token)]]))')).toBe(true);
    expect(t("('/logout' + ($.u ? '?t=' + $.u : ''))")).toBe(true);
    expect(t('`/a/${$.x}`')).toBe(true);
    expect(t('("mailto:" + $.x)')).toBe(true);
    expect(t("('/a' + $.x ? 'javascript:1' : 'y')")).toBe(false);
    expect(t("('/a' || $.x)")).toBe(false);
    expect(t("($.x + '/a')")).toBe(false);
    expect(t("('java' + 'script:x')")).toBe(false);
    expect(t('(mailtoHref($.x))')).toBe(false);
    expect(t("('/a', $.x)")).toBe(false);
  });
});

// the early listener (CONTRACT.md "Draw pass" 6): on a page with model bindings it marks a control typed in before the
// runtime (model.ts `write` leaves it until `read()`); a click, or a page without model bindings, marks nothing
test('the draw module\'s early listener marks the target of an input or change, with model bindings only', () => {
  const g = globalThis as any, run = (h: number) => {
    const code = selfStart({ draw: 'D', done: 'n', go: 'g', ee: 'E' }, ['input', 'change'], h).filter((l) => !l.startsWith('export ')).join('\n');
    new Function('D', code)(() => {});
    const E = g.sn$e, [a, b, c] = [0, 1, 2].map(() => document.body.appendChild(document.createElement('input'))) as any[];
    a.dispatchEvent(new Event('input', { bubbles: true }));
    b.dispatchEvent(new Event('change', { bubbles: true }));
    c.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    for (const t of ['click', 'input', 'change']) document.removeEventListener(t, E.f, true);
    for (const x of [a, b, c]) x.remove();
    g.sn$e = undefined;
    return [E.length, a.snt, b.snt, c.snt];
  };
  expect(run(2)).toEqual([3, 1, 1, undefined]);
  expect(run(1)).toEqual([3, undefined, undefined, undefined]);
});

// … and keeps each event's value then (`snv`): its replay reads that, not the control's value at the replay (RealWorld
// e2e: the editor's tags, typed "test", Enter, typed "playwright", Enter)
test('the draw module\'s early listener keeps each input\'s value with its event, with model bindings', () => {
  const g = globalThis as any, code = selfStart({ draw: 'D', done: 'n', go: 'g', ee: 'E' }, ['input', 'keydown'], 2).filter((l) => !l.startsWith('export ')).join('\n');
  new Function('D', code)(() => {});
  const E = g.sn$e, i = document.body.appendChild(document.createElement('input'));
  try {
    for (const v of ['test', 'playwright']) {
      i.value = v;
      i.dispatchEvent(new Event('input', { bubbles: true }));
      i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    }
    expect(E.map((e: any) => [e.type, e.snv])).toEqual([['input', 'test'], ['keydown', undefined], ['input', 'playwright'], ['keydown', undefined]]);
  } finally {
    for (const t of ['click', 'input', 'keydown']) document.removeEventListener(t, E.f, true);
    i.remove();
    g.sn$e = undefined;
  }
});

// when a build's draw module draws (CONTRACT.md "Draw pass" 1): once the document is parsed, at once, once; never
// postponed a frame (a frame painted before the drawing shows the HTML's static frame: a shift, content later)
describe('the draw module starts itself', () => {
  const start = () => {
    const calls: number[] = [];
    const code = selfStart({ draw: 'D', done: 'n', go: 'g', ee: 'e' }, [], false).filter((l) => !l.startsWith('export ')).join('\n');
    new Function('D', code)(() => calls.push(1));
    return calls;
  };
  afterEach(() => document.head.querySelectorAll('link').forEach((l) => l.remove()));
  const frame = () => new Promise<void>((ok) => requestAnimationFrame(() => setTimeout(ok, 5)));

  for (const sheet of [null, {}]) {
    test(`the stylesheets ${sheet ? 'in' : 'not in yet'}: it draws at once, once`, async () => {
      const l = Object.assign(document.createElement('link'), { rel: 'stylesheet' });
      Object.defineProperty(l, 'sheet', { value: sheet });
      document.head.append(l);
      const calls = start();
      expect(calls).toEqual([1]);
      document.dispatchEvent(new Event('readystatechange'));
      await frame();
      expect(calls).toEqual([1]);
    });
  }

  test('the document still parsing: it draws at its readystatechange, once', async () => {
    let state = 'loading';
    Object.defineProperty(document, 'readyState', { configurable: true, get: () => state });
    try {
      const calls = start();
      await frame();
      expect(calls).toEqual([]);
      state = 'interactive';
      document.dispatchEvent(new Event('readystatechange'));
      expect(calls).toEqual([1]);
      document.dispatchEvent(new Event('readystatechange'));
      await frame();
      expect(calls).toEqual([1]);
    } finally { delete (document as any).readyState; }
  });

  // (a cached first-render file can run before this file: the runtime then renders the page itself, and the draw draws
  // nothing; dom.ts `drawn` sets `sn$q` 0 at its first root, with a queue or without)
  test('the runtime started first (sn$q 0): it never draws', async () => {
    const g = globalThis as any;
    g.sn$q = 0;
    try {
      const calls = start();
      document.dispatchEvent(new Event('readystatechange'));
      await frame();
      expect(calls).toEqual([]);
    } finally { delete g.sn$q; }
  });

  // (a build's module: the first-render file inserted at once too, before the drawing (in flight before the page's
  // `load`, which then waits for it), a clone of the page's `<template id="sn-f">`'s script (FIRST_MARK); not after a
  // sign-in redirect)
  test('with the loader: the first-render file inserted at once when parsed, before the drawing; none signed out', async () => {
    for (const si of [false, true]) {
      const calls: string[] = [], added: string[] = [];
      const code = selfStart({ draw: 'D', done: 'n', go: 'g', ee: 'e' }, [], false, true).filter((l) => !l.startsWith('export ')).join('\n');
      const head = { append: (x: HTMLScriptElement) => { added.push(x.getAttribute('src')!); calls.push('load'); } };
      const doc = new Proxy(document, { get: (t, k) => (k == 'head' ? head : typeof (t as any)[k] == 'function' ? (t as any)[k].bind(t) : (t as any)[k]) });
      const t = document.createElement('template');
      t.id = FIRST_MARK;
      t.content.append(Object.assign(document.createElement('script'), { async: true }));
      t.content.firstElementChild!.setAttribute('src', '/assets/p-1.js');
      document.body.append(t);
      new Function('D', 'document', 'self', code)(() => calls.push('draw'), doc, si ? { sn$si: 1 } : {});
      // (synchronously: no frame waited for)
      expect({ calls, added }).toEqual(si ? { calls: ['draw'], added: [] } : { calls: ['load', 'draw'], added: ['/assets/p-1.js'] });
      doc.dispatchEvent(new Event('readystatechange'));
      await frame();
      t.remove();
      expect({ calls, added }).toEqual(si ? { calls: ['draw'], added: [] } : { calls: ['load', 'draw'], added: ['/assets/p-1.js'] });
    }
  });

  // (a page a server ended with its error text, `<body data-sn-failed>` (server.ts `errorTail`): no `sn-f` in its body;
  // nothing is drawn or loaded, nothing throws, the frame loop stops, as main's `parsed()` never resolved there)
  test('<body data-sn-failed>: it neither draws nor loads the first-render file', async () => {
    const calls: string[] = [];
    const head = { append: () => calls.push('load') };
    const doc = new Proxy(document, { get: (t, k) => (k == 'head' ? head : typeof (t as any)[k] == 'function' ? (t as any)[k].bind(t) : (t as any)[k]) });
    document.body.setAttribute('data-sn-failed', '');
    let raf = 0;
    try {
      const code = selfStart({ draw: 'D', done: 'n', go: 'g', ee: 'e' }, [], false, true).filter((l) => !l.startsWith('export ')).join('\n');
      new Function('D', 'document', 'self', 'requestAnimationFrame', code)(() => calls.push('draw'), doc, {}, (f: () => void) => { if (++raf < 5) requestAnimationFrame(f); });
      doc.dispatchEvent(new Event('readystatechange'));
      await frame();
      await frame();
      expect(calls).toEqual([]);
      expect(raf).toBe(1);
    } finally { document.body.removeAttribute('data-sn-failed'); }
  });

  // (the draw's templates parsed, `<template id="sn-d">` after them, the document still loading: it draws then; the
  // first-render file waits for the end of parsing, when `sn-f` and the templates the first render clones are in, and
  // is inserted in the readystatechange task that sees it, before the page's load)
  test('with the loader, at sn-d while still parsing: it draws at once, the first-render file at the end of parsing', async () => {
    let state = 'loading';
    Object.defineProperty(document, 'readyState', { configurable: true, get: () => state });
    const d = Object.assign(document.createElement('template'), { id: 'sn-d' });
    const calls: string[] = [];
    const head = { append: (x: HTMLScriptElement) => calls.push('load ' + x.getAttribute('src')) };
    const doc = new Proxy(document, { get: (t, k) => (k == 'head' ? head : typeof (t as any)[k] == 'function' ? (t as any)[k].bind(t) : (t as any)[k]) });
    let t: HTMLTemplateElement | null = null;
    try {
      const code = selfStart({ draw: 'D', done: 'n', go: 'g', ee: 'e' }, [], false, true).filter((l) => !l.startsWith('export ')).join('\n');
      new Function('D', 'document', 'self', code)(() => calls.push('draw'), doc, {});
      await frame();
      expect(calls).toEqual([]);
      document.body.append(d);
      await frame();
      expect(calls).toEqual(['draw']);
      // (`sn-f` after the first module's templates, parsed later)
      t = Object.assign(document.createElement('template'), { id: FIRST_MARK });
      t.content.append(document.createElement('script'));
      t.content.firstElementChild!.setAttribute('src', '/assets/p-1.js');
      document.body.append(t);
      await frame();
      expect(calls).toEqual(['draw']);
      state = 'interactive';
      document.dispatchEvent(new Event('readystatechange'));
      expect(calls).toEqual(['draw', 'load /assets/p-1.js']);
      state = 'complete';
      document.dispatchEvent(new Event('readystatechange'));
      await frame();
      expect(calls).toEqual(['draw', 'load /assets/p-1.js']);
    } finally { delete (document as any).readyState; d.remove(); t?.remove(); }
  });
});
