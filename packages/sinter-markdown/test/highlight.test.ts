// md.highlight: the tree it makes, and a page from a file whose code is coloured at build time by the app's highlighter.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'vite';
import { expect, test } from 'vitest';
import sinter from '@tiaforge-ui/sinter/vite';
import { highlight, parse } from '../sinter/index.js';
import type { Code, Highlighter } from '../sinter/index.js';
import { app, page } from './app.js';

/** a stand-in: `let` is a keyword, digits are numbers; it knows only `x` */
const HIGHLIGHTER = `(code, lang) => (lang === 'x' ? code.split(/(let|\\d+)/).map((s, i) => [i % 2 ? (s === 'let' ? 'keyword' : 'number') : '', s]) : null)`;
const h = (0, eval)(HIGHLIGHTER) as Highlighter;
const code = (source: string) => highlight(parse(source), h).children[0] as Code;

test('a code block gets its coloured pieces, each with the plain text after it', () => {
  expect(code('```x\n(let a = 1;)\n```')).toEqual({ type: 'code', lang: 'x', meta: null, value: '(let a = 1;)', highlighted: { lead: '(', spans: [['keyword', 'let', ' a = '], ['number', '1', ';)']] } });
  expect(code('```x\nlet1\n```').highlighted).toEqual({ lead: '', spans: [['keyword', 'let', ''], ['number', '1', '']] });
});

test('what the highlighter does not colour stays as it is, and so does the tree', () => {
  for (const source of ['```y\nlet\n```', '```\nlet\n```', '    let', '```x\nplain\n```', '```x\n```', 'text']) {
    const doc = parse(source);
    expect(highlight(doc, h), source).toBe(doc);
  }
  expect(highlight(null, h)).toBe(null);
  expect(highlight(undefined, h)).toBe(undefined);
});

test('code in lists, quotes and details, and the rest of the tree shared', () => {
  const doc = parse('text\n\n- a\n\n  ```x\n  let\n  ```\n- b\n\n> ```x\n> let\n> ```\n\n<details>\n\n```x\nlet\n```\n\n</details>', { html: 'allow' });
  const out = highlight(doc, h);
  expect(JSON.stringify(out).match(/"highlighted"/g)).toHaveLength(3);
  expect(JSON.stringify(doc)).not.toContain('highlighted');
  expect(out.children[0]).toBe(doc.children[0]);
});

test('the tree is frozen and kept, one per highlighter; one of a tree that may change is not kept', () => {
  const doc = parse('```x\nlet\n```'), out = highlight(doc, h);
  expect(highlight(doc, h)).toBe(out);
  expect(highlight(doc, (c) => [['string', c]])).not.toBe(out);
  const frozen = (v: unknown): boolean => typeof v !== 'object' || v === null || (Object.isFrozen(v) && Object.values(v).every(frozen));
  expect(frozen(out)).toBe(true);
  const own = structuredClone(doc);
  highlight(own, h);
  (own.children[0] as Code).value = '1';
  expect((highlight(own, h).children[0] as Code).highlighted!.spans[0]![0]).toBe('number');
});

test('from a file, the code is coloured at build time and the page ships no JavaScript', async () => {
  const a = app({
    'index.html': page('<sn-resource name="post" src="file:./post.md"></sn-resource>\n<main data-sn-let="{ doc: article(post.body) }"><md-doc data-sn-with="{ doc }"></md-doc></main>'),
    'post.md': '```x\nlet a = 1 < 2 && "<b>";\n```\n\n```y\nlet\n```\n',
    'src/sinter.helpers.ts': `import * as md from '@tiaforge-ui/sinter-markdown';
import type { Highlighter } from '@tiaforge-ui/sinter-markdown';
const h: Highlighter = ${HIGHLIGHTER};
export const article = (source: string) => md.highlight(md.parse(source), h);
`,
  });
  try {
    const dist = join(a.root, 'dist');
    await build({ root: a.root, logLevel: 'silent', plugins: [sinter({ libraries: ['@tiaforge-ui/sinter-markdown'], static: ['index.html'] })], build: { outDir: dist, emptyOutDir: true } });
    const html = readFileSync(join(dist, 'index.html'), 'utf8');
    expect(html).toContain('<pre><code class="language-x"><span class="hl-keyword">let</span> a = <span class="hl-number">1</span> &lt; <span class="hl-number">2</span> &amp;&amp; "&lt;b&gt;";</code></pre><pre><code class="language-y">let</code></pre>');
    expect(existsSync(join(dist, 'assets')) ? readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.js')) : []).toEqual([]);
  } finally { a.remove(); }
});
