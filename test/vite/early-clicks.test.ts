// @vitest-environment node
// A click or submit on an element of the page's markup that its script handles, before that script has run
// (`head: 'async'` paints the markup first), is held by the shared runtime and replayed once the element is bound: its
// handler runs once, a form is not submitted by the browser. What has no handler keeps its native behaviour; a value
// typed into a model's field before then is the state's. Runs in Chromium on a real build, the page's script held back.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview, type PreviewServer, type Plugin } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-early-clicks-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** the API: each POST to `/api/save` logged with its body */
const posts: unknown[] = [];
const api: Plugin = {
  name: 'api',
  configurePreviewServer(s) {
    s.middlewares.use((req, res, next) => {
      if (req.method != 'POST' || !req.url?.startsWith('/api/save')) return next();
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => { posts.push(JSON.parse(body || 'null')); res.setHeader('Content-Type', 'application/json'); res.end('{}'); });
    });
  },
};

const page = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>
<div data-sn-state="{ n: 0, subs: 0, saved: 0, name: '' }">
<p id="n" data-sn-text="'n ' + n"></p><button id="inc" data-sn-on-click="n++"><span id="inner">+</span></button>
<p id="subs" data-sn-text="'subs ' + subs"></p>
<form id="f" data-sn-on-submit="$event.preventDefault(); subs++"><button id="go">Go</button></form>
<p id="saved" data-sn-text="'saved ' + saved"></p>
<form id="save" data-sn-post="/api/save" data-sn-then="saved++"><input id="title" name="title" value="t1"><button id="send">Send</button></form>
<input id="name" data-sn-model="name"><p id="echo" data-sn-text="'name ' + name"></p>
<a id="away" href="/other/">away</a>
</div></body></html>`;
const other = `<!doctype html><html><head><meta charset="utf-8"><title>o</title></head><body><h1 id="other">other</h1></body></html>`;

test.skipIf(!chromium)('a click or submit before the page script is held and replayed once; what has no handler is native', async () => {
  writeFileSync(join(root, 'index.html'), page);
  mkdirSync(join(root, 'other'), { recursive: true });
  writeFileSync(join(root, 'other/index.html'), other);
  const builds = {} as Record<'async' | 'block', string>;
  for (const head of ['async', 'block'] as const) {
    const out = join(root, 'dist-' + head);
    await build({ root, logLevel: 'silent', plugins: [sinter({ head }), api], resolve: { alias }, build: { outDir: out, emptyOutDir: true, rollupOptions: { input: { index: join(root, 'index.html'), other: join(root, 'other/index.html') } } } });
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    // the elements the page's script gives a click or submit handler are marked, and only those
    expect(html).toMatch(/<button id="inc" data-sn="\d+" data-sn-click(="")?>/);
    expect(html).toMatch(/<form id="f" data-sn="\d+" data-sn-submit(="")?>/);
    expect(html).toMatch(/<form id="save" data-sn="\d+" data-sn-submit(="")?>/);
    expect(html.match(/data-sn-(click|submit)/g)).toHaveLength(3);
    expect(html).toContain('data-sn-rt');
    builds[head] = /<script src="\/assets\/(index-c-[\w-]+\.js)"[^>]*data-sn-page>/.exec(html)![1]!;
  }

  let server: PreviewServer | null = null;
  const browser = await chromium!.launch();
  try {
    for (const head of ['async', 'block'] as const) {
      server = await preview({ root, logLevel: 'silent', plugins: [api], build: { outDir: join(root, 'dist-' + head) }, preview: { port: 0 } });
      const url = server.resolvedUrls!.local[0]!;
      const open = async (hold: boolean) => {
        posts.length = 0;
        const tab = await browser.newPage();
        const errors: string[] = [], navs: string[] = [];
        // (not Chrome's own rejection of a cross-document view transition it aborted under load: it comes with no stack,
        // on the page with no script, where nothing could catch it)
        tab.on('pageerror', (e) => { if (!(/^Transition was aborted/.test(e.message) && !e.stack?.includes(' at '))) errors.push(e.message); });
        tab.on('framenavigated', (f) => f === tab.mainFrame() && navs.push(f.url()));
        let release = () => {};
        const held = new Promise<void>((r) => (release = r));
        await tab.route(`**/assets/${builds[head]}`, async (r) => { if (hold) await held; await r.continue(); });
        return { tab, errors, navs, release };
      };
      const text = (tab: any, sel: string, want: string) => tab.waitForFunction(([s, w]: string[]) => document.querySelector(s!)?.textContent === w, [sel, want], { timeout: 3000 });

      if (head == 'async') {
        // before the page's script: a click on the button (on its child), a submit of each form, a value typed
        {
          const { tab, errors, navs, release } = await open(true);
          await tab.goto(url, { waitUntil: 'commit' });
          await tab.waitForSelector('#away');
          await tab.click('#inner');
          await tab.click('#go');
          await tab.click('#send');
          await tab.fill('#name', 'early');
          await tab.waitForTimeout(150);
          // nothing ran, nothing was submitted by the browser
          expect(await tab.evaluate(() => [document.querySelector('#n')!.textContent, document.querySelector('#subs')!.textContent])).toEqual(['n 0', 'subs 0']);
          expect(posts).toEqual([]);
          release();
          await text(tab, '#n', 'n 1');
          await text(tab, '#subs', 'subs 1');
          await text(tab, '#saved', 'saved 1');
          await text(tab, '#echo', 'name early');
          await tab.waitForLoadState('load');
          await tab.waitForTimeout(150);
          // each once
          expect(await tab.evaluate(() => ['#n', '#subs', '#saved'].map((s) => document.querySelector(s)!.textContent))).toEqual(['n 1', 'subs 1', 'saved 1']);
          expect(posts).toEqual([{ title: 't1' }]);
          expect(navs).toEqual([url]);
          // after the page has loaded: a click runs once, nothing held is replayed
          await tab.click('#inc');
          await text(tab, '#n', 'n 2');
          await tab.waitForTimeout(100);
          expect(await tab.textContent('#n')).toBe('n 2');
          expect(errors).toEqual([]);
          await tab.close();
        }
        // a link with no handler, before the page's script: it navigates
        {
          const { tab, errors } = await open(true);
          await tab.goto(url, { waitUntil: 'commit' });
          await tab.waitForSelector('#away');
          await Promise.all([tab.waitForURL(url + 'other/', { timeout: 3000 }), tab.click('#away')]);
          expect(await tab.textContent('#other')).toBe('other');
          expect(errors).toEqual([]);
          await tab.close();
        }
      }
      // loaded: each click and submit runs once
      {
        const { tab, errors, navs } = await open(false);
        await tab.goto(url, { waitUntil: 'load' });
        await text(tab, '#n', 'n 0');
        await tab.click('#inner');
        await tab.click('#go');
        await tab.click('#send');
        await text(tab, '#saved', 'saved 1');
        await tab.waitForTimeout(150);
        expect(await tab.evaluate(() => ['#n', '#subs', '#saved'].map((s) => document.querySelector(s)!.textContent))).toEqual(['n 1', 'subs 1', 'saved 1']);
        expect(posts).toEqual([{ title: 't1' }]);
        expect(navs).toEqual([url]);
        await Promise.all([tab.waitForURL(url + 'other/', { timeout: 3000 }), tab.click('#away')]);
        expect(errors).toEqual([]);
        await tab.close();
      }
      await new Promise<void>((r) => server!.httpServer.close(() => r()));
      server = null;
    }
  } finally {
    await browser.close();
    if (server) await new Promise<void>((r) => server!.httpServer.close(() => r()));
  }
}, 90_000);
