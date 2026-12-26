// @vitest-environment node
// `embed: { html }`: the template of a page, and the page a server fills from it. The fixture (packages/sinter-axum/tests/
// fixtures/html) holds this app's build and the page sinter-axum made of it (its test writes and checks that): here
// the build is compared with today's, and the finished page with what the browser draws from the data alone.
// `UPDATE=1` writes the build anew; then `UPDATE=1 cargo test --features html --test html` in packages/sinter-axum.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';

const { JSDOM } = createRequire(import.meta.url)('jsdom') as { JSDOM: new (html: string, options?: object) => { window: Window & typeof globalThis } };
const src = resolve(__dirname, '../../src'), app = resolve(__dirname, '../fixtures/server-html'), kept = resolve(__dirname, '../../packages/sinter-axum/tests/fixtures/html');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?([\w-]+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
// the server's `time_zone`
process.env.TZ = 'Europe/Berlin';
const out = mkdtempSync(join(tmpdir(), 'sinter-server-html-'));
afterAll(() => rmSync(out, { recursive: true, force: true }));

const logs: string[] = [];
const make = (options: Parameters<typeof sinter>[0], outDir = join(out, 'other')) => {
  const log = (m: string) => { logs.push(m); };
  const customLogger = { info: log, warn: log, warnOnce: log, error: log, clearScreen() {}, hasErrorLogged: () => false, hasWarned: false };
  return build({ root: app, configFile: false, customLogger, resolve: { alias }, plugins: [sinter(options)], build: { outDir, emptyOutDir: true } });
};
const read = (f: string) => readFileSync(join(out, 'dist', f), 'utf8');
const data = JSON.parse(readFileSync(join(app, 'data.json'), 'utf8')) as Record<string, unknown>;
interface Manifest { pages: Array<{ data: Array<{ id: number; resource: string }>; html?: { body: unknown[] } }> }
let manifest: Manifest, plain: string;

beforeAll(async () => {
  await make({ embed: { html: ['/'] } }, join(out, 'dist'));
  manifest = JSON.parse(read('sinter-embed.json')) as Manifest;
  plain = read('index.html');
});

/** without the names' hashes, which change with the runtime */
const unhashed = (s: string) => s.replace(/(\/assets\/[\w.-]+?)-[\w-]{8}\.(js|css)/g, '$1.$2');

test('the build the server test fills is this one', () => {
  const files = { 'index.html': unhashed(plain), 'sinter-embed.json': unhashed(JSON.stringify(manifest, null, 1)) + '\n', 'data.json': readFileSync(join(app, 'data.json'), 'utf8') };
  if (process.env.UPDATE) { mkdirSync(kept, { recursive: true }); for (const [f, s] of Object.entries(files)) writeFileSync(join(kept, f), s); }
  for (const [f, s] of Object.entries(files)) expect(readFileSync(join(kept, f), 'utf8')).toBe(s);
});

test('what stays with the browser is said, with the reason', () => {
  const said = logs.find((l) => l.includes('finished HTML'))!;
  expect(said).toContain('the helper `shout()`: `.replace()`');
  expect(said).toContain('data-sn-for on the page: the HTML parser would move its content');
  expect(said.split('\n')).toHaveLength(3);
});

/** the page's elements and texts, as the early script leaves them (`run`) or as they are in the HTML */
async function drawn(html: string, run: boolean): Promise<string> {
  const page = html.replace(/<script src="(\/assets\/[\w.-]+)"><\/script>/g, (_, s: string) => {
    const file = /-head/.exec(s) && [...plain.matchAll(/src="\/(assets\/[^"]+-head-[^"]+)"/g)].map((m) => m[1]!).find((f) => unhashed('/' + f) === unhashed(s));
    return run && file ? `<script>${read(file).replace(/<\/script/gi, '<\\/script')}</script>` : '';
  });
  const { window } = new JSDOM(page, { url: 'https://example.com/?kind=music', pretendToBeVisual: true, ...(run ? { runScripts: 'dangerously' } : {}) });
  if (window.document.readyState === 'loading') await new Promise((r) => window.document.addEventListener('DOMContentLoaded', r));
  await new Promise((r) => setTimeout(r, 20));
  const lines: string[] = [], walk = (n: Node, d: number) => {
    if (n.nodeType === 3 && n.textContent!.trim()) lines.push(' '.repeat(d) + n.textContent!.replace(/\s+/g, ' ').trim());
    if (n.nodeType === 1) { const e = n as Element; lines.push(`${' '.repeat(d)}<${e.localName}${[...e.attributes].filter((a) => a.name !== 'data-sn').map((a) => ` ${a.name}=${a.value.replace(/[\s;]+/g, ' ').replace(/: /g, ':').trim()}`).sort().join('')}>`); }
    n.childNodes.forEach((c) => walk(c, d + 1));
  };
  const comments = window.document.createNodeIterator(window.document.body, 128);
  for (let c; (c = comments.nextNode());) (c as Comment).remove();
  window.document.body.normalize();
  walk(window.document.body, 0);
  window.close();
  return lines.join('\n');
}

test('the finished page shows what the browser draws, and the browser draws it anew from there', async () => {
  const withData = manifest.pages[0]!.data.reduce((h, d) => h.replace(`data-sn="${d.id}"></script>`, () => `data-sn="${d.id}">${JSON.stringify(data[d.resource]).replace(/</g, '\\u003c')}</script>`), plain);
  const browser = await drawn(withData, true), finished = readFileSync(join(kept, 'finished.html'), 'utf8');
  expect(browser).toContain('Late <b>Jazz</b>');
  // the browser's alone: the helper with `.replace()`, and the list the HTML parser would take apart
  const without = browser.replace(/(<small>)\n +[^<\s].*/g, '$1').replace(/(<p class=boxes>)[\s\S]*/, '$1');
  expect(await drawn(finished, false)).toBe(without);
  expect(await drawn(finished, true)).toBe(browser);
});

test('a path that is no page with embedded data, and options it does not work with, are errors', async () => {
  await expect(make({ embed: { html: ['/nowhere'] } })).rejects.toThrow('`/nowhere` is no page with embedded data. Pages with some: `/`');
  expect(() => sinter({ embed: { html: 'x' as never } })).toThrow('takes a list of paths');
  expect(() => sinter({ embed: { html: ['/'] }, firstPaint: false })).toThrow('needs `firstPaint`');
});
