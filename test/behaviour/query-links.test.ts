// Same-page links (query-links.ts): a plain click on a link to this page that changes only query
// parameters the page reads stays in the page, as a new history entry; what follows is what loading
// the URL would show. Every other click is left to the browser.
import { expect, test } from 'vitest';
import { compileParts } from '../../src/compiler/index.js';
import { mockRequests, render, type RouteResponse } from '../../src/testing/index.js';

/**
 * A click as the browser dispatches it; returns whether sinter took it (prevented the default). A click
 * it leaves is stopped at the window, after recording that, so happy-dom does not follow the link.
 */
const click = (el: Element, init: MouseEventInit = {}) => {
  const e = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
  let took = false;
  const w = el.ownerDocument.defaultView!, stop = (x: Event) => { took = x.defaultPrevented; x.preventDefault(); };
  w.addEventListener('click', stop, { once: true });
  el.dispatchEvent(e);
  w.removeEventListener('click', stop);
  return took;
};

const ALL = Array.from({ length: 7 }, (_, i) => ({ id: i + 1, tag: i % 2 ? 'js' : 'go' }));
const api = () => mockRequests({
  'GET /api/a': (call): RouteResponse => {
    const q = new URL(call.url, 'http://x').searchParams, page = Number(q.get('page')), all = ALL.filter((x) => !q.get('tag') || x.tag == q.get('tag'));
    return { items: all.slice((page - 1) * 2, page * 2), total: all.length };
  },
});
const LIST = `
  <sn-resource name="a" src="/api/a?tag={$url.tag}" select="items" total="total" key="id" paginate="{ numbered: true, size: 2, model: $url.page }"></sn-resource>
  <span data-sn-text="[$meta.a.page, a.map((x) => x.id)].join(' ')"></span>
  <a id="p2" href="?page=2">2</a>
  <a id="js3" href="?tag=js&amp;page=3">js, 3</a>
  <a id="js" href="?tag=js">js</a>
  <a id="here" href="?page=2">here</a>
  <a id="lang" href="?lang=de">de</a>
  <a id="away" href="/other?page=2">other</a>
  <a id="new" href="?page=3" target="_blank">new tab</a>
  <a id="dl" href="?page=3" download>download</a>
  <a id="ext" href="?page=3" rel="external">external</a>
  <a id="hash" href="?page=3#list">3, list</a>
  <ol id="list"></ol>`;
async function setup(url = 'http://localhost/') {
  const requests = api();
  const r = await render(LIST, { requests, url });
  await r.settle();
  const shown = () => r.root.querySelector('span')!.textContent;
  const go = async (id: string, init?: MouseEventInit) => { const took = click(r.root.querySelector(`#${id}`)!, init); await r.settle(); return took; };
  return { ...r, requests, shown, go };
}

test('a link that changes only parameters the page reads stays in the page: one entry, the list follows', async () => {
  const p = await setup();
  expect(p.shown()).toBe('1 1,2');
  expect(await p.go('p2')).toBe(true);
  expect(p.url()).toBe('http://localhost/?page=2');
  expect(p.history()).toEqual(['http://localhost/', 'http://localhost/?page=2']);
  expect(p.shown()).toBe('2 3,4');
  expect(p.navigations).toEqual([]);
  // Back is the existing path: the URL's page
  await p.back();
  await p.settle();
  expect(p.shown()).toBe('1 1,2');
});

test('what loading the URL would show: a filter and a page show that page; a filter alone starts at 1', async () => {
  const p = await setup('http://localhost/?page=2');
  await p.go('js3');
  expect(p.url()).toBe('http://localhost/?tag=js&page=3');
  expect(p.shown()).toBe('3 ');
  await p.go('js');
  expect(p.url()).toBe('http://localhost/?tag=js');
  expect(p.shown()).toBe('1 2,4');
});

test('a link to the current URL changes nothing; a `#hash` is the browser\'s, in the new entry', async () => {
  const p = await setup('http://localhost/?page=2');
  expect(await p.go('here')).toBe(true);
  expect(p.history()).toHaveLength(1);
  expect(await p.go('hash')).toBe(true);
  expect(p.history()).toEqual(['http://localhost/?page=2', 'http://localhost/?page=3#list']);
  expect(p.shown()).toBe('3 5,6');
});

