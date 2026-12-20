// @vitest-environment node
// Layouts through the Vite plugin: the merged head is what the rest of the build sees (the layout's
// script and stylesheet bundled, the early scripts first, the fetch preload of the page's resource),
// the layout's relative URLs work from a page in a subfolder, and in a browser the title follows the
// page's data and state.
import { createServer as http, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dir = mkdtempSync(join(tmpdir(), 'sinter-layouts-'));
const root = join(dir, 'app'), out = join(dir, 'dist');
const listen = (s: Server) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as { port: number }).port)));
const files: Record<string, string> = {
  'src/layouts/site-layout.html': `<!doctype html>
<html lang="en" data-sn-props="{ title?: string; nav: string }">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <seo-tags data-sn-with="{ title }"></seo-tags>
  <link rel="stylesheet" href="../styles/site.css">
  <script type="module" src="../main.ts"></script>
  <slot name="head"></slot>
</head>
<body>
  <site-header data-sn-with="{ nav }"></site-header>
  <main><slot></slot></main>
</body>
</html>
`,
  'src/components/seo-tags.html': `<template data-sn-props="{ title?: string }">
  <title data-sn-text="title ? title + ' · Blog' : 'Blog'">Blog</title>
</template>
`,
  'src/components/site-header.html': `<template data-sn-props="{ nav: string }">
  <header class="site-header"><a href="/" data-sn-class="{ active: nav == 'home' }">Home</a></header>
</template>
<style>.site-header { display: flex; }</style>
`,
  'src/styles/site.css': 'body { margin: 0; }\n',
  'src/main.ts': 'document.documentElement.dataset.main = "yes";\n',
  'index.html': `<site-layout data-sn-with="{ nav: 'home', title: 'Home' }">
  <h1>Welcome</h1>
</site-layout>
`,
  'blog/post.html': `<site-layout data-sn-path="/blog/post" data-sn-state="{ n: 0 }" data-sn-on-sn-error="n = 99; $event.preventDefault()" data-sn-on-keydown-shift-n="n = 7" data-sn-with="{ nav: 'post', title: post ? post.title + (n ? ' (' + n + ')' : '') : undefined }">
  <sn-resource name="post" src="/api/post" select="post" type="any"></sn-resource>
  <link slot="head" rel="stylesheet" href="../src/styles/site.css">
  <h1 data-sn-text="post ? post.title : ''"></h1>
  <button id="more" data-sn-on-click="n++">more</button>
  <button id="fail" data-sn-post="/api/fail">fail</button>
</site-layout>
`,
};

beforeAll(async () => {
  for (const [p, text] of Object.entries(files)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), text); }
  await build({
    root, logLevel: 'silent', resolve: { alias }, plugins: [sinter()],
    build: { outDir: out, emptyOutDir: true, minify: false, rollupOptions: { input: { index: join(root, 'index.html'), post: join(root, 'blog/post.html') } } },
  });
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test.runIf(!!chromium)('in Chromium: the title follows the page\'s data and its state, the layout\'s script ran, the header is the layout\'s', async () => {
  const site = http((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    if (path === '/api/fail') { res.statusCode = 500; res.setHeader('Content-Type', 'application/json'); return res.end('{}'); }
    if (path === '/api/post') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ post: { title: 'Hello' } })); }
    try {
      const body = readFileSync(join(out, path === '/' ? 'index.html' : path.endsWith('/post') ? 'blog/post.html' : path));
      res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html');
      res.end(body);
    } catch { res.statusCode = 404; res.end(); }
  });
  const port = await listen(site);
  const browser = await chromium!.launch();
  try {
    const tab = await browser.newPage();
    const errors: string[] = [];
    tab.on('pageerror', (e) => errors.push(e.message));
    await tab.goto(`http://127.0.0.1:${port}/blog/post`);
    await tab.waitForFunction(() => document.title === 'Hello · Blog');
    expect(await tab.textContent('h1')).toBe('Hello');
    expect(await tab.getAttribute('html', 'data-main')).toBe('yes');
    expect(await tab.$$eval('header.site-header', (x) => x.length)).toBe(1);
    await tab.click('#more');
    await tab.waitForFunction(() => document.title === 'Hello (1) · Blog');
    // the tag's handlers are on <body>: a failed action of the page's content, and a shortcut with nothing focused
    await tab.click('#fail');
    await tab.waitForFunction(() => document.title === 'Hello (99) · Blog');
    await tab.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await tab.keyboard.press('Shift+N');
    await tab.waitForFunction(() => document.title === 'Hello (7) · Blog');
    expect(await tab.$$eval('head title', (x) => x.length)).toBe(1);
    await tab.goto(`http://127.0.0.1:${port}/`);
    await tab.waitForFunction(() => document.title === 'Home · Blog');
    expect(await tab.getAttribute('header a', 'class')).toBe('active');
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    site.close();
  }
}, 60_000);
