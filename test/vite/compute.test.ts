// @vitest-environment node
// Helpers the server runs (`sinter({ compute })`, docs/compute.md) through the Vite plugin: a small app with a lazy
// helper package, built with `embed` and `compute`. The placeholders, sinter-embed.json's jobs, the emitted
// sinter-compute.mjs (imported here) and sinter-compute-worker.mjs (run with `node`), and SN351's four refusals.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, createLogger } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter, { type SinterOptions } from '../../src/vite.js';
import { COMPUTE_WORKER } from '../../src/compute-worker.js';
import { callKey } from '../../src/compute-key.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-compute-app-'));
const out = join(root, 'dist');
afterAll(() => rmSync(root, { recursive: true, force: true }));
const put = (f: string, s: string) => { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); };

/** the package's parser, as the compute module runs it and as the test expects it */
const parse = (s: string) => ({ words: String(s).split(' ').filter(Boolean), n: String(s).length });
const infos: string[] = [];

const run = async (options: SinterOptions, outDir = out) => {
  const logger = createLogger('info');
  logger.info = (m) => { infos.push(m); };
  logger.warn = () => {};
  await build({ root, logLevel: 'info', customLogger: logger, plugins: [sinter(options)], resolve: { alias }, build: { outDir, emptyOutDir: true, minify: false, rollupOptions: { input: { index: join(root, 'index.html'), plain: join(root, 'plain.html'), waits: join(root, 'waits.html') } } } });
};

beforeAll(async () => {
  put('node_modules/fakemd/package.json', JSON.stringify({ name: 'fakemd', version: '1.0.0', type: 'module', main: 'index.js' }));
  put('node_modules/fakemd/index.js', `export function parse(s) { return { words: String(s).split(' ').filter(Boolean), n: String(s).length }; }
export function stamp() { return Date.now(); }
`);
  put('src/sinter.helpers.ts', `export * as md from './lib/md.ts';\nexport * as plainNs from './lib/plain.ts';\nexport function initials(s: string) { return s.slice(0, 1); }\n`);
  put('src/lib/md.ts', `import { parse as p, stamp } from 'fakemd';\nexport function parse(s: string) { return p(s); }\nexport function now() { return stamp() + new Date().getTime(); }\n`);
  put('src/lib/plain.ts', `export function len(s: string) { return s.length; }\n`);
  // computable: over the resource's data and literals; not: an operator, state
  put('index.html', `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>x</title></head><body>
<sn-resource name="post" src="/api/post"></sn-resource>
<main data-sn-state="{ extra: 'x y' }" data-sn-let="{ doc: md.parse(post.body), lead: md.parse(post?.meta?.['lead']), both: md.parse(post.body + '!'), mine: md.parse(extra) }">
<p id="doc" data-sn-text="doc ? doc.words.length : 'later'"></p><p id="lead" data-sn-text="lead ? lead.n : 'later'"></p>
<p id="both" data-sn-text="both ? both.n : 'later'"></p><p id="mine" data-sn-text="mine ? mine.n : 'later'"></p>
</main></body></html>`);
  // a page with no computable call: none of the code, no job
  put('plain.html', `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>p</title></head><body>
<sn-resource name="post" src="/api/post"></sn-resource><h1 data-sn-text="post.title"></h1></body></html>`);
  // a page whose let waits for the helper, with no call the server can run: the lets' runtime, none of the lookup
  put('waits.html', `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>w</title></head><body>
<sn-resource name="post" src="/api/post"></sn-resource>
<main data-sn-state="{ extra: 'x y' }" data-sn-let="{ mine: md.parse(extra) }"><p data-sn-text="mine ? mine.n : 'later'"></p><h1 data-sn-text="post.title"></h1></main></body></html>`);
  await run({ lazy: ['fakemd'], embed: true, compute: ['md.parse'] });
}, 120_000);

const file = (f: string) => readFileSync(join(out, f), 'utf8');

