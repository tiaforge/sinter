// @vitest-environment node
// Incremental builds (`sinter({ incremental: true })`, src/incremental.ts): after every kind of edit a site gets, a build
// that starts from the last one's pages writes what a full build writes, file by file, with the same warnings; and it
// compiles what the edit reaches, not the site. Each site is edited step by step, its kept pages carried along.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { build, createLogger, type Plugin } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { compile, type CompileOptions } from '../../src/compiler/index.js';
import { PageStore } from '../../src/incremental.js';
import sinter, { type SinterOptions } from '../../src/vite.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const tmp = mkdtempSync(join(tmpdir(), 'sinter-incremental-'));
mkdirSync(join(tmp, 'node_modules'));
symlinkSync(resolve(__dirname, '../../node_modules/typescript'), join(tmp, 'node_modules/typescript'), 'dir');
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
afterEach(() => { delete process.env.SN_INCREMENTAL_AUDIT; });
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));

type Files = Record<string, string>;
interface Site { root: string; inputs: string[]; options: SinterOptions; plugins?: Plugin[]; vite?: Record<string, unknown> }
const put = (root: string, files: Files) => { for (const [f, s] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), s); } };
const edit = (root: string, f: string, from: string, to: string) => { const s = readFileSync(join(root, f), 'utf8'); if (!s.includes(from)) throw new Error(`${f} has no ${from}`); writeFileSync(join(root, f), s.replace(from, () => to)); };

async function run(s: Site, incremental: boolean) {
  const lines: string[] = [], logger = createLogger('info'), out = join(tmp, `out-${incremental ? 'inc' : 'full'}`);
  for (const k of ['info', 'warn', 'warnOnce', 'error'] as const) logger[k] = (m: string) => { lines.push(`${k} ${m}`); };
  const warn = vi.spyOn(console, 'warn').mockImplementation((m: string) => { lines.push(`console ${m}`); });
  let failed: string | null = null;
  try {
    await build({ root: s.root, configFile: false, customLogger: logger, resolve: { alias }, plugins: [sinter({ typecheck: false, ...s.options, incremental }), ...(s.plugins ?? [])], ...s.vite, build: { outDir: out, emptyOutDir: true, rollupOptions: { input: Object.fromEntries(s.inputs.map((f) => [f.replace(/\W/g, '-'), join(s.root, f)])) }, ...(s.vite?.build as object) } });
  } catch (e) { failed = (e as Error).message; } finally { warn.mockRestore(); }
  const said = /(\d+) of (\d+) pages unchanged(?:, (\d+) of them left out of Vite)?/.exec(lines.join('\n'));
  return {
    failed, files: failed ? {} : Object.fromEntries(walk(out).sort().map((f) => [relative(out, f), readFileSync(f, 'latin1')])),
    // what the user is told, once each: Vite's own lines (its files, times) are about how the build ran
    lines: [...new Set(lines.filter((l) => /SN\d{3}|: no JavaScript/.test(l)))].sort(),
    kept: said ? +said[1]! : 0, pages: said ? +said[2]! : 0, left: said ? +(said[3] ?? 0) : 0,
  };
}
/** both builds, the same; what the incremental one kept */
async function same(s: Site, fails = false) {
  const inc = await run(s, true), full = await run(s, false);
  if (fails) expect(full.failed).not.toBe(null); else expect(full.failed).toBe(null);
  expect(inc.failed).toBe(full.failed);
  expect(Object.keys(inc.files)).toEqual(Object.keys(full.files));
  for (const f of Object.keys(full.files)) if (inc.files[f] !== full.files[f]) expect(inc.files[f], f).toBe(full.files[f]);
  expect(inc.lines).toEqual(full.lines);
  return { kept: inc.kept, compiled: inc.pages - inc.kept, left: inc.left, failed: inc.failed, files: inc.files, lines: inc.lines };
}

