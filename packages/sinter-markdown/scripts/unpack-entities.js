// HTML's 2125 named references, as micromark has them (character-entities). As an object they gzip to 11.5 kB, in the
// `entities` package's trie to 21; here to about 6 and this file to 0.6, because a name that follows from another by a rule
// is not listed. scripts/pack-entities.mjs writes the list, and fails if one name or value comes out different.
//
// - It is sorted by code point, and what is written before a name gives its own: a character from ` ` to `+` adds 0 to 11
//   to the one before; any other is the code point itself. A combining mark after that is the value's second character.
// - After a name, `<`, `=`, `>` and `?` each add the names that follow from it and from those the ones before added:
//   `larr<` is `larr` and `rarr`, `sub>=` is `sub`, `sup`, `nsub` and `nsup` (`derive`).
// - `Aacute` gives `aacute`, `Acy` gives `acy`; `Afr` to `zscr` are counted, but for the letters Unicode had already.
//
// Nothing is unpacked until a name is met that is not in COMMON: most articles have none.

/** the names in most text that has any, and the two whose second character is no mark */
export const COMMON = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\xA0', copy: '©', ndash: '–', mdash: '—', hellip: '…', fjlig: 'fj', ThickSpace: '\u205F\u200A' };

const RIGHT = /(l)(ef)?/i;
const PAIR = /Less|l|Precede|pre|pr|Subs|b/, OTHER = { Less: 'Greater', l: 'g', Precede: 'Succeed', pre: 'suc', pr: 'sc', Subs: 'Supers', b: 'p' };
/** the name and value that `op` makes of one: a name it does not change is already there */
export function derive(op, [name, value]) {
  if (op === '=') return [(/^[A-Z][a-z]{2}/.test(name) ? 'Not' : 'n') + name, (value + '\u0338').normalize()];
  if (op === '?') return [name.toLowerCase(), value];
  // the sign for the other side is the next one: right after left, greater after less
  return [
    op === '<' ? name.replace(RIGHT, (_, l, ef) => (l === 'l' ? 'r' : 'R') + (ef ? 'igh' : '')) : name.replace(PAIR, (s) => OTHER[s]),
    String.fromCharCode(value.charCodeAt(0) + 1) + value.slice(1),
  ];
}

export function unpack(packed) {
  const all = new Map(Object.entries(COMMON));
  const add = ([name, value]) => { if (!all.has(name)) all.set(name, value); };
  let code = 0;
  for (const [, steps, jump, mark, name, ops] of packed.matchAll(/([ -+]*)([^ -~\p{M}]?)(\p{M}?)(\w+)([<-?]*)/gu)) {
    for (const s of steps) code += s.charCodeAt(0) - 32;
    if (jump) code = jump.charCodeAt(0);
    const found = [[name, String.fromCharCode(code) + mark]];
    for (const op of ops) for (let i = 0, n = found.length; i < n; i++) found.push(derive(op, found[i]));
    for (const f of found) add(f);
  }
  for (const [name, value] of all) {
    const lower = value.toLowerCase();
    // letters only (`circledS` has no `circleds`); HTML has no `gcedil`, and `İ` in lower case is two characters
    if (lower !== value && value < '\u0500' && !lower[1] && name !== 'Gcedil') add([name.toLowerCase(), lower]);
  }
  for (const [style, a] of [['scr', 0x1D49C], ['fr', 0x1D504], ['opf', 0x1D538]]) {
    for (let i = 0; i < 52; i++) add([String.fromCharCode(i + (i < 26 ? 65 : 71)) + style, String.fromCodePoint(a + i)]);
  }
  return all;
}