test('every other click is the browser\'s', async () => {
  const p = await setup();
  // a parameter the page does not read, another path, a new tab, a download, rel="external"
  for (const id of ['lang', 'away', 'new', 'dl', 'ext']) expect(await p.go(id), id).toBe(false);
  // modifier keys and other buttons
  for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) expect(await p.go('p2', init)).toBe(false);
  expect(p.history()).toHaveLength(1);
});

test('a handler that prevents the default keeps the click', async () => {
  const { root, settle, history } = await render(`<span data-sn-text="$url.page ?? '-'"></span><a href="?page=2" data-sn-on-click="$event.preventDefault()">2</a>`);
  click(root.querySelector('a')!);
  await settle();
  expect(history()).toHaveLength(1);
  expect(root.querySelector('span')!.textContent).toBe('-');
});

test('the build loads the module on a page with a link it sees goes to the page itself', () => {
  const opts = (file = '/p/index.html') => ({ file, root: '/p', dev: false, helpers: { module: null, names: [], namespaces: {} }, readFile: () => { throw new Error('missing'); } });
  const features = (html: string, file?: string) => compileParts(html, opts(file)).features;
  // a static query link, a bound one on the page's pattern, a layout-like link to the page's own path
  expect(features('<p data-sn-text="$url.q"></p><a href="?q=a">a</a>')).toContain('query-links');
  expect(features(`<html data-sn-path="/ /tag/:tag"><body><p data-sn-text="$url.page"></p>
    <a data-sn-attr="{ href: ($url.tag ? '/tag/' + encodeURIComponent($url.tag) : '/') + '?page=' + 2 }">2</a></body></html>`)).toContain('query-links');
  expect(features('<p data-sn-text="$url.feed"></p><a href="/about/?feed=x">x</a>', '/p/about.html')).toContain('query-links');
  // another page's link, a page reading no parameter, a link the build cannot see, `$url` read whole
  expect(features('<p data-sn-text="$url.q"></p><a href="/other/?q=a">a</a>')).not.toContain('query-links');
  expect(features('<a href="?q=a">a</a>')).not.toContain('query-links');
  expect(features('<p data-sn-state="{ u: \'?q=a\' }" data-sn-text="$url.q"><a data-sn-attr="{ href: u }">a</a></p>')).not.toContain('query-links');
  expect(features('<p data-sn-text="JSON.stringify($url)"></p><a href="?q=a">a</a>')).not.toContain('query-links');
});

test('SN519: a pager link that drops parameters the page reads; not a filter or tab link, nor a fallback for a bound href', () => {
  const diags = (links: string) => compileParts(`<sn-resource name="a" src="/api/a?tag={$url.tag}&feed={$url.feed}" select="a" key="id" paginate="{ numbered: true, size: 2, model: $url.page }"></sn-resource>
    <p data-sn-text="a.length"></p>${links}`, { file: '/p/index.html', root: '/p', dev: false, helpers: { module: null, names: [], namespaces: {} }, readFile: () => '' }).diagnostics.map((x) => [x.code, x.message]);
  expect(diags('<a href="?page=2">2</a>')).toEqual([['SN519', '`?page=2` keeps only its own query: `feed`, `tag`, which this page reads, are dropped when it is followed']]);
  // the whole query; a filter or a tab (page 1 is how the list starts); a fallback next to a bound href
  expect(diags('<a href="?tag=go&amp;feed=x&amp;page=2">2</a>')).toEqual([]);
  expect(diags('<a href="?tag=go">go</a><a href="?feed=following">feed</a><a href="?">all</a>')).toEqual([]);
  expect(diags(`<a href="?page=2" data-sn-attr="{ href: '?tag=' + ($url.tag ?? '') + '&page=2' }">2</a>`)).toEqual([]);
});