const posts = (n: number) => Array.from({ length: n }, (_, i) => ({ slug: `p${i}`, title: `Post ${i}`, tag: `t${i % 3}`, body: `Text of ${i}.` }));
const LIVE = '<section data-sn-state="{ open: false }"><button data-sn-on-click="open = !open" data-sn-text="open ? \'Hide\' : \'Show\'"></button></section>';
/** a CMS's site: posts, tags and a page with the latest, from collections; markdown notes from files */
const cms = (live: boolean): Files => ({
  'package.json': '{ "name": "site", "type": "module" }',
  'cms.json': JSON.stringify(posts(12)),
  'src/site.css': 'body { color: #123; background: url(./bg.png); }\n.note { border: 1px solid; }\n',
  'src/bg.png': 'P'.repeat(6000),
  'src/sinter.helpers.ts': "export { shout } from './shout.ts';\n",
  'src/shout.ts': "export const shout = (s: string) => s.toUpperCase();\n",
  'src/sinter.content.ts': `import { readFileSync } from 'node:fs';
import { collection } from '@tiaforge-ui/sinter/content';
type Post = { slug: string; title: string; tag: string; body: string };
export const posts = collection<Post>({ key: 'slug', load: ({ root }) => JSON.parse(readFileSync(root + '/cms.json', 'utf8')) });
export const latest = collection({ key: 'slug', load: async ({ get }) => (await get(posts)).slice(0, 3) });
export const tags = collection({ key: 'tag', load: async ({ get }) => { const all = await get(posts); return [...new Set(all.map((p) => p.tag))].map((tag) => ({ tag, items: all.filter((p) => p.tag === tag) })); } });
`,
  'src/layouts/site-layout.html': '<!doctype html><html lang="en" data-sn-props="{ title: string }"><head><meta charset="utf-8"><title data-sn-text="title"></title><link rel="stylesheet" href="/src/site.css"></head><body><nav><a href="/">Home</a> <a href="/tags/t0">posts</a></nav><main><slot></slot></main></body></html>\n',
  'src/components/post-card.html': '<template data-sn-props="{ title: string }"><div><b data-sn-text="shout(title)"></b></div></template>\n<style>\nb { color: teal; }\n</style>\n',
  'index.html': `<site-layout data-sn-with="{ title: 'Home' }"><sn-resource name="latest" src="content:latest"></sn-resource><ul><template data-sn-for="p in latest"><li><a data-sn-attr="{ href: '/blog/' + p.slug }" data-sn-text="p.title"></a></li></template></ul>${live ? '<sn-resource name="hot" src="/api/hot"></sn-resource><p data-sn-text="hot.title"></p>' : ''}</site-layout>\n`,
  'blog/post.html': `<site-layout data-sn-path="/blog/:slug" data-sn-for="post in posts" data-sn-with="{ title: post.title }"><sn-resource name="posts" src="content:posts"></sn-resource><article><post-card data-sn-with="{ title: post.title }"></post-card><p data-sn-text="post.body"></p></article>${live ? LIVE : ''}</site-layout>\n`,
  'tags/tag.html': '<site-layout data-sn-path="/tags/:tag" data-sn-for="t in tags" data-sn-with="{ title: t.tag }"><sn-resource name="tags" src="content:tags"></sn-resource><ul><template data-sn-for="p in t.items"><li><a data-sn-attr="{ href: \'/blog/\' + p.slug }" data-sn-text="p.title"></a></li></template></ul></site-layout>\n',
  'notes/note.html': '<site-layout data-sn-path="/notes/:slug" data-sn-for="note in notes" data-sn-with="{ title: note.title }"><sn-resource name="notes" src="file:../src/notes/*.md"></sn-resource><p class="note" data-sn-text="note.title"></p></site-layout>\n',
  ...Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`src/notes/n${i}.md`, `---\ntitle: Note ${i}\n---\nBody ${i}\n`])),
});
const cmsJson = (root: string, f: (p: ReturnType<typeof posts>) => void) => { const p = JSON.parse(readFileSync(join(root, 'cms.json'), 'utf8')); f(p); writeFileSync(join(root, 'cms.json'), JSON.stringify(p)); };

