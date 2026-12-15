// @vitest-environment node
// A lazy script that reads a chunk the pages share (lean back end, vite.ts lazyScripts): it is built for each page that
// can load it, over what that page's script holds, and the pages whose builds come out the same share one file. Each
// page loads that file under a name of its own (the file and `#` the page's tag), so the loader keeps one instance per
// page, as when each page had a file of its own: after a swap the next page runs it over its own script's instance of
// the shared chunk, and a page swapped back to finds the instance it made the first time. Two pages share such a
// library; a third holds none of it. Checked on a real build and in Chromium: one file on disk, fetched once, and each
// page's own instance after swaps a -> b, b -> a and a -> b -> a (a page's script is evaluated once per document, §8zp:
// a page swapped back to holds the chunk instance its library instance was bound to).
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview, type PreviewServer } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-lazy-one-'));
const out = join(root, 'dist'), outNomin = join(root, 'dist-nomin');
afterAll(() => rmSync(root, { recursive: true, force: true }));
const put = (f: string, s: string) => { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); };
const LIB = 'LAZY_' + 'LIB_BODY', Y = 'LAZY_' + 'Y_BODY', X = 'LAZY_' + 'X_BODY';

beforeAll(async () => {
  // the chunk pages a and b share (not every page: c has none of it), with state of its own
  put('src/lib/store.ts', `export const store = { n: 0 };\nexport const bump = () => ++store.n;\n`);
  // the lazy library: reads the shared chunk
  put('src/lib/lazy.ts', `import { bump } from './store.ts';\nexport const run = () => '${LIB}:' + bump();\n`);
  // two lazy siblings: y reads the shared chunk and is an instance of its own; x reads y (loaded first)
  put('src/lib/y.ts', `import { store } from './store.ts';\nexport const y = { id: '${Y}' + Math.random(), store };\n`);
  put('src/lib/x.ts', `import { store } from './store.ts';\nimport { y } from './y.ts';\nexport const x = () => ['${X}', y.id, y.store === store];\n`);
  // each page's own module: the shared chunk, and the library loaded when asked
  // (its functions go on the window each time its page is shown: the module itself is evaluated once per document,
  // as a module is, so the page shown last before a swap back would otherwise have left its own there)
  for (const p of ['a', 'b']) put(`src/main/${p}.ts`, `import { store } from '../lib/store.ts';
const w = window as any;
const fns = {
  page: '${p}',
  n: () => store.n,
  run: async () => (await import('../lib/lazy.ts')).run(),
  loadY: async () => (await import('../lib/y.ts')).y.id,
  runX: async () => (await import('../lib/x.ts')).x(),
  fx: async () => { await import('../lib/fx.ts'); return store.fx; },
};
const shown = () => { if (document.title == '${p}') Object.assign(w, fns); };
shown();
document.addEventListener('sn-page', shown);
`);
  // a lazy chunk without exports, run for its effect on the shared chunk
  put('src/lib/fx.ts', `import { store } from './store.ts';\n(store as any).fx = ((store as any).fx ?? 0) + 1;\n`);
  put('src/main/c.ts', `const shown = () => { if (document.title == 'c') (window as any).page = 'c'; };\nshown();\ndocument.addEventListener('sn-page', shown);\n`);
  const page = (p: string) => `<!doctype html><html><head><meta charset="utf-8"><title>${p}</title><script type="module" src="/src/main/${p}.ts"></script></head>
<body><main data-sn-state="{ n: 0 }"><button id="inc" data-sn-on-click="n++" data-sn-text="'${p} ' + n"></button>
<a id="a" href="/">a</a> <a id="b" href="/b/">b</a> <a id="c" href="/c/">c</a></main></body></html>\n`;
  put('index.html', page('a'));
  put('b.html', page('b'));
  put('c.html', page('c'));
  const input = { index: join(root, 'index.html'), b: join(root, 'b.html'), c: join(root, 'c.html') };
  await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ swap: true, typecheck: false } as never)], build: { outDir: out, emptyOutDir: true, rollupOptions: { input } } });
  // (and once without minifying: rolldown's own spacing around the global)
  process.env.LEAN_NOMIN = '1';
  try {
    await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ swap: true, typecheck: false } as never)], build: { outDir: outNomin, emptyOutDir: true, minify: false, rollupOptions: { input } } });
  } finally { delete process.env.LEAN_NOMIN; }
}, 180_000);

const assets = () => readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.js'));
const read = (f: string) => readFileSync(join(out, 'assets', f), 'utf8');
const pageScript = (h: string) => /<script src="\/assets\/([^"]+)"[^>]*data-sn-page>/.exec(readFileSync(join(out, h), 'utf8'))![1]!;

