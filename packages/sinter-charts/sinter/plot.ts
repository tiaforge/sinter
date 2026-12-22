// The whole library: rows in, positions out. Pure and with no DOM, so the build runs it for data it knows,
// the early script for embedded data, and the page for live data.
import type { Band, Bar, Kind, Options, Plot, Scale, Tick } from './sinter.types.js';

/** A chart the build draws has a tooltip per point in its HTML, up to this many. */
const BANDS_MAX = 200;
const X_LABELS = 6;

const pct = (n: number) => Math.round(n * 100) / 100;
const number = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** `charts.line(visits, { x: 'month', y: ['visits', { key: 'signups', label: 'sign-ups' }] })` */
export function line<T extends object>(rows: readonly T[] | null | undefined, options: Options<T>): Plot { return prepare(rows, options, 'line'); }

/** The same as bars, grouped when `y` lists several fields. */
export function bar<T extends object>(rows: readonly T[] | null | undefined, options: Options<T>): Plot { return prepare(rows, options, 'bar'); }

// A prop is its expression, evaluated at every read (about eight times a render), and rows may be changed in place: so
// the fields the chart reads are copied out of the rows and compared with those of the last layouts.
function prepare<T extends object>(rows: readonly T[] | null | undefined, { x, y }: Options<T>, kind: Kind): Plot {
  const series = (Array.isArray(y) ? y : [y]).map((s) => (typeof s === 'object' ? s : { key: s, label: s }));
  const cells: (string | number | null)[] = [];
  for (const r of rows ?? []) {
    cells.push(String(r[x as keyof T] ?? ''));
    for (const s of series) cells.push(number(r[s.key as keyof T]));
  }
  return layout(cells, series.map((s) => String(s.label ?? s.key)), kind);
}

type Layout = (cells: readonly (string | number | null)[], labels: readonly string[], kind: Kind) => Plot;

/** Keeps the last results. memo() would do, but builds a string of all its arguments at every read: 9 ms for 10,000 rows. */
function recent(compute: Layout, size = 16): Layout {
  const kept: Plot[] = [];
  const same = (a: readonly unknown[], b: readonly unknown[]) => a.length === b.length && a.every((v, i) => v === b[i]);
  return (cells, labels, kind) => {
    const i = kept.findIndex(({ scale: s }) => s.kind === kind && same(s.labels, labels) && same(s.cells, cells));
    const plot = i < 0 ? compute(cells, labels, kind) : kept.splice(i, 1)[0]!;
    kept.unshift(plot);
    if (kept.length > size) kept.pop();
    return plot;
  };
}

const layout = recent((cells, labels, kind) => {
  const width = labels.length + 1, n = cells.length / width;
  const value = (i: number, k: number) => cells[i * width + 1 + k] as number | null;

  let min = 0, max = 0;
  for (let i = 0; i < n; i++) for (let k = 0; k < labels.length; k++) {
    const v = value(i, k);
    if (v !== null) { if (v < min) min = v; if (v > max) max = v; }
  }
  const step = niceStep((max - min) / 4 || 1);
  const low = Math.floor(min / step) * step, high = Math.ceil(max / step) * step || step;
  const Y = (v: number) => yOf(v, low, high), X = (i: number) => xOf(kind, i, n);
  const slot = n ? 100 / n : 100;

  const zero = Y(0), group = slot * 0.7, one = group / labels.length;
  const scale: Scale = { kind, cells, labels, low, high };
  const every = Math.max(1, Math.ceil(n / X_LABELS));

  const yTicks: Tick[] = [];
  if (n) for (let i = 0, count = Math.round((high - low) / step); i <= count; i++) yTicks.push({ at: Y(low + i * step), text: format(low + i * step) });

  return {
    kind,
    series: labels.map((label, k) => {
      let path = '', pen = false;
      const bars: Bar[] = [];
      for (let i = 0; i < n; i++) {
        const v = value(i, k);
        if (v === null) { pen = false; continue; } // a gap, not a zero
        if (kind === 'line') { path += `${pen ? 'L' : 'M'}${X(i)} ${Y(v)}`; pen = true; }
        else bars.push({ x: pct(i * slot + (slot - group) / 2 + k * one + one * 0.04), w: pct(one * 0.92), y: Math.min(Y(v), zero), h: pct(Math.abs(Y(v) - zero)) });
      }
      return { label, path, bars };
    }),
    yTicks,
    xTicks: Array.from({ length: Math.ceil(n / every) }, (_, j) => ({ at: X(j * every), text: cells[j * every * width] as string })),
    bands: n > BANDS_MAX ? [] : Array.from({ length: n }, (_, i) => band(scale, i)),
    scale,
  };
});

/** The point under the pointer: `at` from 0 (the plot's left edge) to 1 */
export function indexAt({ kind, cells, labels }: Scale, at: number): number {
  const n = cells.length / (labels.length + 1);
  return Math.max(0, Math.min(n - 1, kind === 'bar' ? Math.floor(at * n) : Math.round(at * (n - 1))));
}

/** One point's tooltip and table row */
export function band({ kind, cells, labels, low, high }: Scale, i: number): Band {
  const width = labels.length + 1, n = cells.length / width, title = cells[i * width] as string;
  const marks = labels.map((label, k) => {
    const v = cells[i * width + 1 + k] as number | null;
    return { series: k, label, text: v === null ? '–' : format(v), y: v === null ? null : yOf(v, low, high), row: 40 + k * 18 };
  });
  // no text measuring without a browser: a width that fits the longest line at 12px
  const w = 40 + Math.ceil(7 * Math.max(title.length, ...marks.map((m) => m.label.length + m.text.length + 2)));
  const at = xOf(kind, i, n), half = 50 / Math.max(1, n - 1);
  const left = kind === 'bar' ? (i * 100) / n : Math.max(0, at - half);
  const right = kind === 'bar' ? ((i + 1) * 100) / n : Math.min(100, at + half);
  return { kind, x: pct(left), w: pct(right - left), at, title, marks, tip: { x: at > 50 ? -w - 10 : 10, w, h: 30 + marks.length * 18 } };
}

// lines run from edge to edge, bars sit in the middle of their slot
const xOf = (kind: Kind, i: number, n: number) => pct(kind === 'bar' ? ((i + 0.5) * 100) / n : n > 1 ? (i / (n - 1)) * 100 : 50);
const yOf = (v: number, low: number, high: number) => pct(100 - ((v - low) / (high - low)) * 100);

/** 1, 2, 2.5 or 5 times a power of ten */
function niceStep(raw: number): number {
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

/** 12,500 and 0.25: without Intl, whose locale the build does not know */
function format(v: number): string {
  const [int, frac] = String(Math.round(v * 100) / 100).split('.') as [string, string?];
  return int.replace(/\B(?=(\d{3})+$)/g, ',') + (frac ? '.' + frac : '');
}
