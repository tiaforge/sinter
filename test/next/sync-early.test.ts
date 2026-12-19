// Streams opened early (user decision, phase 3, option d): the build's head file opens the page's `<sn-sync>` streams as
// it starts the early requests, and keeps their events in order (gen/inline.ts `Y`, `self[Symbol.for('sinter.es')]`);
// the page's first connect takes the stream over (rt/sync.ts): the events so far first, in order, then the live ones.
// The stream connected before the page asked anything, so its first open reloads only the data in the page's HTML,
// not a load that was in flight. The head script runs here, as the build writes it, against a stand-in EventSource.
import { afterEach, describe, expect, test } from 'vitest';
import { compileParts } from '../../src/compiler/index.js';
import { earlyHead } from '../../src/next/gen/inline.js';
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
/** The head script the build writes for `html` (streams on: no `transport` in the app's config). */
function headOf(html: string, cfg = { streams: true }): string | null {
  const parts = compileParts(html, {
    file: '/p/index.html', root: '/p', dev: false, prerender: true, moduleSrc: '/@sinter/p.js', backend: 'next',
    helpers: { module: null, names: [], namespaces: {} }, componentNames: [], readFile: () => { throw new Error('none'); },
  } as Parameters<typeof compileParts>[1]);
  return earlyHead(parts as Parameters<typeof earlyHead>[0], cfg).script;
}
/** Runs the head script at `href`: the streams it opened. */
function runHead(script: string, href = 'http://localhost/', o: { prerendering?: boolean } = {}): FakeES[] {
  const n = FakeES.all.length, win = new EventTarget();
  new Function('self', 'location', 'EventSource', 'document', 'addEventListener', 'setTimeout', 'fetch', script)(
    globalThis, new URL(href), FakeES, { prerendering: !!o.prerendering, documentElement: document.documentElement },
    win.addEventListener.bind(win), () => 0, () => new Promise(() => {}));
  return FakeES.all.slice(n);
}

const LIST = `<sn-resource name="people" src="/api/people" key="id"></sn-resource>
  <ul><template data-sn-for="p in people" data-sn-key="p.id"><li data-sn-text="p.name"></li></template></ul>
  <sn-sync src="/api/events" heartbeat="30s">
    <sn-event name="person_upserted" resource="people" op="upsert"></sn-event>
    <sn-event name="person_removed" resource="people" op="remove"></sn-event>
  </sn-sync>`;
const names = (root: ParentNode) => [...root.querySelectorAll('li')].map((l) => l.textContent);

afterEach(() => { delete (globalThis as Record<symbol, unknown>)[ES]; FakeES.all = []; });

describe('the head file', () => {
  test('opens each stream once, with credentials, listening to the names its events map and the heartbeat', () => {
    const s = headOf(page(LIST + '<sn-sync src="/api/events"><sn-event name="other" resource="people" op="refresh"></sn-event></sn-sync>'))!;
    const [es, ...more] = runHead(s);
    expect(more).toEqual([]);
    expect(es!.url).toBe('http://localhost/api/events');
    expect(es!.init).toEqual({ withCredentials: true });
    expect([...es!.ls.keys()].sort()).toEqual(['heartbeat', 'other', 'person_removed', 'person_upserted']);
    expect([...(globalThis as any)[ES].keys()]).toEqual(['http://localhost/api/events']);
  });

  test('none without streams, with `transport` in the config, while prerendered; a page without streams writes what it did', () => {
    const plain = page('<sn-resource name="people" src="/api/people"></sn-resource><p data-sn-text="people"></p>');
    expect(headOf(plain)).toBe(headOf(plain, { streams: false } as never));
    expect(headOf(plain) ?? '').not.toContain('EventSource');
    expect(headOf(page(LIST), { streams: false } as never) ?? '').not.toContain('EventSource');
    expect(runHead(headOf(page(LIST))!, 'http://localhost/', { prerendering: true })).toEqual([]);
    // a URL over state: the page's own connect
    expect(headOf(page(`<main data-sn-state="{ ch: 'x' }"><sn-sync src="/api/events/{ch}"><sn-event name="a" then="0"></sn-event></sn-sync></main>`)) ?? '').not.toContain('EventSource');
    // over `$url`: the script reads it as the page does
    const [es] = runHead(headOf(page(`<sn-sync src="/api/events/{$url.ch}"><sn-event name="a" then="0"></sn-event></sn-sync><p data-sn-text="$url.ch"></p>`))!, 'http://localhost/?ch=r%201');
    expect(es!.url).toBe('http://localhost/api/events/r%201');
  });
});

