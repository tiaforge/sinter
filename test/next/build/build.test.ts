// @vitest-environment node
// The next back end's Vite build and dev server (task 1.13; docs/proposals/next-backend.md §2.2 as amended after S7):
// a fixture app built with `sinter({ backend: 'next' })`, its first render delivered at the end of <body> inline or as
// one classic script preloaded from <head>, served and opened in Chromium; the same app on the dev server; the runtime
// modules with top-level hooks survive tree shaking (package.json `sideEffects`); `@tiaforge-ui/sinter` is rt/api.ts.
import { createServer as httpServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { build, createServer } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import sinter from '../../../src/vite.js';
import { rtSideEffects } from '../../../src/next/build/plugin.js';
import { chromium } from '../../browser.js';

const repo = resolve(__dirname, '../../..');
const dir = mkdtempSync(join(tmpdir(), 'sinter-next-build-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

const ITEMS = [{ id: 1, name: 'first' }, { id: 2, name: 'second' }];
const page = (head: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"><title>t</title>${head}</head><body>\n${body}\n</body></html>\n`;
const BODY = `<main data-sn-state="{ name: 'Ada', xs: [{ id: 1, t: 'a' }, { id: 2, t: 'b' }] }"><button data-sn-on-click="name = 'Grace'; xs = []">w</button>
<p id="hello" data-sn-text="'Hello, ' + name"></p>
<ul id="state"><template data-sn-for="x in xs" data-sn-key="x.id"><li data-sn-text="x.t"></li></template></ul></main>`;
const RES = '<sn-resource name="items" src="/api/items" key="id"></sn-resource><ul id="res"><template data-sn-for="it in items"><li data-sn-text="it.name"></li></template></ul>';


/** A fixture app: the page, its stylesheet, its config module (which imports the app-facing API and records the state of the document as it runs). */
function app(name: string, config = "import { configure } from '@tiaforge-ui/sinter';\nconfigure({ origins: [] });\nwindow.__ran = document.readyState;\n"): string {
  const root = join(dir, name);
  const put = (f: string, s: string) => { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); };
  put('index.html', page('<link rel="stylesheet" href="/src/app.css">', BODY + RES));
  put('src/app.css', 'p { color: rgb(1, 2, 3) }');
  put('src/sinter.config.js', config);
  return root;
}

/** A static server for `out`, and the API's items. */
async function serve(out: string): Promise<{ url: string; close(): void }> {
  const server: Server = httpServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    if (path === '/api/items') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(ITEMS)); return; }
    const file = join(out, path.endsWith('/') ? path + 'index.html' : path);
    if (!existsSync(file)) { res.statusCode = 404; res.end(''); return; }
    res.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' }[extname(file)] ?? 'application/octet-stream');
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => server.close() };
}

/** The page open in Chromium: what it shows once rendered, what it showed at DOMContentLoaded, and its errors. */
async function open(url: string) {
  const browser = await chromium!.launch();
  try {
    const p = await browser.newPage();
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    // the rows the first render painted, as the parser finished (a first render that runs before the first paint has them)
    await p.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { (window as any).__dcl = document.querySelectorAll('#state li').length; }));
    await p.goto(url);
    await p.waitForFunction((n) => document.querySelectorAll('#res li').length === n, ITEMS.length, { timeout: 10_000 });
    return {
      hello: await p.textContent('#hello'),
      state: await p.$$eval('#state li', (l) => l.map((x) => x.textContent)),
      res: await p.$$eval('#res li', (l) => l.map((x) => x.textContent)),
      ran: await p.evaluate(() => (window as any).__ran),
      dcl: await p.evaluate(() => (window as any).__dcl),
      color: await p.$eval('#hello', (e) => getComputedStyle(e).color),
      errors,
    };
  } finally {
    await browser.close();
  }
}

const shown = { hello: 'Hello, Ada', state: ['a', 'b'], res: ITEMS.map((x) => x.name), color: 'rgb(1, 2, 3)', errors: [] };

