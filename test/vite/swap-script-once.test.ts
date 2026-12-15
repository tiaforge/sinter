// @vitest-environment node
// A swap runs a page's script once per document, as a module is evaluated once: the page an app's script goes with
// (`<script type="module" src>`, bundled into the page's classic script) adds its top-level listeners once, however
// often a visit swaps back to it. Run again at each swap (§8zm), each visit added them once more and kept them, with
// their code: Caley's pages grew by about 1.2 MB per round of four swaps. In Chromium on a real build.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview, type PreviewServer } from 'vite';
import { afterAll, expect, test, vi } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

vi.setConfig({ testTimeout: 90_000 });
const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-swap-script-once-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const page = (id: string, to: string, app: string) => `<!doctype html><html><head><meta charset="utf-8"><title>${id}</title><script type="module" src="./${app}"></script></head><body>
<main id="${id}" data-sn-state="{ n: 0 }"><button id="inc" data-sn-on-click="n = n + 1">+</button><b data-sn-text="n"></b><a id="go" href="${to}">go</a></main></body></html>`;
// an app's top level, as Caley's: a count of the runs, module-level state (\`born\`, read at each arrival on its page),
// and a listener on the document added at module level (\`ping\`: how many times one event reaches the module)
const app = (id: string) => `const w = window; (w.runs ??= {})['${id}'] = (w.runs['${id}'] ?? 0) + 1;
const born = Math.random();
document.addEventListener('sn-page', () => { if (document.querySelector('main#${id}')) ((w.seen ??= {})['${id}'] ??= []).push(born); });
document.addEventListener('ping', () => { (w.pings ??= {})['${id}'] = (w.pings['${id}'] ?? 0) + 1; });\n`;

for (const head of ['block', 'async'] as const) {
  test.skipIf(!chromium)(`twelve swaps between two pages (head ${head}): each page's script runs once at most per page`, async () => {
    const dir = join(root, head), out = join(dir, 'dist');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'a.js'), app('a'));
    writeFileSync(join(dir, 'b.js'), app('b'));
    writeFileSync(join(dir, 'index.html'), page('a', '/b/', 'a.js'));
    writeFileSync(join(dir, 'b.html'), page('b', '/', 'b.js'));
    await build({ root: dir, logLevel: 'silent', plugins: [sinter({ swap: true, head })], resolve: { alias }, build: { outDir: out, emptyOutDir: true, rollupOptions: { input: { index: join(dir, 'index.html'), b: join(dir, 'b.html') } } } });
    let server: PreviewServer | null = null;
    const browser = await chromium!.launch();
    try {
      server = await preview({ root: dir, logLevel: 'silent', build: { outDir: out }, preview: { port: 0 } });
      const url = server.resolvedUrls!.local[0]!;
      const tab = await browser.newPage(), errors: string[] = [];
      tab.on('pageerror', (e) => errors.push(e.message));
      await tab.goto(url);
      await tab.waitForFunction(() => document.querySelector('main b')?.textContent == '0');
      await tab.evaluate(() => ((window as unknown as { loaded: number }).loaded = 1));
      for (let i = 0; i < 12; i++) {
        const to = i % 2 ? 'a' : 'b';
        await tab.click('#go');
        await tab.waitForFunction((to) => document.querySelector('main')?.id == to && document.querySelector('main b')?.textContent == '0', to);
        // the page works after each swap (its bindings mounted again)
        await tab.click('#inc');
        await tab.waitForFunction(() => document.querySelector('main b')?.textContent == '1');
      }
      await tab.evaluate(() => document.dispatchEvent(new Event('ping')));
      const w = await tab.evaluate(() => { const x = window as unknown as { loaded?: number; runs?: Record<string, number>; seen?: Record<string, number[]>; pings?: Record<string, number> }; return { loaded: x.loaded, runs: x.runs, seen: x.seen, pings: x.pings }; });
      expect(w.loaded).toBe(1);
      // (the page the browser loaded included: its script ran at the load, a swap back to it mounts it again)
      expect(w.runs).toEqual({ a: 1, b: 1 });
      // the module's state is the one it had at the first visit, on every visit (six arrivals on each page by a swap)
      expect(w.seen?.b?.length).toBe(6);
      expect(new Set(w.seen?.b).size).toBe(1);
      expect(w.seen?.a?.length).toBeGreaterThanOrEqual(6);
      expect(new Set(w.seen?.a).size).toBe(1);
      // a listener its module added at module level acts once, after many visits
      expect(w.pings).toEqual({ a: 1, b: 1 });
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
      await server?.close();
    }
  });
}
