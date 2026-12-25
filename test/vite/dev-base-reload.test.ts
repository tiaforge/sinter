// @vitest-environment node
// The dev server under a `base`, and what a saved page does in the browser. The scripts sinter writes into a page had the
// base in their addresses already, and Vite's step for the HTML put it in front again: they answered 404. And a saved
// page reloaded only as index.html: Vite names the file (`/visit.html`), which its client compares with the address (`/visit/`).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-dev-base-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const page = (heading: string, path = '') => `<!doctype html><html lang="en"${path && ` data-sn-path="${path}"`}><head><title>t</title></head><body><h1>${heading}</h1></body></html>`;
const files: Record<string, string> = {
  // the stored value is drawn before the page script: the page has an early script
  'index.html': '<!doctype html><html lang="en"><head><title>t</title></head><body data-sn-state="{ big: false }" data-sn-persist="big"><h1>Home</h1><label><input type="checkbox" data-sn-model="big"> Big</label><template data-sn-if="big"><p>Big it is</p></template></body></html>',
  'visit.html': page('Visit'),
  'shows/item.html': page('Show', '/shows/:slug'),
};
for (const [f, text] of Object.entries(files)) { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), text); }

test.each(['/', '/app/'])('every script of a page in dev has the base (%s) once, and loads', async (base) => {
  const server = await createServer({ root, base, logLevel: 'silent', resolve: { alias }, server: { port: 0, hmr: false, ws: false }, plugins: [sinter({ strict: true })] });
  await server.listen();
  try {
    const at = `http://localhost:${(server.httpServer!.address() as { port: number }).port}`;
    const html = await (await fetch(at + base, { headers: { accept: 'text/html' } })).text();
    const scripts = [...html.matchAll(/<script[^>]* src="([^"]*@sinter\/[^"]*)"/g)].map((m) => m[1]!);
    expect(scripts.map((s) => s.replace(/\?.*$/, '')).sort()).toEqual(['early/index.html.js', 'img-check.js', 'index.html.js', 'warn-relay.js'].map((f) => `${base}@sinter/${f}`));
    for (const s of scripts) expect([s, (await fetch(at + s)).status]).toEqual([s, 200]);
  } finally {
    await server.close();
  }
}, 60_000);

test.skipIf(!chromium)('a saved page reloads in the browser, at whatever address it is open', { timeout: 60_000 }, async () => {
  const server = await createServer({ root, logLevel: 'silent', resolve: { alias }, server: { port: 0 }, plugins: [sinter()] });
  await server.listen();
  const browser = await chromium!.launch();
  try {
    const at = `http://localhost:${(server.httpServer!.address() as { port: number }).port}`;
    for (const [address, file] of [['/', 'index.html'], ['/visit/', 'visit.html'], ['/shows/a', 'shows/item.html']] as const) {
      const tab = await browser.newPage();
      const connected = tab.waitForEvent('console', { predicate: (m) => m.text().includes('[vite] connected') });
      await tab.goto(at + address);
      await connected;
      writeFileSync(join(root, file), files[file]!.replace(/<h1>.*<\/h1>/, '<h1>Saved</h1>'));
      await expect.poll(() => tab.textContent('h1').catch(() => ''), { timeout: 10_000, message: address }).toBe('Saved');
      await tab.close();
    }
  } finally {
    await browser.close();
    await server.close();
  }
});