describe.skipIf(!chromium)('a fixture app on the next back end', () => {
  const built: Record<string, { out: string; html: string; files: string[] }> = {};
  beforeAll(async () => {
    for (const render of ['inline', 'file'] as const) {
      const root = app(render), out = join(dir, `${render}-out`);
      await build({ root, logLevel: 'silent', plugins: [sinter({ backend: 'next', next: { render }, typecheck: false })], build: { outDir: out, emptyOutDir: true, sourcemap: 'hidden' } });
      built[render] = { out, html: readFileSync(join(out, 'index.html'), 'utf8'), files: [] };
    }
  }, 60_000);

  test('inline: one inline script at the end of the body, no other script, the stylesheet linked', () => {
    const { html } = built.inline!;
    expect(html).not.toMatch(/<script[^>]*\ssrc=/);
    expect(html).not.toMatch(/<script type="module"/);
    expect(html).toMatch(/<link rel="stylesheet"[^>]*href="\/assets\/index-[\w-]+\.css">/);
    expect([...html.matchAll(/<script>/g)]).toHaveLength(1);
    expect(html).toMatch(/<script>\(function\(\)\{[\s\S]*\}\)\(\);<\/script>\n<\/body>/);
    // no head-script mark of main's compiler left
    expect(html).not.toMatch(/sn-head-/);
  });

  test('file: a classic blocking script at the end of the body, preloaded from the head, with its source map', () => {
    const { html, out } = built.file!;
    const src = /<script src="(\/assets\/index-[\w-]+\.js)"><\/script>\n<\/body>/.exec(html)?.[1];
    expect(src).toBeDefined();
    expect(html.slice(0, html.indexOf('</head>'))).toContain(`<link rel="preload" as="script" href="${src}">`);
    expect(html).not.toMatch(/<script type="module"/);
    const code = readFileSync(join(out, src!), 'utf8');
    expect(code).not.toMatch(/sourceMappingURL/);
    const map = JSON.parse(readFileSync(join(out, `${src}.map`), 'utf8')) as { sources: string[] };
    const sources = map.sources.map((s) => resolve(join(out, 'assets'), s).replace(repo + '/', ''));
    // the page's code, the app's config, the runtime's modules: nothing of main's runtime (one renderer)
    expect(sources.some((s) => s.endsWith('sinter-page.html.js'))).toBe(true);
    expect(sources.some((s) => s.endsWith('src/sinter.config.js'))).toBe(true);
    expect(sources).toContain('src/next/rt/core.ts');
    expect(sources).toContain('src/next/rt/api.ts');
    expect(sources.filter((s) => s.startsWith('src/') && !s.startsWith('src/next/rt/') && !s.startsWith('src/shared/'))).toEqual([]);
  });

  for (const render of ['inline', 'file'] as const) {
    test(`${render}: served, rendered before DOMContentLoaded, while the document loads`, async () => {
      const s = await serve(built[render]!.out);
      try {
        const r = await open(s.url + '/');
        expect(r).toMatchObject(shown);
        // the config module ran as the parser reached the end of the body, and the rows were there when it finished
        expect(r.ran).toBe('loading');
        expect(r.dcl).toBe(2);
      } finally { s.close(); }
    }, 30_000);
  }

  test('dev: the page, its runtime from src/next/rt, its config through the app-facing API', async () => {
    const root = app('dev');
    // the API, as the built app's server answers it (before Vite's own middlewares)
    const api = { name: 'api', configureServer: (s: { middlewares: { use(f: (req: { url?: string }, res: { setHeader(k: string, v: string): void; end(b: string): void }, next: () => void) => void): void } }) => {
      s.middlewares.use((req, res, next) => { if (req.url === '/api/items') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(ITEMS)); } else next(); });
    } };
    const server = await createServer({ root, logLevel: 'silent', plugins: [api, sinter({ backend: 'next', typecheck: false })], server: { port: 0, hmr: false, ws: false } });
    await server.listen();
    try {
      const url = `http://localhost:${(server.httpServer!.address() as { port: number }).port}`;
      const r = await open(url + '/');
      expect({ ...r, errors: r.errors.filter((e) => !/WebSocket|\[vite\]|send error/i.test(e)) }).toMatchObject(shown);
      // the page's module (compiled with its page): the app's config first, the runtime from its sources
      const mod = await (await fetch(`${url}/@sinter/index.html.js`)).text();
      expect(mod).toMatch(/^import "\/src\/sinter\.config\.js";/);
      expect(mod).toMatch(/from "\/@fs\/[^"]*\/next\/rt\/core\.ts"/);
    } finally {
      await server.close();
    }
  }, 30_000);
});

