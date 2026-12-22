// Four of markdown-it's inline rules, each as one regex where markdown-it reads characters one by one and by tables. A
// rule reads at `state.pos` and moves it past what it takes, or returns false; `silent`: it adds no token.
import { decodeHTML } from './entities.js';
import { fromCodePoint, isValidEntityCode } from './utils.js';

const at = (re, state) => {
  re.lastIndex = state.pos;
  const m = re.exec(state.src);
  return m && re.lastIndex <= state.posMax ? m : null;   // `posMax`: a link's text ends before its source does
};

/** text up to the next character a rule may start at (rules_inline/text.mjs) */
const TEXT = /[^\n!#$%&*+\-:<=>@[\\\]^_`{}~]+/y;
export function text(state, silent) {
  TEXT.lastIndex = state.pos;
  const m = TEXT.exec(state.src);
  if (!m) return false;
  const end = Math.min(TEXT.lastIndex, state.posMax);
  if (!silent) state.pending += state.src.slice(state.pos, end);
  state.pos = end;
  return true;
}

/** a backslash: a line break, the punctuation after it, or itself (rules_inline/escape.mjs) */
const ESCAPE = /\\(?:(\n)[ \t]*|([!-/:-@[-`{-~])|[^])/uy;
export function escape(state, silent) {
  ESCAPE.lastIndex = state.pos;
  const m = ESCAPE.exec(state.src);
  if (!m || state.pos + 1 >= state.posMax) return false;
  if (!silent) {
    if (m[1]) state.push('hardbreak', 0);
    else state.push('text_special', 0).content = m[2] ?? m[0];
  }
  state.pos = Math.min(ESCAPE.lastIndex, state.posMax);
  return true;
}

/** `<https://a.b>` and `<a@b.c>` (rules_inline/autolink.mjs) */
const ANGLED = /<(?:([a-z][a-z\d+.-]{1,31}:[^<>\0- ]*)|([\w.!#$%&'*+/=?^`{|}~-]+@[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)*))>/iy;
export function angled(state, silent) {
  const m = at(ANGLED, state);
  if (!m) return false;
  if (!silent) {
    state.push('link_open', 1).attrs = [['href', m[1] ?? 'mailto:' + m[2]]];
    state.push('text', 0).content = m[1] ?? m[2];
    state.push('link_close', -1);
  }
  state.pos += m[0].length;
  return true;
}

/** a numeric or a named reference; an unknown name is text (rules_inline/entity.mjs) */
const ENTITY = /&(?:#(x[a-f\d]{1,6}|\d{1,7})|[a-z][a-z\d]{1,31});/iy;
export function entity(state, silent) {
  const m = at(ENTITY, state);
  if (!m) return false;
  let value;
  if (m[1]) {
    const c = +(/^x/i.test(m[1]) ? '0' + m[1] : m[1]);
    value = fromCodePoint(isValidEntityCode(c) ? c : 0xfffd);
  } else if ((value = decodeHTML(m[0])) === m[0]) return false;
  if (!silent) state.push('text_special', 0).content = value;
  state.pos += m[0].length;
  return true;
}