describe.each([['static pages', false], ['pages with JavaScript', true]])('a site from a CMS, %s', (name, live) => {
  const root = join(tmp, live ? 'live' : 'static');
  const s: Site = { root, inputs: ['index.html', 'blog/post.html', 'tags/tag.html', 'notes/note.html'], options: { site: 'https://example.com', images: false } };
  beforeAll(() => put(root, cms(live)));
  /** the home page, whose data links to it ask for ahead, and the first post, tag and note */
  const always = 1 + 3, all = 1 + 12 + 3 + 5;

  test('the first build compiles every page, the next each template\'s first entry and the pages of their own', async () => {
    expect((await same(s)).kept).toBe(0);
    const again = await same(s);
    expect(again.compiled).toBe(always);
    expect(again.kept).toBe(all - always);
    // (of each set of files two pages stay: with JavaScript every post is one of its own)
    expect(again.left).toBeGreaterThanOrEqual(live ? 3 : 10);
  }, 120_000);
  test('a post\'s text changes: its page', async () => {
    cmsJson(root, (p) => { p[7]!.body = 'New text.'; });
    const r = await same(s);
    // (its tag's page holds its posts too)
    expect(r.compiled).toBe(always + 2);
  }, 120_000);
  test('a post is renamed, one is added first, one is removed', async () => {
    cmsJson(root, (p) => { p[8]!.title = 'Renamed'; });
    expect((await same(s)).compiled).toBeLessThanOrEqual(always + 2);
    cmsJson(root, (p) => { p.unshift({ slug: 'new', title: 'New', tag: 't1', body: 'New' }); });
    expect((await same(s)).compiled).toBeLessThanOrEqual(always + 4);
    cmsJson(root, (p) => { p.splice(5, 1); });
    const r = await same(s);
    expect(r.compiled).toBeLessThanOrEqual(always + 2);
    expect(r.files['blog/p4/index.html']).toBeUndefined();
  }, 180_000);
  test('a markdown file changes, one is added, one goes', async () => {
    edit(root, 'src/notes/n3.md', 'Note 3', 'Note three');
    expect((await same(s)).compiled).toBe(always + 1);
    put(root, { 'src/notes/a.md': '---\ntitle: First\n---\nx\n' });
    // (the first entry is another one now)
    expect((await same(s)).compiled).toBeLessThanOrEqual(always + 1);
    unlinkSync(join(root, 'src/notes/n1.md'));
    expect((await same(s)).compiled).toBe(always);
  }, 180_000);
  test('a component, a layout, a page\'s template: the pages that have it', async () => {
    edit(root, 'src/components/post-card.html', '<b ', '<b class="x" ');
    expect((await same(s)).compiled).toBe(12 + always - 1);
    edit(root, 'tags/tag.html', '<ul>', '<ul class="tags">');
    expect((await same(s)).compiled).toBe(always + 2);
    edit(root, 'src/layouts/site-layout.html', '<main>', '<main id="main">');
    expect((await same(s)).kept).toBe(0);
  }, 180_000);
  test('a stylesheet, a helper, the content module, an option: every page', async () => {
    edit(root, 'src/site.css', '#123', '#456');
    expect((await same(s)).kept).toBe(0);
    edit(root, 'src/shout.ts', 'toUpperCase()', "toUpperCase() + '!'");
    expect((await same(s)).kept).toBe(0);
    edit(root, 'src/sinter.content.ts', 'slice(0, 3)', 'slice(0, 4)');
    expect((await same(s)).kept).toBe(0);
    expect((await same({ ...s, options: { ...s.options, minifyHtml: false } })).kept).toBe(0);
    expect((await same(s)).kept).toBe(0);
  }, 240_000);
  test('an image a stylesheet names changes: the pages stay, with the stylesheet\'s new name', async () => {
    const was = await same(s);
    writeFileSync(join(root, 'src/bg.png'), 'Q'.repeat(6000));
    const r = await same(s);
    expect(r.kept).toBe(was.kept);
    expect(Object.keys(r.files)).not.toEqual(Object.keys(was.files));
  }, 120_000);
  test('the audit passes, and compiles every page', async () => {
    process.env.SN_INCREMENTAL_AUDIT = '1';
    const r = await run(s, true);
    expect(r.failed).toBe(null);
    expect(r.kept).toBe(0);
  }, 120_000);
});

