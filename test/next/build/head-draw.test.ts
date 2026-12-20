// @vitest-environment node
// Bindings in the head (`<title>` text, a `<meta>`'s `content`; test/vite/head-bindings.test.ts is main's early
// script, skipped on next) in a built app on the next back end, opened in Chromium: the draw script paints the ones
// it can before the first-render script runs (embedded data, `$url`, a helper the draw runs), the literal content
// stays for scrapers in the HTML, and with every script the page's API data reaches the head too.
import { createServer as httpServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import sinter from '../../../src/vite.js';
import './on-next.js';
import { chromium } from '../../browser.js';

const dir = mkdtempSync(join(tmpdir(), 'sinter-next-head-draw-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

const PAGES: Record<string, string> = {
  'index.html': `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title data-sn-text="site() + ' · Blog'">Blog</title>
  <meta name="description" content="Notes" data-sn-attr="{ content: 'About ' + site() }">
  <script type="application/json" data-sn-resource="post">{ "post": { "title": "Embedded" } }</script>
  <meta property="og:title" content="Blog" data-sn-attr="{ content: post ? post.title + ($url.q ? ' ' + $url.q : '') : 'Blog' }">
  <meta property="og:description" content="Blog" data-sn-attr="{ content: other ? other.text : 'Blog' }">
</head>
<body>
  <sn-resource name="post" src="/api/post" select="post" type="any"></sn-resource>
  <sn-resource name="other" src="/api/other" select="other" type="any"></sn-resource>
  <p id="t" data-sn-text="post ? post.title : ''"></p>
</body>
</html>
`,
  // no data: the URL only
  'plain.html': `<!doctype html>
<html lang="en" data-sn-path="/tag/:tag">
<head><meta charset="utf-8"><title data-sn-text="'Tag ' + $url.tag + ($url.q ? ' ' + $url.q : '')">Tags</title>
<meta name="description" content="Tags" data-sn-attr="{ content: 'Posts on ' + $url.tag }"></head>
<body><p id="here" data-sn-text="$url.tag"></p></body>
</html>
`,
};

let out = '';
beforeAll(async () => {
  const root = join(dir, 'app');
  mkdirSync(join(root, 'src'), { recursive: true });
  // a helper only the browser runs (it reads `globalThis`, so the build does not run it)
  writeFileSync(join(root, 'src/sinter.helpers.js'), "export const site = () => globalThis.siteName ?? 'Docs';\n");
  for (const [f, s] of Object.entries(PAGES)) writeFileSync(join(root, f), s);
  out = join(dir, 'out');
  await build({ root, logLevel: 'silent', plugins: [sinter({ backend: 'next', typecheck: false })], build: { outDir: out, emptyOutDir: true, rollupOptions: { input: Object.keys(PAGES).map((f) => join(root, f)) } } });
}, 60_000);

/** the output served; `block`: the first-render scripts answer 404 (the draw's frame only) */
async function serve(block: boolean): Promise<{ url: string; close(): void }> {
  const firsts = new Set(['index.html', 'plain.html'].map((f) => /<template id="sn-f"><script async src="([^"]+)"/.exec(readFileSync(join(out, f), 'utf8'))?.[1]));
  const server: Server = httpServer((req, res) => {
    const u = new URL(req.url!, 'http://x');
    if (u.pathname == '/api/other') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ other: { text: 'From the API' } })); return; }
    if (block && firsts.has(u.pathname)) { res.statusCode = 404; res.end(); return; }
    const file = join(out, u.pathname.startsWith('/tag/') ? 'plain.html' : u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname);
    if (!existsSync(file)) { res.statusCode = 404; res.end(); return; }
    res.setHeader('Content-Type', { '.js': 'text/javascript', '.html': 'text/html' }[extname(file)] ?? 'application/octet-stream');
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => server.close() };
}

/** the head at `url`, once the page has loaded and settled */
async function head(url: string) {
  const browser = await chromium!.launch();
  try {
    const p = await browser.newPage(), errors: string[] = [];
    p.on('pageerror', (e) => errors.push(String(e)));
    await p.goto(url, { waitUntil: 'load' });
    await p.waitForTimeout(400);
    const meta = (sel: string) => p.evaluate((s) => document.querySelector(s)?.getAttribute('content') ?? null, sel);
    return {
      title: await p.title(), description: await meta('meta[name="description"]'),
      ogTitle: await meta('meta[property="og:title"]'), ogDescription: await meta('meta[property="og:description"]'), errors,
    };
  } finally { await browser.close(); }
}

test('the build: the literal content kept for scrapers', () => {
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  expect(html).toMatch(/<meta name="description" content="Notes" data-sn="\d+">/);
  expect(html).toMatch(/<meta property="og:title" content="Blog" data-sn="\d+">/);
  expect(html).toMatch(/<meta property="og:description" content="Blog" data-sn="\d+">/);
});

describe.skipIf(!chromium)('the head in Chromium', () => {
  test('the draw alone (no first-render script): the head bindings over a helper, embedded data and `$url` painted', async () => {
    const s = await serve(true);
    try {
      const h = await head(s.url + '/?q=now');
      expect(h.title).toBe('Docs · Blog');
      expect(h.description).toBe('About Docs');
      expect(h.ogTitle).toBe('Embedded now');
      // (the API's data has not come: its binding is as the build wrote it)
      expect(h.ogDescription).toBe('Blog');
      const plain = await head(s.url + '/tag/css?q=grid');
      expect([plain.title, plain.description]).toEqual(['Tag css grid', 'Posts on css']);
    } finally { s.close(); }
  }, 30_000);

  test('every script: the API\'s data reaches the head too', async () => {
    const s = await serve(false);
    try {
      const h = await head(s.url + '/?q=now');
      expect(h).toEqual({ title: 'Docs · Blog', description: 'About Docs', ogTitle: 'Embedded now', ogDescription: 'From the API', errors: [] });
      const plain = await head(s.url + '/tag/css');
      expect([plain.title, plain.description, plain.errors]).toEqual(['Tag css', 'Posts on css', []]);
    } finally { s.close(); }
  }, 30_000);
});
