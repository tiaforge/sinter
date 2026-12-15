// @vitest-environment node
// A build where one page's path table is wired (src/lean/generate.ts `wire`: no check left to the run time) and
// another's is the compiler's (a row's handler writes its own item: the list picks the row by its index at run time;
// a list with simple rows and no such check is wired, lean-direct.md §8ze): the shared runtime has both ways to spread a mark and takes
// the one the page's table is for, also after a swap from one page to the other. In Chromium on a real build.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview, type PreviewServer } from 'vite';
import { afterAll, expect, test, vi } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

vi.setConfig({ testTimeout: 60_000 });
const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-wired-mixed-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const head = '<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>';
// wired: state, a persisted state, handlers, a branch, a list with simple rows (generated) that read a state besides their item
const plain = `${head}<div data-sn-state="{ kept: 0 }" data-sn-persist="wired-mixed"><main data-sn-state="{ n: 0, user: { name: 'a' }, rows: [{ id: 1, t: 'r1' }] }">
<ol><template data-sn-for="it in rows" data-sn-key="it.id"><li class="row" data-sn-text="it.t + ' ' + n"></li></template></ol>
<button id="row" data-sn-on-click="rows = [...rows, { id: rows.length + 1, t: 'r' + (rows.length + 1) }]"></button>
<p id="n" data-sn-text="'n ' + n"></p><button id="inc" data-sn-on-click="n++; kept = n"></button>
<p id="user" data-sn-text="JSON.stringify(user)"></p><button id="name" data-sn-on-click="user.name = user.name + 'b'"></button>
<template data-sn-if="n > 1"><p id="many">many</p></template>
<a id="to-list" href="/list/">list</a>
</main></div></body></html>`;
// the compiler's table: rows of values and a handler that writes its row's item (a check by the row's index)
const list = `${head}<main data-sn-state="{ items: [{ id: 1, t: 'one' }], k: 1 }">
<ul><template data-sn-for="it in items" data-sn-key="it.id"><li><span data-sn-text="it.t + ' ' + k"></span><button class="bang" data-sn-on-click="it.t = it.t + '!'"></button></li></template></ul>
<button id="add" data-sn-on-click="items = [...items, { id: items.length + 1, t: 'more' }]"></button><button id="k" data-sn-on-click="k++"></button>
<a id="to-plain" href="/">plain</a>
</main></body></html>`;

for (const swap of [false, true]) {
  test.skipIf(!chromium)(`a wired page and one with the compiler's table in one build${swap ? ', swapped' : ''}: each updates as it should`, async () => {
    const dir = join(root, swap ? 'swap' : 'plain'), out = join(dir, 'dist');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), plain);
    writeFileSync(join(dir, 'list.html'), list);
    await build({ root: dir, logLevel: 'silent', plugins: [sinter(swap ? { swap: true } : {})], resolve: { alias }, build: { outDir: out, emptyOutDir: true, rollupOptions: { input: { index: join(dir, 'index.html'), list: join(dir, 'list.html') } } } });
    // one runtime for both pages (`list.html` is built as `/list/`)
    const scripts = (f: string) => [...readFileSync(join(out, f), 'utf8').matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]!);
    const shared = scripts('index.html').filter((s) => scripts('list/index.html').includes(s));
    expect(shared.some((s) => /sn-rt-c-/.test(s))).toBe(true);
    // the list page's table has the nodes' parents (the compiler's), the other page's has none (wired); with the switch
    // `SN_WIRE=0` no page is wired: both have the compiler's table, and the behaviour below must be the same
    const own = (f: string) => readFileSync(join(out, scripts(f).find((s) => !shared.includes(s))!), 'utf8');
    const wires = process.env.SN_WIRE !== '0';
    expect(own('list/index.html')).toMatch(/\bp:\[-1,/);
    if (wires) expect(own('index.html')).not.toMatch(/\bp:\[-1,/);
    else expect(own('index.html')).toMatch(/\bp:\[-1,/);
    if (wires) expect(own('index.html')).toMatch(/\by:\{\$s0:/);
    let server: PreviewServer | null = null;
    const browser = await chromium!.launch();
    try {
      server = await preview({ root: dir, logLevel: 'silent', build: { outDir: out }, preview: { port: 0 } });
      const url = server.resolvedUrls!.local[0]!;
      const tab = await browser.newPage(), errors: string[] = [];
      tab.on('pageerror', (e) => { if (e.stack || !/ViewTransition|Transition was aborted/.test(e.message)) errors.push(e.message); });
      const text = (sel: string, want: string) => tab.waitForFunction(([s, w]) => document.querySelector(s!)?.textContent === w, [sel, want], { timeout: 10_000 });
      const onPlain = async (n: number) => {
        await text('#n', 'n ' + n);
        await tab.click('#inc');
        await text('#n', 'n ' + (n + 1));
        await tab.click('#inc');
        await text('#n', 'n ' + (n + 2));
        // a branch, a write inside a value an effect reads, and the persisted state
        await tab.waitForSelector('#many');
        // the rows: a state besides their item, the list replaced
        expect(await tab.$$eval('li.row', (els) => els.map((e) => e.textContent))).toEqual(['r1 ' + (n + 2)]);
        await tab.click('#row');
        await tab.waitForFunction(() => document.querySelectorAll('li.row').length == 2);
        await tab.click('#inc');
        await text('#n', 'n ' + (n + 3));
        expect(await tab.$$eval('li.row', (els) => els.map((e) => e.textContent))).toEqual(['r1 ' + (n + 3), 'r2 ' + (n + 3)]);
        await tab.click('#name');
        await text('#user', '{"name":"ab"}');
        await tab.waitForFunction((want) => localStorage.getItem('sn:wired-mixed') == want, JSON.stringify({ kept: n + 3 }));
      };
      const onList = async () => {
        await text('li', 'one 1');
        await tab.click('#add');
        await tab.waitForFunction(() => document.querySelectorAll('li').length == 2);
        await tab.click('#k');
        await text('li', 'one 2');
        expect(await tab.$$eval('li', (els) => els.map((e) => e.textContent))).toEqual(['one 2', 'more 2']);
        await tab.click('li:nth-child(2) .bang');
        await text('li:nth-child(2)', 'more! 2');
        expect(await tab.$$eval('li', (els) => els.map((e) => e.textContent))).toEqual(['one 2', 'more! 2']);
      };
      await tab.goto(url);
      await onPlain(0);
      await tab.click('#to-list');
      await tab.waitForSelector('#add');
      await onList();
      await tab.click('#to-plain');
      await tab.waitForSelector('#inc');
      await onPlain(0);
      await tab.click('#to-list');
      await tab.waitForSelector('#add');
      await onList();
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
      await server?.close();
    }
  });
}
