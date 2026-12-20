// @vitest-environment node
// A page a server ended with its error text (`<body data-sn-failed>`, server.ts `errorTail`, sinter-axum): the head up to
// the first placeholder, then that body. As main's `parsed()` never resolved there, the page neither draws, nor loads
// its first-render file, nor requests; nothing throws (the draw script's loader looked for `<template id="sn-f">`,
// which that body does not have: a TypeError, then a drawing into a body without the page's anchors).
import { createServer, type Server } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { build } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../../src/vite.js';
import { chromium } from '../../browser.js';

const dir = mkdtempSync(join(tmpdir(), 'sinter-next-failed-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>
<sn-resource name="items" src="/api/items" key="id"></sn-resource>
<sn-resource name="tags" src="/api/tags"></sn-resource>
<ul id="res"><template data-sn-for="it in items" data-sn-key="it.id"><li data-sn-text="it.name"></li></template></ul>
<button id="c" data-sn-state="{ c: 0 }" data-sn-on-click="c++" data-sn-text="'C ' + c"></button>
</body></html>
`;

test.skipIf(!chromium)('<body data-sn-failed>: nothing is drawn, loaded or requested, nothing throws', async () => {
  mkdirSync(join(dir, 'app'), { recursive: true });
  writeFileSync(join(dir, 'app/index.html'), PAGE);
  const out = join(dir, 'out');
  await build({ root: join(dir, 'app'), logLevel: 'silent', plugins: [sinter({ typecheck: false, embed: true })], build: { outDir: out, emptyOutDir: true } });
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  // (the page has a draw script, its first-render file loaded by it, and a placeholder in its head)
  expect(html).toMatch(/<script async src="\/assets\/index-draw-[\w-]+\.js"><\/script>/);
  const cut = html.indexOf('<script type="application/json" data-sn="');
  expect(cut).toBeGreaterThan(0);
  const failed = html.slice(0, cut) + '</head><body data-sn-failed><p>Error, please retry later.</p></body></html>';
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    if (path.startsWith('/api/')) { res.setHeader('Content-Type', 'application/json'); res.end('[]'); return; }
    if (path == '/' || path == '/failed') { res.setHeader('Content-Type', 'text/html'); res.end(path == '/' ? html : failed); return; }
    const file = join(out, path);
    if (!existsSync(file)) { res.statusCode = 404; res.end(''); return; }
    res.setHeader('Content-Type', extname(file) == '.js' ? 'text/javascript' : 'text/plain');
    res.end(readFileSync(file));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const browser = await chromium!.launch();
  try {
    const run = async (path: string) => {
      const p = await browser.newPage(), errors: string[] = [], reqs: string[] = [];
      p.on('pageerror', (e) => errors.push(String(e)));
      p.on('request', (r) => reqs.push(new URL(r.url()).pathname));
      await p.goto(base + path, { waitUntil: 'load' });
      await p.waitForTimeout(300);
      const body = await p.evaluate(() => document.body.innerHTML);
      await p.close();
      return { errors, reqs, body };
    };
    // (the page itself: drawn, its first-render file and data requested)
    const ok = await run('/');
    expect(ok.errors).toEqual([]);
    expect(ok.reqs.some((r) => /^\/assets\/index-[\w-]{8}\.js$/.test(r))).toBe(true);
    expect(ok.reqs).toContain('/api/items');
    const f = await run('/failed');
    expect(f.errors).toEqual([]);
    expect(f.reqs.filter((r) => !/^\/assets\/index-draw-[\w-]+\.js$/.test(r))).toEqual(['/failed']);
    expect(f.body).toBe('<p>Error, please retry later.</p>');
  } finally {
    await browser.close();
    server.close();
  }
}, 60_000);
