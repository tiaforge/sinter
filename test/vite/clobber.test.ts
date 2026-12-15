// @vitest-environment node
// Named access (DOM clobbering): a browser exposes an element with an `id` (and a `<form>`, `<img>`, `<embed>`... with
// a `name`) as a property of `window`. Nothing in the lean runtime's scripts may read such a property as its own
// state: the build's feature flags are constants in every emitted script, and what one script hands to another (the
// early-requests script's responses, the first frame's hand-over, its held link and interactions, the app modules'
// once-per-document marks, the Trusted Types policy, the swap script's load) sits on a Symbol-keyed object. Checked on
// a real build (no `__snNo_` read is left in any script) and in Chromium: pages whose rendered content has elements
// named after all of them, a first-frame page, a page without an early-requests script and a swap between them, work
// as the same pages without those elements; nothing is clicked by itself.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview, type PreviewServer, type Plugin } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';
import { FLAG_NAMES } from '../../src/lean/generate.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-clobber-'));
const out = join(root, 'dist');
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** every flag name the runtime reads (`__snNo_<flag>`), from its sources: each one the build defines */
const FLAGS = [...new Set(readdirSync(join(src, 'lean')).filter((f) => f.endsWith('.ts')).flatMap((f) => [...readFileSync(join(src, 'lean', f), 'utf8').matchAll(/__snNo_(\w+)/g)].map((m) => m[1]!)))];
/** the names the scripts used to read on `window`: elements named after them, in each page's rendered content */
const NAMES = ['__snFFLink', '__snER', '__snFF', '__snHeld', '__snAppC', '__snAppE', '__snTT', '__snswapP', '__snFFDebug', 'trustedTypes'];
const CLOBBER = `<div id="clobber" hidden>
<a id="__snFFLink" href="/x">x</a><a name="__snFFLink" href="/x">x</a><div id="__snER"></div><div id="__snFF"></div>
<form name="__snHeld"><input name="length" value="3"></form><div id="__snAppC"></div><div id="__snAppE"></div><div id="__snTT"></div>
<div id="__snswapP"></div><div id="__snFFDebug"></div>
${FLAGS.map((f, i) => (i % 2 ? `<img name="__snNo_${f}" alt="">` : `<i id="__snNo_${f}"></i>`)).join('')}
</div>`;
const page = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head>${body}</html>\n`;
const FILES: Record<string, string> = {
  // the app's early and config modules: once per document, whatever the page holds
  'src/sinter.early.ts': `const w = window as any; w.earlyRuns = (w.earlyRuns ?? 0) + 1;\n`,
  'src/sinter.config.ts': `const w = window as any; w.configRuns = (w.configRuns ?? 0) + 1;\n`,
  // no data: a first frame; a link the runtime would click if it took the element for one it held
  'index.html': page(`<body data-sn-state="{ n: 0 }"><p id="n" data-sn-text="'n ' + n"></p><button id="inc" data-sn-on-click="n++">+</button>
<div id="branch"><template data-sn-if="n >= 0"><p class="once">once</p></template></div>
<a id="to-req" href="/req/">req</a>${CLOBBER}</body>`),
  // its data requested by its script: no early-requests script, no first frame
  'req.html': page(`<body data-sn-state="{ n: 0 }"><sn-resource name="x" src="/api/x" early="off" type="any"></sn-resource>
