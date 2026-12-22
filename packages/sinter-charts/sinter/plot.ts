// The whole library: rows in, positions out. Pure and with no DOM, so the build runs it for data it knows,
// the early script for embedded data, and the page for live data.
import { memo } from '@tiaforge-ui/sinter/memo';
import type { Bar, Kind, Options, Plot, Tick } from './sinter.types.js';

/** Past this many points a tooltip per point costs more nodes than it is worth. */
const HOVER_MAX = 200;
const X_LABELS = 6;

const pct = (n: number) => Math.round(n * 100) / 100;
const number = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** `charts.line(visits, { x: 'month', y: ['visits', { key: 'signups', label: 'sign-ups' }] })` */
export function line<T extends object>(rows: readonly T[] | null | undefined, options: Options<T>): Plot { return prepare(rows, options, 'line'); }

/** The same as bars, grouped when `y` lists several fields. */
export function bar<T extends object>(rows: readonly T[] | null | undefined, options: Options<T>): Plot { return prepare(rows, options, 'bar'); }

// A prop is its expression, evaluated at every read, and memo() keys flat lists of primitives only: so the fields
// the chart reads are copied out of the rows, and what a render reads several times is computed once.
function prepare<T extends object>(rows: readonly T[] | null | undefined, { x, y }: Options<T>, kind: Kind): Plot {
  const series = (Array.isArray(y) ? y : [y]).map((s) => (typeof s === 'object' ? s : { key: s, label: s }));
  const cells: (string | number | null)[] = [];
  for (const r of rows ?? []) {
    cells.push(String(r[x as keyof T] ?? ''));
    for (const s of series) cells.push(number(r[s.key as keyof T]));
  }
  return layout(cells, series.map((s) => String(s.label ?? s.key)), kind);
}

const layout = memo((cells: (string | number | null)[], labels: string[], kind: Kind): Plot => {
  const width = labels.length + 1, n = cells.length / width;
  const title = (i: number) => cells[i * width] as string;
  const value = (i: number, k: number) => cells[i * width + 1 + k] as number | null;

  let min = 0, max = 0;
  for (let i = 0; i < n; i++) for (let k = 0; k < labels.length; k++) {
    const v = value(i, k);
    if (v !== null) { if (v < min) min = v; if (v > max) max = v; }
  }
  const step = niceStep((max - min) / 4 || 1);
  const low = Math.floor(min / step) * step, high = Math.ceil(max / step) * step || step;
  const Y = (v: number) => pct(100 - ((v - low) / (high - low)) * 100);
  const slot = n ? 100 / n : 100;
  // lines run from edge to edge, bars sit in the middle of their slot
  const X = (i: number) => pct(kind === 'bar' ? (i + 0.5) * slot : n > 1 ? (i / (n - 1)) * 100 : 50);

  const zero = Y(0), group = slot * 0.7, one = group / labels.length;
  const hover = n <= HOVER_MAX;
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
    xTicks: Array.from({ length: Math.ceil(n / every) }, (_, j) => ({ at: X(j * every), text: title(j * every) })),
    hover,
    bands: !hover ? [] : Array.from({ length: n }, (_, i) => {
      const marks = labels.map((label, k) => {
        const v = value(i, k);
        return { series: k, label, text: v === null ? '–' : format(v), y: v === null ? null : Y(v), row: 40 + k * 18 };
      });
      // no text measuring without a browser: a width that fits the longest line at 12px
      const w = 40 + Math.ceil(7 * Math.max(title(i).length, ...marks.map((m) => m.label.length + m.text.length + 2)));
      const at = X(i);
      const left = kind === 'bar' ? i * slot : Math.max(0, at - 50 / Math.max(1, n - 1));
      const right = kind === 'bar' ? (i + 1) * slot : Math.min(100, at + 50 / Math.max(1, n - 1));
      return { x: pct(left), w: pct(right - left), at, title: title(i), marks, tip: { x: at > 50 ? -w - 10 : 10, w, h: 30 + marks.length * 18 } };
    }),
  };
});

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
