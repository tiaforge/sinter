// The date styles' tables of a page's language, for the early file's `date` (runtime/helpers.ts `$dates`). The first
// `Intl` formatter a document builds costs the browser about 10 ms (40 ms on a phone) before anything else it does
// with it, and the early file runs before the first paint; a date style is twelve patterns, which the build reads off
// `Intl` here and the early file fills in without it. A table is used only when it gives, for every date of a wide
// sample, exactly what `Intl` gives in the build's Node: a language or a style whose dates are more than a pattern per
// month (another calendar, other digits, an era) has no table, and its dates are `Intl`'s in the browser as before.
import { tableDate } from '../runtime/helpers.js';
import { NAME_START } from './code-text.js';
import { parseExpression } from './parse.js';
import { proc } from './proc.js';

export type DateStyle = 'full' | 'long' | 'medium' | 'short';
const STYLES: readonly DateStyle[] = ['full', 'long', 'medium', 'short'];

/** tables are on unless `SN_DATE_TABLES=0` (the early file's `date` is then `Intl`'s, as before) */
export const dateTablesOn = (): boolean => proc?.env.SN_DATE_TABLES !== '0';

const DAY = 86_400_000;
/**
 * The dates a table is checked with: every day of a leap year and of a common year (each month with each of its days,
 * each weekday), the turns of years, decades and centuries, and two days of every 97th year the table serves
 */
export const samples = (() => {
  let kept: number[] | null = null;
  return () => {
    if (kept) return kept;
    const out: number[] = [];
    for (const y of [2024, 2026]) for (let t = Date.UTC(y, 0, 1); t < Date.UTC(y + 1, 0, 1); t += DAY) out.push(t);
    for (const y of [1600, 1601, 1699, 1700, 1900, 1909, 1910, 1999, 2000, 2001, 2009, 2010, 2099, 2100, 9999]) out.push(Date.UTC(y, 0, 1), Date.UTC(y, 1, 28), Date.UTC(y, 5, 15), Date.UTC(y, 11, 31));
    for (let y = 1600; y <= 9999; y += 97) out.push(Date.UTC(y, 2, 7), Date.UTC(y, 9, 23));
    return (kept = out);
  };
})();

/** a language's tables, by style: made once per process (a build's pages share a language or a few) */
const kept = new Map<string, string[] | null>();

/**
 * The table of `style` in `lang` (`tableDate` in runtime/helpers.ts reads it): the twelve months' patterns, then the
 * seven weekdays' names where a pattern has one; null when the style's dates in that language are not such a table
 */
export function dateTable(lang: string, style: DateStyle): string[] | null {
  const key = `${lang}\0${style}`;
  let t = kept.get(key);
  if (t === undefined) kept.set(key, (t = make(lang, style)));
  return t;
}

function make(lang: string, style: DateStyle): string[] | null {
  let f: Intl.DateTimeFormat;
  try {
    // (a Node without the language's data would format in another one)
    if (!Intl.DateTimeFormat.supportedLocalesOf(lang).length) return null;
    f = new Intl.DateTimeFormat(lang, { dateStyle: style, timeZone: 'UTC' });
  } catch { return null; }
  const o = f.resolvedOptions();
  if (o.calendar !== 'gregory' || o.numberingSystem !== 'latn') return null;
  // (`format` writes a plain space where the parts have a narrow no-break or thin space, in V8, for the pages that
  // expect one: the table is the parts as they are, or with those spaces, whichever is what `format` gives)
  for (const plain of [false, true]) {
    const t = patterns(f, plain ? (s) => s.replace(/[\u202f\u2009]/g, ' ') : (s) => s);
    if (t && samples().every((ms) => tableDate(t, new Date(ms), true) === f.format(ms))) return t;
  }
  return null;
}

/** the twelve patterns and, where they name one, the seven weekdays, from the formatter's parts (`text`: of a literal, a month or a weekday) */
function patterns(f: Intl.DateTimeFormat, text: (s: string) => string): string[] | null {
  const t: string[] = [];
  let weekday = false;
  for (let m = 0; m < 12; m++) {
    let p = '';
    // the 5th of 2026: one digit, so the pattern shows whether the day is padded; a year whose last two digits are neither
    for (const x of f.formatToParts(Date.UTC(2026, m, 5))) {
      if (x.type === 'literal' || x.type === 'month') { if (/[\x01-\x05]/.test(x.value)) return null; p += text(x.value); }
      else if (x.type === 'day') { if (x.value === '5') p += '\x01'; else if (x.value === '05') p += '\x02'; else return null; }
      else if (x.type === 'year') { if (x.value === '2026') p += '\x03'; else if (x.value === '26') p += '\x04'; else return null; }
      else if (x.type === 'weekday') { p += '\x05'; weekday = true; }
      else return null;
    }
    t.push(p);
  }
  // (2026-02-01 is a Sunday: the names in `getDay()`'s order)
  if (weekday) for (let d = 0; d < 7; d++) {
    const w = f.formatToParts(Date.UTC(2026, 1, 1 + d)).find((x) => x.type === 'weekday')?.value;
    if (w === undefined) return null;
    t.push(text(w));
  }
  return t;
}

const each = (n: any, f: (n: any) => void): void => {
  if (!n || typeof n !== 'object') return;
  if (Array.isArray(n)) { for (const x of n) each(x, f); return; }
  if (typeof n.type === 'string') f(n);
  for (const k in n) if (k !== 'type') each(n[k], f);
};
const DATE_CALL = new RegExp(String.raw`${NAME_START}date\(`);

/**
 * The date styles the functions' `date()` calls name, alone: `date(v)` and `date(v, null)` are `medium`, `date(v, 'long')`
 * is `long`. A call with a time, or with a style that is not written as a literal, is `Intl`'s and counts for none.
 */
export function dateStyles(fns: readonly string[]): DateStyle[] {
  const out = new Set<DateStyle>();
  for (const code of new Set(fns)) {
    if (!DATE_CALL.test(code)) continue;
    let ast: unknown;
    try { ast = parseExpression(code); } catch { continue; }
    each(ast, (n) => {
      if (n.type !== 'CallExpression' || n.callee.type !== 'Identifier' || n.callee.name !== 'date' || n.arguments.length > 2) return;
      const s = n.arguments[1];
      if (!s || (s.type === 'Literal' && s.value === null)) out.add('medium');
      else if (s.type === 'Literal' && STYLES.includes(s.value)) out.add(s.value);
    });
  }
  return STYLES.filter((s) => out.has(s));
}

/**
 * The tables of the styles the early functions use in `lang`, as the source of `$dates`' second argument; null when
 * there is none to write
 */
export function dateTablesCode(lang: string, fns: readonly string[]): string | null {
  if (!dateTablesOn()) return null;
  const made = dateStyles(fns).map((s) => [s, dateTable(lang, s)] as const).filter((x) => x[1]);
  return made.length ? `{ ${made.map(([s, t]) => `${s}: ${JSON.stringify(t)}`).join(', ')} }` : null;
}
