// @vitest-environment node
// A component library's messages (docs/libraries.md#words): `messages/<language>.json` in its folder join the app's
// namespace `m` under the library's prefix, for its markup and its modules, in the page's language; the app's message
// files may change any of them, or add a language.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { build, createServer, preview, type Rollup } from 'vite';
import { afterAll, describe, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { compile } from '../../src/compiler/index.js';
import { snapshotOptions } from '../../src/content-node.js';
import { project } from '../../src/project.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const tmp = mkdtempSync(join(tmpdir(), 'sinter-library-messages-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const json = (o: unknown) => JSON.stringify(o);
const plural = (one: string, other: string) => [{ declarations: ['input count', 'local n = count: plural'], selectors: ['n'], match: { 'n=one': one, 'n=*': other } }];
const library: Record<string, string> = {
  'package.json': json({ name: '@t/words', version: '1.0.0', type: 'module', sinter: './sinter', exports: { '.': './sinter/index.ts' }, peerDependencies: { '@tiaforge-ui/sinter': '*' } }),
  'sinter/index.ts': `export * from './sinter.helpers.js';\n`,
  'sinter/sinter.helpers.ts': `import { m } from '@tiaforge-ui/sinter/messages';\nexport const announce = (n: number): string => m.w.moved({ n });\n`,
  'sinter/components/w-list.html': `<template data-sn-props="{ label: string; count: number }"><section><button data-sn-attr="{ 'aria-label': m.w.list.grab({ name: label }) }" data-sn-text="m.w.list.add()"></button><i data-sn-text="m.w.list.items({ count })"></i></section></template>`,
  'sinter/components/w-list.ts': `import { m } from '@tiaforge-ui/sinter/messages';\nimport { WListComponent } from './w-list.html';\nexport class WList extends WListComponent { connected() { this.root.title = m.w.lifted({ name: this.props.label }); } }\n`,
  'sinter/messages/en.json': json({ w: { list: { add: 'Add', grab: 'Move {name}', items: plural('{count} item', '{count} items') }, moved: 'Moved to {n}', lifted: 'Lifted {name}', unused: 'Never shipped' } }),
  'sinter/messages/de.json': json({ w: { list: { add: 'Neu', grab: '{name} verschieben', items: plural('{count} Eintrag', '{count} Einträge') }, moved: 'Verschoben nach {n}', lifted: '{name} angehoben', unused: 'Nie ausgeliefert' } }),
};
const page = `<!doctype html><html lang="en"><head><title>x</title></head><body><sn-resource name="box" src="/api/box"></sn-resource>
<w-list data-sn-with="{ label: 'Tea', count: 1 }"></w-list><b data-sn-text="w.announce(box.n)"></b></body></html>`;
const content = `import { languages } from '@tiaforge-ui/sinter/content';
import { inlang, inlangLocales } from '@tiaforge-ui/sinter/messages/content';
export const locales = languages(({ root }) => inlangLocales('project.inlang', root));
export const messages = inlang();
`;
const inlang = (locales: string[], messages: Record<string, unknown>) => ({
  'project.inlang/settings.json': json({ baseLocale: locales[0], locales }),
  'src/sinter.content.ts': content,
  ...Object.fromEntries(Object.entries(messages).map(([l, m]) => [`messages/${l}.json`, json(m)])),
});
let n = 0;
function app(files: Record<string, string>, lib: Record<string, string> = {}): string {
  const root = join(tmp, `app-${n++}`);
  const all = { 'package.json': json({ type: 'module' }), 'index.html': page, 'src/sinter.helpers.ts': `export * as w from '@t/words';\n`, ...files,
    ...Object.fromEntries(Object.entries({ ...library, ...lib }).map(([k, v]) => [`node_modules/@t/words/${k}`, v])) };
  for (const [f, s] of Object.entries(all)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), s); }
  return root;
}
async function run(root: string, options: object = {}) {
  const warnings: string[] = [];
  await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ typecheck: false, libraries: ['@t/words'], ...options })], build: { outDir: join(root, 'dist'), emptyOutDir: true,
    rollupOptions: { input: [join(root, 'index.html')], onwarn: (w: Rollup.RollupLog) => { warnings.push(w.message); } } } });
  const html = (l = '') => readFileSync(join(root, 'dist', l, 'index.html'), 'utf8');
  const js = () => readdirSync(join(root, 'dist/assets')).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(root, 'dist/assets', f), 'utf8')).join('\n');
  return { html, js, warnings };
}
const dict = (html: string) => JSON.parse(/data-sn-ns="m"[^>]*>([^<]*)</.exec(html)?.[1] ?? 'null');

