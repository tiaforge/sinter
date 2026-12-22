// What markdown-it's inline rules read and write: its rules_inline/state_inline.mjs, with the delimiters kept as a list of
// lists (`groups`: one for the text itself, one for each link's) where markdown-it keeps them on each token's `meta`.
import Token from './token.js';

export default class StateInline {
  constructor(src, references, tokens) {
    this.src = src;
    this.references = references;
    this.tokens = tokens;
    this.pos = this.level = 0;
    this.posMax = src.length;
    this.pending = '';
    this.cache = {};                      // skipToken's
    this.groups = [this.delimiters = []];
    this.outer = [];                      // the lists of the links around this one
    this.backticks = {};                  // the last run of each length seen so far
    this.backticksScanned = false;
  }
  pushPending() {
    if (!this.pending) return;
    const token = new Token('text');
    token.content = this.pending;
    this.tokens.push(token);
    this.pending = '';
  }
  push(type, nesting) {
    this.pushPending();
    const token = new Token(type);
    this.level += nesting;
    if (nesting < 0) this.delimiters = this.outer.pop();
    if (nesting > 0) { this.outer.push(this.delimiters); this.groups.push(this.delimiters = []); }
    this.tokens.push(token);
    return token;
  }
  /** the run of one delimiter at `start`, and whether it can open or close: CommonMark's left- and right-flanking runs */
  scanDelims(start, canSplitWord) {
    const { src } = this, marker = src[start];
    let pos = start;
    while (pos < this.posMax && src[pos] === marker) pos++;
    // the characters around it, one UTF-16 unit each; the start and the end of the text count as whitespace
    const last = start > 0 ? src[start - 1] : ' ', next = pos < this.posMax ? src[pos] : ' ';
    const lastPunct = PUNCT.test(last), nextPunct = PUNCT.test(next), lastSpace = SPACE.test(last), nextSpace = SPACE.test(next);
    const left = !nextSpace && (!nextPunct || lastSpace || lastPunct), right = !lastSpace && (!lastPunct || nextSpace || nextPunct);
    return { can_open: left && (canSplitWord || !right || lastPunct), can_close: right && (canSplitWord || !left || nextPunct), length: pos - start };
  }
}
/** a Unicode punctuation character (CommonMark: category P or S), which every ASCII one is */
const PUNCT = /[\p{P}\p{S}]/u;
/** Unicode whitespace: category Zs, tab, line feed, form feed, carriage return (and, as markdown-it has it, vertical tab) */
const SPACE = /[\t-\r\p{Zs}]/u;