test('the library both pages load is one file, which names no page; each page loads it under its own tag', () => {
  const lib = assets().filter((f) => read(f).includes(LIB));
  expect(lib).toHaveLength(1);
  // (it reads the shared chunk from the global the page's script puts it on; its own global names no page)
  expect(read(lib[0]!)).toMatch(/__snc_\w+/);
  // (its tag, its URL's fragment, ends the names it reads and writes: no global of its own that another page's load sets)
  expect(read(lib[0]!)).toContain('currentScript');
  expect(read(lib[0]!)).not.toMatch(/(^|[^.\w"'`])__snl_\w+\s*=/);
  const tags = ['index.html', 'b/index.html'].map((h) => new RegExp(lib[0]!.replace(/[.-]/g, '\\$&') + '#(\\w+)').exec(read(pageScript(h)))?.[1]);
  expect(tags[0]).toBeDefined();
  expect(tags[1]).toBeDefined();
  expect(tags[0]).not.toBe(tags[1]);
  expect(read(pageScript('c/index.html'))).not.toContain(lib[0]);
});

test.skipIf(!chromium)('in Chromium: each page runs the one file once, over its own script, after swaps both ways and back', async () => {
  let server: PreviewServer | null = null;
  const browser = await chromium!.launch();
  try {
    server = await preview({ root, logLevel: 'silent', build: { outDir: out }, preview: { port: 0 } });
    const base = server.resolvedUrls!.local[0]!.replace(/\/$/, '');
    const lib = assets().find((f) => read(f).includes(LIB))!;
    const p = await browser.newPage();
    const errors: string[] = [], fetched: string[] = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => m.type() == 'error' && errors.push(m.text()));
    p.on('response', (r) => { if (r.url().includes('/assets/' + lib)) fetched.push(r.status() + ' ' + r.url()); });
    await p.goto(base + '/');
    await p.waitForFunction(() => typeof (window as any).run == 'function');
    await p.evaluate(() => { (window as any).__mark = 1; });
    /** the library's calls on the page shown: what it counts (its instance's shared chunk), and what the page's own code reads */
    const calls = async (pg: string, counts: number[], own: number) => {
      expect(await p.evaluate(() => (window as any).page)).toBe(pg);
      for (const c of counts) expect(await p.evaluate(() => (window as any).run())).toBe(`${LIB}:${c}`);
      expect(await p.evaluate(() => (window as any).n())).toBe(own);
      await p.click('#inc');
      await p.waitForFunction((t) => document.querySelector('#inc')?.textContent == t, `${pg} 1`);
    };
    const swap = async (to: string, path: string) => {
      await p.click('#' + to);
      await p.waitForURL(base + path);
      await p.waitForFunction((pg) => (window as any).page == pg && document.title == pg, to);
      // (a swap: the document stayed)
      expect(await p.evaluate(() => (window as any).__mark)).toBe(1);
    };
    // a: its instance over a's script
    await calls('a', [1, 2], 2);
    // a -> b: b's own instance, over b's script (not a's: that would count on from 2, and b's own code would read 0)
    await swap('b', '/b/');
    await calls('b', [1], 1);
    // b -> a: a's script is not evaluated again (once per document, §8zp): the library is the instance a made, over the
    // shared chunk a's own code still reads (both count on from 2)
    await swap('a', '/');
    await calls('a', [3], 3);
    // a -> b -> a -> b: b's instance again, over b's chunk
    await swap('b', '/b/');
    await calls('b', [2], 2);
    // through a page without it
    await swap('c', '/c/');
    await swap('a', '/');
    await calls('a', [4], 4);
    // one file, downloaded once (the tag is not sent): a request per page that runs it, none on a page's later visits
    // (the second is the preview server's revalidation, which sends no long cache lifetime)
    expect(fetched).toEqual([`200 ${base}/assets/${lib}`, `304 ${base}/assets/${lib}`]);
    expect(errors).toEqual([]);
    await p.close();
  } finally {
    await browser.close();
    if (server) await new Promise<void>((r) => server!.httpServer.close(() => r()));
  }
}, 90_000);

test.skipIf(!chromium)('in Chromium: a -> b -> a, then a loads the library for the first time: it is bound to the chunk a\'s script holds', async () => {
  let server: PreviewServer | null = null;
  const browser = await chromium!.launch();
  try {
    server = await preview({ root, logLevel: 'silent', build: { outDir: out }, preview: { port: 0 } });
    const base = server.resolvedUrls!.local[0]!.replace(/\/$/, '');
    const p = await browser.newPage();
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => m.type() == 'error' && errors.push(m.text()));
    await p.goto(base + '/');
    await p.waitForFunction(() => typeof (window as any).run == 'function');
    await p.evaluate(() => { (window as any).__mark = 1; (window as any).aRun = (window as any).run; });
    for (const [to, path] of [['b', '/b/'], ['a', '/']] as const) {
      await p.click('#' + to);
      await p.waitForURL(base + path);
      await p.waitForFunction((pg) => (window as any).page == pg && document.title == pg, to);
    }
    expect(await p.evaluate(() => (window as any).__mark)).toBe(1);
    // a's module was not evaluated again: the functions it set at the load are the ones on the window
    expect(await p.evaluate(() => (window as any).run === (window as any).aRun)).toBe(true);
    // the library, loaded now, counts on a's chunk, the one a's own code reads
    expect(await p.evaluate(() => (window as any).run())).toBe(`${LIB}:1`);
    expect(await p.evaluate(() => (window as any).n())).toBe(1);
    expect(await p.evaluate(() => (window as any).run())).toBe(`${LIB}:2`);
    expect(await p.evaluate(() => (window as any).n())).toBe(2);
    expect(errors).toEqual([]);
    await p.close();
  } finally {
    await browser.close();
    if (server) await new Promise<void>((r) => server!.httpServer.close(() => r()));
  }
}, 90_000);

test.skipIf(!chromium)('in Chromium: a load another page asked for that arrives after a swap leaves the next page\'s instances as they are', async () => {
  let server: PreviewServer | null = null;
  const browser = await chromium!.launch();
  try {
    server = await preview({ root, logLevel: 'silent', build: { outDir: out }, preview: { port: 0 } });
    const base = server.resolvedUrls!.local[0]!.replace(/\/$/, '');
    const file = (mark: string) => assets().find((f) => read(f).includes(mark))!;
    const y = file(Y), x = file(X);
    const p = await browser.newPage();
    const errors: string[] = [], order: string[] = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => m.type() == 'error' && errors.push(m.text()));
    // a's request for y held until b has asked for x (which loads y first). (Chromium serves b's y from a's request
    // while it is out: both scripts run when it arrives, a's first)
    let release!: () => void;
    const held = new Promise<void>((ok) => { release = ok; });
    await p.route(`${base}/assets/${y}`, async (r) => { order.push('y'); await held; await r.continue(); });
    await p.route(`${base}/assets/${x}`, async (r) => { order.push('x'); await r.continue(); });
    await p.goto(base + '/');
    await p.waitForFunction(() => typeof (window as any).loadY == 'function');
    await p.evaluate(() => { (window as any).__mark = 1; (window as any).aY = (window as any).loadY(); });
    await p.waitForFunction(() => document.querySelectorAll('script[src*="#"]').length > 0);
    await p.click('#b');
    await p.waitForURL(base + '/b/');
    await p.waitForFunction(() => (window as any).page == 'b');
    expect(await p.evaluate(() => (window as any).__mark)).toBe(1);
    const bX = p.evaluate(() => (window as any).runX());
    await p.waitForTimeout(300);
    release();
    const [mark, id, same] = await bX;
    const bY = await p.evaluate(() => (window as any).loadY());
    expect(order[0]).toBe('y');
    expect(order.at(-1)).toBe('x');
    // b's x sees b's y, over b's script; a's y is a's
    expect(mark).toBe(X);
    expect(id).toBe(bY);
    expect(same).toBe(true);
    expect(await p.evaluate(() => (window as any).aY)).not.toBe(bY);
    expect(errors).toEqual([]);
    await p.close();
  } finally {
    await browser.close();
    if (server) await new Promise<void>((r) => server!.httpServer.close(() => r()));
  }
}, 90_000);


