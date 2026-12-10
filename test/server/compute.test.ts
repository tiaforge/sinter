// @vitest-environment node
// @tiaforge-ui/sinter/server: the helpers the server runs (`sinter({ compute })`), on hand-written builds and
// a stand-in for the build's sinter-compute.mjs.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, expect, test, vi } from 'vitest';
import { embed, type ComputeModule, type EmbedOptions, type Handler } from '../../src/server.js';

/** `‹` stands for the JSON escape the layer writes for `<` */
const E = (s: string) => s.replace(/‹/g, '\\u003c');

// the stand-in: job 0 upper-cases data[0].title; 1 throws; 2 has no result; 4 joins two resources' titles in
// `needs` order; 5 returns a `<`; 6 a result of 200 bytes; 10, 11, 12 throw what is not an Error (an object without
// a prototype, a Symbol, an object whose \`message\` throws); 13 returns a promise that rejects; 14 tells whether
// it has seen its data's object before
const MODULE = `const seen = new WeakSet();
export function compute(fn, data) {
  if (fn === 0) return JSON.stringify({ k: 'k0', v: { title: String(data[0].title).toUpperCase(), n: data.length } });
  if (fn === 1) throw new Error('boom');
  if (fn === 2) return null;
  if (fn === 4) return JSON.stringify({ k: 'k4', v: data.map((d) => d.title).join('+') });
  if (fn === 5) return JSON.stringify({ k: 'k5', v: '</script><b>' + data[0].title });
  if (fn === 6) return JSON.stringify({ k: 'k6', v: 'x'.repeat(200) });
  if (fn === 10) throw Object.create(null);
  if (fn === 11) throw Symbol('s');
  if (fn === 12) throw { get message() { throw new Error('getter'); }, toString() { throw new Error('toString'); } };
  if (fn === 13) return Promise.reject(new Error('later'));
  if (fn === 14) { const v = seen.has(data[0]); seen.add(data[0]); return JSON.stringify({ k: 'k14', v }); }
  throw new Error('no job ' + fn);
}
`;

const root = mkdtempSync(join(tmpdir(), 'sinter-compute-'));
let n = 0;
function build(manifest: object | string, pages: Record<string, string>, module: string | null = MODULE) {
  const dir = join(root, String(n++));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'sinter-embed.json'), typeof manifest == 'string' ? manifest : JSON.stringify(manifest));
  for (const [f, html] of Object.entries(pages)) writeFileSync(join(dir, f), html);
  if (module != null) writeFileSync(join(dir, 'sinter-compute.mjs'), module);
  return dir;
}
const helpers = async (): Promise<ComputeModule> => import(/* @vite-ignore */ pathToFileURL(join(build({ version: 2, pages: [] }, {}), 'sinter-compute.mjs')).href);

const ph = (id: number) => `<script type="application/json" data-sn="${id}"></script>`;
const HEAD = '<!DOCTYPE html><html><head><link rel="stylesheet" href="/assets/app.css">';
/** an article page: two resources, then four jobs */
const PAGE = `${HEAD}${ph(0)}${ph(1)}${ph(2)}${ph(3)}${ph(4)}${ph(5)}</head><body><main></main></body></html>`;
const manifest = (jobs: Array<{ id: number; fn: number; needs: string[] }>, top = true) => ({
  version: 2,
  ...(top ? { compute: { module: 'sinter-compute.mjs', worker: 'sinter-compute-worker.mjs' } } : {}),
  pages: [{ file: 'article.html', paths: ['/article/:slug'], data: [
    { id: 0, resource: 'article', src: ['/api/articles/', { url: 'slug' }] },
    { id: 1, resource: 'author', src: ['/api/author'] },
  ], compute: jobs }],
});
const JOBS = [{ id: 2, fn: 0, needs: ['article'] }, { id: 3, fn: 4, needs: ['author', 'article'] }, { id: 4, fn: 5, needs: ['article'] }, { id: 5, fn: 0, needs: ['author'] }];
const appBuild = (module: string | null = MODULE) => build(manifest(JOBS), { 'article.html': PAGE }, module);