const HEAD = '<!doctype html><html lang="en" data-sn-props="{ title: string }"><head><meta charset="utf-8"><title data-sn-text="title"></title></head><body><main><slot></slot></main></body></html>\n';
const jsonModule = (names: string) => `import { readFileSync } from 'node:fs';
import { collection } from '@tiaforge-ui/sinter/content';
const read = (root: string, f: string) => JSON.parse(readFileSync(root + '/' + f, 'utf8'));
${names.split(' ').map((n) => `export const ${n} = collection({ key: 'slug', load: ({ root }) => read(root, '${n}.json') });`).join('\n')}
`;
const list = (n: number, more: (i: number) => object = () => ({})) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ slug: `p${i}`, title: `Post ${i}`, ...more(i) })));

describe('what a page reads beside its entry', () => {
  test('a page that reads its whole list, or another, is compiled again when that changes; one that links by a component does too', async () => {
    const root = join(tmp, 'whole');
    put(root, {
      'posts.json': list(6, (i) => ({ tag: `t${i % 2}` })), 'authors.json': list(3), 'plain.json': list(6),
      'src/sinter.content.ts': jsonModule('posts authors plain'),
      'src/layouts/site-layout.html': HEAD,
      'src/components/author-list.html': '<template><ul><sn-resource name="authors" src="content:authors"></sn-resource><template data-sn-for="a in authors"><li data-sn-text="a.title"></li></template></ul></template>\n',
      'post.html': '<site-layout data-sn-path="/post/:slug" data-sn-for="post in posts" data-sn-with="{ title: post.title }"><sn-resource name="posts" src="content:posts"></sn-resource><h1 data-sn-text="post.title"></h1><ul><template data-sn-for="p in posts.filter((x) => x.tag === post.tag)"><li data-sn-text="p.title"></li></template></ul></site-layout>\n',
      'plain.html': '<site-layout data-sn-path="/plain/:slug" data-sn-for="post in plain" data-sn-with="{ title: post.title }"><sn-resource name="plain" src="content:plain"></sn-resource><h1 data-sn-text="post.title"></h1><author-list></author-list></site-layout>\n',
    });
    const s: Site = { root, inputs: ['post.html', 'plain.html'], options: { images: false } };
    expect((await same(s)).kept).toBe(0);
    expect((await same(s)).compiled).toBe(2);
    edit(root, 'posts.json', 'Post 3', 'Third');
    expect((await same(s)).compiled).toBe(6 + 1);
    edit(root, 'plain.json', 'Post 3', 'Third');
    expect((await same(s)).compiled).toBe(1 + 2);
    edit(root, 'authors.json', 'Post 1', 'Ada');
    expect((await same(s)).compiled).toBe(1 + 6);
    // the page stops reading the list: compiled for its source, and from then on for its entry only
    edit(root, 'post.html', '<ul><template data-sn-for="p in posts.filter((x) => x.tag === post.tag)"><li data-sn-text="p.title"></li></template></ul>', '');
    expect((await same(s)).compiled).toBe(6 + 1);
    edit(root, 'posts.json', 'Third', 'Post three');
    expect((await same(s)).compiled).toBe(1 + 1 + 1);
  }, 240_000);

  test('a list of hundreds of thousands of values is compared as any other', async () => {
    const root = join(tmp, 'large');
    put(root, {
      'posts.json': list(3), 'plain.json': JSON.stringify([{ slug: 'all', title: 'All', numbers: Array.from({ length: 200000 }, (_, i) => i) }]),
      'src/sinter.content.ts': jsonModule('posts plain'),
      'src/layouts/site-layout.html': HEAD,
      'post.html': '<site-layout data-sn-path="/post/:slug" data-sn-for="post in posts" data-sn-with="{ title: post.title }"><sn-resource name="posts" src="content:posts"></sn-resource><sn-resource name="plain" src="content:plain"></sn-resource><h1 data-sn-text="post.title + plain[0].numbers.length"></h1></site-layout>\n',
    });
    const s: Site = { root, inputs: ['post.html'], options: { images: false } };
    await same(s);
    expect((await same(s)).compiled).toBe(1);
    edit(root, 'plain.json', ',199999]', ']');
    expect((await same(s)).compiled).toBe(3);
  });

  test('images: a page is compiled again when one of its images changes, and its variants are written either way', async () => {
    const root = join(tmp, 'images'), { default: sharp } = await import('sharp');
    const photo = (f: string, w: number, c: string) => sharp({ create: { width: w, height: 400, channels: 3, background: c } }).jpeg().toFile(join(root, f));
    put(root, {
      'posts.json': list(6), 'src/sinter.content.ts': jsonModule('posts'), 'src/layouts/site-layout.html': HEAD,
      'post.html': '<site-layout data-sn-path="/post/:slug" data-sn-for="post in posts" data-sn-with="{ title: post.title }"><sn-resource name="posts" src="content:posts"></sn-resource><h1 data-sn-text="post.title"></h1><img alt="" src="./shared.jpg"><img alt="" data-sn-attr="{ src: \'/img/\' + post.slug + \'.jpg\' }"></site-layout>\n',
      'icon.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
      'other.html': '<site-layout data-sn-path="/other/:slug" data-sn-for="post in posts" data-sn-with="{ title: post.title }"><sn-resource name="posts" src="content:posts"></sn-resource><h1 data-sn-text="post.title"></h1><img alt="" src="./icon.svg"></site-layout>\n',
    });
    mkdirSync(join(root, 'img'));
    await photo('shared.jpg', 600, '#a00');
    for (let i = 0; i < 6; i++) await photo(`img/p${i}.jpg`, 500 + i * 10, '#0a0');
    const s: Site = { root, inputs: ['post.html', 'other.html'], options: {} };
    expect((await same(s)).kept).toBe(0);
    expect((await same(s)).compiled).toBe(2);
    await photo('img/p3.jpg', 700, '#00a');
    await same(s);
    await photo('shared.jpg', 640, '#a0a');
    expect((await same(s)).compiled).toBe(6 + 1);
    // (small: written into the pages by Vite, which no name in them would say)
    edit(root, 'icon.svg', 'width="8"', 'width="9"');
    const r = await same(s);
    expect(r.compiled).toBe(2);
  }, 240_000);

  test('languages: an entry, a message, a language', async () => {
    const root = join(tmp, 'languages');
    put(root, {
      'posts.en.json': list(4), 'posts.de.json': list(3, (i) => ({ title: `Beitrag ${i}` })),
      'src/sinter.content.ts': `import { readFileSync } from 'node:fs';
import { collection, languages, namespace } from '@tiaforge-ui/sinter/content';
export const locales = languages({ base: 'en', list: ['en', 'de'] });
const text = { en: [{ id: 'by', text: 'By [who]' }], de: [{ id: 'by', text: 'Von [who]' }] };
export const legal = namespace({ name: 'legal', format: '/src/legal-format.ts', perLocale: true, load: ({ locale }) => text[locale] });
export const posts = collection({ key: 'slug', perLocale: true, load: ({ root, locale }) => JSON.parse(readFileSync(root + '/posts.' + locale + '.json', 'utf8')) });
`,
      'src/legal-format.ts': "export function format(entry, args, locale) { return entry.text.replace(/\\[(\\w+)\\]/g, (_, k) => String(args?.[k] ?? '')); }\n",
      'src/layouts/site-layout.html': HEAD,
      'index.html': '<site-layout data-sn-with="{ title: \'Home\' }"><p data-sn-text="legal.by({ who: \'us\' })"></p></site-layout>\n',
      'post.html': '<site-layout data-sn-path="/post/:slug" data-sn-for="post in posts" data-sn-with="{ title: post.title }"><sn-resource name="posts" src="content:posts"></sn-resource><h1 data-sn-text="post.title"></h1><p data-sn-text="legal.by({ who: post.slug })"></p></site-layout>\n',
    });
    const s: Site = { root, inputs: ['index.html', 'post.html'], options: { images: false, localePrefix: true, messages: false, site: 'https://example.com' } };
    expect((await same(s)).kept).toBe(0);
    const again = await same(s);
    expect(again.kept).toBeGreaterThanOrEqual(5);
    edit(root, 'posts.de.json', 'Beitrag 1', 'Erster');
    expect((await same(s)).compiled).toBe(again.compiled + 1);
    // an entry in one more language: its page in the other one links to it
    edit(root, 'posts.de.json', '[', '[{"slug":"p3","title":"Dritter"},');
    await same(s);
    edit(root, 'src/sinter.content.ts', 'Von [who]', 'Durch [who]');
    expect((await same(s)).kept).toBe(0);
    edit(root, 'src/legal-format.ts', "?? ''", "?? '?'");
    expect((await same(s)).kept).toBe(0);
  }, 240_000);
});