test.skipIf(!chromium)('in Chromium: a lazy chunk without exports runs once per page, over that page\'s script; a build without minifying works the same', async () => {
  const browser = await chromium!.launch();
  const servers: PreviewServer[] = [];
  try {
    for (const dir of [out, outNomin]) {
      const server = await preview({ root, logLevel: 'silent', build: { outDir: dir }, preview: { port: 0 } });
      servers.push(server);
      const base = server.resolvedUrls!.local[0]!.replace(/\/$/, '');
      const p = await browser.newPage();
      const errors: string[] = [];
      p.on('pageerror', (e) => errors.push(e.message));
      p.on('console', (m) => m.type() == 'error' && errors.push(m.text()));
      await p.goto(base + '/');
      await p.waitForFunction(() => typeof (window as any).fx == 'function');
      // its effect, once, on a's shared chunk; then on b's, after a swap
      expect(await p.evaluate(() => (window as any).fx())).toBe(1);
      expect(await p.evaluate(() => (window as any).fx())).toBe(1);
      expect(await p.evaluate(() => (window as any).run())).toBe(`${LIB}:1`);
      await p.click('#b');
      await p.waitForURL(base + '/b/');
      await p.waitForFunction(() => (window as any).page == 'b');
      expect(await p.evaluate(() => (window as any).fx())).toBe(1);
      expect(await p.evaluate(() => (window as any).run())).toBe(`${LIB}:1`);
      const [mark, id, same] = await p.evaluate(() => (window as any).runX());
      expect([mark, same]).toEqual([X, true]);
      expect(id).toBe(await p.evaluate(() => (window as any).loadY()));
      expect(errors).toEqual([]);
      await p.close();
    }
    // (the build without minifying wrote the same kind of script: its tag ends the names)
    const lib = readdirSync(join(outNomin, 'assets')).find((f) => readFileSync(join(outNomin, 'assets', f), 'utf8').includes(LIB))!;
    expect(readFileSync(join(outNomin, 'assets', lib), 'utf8')).toMatch(/__snT/);
  } finally {
    await browser.close();
    for (const s of servers) await new Promise<void>((r) => s.httpServer.close(() => r()));
  }
}, 90_000);
