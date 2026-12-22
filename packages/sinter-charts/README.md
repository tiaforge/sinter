# sinter-charts (spike)

Line and bar charts for sinter, drawn as SVG by the build, the early script or the page, whichever knows the data
first. A spike to answer one question: build on Chart.js, or not? Private, not published.

```html
<sn-resource name="visits" src="/api/visits" type="Month[]"></sn-resource>
<chart-plot data-sn-with="{ plot: charts.line(visits, { x: 'month', y: ['visits', { key: 'signups', label: 'sign-ups' }] }), label: 'Visits per month' }"></chart-plot>
```

- `charts.line(rows, { x, y })` and `charts.bar(rows, { x, y })` lay a chart out: a pure function (`sinter/plot.ts`), so
  it folds at build time. The fields are typed by the rows: a misspelled one is `SN208`.
- `<chart-plot>` draws it. Positions are percentages, so it is responsive without a `ResizeObserver`. Where the build
  knows the data, every point's tooltip is in the HTML and shown with `:hover`, with no script. Where data arrives or
  changes in the browser, a small script fills one tooltip, and the table's rows only while it is open.
- Colors: `--chart-1` … `--chart-4`, `--chart-surface`; height: `--chart-height`.

## Compared with Chart.js

`compare/` has the same pages twice: with this package, and with a Chart.js 4.6.3 component as
[islands.md](../../docs/islands.md) shows it, tree-shaken and with its animation off. `npm run compare` builds and
measures them. Medians of 5 loads in Chromium with a 412px viewport, 1.6 Mbit/s, 150 ms latency, 4x CPU slowdown
(2026-12-22):

| Two charts on a page | sinter-charts | Chart.js |
| --- | --- | --- |
| Data from a file: JavaScript, gzip | 0 kB | 78 kB |
| Data from a file: charts on screen | 0.43 s | 1.12 s |
| Data from an API: JavaScript, gzip | 26 kB | 78 kB |
| Data from an API: charts on screen | 0.90 s | 1.08 s |
| API data embedded by the server: charts on screen | 0.50 s | 1.20 s |

Of the 78 kB, about 63 are Chart.js; the rest is sinter's runtime.

| Every point replaced: main-thread time until the frame is done (no slowdown) | sinter-charts | Chart.js |
| --- | --- | --- |
| 12 points | 1.7 ms | 4 ms |
| 100 points | 1.8 ms | 5 ms |
| 1,000 points | 3 ms | 14 ms |
| 10,000 points | 11 to 13 ms | 41 to 46 ms |

Chart.js has options for large data (`parsing: false`, decimation) that the comparison does not use.

## What is missing

- Tooltips are pointer only; the table is what a keyboard or a screen reader has.
- A chart the build draws has no tooltips and no table past 200 points: they would all be in the HTML.
- A chart that waits for an API shifts the layout slightly when its data arrives (CLS 0.02; Chart.js: 0).
- No time scale (rows are evenly spaced), stacking, areas, pies, locale number formats or more than four series colors.
