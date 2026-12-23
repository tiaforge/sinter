// What markdown-it imports as its token: the fields md.parse reads (parser.d.ts) and `level`, by which a list finds its
// own paragraphs; scripts/parser-entry.js adds `lines` to a top-level block's first. Its `map`, `markup`, `meta`, `nesting` and `block` are for renderers and plugins; scripts/edits.mjs
// drops what sets them.
export default class Token {
  constructor(type) {
    this.type = type;
    this.tag = this.content = this.info = '';
    this.hidden = false;
    this.attrs = this.children = null;
  }
  attrGet(name) {
    return this.attrs?.find((a) => a[0] === name)?.[1] ?? null;
  }
}