const json = (v: string, status = 200) => new Response(v, { status, headers: { 'content-type': 'application/json' } });
const api: Handler = (req) => {
  const u = new URL(req.url);
  if (u.pathname == '/api/author') return json('{"title":"ann"}');
  if (u.pathname == '/api/broken') return new Response('no', { status: 500 });
  const m = /^\/api\/articles\/([^/]+)$/.exec(u.pathname);
  if (m) return json(`{"title":"${decodeURIComponent(m[1]!)}"}`);
  return new Response('static file');
};

type Failure = { page: string; fn: number; reason: string };
async function app(options: EmbedOptions, handler: Handler = api) {
  const failures: Failure[] = [];
  const e = await embed({ onError: () => {}, onComputeError: (f) => failures.push(f), ...options });
  return Object.assign((path: string, init?: RequestInit) => e.wrap(handler)(new Request('http://app.test' + path, init)), { failures });
}
const text = async (r: Response | Promise<Response>) => (await r).text();
const at = (html: string, id: number) => new RegExp(`data-sn="${id}">([^<]*)</script>`).exec(html)?.[1];

afterEach(() => vi.restoreAllMocks());

/** runs `f`, then lets a moment pass: no promise of the layer's may reject with nobody to hear it (Node would end the process) */
async function quiet(f: () => Promise<void>) {
  const rejected: unknown[] = [], on = (e: unknown) => { rejected.push(e); };
  process.on('unhandledRejection', on);
  try {
    await f();
    await new Promise((ok) => setTimeout(ok, 30));
  } finally { process.off('unhandledRejection', on); }
  expect(rejected).toEqual([]);
}
const page = (n: number) => `${HEAD}${Array.from({ length: n }, (_, i) => ph(i)).join('')}</head><body></body></html>`;

test("a job's result is written into its placeholder, streamed and unstreamed", async () => {
  const dir = appBuild();
  for (const stream of [true, false]) {
    const get = await app({ dir, stream });
    const res = await get('/article/hello');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(at(html, 0)).toBe('{"title":"hello"}');
    expect(at(html, 2)).toBe('{"k":"k0","v":{"title":"HELLO","n":1}}');
    // two resources, in the order of `needs`
    expect(at(html, 3)).toBe('{"k":"k4","v":"ann+hello"}');
    expect(at(html, 5)).toBe('{"k":"k0","v":{"title":"ANN","n":1}}');
    // a `<` in a result is escaped as data's is
    expect(html).toContain(E('data-sn="4">{"k":"k5","v":"‹/script>‹b>hello"}</script>'));
    expect(html.startsWith(HEAD) && html.endsWith('</head><body><main></main></body></html>')).toBe(true);
    if (!stream) expect(Number(res.headers.get('content-length'))).toBe(new TextEncoder().encode(html).length);
    expect(get.failures).toEqual([]);
  }
});

test("a job is sent as soon as the data it needs is in; data before it isn't held back", async () => {
  let release!: () => void;
  const released = new Promise<void>((ok) => (release = ok));
  const dir = build(manifest([{ id: 2, fn: 0, needs: ['author'] }]), { 'article.html': `${HEAD}${ph(0)}${ph(1)}${ph(2)}</head><body></body></html>` });
  const get = await app({ dir, timeout: 5000, data: { author: async () => { await released; return { title: 'late' }; } } });
  const reader = (await get('/article/a')).body!.getReader();
  let seen = '';
  const read = async () => { const r = await reader.read(); if (!r.done) seen += new TextDecoder().decode(r.value); return r.done; };
  while (!seen.endsWith('data-sn="1">')) expect(await read()).toBe(false);
  // the article is in, while the job still waits for the author
  expect(seen).toBe(`${HEAD}<script type="application/json" data-sn="0">{"title":"a"}</script><script type="application/json" data-sn="1">`);
  release();
  while (!(await read()));
  expect(seen.endsWith('{"title":"late"}</script><script type="application/json" data-sn="2">{"k":"k0","v":{"title":"LATE","n":1}}</script></head><body></body></html>')).toBe(true);
});

