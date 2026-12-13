// @vitest-environment node
// What only a page's closed dialogs render (their bindings, and the templates only they reach) is the page's later
// module: a script of its own, fetched once the page has loaded. A dialog opened before it is there renders when it
// arrives; one whose fetch fails is reported (`sn-error`) and asks again at its next opening. Runs in Chromium on a
// real build.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview, type PreviewServer } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-dialog-later-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test.skipIf(!chromium)('closed dialogs render from a later script: waited for when opened early, asked for again after a failure', async () => {
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'index.html'), `<!doctype html><html><head><title>t</title></head><body>
<div data-sn-state="{ n: 1, xs: ['a', 'b'] }">
<p id="n" data-sn-text="'count ' + n"></p><button id="inc" data-sn-on-click="n++; xs = [...xs, 'x' + n]">+</button>
<dialog id="d"><ul><template data-sn-for="x in xs" data-sn-key="x"><li data-sn-text="'later-row ' + x + ' ' + n"></li></template></ul>
<template data-sn-if="n > 1"><p id="when">more than one</p></template></dialog>
</div></body></html>`);
  const out = join(root, 'dist');
  await build({ root, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, build: { outDir: out, emptyOutDir: true } });
  // the dialog's code is in a script of its own, not in the page's
  const scripts = readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.js'));
  const later = scripts.filter((f) => readFileSync(join(out, 'assets', f), 'utf8').includes('later-row '));
  expect(later).toHaveLength(1);
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  expect(html).not.toContain(later[0]);
  const pageScript = scripts.find((f) => html.includes(f) && readFileSync(join(out, 'assets', f), 'utf8').includes('count '));
  expect(pageScript).toBeTruthy();

  let server: PreviewServer | null = null;
  const browser = await chromium!.launch();
  try {
    server = await preview({ root, logLevel: 'silent', build: { outDir: out }, preview: { port: 0 } });
    const url = server.resolvedUrls!.local[0]!;
    const open = async (fail: number | 'hold' | 'gone') => {
      const tab = await browser.newPage();
      const errors: string[] = [], reported: string[] = [];
      tab.on('pageerror', (e) => errors.push(e.message));
      await tab.exposeFunction('report', (m: string) => reported.push(m));
      await tab.addInitScript(() => document.addEventListener('sn-error', (e) => { (window as any).report(String((e as CustomEvent).detail.error?.message ?? e)); e.preventDefault(); }));
      let release = () => {}, asked = 0;
      const held = new Promise<void>((r) => (release = r));
      await tab.route(`**/${later[0]}`, async (r) => {
        // (a deploy removed it: its load and the report's fetch both 404)
        if (fail == 'gone') return r.fulfill({ status: 404, body: '' });
        // (a failure's report fetches the URL too, to tell a stale page: not a load)
        if (r.request().resourceType() != 'script') return r.continue();
        asked++;
        if (typeof fail == 'number' && asked <= fail) return r.abort();
        if (fail == 'hold') await held;
        await r.continue();
      });
      return { tab, errors, reported, release, asked: () => asked };
    };
    const has = (tab: any, sel: string, want: string) => tab.waitForFunction(([s, w]: string[]) => document.querySelector(s!)?.textContent === w, [sel, want], { timeout: 3000 });
    const rows = (tab: any) => tab.evaluate(() => [...document.querySelectorAll('#d li')].map((li) => li.textContent));

    // loaded after the page: opened then, the dialog renders at once and follows state
    {
      const { tab, errors, asked } = await open(0);
      await tab.goto(url);
      await tab.waitForFunction(() => document.querySelector('#n')?.textContent === 'count 1');
      await expect.poll(() => asked()).toBe(1);
      await tab.waitForTimeout(100);
      await tab.evaluate(() => (document.querySelector('#d') as HTMLDialogElement).showModal());
      expect(await rows(tab)).toEqual(['later-row a 1', 'later-row b 1']);
      await tab.evaluate(() => (document.querySelector('#inc') as HTMLElement).click());
      await has(tab, '#d li:last-child', 'later-row x2 2');
      expect(await tab.evaluate(() => document.querySelector('#when')?.textContent)).toBe('more than one');
      expect(errors).toEqual([]);
      await tab.close();
    }
    // opened before it is there: the dialog keeps the build's markup, and renders when it arrives
    {
      const { tab, errors, release } = await open('hold');
      await tab.goto(url);
      await tab.waitForFunction(() => document.querySelector('#n')?.textContent === 'count 1');
      await tab.evaluate(() => { (document.querySelector('#inc') as HTMLElement).click(); (document.querySelector('#d') as HTMLDialogElement).showModal(); });
      await has(tab, '#n', 'count 2');
      await tab.waitForTimeout(100);
      expect(await rows(tab)).toEqual([]);
      release();
      await has(tab, '#d li:last-child', 'later-row x2 2');
      expect(await rows(tab)).toEqual(['later-row a 2', 'later-row b 2', 'later-row x2 2']);
      expect(errors).toEqual([]);
      await tab.close();
    }
    // its fetch fails: at the load event, silently (nothing asked for it yet); when the dialog opens, reported; asked
    // for again when the dialog next opens
    {
      const { tab, errors, reported, asked } = await open(2);
      await tab.goto(url);
      await tab.waitForFunction(() => document.querySelector('#n')?.textContent === 'count 1');
      await expect.poll(() => asked()).toBe(1);
      await tab.waitForTimeout(100);
      expect(reported).toEqual([]);
      await tab.evaluate(() => (document.querySelector('#d') as HTMLDialogElement).showModal());
      await expect.poll(() => reported.length).toBe(1);
      expect(asked()).toBe(2);
      expect(await rows(tab)).toEqual([]);
      await tab.evaluate(() => { const d = document.querySelector('#d') as HTMLDialogElement; d.close(); d.showModal(); });
      await has(tab, '#d li:last-child', 'later-row b 1');
      expect(asked()).toBe(3);
      expect(errors).toEqual([]);
      await tab.close();
    }
    // a deploy removed it: reported as a stale page (sinter's loadError), on a page with no lazy lets of its own
    {
      const { tab, errors, reported } = await open('gone');
      await tab.goto(url);
      await tab.waitForFunction(() => document.querySelector('#n')?.textContent === 'count 1');
      await tab.waitForTimeout(100);
      await tab.evaluate(() => (document.querySelector('#d') as HTMLDialogElement).showModal());
      await expect.poll(() => reported.length).toBe(1);
      expect(reported).toEqual(['this page is out of date: reload it']);
      expect(errors).toEqual([]);
      await tab.close();
    }
  } finally {
    await browser.close();
    await new Promise<void>((r) => (server ? server.httpServer.close(() => r()) : r()));
  }
}, 60_000);

