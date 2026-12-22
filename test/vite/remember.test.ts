// @vitest-environment node
// A page with `data-sn-remember` in a build with `embed: true`: the manifest tells the server its cookie and parameters
// (version 3, which a layer that does not know them refuses), and the page's head has the place where the server says
// which it took, ahead of every script. e2e/remember runs the pages in browsers.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-remember-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const page = (html: string) => `<!doctype html>
<html lang="en"${html}><head><meta charset="utf-8"><title>x</title></head>
<body><sn-resource name="rows" src="/api/rows?folder={$url.folder}" type="any"></sn-resource><p data-sn-text="rows.length"></p></body></html>
`;
const MARK = '<script type="application/json" data-sn-url></script>';
async function output(name: string, html: string, options: Parameters<typeof sinter>[0]) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'x', type: 'module' }));
  writeFileSync(join(dir, 'index.html'), page(html));
  await build({ root: dir, configFile: false, logLevel: 'silent', resolve: { alias }, plugins: [sinter(options)], build: { outDir: join(dir, 'dist'), emptyOutDir: true } });
  return (f: string) => readFileSync(join(dir, 'dist', f), 'utf8');
}

test('the manifest and the page tell the server what is remembered', async () => {
  const read = await output('embed', ' data-sn-remember="folder"', { embed: true });
  const m = JSON.parse(read('sinter-embed.json'));
  expect(m.version).toBe(3);
  expect(m.pages[0]).toMatchObject({ file: 'index.html', remember: { cookie: 'sn-url-index', params: ['folder'] } });
  const html = read('index.html');
  expect(html.split(MARK)).toHaveLength(2);
  expect(html.indexOf(MARK)).toBeLessThan(html.search(/<script(?! type="application\/json" data-sn-url)/));
}, 60_000);

test('without it, or without a server that fills the data, neither', async () => {
  const [plain, files] = await Promise.all([output('plain', '', { embed: true }), output('files', ' data-sn-remember="folder"', {})]);
  const m = JSON.parse(plain('sinter-embed.json'));
  expect(m.version).toBe(2);
  expect(m.pages[0].remember).toBeUndefined();
  expect(plain('index.html')).not.toContain('data-sn-url');
  expect(files('index.html')).not.toContain('data-sn-url>');
}, 60_000);
