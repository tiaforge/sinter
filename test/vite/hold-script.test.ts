// @vitest-environment node
// A build of one page with `head: 'async'`: its runtime is in the page's script, which comes after the markup has
// painted, so a small script in the head (src/lean/hold.ts) holds a click or submit made before then; the runtime takes
// what it held and replays each once its element is bound. If the page's script never comes, what was held goes on as
// the browser would have done it at `load`. A page with no such handler has no hold script; with a blocking head the
// page's one script holds them itself. (The pages request data for their first render, so the build gives them no
// first frame, which has a hold of its own.) Runs in Chromium on a real build, the page's script held back.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview, type PreviewServer, type Plugin } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-hold-script-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** the API the pages read */
const api: Plugin = {
  name: 'api',
  configurePreviewServer(s) {
    s.middlewares.use((req, res, next) => {
      if (!req.url?.startsWith('/api/tasks')) return next();
      res.setHeader('Content-Type', 'application/json');
      res.end('[{"id":1,"title":"one"}]');
    });
  },
};

const page = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>
<div data-sn-state="{ n: 0, subs: 0, name: '', who: 'me' }"><sn-resource name="tasks" src="/api/tasks?of={who}" type="any"></sn-resource><p id="tasks" data-sn-text="'tasks ' + (tasks ? tasks.length : '-')"></p>
<p id="n" data-sn-text="'n ' + n"></p><button id="inc" data-sn-on-click="n++"><span id="inner">+</span></button>
<p id="subs" data-sn-text="'subs ' + subs"></p>
<form id="f" data-sn-on-submit="$event.preventDefault(); subs++"><button id="go">Go</button></form>
<input id="name" data-sn-model="name"><p id="echo" data-sn-text="'name ' + name"></p>
<a id="away" href="/other/">away</a>
</div></body></html>`;
const quiet = `<!doctype html><html><head><meta charset="utf-8"><title>q</title></head><body>
<div data-sn-state="{ name: '', who: 'me' }"><sn-resource name="tasks" src="/api/tasks?of={who}" type="any"></sn-resource><p id="tasks" data-sn-text="'tasks ' + (tasks ? tasks.length : '-')"></p><input id="name" data-sn-model="name"><p id="echo" data-sn-text="'name ' + name"></p></div></body></html>`;
// a submit handler and no click handler in the markup (a click handler in a row only, as the weather example has):
// the page's flag `eclick` is off, and only a submit is held
const submits = `<!doctype html><html><head><meta charset="utf-8"><title>s</title></head><body>
<div data-sn-state="{ subs: 0, rows: [1], who: 'me' }"><sn-resource name="tasks" src="/api/tasks?of={who}" type="any"></sn-resource><p id="tasks" data-sn-text="'tasks ' + (tasks ? tasks.length : '-')"></p>
<p id="subs" data-sn-text="'subs ' + subs"></p>
<form id="f" data-sn-on-submit="$event.preventDefault(); subs++"><button id="go">Go</button></form>
<ul><template data-sn-for="r in rows"><li><button class="row" data-sn-on-click="subs = subs + 10">row</button></li></template></ul>
<a id="away" href="/other/">away</a>
</div></body></html>`;
const other = `<!doctype html><html><head><meta charset="utf-8"><title>o</title></head><body><h1 id="other">other</h1></body></html>`;

const make = async (dir: string, html: string, head: 'async' | 'block') => {
  const at = join(root, dir), out = join(at, 'dist');
  mkdirSync(join(at, 'other'), { recursive: true });
  writeFileSync(join(at, 'index.html'), html);
  writeFileSync(join(at, 'other/index.html'), other);
  await build({ root: at, logLevel: 'silent', plugins: [sinter({ head })], resolve: { alias }, build: { outDir: out, emptyOutDir: true, rollupOptions: { input: { index: join(at, 'index.html'), other: join(at, 'other/index.html') } } } });
  return { out, html: readFileSync(join(out, 'index.html'), 'utf8'), js: readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.js')) };
};

test('the scripts of a one-page build: a hold script only with `head: \'async\'` and a click or submit handler', async () => {
  const a = await make('a', page, 'async');
  // the hold script, holding the parser, then the page's one script; no runtime script of its own
  expect(a.html).toMatch(/<script src="\/assets\/sn-hold-c-[\w-]{8}\.js" data-sn-hold><\/script><script src="\/assets\/index-c-[\w-]{8}\.js" async fetchpriority="high" data-sn-page><\/script>/);
  expect(a.js.map((f) => f.replace(/-[\w-]{8}\.js$/, '')).sort()).toEqual(['index-c', 'sn-hold-c']);
  const hold = readFileSync(join(a.out, 'assets', a.js.find((f) => f.startsWith('sn-hold-c-'))!), 'utf8');
  expect(hold.length).toBeLessThan(800);
  expect(hold).not.toMatch(/\bimport\b|__snrt/);
  // the page's script takes the list over and has no hold of its own: the marks' selector is only in the hold script
  const own = readFileSync(join(a.out, 'assets', a.js.find((f) => f.startsWith('index-c-'))!), 'utf8');
  expect(hold).toContain('[data-sn-click],a[href]');
  expect(own).not.toContain('[data-sn-click],a[href]');
  // a blocking head: the one script runs before the body and holds them itself
  const b = await make('b', page, 'block');
  expect(b.js.map((f) => f.replace(/-[\w-]{8}\.js$/, ''))).toEqual(['index-c']);
  expect(readFileSync(join(b.out, 'assets', b.js[0]!), 'utf8')).toContain('[data-sn-click],a[href]');
  // no click or submit handler in the markup: nothing to hold
  const q = await make('q', quiet, 'async');
  expect(q.js.map((f) => f.replace(/-[\w-]{8}\.js$/, ''))).toEqual(['index-c']);
  expect(q.html).not.toContain('data-sn-hold');
  expect(readFileSync(join(q.out, 'assets', q.js[0]!), 'utf8')).not.toContain('[data-sn-click],a[href]');
});

