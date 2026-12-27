// What a server without JavaScript writes for a document (sinter's `embed: { html }`, sinter-axum):
// - sinter/components/internal/md-view.server.json, <md-view>'s content as a template for the server, is made from the
//   components (<md-tree>), which write the same elements (view.test.ts). `UPDATE=1 npx vitest run test/server.test.ts`
//   writes it anew after a change to a component.
// - The HTML sinter-axum writes with it, kept beside each document and its tree in its tests/fixtures/markdown: the same as
//   this package's. `UPDATE=1` writes the trees.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { build as viteBuild } from 'vite';
import { expect, test } from 'vitest';
import sinter from '@tiaforge-ui/sinter/vite';
import { app, page, PKG, SINTER } from './app.js';
import { build } from '../sinter/build.js';
import { parse } from '../sinter/parse.js';

const PART = join(PKG, 'sinter/components/internal/md-view.server.json');

test('the template for a server is what the components write', async () => {
  const a = app({ 'index.html': page('<sn-resource name="doc" src="/api/doc" type="Root"></sn-resource><md-doc data-sn-with="{ doc, templates: true }"></md-doc>') });
  const lines: string[] = [], log = (m: string) => { lines.push(m); };
  try {
    await viteBuild({ root: a.root, customLogger: { info: log, warn: log, warnOnce: log, error: log, clearScreen() {}, hasErrorLogged: () => false, hasWarned: false }, plugins: [sinter({ libraries: ['@tiaforge-ui/sinter-markdown'], embed: { html: ['/'] } })], build: { emptyOutDir: true } });
    // everything a document may hold
    expect(lines.find((l) => l.includes('finished HTML for'))).not.toContain('left to the browser');
    const { html } = JSON.parse(readFileSync(join(a.root, 'dist/sinter-embed.json'), 'utf8')).pages[0];
    // the content of `<div class="md">`, without the comments by which the page module finds what it takes over: the
    // component's script leaves it as it is, and does nothing (`idle`) until its document changes; it has no helper or date of the page's
    expect([html.helpers, html.dates]).toEqual([[], {}]);
    const from = html.body.findLastIndex((x: unknown) => typeof x === 'string' && /<div class="md"/.test(x)), to = html.body.findLastIndex((x: unknown) => typeof x === 'string');
    const bare = (x: any): any => (Array.isArray(x) ? (x[0] === 'x' ? ['t', bare(x[1]), ''] : x.flatMap((y) => (y?.[0] === 'root' ? bare(y[3]) : [bare(y)]))) : typeof x === 'string' ? x.replace(/<!--(\/?sn( \d+)?)?-->/g, '') : x);
    const parts = Object.fromEntries(Object.entries(html.parts).map(([k, x]) => [k, bare(x)]));
    const made = JSON.stringify({ idle: true, parts, body: bare(html.body.slice(from + 1, to)) }) + '\n';
    if (process.env.UPDATE) writeFileSync(PART, made);
    expect(readFileSync(PART, 'utf8')).toBe(made);
  } finally { a.remove(); }
});

test('an article that is only shown needs neither its data nor its parsed document in the page', async () => {
  const a = app({ 'index.html': page('<sn-resource name="post" src="/api/post" type="Post"></sn-resource><template data-sn-if="post"><h1 data-sn-text="post.title"></h1><md-doc data-sn-with="{ doc: md.parse(post.body) }"></md-doc></template>') });
  try {
    writeFileSync(join(a.root, 'src/sinter.types.ts'), 'export interface Post { title: string; body: string }\n');
    await viteBuild({ root: a.root, logLevel: 'silent', plugins: [sinter({ libraries: ['@tiaforge-ui/sinter-markdown'], lazy: ['@tiaforge-ui/sinter-markdown'], compute: ['md.parse'], embed: { html: ['/'] } })], build: { emptyOutDir: true } });
    const [p] = JSON.parse(readFileSync(join(a.root, 'dist/sinter-embed.json'), 'utf8')).pages;
    expect(p.html.shown.ids).toEqual([p.data[0].id, p.compute[0].id]);
  } finally { a.remove(); }
});

const DOCS = join(SINTER, 'packages/sinter-axum/tests/fixtures/markdown');
const docs = readdirSync(DOCS).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));

test.each(docs)('sinter-axum writes %s as this package does', async (name) => {
  const read = (ext: string) => readFileSync(join(DOCS, `${name}.${ext}`), 'utf8'), tree = parse(read('md'));
  if (process.env.UPDATE) writeFileSync(join(DOCS, `${name}.json`), JSON.stringify(tree) + '\n');
  expect(JSON.parse(read('json'))).toEqual(tree);
  const { document } = new JSDOM('', { url: 'https://example.org/' }).window, a = document.createElement('div'), b = document.createElement('div');
  (globalThis as { document?: Document }).document = document;
  try { a.append(build(tree)); } finally { delete (globalThis as { document?: Document }).document; }
  b.innerHTML = read('html');
  expect(b.innerHTML).toBe(a.innerHTML);
});
