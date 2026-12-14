// @vitest-environment node
// A page whose script binds its roots as the parser passes them (no first frame): its templates are in the head, so a
// root the parser has passed renders at once, before the browser can paint what follows it. With them at the end of
// the body, a page whose rest arrived late (or took the parser long to reach) was painted with the branch missing and
// what follows it moved down when it came (Caley mail on a repeat visit: CLS 0.046, lean-direct.md §8zd).
import { createServer as http, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { templatesFirst } from '../../src/lean/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dir = mkdtempSync(join(tmpdir(), 'sinter-tplfirst-'));
const root = join(dir, 'app'), out = join(dir, 'dist');
const listen = (s: Server) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as { port: number }).port)));

// the branch: what only the URL decides, so the build cannot draw it; the list: a request at mount (no first frame)
const files: Record<string, string> = {
  'index.html': `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Mail</title><style>body { margin: 0 } #field { height: 40px } #after { height: 200px; margin: 0 }</style></head>
<body>
<main>
  <sn-resource name="people" src="/api/people" select="people" key="id"></sn-resource>
  <header><h2>Inbox</h2><template data-sn-if="!$url.closed"><div id="field">Search</div></template></header>
  <p id="after">below</p>
  <ul><template data-sn-for="p in people"><li data-sn-text="p.name"></li></template></ul>
</main>
</body>
</html>
`,
};

beforeAll(async () => {
  for (const [p, text] of Object.entries(files)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), text); }
  await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ head: 'async' })], build: { outDir: out, emptyOutDir: true, minify: false } });
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test('the templates are in the head, before the body', () => {
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  const at = html.indexOf('<template id="sn-t-');
  expect(at).toBeGreaterThan(0);
  expect(at).toBeLessThan(html.indexOf('</head>'));
  expect(html.slice(html.indexOf('<body')).includes('<template id="sn-t-')).toBe(false);
});

test('templatesFirst: only a run of templates that ends the body moves', () => {
  const page = (tail: string) => `<html><head><title>x</title></head><body><p>a</p>${tail}</body></html>`;
  const t = '<template id="sn-t-0"><i><template id="x"><b></b></template></i></template>\n<template id="sn-t-1"><u></u></template>';
  expect(templatesFirst(page(t))).toBe('<html><head><title>x</title><template id="sn-t-0"><i><template id="x"><b></b></template></i></template><template id="sn-t-1"><u></u></template></head><body><p>a</p></body></html>');
  // (something else after them: left as it is)
  expect(templatesFirst(page(t + '<p>b</p>'))).toBe(page(t + '<p>b</p>'));
  expect(templatesFirst(page(''))).toBe(page(''));
});

test.runIf(!!chromium)('in Chromium: the rest of the page arriving late, what follows a branch does not move', async () => {
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  // the head, then (once the page's script has been sent: it runs before the body, as a cached script does on a repeat
  // visit) the HTML up to the paragraph after the branch, then the rest when the test says so
  const body = html.indexOf('<body'), cut = html.indexOf('</p>', html.indexOf('id="after"')) + 4;
  const script = /<script src="([^"]+)"[^>]*data-sn-page/.exec(html)![1]!.replace(/^\.?\//, '/');
  let rest: () => void = () => {}, page: (() => void) | null = null;
  const site = http((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    if (path === '/') {
      res.setHeader('Content-Type', 'text/html');
      res.write(html.slice(0, body));
      page = () => res.write(html.slice(body, cut));
      rest = () => res.end(html.slice(cut));
      return;
    }
    if (path === script) res.on('finish', () => setTimeout(() => page?.(), 100));
    if (path === '/api/people') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ people: [{ id: 1, name: 'P1' }] })); return; }
    try {
      const file = readFileSync(join(out, path));
      res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html');
      res.end(file);
    } catch { res.statusCode = 404; res.end(); }
  });
  const port = await listen(site);
  const browser = await chromium!.launch();
  try {
    const tab = await browser.newPage();
    await tab.addInitScript(() => { (window as any).__cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) { (window as any).__cls += (e as any).value; ((window as any).__w ??= []).push(Math.round(e.startTime) + ' ' + (e as any).sources.map((x: any) => `${x.node?.nodeName}#${x.node?.id} ${x.previousRect.y}→${x.currentRect.y}`).join(' | ')); } }).observe({ type: 'layout-shift', buffered: true }); });
    const timed = tab.goto(`http://127.0.0.1:${port}/`);
    // the page's script bound the roots the parser passed; two frames painted while the rest waits
    await tab.waitForFunction(() => document.querySelector('h2') !== null && document.getElementById('after') !== null);
    await tab.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await tab.waitForTimeout(300);
    const before = await tab.evaluate(() => ({ field: !!document.getElementById('field'), top: document.getElementById('after')!.getBoundingClientRect().top }));
    expect(before.field).toBe(true);
    rest();
    await timed;
    await tab.waitForFunction(() => document.querySelectorAll('li').length === 1);
    await tab.waitForTimeout(200);
    expect(await tab.evaluate(() => document.getElementById('after')!.getBoundingClientRect().top)).toBe(before.top);
    expect(await tab.evaluate(() => (window as any).__cls), await tab.evaluate(() => ((window as any).__w ?? []).join(' / '))).toBeLessThan(0.001);
  } finally { await browser.close(); site.close(); }
}, 60_000);