describe('runtime modules with top-level hooks (package.json sideEffects)', () => {
  test('the list: handover, the token, its issuing response, one request per URL, the cache, the failure report, the API\'s writes', () => {
    expect([...rtSideEffects()].sort()).toEqual(['api-writes', 'fail', 'handover', 'req-dedupe', 'req-token', 'req-token-issue', 'res-cache']);
    const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
    for (const f of pkg.sideEffects) expect(existsSync(join(repo, f.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts'))), f).toBe(true);
    expect(pkg.exports['./next/*']).toBe('./dist/next/rt/*.js');
  });

  test('handover survives tree shaking; a side-effect-free module imported for nothing is dropped', async () => {
    const root = app('effects', "import '@tiaforge-ui/sinter/next/handover';\nimport '@tiaforge-ui/sinter/next/url';\nwindow.__ran = document.readyState;\n");
    const out = join(dir, 'effects-out');
    await build({ root, logLevel: 'silent', plugins: [sinter({ backend: 'next', typecheck: false })], build: { outDir: out, emptyOutDir: true } });
    const script = /<script>([\s\S]*)<\/script>\s*<\/body>/.exec(readFileSync(join(out, 'index.html'), 'utf8'))?.[1] ?? '';
    // handover's top-level code: the map the inline early script leaves, and its sweep at `load`
    expect(script).toContain('sinter.er');
    // url.ts's `popstate` listener is in a function only the page would call
    expect(script).not.toContain('popstate');
  }, 30_000);
});

// task 1.12: a page whose rest module (handlers, a closed branch) pays for itself is split: the first-render script
// requests the rest file at low priority
describe.skipIf(!chromium)('the split in a build', () => {
  // handlers and a closed branch, enough of them for a rest module over SPLIT_MIN
  const many = Array.from({ length: 40 }, (_, i) => `<button id="b${i}" data-sn-on-click="n = n * ${i + 3} % ${997 + i * 13} + ${i * 7}; log = log + '${(i * 7919).toString(36)}'">${i}</button>`).join('\n');
  const closed = Array.from({ length: 30 }, (_, i) => `<li data-sn-text="'${(i * 104729).toString(36)}-' + n * ${i + 1}"></li>`).join('');
  const SPLIT_BODY = `<main data-sn-state="{ n: 1, log: '', open: false }">${many}<button id="t" data-sn-on-click="open = !open">t</button>
<p id="n" data-sn-text="n"></p><template data-sn-if="open"><ul id="closed">${closed}</ul></template></main>`;

  test('the rest file: built, requested at low priority after the first render; a click before it is replayed', async () => {
    const root = app('split'), out = join(dir, 'split-out');
    writeFileSync(join(root, 'index.html'), page('', SPLIT_BODY));
    await build({ root, logLevel: 'silent', plugins: [sinter({ backend: 'next', typecheck: false })], build: { outDir: out, emptyOutDir: true } });
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    const first = /<script>([\s\S]*)<\/script>\s*<\/body>/.exec(html)?.[1] ?? '';
    const rest = /[`"'](\/assets\/index-rest-[\w-]+\.js)[`"']/.exec(first)?.[1];
    expect(rest).toBeDefined();
    const restCode = readFileSync(join(out, rest!), 'utf8');
    // the closed branch's HTML and the handler code are the rest file's, not the first script's
    expect(first).not.toContain((29 * 104729).toString(36));
    expect(restCode).toContain((29 * 104729).toString(36));
    expect(first).not.toContain((39 * 7919).toString(36));
    // the rest file reads the first script's runtime through `sn$` (one runtime), and calls sn$.r
    expect(restCode).toMatch(/sn\$/);
    const s = await serve(out);
    const browser = await chromium!.launch();
    try {
      const p = await browser.newPage();
      const errors: string[] = [];
      p.on('pageerror', (e) => errors.push(String(e)));
      // the rest file held until the test lets it through: a click before it is queued
      let go!: () => void;
      const held = new Promise<void>((r) => { go = r; });
      await p.route('**/assets/index-rest-*', async (r) => { await held; await r.continue(); });
      const asked = p.waitForRequest((r) => r.url().includes('-rest-'));
      // (the load event waits for the held script)
      await p.goto(s.url + '/', { waitUntil: 'domcontentloaded' });
      const req = await asked;
      expect(await p.textContent('#n')).toBe('1');
      await p.click('#b0');
      await p.click('#t');
      expect(await p.textContent('#n')).toBe('1');
      go();
      await p.waitForFunction(() => document.querySelector('#n')!.textContent === '3', null, { timeout: 10_000 });
      await p.waitForSelector('#closed li');
      expect(await p.$$eval('#closed li', (l) => l.length)).toBe(30);
      expect(req.url()).toContain(rest!);
      expect(await p.$eval('script[src*="-rest-"]', (e) => (e as HTMLScriptElement).fetchPriority)).toBe('low');
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
      s.close();
    }
  }, 60_000);
});

// CONTRACT.md "Draw pass" 7: with draw modules (SINTER_NEXT_DRAW=1), a page whose first frame waits for data (`items`:
// over HTTP, not embedded) gets its first-render file preloaded after the stylesheet, and still runs it only from
// the draw script (no script in the body); under `firstPaint: false` no page gets a draw module (the parsed HTML is
// its first frame), so it keeps its async first render, which requests the data at once.
describe.skipIf(!chromium)('draw modules: the first-render file preloaded when the first frame waits for data; none under firstPaint: false', () => {
  const built: Record<string, { out: string; html: string }> = {};
  beforeAll(async () => {
    const env = process.env.SINTER_NEXT_DRAW;
    process.env.SINTER_NEXT_DRAW = '1';
    try {
      for (const fp of [true, false]) {
        const name = fp ? 'draw' : 'draw-async', root = app(name), out = join(dir, `${name}-out`);
        await build({ root, logLevel: 'silent', plugins: [sinter({ backend: 'next', next: { render: 'inline' }, typecheck: false, firstPaint: fp })], build: { outDir: out, emptyOutDir: true } });
        built[name] = { out, html: readFileSync(join(out, 'index.html'), 'utf8') };
      }
    } finally { if (env === undefined) delete process.env.SINTER_NEXT_DRAW; else process.env.SINTER_NEXT_DRAW = env; }
  }, 60_000);

  test('a draw script in <head>, the first-render file preloaded after the stylesheet, no script in the body; served, it renders', async () => {
    const { html, out } = built.draw!;
    const head = html.slice(0, html.indexOf('</head>'));
    const draw = /<script async blocking="render" src="(\/assets\/index-draw-[\w-]{8}\.js)"><\/script>/.exec(head)?.[1];
    expect(draw).toBeDefined();
    const first = /<link rel="preload" as="script" href="(\/assets\/index-[\w-]+\.js)">\s*$/.exec(head)?.[1];
    expect(first).toBeDefined();
    expect(head.indexOf('rel="stylesheet"')).toBeLessThan(head.indexOf('rel="preload" as="script"'));
    expect(readFileSync(join(out, draw!), 'utf8')).toContain(JSON.stringify(first));
    expect(html.slice(html.indexOf('<body'))).not.toMatch(/<script/);
    const s = await serve(out);
    try {
      const r = await open(s.url + '/');
      expect(r).toMatchObject({ hello: 'Hello, Ada', res: ITEMS.map((x) => x.name), errors: [] });
    } finally { s.close(); }
  }, 30_000);

  test('firstPaint: false: no draw script; the async first render at the end of the body', () => {
    const { html } = built['draw-async']!;
    expect(html).not.toMatch(/-draw-/);
    expect(html).not.toMatch(/blocking="render"/);
    expect(html).toMatch(/<script type="module" async>\(function\(\)\{[\s\S]*\}\)\(\);<\/script>\n<\/body>/);
  });
});
