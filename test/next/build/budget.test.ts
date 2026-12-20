// @vitest-environment node
// `sinter({ firstPaint: { budget } })` on the next back end (SN523): what runs before a page's first drawn frame, its
// draw script and the head file (gzip -9, caps.ts's "bytes before first paint"), over the budget is a warning that names
// the files and the draw's largest modules. Under it, nothing. `firstPaint: false` is main's only: on the next back end it is an error.
// (Strict promotion and `allow`: test/vite/build.test.ts's strict test, on either back end.)
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../../src/vite.js';

const dir = mkdtempSync(join(tmpdir(), 'sinter-next-budget-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
// a draw (the state's text through a helper, which reads the document: it does not fold at build time), and a request
// the head file starts (`$url`)
const put = (f: string, s: string) => { mkdirSync(join(dir, 'app', f, '..'), { recursive: true }); writeFileSync(join(dir, 'app', f), s); };
put('index.html', `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>
<sn-resource name="items" src="/api/items?q={$url.q}" key="id"></sn-resource>
<div data-sn-state="{ name: 'Ada' }"><h1 data-sn-text="shout(name)"></h1><button data-sn-on-click="name = name + '!'">+</button></div>
<ul><template data-sn-for="it in items" data-sn-key="it.id"><li data-sn-text="it.name"></li></template></ul>
</body></html>
`);
put('src/sinter.helpers.js', `const WORDS = ${JSON.stringify(Array.from({ length: 1500 }, (_, i) => `w${i}`).join(' '))}.split(' ');\nexport const shout = (s) => (WORDS.includes(document.title) ? s : s.toUpperCase());\n`);

/** the build's SN523 warnings */
async function warnings(options: Parameters<typeof sinter>[0], name: string): Promise<string[]> {
  const logs: string[] = [];
  const logger = { info: () => {}, warn: (m: string) => { logs.push(m); }, warnOnce: () => {}, error: () => {}, clearScreen: () => {}, hasErrorLogged: () => false, hasWarned: false } as never;
  await build({ root: join(dir, 'app'), customLogger: logger, plugins: [sinter({ backend: 'next', typecheck: false, ...options })], build: { outDir: join(dir, name), emptyOutDir: true } });
  return logs.filter((l) => l.includes('SN523'));
}

test('over the budget: the draw script and the head file, the draw\'s largest modules, and what to do', async () => {
  const [w, ...more] = await warnings({ firstPaint: { budget: 1 } }, 'over');
  expect(more).toEqual([]);
  expect(w).toMatch(/^sinter: warning SN523 first-paint-budget: draw script of index\.html: assets\/index-draw-[\w-]+\.js [\d.]+ kB gzip \+ assets\/app-head-[\w-]+\.js [\d.]+ kB gzip \(shared\), over the first-paint budget of 0\.0 kB\. /);
  expect(w).toContain('It runs before the page\'s first drawn frame: keep heavy helpers and early renderers out of what it draws (`data-sn-early="off"` on the element, or the package in `sinter({ lazy })`), or raise the budget');
  // the largest first: the helper the draw calls (its 8 kB table), then the page's draw code
  expect(w).toMatch(/Largest \(before gzip\): src\/sinter\.helpers\.js [\d.]+ kB, the draw code of index\.html [\d.]+ kB/);
});

test('under the budget (the default, 10 kB): no warning', async () => {
  expect(await warnings({}, 'default')).toEqual([]);
});

test('`firstPaint: false` on the next back end: an error naming what it does instead (CONTRACT.md "Draw pass" 14)', () => {
  expect(() => sinter({ backend: 'next', firstPaint: false })).toThrow(/^sinter\(\{ firstPaint: false \}\) is not an option of the next back end: it gives a page no draw script where the draw would show none of its content/);
  // (`firstPaint: { budget }` stays)
  expect(() => sinter({ backend: 'next', firstPaint: { budget: 5000 } })).not.toThrow();
});
