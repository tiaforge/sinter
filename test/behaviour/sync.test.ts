import { $hq, $hv } from '../../src/runtime/url.js';
import { afterEach, expect, test } from 'vitest';
import { compile } from '../../src/compiler/index.js';
import { configure, loginRedirect, onUnauthorized } from '../../src/index.js';
import { render, mockRequests, mockStream } from '../../src/testing/index.js';
import type { Transport } from '../../src/runtime/app.js';

afterEach(() => configure({ request: [], onError: null, sessionProbe: null, transport: null }));

const PAGE = `
  <sn-resource name="contacts" src="/api/contacts" select="contacts" key="id" order="name"></sn-resource>
  <sn-sync src="/api/events/stream">
    <sn-event name="contact_updated" resource="contacts" op="upsert" value="$event.contact" when="$event.contact"></sn-event>
    <sn-event name="contact_updated" resource="contacts" op="refresh" when="!$event.contact"></sn-event>
    <sn-event name="contact_patched" resource="contacts" op="merge" value="{name: $event.name}"></sn-event>
    <sn-event name="contact_removed" resource="contacts" op="remove"></sn-event>
    <sn-event name="contacts_refetch" resource="contacts" op="refresh"></sn-event>
  </sn-sync>
  <ul><template data-sn-for="c in contacts"><li data-sn-text="c.name"></li></template></ul>`;

const names = (root: HTMLElement) => [...root.querySelectorAll('li')].map((l) => l.textContent);

async function setup(contacts = [{ id: 1, name: 'Ada' }]) {
  let data = contacts;
  const requests = mockRequests({ 'GET /api/contacts': () => ({ contacts: data }), 'GET /api/user': { id: 'me' } });
  const stream = mockStream();
  const r = await render(PAGE, { requests, streams: { '/api/events/stream': stream } });
  await r.settle();
  return { ...r, requests, stream, set: (d: typeof contacts) => { data = d; } };
}

test('server events upsert, patch and remove', async () => {
  const { root, stream, flush } = await setup();
  expect(stream.connected).toBe(true);
  stream.emit('contact_updated', { contact: { id: 2, name: 'Bob' } });
  await flush();
  expect(names(root)).toEqual(['Ada', 'Bob']);
  stream.emit('contact_patched', { id: 1, name: 'Zed' });
  await flush();
  expect(names(root)).toEqual(['Bob', 'Zed']);
  stream.emit('contact_removed', { id: 2 });
  await flush();
  expect(names(root)).toEqual(['Zed']);
});

test('an event without the item refreshes through its second <sn-event> (when); refreshes coalesce', async () => {
  const { root, stream, settle, requests, set } = await setup();
  set([{ id: 1, name: 'Ada' }, { id: 3, name: 'Cy' }]);
  stream.emit('contact_updated', { contact: null });
  stream.emit('contacts_refetch', {});
  stream.emit('contacts_refetch', {});
  await settle();
  expect(names(root)).toEqual(['Ada', 'Cy']);
  expect(requests.calls.filter((c) => c.path === '/api/contacts')).toHaveLength(2);
});

test('names islands listen to are subscribed on every connect: while open, while retrying, after a reconnect', async () => {
  // Caley: a component script's app.on('new_email') was lost after a reconnect, the transport given only the mapped names
  const stream = mockStream();
  const connects: string[][] = [], listened: string[] = [];
  configure({
    transport: (url) => {
      if (url !== '/api/events/stream') return undefined;
      const t = stream.transport();
      return { connect(u, ev, st, initial) { connects.push([...initial].sort()); t.connect(u, ev, st, initial); }, listen: (n) => { listened.push(n); t.listen?.(n); }, close: () => t.close() };
    },
    sessionProbe: '/api/user',
  });
  const requests = mockRequests({ 'GET /api/contacts': { contacts: [] }, 'GET /api/user': { id: 'me' } });
  const { app, settle } = await render(PAGE, { requests });
  await settle();
  const mapped = ['contact_patched', 'contact_removed', 'contact_updated', 'contacts_refetch'];
  expect(connects).toEqual([mapped]);
  // while open: subscribed at once
  app.on('new_email', () => {});
  expect(listened).toEqual(['new_email']);
  // while retrying (no transport): kept for the reconnect, which subscribes both
  stream.drop();
  app.on('late', () => {});
  await settle();
  expect(connects).toHaveLength(2);
  expect(connects[1]).toEqual([...mapped, 'late', 'new_email'].sort());
  app.destroy();
});

test('islands receive every server event, mapped or not', async () => {
  const { stream, app } = await setup();
  const got: unknown[] = [];
  app.on('new_email', (p) => got.push(p));
  stream.emit('new_email', { id: 9 });
  expect(got).toEqual([{ id: 9 }]);
});

test('reconnect goes through the session probe and refetches once', async () => {
  configure({ sessionProbe: '/api/user' });
  const { stream, settle, requests, advance } = await setup();
  stream.drop();
  await settle();
  expect(requests.calls.map((c) => c.path)).toEqual(['/api/contacts', '/api/user', '/api/contacts']);
  expect(stream.connected).toBe(true);
  void advance;
});

/** a stream the test opens itself (`open()`): one that connects after the page's data came */
function slowStream() {
  let deliver: ((name: string, payload: unknown) => void) | null = null, state: ((s: 'open' | 'error') => void) | null = null;
  const t: Transport = { connect(_u, ev, st) { deliver = ev; state = st; }, close() { deliver = state = null; } };
  configure({ transport: (url) => (url === '/api/events/stream' ? t : undefined) });
  return { open: () => state?.('open'), emit: (name: string, payload: unknown) => deliver?.(name, payload) };
}

