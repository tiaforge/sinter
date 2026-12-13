// @vitest-environment node
// `sinter({ compileHints: true })`: each page's classic script and the shared runtime start with V8's
// `//# allFunctionsCalledOnLoad` (they run at every page load); the scripts loaded when asked for (the navigation
// script, the swap's) do not;
// without the option, nothing changes.
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';

const src = resolve(__dirname, '../../src');
const out = mkdtempSync(join(tmpdir(), 'sinter-hints-'));
// a copy of the fixture of its own: build.test.ts rewrites the fixture's page in place while it runs (and restores
// it), and the two builds compared here must read the same app
const root = join(out, 'app');
cpSync(resolve(__dirname, '../fixtures/vite-app'), root, { recursive: true, filter: (p) => !p.includes('node_modules') });
afterAll(() => { if (!process.env.KEEP) rmSync(out, { recursive: true, force: true }); else console.log(out); });
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?([\w-]+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const HINT = '//# allFunctionsCalledOnLoad\n';

/** a written script, by its name without the hash; `head`: a tag of the page loads it */
type Script = { name: string; code: string; head: boolean };
async function scripts(compileHints: boolean, swap = false): Promise<Script[]> {
  const dir = join(out, String(compileHints) + (swap ? '-swap' : ''));
  await build({ root, logLevel: 'silent', plugins: [sinter({ compileHints, ...(swap ? { swap } : {}) })], resolve: { alias }, build: { outDir: dir, emptyOutDir: true, minify: false } });
  const html = readFileSync(join(dir, 'index.html'), 'utf8'), assets = join(dir, 'assets');
  return readdirSync(assets).filter((f) => f.endsWith('.js')).map((f) => ({ name: f.replace(/-c-[\w-]{8}\.js$/, ''), code: readFileSync(join(assets, f), 'utf8'), head: html.includes(`/assets/${f}"`) }));
}

/** the hinted build against the one without: the scripts in the head hinted once, on the first line, the rest as before */
function compare(off: Script[], on: Script[]) {
  expect(off.some((c) => c.code.includes('allFunctionsCalledOnLoad'))).toBe(false);
  expect(on.map((c) => c.name).sort()).toEqual(off.map((c) => c.name).sort());
  for (const c of on) {
    const before = off.find((o) => o.name === c.name)!;
    if (!c.head) { expect(c.code, c.name).toBe(before.code); continue; }
    expect(c.code.startsWith(HINT), c.name).toBe(true);
    expect(c.code.split('allFunctionsCalledOnLoad').length, c.name).toBe(2);
    expect(c.code.slice(HINT.length), c.name).toBe(before.code);
  }
}

test('the page script and the shared runtime start with the hint once; builds without it are as before', async () => {
  const off = await scripts(false), on = await scripts(true);
  expect(on.filter((c) => c.head).map((c) => c.name).sort()).toEqual(['index', 'sn-rt']);
  compare(off, on);
});

test('a hinted script that loads others starts with the hint too (V8 reads it on the first line only); the script it loads has none', async () => {
  // swaps on: the page loads the navigation script once it has rendered, which loads the rest of the swap when a
  // navigation needs it, classic scripts of their own
  const off = await scripts(false, true), on = await scripts(true, true);
  const rt = on.find((c) => c.name === 'sn-rt')!, page = on.find((c) => c.name === 'index')!, nav = on.find((c) => c.name === 'sn-nav')!;
  expect(page.code).toContain('sn-nav-c-');
  expect(nav.code).toContain('sn-swap-c-');
  expect(rt.code.split('\n')[0]).toBe(HINT.trim());
  expect(page.code.split('\n')[0]).toBe(HINT.trim());
  expect(nav.head).toBe(false);
  expect(on.find((c) => c.name === 'sn-swap')?.head).toBe(false);
  compare(off, on);
});
