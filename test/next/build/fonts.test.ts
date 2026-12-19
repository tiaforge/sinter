// @vitest-environment node
// Font preloads on the next back end (task 1.19; docs/proposals/next-backend.md §3.4, D3): none by default; a page that
// preloads fonts (`fonts.preload`) weighing more than its scripts and data (gzip) gets a build warning, one that
// preloads less does not. The fixture's face is the app's own `@font-face`, a file of the size each case needs.
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, type Logger } from 'vite';
import { afterAll, describe, expect, test } from 'vitest';
import sinter from '../../../src/vite.js';
import './on-next.js';
import { pageWeights } from '../../../src/next/build/fonts.js';

const dir = mkdtempSync(join(tmpdir(), 'sinter-next-fonts-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>t</title><link rel="stylesheet" href="/src/app.css"></head><body>
<main data-sn-state="{ n: 1 }"><button data-sn-on-click="n = n + 1">+</button><p data-sn-text="'n=' + n"></p></main>
</body></html>
`;
const CSS = "@font-face { font-family: 'Fixture Sans'; src: url('./fixture.woff2') format('woff2'); font-display: swap; }\nbody { font-family: 'Fixture Sans', sans-serif; }\n";

/** The app built with a font file of `bytes` and `preload` as `fonts.preload`: the page and the build's warnings. */
async function built(name: string, bytes: number, preload: string[] | undefined): Promise<{ html: string; warnings: string[] }> {
  const root = join(dir, name), out = join(dir, `${name}-out`), warnings: string[] = [];
  const put = (f: string, s: string | Buffer) => { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); };
  put('index.html', PAGE);
  put('src/app.css', CSS);
  // (random bytes: incompressible, as a font file is; inlined below 4 kB otherwise)
  put('src/fixture.woff2', randomBytes(bytes));
  const logger = { info() {}, warn: (m: string) => { warnings.push(m); }, warnOnce: (m: string) => { warnings.push(m); }, error() {}, clearScreen() {}, hasErrorLogged: () => false, hasWarned: false } as unknown as Logger;
  await build({
    root, logLevel: 'info', customLogger: logger, plugins: [sinter({ backend: 'next', typecheck: false, ...(preload ? { fonts: { preload } } : {}) })],
    build: { outDir: out, emptyOutDir: true, assetsInlineLimit: 0 },
  });
  return { html: readFileSync(join(out, 'index.html'), 'utf8'), warnings: warnings.filter((w) => /font preloads/.test(w)) };
}

describe('font preloads that outweigh the page', () => {
  test('by default no font is preloaded, and nothing is said', async () => {
    const r = await built('none', 60_000, undefined);
    expect(r.html).not.toContain('as="font"');
    expect(r.warnings).toEqual([]);
  }, 60_000);

  test('a preloaded face heavier than the page\'s script and data: a warning naming the file and both weights', async () => {
    const r = await built('heavy', 60_000, ['Fixture Sans']);
    const href = /<link rel="preload" as="font" type="font\/woff2" href="([^"]+)" crossorigin>/.exec(r.html)?.[1];
    expect(href).toMatch(/^\/assets\/fixture-[\w-]+\.woff2$/);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toMatch(new RegExp(`index\\.html: its font preloads \\(${href!.replace(/[.]/g, '\\.')}\\) weigh 60\\.0 kB, more than the page's scripts and data \\(\\d+\\.\\d kB \\+ 0\\.0 kB gzip\\)`));
  }, 60_000);

  // (the page's scripts: the draw script, 0.4 kB here)
  test('a preloaded face lighter than the page\'s script: no warning', async () => {
    const r = await built('light', 200, ['Fixture Sans']);
    expect(r.html).toContain('as="font"');
    expect(r.warnings).toEqual([]);
  }, 60_000);
});

test('a page\'s weights: its font preloads\' files, its scripts (inline and files, gzip), its JSON data (gzip)', () => {
  const html = `<link rel="preload" as="font" href="/a.woff2" crossorigin><link as="font" rel="preload" href="https://cdn.example/b.woff2">
<link rel="preload" as="script" href="/s.js"><script>${'x();'.repeat(50)}</script><script src="/s.js"></script><script type="application/json" data-sn="1">{"a":1}</script>
<script type="text/x-template">not code</script>`;
  const w = pageWeights(html, (u) => (u === '/a.woff2' ? 5000 : null), (u) => (u === '/s.js' ? 'let a=1;' : null));
  expect(w.fonts).toBe(5000);
  expect(w.preloads).toEqual(['/a.woff2']);
  expect(w.script).toBeGreaterThan(20);
  expect(w.data).toBeGreaterThan(10);
});
