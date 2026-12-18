// @vitest-environment node
// The dev server builds the next-page modules (`/@sinter/swap.js`, `/@sinter/prefetch.js`) from the pages there are:
// when they change, the modules are built again. A change to the content module, whose collections can add or remove
// pages (a tenant axis over a collection), rebuilt the prefetch module but kept a stale swap module, which the other
// watchers rebuilt: a swap to a new tenant's page loaded it instead.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(?!next\/)(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-dev-next-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const content = (keys: string[]) => `import { collection } from '@tiaforge-ui/sinter/content';
export const tenants = collection({ key: 'key', load: () => ${JSON.stringify(keys.map((key) => ({ key })))} });
`;
const files: Record<string, string> = {
  'src/sinter.content.ts': content(['acme']),
  // a site per tenant (docs/static-pages.md#a-site-per-tenant-axes): its pages, and so the swap list, come from a collection
  'index.html': '<!doctype html><html lang="en" data-sn-for="tenant in tenants"><head><title data-sn-text="tenant.key"></title></head><body><sn-resource name="tenants" src="content:tenants"></sn-resource><p data-sn-text="tenant.key"></p></body></html>',
};
for (const [f, text] of Object.entries(files)) { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), text); }
mkdirSync(join(root, 'node_modules'));
symlinkSync(resolve(__dirname, '../../node_modules/typescript'), join(root, 'node_modules/typescript'), 'dir');

test('a change to the content module builds the swap module again, as an HTML change does', async () => {
  const server = await createServer({ root, logLevel: 'silent', resolve: { alias }, server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', plugins: [sinter({ swap: true })] });
  try {
    const swap = async () => (await server.transformRequest('/@sinter/swap.js'))!.code;
    const before = await swap();
    const file = join(root, 'src/sinter.content.ts');
    writeFileSync(file, content(['acme', 'globex']));
    server.watcher.emit('change', file);
    let after = before;
    for (let i = 0; i < 100 && after === before; i++) { await new Promise((r) => setTimeout(r, 50)); after = await swap(); }
    expect(after).toContain('"/globex/"');
  } finally {
    await server.close();
  }
}, 60_000);
