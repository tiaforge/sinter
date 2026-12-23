// The parser against markdown-it itself. sinter/parser.js is markdown-it's rules with parts replaced and what md.parse
// never reads left out (scripts/parser-entry.js, edits.mjs), so for any source its tokens are markdown-it's, for the
// fields md.parse reads: over this repository's documents, and over pieces of markdown put together at random (the
// same ones every time).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
// @ts-expect-error markdown-it has no types here
import MarkdownIt from 'markdown-it';
// @ts-expect-error a script of the build
import { autolink } from '../scripts/autolink.js';
import { tokenize, type Token } from '../sinter/parser.js';
import { PKG } from './app.js';

const md = new MarkdownIt({ html: true });
md.validateLink = () => true;
md.normalizeLink = md.normalizeLinkText = (s: string) => s;

/** the tokens as md.parse reads them: a run of text is one, a table's sections are none */
const read = (tokens: Token[] | null): unknown[] => {
  const out: Array<Record<string, unknown>> = [];
  for (const t of tokens ?? []) {
    if (/^(?:thead|tbody)_|^(?:tr|table)_close$/.test(t.type)) continue;
    const type = t.type === 'text_special' ? 'text' : t.type, last = out[out.length - 1];
    if (type === 'text' && !t.content) continue;
    if (type === 'text' && last?.type === 'text') { last.content += t.content; continue; }
    out.push({
      type, content: t.content, children: t.children && read(t.children),
      attrs: ['href', 'src', 'title', 'start', 'style'].map((name) => t.attrGet(name)),
      ...(type.startsWith('heading') && { tag: t.tag }), ...(type === 'paragraph_open' && { hidden: t.hidden }),
      ...(type === 'fence' && { info: t.info }),
    });
  }
  return out;
};
const theirs = (source: string) => {
  const tokens: Token[] = md.parse(source, {});
  // GFM's autolinks are the parser's own (test/parse.test.ts has them)
  for (const t of tokens) {
    if (t.type === 'inline') t.children = autolink(t.children);
    if (t.type === 'fence') t.info = md.utils.unescapeAll(t.info);
  }
  return JSON.stringify(read(tokens));
};
const ours = (source: string) => JSON.stringify(read(tokenize(source)));

/** the lines of the document's own blocks: markdown-it's `map` */
type Mapped = Token & { level: number; map: [number, number] | null };
const lines = (source: string) => JSON.stringify(tokenize(source).filter((t) => t.lines).map((t) => [t.type, t.lines]));
const maps = (source: string) => JSON.stringify((md.parse(source, {}) as Mapped[]).filter((t) => !t.level && t.map && !t.type.endsWith('_close') && t.type !== 'inline').map((t) => [t.type, t.map]));

test('this repository\'s documents', () => {
  const root = join(PKG, '../..');
  const files = execFileSync('git', ['ls-files', '*.md'], { cwd: root, encoding: 'utf8' }).trim().split('\n');
  expect(files.length).toBeGreaterThan(20);
  for (const f of files) {
    const source = readFileSync(join(root, f), 'utf8');
    expect(ours(source) === theirs(source), f).toBe(true);
    expect(lines(source) === maps(source), f).toBe(true);
  }
});

const PIECES = [
  '*', '**', '_', '__', '~~', '~', '`', '``', '```', '```js x\n', '~~~\n', '[', '](', '](/u "t")', ')', '![', ']', ']: /x "y"\n', '[a]: /u\n',
  '[a]', '[a][b]', '<a>', '</a>', '<a href="x">', '<https://a.b>', '<a@b.c>', 'www.a.b', 'http://x.y/z)', 'a@b.c', '&amp;', '&#x41;', '&#0;',
  '&#xD800;', '&#xFFFE;', '&#1234567;', '&nope;', '&LeftArrow;', '&nvlt;', '\\', '\\\n', '\\*', '\\a', '  \n', '\n', '\n\n', '\t', '    ', '  ',
  ' ', '- ', '* ', '+ ', '1. ', '2) ', '10. ', '> ', '>', '# ', '## x #', '###### ', '####### ', '===\n', '---\n', '***\n', '- - -\n', '| a | b |\n',
  '|---|:-:|\n', '| `x|` \\| |\n', '<div>\n', '</div>\n', '<!-- c -->', '<?x?>', '<!X>', '<![CDATA[x]]>', '<script>\n', 'a', 'b c', 'é', '“',
  '\u00A0', '\u3000', '😀', '\0', '\r\n', '\r', '"', "'", '(', '!', ':', '- [x] y\n', '$', 'a_b_c', '\u2028', '£', '\uD83D', 'ẞ', '[constructor]',
];
test('pieces of markdown, at random', () => {
  let seed = 1;
  const random = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7FFFFFFF; return (seed >> 8) % n; };
  for (let i = 0; i < 20_000; i++) {
    const source = Array.from({ length: 1 + random(24) }, () => PIECES[random(PIECES.length)]).join('');
    if (ours(source) !== theirs(source)) expect(JSON.parse(ours(source)), JSON.stringify(source)).toEqual(JSON.parse(theirs(source)));
    if (lines(source) !== maps(source)) expect(JSON.parse(lines(source)), JSON.stringify(source)).toEqual(JSON.parse(maps(source)));
  }
});
