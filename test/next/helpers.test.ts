// @vitest-environment node
// The built-in helpers of the next back end (src/next/rt/helpers.ts): the results main's helpers gave
// (src/runtime/helpers.ts, compared on these inputs until main was removed), as fixed expectations: which `Intl`
// formatter each input gets, in several locales (the strings themselves vary with Node's ICU, so they are made here
// with `Intl`), and the URL fillers' strings; the locale source (`L`, `$lang`); `relative`'s clock is env.ts's; and a
// page that imports one helper ships no other's code.
import { afterEach, describe, expect, test } from 'vitest';
import { build, type Rollup } from 'vite';
import { resolve } from 'node:path';
import * as h from '../../src/next/rt/helpers.js';
import { setEnv } from '../../src/next/rt/env.js';

const LOCALES = [undefined, 'en-US', 'de-DE', 'ja-JP', 'ar-EG'];
const setLocale = (l: string | undefined) => { h.L.get = l ? () => l : undefined; };
afterEach(() => { setLocale(undefined); setEnv(null); });

const DATES: unknown[] = ['2026-03-04', '2026-03-04T23:30:00Z', '2026-03-04T10:00:00', 0, 1767225600000, new Date(Date.UTC(1999, 11, 31)), null, '', 'nope', undefined];
const STYLES: Array<[('full' | 'long' | 'medium' | 'short' | null)?, ('full' | 'long' | 'medium' | 'short')?]> = [[], ['long'], ['short'], ['full'], ['medium', 'short'], [null, 'short'], [null]];
const NUMBERS: unknown[] = [0, 1234.5, -7, '42', '1e3', null, '', 'x', NaN, 1e21];
const SIZES: unknown[] = [0, 1, 1023, 1024, 1536, 10 * 1024 ** 2, 5.5 * 1024 ** 3, 3 * 1024 ** 5, -2048, '2048', null, '', 'x'];

// Main's rules, written out: what each input is formatted with.
/** a date: `Intl.DateTimeFormat` with the styles (none: `dateStyle: 'medium'`), a calendar date without a time in UTC; '' for none or an invalid one */
const wantDate = (l: string | undefined, v: unknown, style: string | null = 'medium', timeStyle?: string) => {
  if (v == null || v === '') return '';
  const d = v instanceof Date ? v : new Date(v as string | number);
  if (Number.isNaN(d.getTime())) return '';
  const o: Intl.DateTimeFormatOptions = { ...(style ? { dateStyle: style as 'long' } : {}), ...(timeStyle ? { timeStyle: timeStyle as 'long' } : {}) };
  if (!style && !timeStyle) o.dateStyle = 'medium';
  if (!timeStyle && typeof v == 'string' && /^\d{4}-\d\d-\d\d$/.test(v)) o.timeZone = 'UTC';
  return new Intl.DateTimeFormat(l, o).format(d);
};
/** a number: `Intl.NumberFormat` with the options; '' for null, '' and what is not a number */
const wantNumber = (l: string | undefined, v: unknown, o?: Intl.NumberFormatOptions) => (v == null || v === '' || Number.isNaN(Number(v)) ? '' : new Intl.NumberFormat(l, o).format(Number(v)));
/** a size: divided by 1024 up to terabytes, short units, no fraction for bytes, one digit else */
const wantBytes = (l: string | undefined, v: unknown) => {
  let n = Number(v), i = 0;
  if (v == null || v === '' || Number.isNaN(n)) return '';
  const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'];
  while (Math.abs(n) >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return new Intl.NumberFormat(l, { style: 'unit', unit: units[i], unitDisplay: 'short', maximumFractionDigits: i ? 1 : 0 }).format(n);
};
/** a moment against another: the largest unit the difference reaches (seconds at least), rounded, `numeric: 'auto'` */
const wantRelative = (l: string | undefined, v: number, at: number) => {
  const diff = (v - at) / 1000, rtf = new Intl.RelativeTimeFormat(l, { numeric: 'auto' });
  for (const [unit, secs] of [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]] as const) {
    if (Math.abs(diff) >= secs || unit == 'second') return rtf.format(Math.round(diff / secs), unit);
  }
  return '';
};

