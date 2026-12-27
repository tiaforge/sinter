// What a server writes for a document (sinter's `embed: { html }`, by the function the build makes of a page):
// - sinter/components/internal/md-view.server.json, <md-view>'s content as a template for the server, is made from the
//   components (<md-tree>), which write the same elements (view.test.ts). `UPDATE=1 npx vitest run test/server.test.ts`
//   writes it anew after a change to a component.
// - Written with it, each of test/documents is the same HTML as this package's.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { build as viteBuild } from 'vite';
import { expect, test } from 'vitest';
import sinter from '@tiaforge-ui/sinter/vite';
import { app, page, PKG } from './app.js';
import { build } from '../sinter/build.js';
import { parse } from '../sinter/parse.js';

const PART = join(PKG, 'sinter/components/internal/md-view.server.json');

test('the template for a server is what the components write', async () => {
  const a = app({ 'index.html': page('<sn-resource name="doc" src="/api/doc" type="Root"></sn-resource><md-doc data-sn-with="{ doc, templates: true }"></md-doc>') });
  const lines: string[] = [], log = (m: string) => { lines.push(m); };
  try {
    process.env.SN_HTML_NODES = '1';
    await viteBuild({ root: a.root, customLogger: { info: log, warn: log, warnOnce: log, error: log, clearScreen() {}, hasErrorLogged: () => false, hasWarned: false }, plugins: [sinter({ libraries: ['@tiaforge-ui/sinter-markdown'], embed: { html: ['/'] } })], build: { emptyOutDir: true } });
    // everything a document may hold
    expect(lines.find((l) => l.includes('finished HTML for'))).not.toContain('left to the browser');
    const html = JSON.parse(readFileSync(join(a.root, 'dist/index.html.nodes.json'), 'utf8')) as { fns: string[]; parts: Record<string, unknown[]>; body: unknown[] };
    // the content of `<div class="md">`, without the comments by which the page module finds what it takes over: the
    // component's script leaves it as it is, and does nothing (`idle`) until its document changes
    const flat = (x: any[]): any[] => x.flatMap((y) => (y?.[0] === 'root' ? flat(y[3]) : [y])), all = flat(html.body);
    const from = all.findLastIndex((x) => typeof x === 'string' && /<div class="md"/.test(x)), to = all.findLastIndex((x) => typeof x === 'string');
    const bare = (x: any): any => (Array.isArray(x) ? (x[0] === 'x' ? ['t', x[1], ''] : flat(x).map(bare)) : typeof x === 'string' ? x.replace(/<!--(\/?sn( \d+)?)?-->/g, '') : x);
    const parts = Object.fromEntries(Object.entries(html.parts).map(([k, x]) => [k, bare(x)])), body = bare(all.slice(from + 1, to));
    // the functions it calls: the page's own ones are none of its
    const used = new Set<number>(), call = (i: number) => { if (!used.has(i)) { used.add(i); for (const m of html.fns[i]!.matchAll(/\bf\[(\d+)\]/g)) call(+m[1]!); } };
    const AT: Record<string, number> = { a: 2, state: 2 }, walk = (l: any[]): void => { for (const x of l) if (Array.isArray(x)) {
      if (typeof x[0] !== 'string') { walk(x); if (typeof x[1] === 'number') call(x[1]); continue; }
      if (x[0] === 'c' || x[0] === 's') { for (const [, i] of x[2]) call(i); continue; }
      if (typeof x[AT[x[0]] ?? 1] === 'number') call(x[AT[x[0]] ?? 1]);
      walk(x.slice(1));
    } };
    walk(body);
    Object.values(parts).forEach((l) => walk(l as any[]));
    const made = JSON.stringify({ idle: true, fns: html.fns.map((x, i) => (used.has(i) ? x : '0')), parts, body }) + '\n';
    if (process.env.UPDATE) writeFileSync(PART, made);
    expect(readFileSync(PART, 'utf8')).toBe(made);
  } finally { delete process.env.SN_HTML_NODES; a.remove(); }
});

/** the build of a page with one resource, and its compute module's `compute` */
async function built(body: string, options: object, types = ''): Promise<{ write: (data: unknown) => string; remove: () => void }> {
  const a = app({ 'index.html': page(body) });
  if (types) writeFileSync(join(a.root, 'src/sinter.types.ts'), types);
  await viteBuild({ root: a.root, logLevel: 'silent', plugins: [sinter({ libraries: ['@tiaforge-ui/sinter-markdown'], embed: { html: ['/'] }, ...options })], build: { emptyOutDir: true } });
  const [p] = JSON.parse(readFileSync(join(a.root, 'dist/sinter-embed.json'), 'utf8')).pages;
  const { compute } = await import(/* @vite-ignore */ pathToFileURL(join(a.root, 'dist/sinter-compute.mjs')).href) as { compute: (fn: number, data: unknown[], fresh?: boolean) => string };
  return { write: (data) => compute(p.html.fn, [data, {}], true), remove: a.remove };
}

test('an article that is only shown needs neither its data nor its parsed document in the page', async () => {
  const a = await built('<sn-resource name="post" src="/api/post" type="Post"></sn-resource><template data-sn-if="post"><h1 data-sn-text="post.title"></h1><md-doc data-sn-with="{ doc: md.parse(post.body) }"></md-doc></template>',
    { lazy: ['@tiaforge-ui/sinter-markdown'], compute: ['md.parse'] }, 'export interface Post { title: string; body: string }\n');
  try {
    const html = a.write({ title: 'One & two', body: '# Hello\n\n*Text*' });
    expect(html).toContain('<h1>One &amp; two</h1>');
    expect(html).toContain('<em>Text</em>');
    expect(html.match(/<script type="application\/json" data-sn="\d+">.*?<\/script>/g)!.map((x) => x.replace(/.*">|<.*/g, ''))).toEqual(['-', '-']);
    expect(html).toContain('data-sn-left=""');
  } finally { a.remove(); }
});

const DOCS = join(PKG, 'test/documents');
const docs = readdirSync(DOCS).map((f) => f.slice(0, -3));

test('documents are written as this package draws them', async () => {
  const a = await built('<sn-resource name="doc" src="/api/doc" type="Root"></sn-resource><md-doc data-sn-with="{ doc }"></md-doc>', {});
  try {
    expect(docs.length).toBeGreaterThan(9);
    for (const name of docs) {
      const tree = parse(readFileSync(join(DOCS, `${name}.md`), 'utf8')), { document } = new JSDOM('', { url: 'https://example.org/' }).window, own = document.createElement('div');
      (globalThis as { document?: Document }).document = document;
      try { own.append(build(tree)); } finally { delete (globalThis as { document?: Document }).document; }
      const written = new JSDOM(a.write(tree)).window.document.querySelector('.md')!, made = document.createElement('div');
      made.innerHTML = written.innerHTML;
      expect(made.innerHTML, name).toBe(own.innerHTML);
    }
  } finally { a.remove(); }
});