test('the first open reloads, quietly, what the page loaded before it: the events sent meanwhile were missed', async () => {
  const stream = slowStream();
  let data = [{ id: 1, name: 'Ada' }];
  const requests = mockRequests({ 'GET /api/contacts': () => ({ contacts: data }) });
  const { root, app, flush, settle } = await render(PAGE, { requests });
  await settle();
  expect(names(root)).toEqual(['Ada']);
  // Bob was added (and his event sent) before the stream was connected
  data = [{ id: 1, name: 'Ada' }, { id: 2, name: 'Bob' }];
  stream.open();
  await flush();
  // revalidated: no loading state over the list it shows
  expect(requests.pending).toBe(1);
  expect(app.resource('contacts').meta.loading).toBe(false);
  await settle();
  expect(names(root)).toEqual(['Ada', 'Bob']);
  expect(requests.calls.filter((c) => c.path === '/api/contacts')).toHaveLength(2);
  // events from here on apply as they come: nothing more is reloaded
  stream.emit('contact_patched', { id: 2, name: 'Bo' });
  await settle();
  expect(names(root)).toEqual(['Ada', 'Bo']);
  expect(requests.calls.filter((c) => c.path === '/api/contacts')).toHaveLength(2);
});

test('a load still in flight when the stream first opens is not asked again', async () => {
  const stream = slowStream();
  const requests = mockRequests({ 'GET /api/contacts': { contacts: [{ id: 1, name: 'Ada' }] } });
  const { root, flush, settle } = await render(PAGE, { requests });
  await flush();
  expect(requests.pending).toBe(1);
  stream.open();
  await settle();
  expect(names(root)).toEqual(['Ada']);
  expect(requests.calls).toHaveLength(1);
});

test('a resource that has not loaded (its `when` false) is not loaded by the first open', async () => {
  const stream = slowStream();
  const requests = mockRequests({ 'GET /api/contacts': { contacts: [] } });
  const { settle } = await render(PAGE.replace('order="name"', 'order="name" when="false"'), { requests });
  await settle();
  stream.open();
  await settle();
  expect(requests.calls).toHaveLength(0);
});

test('network errors back off and probe again; offline is not logged out', async () => {
  configure({ sessionProbe: '/api/user' });
  let up = false;
  const requests = mockRequests({
    'GET /api/contacts': { contacts: [] },
    'GET /api/user': () => { if (!up) throw new TypeError('offline'); return { id: 'me' }; },
  });
  const stream = mockStream();
  const { settle, advance, navigations } = await render(PAGE, { requests, streams: { '/api/events/stream': stream } });
  await settle();
  stream.drop();
  await settle();
  expect(stream.connected).toBe(false);
  const probes = () => requests.calls.filter((c) => c.path === '/api/user').length;
  const before = probes();
  up = true;
  await advance(2000);
  await settle();
  expect(probes()).toBeGreaterThan(before);
  expect(stream.connected).toBe(true);
  expect(navigations).toEqual([]);
});

test('a 401 from the probe leads to login and no reconnect', async () => {
  configure({ sessionProbe: '/api/user', request: [onUnauthorized(loginRedirect({ to: '/login' }))] });
  const requests = mockRequests({ 'GET /api/contacts': { contacts: [] }, 'GET /api/user': { status: 401 } });
  const stream = mockStream();
  const { settle, navigations } = await render(PAGE, { requests, streams: { '/api/events/stream': stream } });
  await settle();
  stream.drop();
  await settle().catch(() => {});
  expect(navigations).toEqual(['/login']);
  expect(stream.connected).toBe(false);
});

test('pagehide closes the stream; pageshow probes and reconnects', async () => {
  configure({ sessionProbe: '/api/user' });
  const { stream, window, settle } = await setup();
  await window('pagehide');
  expect(stream.connected).toBe(false);
  await window('pageshow');
  await settle();
  expect(stream.connected).toBe(true);
});

/** a stream whose connects open (`ok`), fail before opening (`fail`) or open and close at once (`flap`), counted */
function flakyStream() {
  let mode: 'ok' | 'fail' | 'flap' = 'ok', connected = false, drop: (() => void) | null = null;
  const s = {
    connects: 0,
    set mode(m: 'ok' | 'fail' | 'flap') { mode = m; },
    get connected() { return connected; },
    emit() {},
    drop() { if (connected) { connected = false; drop?.(); } },
    transport: () => ({
      connect(_u: string, _ev: unknown, st: (s: 'open' | 'error') => void) {
        s.connects++;
        drop = () => st('error');
        if (mode === 'fail') queueMicrotask(() => st('error'));
        else queueMicrotask(() => {
          connected = true;
          st('open');
          if (mode === 'flap') queueMicrotask(() => { connected = false; st('error'); });
        });
      },
      close() { connected = false; drop = null; },
    }),
  };
  return s;
}

/** how many connects a minute of the clock makes, a second at a time */
async function minute(s: { connects: number }, advance: (ms: number) => Promise<void>, settle: () => Promise<void>) {
  const before = s.connects;
  for (let i = 0; i < 60; i++) { await advance(1000); await settle(); }
  return s.connects - before;
}

