// @vitest-environment node
// Retry policies of the next back end (src/next/rt/retry.ts, what `@tiaforge-ui/sinter/retry` resolves to there): the
// request wrap sends a write again with its policy, one key on every try, the session probe after a network error,
// a GET with `get`'s policy unless its init says `retry: false`. Behaviour (with main's policy object, the same shape):
// test/behaviour/retry.test.ts.
import { afterEach, beforeEach, expect, test } from 'vitest';
import { cfg, configure } from '../../src/next/rt/api.js';
import { setEnv } from '../../src/next/rt/env.js';
import { R, send } from '../../src/next/rt/req.js';
import { L, retry } from '../../src/next/rt/retry.js';

let timers: Array<{ fn: () => void; ms: number }>, sent: Request[], answers: Array<() => Response>;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  timers = []; sent = []; answers = [];
  setEnv({
    href: () => 'http://localhost/',
    now: () => 0,
    random: () => 0.5,
    fetch: async (r) => { sent.push(r); const a = answers.shift(); if (!a) throw new TypeError('Failed to fetch'); return a(); },
    setTimeout: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
    clearTimeout: (t) => { timers = timers.filter((x) => x != t); },
    listen: () => () => {},
  });
});
afterEach(() => { setEnv(null); configure({ retry: null, sessionProbe: null }); R.wrap = []; });

const tick = () => new Promise((r) => setTimeout(r, 0));
/** runs the waits the policy set (backoff timers), as their time comes */
const wait = async () => { await tick(); const t = timers.filter((x) => x.ms != 30_000); timers = timers.filter((x) => x.ms == 30_000); for (const x of t) x.fn(); await tick(); };

test('a write with a policy is sent again after a network error, once the probe answers 2xx, with one key', async () => {
  configure({ retry: retry({ policies: { drafts: { backoff: ['1s', '30s'] } } }), sessionProbe: '/api/user' });
  expect(R.wrap).toHaveLength(1);
  const p = send('/api/n', { method: 'PUT', body: {}, retry: 'drafts' });
  await tick();
  expect(sent).toHaveLength(1);
  expect(L.waiting).toBe(1);
  answers.push(() => json({ me: 1 }), () => json({ ok: 1 }));
  await wait();
  await wait();
  expect(await p).toEqual({ ok: 1 });
  expect(sent.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual(['PUT /api/n', 'GET /api/user', 'PUT /api/n']);
  const keys = sent.filter((r) => r.method == 'PUT').map((r) => r.headers.get('idempotency-key'));
  expect(keys[0]).toMatch(/^[0-9a-f-]{32,36}$/);
  expect(keys[1]).toBe(keys[0]);
  expect(L.waiting).toBe(0);
});

test('GETs use `get`; `retry: false` and a write without a policy are sent once; an unknown policy fails', async () => {
  configure({ retry: retry({ policies: { three: { backoff: ['1s', '1s'], retries: 3 } }, get: 'three' }) });
  answers.push(() => json({}, 503), () => json([1]));
  const g = send('/api/a');
  await wait();
  expect(await g).toEqual([1]);
  expect(sent).toHaveLength(2);
  answers.push(() => json({}, 503));
  await expect(send('/api/a', { retry: false })).rejects.toMatchObject({ status: 503 });
  answers.push(() => json({}, 503));
  await expect(send('/api/a', { method: 'PUT', body: {} })).rejects.toMatchObject({ status: 503 });
  expect(sent).toHaveLength(4);
  expect(sent[3]!.headers.get('idempotency-key')).toBeNull();
  await expect(send('/api/a', { method: 'PUT', body: {}, retry: 'nope' })).rejects.toThrow('unknown retry policy `nope`');
  expect(cfg.retry).not.toBeNull();
});
