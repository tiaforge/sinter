// What the build makes of the fixture page, and the layout's edge cases.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { chromium } from 'playwright';
import { expect, test } from 'vitest';
import { build } from 'vite';
import sinter from '@tiaforge-ui/sinter/vite';
import { bar, line } from '../sinter/plot.js';

const PKG = resolve(import.meta.dirname, '..');

/** builds an app of its own with these pages: its modules in src/, and the package linked, as a workspace has it */
async function app(pages: Record<string, string>, run: (dist: string, files: string[]) => Promise<void> | void) {
  const root = mkdtempSync(join(tmpdir(), 'sinter-charts-'));
  try {
    cpSync(join(PKG, 'fixtures/visits.json'), join(root, 'visits.json'));
    for (const f of ['sinter.helpers.ts', 'sinter.types.ts']) cpSync(join(PKG, 'fixtures', f), join(root, 'src', f));
    for (const [f, html] of Object.entries(pages)) writeFileSync(join(root, f), html);
    mkdirSync(join(root, 'node_modules/@tiaforge-ui'), { recursive: true });
    symlinkSync(PKG, join(root, 'node_modules/@tiaforge-ui/sinter-charts'), 'dir');
    symlinkSync(join(PKG, 'node_modules/@tiaforge-ui/sinter'), join(root, 'node_modules/@tiaforge-ui/sinter'), 'dir');
    await build({ root, configFile: false, logLevel: 'silent', plugins: [sinter({ libraries: ['@tiaforge-ui/sinter-charts'] })] });
    await run(join(root, 'dist'), readdirSync(join(root, 'dist'), { recursive: true }) as string[]);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('charts over a file are SVG in the HTML, tooltips and table included, and the page ships no JavaScript', () => app(
  { 'index.html': readFileSync(join(PKG, 'fixtures/index.html'), 'utf8') },
  (dist, files) => {
    expect(files.filter((f) => f.endsWith('.js'))).toEqual([]);
    const doc = new JSDOM(readFileSync(join(dist, 'index.html'), 'utf8')).window.document;
    expect([...doc.querySelectorAll('.lines path')].map((p) => p.getAttribute('d')!.split('L').length)).toEqual([12, 12]);
    expect(doc.querySelectorAll('.bar')).toHaveLength(12);
    expect(doc.querySelectorAll('.band .tip')).toHaveLength(24);
    expect(doc.querySelectorAll('figure:first-of-type tbody tr')).toHaveLength(12);
  },
));

test('a live chart has one tooltip, which follows the pointer and the data, and rows only while its table is open', () => app(
  { 'index.html': `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head>
<body data-sn-state="{ rows: [{ t: 'a', v: 1 }, { t: 'b', v: 2 }, { t: 'c', v: null }] }">
  <button data-sn-on-click="rows = [{ t: 'd', v: 4 }, { t: 'e', v: 5000 }]"></button>
  <chart-plot data-sn-with="{ plot: charts.line(rows, { x: 't', y: 'v' }), label: 'Live' }"></chart-plot>
</body></html>` },
  async (dist) => {
    const server = createServer((q, r) => {
      const f = q.url === '/' ? '/index.html' : q.url!;
      try { r.writeHead(200, { 'content-type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html' }).end(readFileSync(join(dist, f))); } catch { r.end(); }
    });
    await new Promise<void>((r) => server.listen(0, r));
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage(), tips = page.locator('.tip'), rows = page.locator('tbody tr');
      await page.goto(`http://localhost:${(server.address() as { port: number }).port}/`);
      const box = (await page.locator('.over').boundingBox())!;
      const point = (x: number) => page.mouse.move(box.x + box.width * x, box.y + 50);
      await point(0.45);
      await expect.poll(() => tips.allTextContents()).toEqual(['b2v']);
      await point(0.98);
      await expect.poll(() => tips.allTextContents()).toEqual(['c–v']);
      // new data under a pointer that stays
      await page.evaluate(() => document.querySelector('button')!.click());
      await expect.poll(() => tips.allTextContents()).toEqual(['e5,000v']);
      await page.mouse.move(0, 0);
      await expect.poll(() => tips.count()).toBe(0);
      expect(await rows.count()).toBe(0);
      await page.locator('summary').click();
      await expect.poll(() => rows.allTextContents()).toEqual(['d4', 'e5,000']);
      await page.locator('summary').click();
      await expect.poll(() => rows.count()).toBe(0);
    } finally { await browser.close(); server.close(); }
  },
));

test('the fixture page checks with no error and no warning', () => {
  const r = spawnSync(process.execPath, [join(PKG, 'node_modules/@tiaforge-ui/sinter/dist/cli.js'), 'check'], { cwd: PKG, encoding: 'utf8' });
  expect(r.stdout + r.stderr).toMatch(/1 page\(s\), 0 error\(s\), 0 warning\(s\)/);
});

test('a missing value is a gap in a line, not a zero', () => {
  const p = line([{ t: 'a', v: 1 }, { t: 'b', v: null }, { t: 'c', v: 3 }, { t: 'd', v: 4 }], { x: 't', y: 'v' });
  expect(p.series[0]!.path).toBe('M0 75M66.67 25L100 0');
  expect(p.bands[1]!.marks[0]).toMatchObject({ y: null, text: '–' });
});

test('negative bars hang from zero, inside the axis', () => {
  const p = bar([{ t: 'a', v: 10 }, { t: 'b', v: -10 }], { x: 't', y: 'v' });
  expect(p.yTicks.map((t) => t.text)).toEqual(['-10', '-5', '0', '5', '10']);
  expect(p.series[0]!.bars.map((b) => [b.y, b.h])).toEqual([[0, 50], [50, 50]]);
});

test('no rows, equal rows and one row lay out without NaN', () => {
  for (const rows of [undefined, [], [{ t: 'a', v: 0 }], [{ t: 'a', v: 5 }, { t: 'b', v: 5 }]]) for (const f of [line, bar]) expect(JSON.stringify(f<{ t: string; v: number }>(rows, { x: 't', y: 'v' }))).not.toMatch(/NaN|Infinity|null/);
});
