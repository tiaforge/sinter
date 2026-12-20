// Dev builds warn when an EventSource stream's origin is served over HTTP/1.1.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { protocolOf } from '../../src/shared/dev.js';
import { mockRequests, mockStream, render } from '../../src/testing/index.js';

// (a `performance` with the navigation entry the warning reads, and the clock the dev module's other checks read)
const navigation = (protocol: string, name = 'http://localhost/') => ({
  now: () => Date.now(),
  getEntriesByType: (type: string) => (type === 'navigation' ? [{ name, nextHopProtocol: protocol }] : []),
});

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllGlobals(); warn.mockRestore(); delete (globalThis as any)[ES]; FakeES.all = []; });
const http1 = () => warn.mock.calls.filter((c: unknown[]) => String(c[0]).includes('HTTP/1.1'));

/** A stand-in for the browser's EventSource. */
class FakeES {
  static all: FakeES[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) { FakeES.all.push(this); }
  addEventListener() {}
  open() { this.readyState = 1; this.onopen?.(); }
  close() { this.readyState = 2; }
}
const ES = Symbol.for('sinter.es');
const PAGE = `<sn-resource name="contacts" src="/api/contacts" key="id"></sn-resource>
  <sn-sync src="/api/events"><sn-event name="refresh" resource="contacts" op="refresh"></sn-event></sn-sync>
  <p data-sn-text="contacts.length"></p>`;

/** the page connects its stream itself, an EventSource (render()'s transport leaves a URL in the streams' registry to it) */
async function streamed() {
  vi.stubGlobal('EventSource', FakeES);
  (globalThis as any)[ES] = new (class extends Map { override has() { return true; } })();
  const r = await render(PAGE, { requests: mockRequests({ 'GET /api/contacts': [] }), strict: false });
  await r.settle();
  return r;
}

test('a stream over HTTP/1.1 warns once', async () => {
  vi.stubGlobal('performance', navigation('http/1.1'));
  const r = await streamed();
  const [es] = FakeES.all;
  es!.open();
  es!.open();
  await r.settle();
  expect(http1()).toHaveLength(1);
  expect(String(http1()[0]![0])).toContain('stream `/api/events` is served over HTTP/1.1');
  expect(r.warnings().filter((w) => w.code == 18)).toHaveLength(1);
  r.app.destroy();
});

test('HTTP/2, HTTP/3 and an unknown protocol do not warn', async () => {
  for (const p of ['h2', 'h3', '']) {
    vi.stubGlobal('performance', navigation(p));
    const r = await streamed();
    FakeES.all.at(-1)!.open();
    await r.settle();
    r.app.destroy();
  }
  expect(FakeES.all).toHaveLength(3);
  expect(http1()).toHaveLength(0);
});

test('a stream on another transport (here a mock) is not reported', async () => {
  vi.stubGlobal('performance', navigation('http/1.1'));
  const stream = mockStream();
  const r = await render(`
    <sn-resource name="contacts" src="/api/contacts" key="id"></sn-resource>
    <sn-sync src="/api/events"><sn-event name="refresh" resource="contacts" op="refresh"></sn-event></sn-sync>
    <p data-sn-text="contacts.length"></p>`, { requests: mockRequests({ 'GET /api/contacts': [] }), streams: { '/api/events': stream } });
  await r.settle();
  expect(stream.connected).toBe(true);
  expect(http1()).toHaveLength(0);
});

test('protocolOf reads the navigation for same-origin URLs, else the last request to the origin', () => {
  const perf = {
    getEntriesByType: (type: string) => (type === 'navigation'
      ? [{ name: 'https://app.test/inbox', nextHopProtocol: 'h2' }]
      : [{ name: 'https://api.test/a', nextHopProtocol: 'http/1.1' }, { name: 'https://api.test/b', nextHopProtocol: 'h2' }, { name: 'https://cdn.test/x', nextHopProtocol: '' }]),
  } as unknown as Performance;
  expect(protocolOf('/events', 'https://app.test/inbox', perf)).toBe('h2');
  expect(protocolOf('https://api.test/events', 'https://app.test/', perf)).toBe('h2');
  // no Timing-Allow-Origin: the protocol is hidden
  expect(protocolOf('https://cdn.test/events', 'https://app.test/', perf)).toBeNull();
  expect(protocolOf('https://other.test/events', 'https://app.test/', perf)).toBeNull();
});
