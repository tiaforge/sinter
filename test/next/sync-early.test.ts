// Streams opened early (user decision, phase 3, option d): the page's first module opens its `<sn-sync>` streams before
// the wire pass (after the first paint), and keeps their events in order (rt/sync-open.ts, `self[Symbol.for('sinter.es')]`);
// the page's first connect takes the stream over (rt/sync.ts): the events so far first, in order, then the live ones.
// Its first open reloads what loaded before it was opened and the data in the page's HTML, not a load that was in
// flight. The generated `open(…)` calls run here against a stand-in EventSource.
import { afterEach, describe, expect, test } from 'vitest';
import { compileParts } from '../../src/compiler/index.js';
import { generatePage } from '../../src/next/gen/index.js';
import { cfg } from '../../src/next/rt/api.js';
import { env, setEnv } from '../../src/next/rt/env.js';
import { heard, open, own } from '../../src/next/rt/sync-open.js';
import { mockRequests, render } from '../../src/testing/index.js';

const ES = Symbol.for('sinter.es');

/** A stand-in for the browser's EventSource: the test opens it, sends events, fails it. */
class FakeES {
  static all: FakeES[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ls = new Map<string, Array<(e: { data: string }) => void>>();
  constructor(public url: string, public init?: { withCredentials?: boolean }) { FakeES.all.push(this); }
  addEventListener(n: string, f: (e: { data: string }) => void) { (this.ls.get(n) ?? this.ls.set(n, []).get(n)!).push(f); }
  open() { this.readyState = 1; this.onopen?.(); }
  send(n: string, p: unknown) { for (const f of this.ls.get(n) ?? []) f({ data: JSON.stringify(p) }); }
  fail() { this.readyState = 0; this.onerror?.(); }
  close() { this.readyState = 2; }
}

const page = (body: string, head = '') => `<html><head>${head}</head><body>${body}</body></html>`;
/** The page's generated first module (as a build writes it). */
function firstOf(html: string): string {
  const parts = compileParts(html, {
    file: '/p/index.html', root: '/p', dev: false, prerender: true, moduleSrc: '/@sinter/p.js', backend: 'next',
    helpers: { module: null, names: [], namespaces: {} }, componentNames: [], readFile: () => { throw new Error('none'); },
  } as Parameters<typeof compileParts>[1]);
  return generatePage(parts, { todo: 'skip' }).code!;
}
/** Runs the generated module's `open(…)` calls as the first module would (no `transport` configured): the streams opened. */
function runOpens(code: string, o: { prerendering?: boolean; transport?: unknown } = {}): FakeES[] {
  const n = FakeES.all.length, d = Object.getOwnPropertyDescriptor(cfg, 'transport');
  const g = globalThis as any, es = g.EventSource, pre = (document as any).prerendering;
  Object.defineProperty(cfg, 'transport', { value: o.transport ?? null, configurable: true, writable: true });
  g.EventSource = FakeES;
  (document as any).prerendering = !!o.prerendering;
  // the opens wait for the first paint (a frame, then a task): both at once here; the minute's close never comes
  const was = { ...env };
  setEnv({ frame: (f: () => void) => f(), setTimeout: (f: () => void, ms: number) => (ms ? 0 : f()) } as never);
  try {
    for (const m of code.matchAll(/\bopen\(("[^"]*"), (\[[^\]]*\])\);/g)) open(JSON.parse(m[1]!), JSON.parse(m[2]!));
  } finally {
    if (d) Object.defineProperty(cfg, 'transport', d); else delete (cfg as any).transport;
    g.EventSource = es;
    (document as any).prerendering = pre;
    setEnv(was);
  }
  return FakeES.all.slice(n);
}

const LIST = `<sn-resource name="people" src="/api/people" key="id"></sn-resource>
  <ul><template data-sn-for="p in people" data-sn-key="p.id"><li data-sn-text="p.name"></li></template></ul>
  <sn-sync src="/api/events" heartbeat="30s">
    <sn-event name="person_upserted" resource="people" op="upsert"></sn-event>
    <sn-event name="person_removed" resource="people" op="remove"></sn-event>
  </sn-sync>`;
const names = (root: ParentNode) => [...root.querySelectorAll('li')].map((l) => l.textContent);

// (the pages a test left are not destroyed until the next render: their URLs are the next test's)
afterEach(() => { delete (globalThis as Record<symbol, unknown>)[ES]; FakeES.all = []; own.clear(); });

describe('the first module opens the streams', () => {
  test('each constant URL once, after the first paint, with credentials, listening to the names its events map and the heartbeat', () => {
    const code = firstOf(page(LIST + '<sn-sync src="/api/events"><sn-event name="other" resource="people" op="refresh"></sn-event></sn-sync>'));
    expect(code.indexOf('open("/api/events"')).toBeLessThan(code.indexOf('page('));
    const [es, ...more] = runOpens(code);
    expect(more).toEqual([]);
    expect(es!.url).toBe(new URL('/api/events', location.href).href);
    expect(es!.init).toEqual({ withCredentials: true });
    expect([...es!.ls.keys()].sort()).toEqual(['heartbeat', 'other', 'person_removed', 'person_upserted']);
    expect([...(globalThis as any)[ES].keys()]).toEqual([es!.url]);
  });

  test('none without streams, for a URL over state or `$url`, with a `transport` configured, while prerendered', () => {
    expect(firstOf(page('<sn-resource name="people" src="/api/people"></sn-resource><p data-sn-text="people"></p>'))).not.toContain('sync-open');
    expect(firstOf(page(`<main data-sn-state="{ ch: 'x' }"><sn-sync src="/api/events/{ch}"><sn-event name="a" then="0"></sn-event></sn-sync></main>`))).not.toContain('sync-open');
    expect(firstOf(page(`<sn-sync src="/api/events/{$url.ch}"><sn-event name="a" then="0"></sn-event></sn-sync><p data-sn-text="$url.ch"></p>`))).not.toContain('sync-open');
    expect(runOpens(firstOf(page(LIST)), { transport: () => undefined })).toEqual([]);
    expect(runOpens(firstOf(page(LIST)), { prerendering: true })).toEqual([]);
  });
});

describe('the page takes the stream over', () => {
  test('the events before it, in order, then the live ones; no second connection', async () => {
    const html = page(`<main data-sn-state="{ log: '' }"><p data-sn-text="log"></p>
      <sn-sync src="/api/events"><sn-event name="a" then="log = log + 'a' + $event.v"></sn-event>
        <sn-event name="b" then="log = log + 'b' + $event.v"></sn-event></sn-sync></main>`);
    const es = runOpens(firstOf(html)!)[0]!;
    es.open();
    es.send('a', { v: 1 });
    es.send('b', { v: 2 });
    es.send('a', { v: 3 });
    const r = await render(html, { backend: 'next', url: location.href });
    await r.settle();
    expect(r.root.querySelector('p')!.textContent).toBe('a1b2a3');
    es.send('b', { v: 4 });
    await r.settle();
    expect(r.root.querySelector('p')!.textContent).toBe('a1b2a3b4');
    expect(FakeES.all).toHaveLength(1);
  });

  test('a load in flight as the stream connected is not asked again; the stream\'s changes apply to it', async () => {
    const es = runOpens(firstOf(page(LIST))!)[0]!;
    es.open();
    const requests = mockRequests({ 'GET /api/people': [{ id: 1, name: 'Ada' }] });
    const r = await render(page(LIST), { backend: 'next', requests, url: location.href });
    await r.settle();
    es.send('person_upserted', { id: 4, name: 'Di' });
    await r.settle();
    expect(names(r.root)).toEqual(['Ada', 'Di']);
    expect((r.app.page as any).$meta.people.live).toBe('open');
    expect(requests.calls.filter((c) => c.path == '/api/people')).toHaveLength(1);
  });

  test('a load answered before the stream was opened is reloaded once, quietly', async () => {
    const es = runOpens(firstOf(page(LIST))!)[0]!;
    // (opened after the load answered: the clock render() drives starts sooner)
    (globalThis as any)[ES].get(es.url).t = 8.64e15;
    const requests = mockRequests({ 'GET /api/people': [{ id: 1, name: 'Ada' }] });
    const r = await render(page(LIST), { backend: 'next', requests, url: location.href });
    await r.settle();
    es.open();
    await r.settle();
    expect(requests.calls.filter((c) => c.path == '/api/people')).toHaveLength(2);
    expect((r.app.page as any).$meta.people.loading).toBe(false);
  });

  test('the data in the page\'s HTML is older than the stream: reloaded once, quietly', async () => {
    const html = page(LIST, '<script type="application/json" data-sn-resource="people">[{"id":1,"name":"Ada"}]</script>');
    const es = runOpens(firstOf(html)!)[0]!;
    es.open();
    const requests = mockRequests({ 'GET /api/people': [{ id: 1, name: 'Ada' }, { id: 5, name: 'Eve' }] });
    const r = await render(html, { backend: 'next', requests, url: location.href });
    await r.settle();
    expect(names(r.root)).toEqual(['Ada', 'Eve']);
    expect(requests.calls.filter((c) => c.path == '/api/people')).toHaveLength(1);
  });

  test('not open yet: connecting until it opens; failed before: the reconnect rules take over', async () => {
    const es = runOpens(firstOf(page(LIST))!)[0]!;
    const r = await render(page(LIST), { backend: 'next', url: location.href, requests: mockRequests({ 'GET /api/people': [] }) });
    await r.settle();
    expect((r.app.page as any).$meta.people.live).toBe('connecting');
    es.open();
    await r.flush();
    expect((r.app.page as any).$meta.people.live).toBe('open');

    delete (globalThis as Record<symbol, unknown>)[ES];
    const bad = runOpens(firstOf(page(LIST))!)[0]!;
    bad.fail();
    const r2 = await render(page(LIST), { backend: 'next', url: location.href, requests: mockRequests({ 'GET /api/people': [] }) });
    await r2.settle();
    expect(bad.readyState).toBe(2);
    expect((r2.app.page as any).$meta.people.live).toBe('retrying');
  });
});

describe('names only app code listens to (`instance(root).on`; the build\'s `heard`)', () => {
  // (a resource: `instance(root)` finds a page with one)
  const html = page(`<sn-resource name="people" src="/api/people"></sn-resource><main data-sn-state="{ log: '' }"><p data-sn-text="log"></p>
    <sn-sync src="/api/events"><sn-event name="a" then="log = log + 'a' + $event.v"></sn-event></sn-sync></main>`);
  const requests = () => mockRequests({ 'GET /api/people': [] });

  test('kept with the mapped names, one order: given to the listeners as the page takes the stream over, then the live ones', async () => {
    heard(['ping']);
    const es = runOpens(firstOf(html)!)[0]!;
    // (a module that loads after the stream opened)
    heard(['pong']);
    expect([...es.ls.keys()].sort()).toEqual(['a', 'ping', 'pong']);
    es.open();
    es.send('ping', { v: 1 });
    es.send('a', { v: 2 });
    es.send('pong', { v: 3 });
    es.send('ping', { v: 4 });
    const r = await render(html, { backend: 'next', url: location.href, split: 'late', requests: requests() });
    const got: string[] = [], on = (r.app as any).on.bind(r.app);
    for (const n of ['ping', 'pong', 'a']) on(n, (p: { v: number }) => got.push(n + p.v));
    (r.app as any).rest();
    await r.settle();
    expect(got).toEqual(['ping1', 'a2', 'pong3', 'ping4']);
    expect(r.root.querySelector('p')!.textContent).toBe('a2');
    es.send('pong', { v: 5 });
    await r.settle();
    expect(got).toEqual(['ping1', 'a2', 'pong3', 'ping4', 'pong5']);
    expect(FakeES.all).toHaveLength(1);
    expect(r.warnings()).toEqual([]);
  });

  test('dev: a name the build did not see (not a string literal) is warned about: its earlier events were not kept', async () => {
    const es = runOpens(firstOf(html)!)[0]!;
    es.open();
    const r = await render(html, { backend: 'next', url: location.href, split: 'late', requests: requests() });
    const name = ['pi', 'ng'].join('');
    (r.app as any).on(name, () => {});
    (r.app as any).on('a', () => {});
    expect(r.warnings().map((w) => w.code)).toEqual([40]);
    expect(r.warnings()[0]!.message).toContain("on('ping')");
  });
});

describe('more events than the cap (1000, main\'s swap handover)', () => {
  test('the oldest go; the page then reloads what the stream feeds, as after a reconnect', async () => {
    const es = runOpens(firstOf(page(LIST))!)[0]!;
    es.open();
    for (let i = 1; i <= 1001; i++) es.send('person_upserted', { id: i, name: 'P' + i });
    const o = (globalThis as any)[ES].get(es.url);
    expect(o.b).toHaveLength(1000);
    expect(JSON.parse(o.b[0][1]).id).toBe(2);
    expect(o.l).toBe(1);
    // (opened before the page asked anything: render()'s clock starts later than the real one)
    o.t = 0;
    const requests = mockRequests({ 'GET /api/people': [{ id: 1, name: 'Ada' }] });
    const r = await render(page(LIST), { backend: 'next', requests, url: location.href, split: 'late' });
    await r.settle();
    (r.app as any).rest();
    await r.flush();
    // (not quiet: as main's)
    expect((r.app.page as any).$meta.people.loading).toBe(true);
    await r.settle();
    expect(requests.calls.filter((c) => c.path == '/api/people')).toHaveLength(2);
    expect(names(r.root)).toEqual(['Ada']);
  });

  test('at the cap nothing went: no reload', async () => {
    const es = runOpens(firstOf(page(LIST))!)[0]!;
    es.open();
    for (let i = 1; i <= 1000; i++) es.send('person_upserted', { id: i, name: 'P' + i });
    expect((globalThis as any)[ES].get(es.url).l).toBeUndefined();
    (globalThis as any)[ES].get(es.url).t = 0;
    const requests = mockRequests({ 'GET /api/people': [{ id: 1, name: 'Ada' }] });
    const r = await render(page(LIST), { backend: 'next', requests, url: location.href, split: 'late' });
    await r.settle();
    (r.app as any).rest();
    await r.settle();
    expect(requests.calls.filter((c) => c.path == '/api/people')).toHaveLength(1);
    expect(names(r.root)).toHaveLength(1000);
  });
});
