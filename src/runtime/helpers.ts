// Built-in helpers. Each reads the current locale, so bindings that call them
// re-run when `$locale` changes.
import { config } from './config.js';
import { envOf } from './env.js';

const locale = () => config.locale?.get();

/**
 * A page in one language (`localePrefix`, or a build in its content's base language): the locale the built-in
 * formatters use, unless the app's `configure({ locale })` set one. The page module and the early file call it.
 */
export function $lang(l: string): void {
  config.locale ??= { get: () => l, set: () => {} };
}

// Building an Intl formatter costs far more than formatting with it: one per kind, locale and
// options, reused. A locale switch reads another key, so nothing needs clearing.
const cache = new Map<string, Intl.DateTimeFormat | Intl.RelativeTimeFormat | Intl.NumberFormat>();
function fmt<T extends Intl.DateTimeFormat | Intl.RelativeTimeFormat | Intl.NumberFormat>(
  make: new (l: string | undefined, o: any) => T, kind: string, o?: object,
): T {
  const l = locale(), key = `${kind}\0${l ?? ''}\0${o ? JSON.stringify(o) : ''}`;
  let f = cache.get(key) as T | undefined;
  if (!f) {
    // a bounded map: options from markup are few, but a helper fed computed options must not grow it forever
    if (cache.size >= 200) cache.clear();
    cache.set(key, (f = new make(l, o)));
  }
  return f;
}

const toDate = (v: unknown): Date | null => {
  if (v == null || v === '') return null;
  const d = v instanceof Date ? v : new Date(v as string | number);
  return Number.isNaN(d.getTime()) ? null : d;
};

type Style = 'full' | 'long' | 'medium' | 'short';

/**
 * A calendar date (`2026-11-11`): JavaScript reads it as midnight UTC (a date-time without an offset is local),
 * so it is the same day for every visitor only when it is shown in UTC too
 */
export const isCalendarDate = (v: unknown): v is string => typeof v == 'string' && /^\d{4}-\d\d-\d\d$/.test(v);

/**
 * A date, a time, or both: `date(v)`, `date(v, 'long')`, `date(v, 'medium', 'short')` (with the time),
 * `date(v, null, 'short')` (the time only), or `date(v, { month: 'short', year: 'numeric' })` with `Intl`'s own options.
 * A calendar date (`2026-03-04`) is that day wherever it is shown.
 */
export function date(v: unknown, style?: Style | null, timeStyle?: Style): string;
export function date(v: unknown, options: Intl.DateTimeFormatOptions): string;
export function date(v: unknown, style: Style | null | Intl.DateTimeFormatOptions = 'medium', timeStyle?: Style): string {
  const d = toDate(v);
  if (!d) return '';
  // (a calendar date in the options' `timeZone` could be the day before: it is read in UTC there too)
  if (style && typeof style == 'object') return fmt(Intl.DateTimeFormat, 'd', isCalendarDate(v) ? { ...style, timeZone: 'UTC' } : style).format(d);
  const o: Intl.DateTimeFormatOptions = { ...(style ? { dateStyle: style } : {}), ...(timeStyle ? { timeStyle } : {}) };
  if (!style && !timeStyle) o.dateStyle = 'medium';
  return fmt(Intl.DateTimeFormat, 'd', { ...o, timeZone: !timeStyle && isCalendarDate(v) ? 'UTC' : undefined }).format(d);
}

/**
 * A date by a date style's table, which the build read off `Intl` in the page's language (compiler/date-tables.ts):
 * its month's pattern, in which \x01 is the day, \x02 the day in two digits, \x03 the year, \x04 the year's last two
 * digits and \x05 the weekday's name (the seven after the twelve patterns, Sunday first). `utc`: a calendar date, read
 * in UTC; any other in the visitor's time zone, as `Intl` reads it. Null for a year the build did not check.
 */
export function tableDate(t: string[], d: Date, utc: boolean): string | null {
  const get = (k: 'FullYear' | 'Month' | 'Date' | 'Day'): number => d[`get${utc ? 'UTC' : ''}${k}`](), two = (n: number) => (n < 10 ? '0' : '') + n;
  const y = get('FullYear'), day = get('Date'), v = [day, two(day), y, two(y % 100), t[12 + get('Day')]];
  // (an invalid date's year is no number: null too)
  return y >= 1600 && y <= 9999 ? t[get('Month')]!.replace(/[\x01-\x05]/g, (c) => v[c.charCodeAt(0) - 1] as string) : null;
}

/**
 * The early file's `date` on a page in one language (`lang`): a date in a style the build wrote a table for (`t`) is
 * read off the table, without `Intl`, whose first formatter costs a document about 10 ms before the first paint
 * (docs/first-paint.md#the-early-script). Anything else is `date`'s: a time, a style without a table, a locale the
 * app's early module set that is not the page's, `Intl`'s own options, a year the tables do not serve.
 */
export const $dates = (lang: string, t: Partial<Record<Style, string[]>>): typeof date => (v: unknown, style: any = 'medium', timeStyle?: Style) => {
  const p = timeStyle || locale() !== lang ? undefined : t[(style ?? 'medium') as Style], d = p && toDate(v);
  return (d && tableDate(p!, d, isCalendarDate(v))) ?? date(v, style, timeStyle);
};

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1],
];

/** "3 days ago", relative to `now` (default: the clock `$now` reads; a binding calling it follows `$now`). */
export function relative(v: unknown, now: unknown = envOf(config).now()): string {
  const d = toDate(v), n = toDate(now);
  if (!d || !n) return '';
  const diff = (d.getTime() - n.getTime()) / 1000;
  const rtf = fmt(Intl.RelativeTimeFormat, 'r', { numeric: 'auto' });
  for (const [unit, secs] of UNITS) {
    if (Math.abs(diff) >= secs || unit === 'second') return rtf.format(Math.round(diff / secs), unit);
  }
  return '';
}

export function number(v: unknown, opts?: Intl.NumberFormatOptions): string {
  if (v == null || v === '' || Number.isNaN(Number(v))) return '';
  return fmt(Intl.NumberFormat, 'n', opts).format(Number(v));
}

const BYTE_UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'];

export function bytes(v: unknown): string {
  let n = Number(v);
  if (v == null || v === '' || Number.isNaN(n)) return '';
  let i = 0;
  while (Math.abs(n) >= 1024 && i < BYTE_UNITS.length - 1) { n /= 1024; i++; }
  return fmt(Intl.NumberFormat, 'n', { style: 'unit', unit: BYTE_UNITS[i], unitDisplay: 'short', maximumFractionDigits: i ? 1 : 0 }).format(n);
}
