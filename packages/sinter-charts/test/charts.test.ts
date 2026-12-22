// What the build makes of the fixture page, and the layout's edge cases.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { expect, test } from 'vitest';
import { build } from 'vite';
import sinter from '@tiaforge-ui/sinter/vite';
import { bar, line } from '../sinter/plot.js';

const PKG = resolve(import.meta.dirname, '..');

test('charts over a file are SVG in the HTML, and the page ships no JavaScript', async () => {
  // an app of its own: the fixture page, with its modules in src/ and the package linked, as a workspace has it
  const root = mkdtempSync(join(tmpdir(), 'sinter-charts-')), outDir = join(root, 'dist');
  try {
    for (const f of ['index.html', 'visits.json']) cpSync(join(PKG, 'fixtures', f), join(root, f));
    for (const f of ['sinter.helpers.ts', 'sinter.types.ts']) cpSync(join(PKG, 'fixtures', f), join(root, 'src', f));
    mkdirSync(join(root, 'node_modules/@tiaforge-ui'), { recursive: true });
    symlinkSync(PKG, join(root, 'node_modules/@tiaforge-ui/sinter-charts'), 'dir');
    symlinkSync(join(PKG, 'node_modules/@tiaforge-ui/sinter'), join(root, 'node_modules/@tiaforge-ui/sinter'), 'dir');
    await build({ root, configFile: false, logLevel: 'silent', plugins: [sinter({ libraries: ['@tiaforge-ui/sinter-charts'] })] });
    const files = readdirSync(outDir, { recursive: true }) as string[];
    expect(files.filter((f) => f.endsWith('.js'))).toEqual([]);
    const html = files.filter((f) => f.endsWith('index.html')).map((f) => readFileSync(join(outDir, f), 'utf8')).find((h) => h.includes('<figure'))!;
    const doc = new JSDOM(html).window.document;
    expect([...doc.querySelectorAll('.lines path')].map((p) => p.getAttribute('d')!.split('L').length)).toEqual([12, 12]);
    expect(doc.querySelectorAll('.bar')).toHaveLength(12);
    expect(doc.querySelectorAll('figure:first-of-type tbody tr')).toHaveLength(12);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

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
