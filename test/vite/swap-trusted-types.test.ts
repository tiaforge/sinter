// @vitest-environment node
// Swaps under a strict policy with Trusted Types required (docs/security.md#csp-and-trusted-types), in Chromium: the next
// page's HTML is parsed through the policy `sinter`; where a site does not list that name, or the page has another
// origin's module script, the link loads the page.
import { createServer as http, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dir = mkdtempSync(join(tmpdir(), 'sinter-swap-tt-')), root = join(dir, 'app'), out = join(dir, 'dist');
const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><link rel="icon" href="data:,"></head><body data-sn-state="{ n: 0, xs: ['a', 'b'] }">${body}<button data-sn-on-click="n = n + 1" data-sn-text="n"></button><ul><template data-sn-for="x in xs"><li data-sn-text="x"></li></template></ul></body></html>`;
const STRICT = "default-src 'none'; script-src 'self' https://stats.example; style-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; object-src 'none'; require-trusted-types-for 'script'";
let policy = STRICT, asked: string[] = [], at = '', site: Server;

beforeAll(async () => {
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'index.html'), page('Home', '<h1>Home</h1><a id="about" href="/about/">About</a><a id="stats" href="/stats/">Stats</a>'));
  writeFileSync(join(root, 'about.html'), page('About', '<h1>About</h1><a id="home" href="/">Home</a>'));
  writeFileSync(join(root, 'stats.html'), page('Stats', '<h1>Stats</h1><script type="module" src="https://stats.example/s.js"></script>'));
  await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ swap: true })], build: { outDir: out, emptyOutDir: true } });
  site = http((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    asked.push(path + (req.headers['sec-fetch-mode'] === 'navigate' ? ' load' : ''));
    try {
      const body = readFileSync(join(out, path.endsWith('/') ? `${path}index.html` : path));
      res.writeHead(200, path.endsWith('.js') ? { 'Content-Type': 'text/javascript' } : path.endsWith('.json') ? { 'Content-Type': 'application/json' } : { 'Content-Type': 'text/html', 'Content-Security-Policy': policy });
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  at = `http://127.0.0.1:${await new Promise<number>((r) => site.listen(0, '127.0.0.1', () => r((site.address() as { port: number }).port)))}`;
}, 60_000);
afterAll(() => { site.close(); site.closeAllConnections(); rmSync(dir, { recursive: true, force: true }); });

/** Home loaded under `csp`, then what `go` does there: whether the document stayed, and what the browser reported */
async function visit(csp: string, go: (tab: import('playwright').Page) => Promise<void>) {
  policy = csp;
  const browser = await chromium!.launch(), tab = await browser.newPage(), reports: string[] = [];
  try {
    tab.on('pageerror', (e) => reports.push(String(e)));
    tab.on('console', (m) => { if (m.type() === 'error') reports.push(m.text()); });
    await tab.goto(at + '/');
    await tab.waitForSelector('li');
    await tab.evaluate(() => { (globalThis as any).same = true; });
    asked = [];
    await go(tab);
    return { same: await tab.evaluate(() => !!(globalThis as any).same), rows: await tab.locator('li').count(), reports };
  } finally { await browser.close(); }
}

test('a swap stays in the document, with no violation, there and back', async () => {
  const got = await visit(STRICT + '; trusted-types sinter', async (tab) => {
    for (const [link, title] of [['#about', 'About'], ['#home', 'Home'], ['#about', 'About']] as const) {
      await tab.click(link);
      await tab.waitForFunction((t) => document.title === t && document.querySelector('h1')?.textContent === t, title);
    }
    await tab.click('button');
    await tab.waitForFunction(() => document.querySelector('button')!.textContent === '1');
  });
  expect(got).toEqual({ same: true, rows: 2, reports: [] });
  expect(asked.filter((x) => x.endsWith(' load'))).toEqual([]);
  // no list of names: any policy may be made
  expect(await visit(STRICT, async (tab) => { await tab.click('#about'); await tab.waitForFunction(() => document.title === 'About'); })).toEqual({ same: true, rows: 2, reports: [] });
}, 60_000);

test('a site that does not list the name loads its pages, and their HTML is requested once', async () => {
  const got = await visit(STRICT + '; trusted-types other', async (tab) => {
    await tab.hover('#about');
    await tab.waitForTimeout(300);
    await tab.click('#about');
    await tab.waitForFunction(() => document.title === 'About');
    await tab.waitForSelector('li');
  });
  expect(got).toMatchObject({ same: false, rows: 2 });
  expect(asked.filter((x) => x.startsWith('/about/'))).toEqual(['/about/ load']);
}, 60_000);

test('a page with another origin\'s module script is loaded: its URL is no one\'s to vouch for', async () => {
  const got = await visit(STRICT, async (tab) => {
    await tab.route('https://stats.example/**', (r) => r.fulfill({ contentType: 'text/javascript', body: 'window.stats = 1' }));
    await tab.click('#stats');
    await tab.waitForFunction(() => document.title === 'Stats');
  });
  expect(got).toMatchObject({ same: false, rows: 2 });
  expect(asked.filter((x) => x.endsWith(' load'))).toEqual(['/stats/ load']);
}, 60_000);
