// @vitest-environment node
// A date style on a page in one language, in a real build and every engine: the early script writes it from the
// build's table (src/compiler/date-tables.ts) and the page module leaves it as it is, and neither builds an `Intl`
// date formatter, whose first one costs the document about 10 ms before its first paint. A date with a time is
// `Intl`'s, as before.
import { createServer as http, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { engines } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dir = mkdtempSync(join(tmpdir(), 'sinter-date-tables-'));
const root = join(dir, 'app'), out = join(dir, 'dist');
const listen = (s: Server) => new Promise<number>((r) => s.listen(0, '127.0.0.1', () => r((s.address() as { port: number }).port)));

const posts = [{ id: 1, at: '2026-03-04T12:00:00Z', day: '2026-11-11' }, { id: 2, at: '2025-12-31T12:00:00Z', day: '2024-02-29' }];
const page = (lang: string, row: string) => `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <script type="application/json" data-sn-resource="posts">${JSON.stringify({ posts })}</script>
</head>
<body data-sn-state="{ when: '2026-03-04T12:00:00Z' }">
  <sn-resource name="posts" src="/api/posts" select="posts" key="id" type="any"></sn-resource>
  <ul><template data-sn-for="p in posts"><li>${row}</li></template></ul>
  <p id="when" data-sn-text="date(when, 'long')"></p>
  <button id="go" data-sn-on-click="when = '2027-07-08T12:00:00Z'">later</button>
  <p id="mounted" data-sn-text="$now ? 'mounted' : ''"></p>
</body>
</html>
`;

beforeAll(async () => {
  mkdirSync(root, { recursive: true });
  const dates = '<b data-sn-text="date(p.at, \'long\')"></b> <i data-sn-text="date(p.day)"></i> <u data-sn-text="date(p.at, \'full\')"></u>';
  writeFileSync(join(root, 'index.html'), page('de', dates));
  // a language Chromium has no dates of its own for: the table is the build's
  writeFileSync(join(root, 'is.html'), page('is', dates));
  writeFileSync(join(root, 'time.html'), page('de', '<b data-sn-text="date(p.at, \'long\')"></b> <s data-sn-text="date(p.at, \'medium\', \'short\')"></s>'));
  await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter()], build: { outDir: out, emptyOutDir: true, minify: false, rollupOptions: { input: { index: join(root, 'index.html'), is: join(root, 'is.html'), time: join(root, 'time.html') } } } });
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test('the build: the early file and the page module carry the same tables, for the styles the page uses', () => {
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  const early = readFileSync(join(out, /src="\/(assets\/(?:index|pages)-head-[\w-]+\.js)"/.exec(html)![1]!), 'utf8');
  const module = readFileSync(join(out, /src="\/(assets\/index-[\w-]+\.js)" async/.exec(html)![1]!), 'utf8');
  for (const code of [early, module]) {
    expect(code).toContain('Dezember');
    expect(code).toContain('Donnerstag');
  }
});

test('in every engine: a date style is in the first paint and stays as it is at mount, with no Intl date formatter built', async () => {
  const pageOf = (f: string) => /src="(\/assets\/[\w-]+\.js)" async/.exec(readFileSync(join(out, f), 'utf8'))![1]!;
  const modules = new Set(['index.html', 'is/index.html', 'time/index.html'].map(pageOf));
  let block = false;
  const site = http((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    if (block && modules.has(path)) { res.statusCode = 404; return res.end(); }
    try {
      const body = readFileSync(join(out, path.endsWith('/') ? `${path}index.html` : path));
      res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html');
      res.end(body);
    } catch { res.statusCode = 404; res.end(); }
  });
  const port = await listen(site);
  const texts = () => [...document.querySelectorAll('li')].map((li) => [...li.children].map((x) => x.textContent));
  try {
    for (const { name, type, executablePath } of await engines()) {
      const browser = await type.launch(executablePath ? { executablePath } : {});
      try {
        const open = async (path: string) => {
          const p = await browser.newPage({ timezoneId: 'Europe/Berlin' });
          // every date formatter the document builds, counted
          await p.addInitScript(() => {
            const w = window as any, Real = Intl.DateTimeFormat;
            w.built = 0;
            (Intl as any).DateTimeFormat = new Proxy(Real, { construct: (t, a) => { w.built++; return new (t as any)(...a); }, apply: (t, _, a) => { w.built++; return (t as any)(...a); } });
            w.real = (lang: string, o: object, v: string) => new Real(lang, o).format(new Date(v));
          });
          await p.goto(`http://127.0.0.1:${port}${path}`);
          return p;
        };
        // without the page module: what the early script wrote
        block = true;
        let p = await open('/');
        await p.waitForFunction(() => document.querySelectorAll('li').length == 2);
        const early = await p.evaluate(texts);
        expect(early, name).toEqual([['4. März 2026', '11.11.2026', 'Mittwoch, 4. März 2026'], ['31. Dezember 2025', '29.02.2024', 'Mittwoch, 31. Dezember 2025']]);
        expect(await p.evaluate(() => (window as any).built), name).toBe(0);
        // and it is what this browser's own formatter gives, in the visitor's time zone, a calendar date in UTC
        expect(await p.evaluate(() => { const w = window as any; return [w.real('de', { dateStyle: 'long' }, '2026-03-04T12:00:00Z'), w.real('de', { dateStyle: 'medium', timeZone: 'UTC' }, '2026-11-11'), w.real('de', { dateStyle: 'full' }, '2026-03-04T12:00:00Z')]; }), name).toEqual(early[0]);
        await p.close();
        // with it: the rows are adopted, the texts the same, and still no formatter
        block = false;
        p = await open('/');
        await p.waitForFunction(() => document.querySelector('#mounted')!.textContent == 'mounted');
        expect(await p.evaluate(texts), name).toEqual(early);
        // a date the page module writes: the same table
        expect(await p.textContent('#when'), name).toBe('4. März 2026');
        await p.click('#go');
        await p.waitForFunction(() => document.querySelector('#when')!.textContent == '8. Juli 2027');
        expect(await p.evaluate(() => (window as any).built), name).toBe(0);
        await p.close();
        // a language the browser may have no dates for: the build's table before and after the mount
        p = await open('/is/');
        await p.waitForFunction(() => document.querySelector('#mounted')!.textContent == 'mounted');
        expect(await p.evaluate(texts), name).toEqual([['4. mars 2026', '11. nóv. 2026', 'miðvikudagur, 4. mars 2026'], ['31. desember 2025', '29. feb. 2024', 'miðvikudagur, 31. desember 2025']]);
        expect(await p.evaluate(() => (window as any).built), name).toBe(0);
        await p.close();
        // a date with a time is the browser's formatter's, and the date style beside it still the table's
        p = await open('/time/');
        await p.waitForFunction(() => document.querySelector('#mounted')!.textContent == 'mounted');
        const withTime = await p.evaluate(texts);
        expect(withTime[0]![0], name).toBe('4. März 2026');
        expect(withTime[0]![1], name).toBe(await p.evaluate(() => (window as any).real('de', { dateStyle: 'medium', timeStyle: 'short' }, '2026-03-04T12:00:00Z')));
        expect(await p.evaluate(() => (window as any).built), name).toBeGreaterThan(0);
        await p.close();
      } finally { await browser.close(); }
    }
  } finally { site.close(); }
}, 120_000);
