// What markdown-it's rules import from its common/utils.mjs, for them alone: without the helpers its class and renderer
// use, its tables of ASCII punctuation (which `\p{P}` and `\p{S}` have) and its work-arounds for IE.
import { decodeHTML } from './entities.js';

export const isSpace = (code) => code === 9 || code === 32;

/** the character of a numeric reference; null for a code point no reference gives: a control, a surrogate, a noncharacter, none */
const VALID = /[^\0-\x08\x0b\x0e-\x1f\x7f-\x9f\p{Cs}\p{NChar}]/u;
export const isValidEntityCode = (c) => c < 0x110000 && VALID.test(String.fromCodePoint(c));
export const fromCodePoint = String.fromCodePoint;

/** a string with its backslash escapes and references decoded, as in a link's destination and title */
export const unescapeAll = (s) => s.replace(/\\([!-/:-@[-`{-~])|&(?:#(x[a-f\d]{1,8}|\d{1,8})|[a-z][a-z\d]{1,31});/gi, (match, escaped, number) => {
  if (escaped) return escaped;
  if (!number) return decodeHTML(match);
  const c = +(/^x/i.test(number) ? '0' + number : number);
  return isValidEntityCode(c) ? fromCodePoint(c) : match;
});

/** the label of a reference, for comparing: whitespace collapsed, case folded */
export const normalizeReference = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase().toUpperCase();
