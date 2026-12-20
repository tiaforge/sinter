// @vitest-environment node
// The next back end's build is the same whatever order the first-render scripts' dynamic imports resolve in: the
// hooks of a build's dynamic imports run together and finish in any order (on a loaded machine, Caley's build came out
// different: its shared lazy chunk, and from it the pages' first-render files, the nav file and every page). Here an
// alias that delays the lazy packages' resolutions makes them finish in one order, then in the reverse one.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { build, type Alias, type Logger, type Rollup } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../../src/vite.js';
import './on-next.js';

const dir = mkdtempSync(join(tmpdir(), 'sinter-next-lazy-order-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

const PKGS = ['pa', 'pb', 'pc'];

/** The app built with the lazy packages' resolutions delayed by `delay` (ms, by name): every output file. */
async function built(name: string, delay: Record<string, number>): Promise<Map<string, string>> {
  const root = join(dir, name), out = join(root, 'dist');
  const put = (file: string, s: string) => { mkdirSync(join(root, file, '..'), { recursive: true }); writeFileSync(join(root, file), s); };
  // three lazy packages that share a module: the lazy build puts it in a chunk of its own, which each imports
  put('node_modules/shared/package.json', JSON.stringify({ name: 'shared', version: '1.0.0', type: 'module', exports: './index.js' }));
  put('node_modules/shared/index.js', 'export const one = (s) => "<" + s + ">";\nexport const two = (s) => s + s;\nexport const three = (s) => s.toUpperCase();\n');
  for (const [i, p] of PKGS.entries()) {
    put(`node_modules/${p}/package.json`, JSON.stringify({ name: p, version: '1.0.0', type: 'module', exports: './index.js' }));
    put(`node_modules/${p}/index.js`, `import { one, two, three } from 'shared';\nexport function ${p}(s) { return ${['one(two(s))', 'three(one(s))', 'two(three(s))'][i]} + "${p.toUpperCase()}"; }\n`);
  }
  put('src/sinter.helpers.ts', PKGS.map((p) => `import { ${p} } from '${p}';\n`).join('') + `export function words(s: string) { return ${PKGS.map((p) => `${p}(s)`).join(' + ')}; }\n`);
  put('index.html', `<!doctype html><html><head><meta charset="utf-8"><title>p</title></head><body>
<main data-sn-state="{ s: '' }"><button id="go" data-sn-on-click="s = 'x'">go</button><template data-sn-if="s"><p id="out" data-sn-let="{ w: words(s) }" data-sn-text="w"></p></template></main>
</body></html>
`);
  const logger = { info() {}, warn() {}, warnOnce() {}, error() {}, clearScreen() {}, hasErrorLogged: () => false, hasWarned: false } as unknown as Logger;
  const slow: Alias = {
    find: new RegExp(`^(${PKGS.join('|')})$`), replacement: '$1',
    customResolver: async function (this: Rollup.PluginContext, id: string, importer: string | undefined) {
      await new Promise((r) => setTimeout(r, delay[id] ?? 0));
      return this.resolve(id, importer, { skipSelf: true });
    } as unknown as Alias['customResolver'],
  };
  await build({ root, logLevel: 'info', customLogger: logger, resolve: { alias: [slow] }, plugins: [sinter({ backend: 'next', lazy: PKGS, typecheck: false })], build: { outDir: out, emptyOutDir: true } });
  const files = new Map<string, string>();
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else files.set(relative(out, p), readFileSync(p, 'utf8')); } };
  walk(out);
  return files;
}

test('the output does not depend on the order the dynamic imports resolve in', async () => {
  const a = await built('forward', { pa: 0, pb: 60, pc: 120 });
  const b = await built('reverse', { pa: 120, pb: 60, pc: 0 });
  // (the lazy chunks are there: a chunk with each package's code, and the shared one)
  for (const p of PKGS) expect([...a.values()].some((s) => s.includes(p.toUpperCase()))).toBe(true);
  expect([...a.keys()].sort()).toEqual([...b.keys()].sort());
  for (const [f, s] of a) expect(b.get(f), f).toBe(s);
}, 120_000);