describe('what a full build says, an incremental one says', () => {
  const site = (name: string, more: Files = {}): Site => {
    const root = join(tmp, name);
    put(root, {
      'posts.json': list(5, (i) => ({ prev: i ? `p${i - 1}` : null })), 'src/sinter.content.ts': jsonModule('posts'), 'src/layouts/site-layout.html': HEAD,
      'post.html': '<site-layout data-sn-path="/post/:slug" data-sn-for="post in posts" data-sn-with="{ title: post.title }"><sn-resource name="posts" src="content:posts"></sn-resource><h1 data-sn-text="post.title"></h1><template data-sn-if="post.prev"><a data-sn-attr="{ href: \'/post/\' + post.prev }">Before</a></template></site-layout>\n',
      ...more,
    });
    return { root, inputs: ['post.html'], options: { images: false } };
  };
  test('a link to an entry that is gone fails the build though its page is the same (SN343), and the next build starts from the last that worked', async () => {
    const s = site('gone'), before = readFileSync(join(s.root, 'posts.json'), 'utf8');
    await same(s);
    writeFileSync(join(s.root, 'posts.json'), JSON.stringify((JSON.parse(before) as Array<{ slug: string }>).filter((p) => p.slug !== 'p2')));
    expect((await same(s, true)).failed).toContain('SN343');
    writeFileSync(join(s.root, 'posts.json'), before);
    expect((await same(s)).compiled).toBe(1);
  }, 120_000);
  test('a warning of a kept page is printed again', async () => {
    const s = site('warned', { 'post.html': '<site-layout data-sn-path="/post/:slug" data-sn-for="post in posts" data-sn-with="{ title: post.title }"><sn-resource name="posts" src="content:posts"></sn-resource><h1 data-sn-text="post.title"></h1><sn-resource name="none" src="file:./none/*.md"></sn-resource></site-layout>\n' });
    const first = await same(s);
    expect(first.lines.some((l) => /SN539/.test(l))).toBe(true);
    const r = await same(s);
    expect(r.compiled).toBe(1);
    expect(r.lines).toEqual(first.lines);
    // a file the glob had none of
    put(s.root, { 'none/a.md': 'x\n' });
    expect((await same(s)).kept).toBe(0);
  }, 120_000);
  test('type errors: the pages are checked when a type changes', async () => {
    const s = site('typed', {
      'tsconfig.json': '{ "compilerOptions": { "strict": true, "target": "esnext", "module": "esnext", "moduleResolution": "bundler", "skipLibCheck": true } }',
      'src/sinter.types.ts': 'export interface Post { slug: string; title: string; prev: string | null }\n',
      'post.html': '<site-layout data-sn-path="/post/:slug" data-sn-for="post in posts" data-sn-with="{ title: post.title }"><sn-resource name="posts" src="content:posts" type="Post"></sn-resource><h1 data-sn-text="post.title.toUpperCase()"></h1></site-layout>\n',
    });
    s.options = { images: false, typecheck: true };
    await same(s);
    expect((await same(s)).compiled).toBe(1);
    edit(s.root, 'src/sinter.types.ts', 'title: string', 'title: number');
    expect((await same(s, true)).failed).toMatch(/SN208/);
    expect((await same(s, true)).failed).toMatch(/SN208/);
    edit(s.root, 'src/sinter.types.ts', 'title: number', 'title: string');
    // (the builds that failed wrote over the pages)
    expect((await same(s)).kept).toBe(0);
    expect((await same(s)).compiled).toBe(1);
  }, 240_000);
});