describe('main\'s results', () => {
  test.each(LOCALES)('date, number, bytes, relative (locale %s)', (l) => {
    setLocale(l);
    for (const v of DATES) for (const s of STYLES) expect(h.date(v, ...s)).toBe(wantDate(l, v, ...s));
    for (const v of NUMBERS) {
      expect(h.number(v)).toBe(wantNumber(l, v));
      expect(h.number(v, { style: 'percent' })).toBe(wantNumber(l, v, { style: 'percent' }));
    }
    for (const v of SIZES) expect(h.bytes(v)).toBe(wantBytes(l, v));
    const at = Date.parse('2026-03-04T12:00:00Z');
    for (const d of [-400 * 86400, -40 * 86400, -8 * 86400, -86400, -3600 * 5, -120, -1, 0, 30, 86400 * 2, 86400 * 400]) {
      expect(h.relative(at + d * 1000, at)).toBe(wantRelative(l, at + d * 1000, at));
    }
    for (const v of [null, '', 'nope']) expect(h.relative(v, at)).toBe('');
  });

  test('a few in en-US, as main gave them', () => {
    setLocale('en-US');
    expect([h.date('2026-03-04', 'long'), h.date('2026-03-04'), h.date(null), h.date('nope')]).toEqual(['March 4, 2026', 'Mar 4, 2026', '', '']);
    expect([h.number(1234.5), h.number('42'), h.number('x'), h.number(null)]).toEqual(['1,234.5', '42', '', '']);
    expect([h.bytes(0), h.bytes(1023), h.bytes(1536), h.bytes(10 * 1024 ** 2), h.bytes(''), h.bytes('abc')]).toEqual(['0 byte', '1,023 byte', '1.5 kB', '10 MB', '', '']);
    const at = Date.parse('2026-03-04T12:00:00Z');
    expect([h.relative(at - 86400_000, at), h.relative(at - 3 * 86400_000, at), h.relative(at + 3600_000, at)]).toEqual(['yesterday', '3 days ago', 'in 1 hour']);
  });

  test('$k and the URL fillers are main\'s', () => {
    expect(h.$k('title')).toBe('title');
    for (const k of ['__proto__', 'constructor', 'prototype']) expect(() => h.$k(k)).toThrow(/not allowed/);
    expect(h.$hv('a b/c')).toBe('a%20b%2Fc');
    expect(() => h.$hv('..')).toThrow(/refused/);
    expect(h.$hq([['tag', 'x y'], ['n', null], 'limit=10'])).toBe('?tag=x%20y&limit=10');
    expect(h.$href(['/a/', 0, '?q=', 1], ['x/y', 'z'])).toBe('/a/x%2Fy?q=z');
  });

  test('$dates: a page in one language reads the build\'s tables; anything else is date()\'s', () => {
    // a table of one style: the twelve months' patterns, then the seven weekdays
    const t = { long: [...Array.from({ length: 12 }, (_, m) => `\x01. M${m + 1} \x03`), 'So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'] };
    h.$lang('de-DE');
    const ours = h.$dates('de-DE', t);
    // main's: the table for a date in a style it holds (a calendar date in UTC, a moment in the visitor's zone), a
    // year from 1600 to 9999; anything else date()'s
    for (const v of DATES) for (const s of STYLES) {
      const d = v == null || v === '' ? null : v instanceof Date ? v : new Date(v as string | number);
      const table = !s[1] && s[0] === 'long' && d && !Number.isNaN(d.getTime()) ? h.tableDate(t.long, d, typeof v == 'string' && /^\d{4}-\d\d-\d\d$/.test(v)) : null;
      expect(ours(v, ...s)).toBe(table ?? h.date(v, ...s));
    }
    expect(ours('2026-03-04', 'long')).toBe('4. M3 2026');
    expect(ours(new Date(Date.UTC(1999, 11, 31)), 'long')).toMatch(/^(31\. M12|1\. M1) (1999|2000)$/);
    // another locale now: not the table
    h.L.get = () => 'en-US';
    expect(ours('2026-03-04', 'long')).toBe(h.date('2026-03-04', 'long'));
  });
});

describe('the locale and the clock', () => {
  test('$lang is the locale unless the app set a source; L.get wins', () => {
    h.$lang('de-DE');
    expect(h.number(1234.5)).toBe(new Intl.NumberFormat('de-DE').format(1234.5));
    h.$lang('en-US');
    expect(h.number(1234.5)).toBe(new Intl.NumberFormat('de-DE').format(1234.5));
    h.L.get = () => 'en-US';
    expect(h.number(1234.5)).toBe('1,234.5');
  });

  test('relative() without `now` reads env.ts\'s clock (render()\'s fake one)', () => {
    setLocale('en-US');
    const at = Date.parse('2026-03-04T12:00:00Z');
    setEnv({ now: () => at });
    expect(h.relative(at - 3 * 86400 * 1000)).toBe('3 days ago');
    expect(h.relative(at + 3600 * 1000)).toBe('in 1 hour');
  });
});

test('tree shaking: a page that imports `bytes` ships neither date nor relative-time code, nor the URL fillers', async () => {
  const file = resolve(__dirname, '../../src/next/rt/helpers.ts');
  const out = await build({
    configFile: false, logLevel: 'silent',
    plugins: [{ name: 'entry', resolveId: (id) => (id == 'entry' ? id : null), load: (id) => (id == 'entry' ? `import { bytes } from ${JSON.stringify(file)};\nglobalThis.x = bytes;\n` : null) }],
    build: { write: false, minify: true, modulePreload: false, rollupOptions: { input: 'entry' } },
  }) as Rollup.RollupOutput[] | Rollup.RollupOutput;
  const code = (Array.isArray(out) ? out : [out]).flatMap((o) => o.output).map((c) => (c.type == 'chunk' ? c.code : '')).join('\n');
  expect(code).toContain('NumberFormat');
  expect(code).not.toMatch(/DateTimeFormat|RelativeTimeFormat|encodeURIComponent|not allowed/);
}, 30_000);
