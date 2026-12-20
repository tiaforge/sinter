// The names generated code calls besides the runtime's functions (docs/proposals/next-backend.md §1.2; main's
// src/runtime/helpers.ts and the core's exports): the built-in helpers `date`, `relative`, `number`, `bytes` (same
// names and semantics as main's, docs/attributes.md), `$k` (computed member access), the URL fillers `$href`, `$hq`,
// `$hv` (src/shared), and `$lang` / `$dates` for a page in one language. The generator imports each from
// `@tiaforge-ui/sinter/next/helpers` only where the page's code calls it; nothing here runs as the module loads, so a
// page that calls `bytes` ships no date or relative-time code.
//
// The locale: `L.get` (api.ts sets it from `configure({ locale })`, task 1.14), else the page's `$lang(…)`, else the
// browser's. Formatters are kept per kind, locale and options (building one costs far more than formatting with it).
import { now } from './env.js';

export { $k } from '../../shared/keys.js';
export { $href, $hq, $hv } from '../../shared/url.js';

/** Where the formatters read the locale: the app's source (`configure({ locale })`), else none (the browser's). */
export const L: { get?: () => string | undefined } = {};

/** A page in one language: the locale the formatters use, unless the app set a source. */
export const $lang = (l: string): void => { L.get ??= () => l; };

type F = Intl.DateTimeFormat | Intl.RelativeTimeFormat | Intl.NumberFormat;
let cache: Map<string, F> | undefined;

/** The formatter of `kind` for the locale now and options `o`, made once. */
function fmt<T extends F>(make: new (l: string | undefined, o: any) => T, kind: string, o?: object): T {
  const l = L.get?.(), key = `${kind}\0${l ?? ''}\0${o ? JSON.stringify(o) : ''}`;
  let f = (cache ??= new Map()).get(key) as T | undefined;
  if (!f) {
    // bounded: options from markup are few, but a helper fed computed options must not grow it forever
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

/** A calendar date (`2026-11-11`): shown in UTC, so it is the same day for every visitor. (The compiler's folds too.) */
export const calendar = (v: unknown): v is string => typeof v == 'string' && /^\d{4}-\d\d-\d\d$/.test(v);

/**
 * A date, a time, or both: `date(v)`, `date(v, 'long')`, `date(v, 'medium', 'short')` (with the time),
 * `date(v, null, 'short')` (the time only). A calendar date (`2026-03-04`) is that day wherever it is shown.
 */
export function date(v: unknown, style: Style | null = 'medium', timeStyle?: Style): string {
  const d = toDate(v);
  return d ? fmt(Intl.DateTimeFormat, 'd', dateOptions(v, style, timeStyle)).format(d) : '';
}

/** `date`'s formatter options. */
function dateOptions(v: unknown, style: Style | null, timeStyle?: Style): Intl.DateTimeFormatOptions {
  const o: Intl.DateTimeFormatOptions = { ...(style ? { dateStyle: style } : {}), ...(timeStyle ? { timeStyle } : {}) };
  if (!style && !timeStyle) o.dateStyle = 'medium';
  return { ...o, timeZone: !timeStyle && calendar(v) ? 'UTC' : undefined };
}

/**
 * A date by a date style's table the build read off `Intl` in the page's language (compiler/date-tables.ts): the
 * month's pattern, \x01 the day, \x02 the day in two digits, \x03 the year, \x04 its last two digits, \x05 the weekday
 * (the seven names after the twelve patterns, Sunday first). Null for a year the build did not check. (date-tables.ts checks
 * its tables with it.)
 */
export function tableDate(t: string[], d: Date, utc: boolean): string | null {
  const get = (k: 'FullYear' | 'Month' | 'Date' | 'Day'): number => d[`get${utc ? 'UTC' : ''}${k}`](), two = (n: number) => (n < 10 ? '0' : '') + n;
  const y = get('FullYear'), day = get('Date'), v = [day, two(day), y, two(y % 100), t[12 + get('Day')]];
  return y >= 1600 && y <= 9999 ? t[get('Month')]!.replace(/[\x01-\x05]/g, (c) => v[c.charCodeAt(0) - 1] as string) : null;
}

/**
 * `date` on a page in one language (`lang`): a date in a style the build wrote a table for (`t`) is read off the table,
 * without `Intl`; anything else (a time, another style, another locale now, a year the tables do not serve) is `date`'s.
 */
export const $dates = (lang: string, t: Partial<Record<Style, string[]>>): typeof date => (v, style = 'medium', timeStyle) => {
  const p = timeStyle || L.get?.() !== lang ? undefined : t[style ?? 'medium'], d = p && toDate(v);
  return (d && tableDate(p!, d, calendar(v))) ?? date(v, style, timeStyle);
};

/**
 * `$dates` in a draw module (CONTRACT.md "Draw pass"): the locale is the page's language there (no app source, no
 * `$locale`), so the tables serve their styles; anything else gets a formatter of its own (no cache: a draw formats
 * few dates, and those mostly off the tables). The same text as `$dates`.
 */
export const $datesDraw = (lang: string, t: Partial<Record<Style, string[]>>): typeof date => (v, style = 'medium', timeStyle) => {
  const d = toDate(v), p = timeStyle ? undefined : t[style ?? 'medium'];
  return d ? (p && tableDate(p, d, calendar(v))) ?? new Intl.DateTimeFormat(lang, dateOptions(v, style, timeStyle)).format(d) : '';
};

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1],
];

/** "3 days ago", relative to `at` (default: the clock `$now` reads, env.ts `now`). */
export function relative(v: unknown, at: unknown = now()): string {
  const d = toDate(v), n = toDate(at);
  if (!d || !n) return '';
  const diff = (d.getTime() - n.getTime()) / 1000;
  const rtf = fmt(Intl.RelativeTimeFormat, 'r', { numeric: 'auto' });
  for (const [unit, secs] of UNITS) if (Math.abs(diff) >= secs || unit == 'second') return rtf.format(Math.round(diff / secs), unit);
  return '';
}

/** A number in the locale's way (`Intl.NumberFormat` options); '' for none. */
export function number(v: unknown, opts?: Intl.NumberFormatOptions): string {
  if (v == null || v === '' || Number.isNaN(Number(v))) return '';
  return fmt(Intl.NumberFormat, 'n', opts).format(Number(v));
}

const BYTES = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'];

/** A size in bytes, in 1024s: `1.5 kB`; '' for none. */
export function bytes(v: unknown): string {
  let n = Number(v), i = 0;
  if (v == null || v === '' || Number.isNaN(n)) return '';
  while (Math.abs(n) >= 1024 && i < BYTES.length - 1) { n /= 1024; i++; }
  return fmt(Intl.NumberFormat, 'n', { style: 'unit', unit: BYTES[i], unitDisplay: 'short', maximumFractionDigits: i ? 1 : 0 }).format(n);
}
