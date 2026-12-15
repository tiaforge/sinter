// @vitest-environment node
// The built-in helpers of the next back end (src/next/rt/helpers.ts): the same names and results as main's
// (src/runtime/helpers.ts, the core's `$k` and URL fillers), compared on the same inputs in several locales; the
// locale source (`L`, `$lang`); `relative`'s clock is env.ts's; and a page that imports one helper ships no other's code.
import { afterEach, describe, expect, test } from 'vitest';
import { build, type Rollup } from 'vite';
import { resolve } from 'node:path';
import * as main from '../../src/runtime/helpers.js';
import { config } from '../../src/runtime/config.js';
import * as mainUrl from '../../src/runtime/url.js';
import * as h from '../../src/next/rt/helpers.js';
import { setEnv } from '../../src/next/rt/env.js';

const LOCALES = [undefined, 'en-US', 'de-DE', 'ja-JP', 'ar-EG'];
const setLocale = (l: string | undefined) => {
  h.L.get = l ? () => l : undefined;
  config.locale = l ? { get: () => l, set: () => {} } : null;
};
afterEach(() => { setLocale(undefined); setEnv(null); });

const DATES: unknown[] = ['2026-03-04', '2026-03-04T23:30:00Z', '2026-03-04T10:00:00', 0, 1767225600000, new Date(Date.UTC(1999, 11, 31)), null, '', 'nope', undefined];
const STYLES: Array<[('full' | 'long' | 'medium' | 'short' | null)?, ('full' | 'long' | 'medium' | 'short')?]> = [[], ['long'], ['short'], ['full'], ['medium', 'short'], [null, 'short'], [null]];
const NUMBERS: unknown[] = [0, 1234.5, -7, '42', '1e3', null, '', 'x', NaN, 1e21];
const SIZES: unknown[] = [0, 1, 1023, 1024, 1536, 10 * 1024 ** 2, 5.5 * 1024 ** 3, 3 * 1024 ** 5, -2048, '2048', null, '', 'x'];

describe('the same results as main\'s helpers', () => {
  test.each(LOCALES)('date, number, bytes, relative (locale %s)', (l) => {
    setLocale(l);
    for (const v of DATES) for (const s of STYLES) expect(h.date(v, ...s)).toBe(main.date(v, ...s));
    for (const v of NUMBERS) {
      expect(h.number(v)).toBe(main.number(v));
      expect(h.number(v, { style: 'percent' })).toBe(main.number(v, { style: 'percent' }));
    }
    for (const v of SIZES) expect(h.bytes(v)).toBe(main.bytes(v));
    const at = Date.parse('2026-03-04T12:00:00Z');
    for (const d of [-400 * 86400, -40 * 86400, -8 * 86400, -86400, -3600 * 5, -120, -1, 0, 30, 86400 * 2, 86400 * 400]) {
      expect(h.relative(at + d * 1000, at)).toBe(main.relative(at + d * 1000, at));
    }
    for (const v of [null, '', 'nope']) expect(h.relative(v, at)).toBe(main.relative(v, at));
  });

  test('$k and the URL fillers are main\'s', () => {
    expect(h.$k('title')).toBe('title');
    for (const k of ['__proto__', 'constructor', 'prototype']) expect(() => h.$k(k)).toThrow(/not allowed/);
    expect(h.$hv('a b/c')).toBe(mainUrl.$hv('a b/c'));
    expect(() => h.$hv('..')).toThrow(/refused/);
    expect(h.$hq([['tag', 'x y'], ['n', null], 'limit=10'])).toBe(mainUrl.$hq([['tag', 'x y'], ['n', null], 'limit=10']));
    expect(h.$href(['/a/', 0, '?q=', 1], ['x/y', 'z'])).toBe(mainUrl.$href(['/a/', 0, '?q=', 1], ['x/y', 'z']));
  });

  test('$dates: a page in one language reads the build\'s tables; anything else is date()\'s', () => {
    // a table of one style: the twelve months' patterns, then the seven weekdays
    const t = { long: [...Array.from({ length: 12 }, (_, m) => `\x01. M${m + 1} \x03`), 'So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'] };
    h.$lang('de-DE');
    config.locale = { get: () => 'de-DE', set: () => {} };
    const ours = h.$dates('de-DE', t), theirs = main.$dates('de-DE', t);
    for (const v of DATES) for (const s of STYLES) expect(ours(v, ...s)).toBe(theirs(v, ...s));
    expect(ours('2026-03-04', 'long')).toBe('4. M3 2026');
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
