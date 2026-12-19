// What scripts/build-parser.mjs puts in place of markdown-it's Token: its fields, and of its methods the one md.parse
// reads (`attrGet`; markdown-it's rules set `attrs` themselves).
export default function Token(type, tag, nesting) {
  this.type = type;
  this.tag = tag;
  this.attrs = null;
  this.map = null;
  this.nesting = nesting;
  this.level = 0;
  this.children = null;
  this.content = '';
  this.markup = '';
  this.info = '';
  this.meta = null;
  this.block = false;
  this.hidden = false;
}
/** the value of attribute `name`, or null */
Token.prototype.attrGet = function (name) {
  const a = this.attrs?.find((x) => x[0] === name);
  return a ? a[1] : null;
};
