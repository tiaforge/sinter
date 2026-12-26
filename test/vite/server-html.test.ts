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
import { numberTable, timeTable } from '../../src/compiler/server-formats.js';
import { serverHtml } from '../../src/server-html.js';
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
interface Manifest { pages: Array<{ data: Array<{ id: number; resource: string }>; html?: { body: unknown[]; shown?: { ids: number[]; roots: number[] } } }> }
let manifest: Manifest, plain: string, reading: string;

beforeAll(async () => {
  await make({ embed: { html: ['/', '/read/'] } }, join(out, 'dist'));
  manifest = JSON.parse(read('sinter-embed.json')) as Manifest;
  plain = read('index.html');
  reading = read('read/index.html');
});

/** without the names' hashes, which change with the runtime */
const unhashed = (s: string) => s.replace(/(\/assets\/[\w.-]+?)-[\w-]{8}\.(js|css)/g, '$1.$2');

test('the build the server test fills is this one', () => {
  const files = { 'index.html': unhashed(plain), 'read/index.html': unhashed(reading), 'sinter-embed.json': unhashed(JSON.stringify(manifest, null, 1)) + '\n', 'data.json': readFileSync(join(app, 'data.json'), 'utf8') };
  if (process.env.UPDATE) { mkdirSync(join(kept, 'read'), { recursive: true }); for (const [f, s] of Object.entries(files)) writeFileSync(join(kept, f), s); }
  for (const [f, s] of Object.entries(files)) expect(readFileSync(join(kept, f), 'utf8')).toBe(s);
});

test('what stays with the browser is said, with the reason', () => {
  const said = logs.find((l) => l.includes('finished HTML'))!;
  expect(said).toContain('the helper `shout()`: `.replace()`');
  expect(said).toContain('data-sn-for on the page: the HTML parser would move its content');
  expect(said.split('\n')).toHaveLength(3);
});

test('dates with a time and numbers are tables in most languages, which the server test reads', () => {
  const numbers: unknown[] = [], times: unknown[] = [], none: string[] = [];
  const formats: Array<Record<string, unknown>> = [{}, { style: 'currency', currency: 'EUR' }, { style: 'currency', currency: 'JPY' }, { style: 'percent', maximumFractionDigits: 1 }, { minimumFractionDigits: 2, maximumFractionDigits: 2 }, { useGrouping: false }, { style: 'unit', unit: 'kilometer' }];
  for (const lang of ['en', 'en-GB', 'de', 'de-CH', 'fr', 'es', 'pl', 'ja', 'en-IN']) {
    for (const o of formats) {
      const t = numberTable(lang, o), f = new Intl.NumberFormat(lang, o as Intl.NumberFormatOptions);
      if (t) numbers.push([t, [0, -0, 7, -0.004, 0.125, 1.005, 999.995, 1234, -1234.5, 9999999.99, 1e21, 1.5e-7].map((n) => [Object.is(n, -0) ? '-0' : String(n), f.format(n)])]); else none.push(`${lang} ${JSON.stringify(o)}`);
    }
    for (const [style, time] of [['medium', 'short'], ['full', 'medium'], [null, 'short'], ['short', 'long']] as const) {
      const t = timeTable(lang, style, time), f = new Intl.DateTimeFormat(lang, { ...(style ? { dateStyle: style } : {}), timeStyle: time, timeZone: 'Europe/Berlin' });
      if (t) times.push([t, ['2026-01-01T00:05:09Z', '2026-07-31T10:59:00Z', '2026-12-31T23:30:59Z', '2024-02-29'].map((d) => [d, f.format(new Date(d))])]); else none.push(`${lang} ${style} ${time}`);
    }
  }
  // a time zone's name (`long`) is no table's
  expect(none.filter((x) => !x.endsWith(' long'))).toEqual([]);
  expect([numberTable('en', { notation: 'compact' }), numberTable('ar-EG', {}), numberTable('en', { style: 'unit', unit: 'kilometer', unitDisplay: 'long' }), timeTable('fa', 'medium', 'short'), numberTable('en', { style: 'currency' })]).toEqual([null, null, null, null, null]);
  const file = join(kept, 'formats.json'), made = JSON.stringify({ numbers, times }) + '\n';
  if (process.env.UPDATE) writeFileSync(file, made);
  expect(readFileSync(file, 'utf8')).toBe(made);
});

