import { describe, expect, test } from 'vitest';
import { compile, compileParts, CODES, type ComplexityOptions } from '../../src/compiler/index.js';
import { complexityOf } from '../../src/project.js';

const files: Record<string, string> = {
  '/p/src/components/x-a.html': '<template data-sn-props=""><div><x-b></x-b></div></template>',
  '/p/src/components/x-b.html': '<template data-sn-props=""><div><x-a></x-a></div></template>',
  '/p/src/components/x-bad.html': '<template data-sn-props=""><p>\n  <b data-sn-txt="x"></b></p></template>',
  '/p/src/components/x-card.html': '<template data-sn-props="{ title: string }" data-sn-emits="{ pick: number }"><div><slot name="foot"></slot></div></template>',
  '/p/src/components/x-pic.html': '<template data-sn-props=""><img src="/a.png" width="1" height="1"></template>',
  '/p/partials/old.html': '<p></p>',
  '/p/content/posts/a.md': '---\ntitle: A\n---\n',
  '/p/src/layouts/x-shell.html': '<!doctype html><html data-sn-props=""><head></head><body><slot></slot></body></html>',
  '/p/src/components/x-close.html': '<template data-sn-props="{ cell: Slot<{ n: number }> }"><div><slot name="cell" data-sn-with="{ n: 1 }"><b></b></slot><slot name="cel" data-sn-with="{ n: 2 }"><i></i></slot></div></template>',
  '/p/src/components/x-oldslot.html': '<template data-sn-props=""><div><slot name="cell" data-sn-prop="{ n: 1 }"></slot></div></template>',
  '/p/src/components/x-cls.html': '<template data-sn-props="" class="x"><div></div></template>',
  '/p/src/components/x-two.html': '<template data-sn-props=""><p></p><p></p></template>',
  '/p/src/components/x-maybe.html': '<template data-sn-props="{ on?: boolean }"><template data-sn-if="on"><p></p></template></template>',
  '/p/src/components/x-fill.html': '<template data-sn-props="{ n: number }"><div></div></template>',
  '/p/src/components/x-fill.ts': 'export class XFill { connected() { this.root.textContent = String(this.props.n); } }',
};