test('no result: a need left to the browser (not reported), a throw, a null, a result over maxBytes; the page is still whole', async () => {
  const dir = build(manifest([{ id: 2, fn: 0, needs: ['author'] }, { id: 3, fn: 1, needs: ['article'] }, { id: 4, fn: 2, needs: ['article'] }, { id: 5, fn: 6, needs: ['article'] }]), { 'article.html': PAGE });
  for (const stream of [true, false]) {
    const get = await app({ dir, stream, maxBytes: 100, data: { author: 'skip' } });
    const res = await get('/article/x');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(at(html, 0)).toBe('{"title":"x"}');
    for (const id of [1, 2, 3, 4, 5]) expect(at(html, id)).toBe('');
    expect(html.endsWith('</head><body><main></main></body></html>')).toBe(true);
    expect(get.failures).toEqual([
      { page: 'article.html', fn: 1, reason: 'threw boom' },
      { page: 'article.html', fn: 2, reason: 'no result (its arguments have no key, or its result is not JSON)' },
      { page: 'article.html', fn: 6, reason: 'its result is over 100 bytes' },
    ]);
  }
});

test('by default, a job without a result is one warning line', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const dir = build(manifest([{ id: 2, fn: 1, needs: ['article'] }]), { 'article.html': `${HEAD}${ph(0)}${ph(1)}${ph(2)}</head></html>` });
  const e = await embed({ dir });
  expect(await text(e.wrap(api)(new Request('http://app.test/article/x')))).toContain(ph(2));
  expect(warn.mock.calls).toEqual([['sinter: article.html: helper job 1: threw boom; the browser computes it instead']]);
});

test('a failing job does not fail the page; failing data still does', async () => {
  const dir = build(manifest([{ id: 2, fn: 1, needs: ['article'] }, { id: 3, fn: 0, needs: ['author'] }]), { 'article.html': `${HEAD}${ph(0)}${ph(1)}${ph(2)}${ph(3)}</head><body></body></html>` });
  const broken = { author: () => json('no', 500) };
  // streamed: the page ends at the data that failed, the job that needs it is no failure of its own
  const get = await app({ dir, data: broken });
  const html = await text(get('/article/x'));
  expect(html.endsWith(`${ph(1)}</head><body data-sn-failed><p>Error, please retry later.</p></body></html>`)).toBe(true);
  expect(get.failures).toEqual([{ page: 'article.html', fn: 1, reason: 'threw boom' }]);
  // unstreamed: a 502
  const whole = await app({ dir, data: broken, stream: false });
  expect((await whole('/article/x')).status).toBe(502);
  // the time limit, as before
  const slow = await app({ dir, data: { author: () => new Promise(() => {}) }, stream: false, timeout: 50 });
  expect((await slow('/article/x')).status).toBe(504);
});

test('`compute: false`: the module is not imported, the placeholders stay empty, nothing is reported', async () => {
  const get = await app({ dir: appBuild('this is not JavaScript'), compute: false });
  const html = await text(get('/article/x'));
  expect(at(html, 0)).toBe('{"title":"x"}');
  for (const id of [2, 3, 4, 5]) expect(at(html, id)).toBe('');
  expect(get.failures).toEqual([]);
});

test('`dir` as a URL', async () => {
  const get = await app({ dir: pathToFileURL(appBuild() + '/') });
  expect(at(await text(get('/article/x')), 2)).toBe('{"k":"k0","v":{"title":"X","n":1}}');
});

test('`manifest` and `read`: jobs run with the module given, and silently not without one', async () => {
  const read = (f: string) => ({ 'article.html': PAGE })[f]!;
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const withModule = await app({ manifest: manifest(JOBS), read, compute: await helpers() });
  expect(at(await text(withModule('/article/x')), 3)).toBe('{"k":"k4","v":"ann+x"}');
  const e = await embed({ manifest: manifest(JOBS), read });
  const html = await text(e.wrap(api)(new Request('http://app.test/article/x')));
  expect(at(html, 0)).toBe('{"title":"x"}');
  for (const id of [2, 3, 4, 5]) expect(at(html, id)).toBe('');
  expect(warn).not.toHaveBeenCalled();
});

