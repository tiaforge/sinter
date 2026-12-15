// @vitest-environment node
// A resource whose request only the page's URL decides is requested by the page's early-requests script: an external
// classic script first in the head (no inline script: the page's CSP stays), which sends it as the request layer would
// (its API's token included) while the page's own scripts download. The page's request takes that response, once.
// Runs in Chromium on a real build.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview, type PreviewServer, type Plugin } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-early-requests-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** the APIs: `/api/items/:id` (a token) and `/open/items/:id` (none) answer the item and the Authorization header they were sent; every request logged */
const log: Array<{ url: string; auth: string | null; at: number }> = [];
const api: Plugin = {
  name: 'api',
  configurePreviewServer(s) {
    s.middlewares.use((req, res, next) => {
      if (req.url?.startsWith('/open/list')) {
        log.push({ url: req.url, auth: null, at: Date.now() });
        const q = new URL(req.url, 'http://x').searchParams, from = +(q.get('offset') ?? 0);
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify([0, 1].map((i) => ({ id: from + i, name: 'row ' + (from + i) + (q.get('tag') ? ' ' + q.get('tag') : '') }))));
      }
      const m = /^\/(?:api|open)\/items\/([^/?]+)/.exec(req.url ?? '');
      if (!m) return next();
      log.push({ url: req.url!, auth: (req.headers.authorization as string) ?? null, at: Date.now() });
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ name: 'item ' + decodeURIComponent(m[1]!), auth: req.headers.authorization ?? 'none' }));
    });
  },
};
// (the open page's charset after its title: the script goes after it all the same)
const page = (api: string) => `<!doctype html><html><head>${api == 'open' ? '<title>t</title><meta charset="utf-8">' : '<meta charset="utf-8"><title>t</title>'}</head><body>
<sn-resource name="item" src="${api}:/items/{$url.id}"></sn-resource>
<p id="name" data-sn-text="item.name"></p><p id="auth" data-sn-text="item.auth"></p>
</body></html>`;

// a paginated list: its page and its `when` from the URL
const list = `<!doctype html><html><head><meta charset="utf-8"><title>l</title></head><body>
<sn-resource name="rows" key="id" src="open:/list?tag={$url.tag}" when="$url.hide != '1'" paginate="{ numbered: 'offset', size: 10, model: $url.page }"></sn-resource>
<ul><template data-sn-for="r in rows" data-sn-key="r.id"><li data-sn-text="r.name"></li></template></ul>
</body></html>`;

test.skipIf(!chromium)('a request only the URL decides leaves before the page script, with the token, and is taken once', async () => {
  writeFileSync(join(root, 'index.html'), page('main'));
  writeFileSync(join(root, 'open.html'), page('open'));
  writeFileSync(join(root, 'list.html'), list);
  const out = join(root, 'dist');
  const apis = {
    main: { base: '/api', operations: { 'GET /items/{id}': {} }, token: { storage: 'local:tk', scheme: 'Bearer' } },
    open: { base: '/open', operations: { 'GET /items/{id}': {}, 'GET /list': { query: ['tag', 'offset', 'limit'] } } },
  };
  await build({ root, logLevel: 'silent', plugins: [sinter({ apis } as never), api], resolve: { alias }, build: { outDir: out, emptyOutDir: true, rollupOptions: { input: { index: join(root, 'index.html'), open: join(root, 'open.html'), list: join(root, 'list.html') } } } });
  for (const [f, name] of [['index.html', 'index'], ['open/index.html', 'open'], ['list/index.html', 'list']]) {
    const html = readFileSync(join(out, f), 'utf8');
    // first in the head, after the charset: an external script, before the runtime's and the page's
    const m = new RegExp(`<head>${name == 'open' ? '<title>t</title>' : ''}<meta charset="utf-8"><script src="/assets/(${name}-er-[\\w-]+\\.js)"></script>`).exec(html);
    expect(m, f).toBeTruthy();
    expect(html.indexOf(m![1]!)).toBeLessThan(html.indexOf('data-sn-page'));
  }

  let server: PreviewServer | null = null;
  const browser = await chromium!.launch();
  try {
    server = await preview({ root, logLevel: 'silent', plugins: [api], build: { outDir: out }, preview: { port: 0 } });
    const url = server.resolvedUrls!.local[0]!;
    const open = async (token: string | null) => {
      log.length = 0;
      const tab = await browser.newPage();
      const errors: string[] = [];
      tab.on('pageerror', (e) => errors.push(e.message));
      if (token) await tab.addInitScript((t) => localStorage.setItem('tk', t), token);
      // the page's script held: the request has left before it arrives
      const page = { at: 0 };
      await tab.route(/\/assets\/(index|open|list)-c-[\w-]+\.js$/, async (r) => { await new Promise((ok) => setTimeout(ok, 400)); page.at = Date.now(); await r.continue(); });
      return { tab, errors, page };
    };
    // with the token (the API's), and on an API with none
    for (const [path, token, auth] of [['?id=7', 'abc', 'Bearer abc'], ['open/?id=7', null, null]] as const) {
      const { tab, errors, page } = await open(token);
      await tab.goto(url + path);
      await tab.waitForFunction(() => document.querySelector('#name')?.textContent === 'item 7');
      expect(await tab.textContent('#auth')).toBe(auth ?? 'none');
      await tab.waitForLoadState('load');
      await tab.waitForTimeout(100);
      // one request: the early one, which the page's request took
      expect(log.map((l) => [l.url, l.auth])).toEqual([[path.startsWith('open') ? '/open/items/7' : '/api/items/7', auth]]);
      expect(log[0]!.at).toBeLessThan(page.at);
      expect(errors).toEqual([]);
      await tab.close();
    }
    // a paginated list: the page the URL names, with its other parameters; nothing while its `when` is false
    for (const [path, want, rows] of [['list/', '/open/list?offset=0&limit=10', 'row 0,row 1'], ['list/?page=2&tag=x', '/open/list?tag=x&offset=10&limit=10', 'row 10 x,row 11 x'], ['list/?hide=1', null, '']] as const) {
      const { tab, errors, page } = await open(null);
      await tab.goto(url + path, { waitUntil: 'load' });
      await tab.waitForFunction((w) => [...document.querySelectorAll('li')].map((l) => l.textContent).join() === w, rows);
      await tab.waitForTimeout(100);
      expect(log.map((l) => l.url)).toEqual(want ? [want] : []);
      if (want) expect(log[0]!.at).toBeLessThan(page.at);
      expect(errors).toEqual([]);
      await tab.close();
    }
    // signed out, where every request of the API needs the token: none is sent, early or by the page
    {
      const { tab, errors } = await open(null);
      await tab.goto(url + '?id=7', { waitUntil: 'load' });
      await tab.waitForTimeout(200);
      expect(log).toEqual([]);
      expect(await tab.textContent('#name')).toBe('');
      expect(errors).toEqual([]);
      await tab.close();
    }
    // a request the page makes for another URL (its `$url` changed) is its own
    {
      const { tab } = await open('abc');
      await tab.goto(url + '?id=8');
      await tab.waitForFunction(() => document.querySelector('#name')?.textContent === 'item 8');
      await tab.evaluate(() => { history.pushState(null, '', '?id=9'); dispatchEvent(new PopStateEvent('popstate')); });
      await tab.waitForFunction(() => document.querySelector('#name')?.textContent === 'item 9');
      expect(log.map((l) => l.url)).toEqual(['/api/items/8', '/api/items/9']);
      await tab.close();
    }
  } finally {
    await browser.close();
    await new Promise<void>((r) => (server ? server.httpServer.close(() => r()) : r()));
  }
}, 60_000);
