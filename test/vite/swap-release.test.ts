// @vitest-environment node
// A swap lets the page it replaced go: after many swaps between two pages and a forced collection, no element of a
// page swapped out two or more swaps ago is still alive. The navigation's `abort` listener (src/lean/rt-swap.ts, and
// src/swap.ts with guards) is removed once the swap is done: a navigation's signal that can still abort keeps its
// listeners alive, and that listener's scope reached the swap's commit, with the page it replaced (one page per swap,
// for as long as the browser keeps the event: Caley's pages grew by ~2,600 DOM nodes and ~0.9 MB a swap).
// In Chromium on a real build, `--expose-gc`, WeakRefs to an element of each page shown.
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
const root = mkdtempSync(join(tmpdir(), 'sinter-swap-release-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const page = (id: string, to: string) => `<!doctype html><html><head><meta charset="utf-8"><title>${id}</title></head><body>
<main id="${id}" data-sn-state="{ n: 0, xs: [1, 2, 3, 4, 5] }"><button id="inc" data-sn-on-click="n = n + 1">+</button><b data-sn-text="n"></b>
<ul><template data-sn-for="x in xs" data-sn-key="x"><li data-sn-text="x"></li></template></ul>
<a id="go" href="${to}">go</a></main></body></html>`;

for (const head of ['block', 'async'] as const) {
  test.skipIf(!chromium)(`twelve swaps between two pages (head ${head}): the pages swapped out are collected`, async () => {
    const dir = join(root, head), out = join(dir, 'dist');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), page('a', '/b/'));
    writeFileSync(join(dir, 'b.html'), page('b', '/'));
    await build({ root: dir, logLevel: 'silent', plugins: [sinter({ swap: true, head })], resolve: { alias }, build: { outDir: out, emptyOutDir: true, rollupOptions: { input: { index: join(dir, 'index.html'), b: join(dir, 'b.html') } } } });
    let server: PreviewServer | null = null;
    const browser = await chromium!.launch({ args: ['--js-flags=--expose-gc'] });
    try {
      server = await preview({ root: dir, logLevel: 'silent', build: { outDir: out }, preview: { port: 0 } });
      const url = server.resolvedUrls!.local[0]!;
      const tab = await browser.newPage(), errors: string[] = [];
      tab.on('pageerror', (e) => errors.push(e.message));
      await tab.goto(url);
      await tab.waitForFunction(() => document.querySelectorAll('main li').length == 5);
      // a WeakRef to an element of each page shown, and a mark that tells a swap from a load
      const mark = () => tab.evaluate(() => { const w = window as unknown as { refs?: WeakRef<Element>[] }; (w.refs ??= []).push(new WeakRef(document.querySelector('main')!)); });
      await tab.evaluate(() => ((window as unknown as { loaded: number }).loaded = 1));
      await mark();
      for (let i = 0; i < 12; i++) {
        const to = i % 2 ? 'a' : 'b';
        await tab.click('#go');
        await tab.waitForFunction((to) => document.querySelector('main')?.id == to && document.querySelectorAll('main li').length == 5, to);
        await tab.click('#inc');
        await tab.waitForFunction(() => document.querySelector('main b')?.textContent == '1');
        await mark();
      }
      expect(await tab.evaluate(() => (window as unknown as { loaded?: number }).loaded)).toBe(1);
      await tab.waitForTimeout(200);
      const alive = await tab.evaluate(async () => {
        const g = globalThis as unknown as { gc(): void }, w = window as unknown as { refs: WeakRef<Element>[] };
        for (let k = 0; k < 3; k++) { g.gc(); await new Promise((r) => setTimeout(r, 0)); }
        return w.refs.map((r) => r.deref() != null);
      });
      // (the page shown, and the one before it, may be held by the last swap's own state; the page the browser loaded
      // by the load's (one page, not one per swap); none of the pages swapped in and out since)
      const between = alive.slice(1, -2);
      expect(between.length).toBe(10);
      expect(between).toEqual(between.map(() => false));
      expect(alive.at(-1)).toBe(true);
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
      await server?.close();
    }
  });
}
