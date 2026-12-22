// @vitest-environment node
// The draw (docs/first-paint.md#the-draw) of a page whose request and rows depend on what may differ at mount: state (a
// persisted value in the URL of the request) and the clock (`$now`). Drawn from their values in the head; the page module
// then evaluates all of it again, and what has changed since is what it shows.
import { createServer as http, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Page } from 'playwright';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium, engines } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dir = mkdtempSync(join(tmpdir(), 'sinter-draw-state-')), root = join(dir, 'app'), out = join(dir, 'dist');

/** the page module held back until `open()`; `asked`: the rows requested, by box */
let site: Server, base = '', asked: string[] = [], open = () => {}, gate = Promise.resolve();
const hold = () => { gate = new Promise((r) => { open = r; }); asked = []; };

const DAY = 864e5, day = (t: number) => new Date(t).toISOString().slice(0, 10);
const ROWS: Record<string, object[]> = {
  a: [{ id: 1, name: 'One', kind: 'x', due: day(Date.now() - 3 * DAY) }, { id: 2, name: 'Two', kind: 'y', due: day(Date.now() + DAY) }],
  b: [{ id: 3, name: 'Three', kind: 'y', due: '9999-01-01' }],
};

beforeAll(async () => {
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'sinter.helpers.ts'), 'export const dayOf = (d: Date): string => d.toISOString().slice(0, 10);\n');
  writeFileSync(join(root, 'labels.json'), '{"x":"Mail","y":"Task"}');
  writeFileSync(join(root, 'index.html'), `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Rows</title></head>
<body>
<main data-sn-state="{ box: 'a' }" data-sn-persist="view">
  <sn-resource name="labels" src="file:./labels.json" type="any"></sn-resource>
  <sn-resource name="rows" src="/api/rows?box={box}" select="rows" key="id" type="any"></sn-resource>
  <button data-sn-on-click="box = 'b'" data-sn-text="box"></button>
  <template data-sn-if="$meta.rows.loading"><p id="wait">Loading</p></template>
  <ul><template data-sn-for="r in rows"><li data-sn-class="{ late: r.due < dayOf($now) }"><b data-sn-text="r.name"></b> <i data-sn-text="labels[r.kind]"></i></li></template></ul>
  <p id="on" data-sn-text="rows.length + ' on ' + dayOf($now)"></p>
</main>
</body>
</html>
`);
  // a model kept in storage, over a value no response brings: which branch over the data shows
  writeFileSync(join(root, 'kept.html'), `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Kept</title></head>
<body>
<main data-sn-state="{ view: 'week' }">
  <sn-resource name="rows" src="/api/rows?box=a&view={view}" select="rows" key="id" type="any"></sn-resource>
  <label><input type="radio" name="v" value="week" data-sn-model="view" data-sn-persist="mode">Week</label>
  <label><input type="radio" name="v" value="month" data-sn-model="view" data-sn-persist="mode">Month</label>
  <template data-sn-if="view === 'week'"><p id="week"><template data-sn-for="r in rows"><b data-sn-text="r.name"></b></template></p></template>
  <template data-sn-else><p id="month"><template data-sn-for="r in rows"><i data-sn-text="r.name"></i></template></p></template>
</main>
</body>
</html>
`);
  await build({ root, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, build: { outDir: out, emptyOutDir: true, minify: false, rollupOptions: { input: [join(root, 'index.html'), join(root, 'kept.html')] } } });
  site = http(async (req, res) => {
    const u = new URL(req.url!, 'http://x');
    if (u.pathname === '/api/rows') {
      const box = u.searchParams.get('box')!;
      asked.push(box);
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ rows: ROWS[box] }));
    }
    try {
      const body = readFileSync(join(out, u.pathname.endsWith('/') ? `${u.pathname}index.html` : u.pathname));
      if (/\/(?:index|kept)-(?!ask|head|draw)[\w-]+\.js$/.test(u.pathname)) await gate;
      res.setHeader('Content-Type', u.pathname.endsWith('.js') ? 'text/javascript' : 'text/html');
      res.end(body);
    } catch { res.statusCode = 404; res.end(); }
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(site.address() as { port: number }).port}/`;
}, 60_000);
afterAll(() => { open(); site?.close(); site?.closeAllConnections(); rmSync(dir, { recursive: true, force: true }); });

const seen = (tab: Page) => tab.evaluate(() => ({
  box: document.querySelector('button')!.textContent, on: document.querySelector('#on')!.textContent, wait: !!document.querySelector('#wait'),
  rows: [...document.querySelectorAll('li')].map((l) => `${l.textContent}${l.classList.contains('late') ? ' late' : ''}`), kept: [...document.querySelectorAll('li')].map((l) => !!(l as any).drawn),
}));
/** loads the page until its rows are drawn, each marked */
const drawn = async (tab: Page) => {
  await tab.goto(base, { waitUntil: 'commit' });
  await tab.waitForFunction(() => /\d on /.test(document.querySelector('#on')?.textContent ?? ''));
  await tab.evaluate(() => { for (const l of document.querySelectorAll('li')) (l as any).drawn = true; });
  return seen(tab);
};
const mounted = async (tab: Page) => {
  open();
  await tab.waitForFunction(() => (globalThis as any)[Symbol.for('sinter.prefetched')]?.m === 1);
};

test('the build: the clock is the draw\'s alone, the head script reads none', () => {
  const html = readFileSync(join(out, 'index.html'), 'utf8'), file = (part: string) => readFileSync(join(out, new RegExp(`src="/(assets/index-${part}-[\\w-]+\\.js)"`).exec(html)![1]!), 'utf8');
  expect(file('draw')).toMatch(/\$\.\$now/);
  expect(file('head')).not.toMatch(/\$\.\$now/);
});

test('in every engine: rows over state in the request\'s URL, the clock and embedded data are drawn before the page module, which keeps them and asks for nothing again', async () => {
  for (const engine of await engines()) {
    const browser = await engine.type.launch(engine.executablePath ? { executablePath: engine.executablePath } : {});
    try {
      const tab = await browser.newPage(), errors: string[] = [], today = day(Date.now());
      tab.on('pageerror', (e) => errors.push(String(e)));
      hold();
      expect(await drawn(tab), engine.name).toEqual({ box: 'a', on: `2 on ${today}`, wait: false, rows: ['One Mail late', 'Two Task'], kept: [true, true] });
      await mounted(tab);
      expect(await seen(tab), engine.name).toEqual({ box: 'a', on: `2 on ${today}`, wait: false, rows: ['One Mail late', 'Two Task'], kept: [true, true] });
      expect(asked, engine.name).toEqual(['a']);
      // the remembered value, on the next visit
      await tab.click('button');
      await tab.waitForFunction(() => document.querySelector('li')?.textContent === 'Three Task');
      hold();
      expect(await drawn(tab), engine.name).toEqual({ box: 'b', on: `1 on ${today}`, wait: false, rows: ['Three Task'], kept: [true] });
      await mounted(tab);
      expect(asked, engine.name).toEqual(['b']);
      expect(errors, engine.name).toEqual([]);
    } finally { await browser.close(); }
  }
}, 120_000);

test('state that has changed as the page module mounts: its own request, and none of the drawn rows stay', async () => {
  const browser = await chromium!.launch();
  try {
    const tab = await browser.newPage(), errors: string[] = [];
    tab.on('pageerror', (e) => errors.push(String(e)));
    hold();
    expect((await drawn(tab)).rows).toEqual(['One Mail late', 'Two Task']);
    // (another tab writes it)
    await tab.evaluate(() => localStorage.setItem('sn:view', '{"box":"b"}'));
    await mounted(tab);
    await tab.waitForFunction(() => document.querySelector('li')?.textContent === 'Three Task');
    expect(await seen(tab)).toMatchObject({ box: 'b', wait: false, rows: ['Three Task'] });
    expect(asked).toEqual(['a', 'b']);
    expect(errors).toEqual([]);
  } finally { await browser.close(); }
}, 30_000);

test('a day that ends between the draw and the mount: the page module corrects what the clock decided, in the rows as drawn', async () => {
  const browser = await chromium!.launch();
  try {
    const tab = await browser.newPage();
    await tab.addInitScript(() => {
      const D = Date;
      const off = () => ((window as any).later ?? 0);
      (window as any).Date = class extends D { constructor(...a: any[]) { if (a.length) super(...(a as [number])); else super(D.now() + off()); } static override now() { return D.now() + off(); } };
    });
    hold();
    await drawn(tab);
    await tab.evaluate((ms) => { (window as any).later = ms; }, 2 * DAY);
    await mounted(tab);
    expect(await seen(tab)).toMatchObject({ on: `2 on ${day(Date.now() + 2 * DAY)}`, rows: ['One Mail late', 'Two Task late'], kept: [true, true] });
  } finally { await browser.close(); }
}, 30_000);

test('in every engine: a model\'s stored value decides what the draw shows, as at the mount', async () => {
  for (const engine of await engines()) {
    const browser = await engine.type.launch(engine.executablePath ? { executablePath: engine.executablePath } : {});
    try {
      const tab = await browser.newPage(); tab.setDefaultTimeout(5000);
      const shown = () => tab.evaluate(() => ['#week', '#month'].map((x) => document.querySelector(x)?.textContent ?? null).concat(document.querySelector<HTMLInputElement>('input:checked')!.value));
      for (const [value, want] of [[null, ['OneTwo', null, 'week']], ['"month"', [null, 'OneTwo', 'month']]] as const) {
        await tab.addInitScript((v) => { if (v) localStorage.setItem('sn:mode', v); }, value);
        hold();
        await tab.goto(`${base}kept/`, { waitUntil: 'commit' });
        await tab.waitForFunction(() => document.querySelector('b, i'));
        expect(await shown(), engine.name).toEqual(want);
        await mounted(tab);
        expect(await shown(), engine.name).toEqual(want);
      }
    } finally { await browser.close(); }
  }
}, 120_000);
