// The source of sinter/parser.js: markdown-it's rules (CommonMark, GFM tables and `~~strikethrough~~`) with GFM's
// autolink literals (scripts/autolink.js), configured for md.parse. It returns markdown-it's tokens; md.parse (sinter/parse.ts)
// builds its tree from them in one pass, with GFM task lists. scripts/build-parser.mjs bundles this file into one
// module, leaving out what md.parse never reads (scripts/edits.mjs). markdown-it rather than micromark: on a 47.5 kB
// article it parses in 23 ms cold where micromark takes 160 ms, which was most of an API article's time to first render.
//
// The rules are driven from here, not through `new MarkdownIt()`: its class brings the presets, the renderer, the
// plugin API, the rulers and the default link normalizers (mdurl, punycode), none of which md.parse runs. What follows is
// markdown-it's parser_block.mjs and parser_inline.mjs with its default rules, in their order, as plain lists; where a rule
// says `state.md.…`, scripts/edits.mjs names the function or the list below. A destination is kept as written, decoded:
// md.parse and sinter's attribute writer decide what a URL may be.
import table from 'markdown-it/lib/rules_block/table.mjs';
import code from 'markdown-it/lib/rules_block/code.mjs';
import fence from 'markdown-it/lib/rules_block/fence.mjs';
import blockquote from 'markdown-it/lib/rules_block/blockquote.mjs';
import hr from 'markdown-it/lib/rules_block/hr.mjs';
import list from 'markdown-it/lib/rules_block/list.mjs';
import reference from 'markdown-it/lib/rules_block/reference.mjs';
import html_block from 'markdown-it/lib/rules_block/html_block.mjs';
import heading from 'markdown-it/lib/rules_block/heading.mjs';
import lheading from 'markdown-it/lib/rules_block/lheading.mjs';
import paragraph from 'markdown-it/lib/rules_block/paragraph.mjs';
import newline from 'markdown-it/lib/rules_inline/newline.mjs';
import backticks from 'markdown-it/lib/rules_inline/backticks.mjs';
import strikethrough from 'markdown-it/lib/rules_inline/strikethrough.mjs';
import emphasis from 'markdown-it/lib/rules_inline/emphasis.mjs';
import link from 'markdown-it/lib/rules_inline/link.mjs';
import image from 'markdown-it/lib/rules_inline/image.mjs';
import html_inline from 'markdown-it/lib/rules_inline/html_inline.mjs';
import balance_pairs from 'markdown-it/lib/rules_inline/balance_pairs.mjs';
import parseLinkLabel from 'markdown-it/lib/helpers/parse_link_label.mjs';
import parseLinkDestination from 'markdown-it/lib/helpers/parse_link_destination.mjs';
import parseLinkTitle from 'markdown-it/lib/helpers/parse_link_title.mjs';
import { unescapeAll } from './utils.js';
import StateBlock from './state-block.js';
import StateInline from './state-inline.js';
import { angled, entity, escape, text } from './rules-inline.js';
import { autolink } from './autolink.js';

/** how deep blocks, or inline elements, may nest (markdown-it's default preset for CommonMark is 20, its own 100) */
const NESTING = 100;

const BLOCKS = [table, code, fence, blockquote, hr, list, reference, html_block, heading, lheading, paragraph];
// the rules that end each block without a blank line (a table: those of a quote). A list ends a paragraph only if it starts
// at 1 and with an item that is not empty: its rule is told so by `silent` (IN_PARAGRAPH)
const IN_PARAGRAPH = 2, ENDS_LIST = [fence, blockquote, hr], ENDS_QUOTE = [...ENDS_LIST, list, html_block, heading], ENDS_REFERENCE = [table, ...ENDS_QUOTE];
const ENDS_PARAGRAPH = [table, ...ENDS_LIST, (state, line, endLine) => list(state, line, endLine, IN_PARAGRAPH), html_block, heading];
/** whether one of `rules` starts at `line` */
const ends = (rules, state, line, endLine) => rules.some((rule) => rule(state, line, endLine, true));

function tokenizeBlocks(state, line, endLine) {
  let hasEmptyLines = false;
  while (line < endLine) {
    state.line = line = state.skipEmptyLines(line);
    // a line less indented than the block ends it (a list item's lines, a quote's)
    if (line >= endLine || state.sCount[line] < state.blkIndent) break;
    if (state.level >= NESTING) { state.line = endLine; break; }
    const first = state.tokens.length;
    BLOCKS.some((rule) => rule(state, line, endLine, false));   // a paragraph is any line: one of them always matches
    // a block of the document's own knows its lines (not one inside a quote or a list; a definition makes no token)
    if (!state.level && first < state.tokens.length) state.tokens[first].lines = [line, state.line];
    // tight: no blank line before, or at the end of, a block other than the last
    state.tight = !hasEmptyLines;
    if (state.isEmpty(state.line - 1)) hasEmptyLines = true;
    line = state.line;
    if (line < endLine && state.isEmpty(line)) { hasEmptyLines = true; state.line = ++line; }
  }
}

const INLINES = [text, newline, escape, backticks, strikethrough.tokenize, emphasis.tokenize, link, image, angled, html_inline, entity];
/** after the text is read, over each list of delimiters: which open and close which, and the tokens they make */
const PAIRS = [balance_pairs, strikethrough.postProcess, emphasis.postProcess];

/** passes over the token at `state.pos`, for the end of a link's label; what it finds is kept, or links in links would take quadratic time */
function skipToken(state) {
  const { pos, cache } = state;
  if (cache[pos] === undefined) {
    if (state.level >= NESTING) state.pos = state.posMax + 1;
    else {
      state.level++;
      if (!INLINES.some((rule) => rule(state, true))) state.pos++;
      state.level--;
    }
    cache[pos] = state.pos;
  }
  state.pos = cache[pos];
}

function tokenizeInline(state) {
  while (state.pos < state.posMax) {
    if (state.level >= NESTING || !INLINES.some((rule) => rule(state, false))) state.pending += state.src[state.pos++];
  }
  state.pushPending();
}

function parseInline(source, references, tokens) {
  const state = new StateInline(source, references, tokens);
  tokenizeInline(state);
  for (const rule of PAIRS) for (state.delimiters of state.groups) rule(state);
}

/** The block tokens of `source`, each `inline` one with its `children`; a fence's `info` is unescaped (`f&ouml;\+o` is `fö+o`). */
export function tokenize(source) {
  const references = {}, tokens = [];
  const state = new StateBlock(source.replace(/\r\n?/g, '\n').replace(/\0/g, '\uFFFD'), references, tokens);
  tokenizeBlocks(state, 0, state.lineMax);
  // every definition is read by now, so a reference may come before its own
  for (const t of tokens) {
    if (t.type === 'inline') { parseInline(t.content, references, t.children); t.children = autolink(t.children); }
    if (t.type === 'fence') t.info = unescapeAll(t.info);
  }
  return tokens;
}

// named only in scripts/edits.mjs, which takes this line out again
export { ENDS_LIST, ENDS_PARAGRAPH, ENDS_QUOTE, ENDS_REFERENCE, IN_PARAGRAPH, ends, parseInline, parseLinkDestination, parseLinkLabel, parseLinkTitle, skipToken, tokenizeBlocks, tokenizeInline };