test('startup: a module the manifest names that cannot be imported is refused', async () => {
  await expect(embed({ dir: appBuild(null) })).rejects.toThrow(/sinter-compute\.mjs: the build's helpers module could not be imported: .*`compute: false` serves the pages without it/);
  await expect(embed({ dir: appBuild('export const x = ;') })).rejects.toThrow("the build's helpers module could not be imported");
  await expect(embed({ dir: appBuild('export const x = 1;') })).rejects.toThrow('exports no `compute` function');
  // a job whose resource the page lacks: another build
  const other = build(manifest([{ id: 2, fn: 0, needs: ['nope'] }]), { 'article.html': PAGE });
  await expect(embed({ dir: other })).rejects.toThrow('helper job 0 needs `nope`, which the page has no placeholder for');
  const missing = build(manifest([{ id: 9, fn: 0, needs: ['article'] }]), { 'article.html': PAGE });
  await expect(embed({ dir: missing })).rejects.toThrow('no placeholder for helper job 0 (data-sn="9")');
});

test('the helpers\' modules and the manifest are not served, in any spelling a static handler may read as them, in any folder', async () => {
  const get = await app({ dir: appBuild() }, (req) => new Response('next ' + new URL(req.url).pathname));
  for (const path of [
    '/sinter-compute.mjs', '/sinter-compute-worker.mjs', '/sinter-embed.json', '/sinter-embed.d.ts', '/sinter-compute.mjs?x=1',
    '/SINTER-COMPUTE.MJS', '/Sinter-Embed.JSON', '/sinter%2Dcompute.mjs', '//sinter-compute.mjs', '/sinter-compute.mjs.', '/sinter-compute.mjs/',
    '/sinter-compute.mjs%20', '/sinter-compute.mjs.%20.', '/sinter-compute.mjs::$DATA', '/./sinter-compute.mjs', '/a/../sinter-compute.mjs',
    '/%73inter-compute-worker.mjs', '/%5Csinter-compute.mjs', '/x%2Fsinter-embed.json', '/%2e/sinter-compute.mjs',
    // a build under a base path (Vite's \`base\`) has them in that folder; the layer does not know the base, so any folder
    '/app/sinter-compute.mjs', '/app/sinter-embed.json', '/docs/sinter-compute.mjs', '/a/b/SINTER-COMPUTE-WORKER.MJS/',
    // a `..` only decoding shows: a file server behind the layer would resolve it
    '/sinter-compute.mjs%2fa%2f..', '/x/sinter-embed.json%2F..%2Fsinter-embed.json',
  ]) expect((await get(path)).status, path).toBe(404);
  // other names, and a path that does not decode, are the app's
  for (const path of ['/assets/app.js', '/sinter-compute.mjsx', '/docs/sinter-compute.mjs.map', '/my-sinter-compute.mjs', '/sinter-compute.mjs/x', '/%E0%A4%A/sinter-compute.mjs%'])
    expect(await text(get(path)), path).toBe('next ' + new URL('http://x' + path).pathname);
});

test('a build without `compute` in its manifest works as before', async () => {
  // no module named: none is imported (the file here would not import), the pages as they are
  const dir = build(manifest([], false), { 'article.html': `${HEAD}${ph(0)}${ph(1)}${ph(2)}</head><body></body></html>` }, 'not JavaScript');
  const old = { version: 2, pages: [{ file: 'article.html', paths: ['/article/:slug'], data: manifest([]).pages[0]!.data }] };
  writeFileSync(join(dir, 'sinter-embed.json'), JSON.stringify(old));
  const get = await app({ dir });
  const html = await text(get('/article/x'));
  expect(html).toBe(`${HEAD}<script type="application/json" data-sn="0">{"title":"x"}</script><script type="application/json" data-sn="1">{"title":"ann"}</script>${ph(2)}</head><body></body></html>`);
  expect(get.failures).toEqual([]);
});

test('a helper that throws what is not an Error: the page is served, the reason is text, nothing rejects', async () => {
  const dir = build(manifest([{ id: 2, fn: 10, needs: ['article'] }, { id: 3, fn: 11, needs: ['article'] }, { id: 4, fn: 12, needs: ['article'] }, { id: 5, fn: 13, needs: ['author'] }]), { 'article.html': PAGE });
  await quiet(async () => {
    for (const stream of [true, false]) {
      const get = await app({ dir, stream });
      const res = await get('/article/x');
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(at(html, 0)).toBe('{"title":"x"}');
      for (const id of [2, 3, 4, 5]) expect(at(html, id)).toBe('');
      expect(html.endsWith('</head><body><main></main></body></html>')).toBe(true);
      expect(get.failures).toEqual([
        { page: 'article.html', fn: 10, reason: 'threw a value that is not an Error' },
        { page: 'article.html', fn: 11, reason: 'threw Symbol(s)' },
        { page: 'article.html', fn: 12, reason: 'threw a value that is not an Error' },
        // a module that returns a promise (the build's never does): no result, and its rejection is heard
        { page: 'article.html', fn: 13, reason: 'the module returned no text' },
      ]);
    }
  });
});

test('an `onComputeError` or `onError` that throws is logged, not passed on: the page is served as without it', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const dir = build(manifest([{ id: 2, fn: 11, needs: ['article'] }, { id: 3, fn: 0, needs: ['article'] }]), { 'article.html': page(4) });
  await quiet(async () => {
    for (const stream of [true, false]) {
      const e = await embed({ dir, stream, onComputeError: () => { throw Symbol('hook'); } });
      const res = await e.wrap(api)(new Request('http://app.test/article/x'));
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(at(html, 2)).toBe('');
      expect(at(html, 3)).toBe('{"k":"k0","v":{"title":"X","n":1}}');
    }
    expect(error.mock.calls).toEqual([['sinter: `onComputeError` threw Symbol(hook)'], ['sinter: `onComputeError` threw Symbol(hook)']]);
    error.mockClear();
    // data that fails, with an onError that throws: the page ends at that data, as with any onError
    const broken = { author: () => json('no', 500) }, onError = () => { throw new Error('hook'); };
    const streamed = await embed({ dir, data: broken, onError });
    expect(await text(streamed.wrap(api)(new Request('http://app.test/article/x')))).toMatch(/data-sn="1"><\/script><\/head><body data-sn-failed>/);
    const whole = await embed({ dir, data: broken, onError, stream: false });
    expect((await whole.wrap(api)(new Request('http://app.test/article/x'))).status).toBe(502);
    expect(error.mock.calls).toEqual([['sinter: `onError` threw hook'], ['sinter: `onError` threw hook']]);
  });
});