test('a stream that fails while the probe succeeds backs off: no probe-and-reconnect loop', async () => {
  configure({ sessionProbe: '/api/user' });
  const requests = mockRequests({ 'GET /api/contacts': { contacts: [] }, 'GET /api/user': { id: 'me' } });
  const stream = flakyStream();
  const { settle, advance } = await render(PAGE, { requests, streams: { '/api/events/stream': stream as any } });
  await settle();
  expect(stream.connects).toBe(1);
  // the stream endpoint breaks (a proxy's 502) while the session is fine
  stream.mode = 'fail';
  stream.drop();
  await settle();
  // the drop of a working connection reconnects at once; that connect fails, and the next waits
  expect(stream.connects).toBe(2);
  // waits of 1, 2, 4, 8, 16 and 30 s (±25%): a handful of tries in a minute, each after a probe
  const tries = await minute(stream, advance, settle);
  expect(tries).toBeGreaterThanOrEqual(4);
  expect(tries).toBeLessThanOrEqual(7);
  expect(requests.calls.filter((c) => c.path === '/api/user').length).toBe(stream.connects - 1);
  // the endpoint recovers: the next try connects, and stays
  stream.mode = 'ok';
  await advance(31_000);
  await settle();
  expect(stream.connected).toBe(true);
});

test('a server that accepts and closes at once backs off too, with or without the probe', async () => {
  for (const probe of ['/api/user', null]) {
    configure({ sessionProbe: probe });
    const requests = mockRequests({ 'GET /api/contacts': { contacts: [] }, 'GET /api/user': { id: 'me' } });
    const stream = flakyStream();
    const { settle, advance, app } = await render(PAGE, { requests, streams: { '/api/events/stream': stream as any } });
    await settle();
    stream.mode = 'flap';
    stream.drop();
    await settle();
    const tries = await minute(stream, advance, settle);
    expect(tries).toBeGreaterThanOrEqual(4);
    expect(tries).toBeLessThanOrEqual(7);
    app.destroy();
  }
});

test('a connection that stayed open reconnects at once again when it drops, its backoff back at 1 s', async () => {
  configure({ sessionProbe: '/api/user' });
  const requests = mockRequests({ 'GET /api/contacts': { contacts: [] }, 'GET /api/user': { id: 'me' } });
  const stream = flakyStream();
  const { settle, advance } = await render(PAGE, { requests, streams: { '/api/events/stream': stream as any } });
  await settle();
  // a few quick failures grow the backoff
  stream.mode = 'fail';
  stream.drop();
  await settle();
  await minute(stream, advance, settle);
  stream.mode = 'ok';
  await advance(31_000);
  await settle();
  expect(stream.connected).toBe(true);
  // open long enough to count as working
  await advance(10_000);
  const before = stream.connects;
  stream.drop();
  await settle();
  expect(stream.connects).toBe(before + 1);
  expect(stream.connected).toBe(true);
});

test('optimistic layers: overlapping actions and server events mid-flight', async () => {
  const requests = mockRequests({
    'GET /api/m': { m: [{ id: 1, read: false, flagged: false, subject: 'hi' }] },
    'PATCH /api/read': { status: 500 },
    'PATCH /api/flag': null,
  });
  const stream = mockStream();
  const { root, flush, settle } = await render(`
    <sn-resource name="m" src="/api/m" select="m" key="id"></sn-resource>
    <sn-sync src="/s"><sn-event name="msg" resource="m" op="upsert"></sn-event></sn-sync>
    <template data-sn-for="x in m">
      <div>
        <span data-sn-text="[x.subject, x.read ? 'read' : 'unread', x.flagged ? 'flag' : '-'].join(' ')"></span>
        <button id="read" data-sn-patch="/api/read" data-sn-body="{id: x.id}" data-sn-optimistic="merge(x, {read: true})">r</button>
        <button id="flag" data-sn-patch="/api/flag" data-sn-body="{id: x.id}" data-sn-optimistic="merge(x, {flagged: true})">f</button>
      </div>
    </template>`, { requests, streams: { '/s': stream } });
  await settle();
  const text = () => root.querySelector('span')!.textContent;
  root.querySelector<HTMLElement>('#read')!.click();
  root.querySelector<HTMLElement>('#flag')!.click();
  await flush();
  expect(text()).toBe('hi read flag');
  // a server update arrives while both requests are pending
  stream.emit('msg', { id: 1, read: false, flagged: false, subject: 'edited' });
  await flush();
  expect(text()).toBe('edited read flag');
  // the read request fails: only its layer is dropped; the flag request succeeds, so its change stays
  await settle();
  expect(text()).toBe('edited unread flag');
});

test('islands use app.optimistic() with the same layers', async () => {
  const requests = mockRequests({ 'GET /api/m': [{ id: 1 }, { id: 2 }], 'DELETE /api/m': { status: 500 } });
  const { root, flush, settle, app } = await render(`
    <sn-resource name="m" src="/api/m" key="id"></sn-resource>
    <p data-sn-text="m.length"></p>`, { requests });
  await settle();
  const res = app.resource('m');
  const p = app.optimistic(() => res.remove('1'), () => app.request('/api/m', { method: 'DELETE' })).catch((e) => e);
  await flush();
  expect([root.querySelector('p')!.textContent, app.resource('m').waiting()]).toEqual(['1', 1]);
  await settle();
  expect(((await p) as { status: number }).status).toBe(500);
  await flush();
  expect([root.querySelector('p')!.textContent, app.resource('m').waiting()]).toEqual(['2', 0]);
});

