// @vitest-environment node
// The date styles' tables (src/compiler/date-tables.ts): what the early file and the page module format a date style
// with in a page of one language, in place of an `Intl` formatter. A table is `Intl`'s own text for every date, or
// there is none.
import { afterEach, expect, test } from 'vitest';
import type { CompileOptions } from '../../src/compiler/index.js';
import { nextCode } from '../helpers/next-code.js';
import { dateStyles, dateTable, dateTablesCode, type DateStyle } from '../../src/compiler/date-tables.js';
import { config } from '../../src/runtime/config.js';
import { $dates, date, tableDate } from '../../src/runtime/helpers.js';

const STYLES: DateStyle[] = ['full', 'long', 'medium', 'short'];
const DAY = 86_400_000;

afterEach(() => { config.locale = null; delete process.env.SN_DATE_TABLES; });

// (a sample of its own, not the build's: every day of four years, a leap year among them, and every thirteenth day
// of fifty years, which meets every weekday, day of the month and month many times over)
test('a table gives Intl\'s text for every day of 2023 to 2026 and across 1990 to 2040, in each style, in the languages that have one', () => {
  const days: number[] = [];
  for (let ms = Date.UTC(2023, 0, 1); ms < Date.UTC(2027, 0, 1); ms += DAY) days.push(ms);
  for (let ms = Date.UTC(1990, 0, 1); ms < Date.UTC(2041, 0, 1); ms += 13 * DAY) days.push(ms);
  const langs = ['en', 'en-GB', 'en-AU', 'en-IN', 'de', 'de-CH', 'fr', 'fr-CA', 'es', 'es-MX', 'it', 'pt', 'pt-BR', 'nl', 'sv', 'da', 'nb', 'fi', 'pl', 'cs', 'sk', 'hu', 'ro', 'bg', 'el', 'tr',
    'ru', 'uk', 'he', 'hi', 'vi', 'id', 'ja', 'ko', 'zh', 'zh-TW', 'ca', 'hr', 'sr', 'sl', 'lt', 'lv', 'et', 'is', 'cy', 'ka', 'kk'];
  for (const lang of langs) for (const style of STYLES) {
    const t = dateTable(lang, style);
    expect(t, `${lang} ${style}`).not.toBeNull();
    const f = new Intl.DateTimeFormat(lang, { dateStyle: style, timeZone: 'UTC' });
    const bad = days.find((ms) => tableDate(t!, new Date(ms), true) !== f.format(ms));
    expect(bad == null ? null : `${new Date(bad).toISOString()}: ${tableDate(t!, new Date(bad), true)} / ${f.format(bad)}`, `${lang} ${style}`).toBeNull();
  }
}, 20_000);

test('a table\'s shape: twelve patterns, and the weekdays where a pattern names one', () => {
  expect(dateTable('en', 'long')).toEqual(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((m) => `${m} \x01, \x03`));
  expect(dateTable('en', 'short')![9]).toBe('10/\x01/\x04');
  expect(dateTable('de', 'medium')![2]).toBe('\x02.03.\x03');
  const full = dateTable('de', 'full')!;
  expect(full).toHaveLength(19);
  expect(full[0]).toBe('\x05, \x01. Januar \x03');
  expect(full.slice(12)).toEqual(['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag']);
  // a month whose pattern differs from the others' by more than its name
  expect(dateTable('ca', 'long')![3]).toBe('\x01 d’abril del \x03');
});

test('no table: another calendar, other digits, a tag Intl does not take', () => {
  for (const lang of ['th', 'fa', 'ar-SA', 'ar-EG', 'bn', 'mr', 'my', 'en-u-ca-buddhist', 'de-u-nu-arab', 'en_US', 'not a tag']) for (const style of STYLES) expect(dateTable(lang, style), `${lang} ${style}`).toBeNull();
});

test('a year the tables do not serve, and an invalid date, are left to Intl', () => {
  const t = dateTable('en', 'long')!;
  expect(tableDate(t, new Date(Date.UTC(1599, 11, 31)), true)).toBeNull();
  expect(tableDate(t, new Date(Date.UTC(1600, 0, 1)), true)).toBe('January 1, 1600');
  expect(tableDate(t, new Date(Date.UTC(9999, 11, 31)), true)).toBe('December 31, 9999');
  expect(tableDate(t, new Date(Date.UTC(10000, 0, 1)), true)).toBeNull();
  expect(tableDate(t, new Date(NaN), true)).toBeNull();
});

test('the styles the functions\' date() calls name: a literal style or none; not a call with a time or a computed style', () => {
  expect(dateStyles(['($) => (date($.a.at, "long"))'])).toEqual(['long']);
  expect(dateStyles(['($) => (date($.a.at))', '($) => (date($.a.at, null))'])).toEqual(['medium']);
  expect(dateStyles(['($) => ("on " + date($.a.at, \'full\') + (date($.b, "short")))'])).toEqual(['full', 'short']);
  expect(dateStyles(['($) => (date($.a.at, "medium", "short"))', '($) => (date($.a.at, null, "short"))', '($) => (date($.a.at, $.style))'])).toEqual([]);
  // a member named `date`, and another helper
  expect(dateStyles(['($) => ($.a.date($.x, "long"))', '($) => (update($.x, "long"))', '($) => ($.date)'])).toEqual([]);
});

