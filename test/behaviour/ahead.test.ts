// What a swap has ready before the click (docs/navigation.md#swaps): the next page's HTML, and its data, which that
// page mounts with (src/ahead.ts): each request is sent once, unless a write, a sign-out, its age or an event
// from a stream makes what came back old.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { aim, streams } from '../../src/ahead.js';
import { compactIR } from '../../src/ir.js';
import { compileParts } from '../../src/compiler/passes.js';
import { FRESH, HOVER, prefetch, type PrefetchPage } from '../../src/prefetch.js';
import { type App, type Feature, mount } from '../../src/runtime/app.js';
import { defaultEnv } from '../../src/runtime/env.js';
import { prefetched } from '../../src/runtime/handoff.js';
import { $hq, $hv } from '../../src/runtime/url.js';
import { type SwapState, leave } from '../../src/swap.js';
import { give, intent, prepare as prepareSwap } from '../../src/swap-run.js';

const ORIGIN = location.origin;
const compile = (body: string) => {
  const parts = compileParts(`<html data-sn-path="/a/:slug"><head></head><body>${body}</body></html>`, { file: '/p/a.html', root: '/p', dev: false, readFile: () => '', helpers: { module: null, names: [], namespaces: {} } });
  return { ir: compactIR(parts.ir), html: /<body>([\s\S]*)<\/body>/i.exec(parts.html)![1]!, fns: new Function('$k', '$hv', '$hq', `return [${parts.fns.join(',')}]`)((x: unknown) => x, $hv, $hq) };
};
const HOME = compile('<a href="/a/one">one</a><a href="/a/two">two</a><b data-sn-state="{ n: 0 }" data-sn-text="n" data-sn-on-click="n++"></b>');
const ARTICLE = compile(`<sn-resource name="article" src="/api/a/{$url.slug}" select="article"></sn-resource>
  <h1 data-sn-text="article?.title ?? 'loading'"></h1><p data-sn-text="$meta.article.loadedAt ? 'loaded' : 'not loaded'"></p>`);
const PAGES: PrefetchPage[] = [{ m: ['/a/:slug'], r: [{ u: 0, i: 'article' }], f: [(s) => `/api/a/${s.$url.slug}`] }];

let sent: string[], signals: AbortSignal[], held: Array<() => void> | null, now: number, app: App | undefined, title: string, busy: boolean;
const env = {
  ...defaultEnv,
  now: () => now,
  fetch: async (r: Request) => {
    sent.push(`${r.method} ${r.url.slice(ORIGIN.length)}`);
    signals.push(r.signal);
    const body = JSON.stringify({ article: { title } });
    if (held) await new Promise<void>((res) => held!.push(res));
    return new Response(body, { headers: { 'Content-Type': 'application/json' } });
  },
};
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
const swaps: Feature = { name: 'swap', install: (a) => { a.ext.swaps = () => !busy; } };
const show = (p: typeof HOME, url: string, features = [swaps]) => {
  history.replaceState(null, '', url);
  document.body.innerHTML = p.html;
  return (app = mount(document, { ir: p.ir, fns: p.fns, env, features: [...features, prefetch(PAGES)] }));
};
const text = (sel: string) => document.querySelector(sel)!.textContent;
const hover = async (n = 0) => {
  document.querySelectorAll('a')[n]!.dispatchEvent(new Event('pointerover', { bubbles: true }));
  await new Promise((r) => setTimeout(r, HOVER + 20));
  await settle();
};
/** the click, then the commit, as swap.ts and swap-run.ts run them */
const click = (path: string) => app!.ext.prefetch!.ahead!(new URL(path, ORIGIN));
const commit = (path: string) => {
  give(app, ORIGIN + path);
  app!.destroy();
  show(ARTICLE, path);
};

beforeEach(() => { sent = []; signals = []; held = null; now = 1e12; title = 'One'; busy = false; sessionStorage.clear(); show(HOME, '/'); });
afterEach(() => { try { app?.destroy(); } catch { /* gone */ } delete (globalThis as Record<symbol, unknown>)[Symbol.for('sinter.prefetched')]; streams().at = undefined; vi.unstubAllGlobals(); });

test('data that is there at the swap: the page mounts with it, loaded, and does not ask again', async () => {
  await hover();
  expect(sent).toEqual(['GET /api/a/one']);
  click('/a/one');
  commit('/a/one');
  await Promise.resolve();
  expect([text('h1'), text('p')]).toEqual(['One', 'loaded']);
  await settle();
  expect(sent).toEqual(['GET /api/a/one']);
  // a page load of it later finds nothing left over
  expect(Object.keys(sessionStorage)).toEqual([]);
});

