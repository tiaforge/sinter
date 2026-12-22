// @vitest-environment node
// The draw (docs/first-paint.md#the-draw) of lists in rows that are there before the data: a calendar's days, known from
// the start, with events and tasks that arrive one after the other. Each shows as it arrives, in the rows that are there.
import { createServer as http, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Page } from 'playwright';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { engines } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dir = mkdtempSync(join(tmpdir(), 'sinter-draw-late-')), root = join(dir, 'app'), out = join(dir, 'dist');

const DATA: Record<string, unknown> = {
  '/api/events': { mon: [{ t: 'Standup' }, { t: 'Lunch' }], wed: [{ t: 'Review' }] },
  // (a source of `near`, a resource with a `for`: the page module's request, an empty list until then)
  '/api/near': [{ id: 1, day: 'tue', t: 'Trip' }],
  '/api/tasks': { mon: [{ t: 'Pay', done: true }], tue: [{ t: 'Call', done: false }] },
};
/** what is held back, by path (the page module: `page`), and what lets it go */
let site: Server, base = '', asked: string[] = [];
let gates: Record<string, { p: Promise<void>; open: () => void }> = {};
const hold = () => { asked = []; gates = Object.fromEntries([...Object.keys(DATA), 'page', 'draw'].map((k) => { let open = () => {}; const p = new Promise<void>((r) => { open = r; }); return [k, { p, open }]; })); };