test('the page: one placeholder per computable call, last in the head after the data placeholders; the log names them', () => {
  const html = file('index.html');
  const slots = [...html.matchAll(/<script type="application\/json" data-sn="(\d+)"><\/script>/g)];
  const m = JSON.parse(file('sinter-embed.json'));
  const page = m.pages.find((p: { file: string }) => p.file === 'index.html');
  expect(page.data.map((d: { resource: string }) => d.resource)).toEqual(['post']);
  expect(page.compute.map((c: { needs: string[] }) => c.needs)).toEqual([['post'], ['post']]);
  // the data placeholder, then the two jobs' (and nothing after them in the head)
  expect(slots.map((x) => Number(x[1]))).toEqual([page.data[0].id, ...page.compute.map((c: { id: number }) => c.id)]);
  expect(html.slice(slots.at(-1)!.index! + slots.at(-1)![0].length)).toMatch(/^\s*<\/head>/);
  expect(infos.some((x) => x.includes('index.html: the server runs md.parse(post.body)') && x.includes(`md.parse(post?.meta?.['lead'])`))).toBe(true);
  expect(infos.some((x) => x.includes('plain.html: the server runs'))).toBe(false);
});

test('sinter-embed.json: the module and worker, each page\'s jobs; sinter-embed.d.ts as without compute', () => {
  const m = JSON.parse(file('sinter-embed.json'));
  expect(m.version).toBe(2);
  expect(m.compute).toEqual({ module: 'sinter-compute.mjs', worker: 'sinter-compute-worker.mjs' });
  const [index, plain] = ['index.html', 'plain/index.html'].map((f) => m.pages.find((p: { file: string }) => p.file === f));
  expect(index.compute.map((c: { fn: number }) => c.fn)).toEqual([0, 1]);
  expect('compute' in plain).toBe(false);
  expect(file('sinter-embed.d.ts')).not.toContain('compute');
});

test('the worker is the canonical text; the module answers with the browser\'s key and the helper\'s result', async () => {
  expect(file('sinter-compute-worker.mjs')).toBe(COMPUTE_WORKER);
  const mod = await import(pathToFileURL(join(out, 'sinter-compute.mjs')).href) as { compute: (fn: number, data: unknown[]) => string | null };
  const body = 'one two three';
  const a = JSON.parse(JSON.stringify(parse(body)));
  expect(JSON.parse(mod.compute(0, [{ body, meta: { lead: 'x' } }])!)).toEqual({ k: callKey([body]), v: a });
  expect(JSON.parse(mod.compute(1, [{ body, meta: { lead: 'a b' } }])!)).toEqual({ k: callKey(['a b']), v: parse('a b') });
  // the optional chain over data without it: the helper's result for `undefined`
  expect(JSON.parse(mod.compute(1, [{ body }])!)).toEqual({ k: callKey([undefined]), v: parse('undefined') });
  expect(() => mod.compute(7, [{}])).toThrow(/no job 7/);
  // the module is self-contained: no import left
  expect(file('sinter-compute.mjs')).not.toMatch(/^\s*import\s/m);
  expect(file('sinter-compute.mjs')).not.toContain('fakemd/index.js";');
});

test('the compute module is the same built from another directory, and names none: no module path comments', async () => {
  const text = file('sinter-compute.mjs'), other = join(root, 'dist-cwd'), cwd = process.cwd();
  const away = mkdtempSync(join(tmpdir(), 'sinter-compute-cwd-'));
  process.chdir(away);
  try { await run({ lazy: ['fakemd'], embed: true, compute: ['md.parse'] }, other); } finally { process.chdir(cwd); rmSync(away, { recursive: true, force: true }); }
  expect(readFileSync(join(other, 'sinter-compute.mjs'), 'utf8')).toBe(text);
  for (const name of [root, root.split('/').pop()!, 'node_modules/', tmpdir(), cwd]) expect(text).not.toContain(name);
  expect(text).not.toMatch(/^\s*\/\/ .*\.(?:[cm]?js|ts)$/m);
  // readable still: the helper's code keeps its names (a stack trace from it names them)
  expect(text).toMatch(/function parse\(s\)/);
}, 120_000);