test('no hover: requested as the swap starts, and the page takes the request on its way', async () => {
  held = [];
  click('/a/one');
  await settle();
  commit('/a/one');
  await settle();
  expect(sent).toEqual(['GET /api/a/one']);
  expect(text('h1')).toBe('loading');
  held.forEach((f) => f());
  await settle();
  expect([text('h1'), text('p')]).toEqual(['One', 'loaded']);
  expect(sent).toHaveLength(1);
  expect(signals[0]!.aborted).toBe(false);
});

test('a write since: requested again at the click, and what a write made old is not handed over', async () => {
  await hover();
  await app!.req.send('/api/a/one/like', { method: 'POST' });
  title = 'Liked';
  click('/a/one');
  await settle();
  commit('/a/one');
  await settle();
  expect(text('h1')).toBe('Liked');
  expect(sent).toEqual(['GET /api/a/one', 'POST /api/a/one/like', 'GET /api/a/one']);

  // written between the click and the swap: the page asks
  sent = [];
  app!.destroy();
  show(HOME, '/');
  click('/a/one');
  await settle();
  await app!.req.send('/api/a/one/like', { method: 'POST' });
  title = 'Liked twice';
  commit('/a/one');
  await settle();
  expect(text('h1')).toBe('Liked twice');
  expect(sent).toEqual(['GET /api/a/one', 'POST /api/a/one/like', 'GET /api/a/one']);
});

test('older than a few seconds: requested again at the click', async () => {
  await hover();
  now += FRESH + 1;
  title = 'Newer';
  click('/a/one');
  await settle();
  commit('/a/one');
  await settle();
  expect(text('h1')).toBe('Newer');
  expect(sent).toHaveLength(2);
});

test('signed out since (the app cleared what it stored): not handed over', async () => {
  await hover();
  click('/a/one');
  sessionStorage.clear();
  title = 'Signed out';
  commit('/a/one');
  await Promise.resolve();
  expect(text('h1')).toBe('loading');
  await settle();
  expect(text('h1')).toBe('Signed out');
});

test('another page than the one aimed at gets nothing of it; what no load takes is aborted', async () => {
  await hover();
  give(app, `${ORIGIN}/a/two`);
  expect([prefetched()!.d, streams().old]).toEqual([{}, false]);
  app!.destroy();
  show(HOME, '/');
  held = [];
  await hover(1);
  give(app, `${ORIGIN}/a/two`);
  expect(streams().old).toBe(true);
  // (a page that asks for something else: the mount sweeps, a task later)
  app!.destroy();
  show(HOME, '/');
  await settle();
  expect(signals.at(-1)!.aborted).toBe(true);
  held.forEach((f) => f());
});

test('a link hovered while a swap is under way does not take the place of its page', async () => {
  click('/a/one');
  busy = true;
  await hover(1);
  commit('/a/one');
  await settle();
  expect(sent).toEqual(['GET /api/a/one', 'GET /api/a/two']);
  expect(text('h1')).toBe('One');
});

test('without swaps nothing is kept for a page: next-page data as before', async () => {
  app!.destroy();
  show(HOME, '/', []);
  await hover();
  give(app, `${ORIGIN}/a/one`);
  expect([prefetched()!.d, streams().old]).toEqual([{}, false]);
  expect(Object.keys(sessionStorage)).toHaveLength(1);
});

test('the streams note events from the first request for a page on, not from the click', () => {
  aim('/x');
  const at = streams().at;
  aim('/x');
  expect(streams().at).toBe(at);
  aim('/y');
  expect(streams().at).not.toBe(at);
});

// the HTML (swap-run.ts)
const state = (): SwapState => ({ list: [{ m: ['/'] }, { m: ['/a/:slug'] }, { m: ['/off'], o: 1 }], shown: '/', kept: [], busy: null, y: new Map(), skip: null, sheets: new Set() });
const html = () => {
  const got: string[] = [];
  vi.stubGlobal('fetch', async (u: string | URL) => { got.push(new URL(u, ORIGIN).href.slice(ORIGIN.length)); return new Response('<!doctype html><html><head><title>x</title></head><body>x</body></html>', { headers: { 'content-type': 'text/html' } }); });
  return got;
};
const press = (s: SwapState, sel: string, pointerType = 'mouse') => intent(s, { type: 'pointerdown', pointerType, target: document.querySelector(sel) } as unknown as Event);
const prepare = (s: SwapState, path: string) => prepareSwap(s, { to: ORIGIN + path, kind: 'push' } as never);