// Helper modules in later scripts: `fmt`, which page `a` renders up front and page `b` only in a dialog (a chunk `a`'s
// script holds and `b`'s does not: `b`'s later script has its own copy), and `deep`, which only dialogs use, on two
// pages (a chunk of its own, loaded before the later scripts that need it)
const two = mkdtempSync(join(tmpdir(), 'sinter-dialog-later-helpers-'));
afterAll(() => rmSync(two, { recursive: true, force: true }));

test.skipIf(!chromium)('later scripts get the helper modules they need: held by another page, or shared by later scripts only', async () => {
  const put = (f: string, s: string) => { mkdirSync(join(two, f, '..'), { recursive: true }); writeFileSync(join(two, f), s); };
  put('src/sinter.helpers.ts', `export * as fmt from './lib/fmt.ts';\nexport * as deep from './lib/deep.ts';\n`);
  put('src/lib/fmt.ts', `export function show(s: string) { return 'FMT_' + 'MARK ' + s.toUpperCase(); }\n`);
  put('src/lib/deep.ts', `export function dive(s: string) { return 'DEEP_' + 'MARK ' + s.split('').reverse().join(''); }\n`);
  const page = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title></head><body><div data-sn-state="{ s: 'ab' }"><button id="more" data-sn-on-click="s = s + 'c'">more</button>${body}</div></body></html>`;
  put('a.html', page('a', `<p id="up" data-sn-text="fmt.show(s)"></p><dialog id="d"><p id="in" data-sn-text="deep.dive(s)"></p></dialog>`));
  put('b.html', page('b', `<p>b</p><dialog id="d"><p id="in" data-sn-text="fmt.show(s) + ' ' + deep.dive(s)"></p></dialog>`));
  const out = join(two, 'dist');
  await build({ root: two, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, build: { outDir: out, emptyOutDir: true, rollupOptions: { input: { a: join(two, 'a.html'), b: join(two, 'b.html') } } } });
  // each page's script holds only what it renders up front; the rest loads later
  const pageOf = (h: string) => readFileSync(join(out, 'assets', /<script src="\/assets\/([^"]+)"[^>]*data-sn-page>/.exec(readFileSync(join(out, h), 'utf8'))![1]!), 'utf8');
  const [a, b] = [pageOf('a/index.html'), pageOf('b/index.html')];
  expect([a.includes('FMT_MARK'), a.includes('DEEP_MARK'), b.includes('FMT_MARK'), b.includes('DEEP_MARK')]).toEqual([true, false, false, false]);
  const js = readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(out, 'assets', f), 'utf8'));
  expect(js.filter((c) => c.includes('DEEP_MARK'))).toHaveLength(1);
  let server: PreviewServer | null = null;
  const browser = await chromium!.launch();
  try {
    server = await preview({ root: two, logLevel: 'silent', build: { outDir: out }, preview: { port: 0 } });
    const url = server.resolvedUrls!.local[0]!;
    for (const [path, up, inner] of [['a/', 'FMT_MARK AB', 'DEEP_MARK ba'], ['b/', null, 'FMT_MARK AB DEEP_MARK ba']] as const) {
      const tab = await browser.newPage();
      const errors: string[] = [];
      tab.on('pageerror', (e) => errors.push(e.message));
      tab.on('console', (m) => m.type() == 'error' && errors.push(m.text()));
      await tab.goto(url + path, { waitUntil: 'load' });
      if (up) expect(await tab.textContent('#up')).toBe(up);
      await tab.evaluate(() => (document.querySelector('#d') as HTMLDialogElement).showModal());
      await tab.waitForFunction((w) => document.querySelector('#in')?.textContent === w, inner, { timeout: 3000 });
      expect(errors).toEqual([]);
      await tab.close();
    }
  } finally {
    await browser.close();
    await new Promise<void>((r) => (server ? server.httpServer.close(() => r()) : r()));
  }
}, 60_000);
