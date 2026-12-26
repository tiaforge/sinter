// The dates with a time and the numbers a server writes into finished HTML (`sinter({ embed: { html } })`), as tables the build
// reads off `Intl`, so that the server needs no language data. As with the date tables (date-tables.ts), a table is used
// only when it gives exactly what `Intl` gives for a wide sample; a format that is more than such a table has none.
import { samples, type DateStyle } from './date-tables.js';

/**
 * `date(v, style, time)`: `days`: each month's pattern as in a date table, in which \x06 is the time, then the weekdays' names;
 * `hours`: the 24 hours' patterns, in which \x01 is the minute and \x02 the second, in two digits
 */
export interface TimeTable { days: string[]; hours: string[] }

const two = (n: number) => (n < 10 ? '0' : '') + n;
const TIME = new Set(['hour', 'minute', 'second', 'dayPeriod']);

/** a date by its table, in UTC: what the server's filler does (packages/sinter-axum/src/html.rs `with_time`) */
function timed(t: TimeTable, ms: number): string {
  const d = new Date(ms), day = d.getUTCDate(), y = d.getUTCFullYear();
  const v = [day, two(day), y, two(y % 100), t.days[12 + d.getUTCDay()], t.hours[d.getUTCHours()]!.replace(/[\x01\x02]/g, (c) => two(c === '\x01' ? d.getUTCMinutes() : d.getUTCSeconds()))];
  return t.days[d.getUTCMonth()]!.replace(/[\x01-\x06]/g, (c) => v[c.charCodeAt(0) - 1] as string);
}

const kept = new Map<string, unknown>();
const once = <T>(key: string, f: () => T | null): T | null => {
  if (!kept.has(key)) { let t: T | null = null; try { t = f(); } catch { /* an option or a language `Intl` does not take */ } kept.set(key, t); }
  return kept.get(key) as T | null;
};

/** the table of a date with a time, or of a time alone (`style` null); null when it is not one (a time zone's name, another calendar) */
export const timeTable = (lang: string, style: DateStyle | null, time: string): TimeTable | null => once(`${lang} ${style} ${time}`, () => {
  if (!/^(short|medium)$/.test(time) || !Intl.DateTimeFormat.supportedLocalesOf(lang).length) return null;
  const f = new Intl.DateTimeFormat(lang, { ...(style ? { dateStyle: style } : {}), timeStyle: time as 'short', timeZone: 'UTC' }), o = f.resolvedOptions();
  if (o.calendar !== 'gregory' || o.numberingSystem !== 'latn') return null;
  /** the parts before the time, the time's, and those after it */
  const cut = (ms: number) => {
    const p = f.formatToParts(ms), a = p.findIndex((x) => TIME.has(x.type)), b = p.findLastIndex((x) => TIME.has(x.type)) + 1;
    return [p.slice(0, a), p.slice(a, b), p.slice(b)] as const;
  };
  // (V8 writes a plain space where the parts have a narrow or thin one: whichever `format` gives)
  for (const text of [(s: string) => s, (s: string) => s.replace(/[\u202f\u2009]/g, ' ')]) {
    const day = (x: Intl.DateTimeFormatPart): string => (x.type === 'day' ? (x.value === '5' ? '\x01' : '\x02') : x.type === 'year' ? (x.value === '2026' ? '\x03' : '\x04') : x.type === 'weekday' ? '\x05' : text(x.value));
    const days = Array.from({ length: 12 }, (_, m) => { const [a, , c] = cut(Date.UTC(2026, m, 5)); return a.map(day).join('') + '\x06' + c.map(day).join(''); });
    if (days[0]!.includes('\x05')) for (let d = 1; d < 8; d++) days.push(text(f.formatToParts(Date.UTC(2026, 1, d)).find((x) => x.type === 'weekday')!.value));
    const hours = Array.from({ length: 24 }, (_, h) => cut(Date.UTC(2026, 0, 5, h, 0, 0))[1].map((x) => (x.type === 'minute' ? '\x01' : x.type === 'second' ? '\x02' : text(x.value))).join(''));
    const t = { days, hours };
    // (a time of its own for each of the sample's days)
    if (samples().every((ms, i) => timed(t, ms + ((i * 7919) % 86400) * 1000) === f.format(ms + ((i * 7919) % 86400) * 1000))) return t;
  }
  return null;
});

