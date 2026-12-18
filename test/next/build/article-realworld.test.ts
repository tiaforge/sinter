// @vitest-environment node
// RealWorld's article on the next back end (task 1.18): its body is markdown, `<md-doc data-sn-with="{ doc:
// md.parse(article.body) }">`, which renders through `<md-view>`, a component with a script (sinter-markdown's). Built
// as the app builds it (the parser a helper like any other: in the first-render script) and with the markdown package
// in `lazy` (the parser and `<md-view>`'s script load after the first render, as chunks of their own): either way the
// body shows in a browser. A first-render script never holds what loads lazily: every `import()` in it is another file.
// Needs Chromium and the example's install (`npm ci --prefix examples/realworld`, which links this repository).
import { createServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import sinter from '../../../src/vite.js';
import { chromium } from '../../browser.js';

const repo = resolve(__dirname, '../../..'), rw = join(repo, 'examples/realworld'), mock = join(repo, 'bench/gate/mock');
const installed = existsSync(join(rw, 'node_modules/@tiaforge-ui/sinter')) && existsSync(join(rw, 'node_modules/@fontsource'));
const MD = '@tiaforge-ui/sinter-markdown';
const json = (name: string) => JSON.parse(readFileSync(join(mock, `${name}.json`), 'utf8'));
const SLUG = 'introduction-to-machine-learning-for-developers';

/** A build of RealWorld on the next back end into a fresh folder, served: `lazy` lists the markdown package. */
async function app(lazy: boolean) {
  const out = mkdtempSync(join(tmpdir(), 'sinter-next-article-'));
  const { apis } = await import(join(rw, 'apis.js'));
  const env = process.env.SINTER_BACKEND;
  process.env.SINTER_BACKEND = 'next';
  try {
    await build({
      root: rw, configFile: false, logLevel: 'silent', define: { __CONDUIT_SESSION__: 'false' },
      plugins: [sinter({ apis, libraries: [MD], ...(lazy ? { lazy: [MD] } : {}), strict: true, typecheck: false })],
      resolve: { dedupe: ['@tiaforge-ui/sinter'] },
      build: { outDir: out, emptyOutDir: true },
    });
  } finally { if (env === undefined) delete process.env.SINTER_BACKEND; else process.env.SINTER_BACKEND = env; }
  const server: Server = createServer((req, res) => {
    const p = new URL(req.url!, 'http://x').pathname;
    const file = join(out, p.startsWith('/article/') ? 'article.html' : p.endsWith('/') ? p + 'index.html' : p);
    if (!existsSync(file)) { res.statusCode = 404; res.end(''); return; }
    res.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' }[extname(file)] ?? 'application/octet-stream');
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { out, server, url: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
}

/** The article's page opened: the paragraphs of its body, and the page's errors. */
async function open(url: string) {
  const browser = await chromium!.launch();
  try {
    const p = await browser.newPage();
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(String(e)));
    await p.route(/^https:\/\/api\.realworld\.show\/api\//, async (r) => {
      const path = new URL(r.request().url()).pathname;
      const body = path.endsWith('/comments') ? json('comments') : path.startsWith('/api/articles/') ? json('article') : path == '/api/tags' ? json('tags') : null;
      await r.fulfill({ status: body ? 200 : 404, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body ?? {}) });
    });
    await p.route(/^https:\/\/raw\.githubusercontent\.com\//, (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>' }));
    await p.goto(`${url}/article/${SLUG}`, { waitUntil: 'load' });
    await p.waitForSelector('.article-content .md p', { timeout: 20_000 });
    return { errors, paragraphs: await p.$$eval('.article-content .md p', (l) => l.length), h2: await p.$$eval('.article-content .md h2', (l) => l.map((h) => h.textContent)) };
  } finally {
    await browser.close();
  }
}

/** The page's first-render file, as its draw script requests it: the script of the page's `<template id="sn-f">`. */
const script = (out: string, page: string) => {
  const html = readFileSync(join(out, page), 'utf8');
  expect(html).toMatch(/<script async src="\/assets\/[\w-]+-draw-[\w-]{8}\.js"><\/script>/);
  return readFileSync(join(out, /<template id="sn-f"><script async src="\/(assets\/[\w-]+\.js)"><\/script><\/template>/.exec(html)![1]!), 'utf8');
};

describe.skipIf(!chromium || !installed)('RealWorld article on the next back end', () => {
  const built: Array<Awaited<ReturnType<typeof app>>> = [];
  afterAll(() => { for (const b of built) { b.server.close(); if (!process.env.SN_KEEP) rmSync(b.out, { recursive: true, force: true }); } });

  describe('as the app builds it: the parser is a helper of the page', () => {
    let a: Awaited<ReturnType<typeof app>>;
    beforeAll(async () => { built.push((a = await app(false))); }, 120_000);

    test('the body renders through <md-view>\'s script', async () => {
      const r = await open(a.url);
      expect(r.errors).toEqual([]);
      expect(r.paragraphs).toBeGreaterThan(2);
      expect(r.h2).toContain('Understanding the Basics');
    }, 60_000);

    test('no page loads anything lazily', () => {
      for (const page of ['index.html', 'article.html']) expect(script(a.out, page)).not.toContain('import(');
    });
  });

  describe('the markdown package in `lazy`: the parser and <md-view>\'s script are chunks of their own', () => {
    let a: Awaited<ReturnType<typeof app>>;
    beforeAll(async () => { built.push((a = await app(true))); }, 120_000);

    test('the body renders once they have loaded', async () => {
      const r = await open(a.url);
      expect(r.errors).toEqual([]);
      expect(r.paragraphs).toBeGreaterThan(2);
      expect(r.h2).toContain('Understanding the Basics');
    }, 60_000);

    test('the article\'s first-render script imports them by URL and holds neither; the home page\'s imports nothing', () => {
      const s = script(a.out, 'article.html'), files = readdirSync(join(a.out, 'assets')).filter((f) => f.endsWith('.js'));
      const imported = [...s.matchAll(/import\("\/(assets\/[^"]+)"\)/g)].map((m) => m[1]!);
      expect(imported.length).toBeGreaterThanOrEqual(2);
      for (const f of imported) expect(existsSync(join(a.out, f))).toBe(true);
      // (the parser's own code, `linkify`, and the tree's builder of <md-view>'s script, `thematicBreak`: in the chunks,
      // not in the script)
      const chunks = files.map((f) => readFileSync(join(a.out, 'assets', f), 'utf8')).join('\n');
      for (const marker of ['linkify', 'thematicBreak']) { expect(chunks).toContain(marker); expect(s).not.toContain(marker); }
      expect(script(a.out, 'index.html')).not.toContain('import(');
    });
  });
});
