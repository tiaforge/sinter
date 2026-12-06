// destroy(): an app that goes while its document stays (the next page swapped in,
// docs/proposals/swap-navigation.md, step 1): its handlers go, it writes what it would write on pagehide, and
// it stops its timers and streams. The marks it set on elements that stay (`<html>`, `<body>`, kept elements)
// are cleared by the swap (swap-run.ts), not by the core.
import { $hq, $hv } from '../../src/runtime/url.js';
import { expect, test } from 'vitest';
import { memoryStorage, mockRequests, mockStream, render } from '../../src/testing/index.js';

/** the symbols sinter set on an element (handlers, models, state, rows) */
const marks = (el: Element) => Object.getOwnPropertySymbols(el).map((s) => s.description).filter((d) => d?.startsWith('sinter.'));
const marked = (root: Element) => [root, ...root.querySelectorAll('*')].filter((el) => marks(el).length);

test('its handlers go with it: a click changes nothing (the marks on elements that stay are the swap\'s to clear)', async () => {
  const r = await render(`
    <section data-sn-state="{ n: 0, q: '', rows: [{ id: 1 }, { id: 2 }] }">
      <button id="inc" data-sn-on-click="n = n + 1"></button><b data-sn-text="n"></b>
      <input id="q" data-sn-model="q">
      <ul><template data-sn-for="row in rows" data-sn-key="row.id"><li><button data-sn-on-click="n = n + row.id"></button></li></template></ul>
    </section>`);
  await r.settle();
  expect(marked(r.root).length).toBeGreaterThan(0);
  r.app.destroy();
  (r.root.querySelector('#inc') as HTMLElement).click();
  await new Promise((res) => setTimeout(res, 0));
  expect(r.root.querySelector('b')!.textContent).toBe('0');
});

test('the first write leaves a value the element already has alone (a playing <audio>\'s src would restart)', async () => {
  // markup that already carries the value: what the early script rendered, or a kept element another
  // page's code bound; updates compare with the previous value already, the first write did not
  const { compileParts } = await import('../../src/compiler/index.js');
  const { compactIR } = await import('../../src/ir.js');
  const { mount, defaultEnv } = await import('../../src/runtime/app.js').then(async (m) => ({ mount: m.mount, defaultEnv: (await import('../../src/runtime/env.js')).defaultEnv }));
  const parts = compileParts(`<html><head></head><body><div data-sn-state="{ s: '/a.wav' }"><button data-sn-on-click="s = '/b.wav'"></button><audio data-sn-attr="{ src: s, title: s + '!' }"></audio></div></body></html>`, {
    file: '/p/x.html', root: '/p', dev: false, readFile: () => '', helpers: { module: null, names: [], namespaces: {} },
  });
  const fns = new Function('$k', '$hv', '$hq', `return [${parts.fns.join(',')}]`)((x: unknown) => x, $hv, $hq);
  const host = document.createElement('div');
  host.innerHTML = /<body>([\s\S]*)<\/body>/i.exec(parts.html)![1]!;
  const audio = host.querySelector('audio')!;
  audio.setAttribute('src', '/a.wav');
  const writes: string[] = [];
  new MutationObserver((ms) => { for (const m of ms) writes.push(m.attributeName!); }).observe(audio, { attributes: true });
  const app = mount(host, { ir: compactIR(parts.ir), fns, env: { ...defaultEnv, href: () => 'http://localhost/' }, features: [] });
  await new Promise((res) => setTimeout(res, 0));
  // `title` is new and written; `src` already had the value and is not
  expect(writes).toEqual(['title']);
  app.destroy();
});

