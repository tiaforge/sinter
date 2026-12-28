// @vitest-environment node
// `embed: { html }`: the template of a page, and the page a server fills from it. The fixture (packages/sinter-axum/tests/
// fixtures/html) holds this app's build and the page sinter-axum made of it (its test writes and checks that): here
// the build is compared with today's, and the finished page with what the browser draws from the data alone.
// `UPDATE=1` writes the build anew; then `UPDATE=1 cargo test --features html --test html` in packages/sinter-axum.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { rolldown } from 'rolldown';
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
interface Manifest { pages: Array<{ data: Array<{ id: number; resource: string }>; html?: { head: string; text: string; helpers: string[] } }> }
let manifest: Manifest, plain: string, reading: string, own: string, values: string;

beforeAll(async () => {
  await make({ embed: { html: ['/', '/read/', '/own/', '/values/'], helpers: ['tags', 'stars'] }, apis: { app: { openapi: 'openapi.json', token: { storage: 'local:jwt' } } } }, join(out, 'dist'));
  manifest = JSON.parse(read('sinter-embed.json')) as Manifest;
  plain = read('index.html');
  reading = read('read/index.html');
  own = read('own/index.html');
  values = read('values/index.html');
});

/** without the names' hashes, which change with the runtime */
const unhashed = (s: string) => s.replace(/(\/assets\/[\w.-]+?)-[\w-]{8}\.(js|css)/g, '$1.$2');

test('the build the server test fills is this one', () => {
  const files = { 'index.html': unhashed(plain), 'read/index.html': unhashed(reading), 'own/index.html': unhashed(own), 'values/index.html': unhashed(values), 'sinter-embed.json': unhashed(JSON.stringify(manifest, null, 1)) + '\n', 'data.json': readFileSync(join(app, 'data.json'), 'utf8') };
  if (process.env.UPDATE) { for (const d of ['read', 'own', 'values']) mkdirSync(join(kept, d), { recursive: true }); for (const [f, s] of Object.entries(files)) writeFileSync(join(kept, f), s); }
  for (const [f, s] of Object.entries(files)) expect(readFileSync(join(kept, f), 'utf8')).toBe(s);
});

test('what stays with the browser is said, with the reason', () => {
  const said = logs.find((l) => l.includes('finished HTML'))!;
  expect(said).toContain('text on <small>: `shout()`');
  expect(said).toContain('text on <data>: the format of a number (it is written plainly)');
  expect(said).toContain('for on the page: the HTML parser would move its content');
  expect(said.split('\n')).toHaveLength(4);
});

/** its place in the manifest */
const READ = 2, VALUES = 3;
/** the page of data alone, as a server without `html` sends it */
const withData = (page = 0) => manifest.pages[page]!.data.reduce((h, d) => h.replace(`data-sn="${d.id}"></script>`, () => `data-sn="${d.id}">${JSON.stringify(data[d.resource]).replace(/</g, '\\u003c')}</script>`), [plain, own, reading, values][page]!);
const finished = (page = 'finished') => readFileSync(join(kept, `${page}.html`), 'utf8');
/** a page's module as one script: the pages share a chunk, which jsdom loads none of */
async function bundled(html: string): Promise<string> {
  const name = /src="\/assets\/(index|read|own|values)[\w-]*\.js" async/.exec(html)![1]!, file = [...(plain + reading + own + values).matchAll(/src="\/(assets\/[\w-]+\.js)" async/g)].map((m) => m[1]!).find((f) => f.startsWith(`assets/${name}`))!;
  const { output } = await rolldown({ input: join(out, 'dist', file) }).then((b) => b.generate({ codeSplitting: false }));
  return output[0]!.code;
}
/**
 * the page's elements and texts as they are in the HTML, as the early script leaves them (`early`) or as the page module does
 * (`mounted`); `gone`: how many elements the scripts took out. `then`: what to do before it is read
 */