test('no click handler in the markup (`eclick` off): the hold script and a blocking page\'s own hold hold a submit only', async () => {
  const a = await make('s', submits, 'async');
  const hold = readFileSync(join(a.out, 'assets', a.js.find((f) => f.startsWith('sn-hold-c-'))!), 'utf8');
  expect(hold).toContain('[data-sn-submit]');
  expect(hold).not.toContain('data-sn-click');
  expect(hold).not.toMatch(/[`'"]click[`'"]/);
  const b = await make('sb', submits, 'block');
  const own = readFileSync(join(b.out, 'assets', b.js[0]!), 'utf8');
  expect(own).toContain('[data-sn-submit]');
  expect(own).not.toContain('data-sn-click');
  // (a page with a click handler in its markup keeps both: the first test)
});

test.skipIf(!chromium)('in Chromium, `eclick` off: a submit before the page\'s script is held and replayed once; a link is native', async () => {
  const { out, html } = await make('s2', submits, 'async');
  const script = /<script src="\/assets\/(index-c-[\w-]+\.js)"[^>]*data-sn-page>/.exec(html)![1]!;
  let server: PreviewServer | null = null;
  const browser = await chromium!.launch();
  try {
    server = await preview({ root: join(root, 's2'), logLevel: 'silent', plugins: [api], build: { outDir: out }, preview: { port: 0 } });
    const url = server.resolvedUrls!.local[0]!;
    const text = (tab: any, sel: string, want: string) => tab.waitForFunction(([s, w]: string[]) => document.querySelector(s!)?.textContent === w, [sel, want], { timeout: 3000 });
    for (const how of ['submit', 'link'] as const) {
      const tab = await browser.newPage();
      const errors: string[] = [], navs: string[] = [];
      tab.on('pageerror', (e) => errors.push(e.message));
      tab.on('framenavigated', (f) => f === tab.mainFrame() && navs.push(f.url()));
      let release = () => {};
      const held = new Promise<void>((r) => (release = r));
      await tab.route(`**/assets/${script}`, async (r) => { await held; await r.continue(); });
      await tab.goto(url, { waitUntil: 'commit' });
      await tab.waitForSelector('#away');
      if (how == 'link') {
        await Promise.all([tab.waitForURL(url + 'other/', { timeout: 3000 }), tab.click('#away')]);
        release();
      } else {
        await tab.click('#go');
        await tab.waitForTimeout(150);
        expect(navs).toEqual([url]);
        release();
        await text(tab, '#subs', 'subs 1');
        await tab.waitForLoadState('load');
        await text(tab, '#tasks', 'tasks 1');
        // the row's click handler, after the page's script: runs once
        await tab.click('.row');
        await text(tab, '#subs', 'subs 11');
        await tab.waitForTimeout(150);
        expect([await tab.textContent('#subs'), navs]).toEqual(['subs 11', [url]]);
      }
      expect(errors).toEqual([]);
      await tab.close();
    }
  } finally {
    await browser.close();
    if (server) await new Promise<void>((r) => server!.httpServer.close(() => r()));
  }
}, 90_000);

test.skipIf(!chromium)('in Chromium: held before the page\'s script and replayed once; native where there is no handler, and when the script never comes', async () => {
  const { out, html } = await make('c', page, 'async');
  expect(html).toContain('data-sn-hold');
  const script = /<script src="\/assets\/(index-c-[\w-]+\.js)"[^>]*data-sn-page>/.exec(html)![1]!;
  let server: PreviewServer | null = null;
  const browser = await chromium!.launch();
  try {
    server = await preview({ root: join(root, 'c'), logLevel: 'silent', plugins: [api], build: { outDir: out }, preview: { port: 0 } });
    const url = server.resolvedUrls!.local[0]!;
    const open = async (how: 'hold' | 'fail' | 'pass') => {
      const tab = await browser.newPage();
      const errors: string[] = [], navs: string[] = [];
      tab.on('pageerror', (e) => errors.push(e.message));
      tab.on('framenavigated', (f) => f === tab.mainFrame() && navs.push(f.url()));
      let release = () => {};
      const held = new Promise<void>((r) => (release = r));
      await tab.route(`**/assets/${script}`, async (r) => { if (how != 'pass') await held; how == 'fail' ? await r.abort() : await r.continue(); });
      return { tab, errors, navs, release };
    };
    const text = (tab: any, sel: string, want: string) => tab.waitForFunction(([s, w]: string[]) => document.querySelector(s!)?.textContent === w, [sel, want], { timeout: 3000 });
    // before the page's script: a click on the button (on its child), a submit, a value typed
    {
      const { tab, errors, navs, release } = await open('hold');
      await tab.goto(url, { waitUntil: 'commit' });
      await tab.waitForSelector('#away');
      await tab.click('#inner');
      await tab.click('#go');
      await tab.fill('#name', 'early');
      await tab.waitForTimeout(150);
      // nothing ran, nothing was submitted by the browser
      expect(await tab.evaluate(() => [document.querySelector('#n')!.textContent, document.querySelector('#subs')!.textContent])).toEqual(['n 0', 'subs 0']);
      expect(navs).toEqual([url]);
      release();
      await text(tab, '#n', 'n 1');
      await text(tab, '#subs', 'subs 1');
      await text(tab, '#echo', 'name early');
      await text(tab, '#tasks', 'tasks 1');
      await tab.waitForLoadState('load');
      await tab.waitForTimeout(150);
      // each once, at the bind and not again at `load`
      expect(await tab.evaluate(() => ['#n', '#subs'].map((s) => document.querySelector(s)!.textContent))).toEqual(['n 1', 'subs 1']);
      expect(navs).toEqual([url]);
      // after the page has loaded: a click and a submit run once, nothing is held any more
      await tab.click('#inc');
      await tab.click('#go');
      await text(tab, '#n', 'n 2');
      await text(tab, '#subs', 'subs 2');
      await tab.waitForTimeout(100);
      expect(await tab.evaluate(() => ['#n', '#subs'].map((s) => document.querySelector(s)!.textContent))).toEqual(['n 2', 'subs 2']);
      expect(errors).toEqual([]);
      await tab.close();
    }
    // a link with no handler, before the page's script: it navigates
    {
      const { tab, errors } = await open('hold');
      await tab.goto(url, { waitUntil: 'commit' });
      await tab.waitForSelector('#away');
      await Promise.all([tab.waitForURL(url + 'other/', { timeout: 3000 }), tab.click('#away')]);
      expect(await tab.textContent('#other')).toBe('other');
      expect(errors).toEqual([]);
      await tab.close();
    }
    // the page's script never comes: at `load` the held submit goes on as the browser's own (the form submits)
    {
      const { tab, navs, release } = await open('fail');
      await tab.goto(url, { waitUntil: 'commit' });
      await tab.waitForSelector('#away');
      await tab.click('#go');
      await tab.waitForTimeout(150);
      expect(navs).toEqual([url]);
      release();
      await tab.waitForURL(url + '?', { timeout: 3000 });
      await tab.close();
    }
    // loaded before any interaction: each click and submit runs once
    {
      const { tab, errors, navs } = await open('pass');
      await tab.goto(url, { waitUntil: 'load' });
      await text(tab, '#n', 'n 0');
      await tab.click('#inner');
      await tab.click('#go');
      await text(tab, '#n', 'n 1');
      await text(tab, '#subs', 'subs 1');
      await tab.waitForTimeout(150);
      expect(await tab.evaluate(() => ['#n', '#subs'].map((s) => document.querySelector(s)!.textContent))).toEqual(['n 1', 'subs 1']);
      expect(navs).toEqual([url]);
      expect(errors).toEqual([]);
      await tab.close();
    }
  } finally {
    await browser.close();
    if (server) await new Promise<void>((r) => server!.httpServer.close(() => r()));
  }
}, 90_000);