test('`cache` writes confirmed changes when the app is destroyed, as on pagehide', async () => {
  const session = memoryStorage();
  const stream = mockStream();
  const LIST = `<sn-resource name="contacts" src="/api/contacts" select="contacts" key="id" order="name" cache></sn-resource>
    <ul><template data-sn-for="c in contacts"><li data-sn-text="c.name"></li></template></ul>`;
  const r = await render(`${LIST}<sn-sync src="/api/events"><sn-event name="contact_updated" resource="contacts" op="upsert" value="$event.contact"></sn-event></sn-sync>`,
    { session, requests: mockRequests({ 'GET /api/contacts': { contacts: [{ id: 1, name: 'Ada' }] } }), streams: { '/api/events': stream } });
  await r.settle();
  stream.emit('contact_updated', { contact: { id: 2, name: 'Grace' } });
  await r.flush();
  r.app.destroy();
  // the next page, from the cache, before any response
  const next = await render(LIST, { session, requests: mockRequests({ 'GET /api/contacts': { contacts: [] } }) });
  expect([...next.root.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['Ada', 'Grace']);
});

test('its streams close and its timers stop', async () => {
  const stream = mockStream();
  const requests = mockRequests({ 'GET /api/jobs': { jobs: [] } });
  const r = await render(`<sn-resource name="jobs" src="/api/jobs" select="jobs" key="id" refresh="10s"></sn-resource>
    <sn-sync src="/api/events"><sn-event name="job" resource="jobs" op="upsert" value="$event.job"></sn-event></sn-sync>`,
    { requests, streams: { '/api/events': stream } });
  await r.settle();
  expect(stream.connected).toBe(true);
  const gets = () => requests.calls.filter((c) => c.path === '/api/jobs').length;
  const before = gets();
  r.app.destroy();
  expect(stream.connected).toBe(false);
  await r.advance(60_000);
  expect(gets()).toBe(before);
});

test('a flush scheduled before destroy() does nothing after it (a stream\'s frame flush on the page swapped out)', async () => {
  const r = await render('<div data-sn-state="{ n: 0 }"><button data-sn-on-click="n = n + 1"></button><b data-sn-text="n"></b></div>');
  await r.settle();
  let flushed = 0;
  r.app.afterFlush.push(() => { flushed++; });
  // a change whose flush is scheduled, then the app goes before it runs
  (r.root.querySelector('button') as HTMLElement).click();
  r.app.destroy();
  await new Promise((res) => setTimeout(res, 0));
  r.app.flush();
  expect(flushed).toBe(0);
  expect(r.root.querySelector('b')!.textContent).toBe('0');
});

// the old page's work after a swap: a response that arrives once the page is gone runs none of its code. A `then` that
// navigates ("signed out: to the sign-in page") moved the visitor off the page they had just swapped to

test('a load still on its way when the page goes: its response is not stored, and the resource\'s `then` does not run', async () => {
  const requests = mockRequests({ 'GET /api/user': { name: 'Ada' } });
  const r = await render(`<sn-resource name="user" src="/api/user" then="navigate('/elsewhere')"></sn-resource><p data-sn-text="user ? user.name : '-'"></p>`, { requests });
  // the request is out, its response held
  expect(requests.calls.map((c) => c.path)).toEqual(['/api/user']);
  r.app.destroy();
  await r.settle();
  expect(r.navigations).toEqual([]);
  expect(r.app.resource('user').value()).toBeNull();
  // and a refresh afterwards (a stream event, a timer that fired meanwhile) sends nothing
  await r.app.resource('user').refresh();
  await r.settle();
  expect(requests.calls).toHaveLength(1);
});

test('an action that settles after the page is gone: the write went through, its `then` does not run', async () => {
  const requests = mockRequests({ 'POST /api/save': { ok: true } });
  const r = await render(`<section data-sn-state="{ saved: false }"><button data-sn-post="/api/save" data-sn-then="saved = true; navigate('/done')">save</button></section>`, { requests });
  await r.settle();
  r.root.querySelector('button')!.click();
  r.app.destroy();
  await r.settle();
  expect(requests.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST /api/save']);
  expect(r.navigations).toEqual([]);
});

test('an action that fails after the page is gone: no `catch`, but the failure is still reported', async () => {
  const requests = mockRequests({ 'POST /api/save': { status: 500, body: {} } });
  const errors: unknown[] = [];
  const { configure } = await import('../../src/index.js');
  configure({ onError: (e) => { errors.push(e.status); } });
  try {
    const r = await render(`<button data-sn-post="/api/save" data-sn-catch="navigate('/oops')">save</button>`, { requests });
    await r.settle();
    r.root.querySelector('button')!.click();
    r.app.destroy();
    await r.settle();
    expect(r.navigations).toEqual([]);
    expect(errors).toEqual([500]);
  } finally {
    configure({ onError: null });
  }
});

test('a form that shows its errors, failing after the page is gone: reported, since nothing shows it now', async () => {
  const requests = mockRequests({ 'POST /api/save': { status: 422, body: { message: 'no' } } });
  const errors: unknown[] = [];
  const { configure } = await import('../../src/index.js');
  configure({ onError: (e) => { errors.push(e.status); } });
  try {
    const r = await render(`<form data-sn-post="/api/save"><input name="title"><p data-sn-text="$error ? $error.message : ''"></p><button>save</button></form>`, { requests });
    await r.settle();
    r.root.querySelector('form')!.requestSubmit();
    r.app.destroy();
    await r.settle();
    expect(errors).toEqual([422]);
  } finally {
    configure({ onError: null });
  }
});
