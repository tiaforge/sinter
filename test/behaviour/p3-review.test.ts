// Phase-3 review: behaviour the review found differing from the main back end's, fixed on next (each test was red on next when written).
import { expect, test } from 'vitest';

import { mockRequests, mockStream, render, type RecordedCall } from '../../src/testing/index.js';
import { R } from '../../src/next/rt/req.js';

/** jobs: the server's state when each request was sent (the test moves `now`); the background reload went out first */
async function jobsPage(extra = '', after?: () => void) {
  const states = [{ jobs: [{ id: 1, state: 'queued' }], tag: '"1"' }, { jobs: [{ id: 1, state: 'running' }], tag: '"2"' }];
  const t = { now: 0 };
  const sent = new Map<RecordedCall, number>();
  const requests = mockRequests({ 'GET /api/jobs': (call) => { const s = states[sent.get(call) ?? t.now]!; return { status: 200, body: s.jobs, headers: { ETag: s.tag } }; } });
  const stream = mockStream();
  const r = await render(`
    <sn-resource name="jobs" src="/api/jobs" key="id" refresh="10s"></sn-resource>${extra}
    <sn-sync src="/api/events"><sn-event name="jobs_changed" resource="jobs" op="refresh"></sn-event></sn-sync>
    <ul><template data-sn-for="j in jobs"><li data-sn-text="j.state"></li></template></ul>`,
  { requests, streams: { '/api/events': stream } });
  const mark = () => { for (const c of requests.calls) sent.has(c) || sent.set(c, t.now); };
  after?.();
  await r.settle();
  // the background reload goes out
  await r.advance(11_000);
  mark();
  expect(requests.pending).toBe(1);
  // the data changes, the server says so: the page reloads
  t.now = 1;
  stream.emit('jobs_changed', {});
  for (let i = 0; i < 5; i++) { await r.flush(); await new Promise((ok) => setTimeout(ok, 0)); }
  mark();
  return { r, requests, stream, shown: () => [...r.root.querySelectorAll('li')].map((l) => l.textContent) };
}

test('a stream refresh while the background refresh of its URL is in flight: the change is loaded (not the older request\'s answer)', async () => {
  // (two resources of one path: the page shares one request per URL, req-dedupe.ts)
  const p = await jobsPage('<sn-resource name="all" src="/api/jobs"></sn-resource><b data-sn-text="all ? all.length : 0"></b>');
  await p.r.settle();
  expect(p.shown()).toEqual(['running']);
});

test('the background refresh and a stream refresh of one URL both in flight (no shared request): the newer response is shown, later reloads too', async () => {
  // (a page whose resources have distinct paths sends each load: render() always has req-dedupe.ts, taken out here)
  let dd: Array<(typeof R.wrap)[number]> = [];
  const p = await jobsPage('', () => {
    const i = R.wrap.findIndex((w) => /S\.get\(k\)/.test(String(w)));
    if (i >= 0) dd = R.wrap.splice(i, 1);
  });
  try {
    expect(p.requests.pending).toBe(2);
    await p.r.settle();
    expect(p.shown()).toEqual(['running']);
    // nothing changed since: a reload keeps showing it
    p.stream.emit('jobs_changed', {});
    await p.r.settle();
    expect(p.shown()).toEqual(['running']);
  } finally {
    R.wrap.push(...dd);
  }
});

test('a server write after the background refresh went out, then a stream refresh of its URL: the write is not lost (the reload sends its own request)', async () => {
  const states = [{ jobs: [{ id: 1, state: 'queued' }], tag: '"1"' }, { jobs: [{ id: 1, state: 'running' }, { id: 2, state: 'new' }], tag: '"2"' }];
  const t = { now: 0 };
  const sent = new Map<RecordedCall, number>();
  const requests = mockRequests({ 'GET /api/jobs': (call) => { const s = states[sent.get(call) ?? t.now]!; return { status: 200, body: s.jobs, headers: { ETag: s.tag } }; } });
  const stream = mockStream();
  // (two resources of one path: the page shares one request per URL, req-dedupe.ts)
  const r = await render(`
    <sn-resource name="jobs" src="/api/jobs" key="id" order="id" refresh="10s"></sn-resource>
    <sn-resource name="all" src="/api/jobs"></sn-resource><b data-sn-text="all ? all.length : 0"></b>
    <sn-sync src="/api/events"><sn-event name="job" resource="jobs" op="upsert"></sn-event><sn-event name="jobs_changed" resource="jobs" op="refresh"></sn-event></sn-sync>
    <ul><template data-sn-for="j in jobs"><li data-sn-text="j.state"></li></template></ul>`,
  { requests, streams: { '/api/events': stream } });
  const mark = () => { for (const c of requests.calls) sent.has(c) || sent.set(c, t.now); };
  const tick = async () => { for (let i = 0; i < 5; i++) { await r.flush(); await new Promise((ok) => setTimeout(ok, 0)); } };
  await r.settle();
  await r.advance(11_000);
  mark();
  expect(requests.pending).toBe(1);
  // the server adds a job and says so; then that the list changed
  t.now = 1;
  stream.emit('job', { id: 2, state: 'new' });
  await tick();
  stream.emit('jobs_changed', {});
  await tick();
  mark();
  await r.settle();
  expect([...r.root.querySelectorAll('li')].map((l) => l.textContent)).toEqual(['running', 'new']);
});