test('the worker, run with node: frames in, frames out, in order', async () => {
  const frame = (id: number, fn: number, json: string) => {
    const body = Buffer.from(json, 'utf8'), b = Buffer.alloc(12 + body.length);
    b.writeUInt32LE(8 + body.length, 0); b.writeUInt32LE(id, 4); b.writeUInt32LE(fn, 8); body.copy(b, 12);
    return b;
  };
  const child = spawn(process.execPath, [join(out, 'sinter-compute-worker.mjs')], { cwd: out, env: { PATH: process.env.PATH ?? '' }, stdio: ['pipe', 'pipe', 'inherit'] });
  const chunks: Buffer[] = [];
  child.stdout.on('data', (c: Buffer) => chunks.push(c));
  child.stdin.end(Buffer.concat([frame(5, 0, '[{"body":"a b"}]'), frame(6, 9, '[{}]')]));
  await new Promise((ok) => child.on('close', ok));
  const buf = Buffer.concat(chunks), got: Array<[number, number, string]> = [];
  for (let at = 0; at < buf.length;) { const n = buf.readUInt32LE(at); got.push([buf.readUInt32LE(at + 4), buf.readUInt8(at + 8), buf.toString('utf8', at + 9, at + 4 + n)]); at += 4 + n; }
  expect(got[0]![0]).toBe(5);
  expect(got[0]![1]).toBe(0);
  expect(JSON.parse(got[0]![2])).toEqual({ k: callKey(['a b']), v: parse('a b') });
  expect(got[1]!.slice(0, 2)).toEqual([6, 1]);
  expect(got[1]![2]).toMatch(/no job 9/);
}, 30_000);

