// Streams across a swap on the next back end, the cases of main's test/behaviour/stream-handover.test.ts (deleted in
// phase 5 commit 9) that test/next/sync-handover.test.ts and swap-abort-streams.test.ts did not cover. Each test does
// what rt/swap.ts does around its commit, through the nav file's hooks (rt/swap-streams.ts `streams`): `a` at the
// navigation's start, `d` around the destroy of the page shown (its streams parked), and `d`'s result once the next
// page has mounted (what it does not declare closes a task later; what it parked over a URL over state, after 10 s).
// Where next's contract differs from main's (CONTRACT.md "Swaps": configured transports are not handed over; the swap's
// reload rule), the case asserts next's rule and says so.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { compileParts } from '../../src/compiler/index.js';
import { generatePage } from '../../src/next/gen/index.js';
import { cfg, configure, type Transport } from '../../src/next/rt/api.js';
import '../../src/next/rt/api-on.js';
import { env, setEnv } from '../../src/next/rt/env.js';
import { open, own } from '../../src/next/rt/sync-open.js';
import { streams } from '../../src/next/rt/swap-streams.js';
import type { SwapPage } from '../../src/next/rt/swap.js';
import { mockRequests, render } from '../../src/testing/index.js';

const ES = Symbol.for('sinter.es');

