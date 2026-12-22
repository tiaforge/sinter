# sinter-charts (spike)

Line and bar charts for sinter, drawn as SVG by the build, the early script or the page, whichever knows the data
first. A spike to answer one question: build on Chart.js, or not? Private, not published.

```html
<sn-resource name="visits" src="/api/visits" type="Month[]"></sn-resource>
<chart-plot data-sn-with="{ plot: charts.line(visits, { x: 'month', y: ['visits', { key: 'signups', label: 'sign-ups' }] }), label: 'Visits per month' }"></chart-plot>
```

- `charts.line(rows, { x, y })` and `charts.bar(rows, { x, y })` lay a chart out: a pure function (`sinter/plot.ts`), so
  it folds at build time. The fields are typed by the rows: a misspelled one is `SN208`.
- `<chart-plot>` draws it, with a tooltip on hover and a table, and has no script. Positions are percentages, so it is
  responsive without a `ResizeObserver`.
- Colors: `--chart-1` … `--chart-4`, `--chart-surface`; height: `--chart-height`.

## Compared with Chart.js

`compare/` has the same pages twice: with this package, and with a Chart.js 4.6.3 component as
[islands.md](../../docs/islands.md) shows it, tree-shaken and with its animation off. `npm run compare` builds and
measures them. Medians of 5 loads in Chromium with a 412px viewport, 1.6 Mbit/s, 150 ms latency, 4x CPU slowdown
(2026-12-22):

| Two charts on a page | sinter-charts | Chart.js |
| --- | --- | --- |
| Data from a file: JavaScript, gzip | 0 kB | 78 kB |
| Data from a file: charts on screen | 0.42 s | 1.14 s |
| Data from an API: JavaScript, gzip | 25 kB | 78 kB |
| Data from an API: charts on screen | 0.91 s | 1.03 s |
| API data embedded by the server: charts on screen | 0.51 s | 1.09 s |

Of the 78 kB, about 63 are Chart.js; the rest is sinter's runtime.

| Every point replaced, until the frame is done (no slowdown) | sinter-charts | Chart.js |
| --- | --- | --- |
| 12 points | 5 ms | 4 ms |
| 100 points | 22 to 27 ms | 4 ms |
| 1,000 points (no tooltips past 200) | 6 ms | 13 ms |
| 10,000 points (no tooltips past 200) | 43 to 49 ms | 37 ms |

## What is missing

- **The tooltip is per point** (about 16 elements each), which is what makes 100 live points slow, and why it stops
  at 200 points. A chart with live data needs one tooltip, moved by a small component script.
- Tooltips are hover only; the table is what a keyboard or a screen reader has, and it also stops at 200 points.
- A chart that waits for an API shifts the layout slightly when its data arrives (CLS 0.02; Chart.js: 0).
- No time scale (rows are evenly spaced), stacking, areas, pies, locale number formats or more than four series colors.
