// @vitest-environment node
// SN551: on the next back end, a page whose draw has nothing to paint only because of `data-sn-early="off"` is reported
// by a build and the dev server, naming the page and the use; a page whose draw paints other content, or whose draw is
// empty for other reasons, is not. Main's early script does not draw such a use: no warning there. Never an error in
// strict mode.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, createServer } from 'vite';
import { afterAll, afterEach, beforeEach, expect, test, vi } from 'vitest';
import sinter from '../../src/vite.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
let warns: string[] = [];
beforeEach(() => { warns = []; vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => { warns.push(a.join(' ')); }); });
afterEach(() => { vi.restoreAllMocks(); });
const sn551 = () => warns.filter((w) => w.includes('SN551'));

const page = (body: string) => `<!doctype html>\n<html lang="en">\n<head><title>t</title></head>\n<body>\n  <main data-sn-state="{ k: 1 }">\n    <button data-sn-on-click="k++">k</button>\n    ${body}\n  </main>\n</body>\n</html>\n`;
const PAGES = {
  // the reader is the whole page, and has the attribute
  'index.html': page('<x-card data-sn-with="{ n: k }" data-sn-early="off"></x-card>'),
  // the draw paints the list above the widget
  'below.html': page('<ul><template data-sn-for="x in [k, k + 1]" data-sn-key="x"><li data-sn-text="x"></li></template></ul>\n    <x-card data-sn-with="{ n: k }" data-sn-early="off"></x-card>'),
  // in a closed dialog: nothing drawn with the attribute or without
  'dialog.html': page('<dialog><x-card data-sn-with="{ n: k }" data-sn-early="off"></x-card></dialog>'),
};
function app() {
  const root = mkdtempSync(join(tmpdir(), 'sinter-early-off-'));
  dirs.push(root);
  mkdirSync(join(root, 'src/components'), { recursive: true });
  writeFileSync(join(root, 'src/components/x-card.html'), '<template data-sn-props="{ n: number }"><section><b data-sn-text="n"></b><template data-sn-if="n > 0"><i data-sn-text="n * 2"></i></template></section></template>\n');
  for (const [f, html] of Object.entries(PAGES)) writeFileSync(join(root, f), html);
  return root;
}

async function built(backend: 'next' | 'main', strict = false) {
  const root = app();
  warns = [];
  await build({ root, logLevel: 'silent', plugins: [sinter({ backend, strict, images: false })], resolve: { alias },
    build: { outDir: join(root, 'dist'), emptyOutDir: true, rollupOptions: { input: Object.keys(PAGES).map((f) => join(root, f)) } } });
  return sn551();
}

test('SN551: a next build names the page whose draw the attribute leaves empty, and the use', async () => {
  const w = await built('next');
  expect(w).toHaveLength(1);
  expect(w[0]).toContain('index.html:7:5');
  expect(w[0]).toContain('`data-sn-early="off"` on `<x-card>` leaves this page\'s first paint with nothing the draw renders');
  expect(await built('main')).toEqual([]);
}, 120_000);

test('SN551: a strict next build keeps it a warning', async () => {
  expect(await built('next', true)).toHaveLength(1);
}, 120_000);

test('SN551 in dev: the server reports it as it serves the page', async () => {
  const root = app();
  const server = await createServer({ root, logLevel: 'silent', resolve: { alias }, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', plugins: [sinter({ backend: 'next', images: false })] });
  try {
    for (const f of Object.keys(PAGES)) await server.transformIndexHtml('/' + f, PAGES[f as keyof typeof PAGES]);
    const w = sn551();
    expect(w).toHaveLength(1);
    expect(w[0]).toContain('index.html:7:5');
    expect(w[0]).toContain('on `<x-card>`');
  } finally { await server.close(); }
}, 60_000);