test('typing waits to commit, then a link: the typed query gets its own entry first', async () => {
  const requests = mockRequests({ 'GET /api/s': { items: [] } });
  const r = await render(`<sn-resource name="s" src="/api/s?q={$url.q}&sort={$url.sort}" select="items"></sn-resource>
    <input data-sn-model="$url.q"><a href="?sort=new">new</a>`, { requests });
  await r.settle();
  const field = r.root.querySelector('input')!;
  field.value = 'sin'; field.dispatchEvent(new Event('input', { bubbles: true }));
  await r.flush();
  // the link keeps no `q`: following it is what loading `?sort=new` shows
  click(r.root.querySelector('a')!);
  await r.settle();
  expect(r.history()).toEqual(['http://localhost/', 'http://localhost/?q=sin', 'http://localhost/?sort=new']);
  expect(field.value).toBe('');
});

test('hovering a same-page link prefetches nothing: the click stays in the page', async () => {
  const { HOVER } = await import('../../src/next/rt/prefetch.js');
  const { memoryStorage } = await import('../../src/testing/index.js');
  const requests = mockRequests({ 'GET /api/s': { items: [] } });
  const html = `<sn-resource name="s" src="/api/s?tag={$url.tag}" select="items"></sn-resource><a href="?tag=go">go</a>`;
  // next-page data knows this page as `/`: without the module it would request `?tag=go`'s data
  const r = await render(html, { requests, session: memoryStorage(), pages: { 'index.html': html } });
  await r.settle();
  const before = requests.calls.length;
  r.root.querySelector('a')!.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
  await r.advance(HOVER);
  await r.settle();
  expect(requests.calls.length).toBe(before);
});

test('pending typing is committed before the link is compared: `?` clears the search, the typed URL is no duplicate', async () => {
  const requests = mockRequests({ 'GET /api/s': { items: [] } });
  const page = `<sn-resource name="s" src="/api/s?q={$url.q}" select="items"></sn-resource><input data-sn-model="$url.q"><a id="all" href="?">all</a><a id="sin" href="?q=sin">sin</a>`;
  for (const [id, want] of [['all', ['http://localhost/', 'http://localhost/?q=sin', 'http://localhost/?']], ['sin', ['http://localhost/', 'http://localhost/?q=sin']]] as const) {
    const r = await render(page, { requests });
    await r.settle();
    const field = r.root.querySelector('input')!;
    field.value = 'sin'; field.dispatchEvent(new Event('input', { bubbles: true }));
    await r.flush();
    click(r.root.querySelector(`#${id}`)!);
    await r.settle();
    expect(r.history(), id).toEqual(want);
    expect(field.value, id).toBe(id == 'all' ? '' : 'sin');
  }
});

test('array parameters through a link; a handler that writes $url without preventing: the link\'s query wins', async () => {
  const r = await render(`<select multiple data-sn-model="$url.t"><option>a</option><option>b</option></select>
    <p data-sn-text="JSON.stringify($url.t)"></p><a id="ab" href="?t=a&amp;t=b">ab</a><a id="none" href="?" data-sn-on-click="$url.t = ['a']">none</a>`);
  click(r.root.querySelector('#ab')!); await r.settle();
  expect(r.root.querySelector('p')!.textContent).toBe('["a","b"]');
  click(r.root.querySelector('#none')!); await r.settle();
  expect(r.root.querySelector('p')!.textContent).toBe('[]');
  expect(r.url()).toBe('http://localhost/?');
});

test('<area href>, target="_self" and a link in a row stay in the page; the address bar\'s #hash with the same query is the browser\'s', async () => {
  const r = await render(`<p data-sn-text="$url.v ?? '-'"></p>
    <map><area id="area" href="?v=1" alt="v"></map><a id="self" href="?v=2" target="_self">2</a>
    <template data-sn-for="n in [3]" data-sn-key="n"><a class="row" data-sn-attr="{ href: '?v=' + n }">3</a></template>`, { url: 'http://localhost/#top' });
  for (const [sel, v] of [['#area', '1'], ['#self', '2'], ['.row', '3']] as const) {
    expect(click(r.root.querySelector(sel)!), sel).toBe(true);
    await r.settle();
    expect(r.root.querySelector('p')!.textContent).toBe(v);
  }
  // on `/?v=3#frag`, a link to `/?v=3`: the browser navigates (clearing the hash), as without sinter
  const s = await render(`<p data-sn-text="$url.v"></p><a href="?v=3">3</a>`, { url: 'http://localhost/?v=3#frag' });
  expect(click(s.root.querySelector('a')!)).toBe(false);
});