/** A stand-in for the browser's EventSource. */
class FakeES {
  static all: FakeES[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ls = new Map<string, Array<(e: { data: string }) => void>>();
  constructor(public url: string) { FakeES.all.push(this); }
  addEventListener(n: string, f: (e: { data: string }) => void) { (this.ls.get(n) ?? this.ls.set(n, []).get(n)!).push(f); }
  open() { this.readyState = 1; this.onopen?.(); }
  send(n: string, p: unknown) { if (this.readyState != 2) for (const f of this.ls.get(n) ?? []) f({ data: JSON.stringify(p) }); }
  fail() { this.readyState = 0; this.onerror?.(); }
  close() { this.readyState = 2; }
}
const g = globalThis as any;
g.EventSource = FakeES;

const page = (body: string) => `<html><head></head><body>${body}</body></html>`;
function firstOf(html: string): string {
  const parts = compileParts(html, {
    file: '/p/index.html', root: '/p', dev: false, prerender: true, moduleSrc: '/@sinter/p.js', backend: 'next',
    helpers: { module: null, names: [], namespaces: {} }, componentNames: [], readFile: () => { throw new Error('none'); },
  } as Parameters<typeof compileParts>[1]);
  return generatePage(parts, { todo: 'skip' }).code ?? '';
}
/** The generated first module's `open(…)` calls, as they run (after the first paint: at once here); `[url, names]` each. */
function opensOf(html: string): Array<[string, string[]]> {
  return [...firstOf(html).matchAll(/\bopen\(("[^"]*"), (\[[^\]]*\])\);/g)].map((m) => [JSON.parse(m[1]!), JSON.parse(m[2]!)]);
}
/** Runs `open(url, names)` for each as the first module does (no transport configured; frames and tasks at once). */
function opening(list: Array<[string, string[]]>): FakeES[] {
  const n = FakeES.all.length, d = Object.getOwnPropertyDescriptor(cfg, 'transport'), was = { ...env };
  Object.defineProperty(cfg, 'transport', { value: null, configurable: true, writable: true });
  setEnv({ frame: (f: () => void) => f(), setTimeout: (f: () => void, ms: number) => (ms ? 0 : f()) } as never);
  try {
    for (const [u, ns] of list) open(u, ns);
  } finally {
    if (d) Object.defineProperty(cfg, 'transport', d); else delete (cfg as any).transport;
    setEnv(was);
  }
  return FakeES.all.slice(n);
}
const runOpens = (html: string) => opening(opensOf(html));
const reg = () => g[ES] as Map<string, any> & { v?: number; w?: object };
const abs = (u: string) => new URL(u, location.href).href;

/** the nav file's page table entry of a page: its constant stream URLs with their names (`0`: a URL over state) */
const entry = (html: string, overState = false): SwapPage => ({ m: ['/'], y: [...opensOf(html), ...(overState ? [0 as const] : [])] });
/** the swap's navigation start for page `html` (its names listened to on the open streams, `v` set) */
const start = (html: string, overState = false) => streams.a(entry(html, overState), new URL(location.href), Date.now());
/** the swap's commit: the page shown destroyed in the window; then, called with the next page, the window's close */
function commit(r: { app: { destroy(): void } }): (html: string, overState?: boolean) => void {
  const done = streams.d(() => r.app.destroy());
  return (html, overState = false) => done(entry(html, overState), new URL(location.href));
}
const tick = () => new Promise((r) => setTimeout(r, 0));

const A = page(`<main data-sn-state="{ log: '' }"><p data-sn-text="log"></p>
  <sn-resource name="people" src="/api/people" key="id"></sn-resource>
  <sn-sync src="/api/events"><sn-event name="person_upserted" resource="people" op="upsert"></sn-event>
    <sn-event name="note" then="log = log + 'A' + $event.v"></sn-event></sn-sync></main>`);
const B = page(`<main data-sn-state="{ log: '' }"><p data-sn-text="log"></p>
  <sn-resource name="team" src="/api/team" key="id"></sn-resource>
  <ul><template data-sn-for="p in team" data-sn-key="p.id"><li data-sn-text="p.name"></li></template></ul>
  <sn-sync src="/api/events"><sn-event name="person_upserted" resource="team" op="upsert"></sn-event>
    <sn-event name="note" then="log = log + 'B' + $event.v"></sn-event>
    <sn-event name="extra" then="log = log + 'x'"></sn-event></sn-sync></main>`);
const NONE = page('<p>no stream</p>');
const OTHER = page(`<main data-sn-state="{ log: '' }"><p data-sn-text="log"></p>
  <sn-sync src="/api/other-events"><sn-event name="note" then="log = log + 'O' + $event.v"></sn-event></sn-sync></main>`);
const calls = (q: ReturnType<typeof mockRequests>, p: string) => q.calls.filter((c) => c.path == p).length;
const text = (r: { root: ParentNode }) => r.root.querySelector('p')!.textContent;

/** page A shown, its stream (opened by its first module) open and taken over */
async function onA() {
  const es = runOpens(A)[0]!;
  es.open();
  const r = await render(A, { url: location.href, requests: mockRequests({ 'GET /api/people': [] }) });
  await r.settle();
  expect(reg().get(es.url).f).toBeTypeOf('function');
  return { es, r };
}

// (the pages a test left are not destroyed until the next render: their URLs are the next test's)
afterEach(() => { vi.useRealTimers(); delete g[ES]; FakeES.all = []; own.clear(); configure({ transport: null as never }); });

describe('the window closes what the next page does not take', () => {
  test('(3) a page without the URL: the parked stream closes when the window does', async () => {
    const { es, r } = await onA();
    start(NONE);
    const close = commit(r);
    // parked, open, until the next page has mounted
    expect(es.readyState).toBe(1);
    expect(reg().get(es.url).k).toBeTypeOf('object');
    expect(runOpens(NONE)).toEqual([]);
    const n = await render(NONE, { url: location.href });
    await n.settle();
    expect(es.readyState).toBe(1);
    close(NONE);
    await tick();
    expect(es.readyState).toBe(2);
    expect(reg().size).toBe(0);
  });

  test('(4) another URL: the old one closes, the next page opens its own', async () => {
    const { es, r } = await onA();
    start(OTHER);
    const close = commit(r);
    const mine = runOpens(OTHER);
    expect(mine.map((x) => x.url)).toEqual([abs('/api/other-events')]);
    mine[0]!.open();
    const o = await render(OTHER, { url: location.href });
    await o.settle();
    close(OTHER);
    await tick();
    expect(es.readyState).toBe(2);
    expect(FakeES.all.filter((x) => x.readyState != 2).map((x) => x.url)).toEqual([abs('/api/other-events')]);
    // its own: its events reach it
    mine[0]!.send('note', { v: 1 });
    await o.settle();
    expect(text(o)).toBe('O1');
  });

  test('(20) the page left while the window is open: what is parked closes', async () => {
    const { es, r } = await onA();
    start(B);
    commit(r);
    expect(es.readyState).toBe(1);
    dispatchEvent(new Event('pagehide'));
    expect(es.readyState).toBe(2);
    expect(reg().has(es.url)).toBe(false);
  });
});

describe('a URL over state (`<sn-sync src="/rooms/{room}/events">`)', () => {
  const ROOM = (r: string) => page(`<main data-sn-state="{ room: '${r}', log: '' }"><p data-sn-text="log"></p>
    <sn-sync src="/api/rooms/{room}/events"><sn-event name="note" then="log = log + room + $event.v"></sn-event></sn-sync></main>`);
  /** the stream the page's own connection opens for room `r` (its first module opens none: the URL is over state) */
  const own = (r: string) => opening([[`/api/rooms/${r}/events`, ['note']]])[0]!;

  test('(5) the same value is taken over; another is a new connection, the old one closed (after the 10 s: the swap does not know the URL)', async () => {
    expect(opensOf(ROOM('a'))).toEqual([]);
    const es = own('a');
    es.open();
    const a = await render(ROOM('a'), { url: location.href });
    await a.settle();
    expect(reg().get(es.url).f).toBeTypeOf('function');
    // room a again: taken over, the same connection
    start(ROOM('a'), true);
    let close = commit(a);
    const a2 = await render(ROOM('a'), { url: location.href });
    await a2.settle();
    close(ROOM('a'), true);
    await tick();
    expect(FakeES.all).toHaveLength(1);
    expect(es.readyState).toBe(1);
    es.send('note', { v: 1 });
    await a2.settle();
    expect(text(a2)).toBe('a1');
    // room b: a connection of its own; room a's closes, at the latest after 10 s (CONTRACT.md "Swaps", accepted)
    start(ROOM('b'), true);
    close = commit(a2);
    const eb = own('b');
    eb.open();
    const b = await render(ROOM('b'), { url: location.href });
    await b.settle();
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    close(ROOM('b'), true);
    vi.advanceTimersByTime(1);
    expect(es.readyState).toBe(1);
    vi.advanceTimersByTime(1e4);
    vi.useRealTimers();
    expect(es.readyState).toBe(2);
    expect(FakeES.all.filter((x) => x.readyState != 2).map((x) => x.url)).toEqual([abs('/api/rooms/b/events')]);
    eb.send('note', { v: 2 });
    await b.settle();
    expect(text(b)).toBe('b2');
  });
});

describe('a configured transport (`configure({ transport })`): never handed over (CONTRACT.md "Swaps", accepted, phase 3)', () => {
  /** a fake transport per connect: the names it delivers (as EventSource, only those it listens to), and its state */
  interface Fake { url: string; names: Set<string>; closed: boolean; open(): void; emit(name: string, p: unknown): void }
  function transports(opts: { listen?: boolean } = {}) {
    const made: Fake[] = [];
    configure({
      transport: (url: string): Transport => {
        let ev: ((n: string, p: unknown) => void) | null = null, st: ((s: 'open' | 'error') => void) | null = null;
        const f: Fake = { url, names: new Set(), closed: false, open: () => st?.('open'), emit: (n, p) => { if (!f.closed && f.names.has(n)) ev?.(n, p); } };
        made.push(f);
        return {
          connect(_u, onEvent, onState, initial) { ev = onEvent; st = onState; for (const n of initial) f.names.add(n); },
          ...(opts.listen === false ? {} : { listen: (n: string) => void f.names.add(n) }),
          close() { f.closed = true; },
        };
      },
    });
    return { made, open: () => made.filter((f) => !f.closed) };
  }
  async function shown(html: string, path: string) {
    const r = await render(html, { url: location.href, requests: mockRequests({ [`GET ${path}`]: [] }) });
    await r.settle();
    return r;
  }

  test('(6) another transport configured for the next page: the old connection closes, the next page\'s transport connects', async () => {
    const t = transports();
    const a = await shown(A, '/api/people');
    expect(t.made).toHaveLength(1);
    t.made[0]!.open();
    start(B);
    const close = commit(a);
    // closed with its page, not parked
    expect(t.made[0]!.closed).toBe(true);
    const u = transports();
    const b = await shown(B, '/api/team');
    close(B);
    await tick();
    expect(t.made).toHaveLength(1);
    expect(u.open().map((f) => f.url)).toEqual(['/api/events']);
    u.made[0]!.open();
    u.made[0]!.emit('note', { v: 1 });
    await b.settle();
    expect(text(b)).toBe('B1');
  });

  test('(7) a transport without `listen`: not taken over, whatever names the next page maps; its own connection gets them', async () => {
    // main took it over when it already delivered every name the next page maps (B to B); next hands over no
    // configured transport
    const t = transports({ listen: false });
    const b1 = await shown(B, '/api/team');
    t.made[0]!.open();
    start(B);
    const close = commit(b1);
    expect(t.made[0]!.closed).toBe(true);
    const b2 = await shown(B, '/api/team');
    close(B);
    await tick();
    expect(t.made).toHaveLength(2);
    expect(t.open()).toHaveLength(1);
    expect([...t.made[1]!.names].sort()).toEqual(['extra', 'note', 'person_upserted']);
    t.made[1]!.open();
    t.made[1]!.emit('extra', {});
    await b2.settle();
    expect(text(b2)).toBe('x');
  });
});

describe('the takeover', () => {
  test('(8) an async mount: nothing closes before the next page has taken over', async () => {
    const { es, r } = await onA();
    start(B);
    const close = commit(r);
    // the next page mounts later (its file still loading, built-in messages first)
    await tick();
    await tick();
    es.send('note', { v: 1 });
    expect(es.readyState).toBe(1);
    const b = await render(B, { url: location.href, requests: mockRequests({ 'GET /api/team': [] }) });
    await b.settle();
    close(B);
    await tick();
    expect(FakeES.all).toHaveLength(1);
    expect(es.readyState).toBe(1);
    expect(reg().get(es.url).f).toBeTypeOf('function');
    expect(text(b)).toBe('B1');
  });

  test('(19) the names `app.on` listens to on the next page are subscribed on the connection taken over', async () => {
    const { es, r } = await onA();
    start(B);
    const close = commit(r);
    const b = await render(B, { url: location.href, requests: mockRequests({ 'GET /api/team': [] }), split: 'late' });
    const got: unknown[] = [];
    // app code's listener, added before the rest module connects, and one after the takeover
    (b.app as any).on('new_email', (p: unknown) => got.push(['before', p]));
    (b.app as any).rest();
    await b.settle();
    (b.app as any).on('later', (p: unknown) => got.push(['after', p]));
    close(B);
    await tick();
    expect(FakeES.all).toHaveLength(1);
    expect(es.ls.has('new_email')).toBe(true);
    expect(es.ls.has('later')).toBe(true);
    es.send('new_email', { id: 1 });
    es.send('later', { id: 2 });
    expect(got).toEqual([['before', { id: 1 }], ['after', { id: 2 }]]);
  });
});

describe('more than the cap held, and refreshes, around the next page\'s first fetch', () => {
  const R = page(`<sn-resource name="team" src="/api/team" key="id"></sn-resource>
    <sn-sync src="/api/events"><sn-event name="person_upserted" resource="team" op="refresh"></sn-event></sn-sync>`);

  test('(14) more than the cap held: the newest 1000 kept, in order; what the stream feeds refetched once', async () => {
    const { es, r } = await onA();
    start(B);
    const close = commit(r);
    for (let i = 0; i < 1005; i++) es.send('note', { v: `,${i}` });
    const q = mockRequests({ 'GET /api/team': [{ id: 1, name: 'Ada' }] });
    // the next page's first fetch answered before its streams start (the rest module later)
    const b = await render(B, { url: location.href, requests: q, split: 'late' });
    await b.settle();
    expect(calls(q, '/api/team')).toBe(1);
    (b.app as any).rest();
    await b.settle();
    close(B);
    const got = text(b)!.split('B').filter(Boolean);
    expect(got).toHaveLength(1000);
    expect(got[0]).toBe(',5');
    expect(got.at(-1)).toBe(',1004');
    expect(calls(q, '/api/team')).toBe(2);
    expect(FakeES.all).toHaveLength(1);
  });

  test('(15) a refresh held while the next page\'s first fetch is in flight: what it feeds reloads once more (the swap\'s rule)', async () => {
    // main: one request if the event was held before the mount's fetch was sent, a second if after. Next asks the next
    // page's data at the navigation's start, before the commit parks the stream: every event held came after that
    // request, so a held event for a resource still loading reloads it (CONTRACT.md "Swaps"; its older response would
    // undo an upsert)
    const { es, r } = await onA();
    start(R);
    const close = commit(r);
    es.send('person_upserted', { id: 1 });
    const q = mockRequests({ 'GET /api/team': [] });
    const n = await render(R, { url: location.href, requests: q });
    expect(calls(q, '/api/team')).toBeGreaterThanOrEqual(1);
    await n.settle();
    close(R);
    expect(calls(q, '/api/team')).toBe(2);
    // a live event during the first load: the same, as on a load
    start(R);
    const close2 = commit(n);
    const q2 = mockRequests({ 'GET /api/team': [] });
    const n2 = await render(R, { url: location.href, requests: q2 });
    expect(q2.pending).toBe(1);
    es.send('person_upserted', { id: 2 });
    await n2.settle();
    close2(R);
    expect(calls(q2, '/api/team')).toBe(2);
    // without an event: one request
    start(R);
    const close3 = commit(n2);
    const q3 = mockRequests({ 'GET /api/team': [] });
    const n3 = await render(R, { url: location.href, requests: q3 });
    await n3.settle();
    close3(R);
    expect(calls(q3, '/api/team')).toBe(1);
  });

  test('(16) more than the cap held while the next page\'s first fetch is in flight: what the stream feeds reloads once', async () => {
    // main: the load requested at the mount covered what was dropped before it (one request). Next's data request is
    // the navigation's start, before the drops: reloaded once (CONTRACT.md "Swaps", `l`)
    const { es, r } = await onA();
    start(B);
    const close = commit(r);
    for (let i = 0; i < 1005; i++) es.send('note', { v: `,${i}` });
    const q = mockRequests({ 'GET /api/team': [] });
    const b = await render(B, { url: location.href, requests: q });
    await b.settle();
    close(B);
    expect(text(b)!.split('B').filter(Boolean)).toHaveLength(1000);
    expect(calls(q, '/api/team')).toBe(2);
    // dropped after the takeover: none dropped (the page has the stream), nothing more
    es.send('note', { v: ',x' });
    await b.settle();
    expect(calls(q, '/api/team')).toBe(2);
  });
});

describe('heartbeat across a swap (`<sn-sync heartbeat>` is the page\'s)', () => {
  const HB = (s: string) => page(`<main data-sn-state="{ log: '' }"><p data-sn-text="$meta.items.live"></p>
    <sn-resource name="items" src="/api/items" key="id"></sn-resource>
    <sn-sync src="/api/events"${s ? ` heartbeat="${s}"` : ''}><sn-event name="item" resource="items" op="upsert"></sn-event></sn-sync></main>`);

  test('(24) the next page that declares it keeps the check: heartbeats keep the connection, silence gives it up', async () => {
    const es = runOpens(HB('1s'))[0]!;
    expect(es.ls.has('heartbeat')).toBe(true);
    es.open();
    const a = await render(HB('1s'), { url: location.href, requests: mockRequests({ 'GET /api/items': [] }) });
    await a.settle();
    // taken over by a page with a heartbeat: heartbeats keep it, silence gives it up
    start(HB('1s'));
    let close = commit(a);
    const b = await render(HB('1s'), { url: location.href, requests: mockRequests({ 'GET /api/items': [] }) });
    await b.settle();
    close(HB('1s'));
    expect(FakeES.all).toHaveLength(1);
    await b.advance(1200);
    es.send('heartbeat', 1);
    await b.advance(1200);
    expect(es.readyState).toBe(1);
    expect(text(b)).toBe('open');
    await b.advance(1200);
    expect(es.readyState).toBe(2);
    expect(text(b)).not.toBe('open');
  });

  test('(24) a page without the attribute takes over a stream checked before: no check, however long it is quiet', async () => {
    const es = runOpens(HB('1s'))[0]!;
    es.open();
    const a = await render(HB('1s'), { url: location.href, requests: mockRequests({ 'GET /api/items': [] }) });
    await a.settle();
    // (the check runs on the page shown: quiet for longer would reconnect)
    await a.advance(1500);
    expect(es.readyState).toBe(1);
    start(HB(''));
    const close = commit(a);
    const c = await render(HB(''), { url: location.href, requests: mockRequests({ 'GET /api/items': [] }) });
    await c.settle();
    close(HB(''));
    await c.advance(5000);
    expect(FakeES.all).toHaveLength(1);
    expect(es.readyState).toBe(1);
    expect(text(c)).toBe('open');
  });
});