test('<sn-sync> inside a state element: src and event expressions read that state', async () => {
  // Caley's mail page: refetch the list only for the mailbox that is open
  const requests = mockRequests({ 'GET /api/m': [] });
  const stream = mockStream();
  const { root, settle } = await render(`<main data-sn-state="{ sel: 'inbox', topic: 'mail' }">
    <sn-resource name="m" src="/api/m" key="id"></sn-resource>
    <sn-sync src="/s/{topic}">
      <sn-event name="refetch" resource="m" op="refresh" when="$event.mailbox === sel"></sn-event>
    </sn-sync>
    <button data-sn-on-click="sel = 'sent'"></button>
    <p data-sn-text="m.length"></p></main>`, { requests, streams: { '/s/mail': stream } });
  await settle();
  const loads = () => requests.calls.filter((c) => c.path === '/api/m').length;
  expect(loads()).toBe(1);
  stream.emit('refetch', { mailbox: 'sent' });
  await settle();
  expect(loads()).toBe(1);
  stream.emit('refetch', { mailbox: 'inbox' });
  await settle();
  expect(loads()).toBe(2);
  root.querySelector('button')!.click();
  await settle();
  stream.emit('refetch', { mailbox: 'sent' });
  await settle();
  expect(loads()).toBe(3);
});

test('<sn-event> reads data-sn-let names around the sync in when and then, beside the payload, $event', async () => {
  // Caley's mail page: `open` is derived from state on an ancestor of the <sn-sync>
  const stream = mockStream();
  const { root, settle } = await render(`<main data-sn-state="{ sel: { uid: 1, mailbox: 'inbox' }, seen: 0 }" data-sn-let="{ open: sel, box: sel.mailbox, items: m.length }">
    <sn-resource name="m" src="/api/m" key="id"></sn-resource>
    <div data-sn-state="{ hits: '' }">
      <sn-sync src="/s">
        <sn-event name="updated" when="$event.mailbox === box" then="open.uid === $event.uid && seen++; hits = hits + items"></sn-event>
        <sn-event name="named" then="hits = hits + open.uid"></sn-event>
      </sn-sync>
      <button data-sn-on-click="sel = { uid: 2, mailbox: 'sent' }"></button>
      <p data-sn-text="seen + ' ' + hits"></p>
    </div></main>`, { requests: mockRequests({ 'GET /api/m': [{ id: 1 }, { id: 2 }] }), streams: { '/s': stream } });
  await settle();
  const text = () => root.querySelector('p')!.textContent;
  stream.emit('updated', { uid: 1, mailbox: 'inbox' });
  await settle();
  expect(text()).toBe('1 2');
  stream.emit('updated', { uid: 1, mailbox: 'sent' });
  await settle();
  expect(text()).toBe('1 2');
  // the lets follow the state they are computed from
  root.querySelector('button')!.click();
  await settle();
  stream.emit('updated', { uid: 2, mailbox: 'sent' });
  await settle();
  expect(text()).toBe('2 22');
  // a payload field named like a let is hidden by it
  stream.emit('named', { open: { uid: 9 } });
  await settle();
  expect(text()).toBe('2 222');
});

test('an app destroyed before its streams connect opens none', async () => {
  const { mount } = await import('../../src/runtime/app.js');
  const { defaultEnv } = await import('../../src/runtime/env.js');
  const sse = (await import('../../src/sse.js')).default;
  const { compileParts } = await import('../../src/compiler/index.js');
  const parts = compileParts(`<html><head></head><body>${PAGE}</body></html>`, {
    file: '/p/x.html', root: '/p', dev: false, readFile: () => '', helpers: { module: null, names: [], namespaces: {} },
  });
  const fns = new Function('$k', '$hv', '$hq', `return [${parts.fns.join(',')}]`)((x: unknown) => x, $hv, $hq);
  // its own root: the previous test's page is still mounted on the document
  const host = document.createElement('div');
  host.innerHTML = /<body>([\s\S]*)<\/body>/i.exec(parts.html)![1]!;
  let open = 0;
  const env = { ...defaultEnv, href: () => 'http://localhost/', fetch: async () => new Response('{"contacts":[]}', { headers: { 'Content-Type': 'application/json' } }) };
  const { compactIR } = await import('../../src/ir.js');
  const app = mount(host, { ir: compactIR(parts.ir), fns, env, features: [sse], transport: () => ({ connect() { open++; }, close() { open--; } }) });
  app.destroy();
  await new Promise((r) => setTimeout(r, 10));
  expect(open).toBe(0);
  let ran = false;
  app.addCleanup(() => { ran = true; });   // after destroy(): runs at once
  expect(ran).toBe(true);
});