describe('a build', () => {
  test('the library\'s words in each page\'s language, in markup and modules; the app passes nothing, and only what is called is shipped', async () => {
    const r = await run(app(inlang(['en', 'de'], { en: { hi: 'Hi' }, de: { hi: 'Hallo' } })), { localePrefix: true });
    expect(r.html('en')).toMatch(/<button aria-label="Move Tea">Add<\/button><i>1 item<\/i>/);
    expect(r.html('de')).toMatch(/<button aria-label="Tea verschieben">Neu<\/button><i>1 Eintrag<\/i>/);
    expect(dict(r.html('en'))).toEqual({ 'w.lifted': 'Lifted {name}', 'w.moved': 'Moved to {n}' });
    expect(dict(r.html('de'))).toEqual({ 'w.lifted': '{name} angehoben', 'w.moved': 'Verschoben nach {n}' });
    expect(r.html('en') + r.html('de') + r.js()).not.toMatch(/Never shipped|Nie ausgeliefert/);
  }, 120_000);

  test.skipIf(!chromium)('in a browser: what the component\'s script and the library\'s helper say', async () => {
    const root = app(inlang(['en', 'de'], { en: {}, de: { w: { moved: 'Jetzt auf Platz {n}' } } }));
    await run(root, { localePrefix: true });
    const browser = await chromium!.launch(), server = await preview({ root, logLevel: 'silent', preview: { port: 0 } });
    try {
      const tab = await browser.newPage();
      await tab.route('**/api/box', (r) => r.fulfill({ json: { n: 3 } }));
      await tab.goto(new URL('/de/', server.resolvedUrls!.local[0]).href);
      await tab.waitForSelector('section[title="Tea angehoben"]');
      await tab.waitForFunction(() => document.querySelector('b')!.textContent === 'Jetzt auf Platz 3');
    } finally { await browser.close(); await server.close(); }
  }, 120_000);

  test('the app\'s message files change a word and add a language; what that lacks is the base language\'s, and reported', async () => {
    const root = app(inlang(['en', 'de', 'fr', 'de-AT'], { en: { w: { list: { add: 'Create' } } }, de: {}, fr: { w: { list: { add: 'Ajouter' } } }, 'de-AT': {} }));
    const r = await run(root, { localePrefix: true });
    expect(r.html('en')).toContain('aria-label="Move Tea">Create<');
    // the library's German before the app's English
    expect(r.html('de')).toContain('aria-label="Tea verschieben">Neu<');
    expect(r.html('de-AT')).toContain('aria-label="Tea verschieben">Neu<');
    expect(r.html('fr')).toContain('aria-label="Move Tea">Ajouter<');
    expect(r.warnings.join('\n')).toMatch(/SN522.*5 entries of `m` not in `fr`/);
    expect(r.warnings.join('\n')).not.toMatch(/not in `de/);
    // typed for the app's modules and the library's alike
    expect(readFileSync(join(root, 'src/sinter.namespaces.d.ts'), 'utf8')).toContain('"lifted": (args: { "name": string | number }) => string');
  }, 120_000);

  test('the site\'s base language is none of the library\'s, and a parent language the site does not have', async () => {
    const r = await run(app(inlang(['fr', 'de-CH'], { fr: {}, 'de-CH': {} })), { localePrefix: true });
    expect(r.html('fr')).toContain('aria-label="Move Tea">Add<');
    expect(r.html('de-CH')).toContain('aria-label="Tea verschieben">Neu<');
  }, 120_000);

  test('an app without messages or a content module: the library\'s base language', async () => {
    const r = await run(app({}));
    expect(r.html()).toMatch(/<button aria-label="Move Tea">Add<\/button><i>1 item<\/i>/);
    expect(dict(r.html())).toEqual({ 'w.lifted': 'Lifted {name}', 'w.moved': 'Moved to {n}' });
  }, 120_000);

  test('an app in one language names it with languages()', async () => {
    const r = await run(app({ 'src/sinter.content.ts': `import { languages } from '@tiaforge-ui/sinter/content';\nexport const locales = languages({ base: 'de', list: ['de'] });\n` }));
    expect(r.html()).toContain('aria-label="Tea verschieben">Neu<');
    expect(dict(r.html())).toEqual({ 'w.lifted': '{name} angehoben', 'w.moved': 'Verschoben nach {n}' });
  }, 120_000);

  test('loaded per tenant: the tenant\'s text, then the library\'s in the point\'s language', async () => {
    const root = app({
      ...inlang(['en', 'de'], { en: {}, de: {} }), 'tenants/a/de.json': json({ w: { list: { add: 'Anlegen' } } }),
      'src/sinter.content.ts': content.replace("import { languages }", "import { collection, languages }").replace('inlang();', "inlang({ per: [tenants, locales], tenantFiles: (t: { key: string }) => `./tenants/${t.key}/{locale}.json` });").replace('export const messages', "export const tenants = collection({ key: 'key', load: () => [{ key: 'a' }] });\nexport const messages"),
    });
    const { loadContent } = await import('../../src/content-node.js');
    const { withLibraryMessages } = await import('../../src/library-messages.js');
    const p = project(root, { libraries: ['@t/words'] });
    const c = withLibraryMessages(await loadContent({ root, file: p.contentFile!, command: 'build', readFile: p.readFile, listFiles: p.listFiles, env: {}, configFile: false, mode: 'production', alias }), p.libraries, {})!;
    expect(c.error).toBe(null);
    const texts = (k: string) => Object.fromEntries((c.perPoint.get('messages')!.values.get(k) as Array<{ id: string; m: { p?: string[] } }>).map((e) => [e.id, e.m.p?.[0]]));
    expect(texts('a\0de')).toMatchObject({ 'w.list.add': 'Anlegen', 'w.unused': 'Nie ausgeliefert' });
    expect(texts('a\0en')).toMatchObject({ 'w.list.add': 'Add' });
  }, 120_000);
});

describe('what fails', () => {
  test('a word the library does not have, or a placeholder it gives no value for', async () => {
    await expect(run(app(inlang(['en'], { en: { w: { list: { ad: 'Create' } } } })))).rejects.toThrow(/the app's messages \(en\): `w\.list\.ad` is not in the messages of `@t\/words`, whose prefix `w` is/);
    await expect(run(app(inlang(['en'], { en: { w: { lifted: 'Up: {nme}' } } })))).rejects.toThrow(/`w\.lifted` uses `\{nme\}`, which the library gives no value for \(it gives `\{name\}`\)/);
  }, 120_000);

  test('another namespace `m` in the app', async () => {
    await expect(run(app({ 'src/sinter.helpers.ts': `export * as w from '@t/words';\nexport * as m from './m.js';\n`, 'src/m.ts': 'export const hi = () => "hi";\n' }))).rejects.toThrow(/`@t\/words` has messages .* the helpers module exports a namespace `m`/);
    await expect(run(app({ ...inlang(['en'], { en: {} }), 'src/sinter.content.ts': content.replace('inlang();', "inlang({ namespace: 't' });") }))).rejects.toThrow(/names its messages `t`/);
  }, 120_000);

  test('SN337: the library\'s own files', () => {
    const ds = project(app({}, { 'sinter/messages/en.json': json({ w: { add: 'Add' }, other: 'x' }), 'sinter/messages/de.json': json({ w: { add: 'Neu', more: 'Mehr' } }), 'sinter/messages/fr.json': '{' }), { libraries: ['@t/words'] }).diagnostics;
    expect(ds.map((d) => d.code)).toEqual(['SN337', 'SN337', 'SN337']);
    expect(ds.map((d) => d.message).join('\n')).toMatch(/messages\/en\.json: `other` is not under `w`/);
    expect(ds.map((d) => d.message).join('\n')).toMatch(/messages\/de\.json: `w\.more` is not in messages\/en\.json/);
  });
});

test('sinter check without a snapshot: the library\'s words from its files, typed; a wrong one is SN206', () => {
  const root = app({});
  const p = project(root, { libraries: ['@t/words'] });
  const { helpers, content: c } = snapshotOptions(root, p.contentFile, p.helpers, p.libraries);
  const at = (html: string) => compile(html, { file: join(root, 'index.html'), root, dev: false, readFile: p.readFile, helpers, componentNames: p.componentNames, libraries: p.libraries, ...c, check: true }).diagnostics.map((d) => d.code);
  expect(at('<w-list data-sn-with="{ label: \'a\', count: 1 }"></w-list>')).toEqual([]);
  expect(at('<p data-sn-text="m.w.list.ad()"></p>')).toContain('SN206');
  expect(helpers.namespaces.m!.type).toContain('"grab": (args: { "name": string | number }) => string');
});

test('a library\'s own repository: its messages are typed for its modules', () => {
  const root = join(app({}), 'node_modules/@t/words');
  project(root, { libraries: ['@t/words'] });
  expect(readFileSync(join(root, 'sinter/sinter.namespaces.d.ts'), 'utf8')).toMatch(/declare module '@tiaforge-ui\/sinter\/messages' \{\n {2}interface Entries \{ "w": \{/);
});

test('dev: the library\'s words, and a changed file reloads the pages with the new text', async () => {
  const root = app(inlang(['en', 'de'], { en: {}, de: {} }));
  const server = await createServer({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ typecheck: false, libraries: ['@t/words'] })], server: { port: 0, middlewareMode: true }, appType: 'mpa' });
  try {
    const at = async () => dict(await server.transformIndexHtml('/index.html', page))['w.lifted'];
    expect(await at()).toBe('Lifted {name}');
    const script = await server.transformRequest('/node_modules/@t/words/sinter/components/w-list.ts');
    expect(script!.code).toContain('m.w.lifted');
    const f = join(root, 'node_modules/@t/words/sinter/messages/en.json');
    writeFileSync(f, library['sinter/messages/en.json']!.replace('Lifted', 'Picked up'));
    server.watcher.emit('change', f);
    await expect.poll(at, { timeout: 10_000 }).toBe('Picked up {name}');
  } finally { await server.close(); }
}, 60_000);