test('`computeMaxBytes`: a job whose data, summed over its needs, is over it is not run; at it, it is', async () => {
  // the article at /article/hello is `{"title":"hello"}` (17 bytes), the author `{"title":"ann"}` (15)
  const dir = build(manifest([{ id: 2, fn: 0, needs: ['article'] }, { id: 3, fn: 4, needs: ['author', 'article'] }]), { 'article.html': page(4) });
  const run = async (computeMaxBytes: number) => {
    const get = await app({ dir, computeMaxBytes });
    const html = await text(get('/article/hello'));
    expect(at(html, 0)).toBe('{"title":"hello"}');
    return [at(html, 2), at(html, 3), get.failures.map((f) => [f.fn, f.reason])];
  };
  expect(await run(32)).toEqual(['{"k":"k0","v":{"title":"HELLO","n":1}}', '{"k":"k4","v":"ann+hello"}', []]);
  expect(await run(31)).toEqual(['{"k":"k0","v":{"title":"HELLO","n":1}}', '', [[4, 'its data is over 31 bytes']]]);
  expect(await run(17)).toEqual(['{"k":"k0","v":{"title":"HELLO","n":1}}', '', [[4, 'its data is over 17 bytes']]]);
  expect(await run(16)).toEqual(['', '', [[0, 'its data is over 16 bytes'], [4, 'its data is over 16 bytes']]]);
  // the default, 128 kB: an article of 200 kB is the browser's
  const big = await app({ dir }, (req) => new URL(req.url).pathname == '/api/author' ? json('{"title":"ann"}') : json(JSON.stringify({ title: 'x'.repeat(200_000) })));
  const html = await text(big('/article/a'));
  expect(at(html, 2)).toBe('');
  expect(big.failures.map((f) => f.reason)).toEqual(['its data is over 131072 bytes', 'its data is over 131072 bytes']);
  // checked at startup
  for (const bad of [-1, Number.NaN, '1']) await expect(embed({ dir, computeMaxBytes: bad as number })).rejects.toThrow('`computeMaxBytes`');
});

