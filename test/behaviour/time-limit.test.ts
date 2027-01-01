// Which requests give up after 30 s (src/runtime/request.ts): what only loads data, and each try of a write that a retry
// policy sends again. Any other write waits for its answer, since giving up does not stop the server.
import { afterEach, expect, test } from 'vitest';
import { configure } from '../../src/index.js';
import { retry } from '../../src/retry.js';
import { config, type Middleware, type SinterError } from '../../src/runtime/config.js';
import { defaultEnv, type Env } from '../../src/runtime/env.js';
import { createRequestLayer, TIMEOUT, type SendInit } from '../../src/runtime/request.js';
import type { CallContext } from '../../src/runtime/app.js';
import { render } from '../../src/testing/index.js';

afterEach(() => { config.retry = null; });

const hangs = (req: Request) => new Promise<Response>((_, no) => req.signal.addEventListener('abort', () => no(req.signal.reason)));
const tick = () => new Promise((r) => setTimeout(r));

/** the limits set for a request that is never answered */
async function limits(init: SendInit, chain: Middleware[] = []) {
  const on: number[] = [];
  const env: Env = { ...defaultEnv, fetch: hangs, href: () => 'http://localhost/', setTimeout: (_, ms) => on.push(ms), clearTimeout: () => {} };
  createRequestLayer(env, chain).send('/x', init).catch(() => {});
  await tick();
  return on;
}

test('a read gives up after 30 s, a write waits for its answer', async () => {
  for (const method of ['GET', 'HEAD']) expect(await limits({ method })).toEqual([TIMEOUT]);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect(await limits({ method })).toEqual([]);
  expect(await limits({ method: 'POST', body: { a: 1 }, read: true })).toEqual([TIMEOUT]);
});

test('a write keeps the limit where a retry policy sends it again, files excepted', async () => {
  // a policy named without the retry module: sent once, so it waits
  expect(await limits({ method: 'PUT', retry: 'drafts' })).toEqual([]);
  configure({ retry: retry({ policies: { drafts: { maxAge: '5m' } } }) });
  expect(await limits({ method: 'PUT', retry: 'drafts' })).toEqual([TIMEOUT]);
  expect(await limits({ method: 'PUT' })).toEqual([]);
  expect(await limits({ method: 'PUT', retry: false })).toEqual([]);
  expect(await limits({ method: 'PUT', retry: 'drafts', body: new Blob(['a']) })).toEqual([]);
});

test('in a page: a POST resource and what a call resource sends have the limit; an action and what its function sends wait', async () => {
  const send = (url: string) => (ctx: CallContext) => ctx.request(url, { method: 'POST' });
  // the first loads find no server: not this test's
  const page = await render(`<body>
    <sn-resource name="found" src="/api/search" method="POST" body="{ q: 'a' }"></sn-resource>
    <sn-resource name="made" call="load()"></sn-resource>
    <p data-sn-text="found?.n"></p><p data-sn-text="made?.n"></p>
    <button id="search" data-sn-on-click="refresh(found)"></button>
    <button id="load" data-sn-on-click="refresh(made)"></button>
    <button id="act" data-sn-post="/api/act"></button>
    <button id="work" data-sn-call="work()"></button></body>`, {
    strict: false, actions: { load: send('/api/load'), work: send('/api/work') },
  });
  // (`mockRequests` is a middleware and answers before the limit is set: the environment's own `fetch` does not)
  const { env } = page.app, set = env.setTimeout, sent: string[] = [];
  let limits = 0;
  env.fetch = async (req) => { sent.push(new URL(req.url).pathname); return Response.json({}); };
  env.setTimeout = (fn, ms, kind) => { if (ms === TIMEOUT) limits++; return set(fn, ms, kind); };
  const got: Record<string, number> = {};
  for (const id of ['search', 'load', 'act', 'work']) {
    limits = 0;
    page.root.querySelector<HTMLElement>(`#${id}`)!.click();
    await page.settle();
    got[id] = limits;
  }
  expect(sent).toEqual(['/api/search', '/api/load', '/api/act', '/api/work']);
  expect(got).toEqual({ search: 1, load: 1, act: 0, work: 0 });
});

test('a middleware limits writes, as docs/configuration.md writes it: the action fails with status 0', async () => {
  const limit = (ms: number): Middleware => (request, next) =>
    next(request.method == 'GET' ? request : new Request(request, { signal: AbortSignal.any([request.signal, AbortSignal.timeout(ms)]) }));
  const env: Env = { ...defaultEnv, fetch: hangs, href: () => 'http://localhost/' };
  const e = await createRequestLayer(env, [limit(20)]).send('/x', { method: 'POST' }).catch((e: SinterError) => e) as SinterError;
  expect([e.name, e.status]).toEqual(['SinterError', 0]);
});
