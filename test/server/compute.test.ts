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
// `needs` order; 5 returns a `<`; 6 a result of 200 bytes
const MODULE = `export function compute(fn, data) {
  if (fn === 0) return JSON.stringify({ k: 'k0', v: { title: String(data[0].title).toUpperCase(), n: data.length } });
  if (fn === 1) throw new Error('boom');
  if (fn === 2) return null;
  if (fn === 4) return JSON.stringify({ k: 'k4', v: data.map((d) => d.title).join('+') });
  if (fn === 5) return JSON.stringify({ k: 'k5', v: '</script><b>' + data[0].title });
  if (fn === 6) return JSON.stringify({ k: 'k6', v: 'x'.repeat(200) });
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

test('the helpers\' modules are not served', async () => {
  const get = await app({ dir: appBuild() });
  expect((await get('/sinter-compute.mjs')).status).toBe(404);
  expect((await get('/sinter-compute-worker.mjs')).status).toBe(404);
  expect(await text(get('/assets/app.js'))).toBe('static file');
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
