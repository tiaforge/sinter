// @vitest-environment node
// `embed: { html }`: the function the build writes for a listed page, run as a server's worker runs it, and its page
// compared with what the browser draws from the data alone. (What a server does with it: packages/sinter-axum/tests/html.rs.)
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rolldown } from 'rolldown';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';

const { JSDOM } = createRequire(import.meta.url)('jsdom') as { JSDOM: new (html: string, options?: object) => { window: Window & typeof globalThis } };
const src = resolve(__dirname, '../../src'), fixture = resolve(__dirname, '../fixtures/server-html');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?([\w-]+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
// the server's `time_zone`
process.env.TZ = 'Europe/Berlin';
const out = realpathSync(mkdtempSync(join(tmpdir(), 'sinter-server-html-'))), app = join(out, 'app');
afterAll(() => rmSync(out, { recursive: true, force: true }));

const logs: string[] = [];
const make = (options: Parameters<typeof sinter>[0], outDir = join(out, 'other')) => {
  const log = (m: string) => { logs.push(m); };
  const customLogger = { info: log, warn: log, warnOnce: log, error: log, clearScreen() {}, hasErrorLogged: () => false, hasWarned: false };
  return build({ root: app, configFile: false, customLogger, resolve: { alias }, plugins: [sinter(options)], build: { outDir, emptyOutDir: true } });
};
const read = (f: string) => readFileSync(join(out, 'dist', f), 'utf8');
const data = JSON.parse(readFileSync(join(fixture, 'data.json'), 'utf8')) as Record<string, unknown>;
interface Manifest { pages: Array<{ data: Array<{ id: number; resource: string }>; html?: { fn: number }; compute?: Array<{ id: number }> }>; compute?: { module: string; worker: string } }
let manifest: Manifest, plain: string, reading: string, own: string, compute: (fn: number, data: unknown[], fresh?: boolean) => string;

beforeAll(async () => {
  const words = join(app, 'node_modules/fake-words');
  cpSync(fixture, app, { recursive: true });
  mkdirSync(words, { recursive: true });
  writeFileSync(join(words, 'package.json'), '{ "name": "fake-words", "version": "1.0.0", "type": "module", "main": "index.js", "sideEffects": false }');
  writeFileSync(join(words, 'index.js'), "export const count = (s) => s.split(' ').filter(Boolean).length;");
  await make({ embed: { html: ['/', '/read/', '/own/'] }, lazy: ['fake-words'], compute: ['text.words'] }, join(out, 'dist'));
  manifest = JSON.parse(read('sinter-embed.json')) as Manifest;
  plain = read('index.html');
  reading = read('read/index.html');
  own = read('own/index.html');
  ({ compute } = await import(/* @vite-ignore */ pathToFileURL(join(out, 'dist', manifest.compute!.module)).href) as { compute: typeof compute });
});

/** without the names' hashes, which change with the runtime */
const unhashed = (s: string) => s.replace(/(\/assets\/[\w.-]+?)-[\w-]{8}\.(js|css)/g, '$1.$2');

test('what stays with the browser is said, with the reason', () => {
  const said = logs.find((l) => l.includes('finished HTML'))!;
  expect(said).toContain('data-sn-for on the page: the HTML parser would move its content');
  expect(said.split('\n')).toHaveLength(2);
});

/** the pages' places in the manifest */
const OWN = 1, READ = 2;
/** the page of data alone, as a server without `html` sends it */
const withData = (page = 0) => manifest.pages[page]!.data.reduce((h, d) => h.replace(`data-sn="${d.id}"></script>`, () => `data-sn="${d.id}">${JSON.stringify(data[d.resource]).replace(/</g, '\\u003c')}</script>`), [plain, own, reading][page]!);
/** the page as its function writes it, with the answers where it leaves room for them; `without`: the resources the server has no answer of */
function finished(page = 0, { answers = data, zone = 'Europe/Berlin' as string | null, without = [] as string[], url = { kind: 'music' } as Record<string, string> } = {}): string {
  const { data: slots, html } = manifest.pages[page]!, none = slots.flatMap((d, i) => (without.includes(d.resource) ? [i] : []));
  const made = compute(html!.fn, [...slots.map((d, i) => (none.includes(i) ? null : structuredClone(answers[d.resource]))), { url, none, zone }], true);
  return slots.reduce((h, d, i) => (none.includes(i) ? h : h.replace(`data-sn="${d.id}"></script>`, () => `data-sn="${d.id}">${JSON.stringify(answers[d.resource]).replace(/</g, '\\u003c')}</script>`)), made);
}
/** a page's module as one script: the pages share a chunk, which jsdom loads none of */
async function bundled(html: string): Promise<string> {
  const name = /src="\/assets\/(index|read|own)[\w-]*\.js" async/.exec(html)![1]!, file = [...(plain + reading + own).matchAll(/src="\/(assets\/[\w-]+\.js)" async/g)].map((m) => m[1]!).find((f) => f.startsWith(`assets/${name}`))!;
  const { output } = await rolldown({ input: join(out, 'dist', file) }).then((b) => b.generate({ codeSplitting: false }));
  // (a lazy chunk's address: nothing loads one here)
  return output[0]!.code.replaceAll('import.meta', '({ url: location.href })');
}
/**
 * the page's elements and texts as they are in the HTML, as the early script leaves them (`early`) or as the page module does
 * (`mounted`); `gone`: how many elements the scripts took out. `then`: what to do before it is read
 */
async function drawn(html: string, run?: 'early' | 'mounted', then?: (w: Window) => void, answers = data): Promise<{ shown: string; gone: number; asked: string[] }> {
  const page = html.replace(/<script src="(\/assets\/[\w.-]+)"><\/script>/g, (_, s: string) => {
    const file = /-head/.exec(s) && [...(plain + reading + own).matchAll(/src="\/(assets\/[^"]+-head-[^"]+)"/g)].map((m) => m[1]!).find((f) => unhashed('/' + f) === unhashed(s));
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
  // the browser's alone: the list the HTML parser would take apart
  const without = browser.replace(/(<p class=boxes>)[\s\S]*/, '$1');
  expect((await drawn(finished())).shown).toBe(without);
  expect((await drawn(finished(), 'early')).shown).toBe(browser);
});

test('the browser keeps the page and does not draw it again, except for the places with something of its own', async () => {
  const mine = finished(), mounted = await drawn(withData(), 'mounted');
  expect(mine).toMatch(/<html[^>]* data-sn-left="8" data-sn-zone="60,/);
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
  const page = finished(READ);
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

test('what only the browser knows is its own: stored state, the clock, a helper that throws', async () => {
  const html = finished(OWN), page = new JSDOM(html).window.document;
  expect(html).toContain('123450 ct');
  // the stored state's place and text, and both lists (a comment says a list's number); not the page around them, nor its button
  const list = (at: string) => (page.querySelector(at)!.firstChild as Comment).data.slice(3), id = (at: string) => page.querySelector(at)!.getAttribute('data-sn');
  expect(page.documentElement.dataset.snLeft!.split(' ')).toEqual([id('.view p'), id('.view'), list('ol'), list('ul')]);
  // the result of a helper the server runs is in the page, and in its placeholder
  expect(page.querySelector('.words')!.textContent).toBe('4');
  expect(page.querySelector(`script[data-sn="${manifest.pages[OWN]!.compute![0]!.id}"]`)!.textContent).toContain('"n":4');
  expect((await drawn(html, 'mounted')).shown).toBe((await drawn(withData(OWN), 'mounted')).shown);
});

test('without an answer, or a time zone the server was given, the page keeps what the browser needs', async () => {
  const some = finished(0, { without: ['shows'] });
  expect(some).toContain('<td>Hall 1</td>');
  expect(some).not.toContain('Late');
  expect(finished(READ, { without: ['venues'] })).not.toContain('>-</script>');
  expect(finished(READ, { zone: null })).not.toContain('>-</script>');
  expect(() => finished(0, { zone: 'Mars/Base' })).toThrow('Mars/Base');
});

test('what is in the data or the address stays text', () => {
  const html = finished(0, { url: { kind: '"<b>$&' }, answers: { ...data, venues: [{ id: 1, name: '</td><script>x()</script> $& $1' }] } });
  expect(html).toContain('title="&quot;&lt;b&gt;$&amp;"');
  expect(html).toContain('<td>&lt;/td&gt;&lt;script&gt;x()&lt;/script&gt; $&amp; $1</td>');
  expect(html).not.toContain('href="javascript:');
});

test('a path that is no page with embedded data, and options it does not work with, are errors', async () => {
  await expect(make({ embed: { html: ['/nowhere'] } })).rejects.toThrow('`/nowhere` is no page with embedded data. Pages with some: `/`, `/own/`, `/read/`');
  expect(() => sinter({ embed: { html: 'x' as never } })).toThrow('takes a list of paths');
  expect(() => sinter({ embed: { html: ['/'] }, firstPaint: false })).toThrow('needs `firstPaint`');
});