async function drawn(html: string, run?: 'early' | 'mounted', then?: (w: Window) => void, answers = data): Promise<{ shown: string; gone: number; asked: string[] }> {
  const page = html.replace(/<script src="(\/assets\/[\w.-]+)"><\/script>/g, (_, s: string) => {
    const file = /-head/.exec(s) && [...(plain + reading + own + values).matchAll(/src="\/(assets\/[^"]+-head-[^"]+)"/g)].map((m) => m[1]!).find((f) => unhashed('/' + f) === unhashed(s));
    return run && file ? `<script>${read(file).replace(/<\/script/gi, '<\\/script')}</script>` : '';
  });
  let gone = 0;
  const asked: string[] = [];
  const count = (records: MutationRecord[]) => { for (const r of records) for (const n of r.removedNodes) if (n.nodeType === 1) gone++; };
  const { window } = new JSDOM(page, { url: 'https://example.com/?kind=music', pretendToBeVisual: true, ...(run ? { runScripts: 'dangerously' } : {}), beforeParse(w: Window & typeof globalThis) {
    Object.assign(w, { Request, Response, Headers, AbortController, fetch: async (q: Request) => { const n = new URL(q.url).pathname.slice(5); asked.push(n); return Response.json(answers[n]); } });
    new w.MutationObserver(count).observe(w.document, { childList: true, subtree: true });
  } });
  if (window.document.readyState === 'loading') await new Promise((r) => window.document.addEventListener('DOMContentLoaded', r));
  await new Promise((r) => setTimeout(r, 20));
  if (run === 'mounted') await (window as unknown as { eval(s: string): Promise<void> }).eval(`(async () => {${await bundled(html)}\n})()`);
  await new Promise((r) => setTimeout(r, 20));
  if (then) { then(window); await new Promise((r) => setTimeout(r, 20)); }
  const lines: string[] = [], walk = (n: Node, d: number) => {
    if (n.nodeType === 3 && n.textContent!.trim()) lines.push(' '.repeat(d) + n.textContent!.replace(/\s+/g, ' ').trim());
    if (n.nodeType === 1) { const e = n as Element; lines.push(`${' '.repeat(d)}<${e.localName}${[...e.attributes].filter((a) => a.name !== 'data-sn').map((a) => ` ${a.name}=${a.value.replace(/[\s;]+/g, ' ').replace(/: /g, ':').trim()}`).sort().join('')}>`); }
    n.childNodes.forEach((c) => walk(c, d + 1));
  };
  const comments = window.document.createNodeIterator(window.document.body, 128);
  for (let c; (c = comments.nextNode());) (c as Comment).remove();
  window.document.body.normalize();
  walk(window.document.body, 0);
  const title = window.document.title;
  window.close();
  return { shown: `${title}\n${lines.join('\n')}`, gone, asked };
}

test('the finished page shows what the browser draws from the data', async () => {
  const browser = (await drawn(withData(), 'early')).shown;
  expect(browser).toContain('Late <b>Jazz</b>');
  // the browser's alone: the helper the server doesn't have, how a number is formatted, and the list the HTML parser would take apart
  const plainly = browser.replace(/€([\d,.]+)/g, (_, n: string) => String(+n.replace(',', '')));
  expect(plainly).toContain('1234.5\n');
  const without = plainly.replace(/(<small>)\n +[^<\s].*/g, '$1').replace(/(<p class=boxes>)[\s\S]*/, '$1');
  expect((await drawn(finished())).shown).toBe(without);
  expect((await drawn(finished(), 'early')).shown).toBe(browser);
});

test('values are what they are in JavaScript, where Jinja differs', async () => {
  const browser = (await drawn(withData(VALUES), 'early')).shown;
  expect(browser).toContain('is true, null');
  expect(browser).toContain('1e+21');
  expect((await drawn(finished('finished-values'))).shown).toBe(browser);
});

test('the visitor is a signed-out one', () => {
  expect(finished('finished-own')).toContain('<a href="/sign-in">Sign in</a>');
  expect(finished('finished-own').split('<body')[1]).not.toContain('Checking');
});