test('the tables as written into a page: the styles that have one; none with SN_DATE_TABLES=0', () => {
  const fns = ['($) => (date($.a, "long"))', '($) => (date($.b))'];
  // eslint-disable-next-line no-eval -- the generated source, an object literal
  expect((0, eval)(`(${dateTablesCode('en', fns)})`)).toEqual({ long: dateTable('en', 'long'), medium: dateTable('en', 'medium') });
  expect(dateTablesCode('th', fns)).toBeNull();
  expect(dateTablesCode('en', ['($) => (date($.a, "medium", "short"))'])).toBeNull();
  process.env.SN_DATE_TABLES = '0';
  expect(dateTablesCode('en', fns)).toBeNull();
});

test('$dates: a date style from its table without an Intl formatter; a time, another style, another locale, a calendar date in UTC, as date()', () => {
  const Real = Intl.DateTimeFormat;
  let built = 0;
  (Intl as any).DateTimeFormat = new Proxy(Real, { construct: (t, a) => { built++; return new (t as any)(...a); } });
  try {
    config.locale = { get: () => 'de', set: () => {} };
    const d = $dates('de', { long: dateTable('de', 'long')!, medium: dateTable('de', 'medium')! });
    const local = new Date(2026, 2, 4, 23, 30);
    expect(d(local, 'long')).toBe('4. März 2026');
    expect(d(local)).toBe('04.03.2026');
    expect(d(local, null)).toBe('04.03.2026');
    // a calendar date is that day everywhere; missing and invalid values are empty
    expect(d('2026-11-11', 'long')).toBe('11. November 2026');
    expect(d(null)).toBe('');
    expect(d('')).toBe('');
    expect(d('nonsense')).toBe('');
    expect(built).toBe(0);
    // what the tables do not hold is `date`'s
    expect(d(local, 'full')).toBe(date(local, 'full'));
    expect(d(local, 'medium', 'short')).toBe(date(local, 'medium', 'short'));
    expect(d(local, null, 'short')).toBe(date(local, null, 'short'));
    expect(d(new Date(Date.UTC(1500, 5, 1, 12)), 'long')).toBe(date(new Date(Date.UTC(1500, 5, 1, 12)), 'long'));
    expect(built).toBeGreaterThan(0);
    // the app's locale is another than the page's: Intl in that locale
    config.locale = { get: () => 'fr', set: () => {} };
    expect(d(local, 'long')).toBe('4 mars 2026');
  } finally { (Intl as any).DateTimeFormat = Real; }
});

const html = (lang: string, body: string) => `<!doctype html><html${lang ? ` lang="${lang}"` : ''}><head></head><body data-sn-state="{ d: '2026-01-26T00:00:00Z', at: $now }">${body}</body></html>`;
/** the page built for the next back end: its first-render module (`code`) and its draw module (`draw`) */
function build(page: string, extra: Partial<CompileOptions> = {}) {
  const opts: CompileOptions = { file: '/app/index.html', root: '/app', dev: false, readFile: () => '', moduleSrc: '/page.js', helpers: { module: '/h.js', names: [], namespaces: {} }, prerender: true, ...extra };
  const out = nextCode(page, opts, { split: true, draw: true, shareT: true });
  expect(out.parts.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
  expect(out.page.draw).toBeTruthy();
  return { code: out.page.code!, draw: out.page.draw! };
}

test('a page in one language: the draw module and the first-render module read the same tables, and neither imports date()', () => {
  const out = build(html('en', '<span data-sn-text="date(d, \'long\')"></span><span data-sn-text="date(at)"></span><button data-sn-on-click="d = \'2026-02-01T00:00:00Z\'">x</button>'));
  const tables = /const date = \$dates(?:Draw)?\("en", (\{.*\})\);/;
  // the draw renders only the first (the clock waits for the first-render module), and still carries both styles
  expect(out.draw).toMatch(/import \{[^}]*\$datesDraw[^}]*\} from "@tiaforge-ui\/sinter\/next\/helpers";/);
  expect(out.draw).toMatch(/^const date = \$datesDraw\("en", \{ long: \[.*\], medium: \[.*\] \}\);/m);
  expect(out.code).toMatch(/import \{ \$lang, \$dates \} from "@tiaforge-ui\/sinter\/next\/helpers";/);
  expect(out.code).toMatch(/^const date = \$dates\("en", \{ long: \[.*\], medium: \[.*\] \}\);/m);
  expect(out.code).toContain('$lang("en");');
  for (const m of [out.draw, out.code]) expect(m).not.toMatch(/import \{[^}]*\bdate\b/);
  expect(tables.exec(out.draw)![1]).toBe(tables.exec(out.code)![1]);
});

test('no tables: a page without a language, a language without one, a call with a time, SN_DATE_TABLES=0', () => {
  const body = '<span data-sn-text="date(d, \'long\')"></span><button data-sn-on-click="d = \'2026-02-01T00:00:00Z\'">x</button>';
  const plain = (out: ReturnType<typeof build>) => { for (const m of [out.draw, out.code]) { expect(m).not.toContain('$dates'); expect(m).toMatch(/import \{[^}]*\bdate\b[^}]*\} from "@tiaforge-ui\/sinter\/next\/helpers"/); } };
  plain(build(html('', body)));
  plain(build(html('th', body)));
  plain(build(html('en', body.replace("'long'", "'long', 'short'"))));
  process.env.SN_DATE_TABLES = '0';
  plain(build(html('en', body)));
});
