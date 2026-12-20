// @vitest-environment node
// A kept element's branch across swaps (main's test/behaviour/kept-branch.test.ts, deleted in phase 5 commit 9; next:
// rt/swap.ts `handOver`, if.ts under `KEEP`): the side the page shown rendered is handed over; the next page adopts it
// when its state shows the same side, else renders its own. Each pair: shown -> none, none -> shown, none -> none twice
// in a row (caley, calendar -> mail -> settings: `make` of branch 0 reloaded the page), shown -> shown (the same node),
// and after each swap the branch still toggles in the next page's code. (test/vite/swap-kept-nodes.test.ts: rows, and
// an `if` / `else` of another side.)
import { createServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dir = mkdtempSync(join(tmpdir(), 'sinter-swap-kept-branch-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

/** the layout every page uses (a kept element that binds is one markup): its rail's branch starts as the page says */
const LAYOUT = `<!doctype html>
<html lang="en" data-sn-props="{ name: string; start: boolean }">
<head><meta charset="utf-8"><title data-sn-text="name"></title></head>
<body>
<nav id="rail" data-sn-permanent="rail" data-sn-state="{ on: start }"><button id="t" data-sn-on-click="on = !on">t</button><template data-sn-if="on"><b id="shown">shown</b></template></nav>
<main><slot></slot><a id="to-f1" href="/f1/">f1</a> <a id="to-f2" href="/f2/">f2</a> <a id="to-t1" href="/t1/">t1</a> <a id="to-t2" href="/t2/">t2</a></main>
</body>
</html>
`;
/** a page whose kept rail shows its branch (`on`) or not */
const page = (name: string, on: boolean) => `<rail-layout data-sn-with="{ name: '${name}', start: ${on} }"><p id="name">${name}</p></rail-layout>\n`;

test.skipIf(!chromium)('a kept branch across swaps: none -> none twice, none -> shown, shown -> shown, shown -> none; it toggles after each', async () => {
  const put = (f: string, s: string) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), s); };
  put('src/layouts/rail-layout.html', LAYOUT);
  put('index.html', page('index', false));
  put('f1.html', page('f1', false));
  put('f2.html', page('f2', false));
  put('t1.html', page('t1', true));
  put('t2.html', page('t2', true));
  const out = join(dir, 'dist');
  await build({ root: dir, logLevel: 'silent', plugins: [sinter({ swap: true, prefetch: false })], resolve: { alias },
    build: { outDir: out, emptyOutDir: true, rolldownOptions: { input: Object.fromEntries(['index', 'f1', 'f2', 't1', 't2'].map((n) => [n, join(dir, n + '.html')])) } } });

  const server: Server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    try {
      const file = path.endsWith('/') ? path + 'index.html' : extname(path) ? path : path + '.html';
      const body = readFileSync(join(out, file));
      res.setHeader('Content-Type', extname(file) === '.js' ? 'text/javascript' : 'text/html');
      res.end(body);
    } catch { res.statusCode = 404; res.end(''); }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const browser = await chromium!.launch();
  try {
    const p = await browser.newPage();
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await p.goto(base + '/f1/');
    await p.waitForFunction(() => document.getElementById('name')?.textContent === 'f1');
    // (the rest module and the nav file)
    await new Promise((r) => setTimeout(r, 800));
    const docs: string[] = [];
    p.on('request', (r) => { if (r.resourceType() === 'document') docs.push(r.url()); });
    // a marker a load would lose
    await p.evaluate(() => { (window as any).__same = 1; });
    const shown = () => p.evaluate(() => !!document.getElementById('shown'));
    const swap = async (to: string) => {
      await p.click(`#to-${to}`, { noWaitAfter: true });
      await p.waitForFunction((n) => location.pathname === `/${n}/` && document.getElementById('name')?.textContent === n, to);
      // (the next page's code mounted: its handler on the kept button)
      await new Promise((r) => setTimeout(r, 300));
      expect(await p.evaluate(() => (window as any).__same)).toBe(1);
    };
    /** the button toggles the branch, twice: back as it was */
    const toggles = async () => {
      const was = await shown();
      for (const want of [!was, was]) {
        await p.click('#t');
        await p.waitForFunction((w) => !!document.getElementById('shown') === w, want, { timeout: 3000 }).catch(() => {});
        expect(await shown()).toBe(want);
      }
    };
    expect(await shown()).toBe(false);
    // none -> none, twice in a row (no toggle between: each page hands over none)
    await swap('f2');
    expect(await shown()).toBe(false);
    await swap('f1');
    expect(await shown()).toBe(false);
    await toggles();
    // none -> shown
    await swap('t1');
    expect(await shown()).toBe(true);
    await toggles();
    // shown -> shown: the same node
    await p.evaluate(() => { (window as any).__b = document.getElementById('shown'); });
    await swap('t2');
    expect(await p.evaluate(() => document.getElementById('shown') === (window as any).__b)).toBe(true);
    await toggles();
    // shown -> none
    await swap('f2');
    expect(await shown()).toBe(false);
    await toggles();
    // shown (toggled on) -> none, then none -> none
    await p.click('#t');
    await p.waitForFunction(() => !!document.getElementById('shown'));
    await swap('f1');
    expect(await shown()).toBe(false);
    await swap('f2');
    expect(await shown()).toBe(false);
    await toggles();
    expect(docs).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    server.close();
  }
}, 120_000);
