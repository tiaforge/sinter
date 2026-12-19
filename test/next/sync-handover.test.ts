// Streams across a swap on the next back end (docs/proposals/stream-handover.md, CONTRACT.md "Swaps"): the page shown,
// destroyed by a swap (rt/swap.ts sets `w` on the streams' registry for its commit), parks its open streams (rt/sync.ts);
// the next page's first module opens nothing for their URLs (rt/sync-open.ts), and its first connect takes each over:
// the events in the gap first, in order, then the live ones; no first-open reload, only what an event since the next
// page's data was asked (`v`, the navigation's start) feeds. Each test does what the swap does around its commit.
import { afterEach, describe, expect, test } from 'vitest';
import { compileParts } from '../../src/compiler/index.js';
import { generatePage } from '../../src/next/gen/index.js';
import { cfg } from '../../src/next/rt/api.js';
import { env, setEnv } from '../../src/next/rt/env.js';
import { open, own } from '../../src/next/rt/sync-open.js';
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
  return generatePage(parts, { todo: 'skip' }).code!;
}
/** The generated module's `open(…)` calls, as its first module runs them (after the first paint: at once here). */
function runOpens(html: string): FakeES[] {
  const n = FakeES.all.length, d = Object.getOwnPropertyDescriptor(cfg, 'transport'), was = { ...env };
  Object.defineProperty(cfg, 'transport', { value: null, configurable: true, writable: true });
  setEnv({ frame: (f: () => void) => f(), setTimeout: (f: () => void, ms: number) => (ms ? 0 : f()) } as never);
  try {
    for (const m of firstOf(html).matchAll(/\bopen\(("[^"]*"), (\[[^\]]*\])\);/g)) open(JSON.parse(m[1]!), JSON.parse(m[2]!));
  } finally {
    if (d) Object.defineProperty(cfg, 'transport', d); else delete (cfg as any).transport;
    setEnv(was);
  }
  return FakeES.all.slice(n);
}
const reg = () => g[ES] as Map<string, any> & { v?: number; w?: object; L?: (o: object, n: string) => void };
/** the swap's navigation start: the next page's data asked now, its names listened to (swap.ts `watch`) */
const start = (names: string[] = []) => { const m = reg(); m.v = Date.now(); for (const o of m.values()) for (const n of names) o.n.includes(n) || m.L!(o, n); };
/** the swap's commit: the page shown destroyed with the window set (swap.ts) */
const commit = (r: { app: { destroy(): void } }) => { const m = reg(), w = {}; m.w = w; try { r.app.destroy(); } finally { m.w = undefined; } return w; };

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
const names = (root: ParentNode) => [...root.querySelectorAll('li')].map((l) => l.textContent);
const calls = (q: ReturnType<typeof mockRequests>, p: string) => q.calls.filter((c) => c.path == p).length;

/** page A shown, its stream open and taken over */
async function onA() {
  const es = runOpens(A)[0]!;
  es.open();
  const r = await render(A, { backend: 'next', url: location.href, requests: mockRequests({ 'GET /api/people': [] }) });
  await r.settle();
  expect(reg().get(es.url).f).toBeTypeOf('function');
  return { es, r };
}

// (the pages a test left are not destroyed until the next render: their URLs are the next test's)
afterEach(() => { delete g[ES]; FakeES.all = []; own.clear(); });

describe('a stream both pages declare', () => {
  test('stays open: the next page opens nothing, takes it over, open at once, its data asked once', async () => {
    const { es, r } = await onA();
    start(['extra']);
    commit(r);
    expect(es.readyState).toBe(1);
    expect(reg().get(es.url).k).toBeTypeOf('object');
    expect(runOpens(B)).toEqual([]);
    const q = mockRequests({ 'GET /api/team': [{ id: 1, name: 'Ada' }] });
    const b = await render(B, { backend: 'next', url: location.href, requests: q });
    await b.settle();
    expect((b.app.page as any).$meta.team.live).toBe('open');
    expect(calls(q, '/api/team')).toBe(1);
    expect(FakeES.all).toHaveLength(1);
    // its names, not the old page's handlers
    es.send('note', { v: 1 });
    es.send('extra', {});
    await b.settle();
    expect(b.root.querySelector('p')!.textContent).toBe('B1x');
  });

  test('the events in the gap reach the next page once, in order, before the live ones', async () => {
    const { es, r } = await onA();
    start(['extra']);
    commit(r);
    es.send('note', { v: 1 });
    es.send('person_upserted', { id: 2, name: 'Bo' });
    es.send('note', { v: 2 });
    const q = mockRequests({ 'GET /api/team': [{ id: 1, name: 'Ada' }] });
    const b = await render(B, { backend: 'next', url: location.href, requests: q, split: 'late' });
    await b.settle();
    es.send('note', { v: 3 });
    (b.app as any).rest();
    await b.settle();
    expect(b.root.querySelector('p')!.textContent).toBe('B1B2B3');
    expect(names(b.root)).toEqual(['Ada', 'Bo']);
    es.send('note', { v: 4 });
    await b.settle();
    expect(b.root.querySelector('p')!.textContent).toBe('B1B2B3B4');
    expect(calls(q, '/api/team')).toBe(1);
  });

  test('an event the page shown applied after the next page\'s data was asked: what it feeds on the next page reloads', async () => {
    const { es, r } = await onA();
    es.send('person_upserted', { id: 1, name: 'before' });
    start(['extra']);
    es.send('person_upserted', { id: 9, name: 'since' });
    commit(r);
    const q = mockRequests({ 'GET /api/team': [{ id: 1, name: 'Ada' }] });
    const b = await render(B, { backend: 'next', url: location.href, requests: q });
    await b.settle();
    expect(calls(q, '/api/team')).toBe(2);
    expect(FakeES.all).toHaveLength(1);
  });

  test('a name the page shown did not listen to (not from the navigation\'s start): what it feeds reloads', async () => {
    const { r } = await onA();
    const C = B.replace('name="person_upserted" resource="team" op="upsert"', 'name="team_changed" resource="team" op="refresh"');
    start();
    commit(r);
    const q = mockRequests({ 'GET /api/team': [] });
    const c = await render(C, { backend: 'next', url: location.href, requests: q });
    await c.settle();
    expect(calls(q, '/api/team')).toBe(2);
  });

  test('a name listened to from the navigation\'s start, with no event since: nothing reloads', async () => {
    const { es, r } = await onA();
    const C = B.replace('name="person_upserted" resource="team" op="upsert"', 'name="team_changed" resource="team" op="refresh"');
    start(['team_changed', 'extra']);
    commit(r);
    const q = mockRequests({ 'GET /api/team': [] });
    const c = await render(C, { backend: 'next', url: location.href, requests: q });
    await c.settle();
    expect(calls(q, '/api/team')).toBe(1);
    expect(es.ls.has('team_changed')).toBe(true);
  });

  test('dropped in the gap: the next page reconnects, and reloads what it feeds once open (the reconnect rule)', async () => {
    const { es, r } = await onA();
    start(['extra']);
    commit(r);
    es.fail();
    const q = mockRequests({ 'GET /api/team': [] });
    const b = await render(B, { backend: 'next', url: location.href, requests: q });
    await b.settle();
    expect((b.app.page as any).$meta.team.live).not.toBe('open');
    expect(es.readyState).toBe(2);
    // (the probe-less reconnect waits its backoff; render() gives a URL a stream is open for to rt/sync.ts's own)
    runOpens(B);
    await b.advance(2000);
    const again = FakeES.all.at(-1)!;
    expect(FakeES.all).toHaveLength(3);
    again.open();
    await b.settle();
    expect(calls(q, '/api/team')).toBe(2);
  });

  test('without a swap, the page\'s destroy closes its stream', async () => {
    const { es, r } = await onA();
    r.app.destroy();
    expect(es.readyState).toBe(2);
    expect(reg().has(es.url)).toBe(false);
  });
});