test("jobs of one page parse each resource's data once; each page its own", async () => {
  const dir = build(manifest([{ id: 2, fn: 14, needs: ['article'] }, { id: 3, fn: 14, needs: ['article'] }, { id: 4, fn: 14, needs: ['author', 'article'] }]), { 'article.html': page(5) });
  for (const stream of [true, false]) {
    const get = await app({ dir, stream });
    for (let k = 0; k < 2; k++) {
      const html = await text(get('/article/x'));
      // the second job sees the very object the first saw; the third's first need is another resource's
      expect([2, 3, 4].map((id) => at(html, id))).toEqual(['{"k":"k14","v":false}', '{"k":"k14","v":true}', '{"k":"k14","v":false}']);
    }
  }
});

test('a need that reaches the time limit while streaming: the page ends there, as with data alone; the job is quiet', async () => {
  const dir = build(manifest([{ id: 2, fn: 0, needs: ['author'] }, { id: 3, fn: 1, needs: ['article'] }]), { 'article.html': page(4) });
  await quiet(async () => {
    const get = await app({ dir, timeout: 50, data: { author: () => new Promise(() => {}) } });
    const html = await text(get('/article/x'));
    expect(html).toBe(`${HEAD}${ph(0).replace('></', '>{"title":"x"}</')}<script type="application/json" data-sn="1"></script></head><body data-sn-failed><p>Error, please retry later.</p></body></html>`);
    // the job of the article ran (its placeholder is after the end), the author's did not
    expect(get.failures).toEqual([{ page: 'article.html', fn: 1, reason: 'threw boom' }]);
  });
});

test('the visitor goes away before a job\'s placeholder is reached, or while it waits: nothing rejects', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const dir = build(manifest([{ id: 2, fn: 11, needs: ['article'] }, { id: 3, fn: 10, needs: ['author'] }]), { 'article.html': page(4) });
  await quiet(async () => {
    let release!: (v: unknown) => void;
    const author = new Promise((ok) => (release = ok));
    const ran: number[] = [];
    // a hostile setup: the helpers throw Symbols and objects, the hook throws too
    const e = await embed({ dir, timeout: 5000, data: { author: () => author }, onComputeError: (f) => { ran.push(f.fn); throw Object.create(null); } });
    const res = await e.wrap(api)(new Request('http://app.test/article/x'));
    const reader = res.body!.getReader();
    await reader.read();
    // the article's job has run (its result never sent), the author's waits for its data
    await new Promise((ok) => setTimeout(ok, 10));
    expect(ran).toEqual([11]);
    await reader.cancel();
    release({ title: 'late' });
    await new Promise((ok) => setTimeout(ok, 10));
    expect(ran).toEqual([11, 10]);
  });
  expect(error.mock.calls).toEqual([['sinter: `onComputeError` threw a value that is not an Error'], ['sinter: `onComputeError` threw a value that is not an Error']]);
});
