// Streams across a swap (docs/spec.md, Swaps; src/lean/rt-sse.ts): a swap's leave parks the old page's open
// connections; the next page takes the one whose URL it declares, with the same transport; the swap's window closes a
// task after `sn-page`, closing what nobody took and replaying to the next page what arrived meanwhile. Each test
// does what swap-run.ts does at a commit: the flag, the old page's unmount, the next page's mount, the window's close.
import { afterEach, expect, test } from 'vitest';
import { configure } from '../../src/index.js';
import { render, mockRequests, mockStream, type MockStream } from '../../src/testing/index.js';
import * as rt from '../../src/lean/rt.js';

const SW = Symbol.for('sinter.streams');
const g = globalThis as unknown as Record<symbol, unknown>;

afterEach(() => { g[SW] = 0; configure({ sessionProbe: null }); });

const page = (tag: string, src = '/events', extra = '') => `<div data-sn-state="{ got: [] }">
  <sn-resource name="items" src="/api/items" select="items" key="id"></sn-resource>
  <sn-sync src="${src}">
    <sn-event name="item" resource="items" op="upsert"></sn-event>
    <sn-event name="note" then="got = [...got, '${tag}:' + $event.text]"></sn-event>${extra}
  </sn-sync>
  <p id="got" data-sn-text="got.join(',')"></p><p id="live" data-sn-text="$meta.items.live"></p>
  <ul><template data-sn-for="x in items"><li data-sn-text="x.id"></li></template></ul></div>`;
const A = page('A'), B = page('B');
const NONE = '<p>no stream</p>';

/** counts each connect of the mock (a takeover connects nothing) */
function counted(s: MockStream) {
  let connects = 0;
  const t = s.transport.bind(s);
  (s as { transport: () => unknown }).transport = () => { const x = t(); const c = x.connect; x.connect = (...a: Parameters<typeof c>) => { connects++; c(...a); }; return x; };
  return { get connects() { return connects; } };
}

const requests = () => mockRequests({ 'GET /api/items': { items: [] } });
const text = (root: HTMLElement, id: string) => root.querySelector('#' + id)!.textContent;

/** a swap from the page shown to `next`: `gap` runs after the old page went, before the next mounts; `before` after the mount, before the window closes */
async function swapTo(next: string, streams: Record<string, MockStream>, o: { gap?: () => void; before?: () => void } = {}) {
  g[SW] = 1;
  (rt as unknown as { $test: { destroy(): void } }).$test.destroy();
  const close = g[SW] as (() => void) | number;
  g[SW] = 0;
  o.gap?.();
  const r = await render(next, { requests: requests(), streams });
  o.before?.();
  if (typeof close == 'function') close();
  await r.flush();
  return { r, close };
}

async function onA(s: MockStream, src = '/events') {
  const r = await render(src == '/events' ? A : page('A', src), { requests: requests(), streams: { [src]: s } });
  await r.settle();
  return r;
}