test('<sn-sync>s that share a stream URL share one connection, and all their events apply', async () => {
  // Caley: the nav partial's sync and the page's sync both use /api/events/stream
  let connects = 0;
  let open = 0;
  const stream = mockStream();
  const counted = (): ReturnType<typeof stream.transport> => {
    const t = stream.transport();
    return {
      connect(...a) { connects++; open++; t.connect(...a); },
      listen: (n) => t.listen?.(n),
      close() { open--; t.close(); },
    };
  };
  configure({ transport: (url) => (url === '/api/events/stream' ? counted() : undefined) });
  const requests = mockRequests({ 'GET /api/contacts': { contacts: [{ id: 1, name: 'Ada' }] }, 'GET /api/n': { unread: 0 }, 'GET /api/user': { id: 'me' } });
  try {
    const { root, app, flush, settle } = await render(`
      <nav-sync></nav-sync>
      ${PAGE}
      <p data-sn-text="n.unread"></p>`, {
      requests,
      components: { 'nav-sync': `<template data-sn-props=""><div><sn-resource name="n" src="/api/n"></sn-resource>
        <sn-sync src="/api/events/stream">
          <sn-event name="unread" resource="n" op="upsert"></sn-event>
          <sn-event name="contacts_refetch" resource="n" op="refresh"></sn-event>
        </sn-sync></div></template>` },
    });
    await settle();
    expect(connects).toBe(1);
    stream.emit('contact_updated', { contact: { id: 2, name: 'Bob' } });
    stream.emit('unread', { unread: 4 });
    await flush();
    expect(names(root)).toEqual(['Ada', 'Bob']);
    expect(root.querySelector('p')!.textContent).toBe('4');
    // an event both syncs map applies in both, and islands still see it once
    const got: unknown[] = [];
    app.on('contacts_refetch', (p) => got.push(p));
    stream.emit('contacts_refetch', {});
    await settle();
    expect(got).toHaveLength(1);
    expect(requests.calls.filter((c) => c.path === '/api/n')).toHaveLength(2);
    expect(requests.calls.filter((c) => c.path === '/api/contacts')).toHaveLength(2);

    // a reconnect is one probe and one reconnect, refetching what either sync feeds
    configure({ sessionProbe: '/api/user' });
    stream.drop();
    await settle();
    expect(connects).toBe(2);
    expect(requests.calls.filter((c) => c.path === '/api/user')).toHaveLength(1);
    expect(requests.calls.filter((c) => c.path === '/api/n')).toHaveLength(3);
    expect(requests.calls.filter((c) => c.path === '/api/contacts')).toHaveLength(3);

    app.destroy();
    expect(open).toBe(0);
  } finally {
    configure({ transport: null });
  }
});

test('<sn-sync>s with different stream URLs keep their own connections', async () => {
  const a = mockStream();
  const b = mockStream();
  const requests = mockRequests({ 'GET /api/contacts': { contacts: [] } });
  const { root, flush, settle } = await render(`
    <sn-resource name="contacts" src="/api/contacts" select="contacts" key="id"></sn-resource>
    <sn-sync src="/s/a"><sn-event name="up" resource="contacts" op="upsert" value="$event.contact"></sn-event></sn-sync>
    <sn-sync src="/s/b"><sn-event name="up" resource="contacts" op="upsert" value="$event.contact"></sn-event></sn-sync>
    <ul><template data-sn-for="c in contacts"><li data-sn-text="c.name"></li></template></ul>`, { requests, streams: { '/s/a': a, '/s/b': b } });
  await settle();
  expect(a.connected && b.connected).toBe(true);
  a.emit('up', { contact: { id: 1, name: 'Ada' } });
  b.emit('up', { contact: { id: 2, name: 'Bob' } });
  await flush();
  expect(names(root)).toEqual(['Ada', 'Bob']);
});

