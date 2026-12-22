// @vitest-environment node
// An app whose package.json has a `sideEffects` list that names neither module: the config and the early module are
// imported for what they do as they run, so the build keeps both (a bundler drops an import of nothing otherwise, and
// the config's request middleware with it).
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-side-effects-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test.each([['a list', ['*.css']], ['false', false]])('package.json `sideEffects`: %s: the config and the early module stay', async (_, sideEffects) => {
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'x', type: 'module', sideEffects }));
  writeFileSync(join(root, 'src', 'sinter.early.ts'), "document.documentElement.dataset.early = 'EARLY-RAN';\n");
  writeFileSync(join(root, 'src', 'sinter.config.ts'), "import { configure } from '@tiaforge-ui/sinter';\nconfigure({ request: [(r, next) => { r.headers.set('x-config', 'CONFIG-RAN'); return next(r); }] });\n");
  writeFileSync(join(root, 'index.html'), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>x</title></head>
<body><main data-sn-state="{ n: 1 }"><button data-sn-on-click="n++" data-sn-text="n"></button><p data-sn-text="$url.q ?? 'none'"></p></main></body></html>
`);
  await build({ root, configFile: false, logLevel: 'silent', resolve: { alias }, plugins: [sinter()], build: { outDir: join(root, 'dist'), emptyOutDir: true } });
  const assets = join(root, 'dist', 'assets'), code = readdirSync(assets).filter((f) => f.endsWith('.js')).map((f) => ({ f, code: readFileSync(join(assets, f), 'utf8') }));
  expect(code.filter((x) => x.code.includes('EARLY-RAN')).map((x) => x.f)).toEqual([expect.stringMatching(/^sinter-head-/)]);
  expect(code.filter((x) => x.code.includes('CONFIG-RAN'))).toHaveLength(1);
}, 60_000);
