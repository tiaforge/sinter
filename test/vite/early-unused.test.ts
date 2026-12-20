// @vitest-environment node
// SN550: the next back end never runs the app's early module (`src/sinter.early.*`), so a build and the dev server
// say so, and point its `configure(...)` call at the config module; strict builds fail on it. Main runs it: no
// warning there.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, createServer } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function app(early = true) {
  const root = mkdtempSync(join(tmpdir(), 'sinter-early-unused-'));
  dirs.push(root);
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'index.html'), '<!doctype html><html lang="en"><head><title>t</title></head><body><p data-sn-text="$locale"></p></body></html>\n');
  writeFileSync(join(root, 'src/sinter.config.js'), "import { configure } from '@tiaforge-ui/sinter';\nconfigure({ fieldErrors: () => null });\n");
  if (early) writeFileSync(join(root, 'src/sinter.early.js'), "import { configure } from '@tiaforge-ui/sinter';\nconfigure({ locale: { get: () => 'de', set() {} } });\n");
  return root;
}
const logger = (logs: string[]) => ({ info() {}, warn: (m: string) => logs.push(m), warnOnce: (m: string) => logs.push(m), error: (m: string) => logs.push(m), clearScreen() {}, hasErrorLogged: () => false, hasWarned: false });
const sn550 = (logs: string[]) => logs.filter((l) => l.includes('SN550'));

async function built(root: string, backend: 'next' | 'main', strict = false) {
  const logs: string[] = [];
  await build({ root, logLevel: 'info', customLogger: logger(logs), plugins: [sinter({ backend, strict, images: false })], resolve: { alias },
    build: { outDir: join(root, 'dist'), emptyOutDir: true } });
  return sn550(logs);
}

test('SN550: a next build warns that the early module is not run, once, and names the config module', async () => {
  const w = await built(app(), 'next');
  expect(w).toHaveLength(1);
  expect(w[0]).toContain('`src/sinter.early.js` is not run on the next back end');
  expect(w[0]).toContain('Move its `configure(...)` call into the config module (`src/sinter.config.js`)');
  expect(await built(app(false), 'next')).toEqual([]);
  expect(await built(app(), 'main')).toEqual([]);
}, 120_000);

test('SN550: a strict next build fails on it', async () => {
  await expect(built(app(), 'next', true)).rejects.toThrow(/SN550/);
}, 120_000);

test('SN550 in dev: the server reports it at start, and when the file appears', async () => {
  for (const backend of ['next', 'main'] as const) {
    const root = app(), logs: string[] = [];
    const server = await createServer({ root, logLevel: 'info', customLogger: logger(logs), resolve: { alias }, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', plugins: [sinter({ backend, images: false })] });
    try {
      if (backend == 'next') {
        expect(sn550(logs)).toHaveLength(1);
        expect(sn550(logs)[0]).toContain('`src/sinter.early.js` is not run on the next back end');
      } else expect(sn550(logs)).toEqual([]);
    } finally { await server.close(); }
  }
  const root = app(false), logs: string[] = [];
  const server = await createServer({ root, logLevel: 'info', customLogger: logger(logs), resolve: { alias }, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', plugins: [sinter({ backend: 'next', images: false })] });
  try {
    expect(sn550(logs)).toEqual([]);
    const f = join(root, 'src/sinter.early.js');
    writeFileSync(f, "import { configure } from '@tiaforge-ui/sinter';\nconfigure({ locale: { get: () => 'de', set() {} } });\n");
    server.watcher.emit('add', f);
    expect(sn550(logs)).toHaveLength(1);
  } finally { await server.close(); }
}, 60_000);