/** the files of the build a page loads before it runs: its module scripts and preloads, and what they import, statically */
const loads = (html: string, dir = out): Map<string, string> => {
  const got = new Map<string, string>(), todo = [...html.matchAll(/<(?:script type="module"[^>]*src|link rel="modulepreload"[^>]*href)="\/([^"]+\.js)"/g)].map((m) => m[1]!);
  while (todo.length) {
    const f = todo.pop()!;
    if (got.has(f)) continue;
    const text = readFileSync(join(dir, f), 'utf8');
    got.set(f, text);
    for (const m of text.matchAll(/(?:^|[\s;])(?:import|export)\s*(?:[\w${}*,\s]+\s*from\s*)?["'](\.\.?\/[^"']+\.js)["']/g)) todo.push(join(f, '..', m[1]!));
  }
  return got;
};
/** the lookup's code (compute-key.ts's hash and its constants, computed.ts's placeholder read) */
const LOOKUP = /0x41c6ce57|1103547991|1597334677|head > script\[data-sn=/;

test('only a page with a computable call loads the lookup; a page whose let only waits loads none of it', () => {
  const index = loads(file('index.html')), waits = loads(file('waits/index.html'));
  // the page whose let waits loads the lets' runtime (the let's `$z`), and no file of it holds the lookup
  expect([...waits.values()].some((t) => t.includes('$lz.'))).toBe(true);
  for (const [f, t] of waits) expect(LOOKUP.test(t), f).toBe(false);
  // the page with jobs: the lookup, installed as a feature of its page, and its calls ask it (the hits themselves:
  // test/behaviour/compute.test.ts, and the key the module writes is the browser's, above)
  const all = [...index.values()].join('\n');
  expect(all).toMatch(LOOKUP);
  expect(all).toMatch(/name: "computed"/);
  expect(all).toContain('$.$q(0, "parse", () => [');
});

test('a page without a computable call is as without compute; a build without compute writes none of it', async () => {
  const other = join(root, 'dist-plain');
  await run({ lazy: ['fakemd'], embed: true }, other);
  const a = readFileSync(join(out, 'plain.html'), 'utf8'), b = readFileSync(join(other, 'plain.html'), 'utf8');
  expect(a).toBe(b);
  const m = JSON.parse(readFileSync(join(other, 'sinter-embed.json'), 'utf8'));
  expect('compute' in m).toBe(false);
  expect(m.pages.some((p: object) => 'compute' in p)).toBe(false);
  expect(() => readFileSync(join(other, 'sinter-compute.mjs'))).toThrow();
}, 120_000);

test.each([
  ['a name that is not a helper', { lazy: ['fakemd'], embed: true, compute: ['md.parsee'] }, /SN351 `md\.parsee` in `sinter\(\{ compute \}\)` is not a helper[\s\S]*md\.parse/],
  ['a helper whose module reaches no lazy package', { lazy: ['fakemd'], embed: true, compute: ['plainNs.len'] }, /SN351 `plainNs\.len`[^\n]*reaches no package of `sinter\(\{ lazy \}\)`[^\n]*list its package in `lazy`/],
  ['a helper the fold check refuses', { lazy: ['fakemd'], embed: true, compute: ['md.now'] }, /SN351 `md\.now` in `sinter\(\{ compute \}\)` cannot run on a server: [^\n]*(Date|stamp)/],
  ['compute without embed', { lazy: ['fakemd'], compute: ['md.parse'] }, /SN351 `sinter\(\{ compute \}\)` needs `embed: true`/],
] as Array<[string, SinterOptions, RegExp]>)('SN351: %s', async (_, options, message) => {
  await expect(run(options, join(root, 'dist-bad'))).rejects.toThrow(message);
}, 60_000);

test('the real md.parse (sinter-markdown): the module\'s result is the helper\'s, after a JSON round trip, under the browser\'s key', async () => {
  const app = mkdtempSync(join(tmpdir(), 'sinter-compute-md-'));
  try {
    const at = (f: string, s: string) => { mkdirSync(join(app, f, '..'), { recursive: true }); writeFileSync(join(app, f), s); };
    mkdirSync(join(app, 'node_modules/@tiaforge-ui'), { recursive: true });
    symlinkSync(resolve(__dirname, '../../packages/sinter-markdown'), join(app, 'node_modules/@tiaforge-ui/sinter-markdown'), 'dir');
    at('src/sinter.helpers.ts', `export * as md from '@tiaforge-ui/sinter-markdown';\n`);
    at('index.html', `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>a</title></head><body>
<sn-resource name="article" src="/api/article" select="article"></sn-resource>
<main data-sn-let="{ doc: md.parse(article.body) }"><p data-sn-text="doc ? doc.children.length : 'later'"></p></main></body></html>`);
    const dist = join(app, 'dist');
    await build({ root: app, logLevel: 'silent', plugins: [sinter({ libraries: ['@tiaforge-ui/sinter-markdown'], lazy: ['@tiaforge-ui/sinter-markdown'], embed: true, compute: ['md.parse'] })], resolve: { alias, dedupe: ['@tiaforge-ui/sinter'] }, build: { outDir: dist, emptyOutDir: true, minify: false } });
    const m = JSON.parse(readFileSync(join(dist, 'sinter-embed.json'), 'utf8'));
    expect(m.pages[0].compute).toEqual([{ id: expect.any(Number), fn: 0, needs: ['article'], reads: ['article', 'body'] }]);
    const mod = await import(pathToFileURL(join(dist, 'sinter-compute.mjs')).href) as { compute: (fn: number, data: unknown[], kept?: boolean) => string | null };
    const md = await import('../../packages/sinter-markdown/sinter/index.js') as unknown as { parse: (s: string) => unknown };
    for (const body of ['# Title\n\nSome *text*, `code` and [a link](https://example.com).\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n', '', 'plain']) {
      const out = JSON.parse(mod.compute(0, [{ article: { body } }])!);
      expect(mod.compute(0, [{ article: { body } }], true)).toBe(mod.compute(0, [{ article: { body } }]));
      expect(out.k).toBe(callKey([body]));
      expect(out.v).toEqual(JSON.parse(JSON.stringify(md.parse(body))));
    }
  } finally { rmSync(app, { recursive: true, force: true }); }
}, 120_000);

// the Rust and .NET layers test against a copy of the worker: the copies are the build's own text
test('the server layers\' worker fixtures are the worker the build writes', () => {
  for (const copy of ['packages/sinter-axum/tests/fixtures/sinter-compute-worker.mjs', 'packages/sinter-aspnetcore/test/Sinter.AspNetCore.Tests/compute/sinter-compute-worker.mjs']) {
    expect(readFileSync(resolve(__dirname, '../..', copy), 'utf8'), copy).toBe(COMPUTE_WORKER);
  }
});
