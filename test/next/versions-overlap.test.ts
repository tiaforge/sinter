// The versions of the next back end (res-refresh.ts `versions`): a response that overlapped another GET of its URL keeps
// no version. Main shares every GET of a URL (loadShared); next only where the generator expects one URL twice
// (req-dedupe.ts), so two resources whose URLs meet only at run time each send their own.
import { expect, test } from 'vitest';
import { mockRequests, mockStream, render, type RecordedCall } from '../../src/testing/index.js';
import { R } from '../../src/next/rt/req.js';

test('two resources of one URL, each with its own request, answered in one go after the data changed: neither keeps the other\'s version', async () => {
  let dd: Array<(typeof R.wrap)[number]> = [];
  try {
    const states = [{ jobs: [{ id: 1, state: 'queued' }], tag: '"1"' }, { jobs: [{ id: 1, state: 'running' }], tag: '"2"' }];
    const t = { now: 0 };
    const sent = new Map<RecordedCall, number>();
    const requests = mockRequests({ 'GET /api/jobs': (call) => { const s = states[sent.get(call) ?? t.now]!; return { status: 200, body: s.jobs, headers: { ETag: s.tag } }; } });
    const stream = mockStream();
    const r = await render(`
      <sn-resource name="a" src="/api/jobs" key="id"></sn-resource>
      <sn-resource name="b" src="/api/jobs" key="id"></sn-resource>
      <sn-sync src="/api/events"><sn-event name="a" resource="a" op="refresh"></sn-event><sn-event name="b" resource="b" op="refresh"></sn-event></sn-sync>
      <p data-sn-text="a.map((j) => j.state).join() + ' ' + b.map((j) => j.state).join()"></p>`,
    { requests, streams: { '/api/events': stream }, backend: 'next' });
    const mark = () => { for (const c of requests.calls) sent.has(c) || sent.set(c, t.now); };
    await r.settle();
    // (no shared request from now on: req-dedupe.ts, which the page has for its two resources of one path, taken out)
    const i = R.wrap.findIndex((w) => /S\.get\(k\)/.test(String(w)));
    if (i >= 0) dd = R.wrap.splice(i, 1);
    expect(dd).toHaveLength(1);
    const p = () => r.root.querySelector('p')!.textContent;
    expect(p()).toBe('queued queued');
    // a's reload goes out, the data changes, b's goes out; both answer together
    stream.emit('a', {});
    for (let k = 0; k < 3; k++) { await r.flush(); await new Promise((ok) => setTimeout(ok, 0)); }
    mark();
    t.now = 1;
    stream.emit('b', {});
    for (let k = 0; k < 3; k++) { await r.flush(); await new Promise((ok) => setTimeout(ok, 0)); }
    mark();
    await r.settle();
    expect(p()).toBe('queued running');
    // a reloads: the server's data now, not "unchanged" under b's version
    stream.emit('a', {});
    await r.settle();
    expect(p()).toBe('running running');
  } finally {
    R.wrap.push(...dd);
  }
});
