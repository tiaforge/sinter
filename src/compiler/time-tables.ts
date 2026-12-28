// A date with a time as a table the build reads off `Intl` (`sinter({ embed: { html } })`), so that a server needs no language
// data; only when it gives exactly what `Intl` gives for a wide sample, as with the date tables (date-tables.ts).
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
