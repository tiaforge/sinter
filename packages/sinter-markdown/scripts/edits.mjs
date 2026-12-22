// What scripts/build-parser.mjs changes in markdown-it's rules once they are bundled: it leaves out what they write and
// md.parse never reads (sinter/parser.d.ts has what it reads), writes in what they ask of a configuration that
// parser-entry.js fixes, and shortens the names of the states' own properties, which no minifier may touch. Each edit
// says how often it applies, so a markdown-it that reads otherwise fails the build instead of passing unedited.

/** [what it matches, what it becomes, how many times] */
const EDITS = [
  [/^export \{ .* \};$/gm, 'export { tokenize };', 1],
  // a token's `map`, `markup`, `nesting`, its `tag` but a heading's, its `info` but a fence's; a table's sections
  [/^\t+(?!this)\w+\.(?:map|markup|nesting|tag) = .*;\n/gm, '', 43],
  [/^\t+(?:const|let) (?:tableLines|tbodyLines|lines|listLines|itemLines)\b.*;\n|^\t+(?:tableLines|lines|listLines|itemLines)\[1\] = .*;\n/gm, '', 9],
  [/^\t+if \(isOrdered\) token\.info = .*;\n/gm, '', 1],
  [/^\t+if \(nextLine === startLine \+ 2\) \{\n.*\n\t+\}\n/gm, '', 1],
  [/^\tif \(tbodyLines\) \{\n[^}]*\}\n/gm, '', 1],
  [/\.push\("heading_(\w+)", ("h" \+ String\(level\)), (-?1)\);/g, '.push("heading_$1", $3).tag = "h" + level;', 4],
  [/^\t+const token_\w+ = (state\.push\("heading_.*)/gm, '\t$1', 4],
  [/\.push\("(\w+)", "\w*", (-?\d)\)/g, '.push("$1", $2)', 42],
  [/^\t+const \w+ = (state\.push\("(?:table_open|tr_open|thead_\w+|\w+_close)")/gm, '\t$1', 5],
  [/^\t+state\.push\("(?:thead_\w+|tr_close|table_close)", -?1\);\n/gm, '', 5],
  [/\.push\("(table_open|tr_open)", 1\)/g, '.push("$1", 0)', 3],
  [', ["alt", ""]', '', 1],
  // the configuration: html is on, a destination is kept as written, every URL passes
  [/^\t+if \(!state\.md\.options\.html\) return false;\n/gm, '', 2],
  [/state\.md\.normalizeLink\(([\w.]+)\)/g, '$1', 3],
  [/^\t+if \(!state\.md\.validateLink\(href\)\) return false;\n/gm, '', 1],
  [/if \(state\.md\.validateLink\(href\)\) pos = res\.pos;\n\t+else href = "";/g, 'pos = res.pos;', 2],
  [/state\.md\.helpers\./g, '', 11],
  [/state\.md\.block\.tokenize\(/g, 'tokenizeBlocks(', 2],
  [/state\.md\.inline\.tokenize\(/g, 'tokenizeInline(', 1],
  [/state\.md\.inline\.skipToken\(/g, 'skipToken(', 1],
  ['state.md.inline.parse(content, state.md, state.env, tokens)', 'parseInline(content, state.references, tokens)', 1],
  [/^\t+if \(typeof state\.env\.references === "undefined"\) .*;\n/gm, '', 3],
  [/typeof state\.env\.references\[label\] === "undefined"/g, 'state.references[label] === undefined', 1],
  [/state\.env\.references/g, 'state.references', 3],
  // the depth of links, for linkify's rule
  [/^\t+(?:if \(isLink\w+\(token\.content\)\) )?state\.linkLevel(?:\+\+|--);\n/gm, '', 4],
  // the rules that end a block, by name; `parentType` told a list that it would end a paragraph (parser-entry.js)
  [/state\.md\.block\.ruler\.getRules\("(\w+)"\)/g, (_, block) => `ENDS_${block === 'blockquote' ? 'QUOTE' : block.toUpperCase()}`, 6],
  [/let terminate = false;\n\t+for \(let i = 0, l = terminatorRules\.length; i < l; i\+\+\) if \(terminatorRules\[i\]\(state, nextLine, endLine, true\)\) \{\n\t+terminate = true;\n\t+break;\n\t+\}/g, 'const terminate = ends(terminatorRules, state, nextLine, endLine);', 6],
  ['silent && state.parentType === "paragraph"', 'silent === IN_PARAGRAPH', 1],
  [/^\t+(?:const oldParentType|state\.parentType) = .*;\n/gm, '', 18],
  [/^\tconst markup = .*;\n/gm, '', 1],
  // the delimiters after a text is read: parser-entry.js goes over their lists
  [/^\tconst tokens_meta = state\.tokens_meta;\n\tconst max = state\.tokens_meta\.length;\n(.*\n)\tfor .*\n/gm, '$1', 3],
];

/** the states' own properties that are named most, each a capital that names nothing else in the parser */
const SHORT = {
  sCount: 'C', blkIndent: 'I', bMarks: 'B', tShift: 'T', eMarks: 'E', posMax: 'X', line: 'L', marker: 'K', pending: 'G', bsCount: 'U',
  level: 'V', delimiters: 'Q', isEmpty: 'N', lineMax: 'Y', listIndent: 'J', references: 'F', backticksScanned: 'W', skipSpaces: 'O', pushPending: 'H',
};

export function edit(code) {
  for (const [from, to, times] of EDITS) {
    const n = typeof from === 'string' ? code.split(from).length - 1 : code.match(from)?.length ?? 0;
    if (n !== times) throw new Error(`scripts/edits.mjs: ${from} applies ${n} times, not ${times}: has markdown-it changed?`);
    code = code.replaceAll(from, to);
  }
  const strings = code.match(/"(?:[^"\\\n]|\\.)*"/g).join('\n');
  for (const [name, short] of Object.entries(SHORT)) {
    const word = (w) => new RegExp(`(?<![\\w$])${w}(?![\\w$])`, 'g');
    if (word(short).test(code) || word(name).test(strings)) throw new Error(`scripts/edits.mjs: cannot rename ${name} to ${short}`);
    code = code.replace(word(name), short);
  }
  return code;
}