test('a history call the browser refuses: the link loads', async () => {
  const r = await render(`<p data-sn-text="$url.v"></p><a href="?v=1">1</a>`);
  (r.app.env as { pushState(u: string): void }).pushState = () => { throw new Error('SecurityError'); };
  expect(click(r.root.querySelector('a')!)).toBe(true);
  expect(r.navigations).toEqual(['http://localhost/?v=1']);
});

test('the read parameters come from the dependencies: names with a hyphen, no module for a computed read or with <base href>', () => {
  const parts = (html: string, file = '/p/index.html') => compileParts(html, { file, root: '/p', dev: false, helpers: { module: null, names: [], namespaces: {} }, readFile: () => { throw new Error('missing'); } });
  expect(parts(`<p data-sn-text="$url['sort-by']"></p><a href="?sort-by=new">new</a>`).ir.urlReads).toEqual(['sort-by']);
  // a URL in a resource's `src` that starts with `$url.` is no read
  expect(parts(`<sn-resource name="r" src="/api/r?x=$url.zz" select="r"></sn-resource><p data-sn-text="r.length + $url.q"></p><a href="?q=1">1</a>`).ir.urlReads).toEqual(['q']);
  expect(parts(`<p data-sn-state="{ k: 'q' }" data-sn-text="$url[k]"></p><a href="?q=1">1</a>`).features).not.toContain('query-links');
  expect(parts(`<html><head><base href="/"></head><body><p data-sn-text="$url.q"></p><a href="?q=1">1</a></body></html>`).features).not.toContain('query-links');
});

test('the page\'s own URL in the forms a source links to: its file, `index.html`, a relative path; 404.html at its file', () => {
  const features = (html: string, file: string) => compileParts(html, { file, root: '/p', dev: false, helpers: { module: null, names: [], namespaces: {} }, readFile: () => { throw new Error('missing'); } }).features;
  const page = (href: string) => `<p data-sn-text="$url.q"></p><a href="${href}">x</a>`;
  for (const href of ['about.html?q=1', '/about.html?q=1', '/about/?q=1', '/about?q=1']) expect(features(page(href), '/p/about.html'), href).toContain('query-links');
  expect(features(page('/index.html?q=1'), '/p/index.html')).toContain('query-links');
  expect(features(page('/404.html?q=1'), '/p/404.html')).toContain('query-links');
  expect(features(page('/other.html?q=1'), '/p/about.html')).not.toContain('query-links');
});

test('a component\'s link counts on the page that uses it, by what that page reads', () => {
  const NAV = `<template data-sn-props=""><nav><a href="/?feed=x">x</a></nav></template>`;
  const parts = (html: string) => compileParts(html, { file: '/p/index.html', root: '/p', dev: false, helpers: { module: null, names: [], namespaces: {} }, components: '/p/c', readFile: (f: string) => { if (f == '/p/c/site-nav.html') return NAV; throw new Error('missing'); } } as any);
  expect(parts('<site-nav></site-nav><p data-sn-text="$url.feed"></p>').features).toContain('query-links');
  expect(parts('<site-nav></site-nav><p data-sn-text="$url.q"></p>').ir.urlReads).toEqual(['q']);
});

test('a list parameter is a list right after a same-page navigation, before the next render', async () => {
  // caley: a resource's `then` called navigate(…, { replace: true }) during the mount of a swapped-in page, and the
  // lets evaluated next read `$url.sender` as undefined (`[...sender]` threw) until the next flush
  const r = await render(`<div data-sn-state="{ seen: '' }">
    <label><input type="checkbox" value="a" data-sn-model="$url.sender"> a</label>
    <a id="view" href="?view=2">view</a>
    <button data-sn-on-click="navigate('?view=3', { replace: true }); seen = Array.isArray($url.sender) ? 'list ' + $url.sender.length : typeof $url.sender">go</button>
    <p data-sn-text="seen"></p><i data-sn-text="$url.view"></i></div>`, { url: 'http://localhost/?view=1' });
  await r.settle();
  r.root.querySelector('button')!.click();
  await r.settle();
  expect(r.url()).toBe('http://localhost/?view=3');
  expect(r.root.querySelector('p')!.textContent).toBe('list 0');
});
