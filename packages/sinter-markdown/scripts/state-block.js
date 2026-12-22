// What markdown-it's block rules read and write: its rules_block/state_block.mjs, without what only a renderer or a
// plugin reads.
import Token from './token.js';
import { isSpace } from './utils.js';

export default class StateBlock {
  constructor(src, references, tokens) {
    this.src = src;
    this.references = references;
    this.tokens = tokens;
    // for each line: where it begins and ends, its indentation in characters and in columns (a tab goes to the next
    // multiple of 4), and the columns before `bMarks`, which a quote moves past its `>`
    this.bMarks = [];
    this.eMarks = [];
    this.tShift = [];
    this.sCount = [];
    this.bsCount = [];
    this.blkIndent = this.line = this.level = 0;   // the columns the block's content is indented by; the next line; the depth
    this.listIndent = -1;                          // the indentation of the list around this one
    this.tight = false;                            // no blank line between the blocks read last (a loose list has one)
    const line = (begin, end, shift, columns) => {
      this.bMarks.push(begin);
      this.eMarks.push(end);
      this.tShift.push(shift);
      this.sCount.push(columns);
      this.bsCount.push(0);
    };
    for (let begin = 0, end; begin < src.length; begin = end + 1) {
      end = src.indexOf('\n', begin);
      if (end < 0) end = src.length;
      let pos = begin, columns = 0;
      for (; isSpace(src.charCodeAt(pos)); pos++) columns += src[pos] === '\t' ? 4 - columns % 4 : 1;
      if (pos === src.length) break;   // spaces after the last line feed are no line
      line(begin, end, pos - begin, columns);
    }
    this.lineMax = this.bMarks.length;
    line(src.length, src.length, 0, 0);   // so a rule may read one line past the last
  }
  push(type, nesting) {
    const token = new Token(type);
    if (nesting < 0) this.level--;
    token.level = this.level;
    if (nesting > 0) this.level++;
    this.tokens.push(token);
    return token;
  }
  isEmpty(line) {
    return this.bMarks[line] + this.tShift[line] >= this.eMarks[line];
  }
  skipEmptyLines(line) {
    while (line < this.lineMax && this.isEmpty(line)) line++;
    return line;
  }
  skipSpaces(pos) {
    while (isSpace(this.src.charCodeAt(pos))) pos++;
    return pos;
  }
  skipSpacesBack(pos, min) {
    while (pos > min && isSpace(this.src.charCodeAt(pos - 1))) pos--;
    return pos;
  }
  skipChars(pos, code) {
    while (this.src.charCodeAt(pos) === code) pos++;
    return pos;
  }
  skipCharsBack(pos, code, min) {
    while (pos > min && this.src.charCodeAt(pos - 1) === code) pos--;
    return pos;
  }
  /** the lines `begin` to `end`, without `indent` columns of each one's indentation */
  getLines(begin, end, indent, keepLastLF) {
    let out = '';
    for (let line = begin; line < end; line++) {
      const start = this.bMarks[line], last = this.eMarks[line] + (line + 1 < end || keepLastLF ? 1 : 0);
      let pos = start, columns = 0;
      while (pos < last && columns < indent) {
        const code = this.src.charCodeAt(pos);
        if (code === 9) columns += 4 - (columns + this.bsCount[line]) % 4;
        // a quote's marker before `bMarks` stands for a space
        else if (isSpace(code) || pos - start < this.tShift[line]) columns++;
        else break;
        pos++;
      }
      out += ' '.repeat(Math.max(0, columns - indent)) + this.src.slice(pos, last);   // a tab that goes past `indent`
    }
    return out;
  }
}