describe('the page takes the stream over', () => {
  test('the events before it, in order, then the live ones; no second connection', async () => {
    const html = page(`<main data-sn-state="{ log: '' }"><p data-sn-text="log"></p>
      <sn-sync src="/api/events"><sn-event name="a" then="log = log + 'a' + $event.v"></sn-event>
        <sn-event name="b" then="log = log + 'b' + $event.v"></sn-event></sn-sync></main>`);
    const es = runHead(headOf(html)!)[0]!;
    es.open();
    es.send('a', { v: 1 });
    es.send('b', { v: 2 });
    es.send('a', { v: 3 });
    const r = await render(html, { backend: 'next' });
    await r.settle();
    expect(r.root.querySelector('p')!.textContent).toBe('a1b2a3');
    es.send('b', { v: 4 });
    await r.settle();
    expect(r.root.querySelector('p')!.textContent).toBe('a1b2a3b4');
    expect(FakeES.all).toHaveLength(1);
  });

  test('a load in flight as the stream connected is not asked again; the stream\'s changes apply to it', async () => {
    const es = runHead(headOf(page(LIST))!)[0]!;
    es.open();
    const requests = mockRequests({ 'GET /api/people': [{ id: 1, name: 'Ada' }] });
    const r = await render(page(LIST), { backend: 'next', requests });
    await r.settle();
    es.send('person_upserted', { id: 4, name: 'Di' });
    await r.settle();
    expect(names(r.root)).toEqual(['Ada', 'Di']);
    expect((r.app.page as any).$meta.people.live).toBe('open');
    expect(requests.calls.filter((c) => c.path == '/api/people')).toHaveLength(1);
  });

  test('the data in the page\'s HTML is older than the stream: reloaded once, quietly', async () => {
    const html = page(LIST, '<script type="application/json" data-sn-resource="people">[{"id":1,"name":"Ada"}]</script>');
    const es = runHead(headOf(html)!)[0]!;
    es.open();
    const requests = mockRequests({ 'GET /api/people': [{ id: 1, name: 'Ada' }, { id: 5, name: 'Eve' }] });
    const r = await render(html, { backend: 'next', requests });
    await r.settle();
    expect(names(r.root)).toEqual(['Ada', 'Eve']);
    expect(requests.calls.filter((c) => c.path == '/api/people')).toHaveLength(1);
  });

  test('not open yet: connecting until it opens; failed before: the reconnect rules take over', async () => {
    const es = runHead(headOf(page(LIST))!)[0]!;
    const r = await render(page(LIST), { backend: 'next', requests: mockRequests({ 'GET /api/people': [] }) });
    await r.settle();
    expect((r.app.page as any).$meta.people.live).toBe('connecting');
    es.open();
    await r.flush();
    expect((r.app.page as any).$meta.people.live).toBe('open');

    delete (globalThis as Record<symbol, unknown>)[ES];
    const bad = runHead(headOf(page(LIST))!)[0]!;
    bad.fail();
    const r2 = await render(page(LIST), { backend: 'next', requests: mockRequests({ 'GET /api/people': [] }) });
    await r2.settle();
    expect(bad.readyState).toBe(2);
    expect((r2.app.page as any).$meta.people.live).toBe('retrying');
  });
});