beforeAll(async () => {
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src', 'sinter.helpers.ts'), 'export const on = (x: any, day: string, near: any[] = []): any[] => [...(x?.[day] ?? []), ...near.filter((n) => n.day === day)];\n');
  writeFileSync(join(root, 'index.html'), `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Week</title></head>
<body>
<sn-resource name="events" src="/api/events" type="any"></sn-resource>
<sn-resource name="tasks" src="/api/tasks" type="any"></sn-resource>
<main data-sn-state="{ days: ['mon', 'tue', 'wed'], months: [{ ym: '12' }] }">
  <sn-resource name="near" for="m in months" key="id" src="/api/near?m={m.ym}" type="any"></sn-resource>
  <h1 data-sn-text="'Week ' + ($url.week ?? 52)"></h1>
  <template data-sn-for="d in days"><section data-sn-let="{ ev: on(events, d, near), ta: on(tasks, d) }"><template data-sn-text="d"></template>
    <template data-sn-for="e in ev"><p class="event"><template data-sn-text="e.t"></template></p></template>
    <template data-sn-for="t in ta"><p class="task"><b data-sn-text="t.t"></b><template data-sn-if="t.done"><i>done</i></template></p></template>
    <small data-sn-text="ev.length + ta.length"></small></section></template>
</main>
</body>
</html>
`);
  // the days in the page's HTML: the head script renders their rows, the draw fills them; a row starts with a text
  writeFileSync(join(root, 'days.json'), '[{ "d": "mon" }, { "d": "tue" }]');
  writeFileSync(join(root, 'fixed.html'), `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Fixed</title></head>
<body>
<sn-resource name="days" src="file:./days.json" type="any"></sn-resource>
<sn-resource name="events" src="/api/events" type="any"></sn-resource>
<sn-resource name="tasks" src="/api/tasks" type="any"></sn-resource>
<main><template data-sn-for="x in days"><template data-sn-text="x.d + '!'"></template> <template data-sn-for="e in on(events, x.d)"><p class="event" data-sn-text="e.t"></p></template>
  <template data-sn-for="t in on(tasks, x.d)"><p class="task" data-sn-text="t.t"></p></template><input data-sn-attr="{ value: on(events, x.d).length + ' of ' + x.d }"></template></main>
</body>
</html>
`);
  // a month's own days, needed only while the months kept loaded (`near`) lack them: they do as the page starts
  writeFileSync(join(root, 'month.html'), `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Month</title></head>
<body>
<main data-sn-state="{ months: [{ ym: '12' }] }">
  <sn-resource name="events" when="!near.some((n) => n.day === 'mon')" src="/api/events?m={months[0].ym}" type="any"></sn-resource>
  <sn-resource name="near" for="m in months" key="id" src="/api/near?m={m.ym}" type="any"></sn-resource>
  <template data-sn-for="e in on(events, 'mon', near)"><p class="event" data-sn-text="e.t"></p></template>
</main>
</body>
</html>
`);
  // nothing to render or request early but what the HTML preloads
  writeFileSync(join(root, 'only.html'), `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Only</title></head>
<body>
<sn-resource name="events" src="/api/events" type="any"></sn-resource>
<main><template data-sn-for="e in on(events, 'mon')"><p class="event" data-sn-text="e.t + ($url.mark ?? '')"></p></template></main>
</body>
</html>
`);
  // preloaded, with nothing a draw could show: a button's handler reads it
  writeFileSync(join(root, 'none.html'), `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>None</title></head>
<body>
<sn-resource name="events" src="/api/events" type="any"></sn-resource>
<main data-sn-state="{ n: 0 }"><button data-sn-on-click="n = on(events, 'mon').length" data-sn-attr="{ title: null }">Count</button></main>
</body>
</html>
`);
  await build({ root, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, build: { outDir: out, emptyOutDir: true, rollupOptions: { input: [join(root, 'index.html'), join(root, 'fixed.html'), join(root, 'month.html'), join(root, 'only.html'), join(root, 'none.html')] } } });
  site = http(async (req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    if (DATA[path]) { asked.push(path); await gates[path]!.p; res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(DATA[path])); }
    try {
      const body = readFileSync(join(out, path.endsWith('/') ? `${path}index.html` : path));
      if (/\/only-draw-/.test(path)) await gates.draw!.p;
      if (/\/(?:index|fixed|month|only)-(?!ask|head|draw)[\w-]+\.js$/.test(path)) await gates.page!.p;
      res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : 'text/html');
      res.end(body);
    } catch { res.statusCode = 404; res.end(); }
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(site.address() as { port: number }).port}/`;
}, 60_000);
afterAll(() => { for (const g of Object.values(gates)) g.open(); site?.close(); site?.closeAllConnections(); rmSync(dir, { recursive: true, force: true }); });

const seen = (tab: Page) => tab.evaluate(() => [...document.querySelectorAll('section')].map((s) => [s.firstChild!.nextSibling!.textContent || s.childNodes[0]!.textContent, ...[...s.querySelectorAll('p, small')].map((p) => (p.localName === 'small' ? `=${p.textContent}` : `${p.className} ${p.textContent}`))].map((x) => x!.trim()).filter(Boolean).join(', ')));
const events = ['mon, event Standup, event Lunch, =', 'tue, =', 'wed, event Review, ='], tasks = ['mon, task Paydone, =', 'tue, task Call, =', 'wed, ='];
const all = ['mon, event Standup, event Lunch, task Paydone, =3', 'tue, task Call, =1', 'wed, event Review, =1'];

for (const [first, part, then] of [['/api/events', events, '/api/tasks'], ['/api/tasks', tasks, '/api/events']] as const) {
  test(`in every engine: ${first} first, then ${then}, both before the page module, which keeps what is drawn`, async () => {
    for (const engine of await engines()) {
      const browser = await engine.type.launch(engine.executablePath ? { executablePath: engine.executablePath } : {});
      try {
        const tab = await browser.newPage(); tab.setDefaultTimeout(5000);
        const errors: string[] = [];
        tab.on('pageerror', (e) => errors.push(String(e)));
        hold();
        await tab.goto(base, { waitUntil: 'commit' });
        gates[first]!.open();
        await tab.waitForFunction(() => document.querySelector('p'));
        expect(await seen(tab), engine.name).toEqual(part);
        // (marked: the rows, and what is in them)
        await tab.evaluate(() => { for (const x of document.querySelectorAll('section, p')) (x as any).drawn = true; });
        gates[then]!.open();
        await tab.waitForFunction(() => document.querySelector('small')?.textContent === '3');
        expect(await seen(tab), engine.name).toEqual(all);
        const marked = part.join().split('event').length - 1 + part.join().split('task').length - 1 + 3;
        expect(await tab.evaluate(() => [...document.querySelectorAll('section, p')].filter((x) => (x as any).drawn).length), engine.name).toBe(marked);
        await tab.evaluate(() => { for (const x of document.querySelectorAll('section, p')) (x as any).drawn = true; });
        gates.page!.open();
        await tab.waitForFunction(() => (globalThis as any)[Symbol.for('sinter.prefetched')]?.m === 1);
        await tab.evaluate(() => new Promise((r) => setTimeout(r, 50)));
        expect(await seen(tab), engine.name).toEqual(all);
        expect(await tab.evaluate(() => [...document.querySelectorAll('section, p')].every((x) => (x as any).drawn)), engine.name).toBe(true);
        // (`near`'s own request, once the page module runs)
        await expect.poll(() => asked.includes('/api/near'), { timeout: 3000, message: engine.name }).toBe(true);
        // each once; WebKit takes no `<link rel="preload" as="fetch">` for a fetch, so it asks for the preloaded ones again
        expect([...new Set(asked)].sort(), engine.name).toEqual(['/api/events', '/api/near', '/api/tasks']);
        if (engine.name !== 'webkit') expect(asked.length, engine.name).toBe(3);
        gates['/api/near']!.open();
        await tab.waitForFunction(() => document.querySelectorAll('.event').length === 4);
        expect(await seen(tab), engine.name).toEqual([all[0], 'tue, event Trip, task Call, =2', all[2]]);
        expect(errors, engine.name).toEqual([]);
      } finally { await browser.close(); }
    }
  }, 120_000);
}

test('in every engine: rows the head script rendered over embedded data are filled as the data arrives, but for a field the visitor types into', async () => {
  for (const engine of await engines()) {
    const browser = await engine.type.launch(engine.executablePath ? { executablePath: engine.executablePath } : {});
    try {
      const tab = await browser.newPage(); tab.setDefaultTimeout(5000);
      const errors: string[] = [];
      tab.on('pageerror', (e) => errors.push(String(e)));
      hold();
      await tab.goto(`${base}fixed/`, { waitUntil: 'commit' });
      const main = () => tab.evaluate(() => document.querySelector('main')!.textContent!.replace(/\s+/g, ' ').trim()), values = () => tab.evaluate(() => [...document.querySelectorAll('input')].map((x) => x.value));
      await tab.waitForFunction(() => document.querySelectorAll('input').length === 2);
      expect(await main(), engine.name).toBe('mon! tue!');
      await tab.type('input', 'mine');
      gates['/api/tasks']!.open();
      await tab.waitForFunction(() => document.querySelectorAll('.task').length === 2);
      expect(await main(), engine.name).toBe('mon! Paytue! Call');
      gates['/api/events']!.open();
      await tab.waitForFunction(() => document.querySelectorAll('.event').length === 2);
      expect(await main(), engine.name).toBe('mon! StandupLunch Paytue! Call');
      expect(await values(), engine.name).toEqual(['mine0 of mon', '0 of tue']);
      await tab.evaluate(() => { for (const x of document.querySelectorAll('main *')) (x as any).drawn = true; });
      gates.page!.open();
      await tab.waitForFunction(() => (globalThis as any)[Symbol.for('sinter.prefetched')]?.m === 1);
      expect(await main(), engine.name).toBe('mon! StandupLunch Paytue! Call');
      expect(await tab.evaluate(() => [...document.querySelectorAll('main *')].every((x) => (x as any).drawn)), engine.name).toBe(true);
      expect(errors, engine.name).toEqual([]);
    } finally { await browser.close(); }
  }
}, 120_000);

test('in every engine: a request whose `when` reads a resource with a `for` leaves before the page module, which takes its response', async () => {
  for (const engine of await engines()) {
    const browser = await engine.type.launch(engine.executablePath ? { executablePath: engine.executablePath } : {});
    try {
      const tab = await browser.newPage(); tab.setDefaultTimeout(5000);
      const errors: string[] = [];
      tab.on('pageerror', (e) => errors.push(String(e)));
      hold();
      gates['/api/events']!.open();
      await tab.goto(`${base}month/`, { waitUntil: 'commit' });
      const shown = () => tab.evaluate(() => [...document.querySelectorAll('.event')].map((x) => x.textContent));
      await tab.waitForFunction(() => document.querySelector('.event'));
      expect(await shown(), engine.name).toEqual(['Standup', 'Lunch']);
      expect(asked, engine.name).toEqual(['/api/events']);
      await tab.evaluate(() => { for (const x of document.querySelectorAll('.event')) (x as any).drawn = true; });
      gates.page!.open();
      await expect.poll(() => asked.includes('/api/near'), { timeout: 3000, message: engine.name }).toBe(true);
      expect(asked, engine.name).toEqual(['/api/events', '/api/near']);
      expect(await tab.evaluate(() => [...document.querySelectorAll('.event')].every((x) => (x as any).drawn)), engine.name).toBe(true);
      gates['/api/near']!.open();
      await tab.waitForTimeout(100);
      expect(await shown(), engine.name).toEqual(['Standup', 'Lunch']);
      expect(errors, engine.name).toEqual([]);
    } finally { await browser.close(); }
  }
}, 120_000);

test('a page with nothing early but preloaded data gets a draw; one whose data nothing shows gets none', () => {
  const html = (p: string) => readFileSync(join(out, p, 'index.html'), 'utf8');
  expect(html('only')).toMatch(/rel="preload" as="fetch"[^>]*href="\/api\/events"/);
  // nothing in the head that the first paint would wait for
  expect(html('only')).toMatch(/<script async fetchpriority="high" src="\/assets\/only-draw-[\w-]+\.js"><\/script>/);
  expect(html('only')).not.toMatch(/data-sn-draw|<script src=/);
  expect(html('none')).toMatch(/rel="preload" as="fetch"[^>]*href="\/api\/events"/);
  expect(html('none')).not.toMatch(/none-(?:draw|ask)-/);
});

test('in every engine: preloaded data alone is drawn before the page module, which keeps it', async () => {
  for (const engine of await engines()) {
    const browser = await engine.type.launch(engine.executablePath ? { executablePath: engine.executablePath } : {});
    try {
      const tab = await browser.newPage(); tab.setDefaultTimeout(5000);
      const errors: string[] = [];
      tab.on('pageerror', (e) => errors.push(String(e)));
      hold();
      gates['/api/events']!.open();
      gates.draw!.open();
      await tab.goto(`${base}only/?mark=!`, { waitUntil: 'commit' });
      await tab.waitForFunction(() => document.querySelector('.event'));
      await tab.evaluate(() => { for (const x of document.querySelectorAll('.event')) (x as any).drawn = true; });
      gates.page!.open();
      await tab.waitForFunction(() => (globalThis as any)[Symbol.for('sinter.prefetched')]?.m === 1);
      expect(await tab.evaluate(() => [...document.querySelectorAll('.event')].map((x) => `${x.textContent} ${(x as any).drawn}`)), engine.name).toEqual(['Standup! true', 'Lunch! true']);
      // (WebKit takes no preload for a fetch)
      if (engine.name !== 'webkit') expect(asked, engine.name).toEqual(['/api/events']);
      expect(errors, engine.name).toEqual([]);
    } finally { await browser.close(); }
  }
}, 120_000);

test('in every engine: a draw file that comes after the mount does nothing', async () => {
  for (const engine of await engines()) {
    const browser = await engine.type.launch(engine.executablePath ? { executablePath: engine.executablePath } : {});
    try {
      const tab = await browser.newPage(); tab.setDefaultTimeout(5000);
      const errors: string[] = [];
      tab.on('pageerror', (e) => errors.push(String(e)));
      hold();
      gates['/api/events']!.open();
      gates.page!.open();
      await tab.goto(`${base}only/`, { waitUntil: 'commit' });
      await tab.waitForFunction(() => document.querySelectorAll('.event').length === 2);
      await tab.evaluate(() => { for (const x of document.querySelectorAll('.event')) (x as any).mine = true; });
      const n = asked.length, loaded = tab.waitForEvent('load');
      gates.draw!.open();
      await loaded;
      await tab.waitForTimeout(100);
      expect(await tab.evaluate(() => [...document.querySelectorAll('.event')].map((x) => `${x.textContent} ${(x as any).mine}`)), engine.name).toEqual(['Standup true', 'Lunch true']);
      expect(asked.length, engine.name).toBe(n);
      expect(errors, engine.name).toEqual([]);
    } finally { await browser.close(); }
  }
}, 120_000);