test('a stream both pages declare stays open across the swap: one connection, the next page maps its events', async () => {
  const s = mockStream(), n = counted(s);
  await onA(s);
  expect(n.connects).toBe(1);
  const { r } = await swapTo(B, { '/events': s });
  await r.settle();
  expect(n.connects).toBe(1);
  expect(s.connected).toBe(true);
  s.emit('note', { text: 'live' });
  s.emit('item', { id: 7 });
  await r.flush();
  expect(text(r.root, 'got')).toBe('B:live');
  expect(text(r.root, 'live')).toBe('open');
  expect([...r.root.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['7']);
});

test('events in the gap reach the next page once, in order, before a live event; the old page runs none', async () => {
  const s = mockStream();
  const a = await onA(s);
  const heard: string[] = [];
  const { r } = await swapTo(B, { '/events': s }, {
    gap: () => { s.emit('note', { text: '1' }); s.emit('note', { text: '2' }); },
    // after the takeover, before the window closes: held too, after those before it
    before: () => { rt.instance().on('note', (p: { text: string }) => heard.push(p.text)); s.emit('note', { text: '3' }); },
  });
  s.emit('note', { text: '4' });
  await r.flush();
  expect(text(r.root, 'got')).toBe('B:1,B:2,B:3,B:4');
  expect(heard).toEqual(['1', '2', '3', '4']);
  expect(a.root.querySelector('#got')?.textContent ?? '').not.toContain('A:');
});

test('a page without the stream: it closes when the window does; what arrived goes to nobody', async () => {
  const s = mockStream();
  await onA(s);
  const { r } = await swapTo(NONE, {}, { gap: () => s.emit('note', { text: 'x' }) });
  expect(s.connected).toBe(false);
  expect(r.root.textContent).toBe('no stream');
});

test('another URL: the old one closes at the window, the next page opens its own', async () => {
  const s = mockStream(), o = mockStream(), n = counted(o);
  await onA(s);
  const { r } = await swapTo(page('B', '/other'), { '/events': s, '/other': o }, { gap: () => s.emit('note', { text: 'lost' }) });
  await r.settle();
  expect(s.connected).toBe(false);
  expect(o.connected).toBe(true);
  expect(n.connects).toBe(1);
  expect(text(r.root, 'got')).toBe('');
});

test('no swap (a render after another): the stream closes as before, nothing parks', async () => {
  const s = mockStream(), n = counted(s);
  await onA(s);
  const r = await render(B, { requests: requests(), streams: { '/events': s } });
  await r.settle();
  expect(n.connects).toBe(2);
});

test('Back and Forth: the connection passes from page to page, each swap with its own window', async () => {
  const s = mockStream(), n = counted(s);
  await onA(s);
  let { r } = await swapTo(B, { '/events': s }, { gap: () => s.emit('note', { text: '1' }) });
  expect(text(r.root, 'got')).toBe('B:1');
  ({ r } = await swapTo(A, { '/events': s }, { gap: () => s.emit('note', { text: '2' }) }));
  expect(text(r.root, 'got')).toBe('A:2');
  expect(n.connects).toBe(1);
});

test('a newer swap before the first window closes: what the first next page held goes to the second, once', async () => {
  const s = mockStream();
  await onA(s);
  // swap 1: taken by B, its window still open
  g[SW] = 1;
  (rt as unknown as { $test: { destroy(): void } }).$test.destroy();
  const close1 = g[SW] as () => void;
  g[SW] = 0;
  s.emit('note', { text: '1' });
  await render(B, { requests: requests(), streams: { '/events': s } });
  s.emit('note', { text: '2' });
  // swap 2, to A, before window 1 closes
  const { r } = await swapTo(A, { '/events': s }, { gap: () => s.emit('note', { text: '3' }), before: () => close1() });
  expect(text(r.root, 'got')).toBe('A:1,A:2,A:3');
  expect(s.connected).toBe(true);
});

test('$meta.live: open on the next page at once, no connecting', async () => {
  const s = mockStream();
  await onA(s);
  let seen = '';
  await swapTo(B, { '/events': s }, { before: () => { seen = document.querySelector('#live')?.textContent ?? ''; } });
  expect(seen).toBe('open');
});

test('an error after the takeover, before the window closes: what arrived before it is replayed, the reconnect loads what the next page feeds', async () => {
  const s = mockStream(), n = counted(s);
  await onA(s);
  const req = requests();
  g[SW] = 1;
  (rt as unknown as { $test: { destroy(): void } }).$test.destroy();
  const close = g[SW] as () => void;
  g[SW] = 0;
  s.emit('note', { text: '1' });
  const r = await render(B, { requests: req, streams: { '/events': s } });
  await r.settle();
  s.drop();
  close();
  await r.advance(5000);
  await r.settle();
  expect(req.calls.filter((c) => c.path == '/api/items').length).toBe(2);
  expect(s.connected).toBe(true);
  expect(n.connects).toBe(2);
  expect(text(r.root, 'got')).toBe('B:1');
});

test('more than the cap held: the newest kept, what the stream feeds loads again', async () => {
  const s = mockStream();
  await onA(s);
  const req = requests();
  g[SW] = 1;
  (rt as unknown as { $test: { destroy(): void } }).$test.destroy();
  const close = g[SW] as () => void;
  g[SW] = 0;
  for (let i = 0; i < 1005; i++) s.emit('note', { text: String(i) });
  const r = await render(B, { requests: req, streams: { '/events': s } });
  await r.settle();
  close();
  await r.settle();
  const got = text(r.root, 'got')!.split(',');
  expect(got).toHaveLength(1000);
  expect(got[0]).toBe('B:5');
  // (the next page's own load, and one more for what was dropped)
  expect(req.calls.filter((c) => c.path == '/api/items').length).toBe(2);
});

test('pagehide while parked: what is parked closes, nothing is replayed later', async () => {
  const s = mockStream();
  const a = await onA(s);
  g[SW] = 1;
  (rt as unknown as { $test: { destroy(): void } }).$test.destroy();
  g[SW] = 0;
  expect(s.connected).toBe(true);
  await a.window('pagehide');
  expect(s.connected).toBe(false);
});