test('a press fetches the page\'s HTML, once: the swap takes it', async () => {
  const got = html(), s = state();
  press(s, 'a');
  press(s, 'a');
  expect(got).toEqual(['/a/one']);
  await prepare(s, '/a/one#top');
  expect(got).toEqual(['/a/one']);
  // used once
  await prepare(s, '/a/one');
  expect(got).toHaveLength(2);
});

test('HTML fetched before a write is not used; nor for another page', async () => {
  const got = html(), s = state();
  press(s, 'a');
  await app!.req.send('/api/x', { method: 'POST' });
  await prepare(s, '/a/one');
  expect(got).toEqual(['/a/one', '/a/one']);
  press(s, 'a');
  await prepare(s, '/a/two');
  expect(got.slice(2)).toEqual(['/a/one', '/a/two']);
});

test('the pressed link\'s page is read before the click, once, and again if that failed; a hover reads nothing', async () => {
  const got = html(), s = state(), read = vi.spyOn(DOMParser.prototype, 'parseFromString');
  try {
    await (async () => { intent(s, { type: 'pointerover', target: document.querySelector('a') } as unknown as Event); await new Promise((r) => setTimeout(r, HOVER + 20)); })();
    expect([got.length, read.mock.calls.length]).toEqual([1, 0]);
    press(s, 'a');
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
    press(s, 'a');
    expect(typeof await prepare(s, '/a/one')).toBe('function');
    expect([got.length, read.mock.calls.length]).toEqual([1, 1]);
    // what was read before a write is not shown
    press(s, 'a');
    await settle();
    await app!.req.send('/api/x', { method: 'POST' });
    await prepare(s, '/a/one');
    expect([got.length, read.mock.calls.length]).toEqual([3, 3]);
    // it could not be read as the link was pressed: once more at the click
    read.mockImplementationOnce(() => { throw Error('no'); });
    press(s, 'a');
    await settle();
    expect(typeof await prepare(s, '/a/one')).toBe('function');
    expect([got.length, read.mock.calls.length]).toEqual([4, 5]);
  } finally { read.mockRestore(); }
});

test('a press that opens no page here (another button, a modifier key) fetches the HTML, as before, and runs nothing of it', async () => {
  const got = html(), s = state(), read = vi.spyOn(DOMParser.prototype, 'parseFromString');
  const down = async (o: object) => { intent(s, { type: 'pointerdown', pointerType: 'mouse', button: 0, target: document.querySelector('a'), ...o } as unknown as Event); await settle(); };
  try {
    for (const o of [{ button: 1 }, { button: 2 }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }]) {
      await down(o);
      expect([o, s.doc!.plan, read.mock.calls.length]).toEqual([o, undefined, 0]);
    }
    expect(got).toEqual(['/a/one']);
    // the plain press after them reads it
    await down({});
    expect([got.length, read.mock.calls.length]).toEqual([1, 1]);
  } finally { read.mockRestore(); }
});

test('nothing is fetched ahead for a page out of the list, one that opts out, a link that loads, or a touch that scrolls', async () => {
  const got = html(), s = state();
  document.body.insertAdjacentHTML('beforeend', '<i><a href="/off"></a></i><i><a href="/logout"></a></i><i><a href="/a/3" data-sn-swap="off"></a></i><i><a href="/a/3" target="_blank"></a></i><i><a href="/a/3" download></a></i><i><a href="https://elsewhere.example/a/3"></a></i><i><a href="/?q=1"></a></i><i><a href="/a/3" rel="noopener nofollow"></a></i>');
  for (let i = 1; i <= 8; i++) press(s, `i:nth-of-type(${i}) a`);
  press(s, 'a', 'touch');
  intent(s, { type: 'pointercancel', target: document.querySelector('a') } as unknown as Event);
  await new Promise((r) => setTimeout(r, HOVER + 20));
  expect(got).toEqual([]);
  press(s, 'a', 'touch');
  await new Promise((r) => setTimeout(r, HOVER + 20));
  expect(got).toEqual(['/a/one']);
});