const SPEC = { file: '/p/openapi.json', doc: {
  openapi: '3.0.3',
  paths: {
    '/api/c': { get: { parameters: [{ name: 'q', in: 'query' }], responses: { '200': { description: 'ok', content: { 'application/json': {
      schema: { type: 'object', properties: { contacts: { type: 'array', items: { $ref: '#/components/schemas/Contact' } }, total: { type: 'integer' } } } } } } } } },
    '/api/c/{id}/star': { post: { responses: { '200': { description: 'ok', content: { 'application/json': { schema: { type: 'object', properties: { contact: { $ref: '#/components/schemas/Contact' } } } } } } } } },
  },
  components: { schemas: { Contact: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' }, starred: { type: 'boolean' } } } } },
} };

interface Opts { check?: boolean; openapi?: boolean; complexity?: ComplexityOptions; collections?: boolean; helpers?: string[]; early?: boolean; components?: boolean }

function diags(html: string, o: Opts = {}) {
  return compile(html, {
    file: '/p/page.html', root: '/p', dev: false, check: o.check, openapi: o.openapi ? [SPEC] : undefined, complexity: o.complexity, 
    readFile: (p) => { if (!(p in files)) throw new Error('missing'); return files[p]!; },
    listFiles: (d) => Object.keys(files).filter((f) => f.startsWith(d.replace(/\/$/, '') + '/')),
    ...(o.collections ? { collections: new Map() } : {}),
    // every component of the app, as `project()` lists them
    ...(o.components ? { componentNames: Object.keys(files).filter((f) => f.startsWith('/p/src/components/') && f.endsWith('.html')).map((f) => f.slice(18, -5)) } : {}),
    // the early file, as a build compiles it (`sinter check` does not)
    ...(o.early ? { early: { module: null }, observe: true } : {}),
    helpers: { module: '/h.js', names: ['fmt', ...(o.helpers ?? [])], namespaces: { m: { module: '/m.js', members: ['inbox_title'] } } },
  }).diagnostics;
}

const R = `<sn-resource name="contacts" src="/api/c" key="id"></sn-resource>
  <sn-resource name="messages" src="/api/m" key="uid" paginate="{ keyset: {uid: $item.uid}, size: 5 }"></sn-resource>`;
const use = '<p data-sn-text="contacts.length + messages.length"></p>';

test('a helper named like a retired function is the app\'s own, in handlers as in bindings', () => {
  expect(diags('<form data-sn-post="/api/x" data-sn-then="reset()"><b tabindex="0" data-sn-on-click="close(1)" data-sn-text="patch(2)"></b></form>', { helpers: ['reset', 'close', 'patch'] })).toEqual([]);
});

test('a bare name nothing defines: the hint names the row field and the string', () => {
  const d = diags('<ul><template data-sn-for="r in [{ id: 1 }]" data-sn-key="id"><li></li></template></ul>').find((x) => x.code === 'SN201');
  expect(d!.hint).toBe("a row's field is read through its loop variable: `r.id`");
  expect(diags('<div data-sn-transition="hero"></div>').find((x) => x.code === 'SN201')!.hint).toBe("a fixed name is a string: `'hero'`");
});

test('a retired action has its own error: its options do not ask for an action', () => {
  expect(diags('<button data-sn-get="/api/x" data-sn-trigger="click"></button>').map((d) => d.code)).toEqual(['SN101']);
});

/** One failing fixture per diagnostic code; the message text is part of the public API. */
const cases: Array<[string, string, RegExp, Opts?]> = [
  ['SN101', '<p data-sn-txt="1"></p>', /`data-sn-txt` is not a sinter attribute. Did you mean `data-sn-text`\?/],
  ['SN101', '<button data-sn-post="/api/x" data-sn-apply="off"></button>', /`data-sn-apply` is renamed to `data-sn-write-through`/],
  ['SN101', '<x-card data-sn-prop="{ a: 1 }"></x-card>', /`data-sn-prop` is renamed to `data-sn-with`/],
  ['SN101', '<sn-resource name="p" src="/api/p" key="id"></sn-resource><p data-sn-text="p.length"></p><sn-sync src="/s"><sn-event name="e" resource="p" op="upsert" item="person"></sn-event></sn-sync>', /`item` is renamed to `value`, the value the change writes/],
  ['SN201', '<dialog id="d"></dialog><sn-sync src="/s"><sn-event name="x" then="close(\'d\')"></sn-event></sn-sync>', /`close\(\)` is renamed to `closeDialog\(\)`/],
  ['SN101', '<p data-sn-component="{}"></p>', /`data-sn-component` is renamed to `data-sn-props`/],
  ['SN101', '<sn-resource name="p" src="/api/p" key="id"></sn-resource><p data-sn-text="p.length"></p><sn-sync src="/s"><sn-event name="e" resource="p" op="upsert" value="$event.person" fallback></sn-event></sn-sync>', /`fallback` is gone: write the refresh as a second event of the same name/],
  ['SN101', '<button data-sn-get="/api/x"></button>', /`data-sn-get` is gone: data a GET loads is a resource/],
  ['SN101', '<form data-sn-on-dismiss="x = 1"></form>', /`data-sn-on-dismiss` is renamed to `data-sn-on-sn-dismiss`, as sinter's events are all `sn-…`/],
  ['SN101', '<script type="application/json" data-sn-data="contacts"></script>', /`data-sn-data` is renamed to `data-sn-resource`/],
  ['SN101', '<li data-sn-marked></li>', /`data-sn-marked` is set by sinter \(on the option a `data-sn-options` list marks\): style it with `\[data-sn-marked\]`/],
  ['SN303', `${R}<p data-sn-text="$meta.contacts.pending"></p>${use}`, /`\$meta\.contacts\.pending` is gone: an element shows its own request with `aria-busy`/],
  ['SN401', '<div data-sn-wait="on"></div>', /`data-sn-wait` takes `off`/],
  ['SN101', '<x-oldslot></x-oldslot>', /`data-sn-prop` is renamed to `data-sn-with`/],
  ['SN101', '<sn-component use="\'x-card\'" data-sn-prop="{ title: \'t\' }"></sn-component>', /`data-sn-prop` is renamed to `data-sn-with`/],
  ['SN101', '<x-cls></x-cls>', /`class` is not an attribute of `<template data-sn-props>`; it takes `data-sn-props` and `data-sn-emits`/],
  ['SN201', '<dialog id="d"></dialog><button data-sn-on-click="showModal(\'d\')"></button>', /`showModal\(\)` is renamed to `openDialog\(\)`/],
  ['SN201', '<dialog><button data-sn-on-click="close()"></button></dialog>', /`close\(\)` is renamed to `closeDialog\(\)`/],
  ['SN201', `${R}${use}<template data-sn-for="c in contacts"><b data-sn-on-click="patch(c, {})"></b></template>`, /`patch\(\)` is renamed to `merge\(\)`/],
  ['SN201', '<b data-sn-on-click="merge(x, {})"></b>', /`merge` is both a store function and a helper/, { helpers: ['merge'] }],
  ['SN201', '<form data-sn-post="/api/x" data-sn-then="reset()"></form>', /`reset\(\)` is gone: a form's fields follow their `data-sn-model` state/],
  ['SN102', '<div data-sn-for="x in [1]"></div>', /`data-sn-for` must be on a `<template>`/],
  ['SN104', '<div data-sn-state="{f: null}"><input type="file" data-sn-model="f"></div>', /does not support `type="file"`/],
  ['SN105', '<ul><!--sn 3--></ul>', /this comment is one of the forms sinter marks lists and branches with/],
  ['SN106', '<div data-sn-state="{ xs: [1] }"><textarea><template data-sn-for="x in xs"><i></i></template></textarea></div>', /a `<template data-sn-for>` inside `<textarea>` is text to the HTML parser/],
  ['SN201', `${R}${use}<p data-sn-text="contcts.length"></p>`, /`contcts` is not defined here. Did you mean `contacts`\?/],
  ['SN202', '<p data-sn-text="window.x"></p>', /`window` is a browser API/],
  ['SN203', '<div data-sn-state="{a: 1}"><p data-sn-text="a = 2"></p></div>', /value expressions cannot assign; move this to `data-sn-on-\*`/],
  ['SN204', '<div data-sn-state="{a: 1}"><button data-sn-post="/x" data-sn-optimistic="a = 2"></button></div>', /may only call `merge`, `upsert`, `remove`/],
  ['SN205', `${R}${use}<template data-sn-for="m in messages"><button data-sn-on-click="m.is_read = true"></button></template>`, /`m.is_read` mutates a resource. Use `merge\(m, \{…\}\)`/],
  ['SN206', '<p data-sn-text="m.inbox_titel()"></p>', /`m.inbox_titel` is not exported by namespace `m`. Did you mean `inbox_title`\?/],
  ['SN207', '<a data-sn-attr="{onclick: 1}"></a>', /`onclick` cannot be bound with `data-sn-attr`; use `data-sn-on-click`/],
  ['SN209', '<div data-sn-state="{ s: 1 }" data-sn-let="{ s: 2 }"><p data-sn-text="s"></p></div>', /`s` is already defined here; use another name/],
  ['SN209', '<sn-resource name="remove" src="/api/r" key="id"></sn-resource><p data-sn-text="1"></p>', /`remove` is a store function \(`remove\(\)`\); a resource cannot take its name/],
  ['SN210', '<select multiple data-sn-model="$url.tag"></select><input data-sn-model="$url.tag">', /`\$url.tag` is a list elsewhere on the page/],
  ['SN211', '<select multiple data-sn-model="$url.tag"></select><p data-sn-show="$url.tag"></p>', /`\$url.tag` is a list and always truthy; use `\$url.tag.length`/],
  ['SN212', `<button data-sn-on-click="$url.f = { a: 1 }"></button>`, /`\$url.f` holds a string \(or a list of strings\); an object cannot be written to it/],
  ['SN213', '<div data-sn-state="{ n: 1 }"><template data-sn-if="$el.isConnected"><i></i></template></div>', /`\$el` in a `data-sn-if`: the condition is marked by comments/],
  ['SN301', `${R}${use}<button data-sn-on-click="refresh(mesages)"></button>`, /resource `mesages` is not declared on this page/],
  ['SN209', `${R}${use}<sn-resource name="contacts" src="/x" key="id"></sn-resource>`, /resource `contacts` is declared twice/],
  ['SN303', `${R}${use}<p data-sn-text="$meta.contacts.loadng"></p>`, /`\$meta.contacts.loadng` is not a status field. Did you mean `loading`\?/],
  ['SN304', `${R}${use}<button data-sn-on-click="page(messages, 7)"></button>`, /keyset pagination cannot jump to a page number/],
  ['SN308', '<sn-resource name="c" src="/api/c" select="contcts"></sn-resource><p data-sn-text="c"></p>', /the response of `GET \/api\/c` has no `contcts`. Did you mean `contacts`\?/, { openapi: true }],
  ['SN306', '<x-a></x-a>', /`<x-a>` → `<x-b>` → `<x-a>` uses itself with no `data-sn-for` or `data-sn-if` template between/],
  ['SN309', '<dialog id="compose"></dialog><button data-sn-on-click="openDialog(\'compse\')"></button>', /no `<dialog id="compse">` on this page. Did you mean `compose`\?/],
  ['SN309', '<nav id="menu" popover></nav><button data-sn-on-click="closePopover(\'mneu\')"></button>', /no element with `popover` and `id="mneu"` on this page. Did you mean `menu`\?/],
  ['SN309', '<div id="menu"></div><button data-sn-on-click="closePopover(\'menu\')"></button>', /no element with `popover` and `id="menu"`/],
  ['SN310', '<button data-sn-call="archive(1)"></button>', /`archive` is not exported by the actions module/],
  ['SN309', `<span id="mark-read" data-sn-post="/x"></span><button data-sn-on-click="run('mark-raed')"></button>`, /no element `id="mark-raed"` on this page. Did you mean `mark-read`\?/],
  ['SN312', '<x-two></x-two>', /a component's root renders at most one element/],
  ['SN313', '<x-card data-sn-with="{ titel: 1 }"></x-card>', /`titel` is not a prop of `<x-card>`/],
  ['SN314', '<x-card data-sn-with="{ title: \'a\' }"><b slot="fot"></b></x-card>', /`<x-card>` has no slot `fot`/],
  ['SN315', '<x-card data-sn-with="{ title: \'a\' }" data-sn-on-pik="1"></x-card>', /`<x-card>` does not emit `pik`/],
  ['SN317', `${R}${use}<template data-sn-for="m in messages"><button data-sn-on-click="remove('messages', m)"></button></template>`, /`remove\(\)` takes the item, not a resource name/],
  ['SN318', '<!doctype html><html data-sn-props=""><head></head><body></body></html>', /`data-sn-props` on `<html>` belongs to a layout file/],
  ['SN318', '<p>x</p><x-shell></x-shell>', /a page that uses the layout `<x-shell>` is only its tag/],
  ['SN321', '<!doctype html><html><head><title>a</title><title>b</title></head><body></body></html>', /a second `<title>` in the head/],
  ['SN323', '<p data-sn-text="$site"></p>', /`\$site` is the site's root URL, and the build does not know the site's origin/],
  ['SN320', '<!doctype html><html><head><title>t</title><div></div></head><body></body></html>', /`<div>` cannot be in the `<head>`/],
  ['SN401', '<p data-sn-text="a +"></p>', /Unexpected token/],
  ['SN501', R + '<p data-sn-text="messages.length"></p>', /resource `contacts` is declared but never read/],
  ['SN502', '<p data-sn-text="Date.now()"></p>', /`Date.now\(\)` in a binding never updates. Use `\$now`/],
  ['SN503', `${R}${use}<template data-sn-for="c in contacts"><a data-sn-attr="{id: c.id}"></a></template>`, /`id` bound from data can shadow globals/],
  ['SN504', `${R}${use}`, /resource `contacts` has no type: expressions using it are not checked/, { check: true }],
  ['SN506', `${R}${use}<sn-sync src="/api/events"><sn-event name="contact_updated" resource="contacts" op="upsert" value="$event.contact"></sn-event></sn-sync>`, /event `contact_updated` has no type: expressions reading its payload are not checked/, { check: true }],
  ['SN507', '<div data-sn-state="{ a: 0 }"><button data-sn-on-click="a = 1; a = 2; a = 3; a = 4; a = 5" data-sn-text="a"></button></div>', /`data-sn-on-click` is too complex for markup: 5 statements in one handler \(limit `statements`: 4\)\. Move the logic into a helper/],
  ['SN334', '<div data-sn-state="{ v: true }"><x-maybe id="m" data-sn-with="{ on: v }"></x-maybe></div>', /`<x-maybe>`'s root may render nothing, so `id` on its tag would point at an element that may not exist/],
  ['SN333', '<div data-sn-state="{ v: 1 }"><template data-sn-text="v" data-sn-if="v"></template></div>', /`data-sn-text` and `data-sn-if` on one `<template>`/],
  ['SN535', '<x-close></x-close>', /`<slot name="cel">` in `<x-close>` is a tree placement.*Did you mean `cell`/],
  ['SN331', '<div><slot></slot></div>', /this `<slot>` is not in a component or a fill, so nothing fills it/],
  ['SN332', '<button data-sn-post="file:./post.txt"></button>', /`file:` is a source for `<sn-resource src>`/],
  ['SN340', '<!doctype html><html data-sn-path="/a/:x /b/:x" data-sn-for="post in posts"><head></head><body><sn-resource name="posts" src="file:/content/posts/*.md"></sn-resource><p data-sn-text="posts.length"></p></body></html>', /`data-sn-for` on `<html>` needs `data-sn-path` with exactly one pattern/],
  ['SN340', '<!doctype html><html data-sn-for="tenant in tenants"><head></head><body><sn-resource name="tenants" src="/api/tenants"></sn-resource><p data-sn-text="tenant.name"></p></body></html>', /`tenants` is not a build-time list of this page: an axis/],
  ['SN340', '<!doctype html><html data-sn-path="/blog/:year/:slug" data-sn-for="post in posts"><head></head><body><sn-resource name="posts" src="file:/content/posts/*.md"></sn-resource><p data-sn-text="post.slug"></p></body></html>', /has no `year` to fill `:year`/],
  ['SN342', '<sn-resource name="p" src="content:posts"></sn-resource><p data-sn-text="p.length"></p>', /`posts` is not a collection of the content module/, { collections: true }],
  ['SN344', '<sn-resource name="p" src="content:posts"></sn-resource><div data-sn-state="{ n: 0 }"><button data-sn-on-click="n++"></button><b data-sn-text="n + p.length"></b></div>', /browser code reads `p`, a collection/, { collections: true }],
  ['SN345', '<!doctype html><html data-sn-path="/blog/:slug" data-sn-for="post in posts"><head></head><body><sn-resource name="posts" src="file:/content/posts/*.md"></sn-resource><p data-sn-text="$url.slug"></p></body></html>', /`\$url\.slug` on a page per entry \(`data-sn-for` on `<html>`\)/],
  ['SN347', '<button data-sn-on-click="signOut()">out</button>', /no API of this app has one/],
  ['SN347', '<!doctype html><html data-sn-signed-in><head></head><body><p>x</p></body></html>', /`data-sn-signed-in` needs an API with a `token`/],
  ['SN346', '<aside data-sn-permanent="p"></aside><nav data-sn-permanent="p"></nav>', /is on two elements of this page/],
  ['SN541', '<aside data-sn-permanent="p" data-sn-state="{ t: 0 }"><audio data-sn-attr="{ muted: t }"></audio></aside>', /in a kept element is bound/],
  ['SN539', '<sn-resource name="r" src="file:/content/none/*.md"></sn-resource><p data-sn-text="r.length"></p>', /`file:\/content\/none\/\*\.md` matches no file/],
  ['SN532', '<div data-sn-state="{ xs: [1] }"><template data-sn-for="x in xs"><p id="row" data-sn-text="x"></p></template></div>', /`id="row"` is in markup that renders more than once \(a `data-sn-for` row\)/],
  ['SN531', '<div data-sn-state="{ u: \'a\' }"><button data-sn-post="/api/login" data-sn-body="JSON.stringify({ username: u })"></button></div>', /`data-sn-body` is already JSON text \(`JSON\.stringify\(…\)`\): sinter encodes the body, so the server would get a JSON string, not the object/],
  ['SN509', `<button id="save" data-sn-post="/x" data-sn-catch="run('save')"></button>`, /`run\(\)` cycle: `#save` `data-sn-catch` \(page.html:1\) runs `#save`, which starts the first step again/],
  ['SN513', '<div data-sn-state="{ dark: false }"><img alt="" data-sn-attr="{src: dark ? \'./logo-dark.png\' : \'./logo.png\'}"></div>', /`src` is bound to local images \(`\.\/logo-dark\.png`, `\.\/logo\.png`\), which are not optimized/],
  ['SN517', '<sn-resource name="c" src="/api/c" select="contacts"></sn-resource><p data-sn-text="c"></p>', /`GET \/api\/c` returns a list at `contacts`: resource `c` has no `key`, so it is one object holding the list/, { openapi: true }],
  ['SN543', '<x-fill data-sn-with="{ n: 1 }"></x-fill><p>after</p>', /`<x-fill>` is filled by its script at mount, after the first paint, where the early script renders what is around it/, { early: true }],
  ['SN542', '<sn-resource name="comments" src="/api/x" type="Comment[]"></sn-resource><div data-sn-state="{ c: null }"><button data-sn-on-click="upsert(comments, c)"></button></div>', /`upsert` on `comments` replaces the whole list with the item: resource `comments` has no `key`, and its `type` is `Comment\[\]`/],
  ['SN544', '<ul data-sn-state="{ n: 0 }"><li data-sn-on-click="n = n + 1">one</li></ul>', /`<li>` has a `data-sn-on-click` handler, but takes no focus/],
  ['SN545', '<div data-sn-state="{ saved: false }"><template data-sn-if="saved"><p role="status">Saved</p></template><button data-sn-on-click="saved = true">Save</button></div>', /live region \(`role="status"`\) is the top of a `data-sn-if` template/],
  ['SN546', '<img src="/a.png" width="1" height="1">', /`<img>` has no `alt`/],
  ['SN547', '<x-cards></x-cards>', /`<x-cards>` is not a component, so it stays a plain custom element; `<x-card>` is a component\. Did you mean `x-card`\?/, { components: true }],
  ['SN516', '<sn-resource name="c" src="/api/c" select="contacts"></sn-resource><p data-sn-text="$meta.c.live"></p>', /`\$meta\.c\.live` is always `null`: no `<sn-event resource="c">` on this page feeds `c`/],
  ['SN519', '<sn-resource name="a" src="/api/a?tag={$url.tag}" select="a" key="id" paginate="{ numbered: true, size: 2, model: $url.page }"></sn-resource><p data-sn-text="a.length"></p><a href="?page=2">2</a>', /`\?page=2` keeps only its own query: `tag`, which this page reads, is dropped when it is followed/],
  ['SN515', '<!doctype html><html data-sn-path="/page/"><head></head><body></body></html>', /`data-sn-path="\/page\/"` is the URL this page has anyway/],
  ['SN505', '<sn-resource name="c" src="/api/c?qq=1" select="contacts"></sn-resource><p data-sn-text="c"></p>', /`GET \/api\/c` declares no query parameter `qq`. Did you mean `q`\?/, { openapi: true }],
  ['SN510', `<sn-resource name="c" src="/api/c" select="contacts" key="id"></sn-resource><template data-sn-for="x in c"><button data-sn-post="/api/c/{x.id}/star" data-sn-then="merge(x, $result.contact)"></button></template>`,
    /`merge\(x, \$result\.contact\)` is what write-through does: the response of `POST \/api\/c\/\{id\}\/star` is `Contact`, which `c` holds; remove this write, or add `data-sn-write-through="off"` to keep it/, { openapi: true }],
];

/** Codes that do not come from compile(): `sinter check` runs TypeScript (SN208), loading a spec fails (SN307). Fixtures in test/check. */
const CHECK_ONLY = ['SN208', 'SN307', 'SN538'];
/** Codes that need an image host (the adapter's file analysis). Fixtures in test/compiler/images.test.ts. */
const IMAGES_ONLY = ['SN511', 'SN512', 'SN514'];
/** Codes for pages listed in `sinter({ static })`. Fixtures in test/compiler/static.test.ts. */
const STATIC_ONLY = ['SN322'];
/** Lazy packages (`sinter({ lazy })`): the app's modules and the build. Fixtures in test/lazy.test.ts and test/vite/lazy.test.ts. */
const LAZY_ONLY = ['SN324', 'SN325'];
/** `sinter({ apis })`: the option itself (test/apis.test.ts) and paths relative to an API (test/compiler/apis.test.ts). */
const APIS_ONLY = ['SN326', 'SN327', 'SN328', 'SN329', 'SN330', 'SN518'];
/** Codes that need the page's stylesheets (the adapter reads them). Fixtures in test/behaviour/reserve.test.ts. */
const STYLES_ONLY = ['SN529', 'SN530'];
/** Warnings of the Vite plugin, with no page position (`formatWarning`): SN521 in test/vite/page-urls.test.ts, SN523 in test/vite/build.test.ts, SN533 in test/vite/helpers-node.test.ts; SN534 (a helper call that does not fold) in test/behaviour/fold.test.ts, which needs the helpers loaded. */
const BUILD_ONLY = ['SN343', 'SN534', 'SN533', 'SN520', 'SN521', 'SN522', 'SN523', 'SN524', 'SN525', 'SN526', 'SN527', 'SN528'];
/** Component libraries (`sinter({ libraries })`): the packages (SN337, SN537) and their prefixes (SN337) are read from disk, uses of their components (SN339) need one. Fixtures in test/libraries.test.ts. */
const LIBRARY_ONLY = ['SN337', 'SN337', 'SN339', 'SN537'];
/** Codes of build-time expansion, which needs `prerender`: SN536 (the expansion limit) in test/compiler/unroll-nested.test.ts and test/compiler/constant-trees.test.ts. */
const PRERENDER_ONLY = ['SN536'];
/** With `sinter({ swap: true })` only: fixtures in test/compiler/permanent.test.ts; SN549 (an app module that runs again on each swap, the next back end's build and dev server) in test/vite/swap-once.test.ts. */
const SWAP_ONLY = ['SN540', 'SN549'];
/** The next back end's build and dev server, and render()/firstPaint() there: SN550 (the app's early module, which it never runs) in test/vite/early-unused.test.ts and test/next/testing.test.ts; SN551 (`data-sn-early="off"` leaves the draw with nothing to paint) in test/next/gen/draw-late.test.ts and test/vite/early-off-draw.test.ts. */
const NEXT_ONLY = ['SN550', 'SN551'];
/** The plugin's options, checked by `project()`: SN348 (an option that is removed) in test/apis.test.ts. */
const OPTIONS_ONLY = ['SN348'];
/** What the helpers' modules write into their parameters (`helperWrites`, read from their source): SN214 in test/behaviour/pure-helpers.test.ts. */
const HELPER_WRITES_ONLY = ['SN214'];
/** Where components' files are, read from the components folder by `project()`: SN349 in test/component-files.test.ts, test/libraries.test.ts and test/vite/components.test.ts. */
const LOCATION_ONLY = ['SN349'];
/** With `sinter({ explainWrites: true })` only: SN548 in test/compiler/explain-writes.test.ts. */
const EXPLAIN_ONLY = ['SN548'];
/** App modules' uses of the built-in messages, read by the Vite plugin's build: SN350 in test/vite/messages-reach.test.ts. */
const MESSAGES_ONLY = ['SN350'];
/** `sinter({ compute })`, checked by the Vite plugin's build against the helpers and `lazy`: SN351 in test/vite/compute.test.ts. */
const COMPUTE_ONLY = ['SN351'];

describe('every diagnostic code has a failing fixture', () => {
  test('all codes covered', () => {
    expect(new Set([...cases.map((c) => c[0]), ...CHECK_ONLY, ...IMAGES_ONLY, ...STATIC_ONLY, ...LAZY_ONLY, ...APIS_ONLY, ...BUILD_ONLY, ...STYLES_ONLY, ...PRERENDER_ONLY, ...LIBRARY_ONLY, ...SWAP_ONLY, ...NEXT_ONLY, ...OPTIONS_ONLY, ...LOCATION_ONLY, ...EXPLAIN_ONLY, ...HELPER_WRITES_ONLY, ...MESSAGES_ONLY, ...COMPUTE_ONLY])).toEqual(new Set(Object.keys(CODES)));
  });
  for (const [code, html, message, check] of cases) {
    test(code, () => {
      const d = diags(html, check).find((x) => x.code === code);
      expect(d, JSON.stringify(diags(html, check), null, 2)).toBeDefined();
      expect(d!.message).toMatch(message);
      expect(d!.severity).toBe(code >= 'SN500' ? 'warning' : 'error');
    });
  }
});

test('SN503 passes a value with a literal prefix', () => {
  const sn503 = (v: string) => diags(`${R}${use}<template data-sn-for="c in contacts"><a data-sn-attr="{${v}}"></a></template>`).filter((d) => d.code === 'SN503').length;
  expect(sn503("id: 'contact-' + c.id")).toBe(0);
  expect(sn503("name: 'c-' + c.id + '-x'")).toBe(0);
  expect(sn503('id: `contact-${c.id}`')).toBe(0);
  expect(sn503("id: c.id + '-x'")).toBe(1);
  expect(sn503("id: '' + c.id")).toBe(1);
  expect(sn503('id: `${c.id}-x`')).toBe(1);
  // a choice: each branch literal-prefixed, or no attribute at all
  expect(sn503("id: c.id ? 'contact-' + c.id : null")).toBe(0);
  expect(sn503("id: c.vip ? `vip-${c.id}` : c.id ? 'c-' + c.id : undefined")).toBe(0);
  expect(sn503("id: c.id ? 'contact-' + c.id : false")).toBe(0);
  expect(sn503("id: c.id ? 'contact-' + c.id : c.id")).toBe(1);
  expect(sn503("id: c.id ? c.id : null")).toBe(1);
  expect(sn503("id: c.id ? 'contact-' + c.id : ''")).toBe(1);
});

describe('sandbox gaps closed', () => {
  const codes = (html: string) => diags(html).filter((d) => d.severity === 'error').map((d) => `${d.code} ${d.message}`);
  test('a literal origin followed by a value needs its `/`', () => {
    expect(codes('<div data-sn-state="{x: 1}"><button data-sn-post="https://api.example.com{x}/p"></button></div>')).toEqual([expect.stringMatching(/^SN207 a URL template must start/)]);
    expect(codes('<div data-sn-state="{x: 1}"><button data-sn-post="https://api.example.com/{x}"></button></div>')).toEqual([]);
    expect(codes('<button data-sn-post="https://api.example.com"></button>')).toEqual([]);
  });
  test('Object.assign() on a resource item is a mutation; on state it is a write', () => {
    expect(codes(`${R}${use}<template data-sn-for="c in contacts"><button data-sn-on-click="Object.assign(c, {name: 'x'})"></button></template>`))
      .toEqual([expect.stringMatching(/^SN205 `Object.assign\(c, …\)` mutates a resource/)]);
    expect(codes('<div data-sn-state="{d: {a: 1}}"><p data-sn-text="Object.assign(d, {a: 2})"></p></div>'))
      .toEqual([expect.stringMatching(/^SN203 value expressions cannot change state; move `Object.assign\(\)`/)]);
    expect(codes('<div data-sn-state="{d: {a: 1}}"><button data-sn-on-click="Object.assign(d, {a: 2})"></button><p data-sn-text="d.a"></p></div>')).toEqual([]);
  });
  test('forbidden keys cannot be named as Object.* arguments', () => {
    expect(codes(`<p data-sn-text="Object.getOwnPropertyDescriptor(Object.getPrototypeOf(x => x), 'constructor').value"></p>`))
      .toEqual([expect.stringMatching(/^SN207 `'constructor'` is not allowed as an argument of `Object.getOwnPropertyDescriptor\(\)`/)]);
  });
});

test('refresh() with several resources: each a declared one', () => {
  const msgs = (h: string) => diags(`${R}${use}${h}`).map((d) => `${d.code} ${d.message}`);
  expect(msgs(`<button data-sn-on-click="refresh(contacts, messages)"></button>`)).toEqual([]);
  expect(msgs(`<button data-sn-on-click="refresh(contacts, mesages)"></button>`)).toEqual(['SN301 resource `mesages` is not declared on this page. Did you mean `messages`?']);
  expect(msgs(`<div data-sn-state="{ r: 'contacts' }"><button data-sn-on-click="refresh(contacts, r)"></button></div>`)).toEqual([`SN301 ${FORMS('refresh')}`]);
  // the form before 2026-11-20, a name as a string, says what to write
  expect(msgs(`<button data-sn-on-click="refresh('contacts', 'messages')"></button>`)).toEqual(["SN301 `refresh()` takes the resource, not its name: `'contacts'` is `contacts`", "SN301 `refresh()` takes the resource, not its name: `'messages'` is `messages`"]);
  expect(msgs(`<button data-sn-on-click="refresh()"></button>`)).toEqual([`SN301 ${FORMS('refresh')}`]);
});

const FORMS = (fn: string) => `\`${fn}()\` takes ${fn === 'refresh' ? 'resources' : 'a resource'}: a resource (\`refresh(people)\`), \`?:\`, \`||\` or \`??\` between resources, or a \`data-sn-let\` name that is one`;

describe('resource references: resources, ?:, ||, ?? and lets that are one', () => {
  const P = `<sn-resource name="messages" src="/api/m" key="uid" paginate="{ keyset: {uid: $item.uid}, size: 5 }"></sn-resource>
  <sn-resource name="results" src="/api/r" key="uid" paginate="{ numbered: true, size: 5 }"></sn-resource>
  <sn-resource name="jumps" src="/api/j" key="uid" paginate="{ keyset: {uid: $item.uid}, size: 5, jump: true }"></sn-resource>
  <sn-resource name="feed" src="/api/f" key="uid" paginate="{ append: {uid: $item.uid}, size: 5 }"></sn-resource>
  <sn-resource name="other" src="/api/o" key="id"></sn-resource>`;
  const msgs = (h: string, o: Opts = {}) => diags(`${P}<main data-sn-state="{ s: false, tab: 'messages' }">${h}</main>`, o).map((d) => `${d.code} ${d.message}`);
  const on = (h: string, lets = `{ shown: s ? results : messages }`) => msgs(`<div data-sn-let="${lets}"><button data-sn-on-click="${h}"></button></div>`).filter((m) => !m.startsWith('SN501'));

  test('?:, ||, ?? and lets: every name is checked like a literal, and counts as used', () => {
    expect(msgs(`<div data-sn-let="{ shown: s ? results : messages, list: s ? results : messages }"><p data-sn-text="list.length"></p>
      <button data-sn-on-click="page(shown, 'next'); refresh(shown, s ? jumps : feed); upsert(shown, $event.detail)"></button>
      <button data-sn-on-click="upsert((s ? other : messages) || other, 1); upsert((s ? messages : jumps) ?? feed, 1)"></button></div>`)).toEqual([]);
    expect(on(`page(s ? reslts : messages, 'next')`)).toEqual(expect.arrayContaining(['SN301 resource `reslts` is not declared on this page. Did you mean `results`?']));
    // a let's names: an unknown one is reported where the let is read
    expect(on(`refresh(shown)`, `{ shown: s ? mesages : results }`).filter((m) => m.startsWith('SN301'))).toEqual(['SN301 resource `mesages` is not declared on this page. Did you mean `messages`?']);
    // lets built from lets
    expect(on(`page(both, 'next')`, `{ a: results, both: s ? a : messages }`)).toEqual([]);
  });

  test('names that cannot be listed stay SN301, with the forms allowed', () => {
    expect(on(`page(tab, 'next')`)).toEqual([`SN301 ${FORMS('page')}`]);
    expect(on(`refresh(s && messages)`)).toEqual([`SN301 ${FORMS('refresh')}`]);
    expect(on(`upsert($event.detail, 1)`)).toEqual([`SN301 ${FORMS('upsert')}`]);
    expect(on(`upsert(s ? tab : messages, 1)`)).toEqual([`SN301 ${FORMS('upsert')}`]);
    expect(on(`upsert(String('messages'), 1)`)).toEqual([`SN301 ${FORMS('upsert')}`]);
  });

  test('page(): SN303 and SN304 for each name it can take', () => {
    expect(on(`page(s ? other : messages, 'next')`)).toEqual(['SN303 `other` has no `paginate`; `page()` needs a paginated resource']);
    // a page number: fine where every name can jump, SN304 where one is keyset without jump
    expect(on(`page(s ? results : jumps, 3)`)).toEqual([]);
    expect(on(`page(shown, 3)`)).toEqual(['SN304 keyset pagination cannot jump to a page number. Add `jump: true` to `paginate` if the server also accepts an offset, or use `numbered: true`']);
    expect(on(`page(s ? feed : messages, 'prev')`)).toEqual(['SN304 `append` pagination only supports `page(…, \'next\')`']);
    expect(on(`page(s ? feed : messages, 'next')`)).toEqual([]);
  });

  test('computed $meta keys: checked for each name when they can be listed, otherwise accepted', () => {
    const text = (x: string, lets?: string) => msgs(`<div data-sn-let="${lets ?? `{ shown: s ? results : messages }`}"><p data-sn-text="${x}"></p></div>`).filter((m) => !m.startsWith('SN501'));
    expect(text(`$meta[shown].hasNext`)).toEqual([]);
    expect(text(`$meta[shown].hasNxt`)).toEqual([
      'SN303 `$meta.results.hasNxt` is not a status field. Did you mean `hasNext`?',
      'SN303 `$meta.messages.hasNxt` is not a status field. Did you mean `hasNext`?',
    ]);
    expect(text(`$meta[s ? reslts : messages].loading`)).toEqual(['SN301 resource `reslts` is not declared on this page. Did you mean `results`?']);
    expect(text(`$meta[s ? other : results].page`)).toEqual(['SN303 `$meta.other.page` is a pagination field, but `other` has no `paginate`']);
    expect(text(`$meta[s ? jumps : messages].page`)).toEqual(['SN303 `$meta.messages.page` exists only on a numbered list (`paginate="{ numbered: true, … }"`), or a keyset list with `jump: true`']);
    // other computed keys: accepted, unchecked
    expect(text(`$meta[tab].hasNxt`)).toEqual([]);
  });

  test('one mistake in a $meta chain, one diagnostic, however long the chain', () => {
    const text = (x: string) => msgs(`<p data-sn-text="${x}"></p><p data-sn-text="other.length"></p>`).filter((m) => !m.startsWith('SN501'));
    const named = 'SN301 `$meta[…]` takes the resource, not its name: `$meta[s ? \'messages\' : \'other\']` is `$meta[s ? messages : other]`';
    expect(text(`$meta[s ? 'messages' : 'other'].loading`)).toEqual([named]);
    expect(text(`$meta[s ? 'messages' : 'other']?.loading.x`)).toEqual([named]);
    expect(text(`$meta[s ? mesages : other].loading.x`)).toEqual(['SN301 resource `mesages` is not declared on this page. Did you mean `messages`?']);
    expect(text(`$meta.other.loadng.toString()`)).toEqual(['SN303 `$meta.other.loadng` is not a status field. Did you mean `loading`?']);
    expect(text(`$meta.other.pending.x.y`)).toEqual(['SN303 `$meta.other.pending` is gone: an element shows its own request with `aria-busy` (`[aria-busy=true]` in CSS), optimistic or not']);
    expect(text(`$meta.other.live.x`)).toEqual(['SN516 `$meta.other.live` is always `null`: no `<sn-event resource="other">` on this page feeds `other`']);
    expect(text(`$meta[s ? other : messages].loadng.x`)).toEqual([
      'SN303 `$meta.other.loadng` is not a status field. Did you mean `loading`?',
      'SN303 `$meta.messages.loadng` is not a status field. Did you mean `loading`?',
    ]);
  });

  test('dependencies: a listable $meta key reads only those resources\' status', () => {
    const r = compileParts(`${P}<main data-sn-state="{ s: false, tab: 'x' }" data-sn-let="{ shown: s ? results : messages }"><p data-sn-text="$meta[shown].hasNext"></p><p data-sn-text="$meta[tab].loading"></p><p data-sn-text="results.length + messages.length + jumps.length + feed.length + other.length"></p></main>`, {
      file: '/p/page.html', root: '/p', dev: false, readFile: () => '', helpers: { module: '/h.js', names: [], namespaces: {} },
    });
    expect(r.diagnostics).toEqual([]);
    // the compiler's IR keeps the paths as strings (the page module numbers them)
    const deps = r.ir.roots.flatMap((n) => n.b.flatMap((b) => (b.d ?? []) as string[])).filter((d) => d.startsWith('$meta'));
    expect(deps).toEqual(expect.arrayContaining(['$meta.results.hasNext', '$meta.messages.hasNext', '$meta']));
    expect(deps).not.toContain('$meta.other.hasNext');
  });

  test('SN501: a resource only named through a store call or a listable $meta key is used', () => {
    const unused = (h: string) => diags(`<sn-resource name="a" src="/a" key="id"></sn-resource><sn-resource name="b" src="/b" key="id"></sn-resource>
      <div data-sn-state="{ s: false }">${h}</div>`).filter((d) => d.code === 'SN501').map((d) => d.message);
    expect(unused(`<button data-sn-on-click="refresh(s ? a : b)"></button>`)).toEqual([]);
    expect(unused(`<p data-sn-text="$meta[s ? a : b].loading"></p>`)).toEqual([]);
    expect(unused(`<button data-sn-on-click="refresh(a)"></button>`)).toEqual(['resource `b` is declared but never read']);
  });

  test('SN509: refresh() through a let adds an edge for each name', () => {
    const html = `<sn-resource name="a" src="/a" key="id" then="run('go')"></sn-resource><sn-resource name="b" src="/b" key="id"></sn-resource>
      <div data-sn-state="{ s: false }" data-sn-let="{ which: s ? b : a }"><span id="go" data-sn-post="/x" data-sn-then="refresh(which)"></span><p data-sn-text="b.length"></p></div>`;
    expect(diags(html).filter((d) => d.code === 'SN509').map((d) => d.message)).toEqual([expect.stringMatching(/cycle/)]);
  });
});

describe('<sn-event then>', () => {
  const codes = (events: string) => diags(`${R}${use}<dialog id="detail"></dialog><main data-sn-state="{ sel: null }"><p data-sn-text="sel"></p>
    <sn-sync src="/api/events">${events}</sn-sync></main>`).filter((d) => d.severity === 'error').map((d) => `${d.code} ${d.message}`);
  test('a handler: state writes, store functions and the payload, $event; with `then`, resource and op may be left out', () => {
    expect(codes(`<sn-event name="r" resource="contacts" op="remove" then="sel?.id === $event.id && (sel = null, closeDialog('detail')); refresh(messages)"></sn-event>`)).toEqual([]);
    expect(codes(`<sn-event name="n" then="sel = $event.id"></sn-event>`)).toEqual([]);
    // a payload field read bare, the form before 2026-11-20, names `$event`
    expect(codes(`<sn-event name="n" then="sel = id"></sn-event>`)).toEqual(["SN201 `id` is renamed to `$event.id`: an `<sn-event>`'s payload is `$event`"]);
  });
  test('data-sn-let names around the sync resolve as anywhere; they cannot be assigned', () => {
    const lets = (events: string) => diags(`${R}${use}<main data-sn-state="{ sel: null }" data-sn-let="{ open: sel, tag: $el.id }"><p data-sn-text="open + tag"></p>
      <sn-sync src="/api/events">${events}</sn-sync></main>`).filter((d) => d.severity === 'error').map((d) => `${d.code} ${d.message}`);
    expect(lets(`<sn-event name="n" when="open && open.id === $event.id" then="open && sel === open && refresh(messages)"></sn-event>`)).toEqual([]);
    expect(lets(`<sn-event name="n" then="open = $event.id"></sn-event>`)).toEqual(['SN203 `open` is derived (`data-sn-let`) and cannot be assigned; assign the state it is computed from']);
    expect(lets(`<sn-event name="n" then="sel = tag"></sn-event>`)).toEqual(['SN201 `tag` (`data-sn-let`) reads `$el`, and `<sn-event>` has no element']);
    const parts = compileParts(`${R}${use}<main data-sn-state="{ sel: null }" data-sn-let="{ open: sel }"><p data-sn-text="open"></p>
      <sn-sync src="/api/events"><sn-event name="n" then="sel = open || $event.id"></sn-event></sn-sync></main>`, {
      file: '/p/page.html', root: '/p', dev: false, readFile: () => '', helpers: { module: null, names: [], namespaces: {} },
    });
    expect(parts.fns.find((f) => f.includes('$.$p.id'))).toContain('$.$s0.sel || $.$p.id');
  });
  test('errors: unknown dialogs, element-less store functions, payload writes, a misspelt attribute', () => {
    expect(codes(`<sn-event name="n" then="closeDialog('detial')"></sn-event>`)).toEqual([expect.stringMatching(/^SN309 no `<dialog id="detial">` on this page. Did you mean `detail`\?/)]);
    expect(codes(`<sn-event name="n" then="closeDialog(); emit('x')"></sn-event>`)).toEqual([
      "SN203 `closeDialog()` needs an element; an `<sn-event>` handler has none: name the dialog, `closeDialog('id')`",
      'SN203 `emit()` needs an element; an `<sn-event>` handler has none',
    ]);
    expect(codes(`<sn-event name="n" then="closePopover()"></sn-event>`)).toEqual([
      "SN203 `closePopover()` needs an element; an `<sn-event>` handler has none: name the popover, `closePopover('id')`",
    ]);
    expect(codes(`<sn-event name="n" then="$event.id = 2"></sn-event>`)).toEqual([expect.stringMatching(/^SN203 `\$event\.id` cannot be assigned/)]);
    expect(codes(`<sn-event name="r" resource="contacts" op="remove" thn="sel = null"></sn-event>`))
      .toEqual(['SN101 `thn` is not an attribute of `<sn-event>`. Did you mean `then`?']);
  });
});

describe('data-sn-attr with data-sn-model', () => {
  const codes = (html: string) => diags(`<div data-sn-state="{ v: '', on: false, list: [] }">${html}</div>`).filter((d) => d.severity === 'error').map((d) => `${d.code} ${d.message}`);
  test('the state the model writes cannot also be bound', () => {
    expect(codes(`<input data-sn-model="v" data-sn-attr="{value: v}">`))
      .toEqual(["SN102 `value` is the control state `data-sn-model` writes; set it through the model's state, not `data-sn-attr`"]);
    expect(codes(`<input type="checkbox" data-sn-model="on" data-sn-attr="{checked: on}">`))
      .toEqual(["SN102 `checked` is the control state `data-sn-model` writes; set it through the model's state, not `data-sn-attr`"]);
  });
  test('a checkbox list binds `value` (what the model collects) and `indeterminate`', () => {
    expect(codes(`<input type="checkbox" data-sn-model="list" data-sn-attr="{value: 'a', indeterminate: !list.length}">`)).toEqual([]);
  });
});

describe('<sn-resource then>', () => {
  const codes = (then: string, attrs = '') => diags(`<dialog id="detail"></dialog><main data-sn-state="{ sel: null }"><p data-sn-text="sel + c.length"></p>
    <sn-resource name="c" src="/api/c" key="id" ${attrs} then="${then}"></sn-resource></main>`).filter((d) => d.severity === 'error').map((d) => `${d.code} ${d.message}`);
  test('a handler: $result, state writes, store functions and resources', () => {
    expect(codes("sel = $result[0]; c.length && openDialog('detail'); closeDialog('detail'); refresh(c)")).toEqual([]);
  });
  test('errors: element-less store functions, $event, value-only places, a misspelt attribute', () => {
    expect(codes("closeDialog(); emit('x')")).toEqual([
      "SN203 `closeDialog()` needs an element; an `<sn-resource>` handler has none: name the dialog, `closeDialog('id')`",
      'SN203 `emit()` needs an element; an `<sn-resource>` handler has none',
    ]);
    expect(codes('$event.x')).toEqual([expect.stringMatching(/^SN201 `\$event` is not available here/)]);
    expect(codes('$error')).toEqual([expect.stringMatching(/^SN201 `\$error` is not available here/)]);
    expect(codes("openDialog('detial')")).toEqual([expect.stringMatching(/^SN309 no `<dialog id="detial">` on this page/)]);
    expect(codes('let x = 1')).toEqual([expect.stringMatching(/^SN203 handlers cannot contain declarations/)]);
    expect(diags('<sn-resource name="c" src="/api/c" key="id" thn="x"></sn-resource><p data-sn-text="c.length"></p>').map((d) => `${d.code} ${d.message}`))
      .toEqual(['SN101 `thn` is not an attribute of `<sn-resource>`. Did you mean `then`?']);
  });
  test('a resource with `then` is used (SN501), whether or not the handler reads `$result`', () => {
    // the spec's pattern: a resource loaded only for its `then`
    const sn501 = (then: string) => diags(`<dialog id="mail-compose"></dialog><main data-sn-state="{ compose: null, seen: false }">
      <sn-resource name="pending" src="/api/pending" then="${then}"></sn-resource><p data-sn-text="compose"></p></main>`).filter((d) => d.code === 'SN501');
    expect(sn501("compose = $result ?? compose; $result && openDialog('mail-compose')")).toEqual([]);
    expect(sn501('seen = true')).toEqual([]);
    expect(diags('<sn-resource name="pending" src="/api/pending"></sn-resource><p data-sn-text="1"></p>').map((d) => d.code)).toEqual(['SN501']);
  });
  test('$result is only for `then`: other resource expressions refuse it', () => {
    expect(codes('', 'when="$result"').filter((c) => !c.startsWith('SN401'))).toEqual([expect.stringMatching(/^SN201 `\$result` is not available here/)]);
  });
});

describe('positions', () => {
  test('point into the attribute value', () => {
    const d = diags('<div>\n  <p data-sn-text="1 + contcts"></p>\n</div>')[0]!;
    expect([d.line, d.col]).toEqual([2, 24]);
  });
  test('point into the component, followed by where it is used', () => {
    const d = diags('<div>\n<x-bad></x-bad></div>')[0]!;
    expect(d.file).toBe('/p/src/components/x-bad.html');
    expect(d.line).toBe(2);
    expect(d.message).toContain('included from page.html:2');
  });
});

describe('SN207 unsafe sinks', () => {
  const sinks: Array<[string, RegExp]> = [
    ['<a data-sn-attr="{[k]: 1}"></a>', /keys must be literal/],
    ['<div data-sn-state="{o: {}}"><a data-sn-attr="{...o}"></a></div>', /spread/],
    ['<a data-sn-attr="{style: 1}"></a>', /use `data-sn-style`/],
    ['<iframe data-sn-attr="{srcdoc: 1}"></iframe>', /cannot carry sinter bindings/],
    ['<div data-sn-attr="{srcdoc: 1}"></div>', /`srcdoc` cannot be bound/],
    ['<x-el data-sn-with="{innerHTML: 1}"></x-el>', /`innerHTML` cannot be set/],
    ['<div data-sn-style="{[k]: 1}"></div>', /keys must be literal/],
    ['<script data-sn-text="1"></script>', /cannot carry sinter bindings/],
    ['<svg><animate data-sn-attr="{to: 1}"></animate></svg>', /cannot carry sinter bindings/],
    ['<button data-sn-post="{u}/x"></button>', /must start with a literal same-origin path/],
    ['<button data-sn-post="//evil.example/x"></button>', /must start with a literal same-origin path/],
    ['<input type="password" data-sn-state="{p: 1}" data-sn-model="p" data-sn-persist="p">', /refused on password/],
    ['<div data-sn-state="{c: 1}"><input autocomplete="cc-number" data-sn-model="c" data-sn-persist="c"></div>', /refused on password/],
    ['<p data-sn-text="x.constructor"></p>', /`\.constructor` is not allowed|not defined/],
  ];
  for (const [html, msg] of sinks) {
    test(html, () => {
      const all = diags(html);
      expect(all.some((d) => msg.test(d.message)), JSON.stringify(all, null, 2)).toBe(true);
    });
  }
});

describe('data-sn-path', () => {
  test('path parameters are read-only', () => {
    const d = diags('<html data-sn-path="/article/:slug"><body><button data-sn-on-click="$url.slug = 1; $url.page = 2"></button></body></html>');
    expect(d.map((x) => x.code)).toEqual(['SN203']);
    expect(d[0]!.message).toMatch(/`\$url.slug` is a path parameter/);
  });
  test('belongs on <html> and takes patterns', () => {
    expect(diags('<div data-sn-path="/a"></div>')[0]!.code).toBe('SN102');
    expect(diags('<html data-sn-path="article/:slug /a/:__proto__ //x"></html>').map((x) => x.code)).toEqual(['SN401', 'SN401', 'SN401']);
  });
});

describe('$url models', () => {
  const parts = (html: string) => compileParts(html, { file: '/p/page.html', root: '/p', dev: false, helpers: { module: null, names: [], namespaces: {} }, readFile: () => { throw new Error('missing'); } });
  test('a model takes a URL parameter; the setter writes through $u with the kind of its control', () => {
    const p = parts('<input type="search" data-sn-model="$url.q"><select data-sn-model="$url.sort"><option>a</option></select><input type="number" data-sn-model="$url.n">');
    expect(p.diagnostics).toEqual([]);
    expect(p.features).toContain('location');
    expect(p.fns.filter((f) => f.includes('$u('))).toEqual([
      '($, v) => (($) => {$.$u("q", $.$url.q = $.$event, 2)\n})(Object.assign(Object.create($), { $event: v }))',
      '($, v) => (($) => {$.$u("sort", $.$url.sort = $.$event, 4)\n})(Object.assign(Object.create($), { $event: v }))',
      '($, v) => (($) => {$.$u("n", $.$url.n = $.$event, 3)\n})(Object.assign(Object.create($), { $event: v }))',
    ]);
  });
  test('a path parameter, a nested path or persist is refused', () => {
    const d = diags('<html data-sn-path="/a/:slug"><body><input data-sn-model="$url.slug"><input data-sn-model="$url.a.b"></body></html>');
    expect(d.map((x) => x.code)).toEqual(['SN203', 'SN203']);
    expect(d[0]!.message).toMatch(/`\$url.slug` is a path parameter/);
    const p = diags('<input data-sn-model="$url.q" data-sn-persist="q">');
    expect(p.map((x) => [x.code, x.message])).toEqual([['SN102', '`data-sn-persist` on a `$url` model: the URL already keeps this value']]);
    expect(diags('<input data-sn-model="$now">')[0]!.message).toBe('`data-sn-model` takes a state path or a URL parameter such as `q` or `$url.q`');
  });
  test('the typing module only for a text or number model on $url; handlers and choices need location alone', () => {
    expect(parts('<input data-sn-model="$url.q">').features).toEqual(expect.arrayContaining(['location', 'typing']));
    expect(parts('<input type="range" data-sn-model="$url.v">').features).toContain('typing');
    const none = parts('<select data-sn-model="$url.s"><option>a</option></select><button data-sn-on-click="$url.t = 1">t</button><input data-sn-model="q">');
    expect(none.features).toContain('location');
    expect(none.features).not.toContain('typing');
  });
  test('a handler on `input` of a checkbox, radio or select is a choice (4); on a text field or higher up, the event decides', () => {
    const p = parts('<input type="checkbox" data-sn-on-input="$url.a = $el.checked"><select data-sn-on-input="$url.b = $el.value"></select><input data-sn-on-input="$url.c = $el.value"><div data-sn-on-input="$url.d = 1"></div>');
    expect(p.fns.filter((f) => f.includes('$u(')).map((f) => /\$u\("(\w)".*?(, \d)?\)\n/s.exec(f)!.slice(1).join(''))).toEqual(['a, 4', 'b, 4', 'c', 'd']);
  });
  test('a handler on `change` of a checkbox, radio or select is a choice (4) too, so it pushes for untrusted events (Playwright\'s selectOption()); on a text field or higher up, the event decides', () => {
    const p = parts('<select data-sn-on-change="$url.a = $el.value"></select><input type="radio" data-sn-on-change="$url.b = 1"><input data-sn-on-change="$url.c = $el.value"><div data-sn-on-change="$url.d = 1"></div>');
    expect(p.fns.filter((f) => f.includes('$u(')).map((f) => /\$u\("(\w)".*?(, \d)?\)\n/s.exec(f)!.slice(1).join(''))).toEqual(['a, 4', 'b, 4', 'c', 'd']);
  });
  test('a write to an array parameter goes through $l, decided at build time', () => {
    const p = parts('<select multiple data-sn-model="$url.tag"></select><button data-sn-on-click="$url.tag = []; $url.q = 1">x</button>');
    const code = p.fns.filter((f) => /\$[ul]\(/.test(f)).join('\n');
    expect(code).toContain('$.$l("tag", $.$url.tag = $.$event, 4)');
    expect(code).toContain('$.$l("tag", $.$url.tag = [])');
    expect(code).toContain('$.$u("q", $.$url.q = 1)');
    expect(code).not.toContain('$.$u("tag"');
  });
});

describe('$url array parameters', () => {
  const parts = (html: string) => compileParts(html, { file: '/p/page.html', root: '/p', dev: false, helpers: { module: null, names: [], namespaces: {} }, readFile: () => { throw new Error('missing'); } });
  test('a <select multiple> or a checkbox with a value makes a list; the IR lists them', () => {
    const p = parts('<select multiple data-sn-model="$url.tag"></select><input type="checkbox" value="a" data-sn-model="$url.f"><input type="checkbox" data-sn-model="$url.on"><template data-sn-if="$url.on"><p></p></template>');
    expect(p.diagnostics).toEqual([]);
    expect(p.ir.urlArrays).toEqual(['f', 'tag']);
  });
  test('bound as a list and as one value; a list literal written to one value (SN210)', () => {
    const d = diags('<select multiple data-sn-model="$url.tag"></select><input data-sn-model="$url.tag"><button data-sn-on-click="$url.q = [1]; $url.tag = [\'a\']; $url.tag = \'b\'"></button>');
    expect(d.map((x) => [x.code, x.message])).toEqual([
      ['SN210', '`$url.tag` is a list elsewhere on the page (a `<select multiple>` or a checkbox with a `value`), and one value here; bind it as a list everywhere'],
      ['SN210', '`$url.q` is one value (no `<select multiple>` or checkbox with a `value` binds it), and a list is written to it; write one value'],
    ]);
  });
  test('a bare list in a condition (SN211)', () => {
    const d = diags(`<select multiple data-sn-model="$url.tag"></select>
      <template data-sn-if="$url.tag"><p></p></template><p data-sn-show="$url.tag.length"></p><p data-sn-text="$url.tag ? 1 : 2"></p><p data-sn-text="!$url.tag"></p><p data-sn-text="$url.tag && 1"></p><p data-sn-text="$url.tag || []"></p>
      <sn-resource name="a" src="/a" when="$url.tag"></sn-resource><p data-sn-text="a"></p>`);
    expect(d.map((x) => x.code)).toEqual(['SN211', 'SN211', 'SN211', 'SN211', 'SN211', 'SN211']);
    expect(d[0]!.message).toBe('`$url.tag` is a list and always truthy; use `$url.tag.length`');
  });
});

describe('expressions', () => {
  test('parenthesized expressions parse to their closing parenthesis', () => {
    expect(diags('<div data-sn-state="{xs: [], b: 1}"><template data-sn-for="a in (b ? xs : [])" data-sn-key="a"><i data-sn-text="(a)"></i></template></div>')).toEqual([]);
    expect(diags('<p data-sn-text="(1) )"></p>')[0]!.code).toBe('SN401');
  });
  test('globals: JavaScript yes, browser no; meta tools refused', () => {
    expect(diags('<p data-sn-text="Math.max(1, new Date(0).getTime(), JSON.stringify([]).length)"></p>')).toEqual([]);
    expect(diags('<p data-sn-text="fetch(1)"></p>')[0]!.code).toBe('SN202');
    expect(diags('<p data-sn-text="eval(1)"></p>')[0]!.code).toBe('SN202');
    expect(diags('<p data-sn-text="Reflect.ownKeys({})"></p>')[0]!.code).toBe('SN202');
  });
  test('handlers refuse declarations and loops', () => {
    expect(diags('<button data-sn-on-click="let a = 1"></button>')[0]!.code).toBe('SN203');
    expect(diags('<button data-sn-on-click="for (;;) {}"></button>')[0]!.code).toBe('SN203');
  });
  test('assignment only to state, $url params and $locale', () => {
    expect(diags('<button data-sn-on-click="$url.tab = 1; $locale = \'de\'"></button>')).toEqual([]);
    expect(diags('<button data-sn-on-click="Math.x = 1"></button>')[0]!.code).toBe('SN203');
  });
  test('magic names are only available where documented', () => {
    expect(diags('<p data-sn-text="$result"></p>')[0]!.message).toMatch(/not available here/);
    expect(diags('<button data-sn-post="/x" data-sn-then="$result"></button>')).toEqual([]);
  });
  test('SN506 names the payload type to write: the item field typed as the resource\'s item', () => {
    const hint = (resource: string, ev: string) => diags(`${resource}<p data-sn-text="contacts.length"></p><sn-sync src="/api/events">${ev}</sn-sync>`, { check: true })
      .find((d) => d.code === 'SN506')?.hint;
    const typed = '<sn-resource name="contacts" src="/api/c" key="id" type="Contact[]"></sn-resource>';
    expect(hint(typed, '<sn-event name="contact.updated" resource="contacts" op="upsert" value="$event.contact"></sn-event>'))
      .toBe('add `type="{ contact: Contact }"`, the payload\'s fields (a type from the types module may be named), or `type="any"` to leave it unchecked');
    expect(hint(typed.replace('Contact[]', 'Array<Contact>'), '<sn-event name="u" resource="contacts" op="upsert" value="$event.contact"></sn-event>')).toMatch(/^add `type="\{ contact: Contact \}"`/);
    // the sync before the resource it feeds
    expect(diags(`<sn-sync src="/api/events"><sn-event name="u" resource="contacts" op="upsert" value="$event.contact"></sn-event></sn-sync>${typed}<p data-sn-text="contacts.length"></p>`, { check: true })
      .find((d) => d.code === 'SN506')?.hint).toMatch(/^add `type="\{ contact: Contact \}"`/);
    // an untyped resource, and an item that is not one payload field
    expect(hint(typed.replace(' type="Contact[]"', ''), '<sn-event name="u" resource="contacts" op="upsert" value="$event.contact"></sn-event>')).toMatch(/^add `type="\{ contact: … \}"`/);
    expect(hint(typed, '<sn-event name="d" resource="contacts" op="remove" when="id > 0"></sn-event>')).toMatch(/^add `type="\{ id: number; … \}"`/);
  });
  test('SN531 only for a body that is a JSON.stringify call: objects and other strings pass; a POST resource\'s body too', () => {
    const codes = (html: string) => diags(html).map((d) => d.code);
    expect(codes('<div data-sn-state="{ u: \'a\' }"><button data-sn-post="/api/login" data-sn-body="{ username: u }"></button></div>')).not.toContain('SN531');
    expect(codes('<div data-sn-state="{ u: \'a\' }"><button data-sn-post="/api/notes" data-sn-body="u + \'!\'"></button></div>')).not.toContain('SN531');
    expect(codes('<div data-sn-state="{ q: \'a\' }"><sn-resource name="found" src="/api/find" method="POST" body="JSON.stringify({ q })"></sn-resource><p data-sn-text="found"></p></div>')).toContain('SN531');
  });
  test('resource mutators are SN205 with the merge() hint', () => {
    const d = diags(`${R}${use}<button data-sn-on-click="contacts.push(1)"></button>`);
    expect(d.find((x) => x.code === 'SN205')).toBeDefined();
  });
});

test('output is byte-identical for the same input', () => {
  const html = `${R}${use}<div data-sn-state="{q: ''}"><input data-sn-model="q"></div>`;
  const opts = { file: '/p/page.html', root: '/p', dev: false, readFile: () => '', helpers: { module: null, names: [], namespaces: {} } };
  expect(compile(html, opts)).toEqual(compile(html, opts));
});

test('a data-sn-let name cannot be assigned or shadowed', () => {
  const ds = (html: string) => compile(html, {
    file: '/p/page.html', root: '/p', dev: false, readFile: () => { throw new Error('missing'); },
    helpers: { module: '/h.js', names: [], namespaces: {} },
  }).diagnostics.map((d) => d.message);
  expect(ds('<div data-sn-state="{ a: 1 }" data-sn-let="{ b: a + 1 }"><button data-sn-on-click="b = 3"></button></div>'))
    .toEqual([expect.stringMatching(/`b` is derived \(`data-sn-let`\) and cannot be assigned/)]);
  expect(ds('<div data-sn-let="{ b: 1 }"><template data-sn-for="b in [1]" data-sn-key="b"><i></i></template></div>'))
    .toEqual([expect.stringMatching(/`b` is already defined here by `data-sn-let`/)]);
});

test('data-sn-debounce-<event> needs that handler and milliseconds', () => {
  const ds = (html: string) => compile(html, {
    file: '/p/page.html', root: '/p', dev: false, readFile: () => { throw new Error('missing'); },
    helpers: { module: '/h.js', names: [], namespaces: {} },
  }).diagnostics.map((d) => `${d.code} ${d.message}`);
  expect(ds('<div data-sn-state="{ a: 0 }"><input data-sn-debounce-input="200" data-sn-on-change="a++"></div>'))
    .toEqual(['SN102 `data-sn-debounce-input` needs a `data-sn-on-input` handler on the same element']);
  expect(ds('<div data-sn-state="{ a: 0 }"><input data-sn-debounce-input="soon" data-sn-on-input="a++"></div>'))
    .toEqual(['SN401 `data-sn-debounce-input` takes a duration such as `300ms`, `2s`, `10m`, `2h` or `1d`, or milliseconds (`300`)']);
});

describe('key filters', () => {
  const codes = (attrs: string) => diags(`<main data-sn-state="{ n: 0 }" ${attrs}><p data-sn-text="n"></p></main>`).map((d) => `${d.code} ${d.message}`);
  test('valid filters compile without diagnostics', () => {
    expect(codes(`data-sn-on-keydown-j="n++" data-sn-on-keydown-shift-n="n++" data-sn-on-keydown-ctrl-space="n++" data-sn-on-keydown-escape="n++"
      data-sn-on-keydown-mod-shift-enter="n++" data-sn-on-keyup-question="n++" data-sn-on-keydown-f5="n++" data-sn-on-keydown-1="n++"
      data-sn-on-keydown-alt-arrowdown="n++" data-sn-on-keydown-slash="n++" data-sn-debounce-keydown-j="100"`)).toEqual([]);
  });
  test('unknown key names and modifiers, with did-you-mean', () => {
    expect(codes('data-sn-on-keydown-esc="n++"')).toEqual(['SN101 `esc` in `data-sn-on-keydown-esc` is not a key name. Did you mean `escape`?']);
    expect(codes('data-sn-on-keydown-arowdown="n++"')).toEqual(['SN101 `arowdown` in `data-sn-on-keydown-arowdown` is not a key name. Did you mean `arrowdown`?']);
    expect(codes('data-sn-on-keydown-ctl-k="n++"')).toEqual(['SN101 `ctl` in `data-sn-on-keydown-ctl-k` is not a modifier. Did you mean `ctrl`?']);
    expect(codes('data-sn-on-keydown-cmd-k="n++"')).toEqual(['SN101 `cmd` in `data-sn-on-keydown-cmd-k` is not a modifier. Did you mean `meta`?']);
    expect(codes('data-sn-on-keydown-?="n++"')).toEqual(['SN101 `?` in `data-sn-on-keydown-?` is not a key name. Did you mean `question`?']);
  });
  test('the shape: one key, last; modifiers once; mod alone', () => {
    expect(codes('data-sn-on-keydown-shift="n++"')).toEqual(['SN101 `shift` is a modifier: a key filter ends with the key, e.g. `data-sn-on-keydown-shift-k`']);
    expect(codes('data-sn-on-keydown-j-k="n++"')).toEqual([expect.stringMatching(/^SN101 a key filter names one key, last: `j` in `data-sn-on-keydown-j-k` is a key/)]);
    expect(codes('data-sn-on-keydown-shift-shift-k="n++"')).toEqual(['SN101 `shift` appears twice in `data-sn-on-keydown-shift-shift-k`']);
    expect(codes('data-sn-on-keydown-mod-ctrl-k="n++"')).toEqual([expect.stringMatching(/^SN101 `mod` is Ctrl, or Cmd on Apple platforms/)]);
    expect(codes('data-sn-on-keydown-="n++"')).toEqual([expect.stringMatching(/^SN101 `data-sn-on-keydown-` is a key filter/)]);
  });
  test('uppercase in the source: HTML would lowercase it', () => {
    expect(codes('data-sn-on-keydown-N="n++"')).toEqual(['SN101 HTML lowercases attribute names, so `data-sn-on-keydown-N` would be `data-sn-on-keydown-n`: write N as `shift-n`']);
    expect(codes('data-sn-on-keydown-ctrl-K="n++"')).toEqual(['SN101 HTML lowercases attribute names, so `data-sn-on-keydown-ctrl-K` would be `data-sn-on-keydown-ctrl-k`: write K as `ctrl-shift-k`']);
    expect(codes('data-sn-on-keydown-Escape="n++"')).toEqual(['SN101 HTML lowercases attribute names: write `data-sn-on-keydown-Escape` as `data-sn-on-keydown-escape`']);
  });
  test('a key filter debounce needs its handler', () => {
    expect(codes('data-sn-on-keydown-j="n++" data-sn-debounce-keydown-k="10"')).toEqual(['SN102 `data-sn-debounce-keydown-k` needs a `data-sn-on-keydown-k` handler on the same element']);
  });
  test('the IR: event, key and modifier bits; the keys feature is loaded', () => {
    const r = compileParts('<main data-sn-state="{ n: 0 }" data-sn-on-keydown-mod-shift-enter="n++" data-sn-on-keyup-question="n++" data-sn-on-keydown-j="n++"><p data-sn-text="n"></p></main>', {
      file: '/p/page.html', root: '/p', dev: false, readFile: () => '', helpers: { module: null, names: [], namespaces: {} },
    });
    const on = r.ir.roots.flatMap((n) => n.b).filter((b) => b.k === 'on').map(({ n, q, m }) => ({ n, q, m }));
    expect(on).toEqual([{ n: 'keydown', q: 'Enter', m: 20 }, { n: 'keyup', q: '?', m: 32 }, { n: 'keydown', q: 'j', m: undefined }]);
    expect(r.features).toContain('keys');
  });
});

describe('SN507 complex expressions', () => {
  const page = (body: string) => `<sn-resource name="people" src="/api/p" key="id"></sn-resource>
    <main data-sn-state="{ q: '', sel: null, n: 0, list: [], open: false, d: { tags: [] } }"><p data-sn-text="people.length + q + sel + n + list + open + d"></p>${body}</main>`;
  const warned = (body: string, o: Opts = {}) => diags(page(body), o).filter((d) => d.code === 'SN507').map((d) => d.message.replace(/ Move the logic.*/, ''));

  test('idiomatic expressions are left alone', () => {
    for (const body of [
      `<template data-sn-for="p in people.filter(p => p.name.toLowerCase().includes(q.toLowerCase()))"><li data-sn-on-click="sel = p; openDialog('person')" data-sn-text="p.name"></li></template>`,
      `<dialog id="person" data-sn-on-close="sel = null"></dialog><button data-sn-on-click="open && closeDialog('person')"></button>`,
      `<button data-sn-on-click="sel = fmt(sel, n)"></button><button data-sn-on-click="n++; open = !open; sel = null; refresh(people)"></button>`,
      `<p data-sn-class="{active: sel === q, muted: !open, big: n > 10 && !open}" data-sn-attr="{title: n ? fmt(n) : null, 'aria-pressed': open ? 'true' : 'false'}"></p>`,
      `<p data-sn-text="n === 0 ? 'none' : n === 1 ? 'one' : 'many'"></p>`,
      `<p data-sn-text="people.find(p => p.id === sel?.id && p.name !== q)?.name ?? ''"></p>`,
      `<template data-sn-for="c in people.filter(c => !q || (c.fn_name + ' ' + c.org).toLowerCase().includes(q.toLowerCase()))"><i></i></template>`,
      `<button data-sn-on-click="open ? closeDialog('person') : openDialog('person')"></button>`,
      `<div data-sn-state="{ draft: { name: '', emails: [{ value: '', type: 'home' }], phones: [], tags: ['a', 'b', 'c'], nested: { a: 1, b: { c: 2 } } } }"><p data-sn-text="draft.name"></p></div>`,
      `<button data-sn-on-click="d = { tags: [...d.tags, q.trim()], title: q, size: n + 1, open: !open }"></button>`,
      // a resource list is one call: one statement, however many names
      `<sn-resource name="a" src="/a"></sn-resource><sn-resource name="b" src="/b"></sn-resource><sn-resource name="c" src="/c"></sn-resource><p data-sn-text="a + b + c"></p><button data-sn-on-click="n++; open = false; sel = null; refresh(people, a, b, c)"></button>`,
    ]) expect(warned(body), body).toEqual([]);
  });

  test('each limit, named in the message', () => {
    expect(warned(`<button data-sn-on-click="n = 1; n = 2; n = 3; n = 4; n = 5"></button>`)).toEqual(['`data-sn-on-click` is too complex for markup: 5 statements in one handler (limit `statements`: 4).']);
    expect(warned(`<button data-sn-on-click="open && (sel = null, closeDialog())"></button>`)).toEqual(['`data-sn-on-click` is too complex for markup: a condition used as a statement runs 2 steps (limit `guarded`: 1).']);
    expect(warned(`<button data-sn-on-click="open && (n ? closeDialog() : refresh(people))"></button>`)).toEqual(['`data-sn-on-click` is too complex for markup: a condition used as a statement runs 2 steps (limit `guarded`: 1).']);
    expect(warned(`<button data-sn-on-click="(sel = null, closeDialog())"></button>`)).toEqual(['`data-sn-on-click` is too complex for markup: 1 comma sequence `(a, b)` (limit `sequences`: 0).']);
    expect(warned(`<p data-sn-text="n === 0 ? 'a' : n === 1 ? 'b' : n === 2 ? 'c' : 'd'"></p>`)).toEqual(['`data-sn-text` is too complex for markup: `?:` nested 3 deep (limit `ternaries`: 2).']);
    expect(warned(`<p data-sn-text="people.filter(p => p.name.trim().toLowerCase().startsWith(q.trim().toLowerCase()) && !p.hidden && p.age * 2 > n).length"></p>`))
      .toEqual(['`data-sn-text` is too complex for markup: 10 operations in one arrow function (limit `arrow`: 8).']);
    expect(warned(`<p data-sn-text="people.map(p => { return p.name; }).join()"></p>`)).toEqual(['`data-sn-text` is too complex for markup: an arrow function with a block body `{ … }` (limit `arrow`).']);
    expect(warned(`<p data-sn-text="(n + 1) * 2 - (n % 3) / 4 + fmt(n, n * 2) + fmt(n - 1) + (open ? n * 3 : n / 3) + (q.length > 2 ? 1 : 0) + -n"></p>`))
      .toEqual([expect.stringMatching(/^`data-sn-text` is too complex for markup: \d+ operations in one expression \(limit `operations`: 15\)\.$/)]);
  });

  test('object attributes are measured per property value', () => {
    expect(warned(`<p data-sn-class="{a: n === 0 ? 'x' : n === 1 ? 'y' : n === 2 ? 'z' : 'w', b: open}"></p>`))
      .toEqual(['`a` in `data-sn-class` is too complex for markup: `?:` nested 3 deep (limit `ternaries`: 2).']);
  });

  test('limits and the level are configurable', () => {
    const body = `<button data-sn-on-click="n = 1; n = 2; n = 3; n = 4; n = 5"></button>`;
    expect(warned(body, { complexity: { statements: 5 } })).toEqual([]);
    expect(warned(`<button data-sn-on-click="open && (sel = null, closeDialog())"></button>`, { complexity: { guarded: 2, sequences: 1 } })).toEqual([]);
    expect(diags(page(body), { complexity: { level: 'off' } }).filter((d) => d.code === 'SN507')).toEqual([]);
    const err = diags(page(body), { complexity: { level: 'error' } }).filter((d) => d.code === 'SN507');
    expect(err.map((d) => d.severity)).toEqual(['error']);
    expect(diags(page(body)).find((d) => d.code === 'SN507')!.severity).toBe('warning');
  });

  test('the option is checked', () => {
    expect(complexityOf({ level: 'error' })).toEqual({ level: 'error' });
    expect(complexityOf(false)).toEqual({ level: 'off' });
    expect(() => complexityOf({ statements: 2 })).toThrow(/`statements` is gone: the limits are fixed/);
    expect(() => complexityOf({ level: 'off' })).toThrow("`level: 'off'` is `complexity: false`");
    expect(() => complexityOf({ level: 'loud' })).toThrow(/`level` is `'warn'` or `'error'`/);
    expect(() => complexityOf({ levl: 'error' })).toThrow(/`levl` is not an option; it takes `level`/);
  });
});

describe('SN542: a change to one item of a resource without key that holds a list', () => {
  const R = (attrs: string) => `<sn-resource name="comments" src="/api/x" ${attrs}></sn-resource>`;
  const click = (h: string) => `<div data-sn-state="{ c: null }"><button data-sn-on-click="${h}"></button></div>`;
  const row = (h: string) => `<template data-sn-for="x in comments"><button data-sn-on-click="${h}"></button></template>`;
  const sync = (op: string) => `<sn-sync src="/api/events"><sn-event name="e" resource="comments" op="${op}"${op === 'merge' ? ' value="{ n: 1 }"' : ''}></sn-event></sn-sync>`;
  const sn542 = (html: string, o?: Opts) => diags(html, o).filter((d) => d.code === 'SN542');
  test('upsert, merge and remove in handlers, and <sn-event op> in a <sn-sync>, of a keyless resource typed as a list', () => {
    expect(sn542(R('type="Comment[]"') + click("upsert(comments, c)"))).toHaveLength(1);
    expect(sn542(R('type="Array<Comment>"') + row('merge(x, { n: 1 })'))[0]!.message).toMatch(/`merge` on `comments` merges the fields into the list/);
    expect(sn542(R('type="Comment[] | null"') + row('remove(x)'))[0]!.message).toMatch(/`remove` on `comments` sets the whole list to `null`/);
    for (const op of ['upsert', 'merge', 'remove']) expect(sn542(R('type="Comment[]"') + sync(op)), op).toHaveLength(1);
    // the resource declared after the markup that writes it
    expect(sn542(click("upsert(comments, c)") + R('type="Comment[]"'))).toHaveLength(1);
    // an action's `then`
    expect(sn542(R('type="Comment[]"') + '<form data-sn-post="/api/x" data-sn-then="upsert(comments, $result)"></form>')).toHaveLength(1);
  });
  test('an OpenAPI response that is a list (SN517 at the declaration, SN542 at the write)', () => {
    const d = diags('<sn-resource name="c" src="/api/c" select="contacts"></sn-resource><sn-sync src="/api/events"><sn-event name="e" resource="c" op="upsert"></sn-event></sn-sync>', { openapi: true });
    expect(d.map((x) => x.code)).toEqual(expect.arrayContaining(['SN517', 'SN542']));
    expect(d.find((x) => x.code === 'SN542')!.message).toMatch(/`GET \/api\/c` returns a list at `contacts`/);
    expect(d.find((x) => x.code === 'SN542')!.severity).toBe('warning');
  });
  test('not reported with a key, for a single object, for a refresh, or when the list is only read', () => {
    expect(sn542(R('type="Comment[]" key="id"') + click("upsert(comments, c)") + sync('remove'))).toEqual([]);
    expect(sn542(R('type="Comment"') + click("upsert(comments, c)") + sync('upsert'))).toEqual([]);
    expect(sn542(R('') + click("upsert(comments, c)"))).toEqual([]);
    expect(sn542(R('type="Comment[]"') + sync('refresh') + click("refresh(comments)") + '<p data-sn-text="comments.length"></p>')).toEqual([]);
  });
});

describe('SN516: $meta.<resource>.live of a resource no stream feeds', () => {
  const R = '<sn-resource name="c" src="/api/c" select="contacts" key="id"></sn-resource>';
  const badge = '<p data-sn-text="$meta.c.live"></p>';
  const sync = '<sn-sync src="/api/events"><sn-event name="x" resource="c" op="refresh"></sn-event></sn-sync>';
  const codes = (html: string) => diags(html).map((d) => d.code);
  test('no warning when an <sn-event> names the resource, wherever the sync is on the page', () => {
    expect(codes(R + sync + badge)).not.toContain('SN516');
    expect(codes(badge + R + sync)).not.toContain('SN516');
  });
  test('a sync whose events name another resource, or only run `then`, does not feed it', () => {
    expect(codes(R + '<sn-sync src="/api/events"><sn-event name="x" resource="d" op="refresh"></sn-event></sn-sync>' + badge)).toContain('SN516');
    expect(codes(R + '<sn-sync src="/api/events"><sn-event name="x" then="1"></sn-event></sn-sync>' + badge)).toContain('SN516');
  });
});

describe('accessibility warnings (SN544, SN545, SN546)', () => {
  const a11y = (html: string) => diags(html).filter((d) => ['SN544', 'SN545', 'SN546'].includes(d.code)).map((d) => `${d.code} ${d.message}`);
  const S = (body: string) => `<div data-sn-state="{ n: 0, saved: false, xs: [1] }">${body}<p data-sn-text="n + saved + xs.length"></p></div>`;

  test('SN544: a click on what takes no focus; not on controls, roles, tabindex, delegation, hidden or run() targets', () => {
    expect(a11y(S('<span data-sn-on-click="n = 1">x</span><a data-sn-on-click="n = 2">y</a>'))).toEqual([
      'SN544 `<span>` has a `data-sn-on-click` handler, but takes no focus: a keyboard or screen reader user cannot reach it',
      'SN544 `<a>` has a `data-sn-on-click` handler, but takes no focus: a keyboard or screen reader user cannot reach it',
    ]);
    expect(a11y(S('<i class="x" data-sn-post="/api/x"></i>'))).toEqual(['SN544 `<i>` has an action started by a click, but takes no focus: a keyboard or screen reader user cannot reach it']);
    expect(a11y(S(`<button data-sn-on-click="n = 1">b</button><a href="/x" data-sn-on-click="n = 2">l</a>
      <div role="button" tabindex="0" data-sn-on-click="n = 3">r</div><li tabindex="-1" data-sn-on-click="n = 4">t</li>
      <ul data-sn-on-click="n = 5"><template data-sn-for="x in xs"><li><button>go</button></li></template></ul>
      <span hidden data-sn-post="/api/h"></span><span id="k" data-sn-post="/api/k"></span><button data-sn-on-keydown-k="run('k')">k</button>
      <div data-sn-post="/api/on-load" data-sn-trigger="load"></div><dialog data-sn-on-click="n = 6"></dialog>`))).toEqual([]);
  });

  test('SN545: a live region at the top of an if, else or for template; not one around it, nor an alert', () => {
    expect(a11y(S(`<template data-sn-if="saved"><p role="status">Saved</p></template><template data-sn-else><p aria-live="polite">Not yet</p></template>
      <button data-sn-on-click="saved = true">s</button>`))).toEqual([
      'SN545 this live region (`role="status"`) is the top of a `data-sn-if` template: it appears with its text, and screen readers announce only what changes in a region already on the page',
      'SN545 this live region (`aria-live="polite"`) is the top of a `data-sn-else` template: it appears with its text, and screen readers announce only what changes in a region already on the page',
    ]);
    expect(a11y(S(`<div role="status"><template data-sn-if="saved"><p>Saved</p></template></div>
      <template data-sn-if="saved"><p role="alert">Failed</p><p aria-live="off">quiet</p></template><button data-sn-on-click="saved = true">s</button>`))).toEqual([]);
  });

  test('SN546: an <img> without alt; alt written or bound, a hiding role or aria-hidden is fine', () => {
    expect(a11y('<img src="/a.png" width="1" height="1">')).toEqual(['SN546 `<img>` has no `alt`: a screen reader reads its file name instead']);
    expect(a11y(`<div data-sn-state="{ u: { pic: '/p.png', name: 'Ada' } }"><img alt="" src="/a.png" width="1" height="1"><img data-sn-attr="{ src: u.pic, alt: u.name }" width="1" height="1">
      <img role="presentation" src="/b.png" width="1" height="1"><img aria-hidden="true" src="/c.png" width="1" height="1"><img aria-label="Ada" src="/d.png" width="1" height="1"></div>`)).toEqual([]);
  });

  test('a component used twice reports its markup once, where it is written', () => {
    const d = diags('<x-pic></x-pic><x-pic></x-pic>').filter((x) => x.code === 'SN546');
    expect(d).toHaveLength(1);
    expect(d[0]!.file).toBe('/p/src/components/x-pic.html');
  });
});

describe('SN547: a tag close to a component\'s name', () => {
  files['/p/src/components/text-input.html'] = '<template data-sn-props="{ n: number }"><div></div></template>';
  files['/p/src/components/ui-button.html'] = '<template data-sn-props=""><button></button></template>';
  files['/p/src/components/x-typo.html'] = '<template data-sn-props=""><div><text-inptu></text-inptu></div></template>';
  const close = (html: string) => diags(html, { components: true }).filter((d) => d.code === 'SN547').map((d) => [d.severity, d.message.replace(/ Did you mean.*/, ''), d.line, d.col]);

  test('a misspelled tag is a warning; with `data-sn-with` an error; the quick fix reads it', () => {
    const [w] = diags('<p></p>\n  <text-inptu></text-inptu>', { components: true }).filter((d) => d.code === 'SN547');
    expect(w).toMatchObject({ severity: 'warning', line: 2, col: 3, message: '`<text-inptu>` is not a component, so it stays a plain custom element; `<text-input>` is a component. Did you mean `text-input`?' });
    expect(w!.hint).toMatch(/a custom element of this name.*strict: \{ allow: \{ SN547/);
    expect(close('<text-inptu data-sn-with="{ n: 1 }"></text-inptu>')).toEqual([['error', '`<text-inptu>` is not a component, so it stays a plain custom element; `<text-input>` is a component.', 1, 1]]);
    expect(diags('<text-inptu data-sn-with="{ n: 1 }"></text-inptu>', { components: true }).find((d) => d.code === 'SN547')!.hint).toBe('`data-sn-with` on it sets properties of that element, not the props of `<text-input>`');
    // a prefix one letter off is still a typo
    expect(close('<tex-input></tex-input>')).toHaveLength(1);
  });

  test('web components stay silent: no close name, another prefix, the components and sn-* elements themselves', () => {
    expect(close('<model-viewer data-sn-with="{ src: \'/a.glb\' }"></model-viewer><sl-button data-sn-with="{ variant: \'primary\' }"></sl-button><sl-input></sl-input>')).toEqual([]);
    expect(close('<text-input data-sn-with="{ n: 1 }"></text-input><ui-button></ui-button><sn-component use="\'ui-button\'"></sn-component>')).toEqual([]);
    expect(close('<div data-sn-state="{ s: \'a\' }"><my-fancy-thing data-sn-with="{ s }"></my-fancy-thing></div>')).toEqual([]);
  });

  test('in a component\'s markup, at its file, once', () => {
    const d = diags('<x-typo></x-typo><x-typo></x-typo>', { components: true }).filter((x) => x.code === 'SN547');
    expect(d.map((x) => [x.file, x.severity])).toEqual([['/p/src/components/x-typo.html', 'warning']]);
  });

  test('inside a template, and without the list of components: the ones the page reads', () => {
    expect(close('<template data-sn-if="true"><text-inptu></text-inptu></template>')).toHaveLength(1);
    expect(diags('<text-input data-sn-with="{ n: 1 }"></text-input><text-inptu></text-inptu>').filter((d) => d.code === 'SN547')).toHaveLength(1);
  });
});