test('`then` on <sn-event> runs after the change, with the payload and the sync\'s state in scope', async () => {
  // Caley: a removed contact closes the detail dialog that shows it
  const requests = mockRequests({ 'GET /api/contacts': { contacts: [{ id: 1, name: 'Ada' }, { id: 2, name: 'Bob' }] } });
  const stream = mockStream();
  let app: any;
  const seen: unknown[] = [];
  const r = await render(`<main data-sn-state="{ sel: null, removed: 0 }">
    <sn-resource name="contacts" src="/api/contacts" select="contacts" key="id" order="name"></sn-resource>
    <sn-sync src="/api/events/stream">
      <sn-event name="contact_removed" resource="contacts" op="remove"
                then="removed++; seen($event.id); sel?.id === $event.id && (sel = null, closeDialog('detail'))"></sn-event>
    </sn-sync>
    <ul><template data-sn-for="c in contacts"><li data-sn-on-click="sel = c; openDialog('detail')" data-sn-text="c.name"></li></template></ul>
    <p data-sn-text="removed + ' ' + (sel?.name ?? '-')"></p>
    <dialog id="detail"><h2 data-sn-text="sel?.name"></h2></dialog></main>`, {
    requests, streams: { '/api/events/stream': stream },
    helpers: { seen: (id: number) => seen.push([id, app.resource('contacts').all().map((c: any) => c.name)]) },
  });
  app = r.app;
  await r.settle();
  r.root.querySelectorAll('li')[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await r.flush();
  const dialog = r.root.querySelector('dialog')!;
  expect(dialog.open).toBe(true);
  expect(dialog.querySelector('h2')!.textContent).toBe('Bob');

  // another contact: the dialog stays open; the state write re-renders
  stream.emit('contact_removed', { id: 1 });
  await r.flush();
  expect(dialog.open).toBe(true);
  expect(r.root.querySelector('p')!.textContent).toBe('1 Bob');
  // the one it shows: the handler sees the list without it, clears `sel` and closes the dialog
  stream.emit('contact_removed', { id: 2 });
  await r.flush();
  expect(seen).toEqual([[1, ['Bob']], [2, []]]);
  expect(dialog.open).toBe(false);
  expect(r.root.querySelector('p')!.textContent).toBe('2 -');
});

test('`then` without resource and op only runs the handler; `when` gates it; a payload that cannot apply skips it', async () => {
  const requests = mockRequests({ 'GET /api/contacts': { contacts: [{ id: 1, name: 'Ada' }] } });
  const stream = mockStream();
  const { root, flush } = await render(`<main data-sn-state="{ last: '', n: 0 }">
    <sn-resource name="contacts" src="/api/contacts" select="contacts" key="id"></sn-resource>
    <sn-sync src="/api/events/stream">
      <sn-event name="notice" then="last = $event.text" when="$event.text !== 'skip'"></sn-event>
      <sn-event name="contact_removed" resource="contacts" op="remove" then="n++"></sn-event>
    </sn-sync>
    <p data-sn-text="last + ' ' + n + ' ' + contacts.length"></p></main>`, { requests, streams: { '/api/events/stream': stream } });
  const text = () => root.querySelector('p')!.textContent;
  await flush();
  stream.emit('notice', { text: 'hello' });
  stream.emit('notice', { text: 'skip' });
  // no key in the payload: nothing is removed and `then` does not run
  stream.emit('contact_removed', {});
  await flush();
  expect(text()).toBe('hello 0 0');
});

test('server events render with the next frame: a burst renders once; a handler still renders at once', async () => {
  const requests = mockRequests({ 'GET /api/contacts': { contacts: [{ id: 1, name: 'Ada' }] } });
  const stream = mockStream();
  const { root, frame, app, settle } = await render(`
    <sn-resource name="contacts" src="/api/contacts" select="contacts" key="id" order="name"></sn-resource>
    <div data-sn-state="{ n: 0, clicks: 0 }">
      <sn-sync src="/api/events/stream">
        <sn-event name="contact_patched" resource="contacts" op="merge" value="{name: $event.name}" then="n = n + 1"></sn-event>
      </sn-sync>
      <b data-sn-text="n"></b> <i data-sn-text="clicks"></i>
      <button data-sn-on-click="clicks = clicks + 1"></button>
      <ul><template data-sn-for="c in contacts"><li data-sn-text="c.name"></li></template></ul>
    </div>`, { requests, streams: { '/api/events/stream': stream }, frames: true });
  await settle();
  await frame();
  const flushes: number[] = [];
  app.afterFlush.push(() => flushes.push(1));
  for (const name of ['B', 'C', 'D']) stream.emit('contact_patched', { id: 1, name });
  for (let j = 0; j < 10; j++) await Promise.resolve();
  // applied to the store and state at once, rendered with the frame
  expect(names(root)).toEqual(['Ada']);
  expect(app.resource('contacts').all()[0]).toMatchObject({ name: 'D' });
  await frame();
  expect(names(root)).toEqual(['D']);
  expect(root.querySelector('b')!.textContent).toBe('3');
  expect(flushes).toHaveLength(1);
  // a click flushes in a microtask, and takes the waiting server changes with it
  stream.emit('contact_patched', { id: 1, name: 'E' });
  root.querySelector('button')!.click();
  for (let j = 0; j < 10; j++) await Promise.resolve();
  expect(names(root)).toEqual(['E']);
  expect(root.querySelector('i')!.textContent).toBe('1');
  await frame();
  expect(flushes).toHaveLength(2);
});

test('a hidden page renders server events in a microtask (no frames come)', async () => {
  const requests = mockRequests({ 'GET /api/contacts': { contacts: [{ id: 1, name: 'Ada' }] } });
  const stream = mockStream();
  const { root, visibility, settle } = await render(PAGE, { requests, streams: { '/api/events/stream': stream }, frames: true });
  await settle();
  await visibility('hidden');
  stream.emit('contact_patched', { id: 1, name: 'Zed' });
  for (let j = 0; j < 10; j++) await Promise.resolve();
  expect(names(root)).toEqual(['Zed']);
});

// ---- $meta.<resource>.live

const LIVE = `
  <sn-resource name="contacts" src="/api/contacts" select="contacts" key="id"></sn-resource>
  <sn-resource name="plain" src="/api/plain"></sn-resource>
  <sn-sync src="/api/events/stream">
    <sn-event name="contact_updated" resource="contacts" op="upsert" value="$event.contact"></sn-event>
  </sn-sync>
  <b data-sn-text="[$meta.contacts.live, $meta.plain.live].join()"></b>`;

test('$meta.<resource>.live: connecting, open, retrying while the probe waits, open again; null for a resource no stream feeds', async () => {
  configure({ sessionProbe: '/api/user' });
  let up = true;
  const requests = mockRequests({
    'GET /api/contacts': { contacts: [] }, 'GET /api/plain': {},
    'GET /api/user': () => { if (!up) throw new TypeError('offline'); return { id: 'me' }; },
  });
  const stream = mockStream();
  const { root, settle, advance, flush } = await render(LIVE, { requests, streams: { '/api/events/stream': stream } });
  const live = () => root.querySelector('b')!.textContent;
  await settle();
  expect(live()).toBe('open,');
  up = false;
  stream.drop();
  await settle();
  expect(live()).toBe('retrying,');
  up = true;
  await advance(2000);
  await settle();
  await flush();
  expect(live()).toBe('open,');
});

test('$meta.<resource>.live is the worst state of the streams feeding the resource', async () => {
  configure({ sessionProbe: '/api/user' });
  let up = true;
  const requests = mockRequests({
    'GET /api/contacts': { contacts: [] },
    'GET /api/user': () => { if (!up) throw new TypeError('offline'); return { id: 'me' }; },
  });
  const a = mockStream(), b = mockStream();
  const { root, settle } = await render(`
    <sn-resource name="contacts" src="/api/contacts" select="contacts" key="id"></sn-resource>
    <sn-sync src="/api/a"><sn-event name="x" resource="contacts" op="refresh"></sn-event></sn-sync>
    <sn-sync src="/api/b"><sn-event name="y" resource="contacts" op="refresh"></sn-event></sn-sync>
    <b data-sn-text="$meta.contacts.live"></b>`, { requests, streams: { '/api/a': a, '/api/b': b } });
  await settle();
  const live = () => root.querySelector('b')!.textContent;
  expect(live()).toBe('open');
  up = false;
  b.drop();
  await settle();
  expect(live()).toBe('retrying');
});

test('$meta.<resource>.live is connecting while the stream has not opened', async () => {
  const requests = mockRequests({ 'GET /api/contacts': { contacts: [] }, 'GET /api/plain': {} });
  const never = { connected: false, emit() {}, drop() {}, transport: () => ({ connect() {}, close() {} }) };
  const { root, settle } = await render(LIVE, { requests, streams: { '/api/events/stream': never as any } });
  await settle();
  expect(root.querySelector('b')!.textContent).toBe('connecting,');
});

// ---- a dead connection that looks open: the heartbeat, showing the page again, going online

const HB_PAGE = PAGE.replace('<sn-sync src="/api/events/stream">', '<sn-sync src="/api/events/stream" heartbeat="30s">');

async function heartbeatSetup(page = HB_PAGE) {
  configure({ sessionProbe: '/api/user' });
  let n = 0;
  const requests = mockRequests({ 'GET /api/contacts': () => ({ contacts: [{ id: 1, name: n++ ? 'Ada (new)' : 'Ada' }] }), 'GET /api/user': { id: 'me' } });
  const stream = mockStream();
  const r = await render(page, { requests, streams: { '/api/events/stream': stream } });
  await r.settle();
  const loads = () => requests.calls.filter((c) => c.path === '/api/contacts').length;
  return { ...r, requests, stream, loads };
}

test('heartbeat: a stream silent for twice its heartbeat reconnects and reloads, quietly', async () => {
  const { root, stream, settle, advance, loads, app, flush } = await heartbeatSetup();
  // heartbeats (or any event) keep it: no reconnect in five minutes
  for (let i = 0; i < 10; i++) { await advance(30_000); stream.emit('heartbeat', 1); await settle(); }
  expect(loads()).toBe(1);
  // the connection died without a word (a phone in the background, a network that changed): nothing comes
  await advance(59_000);
  await settle();
  expect(loads()).toBe(1);
  await advance(2_000);
  await flush();
  // the reload revalidates: no loading state over what the page shows
  expect(app.resource('contacts').meta.loading).toBe(false);
  await settle();
  expect(loads()).toBe(2);
  expect(stream.connected).toBe(true);
  expect(names(root)).toEqual(['Ada (new)']);
});

test('heartbeat: the name is subscribed on every connect, with no <sn-event> mapping it', async () => {
  configure({ sessionProbe: '/api/user' });
  const connects: string[][] = [];
  const t: Transport = { connect(_u, _ev, st, names) { connects.push([...names]); queueMicrotask(() => st('open')); }, close() {} };
  configure({ transport: (url) => (url === '/api/events/stream' ? t : undefined) });
  const requests = mockRequests({ 'GET /api/contacts': { contacts: [] }, 'GET /api/user': { id: 'me' } });
  const { settle, advance } = await render(HB_PAGE, { requests });
  await settle();
  await advance(61_000);
  await settle();
  expect(connects).toHaveLength(2);
  for (const c of connects) expect(c).toContain('heartbeat');
  // without the attribute, nothing more is subscribed than before
  connects.length = 0;
  const plain = await render(PAGE, { requests });
  await plain.settle();
  expect(connects[0]).not.toContain('heartbeat');
});

test('heartbeat: a hidden page is not reconnected; shown again after the silence, it reconnects at once', async () => {
  const { stream, settle, advance, loads, visibility } = await heartbeatSetup();
  await visibility('hidden');
  await advance(10 * 60_000);
  await settle();
  expect(loads()).toBe(1);
  await visibility('visible');
  await settle();
  expect(loads()).toBe(2);
  expect(stream.connected).toBe(true);
  // shown after a short absence with heartbeats coming: nothing to do
  await visibility('hidden');
  await advance(20_000);
  stream.emit('heartbeat', 1);
  await visibility('visible');
  await settle();
  expect(loads()).toBe(2);
  // the check runs on after the page was shown
  await advance(61_000);
  await settle();
  expect(loads()).toBe(3);
});

test('heartbeat: a server slower than its heartbeat does not loop: forced reconnects back off', async () => {
  const { settle, advance, loads } = await heartbeatSetup();
  // the server never sends one: each connection is given up after 60 s, and each lasted past STABLE
  for (let i = 0; i < 10; i++) { await advance(61_000); await settle(); }
  expect(loads()).toBeLessThanOrEqual(11);
  expect(loads()).toBeGreaterThanOrEqual(9);
});

test('going online reconnects an open stream and reloads what it feeds; with or without a heartbeat', async () => {
  for (const page of [PAGE, HB_PAGE]) {
    const { stream, settle, advance, loads, window, app, root } = await heartbeatSetup(page);
    await advance(15_000);
    await window('online');
    await settle();
    expect(loads()).toBe(2);
    expect(stream.connected).toBe(true);
    expect(names(root)).toEqual(['Ada (new)']);
    // a burst of online events (a phone between networks) reconnects once, then waits as any quick drop
    await window('online');
    await window('online');
    await settle();
    expect(loads()).toBeLessThanOrEqual(3);
    app.destroy();
  }
});

test('going online cuts a waiting reconnect short', async () => {
  configure({ sessionProbe: '/api/user' });
  const requests = mockRequests({ 'GET /api/contacts': { contacts: [] }, 'GET /api/user': { id: 'me' } });
  const stream = flakyStream();
  const { settle, advance, window } = await render(PAGE, { requests, streams: { '/api/events/stream': stream as any } });
  await settle();
  stream.mode = 'fail';
  stream.drop();
  await settle();
  // a few failures: the next try is many seconds away
  await minute(stream, advance, settle);
  const before = stream.connects;
  stream.mode = 'ok';
  await window('online');
  await settle();
  expect(stream.connects).toBe(before + 1);
  expect(stream.connected).toBe(true);
});

test('heartbeat: the compiler checks the value', () => {
  const opts = { file: '/x/i.html', root: '/x', dev: false, helpers: { module: null, names: [], namespaces: {} }, readFile: () => '' };
  const page = (v: string) => `<sn-resource name="jobs" src="/api/jobs"></sn-resource><sn-sync src="/api/events" heartbeat="${v}"><sn-event name="x" resource="jobs" op="refresh"></sn-event></sn-sync><p data-sn-text="jobs"></p>`;
  const ok = compile(page('30s'), opts);
  expect(ok.diagnostics).toEqual([]);
  expect(ok.module).toContain('"heartbeat":30000');
  const errors = (v: string) => compile(page(v), opts).diagnostics.map((d) => `${d.code} ${d.message}`);
  expect(errors('500ms')).toEqual(['SN401 `heartbeat` must be at least `1s`']);
  for (const v of ['', 'often', '30']) expect(errors(v)).toEqual([expect.stringMatching(/^SN401 `heartbeat` takes how often the server sends/)]);
});

const SPACES = `
  <sn-resource name="pages" src="/api/pages?space={$url.space}" key="id"></sn-resource>
  <sn-sync src="/s?space={$url.space}">
    <sn-event name="up" resource="pages" op="upsert"></sn-event>
  </sn-sync>
  <a href="?space=b">b</a>
  <button data-sn-on-click="$url.other = '1'"></button>
  <i data-sn-text="$meta.pages.live"></i><b data-sn-text="$url.other"></b>
  <ul><template data-sn-for="p in pages"><li data-sn-text="p.name"></li></template></ul>`;

test('<sn-sync> follows its src: a same-page link to another parameter opens that stream and closes the old one', async () => {
  // Caley's wiki: another wiki chosen in the page kept the stream of the first
  const a = mockStream(), b = mockStream();
  const requests = mockRequests({ 'GET /api/pages': (c) => [{ id: 1, name: c.url.includes('space=b') ? 'B1' : 'A1' }] });
  const { root, settle } = await render(SPACES, { requests, url: 'http://localhost/?space=a', streams: { '/s?space=a': a, '/s?space=b': b } });
  await settle();
  expect([a.connected, b.connected]).toEqual([true, false]);
  root.querySelector('a')!.click();
  await settle();
  expect([a.connected, b.connected]).toEqual([false, true]);
  expect(root.querySelector('i')!.textContent).toBe('open');
  b.emit('up', { id: 2, name: 'B2' });
  await settle();
  expect(names(root)).toEqual(['B1', 'B2']);
});

test('<sn-sync> follows its src: a change it does not read, or that gives the same URL, keeps the connection', async () => {
  let connects = 0;
  const s = mockStream(), counted = { ...s, transport: () => { connects++; return s.transport(); } } as typeof s;
  const requests = mockRequests({ 'GET /api/pages': [] });
  const { root, settle } = await render(SPACES, { requests, url: 'http://localhost/?space=a', streams: { '/s?space=a': counted } });
  await settle();
  root.querySelector('button')!.click();
  await settle();
  expect(root.querySelector('b')!.textContent).toBe('1');
  expect(connects).toBe(1);
});

test('<sn-sync> follows its src: elements that shared a URL part and meet again; the old connection stays closed', async () => {
  const x = mockStream(), y = mockStream();
  const requests = mockRequests({ 'GET /api/l': [], 'GET /api/user': {} });
  configure({ sessionProbe: '/api/user' });
  const { root, settle } = await render(`<main data-sn-state="{ t: 'x' }">
    <sn-resource name="l" src="/api/l" key="id"></sn-resource>
    <sn-sync src="/s/x"><sn-event name="up" resource="l" op="upsert"></sn-event></sn-sync>
    <sn-sync src="/s/{t}"><sn-event name="also" resource="l" op="upsert"></sn-event></sn-sync>
    <button data-sn-on-click="t = t === 'x' ? 'y' : 'x'"></button>
    <ul><template data-sn-for="c in l"><li data-sn-text="c.name"></li></template></ul></main>`, { requests, streams: { '/s/x': x, '/s/y': y } });
  await settle();
  root.querySelector('button')!.click();
  await settle();
  expect([x.connected, y.connected]).toEqual([true, true]);
  x.emit('up', { id: 1, name: 'X' });
  x.emit('also', { id: 9, name: 'no longer mapped here' });
  y.emit('also', { id: 2, name: 'Y' });
  await settle();
  expect(names(root)).toEqual(['X', 'Y']);
  root.querySelector('button')!.click();
  await settle();
  // (back in view, online again: what ended does not come back)
  for (const type of ['pagehide', 'pageshow', 'online']) window.dispatchEvent(new Event(type));
  await settle();
  expect([x.connected, y.connected]).toEqual([true, false]);
  x.emit('also', { id: 3, name: 'Z' });
  await settle();
  expect(names(root)).toContain('Z');
});