test('a helper the server runs is read from its placeholder, by its arguments; a package\'s helper alone is the browser\'s', () => {
  const page = '<!doctype html><html><head><script type="application/json" data-sn="7"></script><script type="application/json" data-sn="8"></script></head><body><p data-sn="1"></p><p data-sn="2"></p><p data-sn="3"></p></body></html>';
  const call = (arg: string) => `$cw(() => $cq(0, "parse", () => [($.$r.${arg})]))`, root = (id: number, f: number) => ({ id, tag: 'p', b: [{ k: 'text' as const, f }] });
  const made = serverHtml(page, { ir: { roots: [root(1, 0), root(2, 1), root(3, 2)], templates: [], cp: [[7, 0, 'parse'], [8, 0, 'parse']], emb: { a: { id: 5, select: null } } }, fns: [`($) => ${call('b')}.n`, `($) => ${call('a')}.n`, '($) => md$parse($.$r.a)'],
    helpers: [], namespaces: { md: ['parse'] }, jobs: [{ id: 7, code: '$.$q(0, "parse", () => [$.$r.a])' }, { id: 8, code: '$.$q(0, "parse", () => [$.$r.b])' }] }, [7, 8], null, () => null)!;
  expect(JSON.stringify(made.template.body)).toContain('["root",1,0,["<p data-sn=\\"1\\">",["t",[".",["result",8],"n"],""],"</p>"]],["root",2,0,["<p data-sn=\\"2\\">",["t",[".",["result",7],"n"],""],"</p>"]],["root",3,1,');
  expect(made.left.join()).toContain("with `sinter({ compute: ['md.parse'] })` the server runs it");
});

/** the page of data alone, as a server without `html` sends it */
const withData = (page = 0) => manifest.pages[page]!.data.reduce((h, d) => h.replace(`data-sn="${d.id}"></script>`, () => `data-sn="${d.id}">${JSON.stringify(data[d.resource]).replace(/</g, '\\u003c')}</script>`), page ? reading : plain);
const finished = (page = 'finished') => readFileSync(join(kept, `${page}.html`), 'utf8');
/** a page's module as one script: the pages share a chunk, which jsdom loads none of */
async function bundled(html: string): Promise<string> {
  const name = /src="\/assets\/(index|read)[\w-]*\.js" async/.exec(html)![1]!, file = [...(plain + reading).matchAll(/src="\/(assets\/[\w-]+\.js)" async/g)].map((m) => m[1]!).find((f) => f.startsWith(`assets/${name}`))!;
  const { output } = await rolldown({ input: join(out, 'dist', file) }).then((b) => b.generate({ codeSplitting: false }));
  return output[0]!.code;
}
/**
 * the page's elements and texts as they are in the HTML, as the early script leaves them (`early`) or as the page module does
 * (`mounted`); `gone`: how many elements the scripts took out. `then`: what to do before it is read
 */
async function drawn(html: string, run?: 'early' | 'mounted', then?: (w: Window) => void, answers = data): Promise<{ shown: string; gone: number; asked: string[] }> {
  const page = html.replace(/<script src="(\/assets\/[\w.-]+)"><\/script>/g, (_, s: string) => {
    const file = /-head/.exec(s) && [...(plain + reading).matchAll(/src="\/(assets\/[^"]+-head-[^"]+)"/g)].map((m) => m[1]!).find((f) => unhashed('/' + f) === unhashed(s));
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
  // the browser's alone: the helper with `.replace()`, and the list the HTML parser would take apart
  const without = browser.replace(/(<small>)\n +[^<\s].*/g, '$1').replace(/(<p class=boxes>)[\s\S]*/, '$1');
  expect((await drawn(finished())).shown).toBe(without);
  expect((await drawn(finished(), 'early')).shown).toBe(browser);
});

test('the browser keeps the page and does not draw it again, except for the places with something of its own', async () => {
  // (the list with the helper only the browser has)
  expect(finished()).toContain('<html data-sn-left="5 8" data-sn-zone="60,');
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
  const { shown, body } = manifest.pages[1]!.html!, ids = manifest.pages[1]!.data.map((d) => d.id);
  expect(shown!.ids).toEqual(ids);
  expect(JSON.stringify(body)).toContain('"for"');
  // (the page with a button keeps its own: the button's row reads it)
  expect(manifest.pages[0]!.html!.shown).toBeUndefined();
  const page = finished('finished-read');
  for (const id of ids) expect(page).toContain(`data-sn="${id}">-</script>`);
  const mounted = await drawn(withData(1), 'mounted');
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
  await expect(make({ embed: { html: ['/nowhere'] } })).rejects.toThrow('`/nowhere` is no page with embedded data. Pages with some: `/`, `/read/`');
  expect(() => sinter({ embed: { html: 'x' as never } })).toThrow('takes a list of paths');
  expect(() => sinter({ embed: { html: ['/'] }, firstPaint: false })).toThrow('needs `firstPaint`');
});