test('the head has the scripts and styles, and nothing of the data', () => {
  for (const p of manifest.pages) {
    expect(p.html!.head).toMatch(/^<!DOCTYPE html><html lang="en"><head>[\s\S]*<script/);
    expect(p.html!.head).not.toMatch(/\{[{%]|application\/json/);
  }
  // the title that shows data comes after it
  expect(manifest.pages[READ]!.html!.head).not.toContain('<title');
  expect(manifest.pages[VALUES]!.html!.head).toContain('<title>Values</title>');
});

test('the browser keeps the page and does not draw it again, except for the places with something of its own', async () => {
  // (the list with the helper only the browser has)
  expect(finished()).toContain('<meta data-sn-left="5 8" data-sn-zone="60,');
  const mine = finished().replace('data-sn-left="5 8"', 'data-sn-left="8"'), mounted = await drawn(withData(), 'mounted');
  expect(await drawn(finished(), 'mounted')).toEqual({ ...mounted, gone: 3 });
  // the page module writes what is not there yet (the helper's text) into the rows as they are
  expect(await drawn(mine, 'mounted')).toEqual({ ...mounted, gone: 0 });
  // its rows, branches and texts are the page module's from then on
  const click = (w: Window) => w.document.querySelectorAll('button').forEach((b, i) => { if (i < 2) b.click(); });
  const open = (await drawn(withData(), 'mounted', click)).shown;
  expect(open.match(/\bOpen\b/g)).toHaveLength(1);
  expect(await drawn(mine, 'mounted', click)).toEqual({ shown: open, gone: 0, asked: [] });
  // times of another zone than the visitor's: drawn anew, all of it
  const far = await drawn(mine.replace('data-sn-zone="60,', 'data-sn-zone="540,'), 'mounted');
  expect(far.shown).toBe(mounted.shown);
  expect(far.gone).toBeGreaterThan(3);
});

test('data the page only shows stays out of it, and is loaded when a change needs it', async () => {
  const ids = manifest.pages[READ]!.data.map((d) => d.id);
  // (the page with a button keeps its own: the button's row reads it)
  expect(finished()).not.toContain('>-</script>');
  const page = finished('finished-read');
  for (const id of ids) expect(page).toContain(`data-sn="${id}">-</script>`);
  const mounted = await drawn(withData(READ), 'mounted');
  expect(mounted.shown).toContain('Shows: 3');
  expect(await drawn(page, 'mounted')).toEqual({ ...mounted, gone: 0, asked: [] });
  // a visitor with other times: the texts are written again once the data is there, in the rows as they are
  const far = page.replace(/data-sn-zone="\* [^"]*"/, 'data-sn-zone="* 540,1764631800,1764631800"');
  expect(far).not.toBe(page);
  expect(await drawn(far.replace('12:30 AM', '8:30 AM'), 'mounted')).toEqual({ ...mounted, gone: 0, asked: ['shows', 'venues'] });
  // back online: a reload
  const other = structuredClone(data) as { venues: Array<{ name: string }> };
  other.venues[0]!.name = 'Hall 9';
  const again = await drawn(page, 'mounted', (w) => w.dispatchEvent(new (w as Window & typeof globalThis).Event('online')), other);
  expect(again).toEqual({ shown: mounted.shown.replace(/Hall 1/g, 'Hall 9'), gone: 0, asked: ['shows', 'venues'] });
});

test('a path that is no page with embedded data, and options it does not work with, are errors', async () => {
  await expect(make({ embed: { html: ['/nowhere'] } })).rejects.toThrow('`/nowhere` is no page with embedded data. Pages with some: `/`, `/own/`, `/read/`, `/values/`');
  expect(() => sinter({ embed: { html: 'x' as never } })).toThrow('takes a list of paths');
  expect(() => sinter({ embed: { html: ['/'] }, firstPaint: false })).toThrow('needs `firstPaint`');
});