<p id="x" data-sn-text="x ? x.a : 'loading'"></p><button id="inc" data-sn-on-click="n++" data-sn-text="'n ' + n"></button>
<div id="branch"><template data-sn-if="n >= 0"><p class="once">once</p></template></div>
<a id="home" href="/">home</a>${CLOBBER}</body>`),
};
const APIS = { api: { base: '', default: true, operations: { 'GET /api/x': {} } } };
/** the API: `/api/x`; what was asked for, and every request for `/x` (the link nothing may click) */
const hits: string[] = [];
const api: Plugin = {
  name: 'api',
  configurePreviewServer(s) {
    s.middlewares.use((req, res, next) => {
      if (req.url == '/x') hits.push('/x');
      if (!req.url?.startsWith('/api/x')) return next();
      hits.push('/api/x');
      res.setHeader('Content-Type', 'application/json');
      res.end('{"a":"data"}');
    });
  },
};

beforeAll(async () => {
  for (const [f, s] of Object.entries(FILES)) { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); }
  const input = { index: join(root, 'index.html'), req: join(root, 'req.html') };
  await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ head: 'async', embed: true, swap: true, typecheck: false, apis: APIS } as never)], build: { outDir: out, emptyOutDir: true, rollupOptions: { input } } });
}, 180_000);

test('the built scripts read no flag at run time, and no hand-over by a name on window', () => {
  // (every flag the runtime reads is one the build defines)
  expect(FLAGS.filter((f) => !FLAG_NAMES.includes(f))).toEqual([]);
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  // (the pages this checks: a first frame on the index, none on the page that requests its data)
  expect(html).toMatch(/sn-ff-c-[\w-]{8}\.js/);
  expect(readFileSync(join(out, 'req/index.html'), 'utf8')).not.toMatch(/-ff-/);
  const js = readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.js'));
  expect(js.length).toBeGreaterThan(4);
  for (const f of js) {
    const code = readFileSync(join(out, 'assets', f), 'utf8');
    expect(code, f).not.toMatch(/__snNo_/);
    for (const n of NAMES.filter((n) => n != 'trustedTypes' && n != '__snFFDebug')) expect(code, f).not.toMatch(new RegExp(n + '\\b'));
  }
});

test.skipIf(!chromium)('in Chromium: elements named after them change nothing: no click by itself, requests, flags, a swap', async () => {
  let server: PreviewServer | null = null;
  const browser = await chromium!.launch();
  try {
    server = await preview({ root, logLevel: 'silent', plugins: [api], build: { outDir: out }, preview: { port: 0 } });
    const base = server.resolvedUrls!.local[0]!.replace(/\/$/, '');
    const open = async (path: string) => {
      const p = await browser.newPage();
      const errors: string[] = [], loads: string[] = [];
      p.on('pageerror', (e) => errors.push(e.message));
      p.on('console', (m) => m.type() == 'error' && errors.push(m.text()));
      p.on('load', () => loads.push(p.url()));
      // (the page's script once the body is parsed: what it reads on `window` then finds the elements)
      await p.route(/\/assets\/(index|req)-c-[\w-]+\.js$/, async (r) => { await new Promise((ok) => setTimeout(ok, 300)); await r.continue(); });
      hits.length = 0;
      await p.goto(base + path);
      // (each name finds an element: what this checks would otherwise be nothing)
      expect(await p.evaluate((ns) => ns.filter((n) => !((window as any)[n] instanceof Element || (window as any)[n] instanceof HTMLCollection)), NAMES.filter((n) => n != 'trustedTypes'))).toEqual([]);
      return { p, errors, loads };
    };
    const text = (p: any, sel: string, want: string) => p.waitForFunction(([s, w]: string[]) => document.querySelector(s!)?.textContent === w, [sel, want], { timeout: 4000 });
    /** its button counts (`n`: where the count shows), its branch is drawn once, the app's modules ran once */
    const works = async (p: any, n: string) => {
      await p.click('#inc');
      await text(p, n, 'n 1');
      expect(await p.evaluate(() => document.querySelectorAll('#branch .once').length)).toBe(1);
      expect(await p.evaluate(() => [(window as any).earlyRuns, (window as any).configRuns])).toEqual([1, 1]);
    };

    // (a) the first-frame page: the held link is not the element named `__snFFLink`, nothing is clicked
    {
      const { p, errors } = await open('/');
      await p.waitForTimeout(500);
      expect(p.url()).toBe(base + '/');
      await works(p, '#n');
      expect(hits).toEqual([]);
      expect(errors).toEqual([]);
      // (c) a swap into the page that requests its data, and back
      await p.evaluate(() => { (window as any).__mark = 1; });
      await p.click('#to-req');
      await p.waitForURL(base + '/req/');
      await text(p, '#x', 'data');
      expect(await p.evaluate(() => (window as any).__mark)).toBe(1);
      await p.click('#inc');
      await text(p, '#inc', 'n 1');
      await p.click('#home');
      await p.waitForURL(base + '/');
      await p.click('#inc');
      await text(p, '#n', 'n 1');
      expect(await p.evaluate(() => (window as any).__mark)).toBe(1);
      expect(await p.evaluate(() => [(window as any).earlyRuns, (window as any).configRuns])).toEqual([1, 1]);
      expect(hits.filter((h) => h == '/x')).toEqual([]);
      expect(errors).toEqual([]);
      await p.close();
    }
    // (b) the page without an early-requests script: its request is sent and its data shown
    {
      const { p, errors } = await open('/req/');
      await text(p, '#x', 'data');
      expect(hits).toEqual(['/api/x']);
      await works(p, '#inc');
      expect(errors).toEqual([]);
      await p.close();
    }
  } finally {
    await browser.close();
    if (server) await new Promise<void>((r) => server!.httpServer.close(() => r()));
  }
}, 60_000);