/**
 * `number(v, options)`: what is written before and after a number and a negative one, the decimal sign, the group sign ('' for
 * none), the digits of the last group and of the others, the fewest digits before the first group sign, the fewest and the
 * most decimals, and the digits the decimal sign moves (2: a percentage)
 */
export type NumberTable = [before: string, after: string, negBefore: string, negAfter: string, point: string, group: string, last: number, rest: number, first: number, min: number, max: number, shift: number];

/** a number by its table: what the server's filler does (html.rs `grouped`) */
function written(t: NumberTable, n: number): string {
  const [before, after, negBefore, negAfter, point, group, last, rest, first, min, max, shift] = t;
  // the shortest digits that are this number, as `Intl` takes it, rounded half away from zero
  const [, a, b = '', e = '0'] = /^(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(Math.abs(n)))!;
  let digits = a! + b, at = a!.length + +e + shift;
  if (at < 0) { digits = '0'.repeat(-at) + digits; at = 0; }
  digits = digits.padEnd(at + max + 1, '0');
  let kept = [...digits.slice(0, at + max)].map(Number);
  if (digits[at + max]! >= '5') { let i = kept.length - 1; while (i >= 0 && kept[i] === 9) kept[i--] = 0; if (i >= 0) kept[i]!++; else { kept = [1, ...kept]; at++; } }
  let int = kept.slice(0, at).join('').replace(/^0+(?=.)/, '') || '0', dec = kept.slice(at).join('');
  while (dec.length > min && dec.endsWith('0')) dec = dec.slice(0, -1);
  if (group && int.length >= last + first) {
    let head = int.slice(0, -last), out = int.slice(-last);
    while (head.length > rest) { out = head.slice(-rest) + group + out; head = head.slice(0, -rest); }
    int = head + group + out;
  }
  const neg = n < 0 || Object.is(n, -0);
  return (neg ? negBefore : before) + int + (dec ? point + dec : '') + (neg ? negAfter : after);
}

const NUMBERS = (() => {
  const out = [0, 1, 2, 5, 11, 21, 0.5, 0.05, 0.005, 1.005, 1.45, 2.5, 9.995, 99.5, 999.5, 1000, 1234.5, 9999.995, 12345.678, 999999.5, 1e6, 1234567890.123, 1e15, 1.5e21, 1e-7];
  for (let i = 1; i < 300; i++) out.push(((i * 7919) % 100003) / 10 ** (i % 5), i * 104729 * 10 ** (i % 6));
  return [...out, ...out.map((n) => -n)];
})();

/** the table of `number(v, options)`; null when it is not one (compact numbers, significant digits, a unit with a plural, other digits) */
export const numberTable = (lang: string, options: Record<string, unknown>): NumberTable | null => once(`${lang} ${JSON.stringify(options)}`, () => {
  if (!Intl.NumberFormat.supportedLocalesOf(lang).length) return null;
  const f = new Intl.NumberFormat(lang, options as Intl.NumberFormatOptions), o = f.resolvedOptions();
  if (o.numberingSystem !== 'latn' || o.maximumFractionDigits === undefined || o.maximumFractionDigits > 20) return null;
  const part = (n: number, type: string) => f.formatToParts(n).filter((x) => x.type === type).map((x) => x.value);
  const around = (n: number) => { const p = f.formatToParts(n), is = (x: Intl.NumberFormatPart) => /^(integer|group|decimal|fraction)$/.test(x.type); const a = p.findIndex(is), b = p.findLastIndex(is) + 1; return [p.slice(0, a), p.slice(b)].map((l) => l.map((x) => x.value).join('')) as [string, string]; };
  const int = part(1234567890, 'integer'), group = part(1234567890, 'group')[0] ?? '', last = group ? int.at(-1)!.length : 3, shift = o.style === 'percent' ? 2 : 0;
  const t: NumberTable = [...around(1), ...around(-1), part(1.23456, 'decimal')[0] ?? '.', group, last, group ? int.at(-2)!.length : 3, part(1234 / 10 ** shift, 'group').length ? 1 : 2,
    o.minimumFractionDigits ?? 0, o.maximumFractionDigits, shift];
  return NUMBERS.every((n) => written(t, n) === f.format(n)) ? t : null;
});