describe('how it is built', () => {
  const site = (name: string): Site => {
    const root = join(tmp, name);
    put(root, {
      'posts.json': list(6), 'src/sinter.content.ts': jsonModule('posts'), 'src/site.css': 'h1 { color: red; }\n', 'src/post.css': 'h1 { margin: 0; }\n',
      'src/layouts/site-layout.html': HEAD.replace('</head>', '<link rel="stylesheet" href="/src/site.css"><slot name="head"></slot></head>'),
      'post.html': '<site-layout data-sn-path="/post/:slug" data-sn-for="post in posts" data-sn-with="{ title: post.title }"><sn-resource name="posts" src="content:posts"></sn-resource><link slot="head" rel="stylesheet" href="/src/post.css"><h1 data-sn-text="post.title"></h1></site-layout>\n',
      'about.html': '<site-layout data-sn-with="{ title: \'About\' }"><h1>About</h1></site-layout>\n',
    });
    return { root, inputs: ['post.html', 'about.html'], options: { images: false } };
  };
  test.each([['a relative base', { base: './' }], ['a base path', { base: '/site/' }], ['its own asset names', { build: { rollupOptions: { output: { assetFileNames: 'static/[name].[hash][extname]' } } } }]])('%s: pages left out of Vite name its files as it does', async (name, vite) => {
    const s = { ...site(name.replace(/\W/g, '-')), vite };
    await same(s);
    const r = await same(s);
    expect(r.left).toBe(3);
    edit(s.root, 'posts.json', 'Post 3', 'Third');
    expect((await same(s)).left).toBe(2);
  }, 120_000);
  test('another plugin\'s HTML hook, a manifest: every page goes through Vite, from what was kept', async () => {
    const s = site('hooked');
    s.plugins = [{ name: 'stamp', transformIndexHtml: (html) => html.replace('</body>', '<!-- stamped --></body>') }];
    await same(s);
    const r = await same(s);
    expect([r.compiled, r.kept, r.left]).toEqual([2, 5, 0]);
    expect(r.files['post/p4.html']).toContain('<!-- stamped -->');
    const m = { ...site('manifest'), vite: { build: { manifest: true } } };
    await same(m);
    expect((await same(m)).left).toBe(0);
  }, 120_000);
  test('a store that does not read is a full build; without the option none is kept', async () => {
    const s = site('damaged'), dir = join(s.root, 'node_modules/.cache/sinter/pages');
    await run(s, false);
    expect(existsSync(dir)).toBe(false);
    await same(s);
    for (const f of readdirSync(dir)) if (f.endsWith('.page')) writeFileSync(join(dir, f), 'x');
    expect((await same(s)).kept).toBe(0);
    writeFileSync(join(dir, 'index'), 'x');
    expect((await same(s)).kept).toBe(0);
    for (const f of readdirSync(dir)) if (f.endsWith('.html')) unlinkSync(join(dir, f));
    expect((await same(s)).left).toBe(0);
    // what no page is any more goes
    const n = readdirSync(dir).length;
    writeFileSync(join(s.root, 'posts.json'), list(3));
    await same(s);
    expect(readdirSync(dir).length).toBeLessThan(n);
  }, 120_000);
  test('the config, and a native addon a script it imports from outside the project loads: every page is compiled again', async () => {
    const s = site('addon');
    put(tmp, { 'tool/index.mjs': "import { createRequire } from 'node:module';\nexport const load = () => createRequire(import.meta.url)('./tool.node');\n", 'tool/tool.node': 'one' });
    put(s.root, { 'vite.config.mjs': `import { load } from '../tool/index.mjs';\nexport default { define: { TOOL: JSON.stringify(typeof load) }, resolve: { alias: [${alias.map((a) => `{ find: ${a.find}, replacement: ${JSON.stringify(a.replacement)} }`).join(', ')}] } };\n` });
    s.vite = { configFile: join(s.root, 'vite.config.mjs') };
    await same(s);
    expect((await same(s)).kept).toBe(5);
    put(tmp, { 'tool/tool.node': 'two' });
    expect((await same(s)).kept).toBe(0);
    expect((await same(s)).kept).toBe(5);
  });

  test('another compiler: none of the pages sinter\'s own compiled are used, nor the other way round', async () => {
    const s = site('compiler'), { version } = JSON.parse(readFileSync(resolve(__dirname, '../../package.json'), 'utf8')) as { version: string };
    // (one that leaves out what a page read of its list: an entry's edit compiles all of the list's pages)
    const other = { name: 'other', sinter: version, compile: (html: string, { track: _, ...o }: CompileOptions) => { const r = compile(html, o); return { ...r, html: r.html.replace('</body>', '<!-- other --></body>') }; } };
    const own = s.options;
    await same(s);
    s.options = { ...own, compiler: other };
    const first = await same(s);
    expect(first.kept).toBe(0);
    expect((await same(s)).kept).toBeGreaterThanOrEqual(5);
    edit(s.root, 'posts.json', 'Post 3', 'Third');
    expect((await same(s)).compiled).toBeGreaterThanOrEqual(6);
    s.options = own;
    expect((await same(s)).kept).toBe(0);
  }, 60_000);

  test('a folder many pages read is listed once a build', () => {
    const files = ['/app/posts/a.md', '/app/posts/b.md', '/app/posts/c.txt'], listed: string[] = [];
    const store = () => new PageStore({
      dir: join(tmp, 'listed-once'), root: '/app', epoch: () => 'e', imageInfo: () => null, refused: (why) => { throw new Error(why); },
      readFile: (f) => f, listFiles: (d) => { listed.push(d); return files; },
    });
    const go = (s: PageStore) => Array.from({ length: 5 }, (_, i) => s.compile(
      { rel: `p${i}.html`, source: '/app/p.html', locale: undefined, html: '<p>', options: { file: `/app/p${i}.html` } as CompileOptions, always: false },
      () => ({ html: `<p>${i}`, files: [], globs: [{ dir: '/app/posts', match: '^[^/]*\\.md$' }], diagnostics: [], static: true }) as never));
    const first = store();
    go(first);
    first.commit();
    expect([listed.splice(0), first.count]).toEqual([['/app/posts'], { kept: 0, compiled: 5 }]);
    const next = store();
    expect(go(next).map((o) => o.html)).toEqual(Array.from({ length: 5 }, (_, i) => `<p>${i}`));
    expect([listed.splice(0), next.count]).toEqual([['/app/posts'], { kept: 5, compiled: 0 }]);
    // (a file the glob does not have changes nothing, one it has does)
    files.push('/app/posts/d.txt');
    const third = store(); go(third);
    expect(third.count.kept).toBe(5);
    files.push('/app/posts/d.md');
    const fourth = store(); go(fourth);
    expect(fourth.count.kept).toBe(0);
  });

  test('the audit finds a page that is not what was kept', async () => {
    const s = site('audited'), dir = join(s.root, 'node_modules/.cache/sinter/pages'), { deserialize, serialize } = await import('node:v8');
    await run(s, true);
    process.env.SN_INCREMENTAL_AUDIT = '1';
    expect((await run(s, true)).failed).toBe(null);
    for (const f of readdirSync(dir)) if (f.endsWith('.page')) { const e = deserialize(readFileSync(join(dir, f))); e.out.html = e.out.html.replace('Post 4', 'Post four'); writeFileSync(join(dir, f), serialize(e)); }
    expect((await run(s, true)).failed).toContain('sinter incremental audit: post/p4.html: the kept page\'s `html`');
  }, 120_000);
});
