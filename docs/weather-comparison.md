# Weather Front: sinter compared with 12 frameworks

> Measured with the previous back end (an early script in the head, then a page module run by the interpreter), since replaced by one script per page ([first paint](first-paint.md#the-pages-script)): the numbers and the design described below are that back end's.

[lissy93/framework-benchmarks](https://github.com/lissy93/framework-benchmarks) builds one weather app in 16+
frontend frameworks against one spec, one shared Playwright suite, one set of stylesheets and one mock data file,
and measures each with the same scripts. sinter's version is [`examples/weather`](../examples/weather/README.md). It
passes the suite (22 of 22, three runs out of three in its CI mode) and its ESLint config, and was measured with
the repository's own benchmark scripts on the same machine as 12 of the published frameworks, which were measured
again beside it.

In short: sinter has the fewest source lines of any implementation (366, against 654 to 1391), Lighthouse 100 / 100 /
100 / 100 (the published apps all score 90 for SEO; for performance only VanJS and Solid also score 100), no layout
shift, and a mid-table download: 22.5 kB gzip of JS and CSS, more than VanJS, Solid, Preact, Alpine, vanilla and Lit,
less than Vue, jQuery, Svelte, Angular, React and Qwik. Its first paint (1.22 s) is level with the fastest (VanJS and
vanilla, 1.21 s) and its largest paint (1.52 s) second only to VanJS's (1.38 s). That takes `firstPaint: false`: with
sinter's early script on, the app scored 99 ([below](#where-sinters-time-goes)).

## Again, with the current back end (2026-12-12)

The same repository scripts at the same commit (e58f6f6), after its `generate_mocks.py` and `sync_assets.py` (without
them the other apps' mock data is a 404 and they measure their error screen), `main.py lighthouse -e 5` (the runner's
averages of 5 Lighthouse runs, simulated throttling), sinter at 3f8d379, beside Solid and VanJS rebuilt and measured
again:

| framework | perf | a11y / best pr. / SEO | FCP (ms) | LCP (ms) | JS gzip (kB) |
| --- | ---: | ---: | ---: | ---: | ---: |
| **sinter** (runtime 8.9 + page 3.2) | 100 | 100 / 100 / 100 | **1205** (1204–1206) | 1508 (1507–1509) | 12.1 |
| Solid | 100 | 100 / 100 / 90 | 1357 (1353–1362) | 1545 (1536–1562) | 9.3 |
| VanJS | 100 | 100 / 96 / 90 | 1220 (1205–1248) | **1424** (1385–1539) | 5.8 |

In a real browser it is the other way round. The same builds and server, Chromium with DevTools throttling (4× CPU,
150 ms, 1.6 Mbit/s), 5 loads each, medians (FCP / LCP, ms):

| | HTTP/1.1 (`serve.py`) | HTTP/2 (a TLS proxy in front of it) |
| --- | --- | --- |
| **sinter** | 688 / **908** | 680–688 / **912** |
| one script (runtime and page together) | 672 / 940 | 668–672 / 932–936 |
| VanJS | 628 / 1068 | 640 / 1088 |
| Solid | – | 684 / 1200 |

Lighthouse does not load the page throttled: it loads it at full speed and simulates the throttled load from the
requests it saw. That model charges sinter's second parser-blocking script about 150 ms: with the runtime and the page
in one script (the build's former `shared: false`, since removed) the same app scores FCP 1054, LCP 1355 (3 runs), ahead of VanJS, while in
the browser that script is 20–30 ms slower, since the runtime no longer runs while the page's script downloads. A tiny
extra blocking script in front of the one script puts the 150 ms back on Lighthouse's FCP. The tables below are the
previous back end's.

## The numbers

The other frameworks' numbers are the published ones ([`results/summary.tsv`](https://github.com/lissy93/framework-benchmarks/blob/e58f6f68494f2ffce5ae6d50f271324592b4e316/results/summary.tsv),
2026-12-10, the data of the charts on the repository's page). sinter's are from the repository's scripts, run here
at its commit e58f6f6 against sinter at f4832e5 (main). The same scripts on the same machine gave the published
numbers again for the others ([below](#the-same-conditions)), so the two can be read as one table.

| framework | Lighthouse perf | a11y / best pr. / SEO | FCP (ms) | LCP (ms) | CLS | JS + CSS gzip (kB) | raw (kB) | build (ms) | source lines |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **sinter** | **100** | 100 / 100 / **100** | 1217 | 1518 | 0.0001 | 22.5 | 64.2 | 1038 | **366** |
| VanJS | **100** | 100 / 100 / 90 | 1214 | **1384** | 0.0001 | **6.0** | **17.2** | 456 | 815 |
| Solid | **100** | 100 / 100 / 90 | 1359 | 1523 | 0.0001 | 9.2 | 26.5 | 765 | 811 |
| Alpine | 99.6 | 100 / 100 / 90 | 1364 | 1618 | 0.0002 | 10.3* | 32.9* | none | 742 |
| Preact | 99.4 | 100 / 100 / 90 | 1372 | 1676 | 0.0001 | 10.1 | 27.6 | 516 | 810 |
| Vue 3 | 99 | 100 / 100 / 90 | 1669 | 1839 | 0.0001 | 29.3 | 76.6 | 822 | 702 |
| Lit | 99 | 96 / 100 / 90 | 1528 | 1844 | 0.0548 | 15.8 | 60.1 | 497 | 1391 |
| Svelte | 98 | 100 / 100 / 90 | 1671 | 2130 | 0.0001 | 38.3 | 115.5 | 1917 | 836 |
| React | 97 | 100 / 100 / 90 | 1959 | 2264 | 0.0001 | 50.3 | 158.5 | 820 | 787 |
| Angular | 95 | 100 / 100 / 90 | 2108 | 2616 | 0.0001 | 74.6 | 239.1 | 10414 | 780 |
| vanilla JS | 94 | 100 / 96 / 90 | 1215 | 1520 | 0.1457 | 11.0* | 41.6* | none | 682 |
| jQuery | 92 | 100 / 99.2 / 90 | 1811 | 1975 | 0.1457 | 34.7 | 100.0 | 727 | 654 |
| Qwik | 74 | 96 / 100 / 90 | 1401 | 2119 | 0.9825 | 69.2 | 182.0 | 745 | 784 |

- Lighthouse: the repository's `lighthouse.py`, Lighthouse 12.8.2, simulated throttling, the built app served by its
  `serve.py` at `/<framework>/app/?mock=true`; the mean of 3 runs (sinter's three were 100 each; FCP 1203–1243 ms,
  LCP 1504–1544 ms). Chromium 158 here. The script asks for the desktop form factor with
  `--emulated-form-factor desktop`, a flag Lighthouse 12 no longer has, so every app, published ones included, ran with
  Lighthouse's mobile defaults: a phone's screen, slow 4G (150 ms round trips, 1.6 Mbit/s) and a CPU slowed 4×. Its
  `serve.py` sends nothing compressed, so the page's files count at their full size. Both are the same for every app.
- JS + CSS: the repository's `bundle_size.py`, every `.js` and `.css` file of the build, gzip level 9; HTML is not
  counted. sinter's 22.5 kB are its page module (18.6 kB) and the shared CSS, bundled into one file (3.9 kB).
- Build: the repository's `build_time.py`, a clean `vite build` (sinter's includes its type check), the mean of 3.
  Alpine and vanilla have no build. \* The same script measures half of these sizes here (5.2 and 5.5 kB gzip,
  [below](#the-same-conditions)); the published values are exactly twice that.
- Source lines: [below](#source-size); not the repository's count, which misses most of sinter's source.

Not measured for sinter: the repository's memory and CPU monitor (`resource_monitor.py`), whose published values
are flat across frameworks (CPU 20–45 %, memory deltas 5–9 MB).

## Source size

Non-blank lines of what each app's author wrote: its HTML, scripts, components, its own CSS and its config files;
not dependencies, build output, the shared stylesheets and mocks every app copies, lock files, READMEs or generated
type declarations. One counter for every app, at the benchmark's commit e58f6f6.

| framework | files | lines | gzip (kB) |
| --- | ---: | ---: | ---: |
| **sinter** | 6 | **366** | **5.7** |
| jQuery | 6 | 654 | 5.8 |
| vanilla JS | 4 | 682 | 6.0 |
| Vue 3 | 13 | 702 | 5.6 |
| Alpine | 5 | 742 | 6.4 |
| Angular | 14 | 780 | 6.4 |
| Qwik | 18 | 784 | 6.6 |
| React | 15 | 787 | 6.5 |
| Preact | 14 | 810 | 6.6 |
| Solid | 14 | 811 | 6.6 |
| VanJS | 6 | 815 | 6.2 |
| Svelte | 15 | 836 | 6.8 |
| Lit | 11 | 1391 | 9.2 |

sinter's 366 are the page (`index.html`, 179 non-blank lines with its markup), the helpers (formatting and weather codes),
the mock middleware, the geolocation action, the response types (55 lines no other app has) and the Vite config.
There is no fetch code, store, effect or event wiring: the requests are three `<sn-resource>` elements, each reading
the one before (position, then place, then forecast), and the latest search wins by itself.

The repository's own `source_analysis.py` counts 169 lines for sinter, which says less than the table above: it
reads only `apps/<framework>/src` (sinter's page is at the app's root, as Vite's pages are) and, in an HTML file, only
its `<script>` elements, so markup bindings, where a sinter page keeps its logic, count for nothing. Its published
`physical_lines` (444 to 1310) are the same measure for the others.

## Where sinter's time goes

The largest paint is the weather icon in every app that was traced: the ⛅ of the current weather, a line of text, not
an image file, so it waits for the data and for the script that asks for it. sinter's page module (46 kB, 18.6 kB gzip)
loads with the page; when it runs, it asks for the position, then the place, then the forecast. VanJS's whole script is
17 kB, which is most of the 0.14 s between their largest paints. Nothing shifts while it loads (CLS 0.0001): the header
and the search form are in the HTML, so the first paint is the page's chrome, not an empty root.

### The early script, and the point it cost

By default a sinter build adds an early script to the head, which renders what needs no data before the first paint.
On this page that is one thing: the saved city in the search field. Its two render-blocking scripts (4.3 kB and 0.7 kB,
uncompressed as `serve.py` sends them) cost about 160 ms of first paint under Lighthouse's throttling, where no city is
saved and nothing is painted early. With them, sinter scored 99 (FCP 1358 ms, LCP 1812 ms); the app now builds with
`sinter({ firstPaint: false })` and closes its error box in the HTML (`hidden`) until the page module decides, and scores
100. The cost: a returning visitor's city appears in the field when the page module mounts, not in the first frame.

### With the server layer

sinter's [server layer](server.md) puts a resource's data in the page, but only for one whose request the page's URL
decides. This app's first data is decided in the browser: the city kept in `localStorage` (the suite checks it there,
and `data-sn-persist` keeps nothing in a cookie), else the visitor's position, else London. Only the last can be
embedded, so for the comparison the app got a fourth resource, London's forecast at a fixed URL, used when there is no
city and no position, and was built with `embed: true` and served by a Node server with `@tiaforge-ui/sinter/server`,
whose resolver gives the mock data in mock mode and the real API's otherwise (left to the browser when it fails),
uncompressed like `serve.py`. Lighthouse as above, 5 runs each, medians; every variant passed the suite (22 of 22, no
retries):

| variant | served by | perf scores | FCP (ms) | LCP (ms) | JS + CSS gzip (B) |
| --- | --- | --- | ---: | ---: | ---: |
| with the early script (before) | `serve.py` | 99 99 99 100 100 | 1361 | 1698 | 24,965 |
| **`firstPaint: false` (the app now)** | `serve.py` | 100 ×5 | 1203 | 1505 | 22,608 |
| `firstPaint: false`, London at a fixed URL | `serve.py` | 99 100 100 100 100 | 1203 | 1702 | 23,752 |
| the same with `embed: true` | Node, server layer | 100 ×5 | 1204 | 1503 | 23,757 |
| VanJS, for reference | `serve.py` | 100 ×5 | 1269 | 1544 | 5,999 |

Embedding London takes about 200 ms off the largest paint of the same page served statically, whose extra request
makes it slower and less steady, but it is no faster than the app without the extra resource: on this benchmark the
server gains nothing over a static host. In one test it also changes what a page can show: the suite's network-failure
test cuts off the browser's requests only, and a server that can reach the API would put London's weather in the page
where the test expects the error. It passed here because this machine could not reach the API.

## The same conditions

The 12 published frameworks were built from their sources at e58f6f6 and measured again here with the same scripts,
to check that this machine reproduces the published numbers:

| framework | Lighthouse perf, here / published | FCP (ms) | LCP (ms) | JS + CSS gzip (bytes) |
| --- | ---: | ---: | ---: | ---: |
| VanJS | 100 / 100 | 1227 / 1214 | 1454 / 1384 | 5999 / 5999 |
| Solid | 99.3 / 100 | 1362 / 1359 | 1552 / 1523 | 9243 / 9243 |
| Preact | 99.7 / 99.4 | 1361 / 1372 | 1671 / 1676 | 10088 / 10088 |
| Lit | 99 / 99 | 1522 / 1528 | 1805 / 1844 | 15719 / 15752 |
| Vue 3 | 99 / 99 | 1661 / 1669 | 1867 / 1839 | 29349 / 29349 |
| Svelte | 98 / 98 | 1689 / 1671 | 2151 / 2130 | 38617 / 38344 |
| React | 97 / 97 | 1954 / 1959 | 2256 / 2264 | 50256 / 50256 |
| jQuery | 92 / 92 | 1806 / 1811 | 2017 / 1975 | 34722 / 34722 |
| Angular | 96.7 / 95 | 1924 / 2108 | 2309 / 2616 | 48616 / 74575 |
| vanilla JS | 94 / 94 | 1211 / 1215 | 1529 / 1520 | 5480 / 10960 |
| Alpine | 99.3 / 99.6 | 1373 / 1364 | 1815 / 1618 | 5162 / 10324 |
| Qwik | failed here / 74 | | | 34513 / 69151 |

Within 1 point and a few percent for the Vite apps. The exceptions: Angular builds a smaller bundle here (48.6 kB
against 74.6 kB published), and its build took 2.4 s here against 10.4 s published; the published size of the static apps
(vanilla, Alpine) is exactly twice what the script measures here; Lighthouse could not
load Qwik's page here in any of 3 runs. Dev server, here: sinter starts in 1281 ms with HMR in 160 ms; the Vite apps
start in about 1020 ms with HMR in about 105 ms.

## How it was run

- The app: [`examples/weather`](../examples/weather/README.md), registered in a copy of the benchmark repository as its
  README says to add a framework (`frameworks.json`, a Playwright config, the `dev:sinter` script);
  [`examples/weather/e2e.sh`](../examples/weather/e2e.sh) does this and runs the suite.
- Builds: the repository's `scripts/run/set-base-hrefs.js`, which builds each app under `/<framework>/app/`. The
  shared stylesheets its asset sync copies into `public/styles` were removed from sinter's copy first: sinter bundles
  its own copy, and the bundle-size script would have counted both.
- Measurements: `scripts/benchmark/main.py all -t lighthouse,bundle-size,source-analysis -e 3`, then
  `-t build-time,dev-server -e 3`, with `serve.py` serving the builds; Chromium 158 (Chrome for Testing), Node 22.
- The variants in [With the server layer](#with-the-server-layer): built with `vite build --base /sinter/app/` and served
  in the benchmark's place (or by the Node server on its own port), measured with the same Lighthouse command as
  `lighthouse.py`, 5 runs each; the suite run against each with `--retries 0`.