test('a link that loads its page was followed: what is on its way stops, and nothing more is requested ahead', async () => {
  const got: string[] = [], on: AbortSignal[] = [], s = state();
  vi.stubGlobal('fetch', (u: string | URL, o: RequestInit) => { got.push(new URL(u, ORIGIN).pathname); on.push(o.signal!); return new Promise((_, no) => o.signal!.addEventListener('abort', () => no(o.signal!.reason))); });
  try {
    press(s, 'a');
    expect([got, on[0]!.aborted]).toEqual([['/a/one'], false]);
    leave.t = Date.now();
    leave.stop();
    await settle();
    expect([on[0]!.aborted, s.doc]).toEqual([true, undefined]);
    press(s, 'a');
    expect(got).toHaveLength(1);
    // the load did not come (a download, a refused one)
    leave.t -= 1000;
    press(s, 'a');
    expect(got).toEqual(['/a/one', '/a/one']);
  } finally { leave.t = 0; }
});

test('a page in another language: its files are fetched ahead, its HTML never, and the swap leaves it to a load', async () => {
  document.head.insertAdjacentHTML('beforeend', '<link data-sn-pages href="/assets/pages-x.json">');
  document.documentElement.lang = 'en';
  const got: string[] = [];
  vi.stubGlobal('fetch', async (u: string | URL) => {
    got.push(new URL(u, ORIGIN).pathname);
    return got.at(-1)!.endsWith('.json') ? new Response(JSON.stringify({ f: ['de.js'], p: [[], [0], []], l: ['en', 'de', 'en'] })) : new Response('');
  });
  vi.resetModules();
  try {
    const run = await import('../../src/swap-run.js'), s = state();
    await settle();
    expect(got).toEqual(['/assets/pages-x.json']);
    run.intent(s, { type: 'pointerdown', pointerType: 'mouse', target: document.querySelector('a') } as unknown as Event);
    await settle();
    expect([...document.querySelectorAll<HTMLLinkElement>('link[rel=modulepreload]')].map((x) => x.href)).toEqual([`${ORIGIN}/assets/de.js`]);
    expect(await run.prepare(s, { to: `${ORIGIN}/a/one`, kind: 'push' } as never)).toBe(false);
    expect(got).toHaveLength(1);
    // shown in German, it is a swap
    document.documentElement.lang = 'DE';
    await run.prepare(s, { to: `${ORIGIN}/a/one`, kind: 'push' } as never);
    expect(got).toEqual(['/assets/pages-x.json', '/a/one']);
  } finally {
    document.documentElement.removeAttribute('lang');
    for (const x of document.head.querySelectorAll('link')) x.remove();
  }
});

test('the files of the pages that links on the screen lead to are fetched once the page is idle: at low priority, each once', async () => {
  document.head.insertAdjacentHTML('beforeend', '<link data-sn-pages href="/assets/pages-x.json">');
  const got: string[] = [], net = { saveData: true };
  vi.stubGlobal('fetch', async (u: string | URL) => {
    got.push(new URL(u, ORIGIN).pathname);
    return new Response(JSON.stringify({ f: ['a.js', 'off.js', 'far.js', 'a.css'], p: [[], [0, 3], [1], [2]] }));
  });
  Object.defineProperty(navigator, 'connection', { value: net, configurable: true });
  vi.resetModules();
  document.body.insertAdjacentHTML('beforeend', '<i><a href="/off">off</a><a href="/far">far</a></i>');
  // (happy-dom lays nothing out: every link is on the screen, but the one to /far)
  const box = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const top = this.getAttribute('href') == '/far' ? innerHeight + 1 : 10;
    return { width: 50, top, bottom: top + 10, left: 0, right: 50 } as DOMRect;
  });
  const links = () => [...document.head.querySelectorAll<HTMLLinkElement>('link:not([data-sn-pages])')].map((x) => [x.rel, x.href.slice(ORIGIN.length), x.fetchPriority ?? x.getAttribute('fetchpriority')]);
  const look = () => new Promise((r) => setTimeout(r, 560));
  try {
    const run = await import('../../src/swap-run.js'), s = state();
    s.list.push({ m: ['/far'] });
    run.around(s);
    await look();
    expect(links()).toEqual([]);
    net.saveData = false;
    run.around(s);
    await look();
    const all = [['modulepreload', '/assets/a.js', 'low'], ['preload', '/assets/a.css', 'low']];
    expect(links()).toEqual(all);
    // no HTML, no data; and nothing twice, on hover or by the next look
    run.around(s);
    run.intent(s, { type: 'pointerover', target: document.querySelector('a') } as unknown as Event);
    await look();
    expect(links()).toEqual(all);
    expect(got).toEqual(['/assets/pages-x.json', '/a/one']);
    expect(sent).toEqual([]);
  } finally {
    box.mockRestore();
    delete (navigator as { connection?: unknown }).connection;
    for (const x of document.head.querySelectorAll('link')) x.remove();
  }
});
