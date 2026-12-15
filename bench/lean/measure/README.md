# bench/lean/measure: page-load measurements

These tools measured the lean back end against main in docs/proposals/redesign-notes/lean-direct.md (§8f to §8zb, §9).
They drive Chromium through Playwright, or run Lighthouse, against builds that are already being served. Building
and serving the apps is done by the scripts in `bench/lean/tools` and `bench/direct/tools` (see "Setup" below).

| tool | what it does |
| --- | --- |
| `load.mjs` | Page-load timing for one or more builds and pages: FCP, the text in the first painted frame, when 30% and 98% of the text is on screen, LCP, CLS and the load event. Cold or repeat visit, throttled or not, HTTP/1.1 or HTTP/2 |
| `ab.mjs` | Paired A/B comparison of two builds: interleaved loads, medians, the median paired difference with 95% intervals, and a go/no-go line |
| `lh.mjs` | Lighthouse runs (simulated throttling, performance only) across builds and pages, interleaved, with their medians |
| `lh-agg.mjs` | Medians of Lighthouse JSON reports |
| `lantern.mjs` | The critical path of Lighthouse's simulated FCP and LCP, from reports saved with `--save-assets` |
| `probe.mjs` | One load in detail: `timeline` (resources, text per frame, long tasks), `profile` (CPU self time by function), `initiators` (the stack behind a request), `trace` (a Chrome trace), `trace-sum` (main-thread time to FCP by event, from traces) |
| `click.mjs` | Early-click check: a click as soon as the target is visible versus 2 s after load, and whether it took effect |
| `h2proxy.mjs` | HTTP/2 TLS proxy in front of an HTTP/1.1 server. `--h2` starts one inside the tools; this CLI is for running one yourself |
| `lib.mjs` | The shared parts: the throttling profile, the recorder, Caley's sign-in, and the statistics |

## Requirements

- Node 22 or later.
- **Playwright**, loaded as `require('playwright')`. In the cloud container it is installed globally
  (`/opt/node-tools`, found through `NODE_PATH`), version 1.63.0, together with its Chromium (rev 1243, in
  `/opt/pw-browsers`). Anywhere else, run `npm i -g playwright && npx playwright install chromium` and make sure
  `NODE_PATH` includes the global `node_modules`. The tools launch Playwright's full Chromium in new headless mode
  (`channel: 'chromium'`), not the headless shell. `CHROME=<executable>` selects another Chromium.
- For `lh.mjs` and `lantern.mjs`: Lighthouse 12.8.2, which is what the published figures used. Install it once:
  `mkdir -p bench/lean/.work/lh && npm --prefix bench/lean/.work/lh i lighthouse@12.8.2`. That location is the
  default. Otherwise pass `--lh <bin>`, set `LH=<bin>`, or put `lighthouse` on PATH.
- For `--h2`: `openssl`. A self-signed localhost certificate is generated into `bench/lean/.work/measure/h2/` on
  first use. `H2_CERT` and `H2_KEY` select another certificate.
- sinter's `dist/` must be built (`npm run build`): the example apps resolve `@tiaforge-ui/sinter` to it.

Output goes to `bench/lean/.work/measure/` by default, which git ignores. `MEASURE_WORK` or `--out` changes it.
Every Playwright tool writes its raw runs there as JSON and prints Markdown tables on stdout.

## The throttling profile, and why

Unless `--fast` is given, each load runs with **Lighthouse's mobile profile, applied through the DevTools protocol**:

- 4x CPU slowdown (`Emulation.setCPUThrottlingRate`);
- 150 ms added latency per request, 1.6 Mbps down and 750 kbps up (`Network.emulateNetworkConditions`);
- a 412x823 viewport, the Moto G Power that Lighthouse emulates.

`--cpu`, `--rtt`, `--down` and `--up` (in Mbps) change one part of the profile.

The reasons for this profile:

- It is the profile lissy93/framework-benchmarks publishes. That benchmark runs Lighthouse's default mobile
  settings (its `--emulated-form-factor desktop` flag does nothing in Lighthouse 12), so the numbers can be compared
  with Lighthouse's.
- Lighthouse only *simulates* that profile (Lantern): it records one fast load and then models a slow one. The
  model knows nothing about frames or about when text appears. The Playwright tools apply the throttling for real,
  so they observe what the first painted frames actually contain and when the page's text arrives. These are the
  metrics the lean work tried to move: a frame with the whole text rather than a "Loading…".
- Because of the 4x CPU factor, script parse and run costs show up roughly as they would on a mid-range phone.

`--fast` turns the throttling off: no CPU or network throttling, the same viewport. This mode exposes main-thread
costs that the network latency hides. The DevTools network emulation adds latency per request rather than per
round trip, so TLS and HTTP/2 handshakes do not get slower in it. For the HTTP/2 comparisons in lean-direct.md §8f,
both modes were run.

## Measuring well

- Run on a quiet machine: one measurement at a time, and no builds or test suites alongside. `--idle L` waits before
  each load until the 1-minute load average is below L, for at most 10 minutes. The figures in lean-direct.md used
  `L=2` on 4 cores, and `lh.mjs` defaults to that value. Every tool prints the load average at its start and end.
- Compare builds in the same invocation. `load.mjs` and `lh.mjs` interleave builds within each run, and `ab.mjs`
  pairs and alternates them, so slow drift in the machine affects all builds alike.
- Use medians. In the smoke test of these tools (a busy container, load average 2 to 8), throttled weather FCP
  varied by up to ±200 ms from load to load.
- Check the protocols line: `--h2` should report `h2` for every build. Also check for page errors, which the tools
  print. A build that fails early can look fast.
- Before trusting a difference, run an A/A comparison (the same URL as both A and B). It shows how wide the
  intervals are when there is no difference.

## Setup: build and serve the apps

The paths below are relative to the repo root. `$WORK` is any scratch directory, for example `bench/lean/.work`.

**Weather** (`examples/weather`, one page, `/?mock=true` uses bundled data):

```sh
npm run build                                           # sinter's dist/
bench/lean/tools/weather.sh $WORK/wx-lean               # the benchmark's build (head: 'async'); prints the bytes
# or build a copy with its own config, e.g. two variants of the same source:
(cd <weather copy> && SINTER_STRICT=1 ./node_modules/.bin/vite build --outDir $WORK/wx-a --emptyOutDir)
(cd <weather copy> && LEAN_NOSWC=1 SINTER_STRICT=1 ./node_modules/.bin/vite build --outDir $WORK/wx-b --emptyOutDir)
node bench/direct/tools/realworld/serve.mjs $WORK/wx-a 3321 &    # static: gzip, hashed assets cached for a year
node bench/direct/tools/realworld/serve.mjs $WORK/wx-b 3322 &
```

A copy of the app needs a `node_modules` whose `@tiaforge-ui/sinter` points at the checkout under test. Symlink the
other entries to `examples/weather/node_modules`.

**RealWorld** (pages `/`, `/login`, `/register`, `/article/<slug>`, `/profile/ada`):

```sh
export PATH=$PATH:/root/.bun/bin                       # the API runs under bun
node examples/realworld/backend/setup.mjs              # once: the official API backend
bench/lean/make-rw.sh $WORK/rw-lean                    # a copy with platform navigation (or tools/realworld/make-copy.sh)
bench/direct/tools/realworld/build.sh $WORK/rw-lean $WORK/rw-lean-dist   # built for the API on 127.0.0.1:8000
PORT=8000 HOST=127.0.0.1 CONDUIT_ISOLATE=0 DATA=$WORK/conduit.db bun bench/direct/tools/realworld/api.mjs &  # seeded
node bench/direct/tools/realworld/serve.mjs $WORK/rw-lean-dist 3311 &    # handles _redirects (/article/:slug)
```

The seeded article `forms-without-a-framework` and the user `ada` exist on a fresh API.

**Caley** (a checkout of tiavision/caley; its backend needs Rust 1.98 or later). Every page needs a signed-in demo
session. Pass `--caley`, or set `CALEY=1`, and each tool clicks "Enter the demo" on `/en/` in every fresh context
before the measured load. `lh.mjs --caley` sends the resulting cookie as a header instead.

```sh
(cd <caley>/backend && cargo +stable build); (cd <caley>/frontend && npm ci)
bench/lean/tools/caley-config.sh <caley>/frontend       # vite.lean.config.ts; its sinter linked to this repo
(cd <caley>/frontend && ./node_modules/.bin/vite build -c vite.lean.config.ts --outDir $PWD/$WORK/caley-lean --emptyOutDir)
export CALEY_BIN=<caley>/backend/target/debug/caley
bench/direct/tools/caley/serve.sh 3301=$WORK/caley-lean 3302=$WORK/caley-main   # rerun after every rebuild
```

Its pages are `/en/mail/`, `/en/calendar/`, `/en/contacts/`, `/en/tasks/`, `/en/settings/` and `/en/search/`.

Builds are given to the tools as `name=base`, for example `lean=http://localhost:3301`, with the paths after `--`.
A bare full URL also works: `node load.mjs 'http://localhost:3321/?mock=true'`.

## Tools

### load.mjs

```sh
node bench/lean/measure/load.mjs [--runs 7] [--fast] [--repeat N] [--h2] [--caley] [--metrics ...] [--lcp-element] \
  [--settle 2500] [--idle L] [--out DIR] [name=]<base> ... [-- <path> ...]

node bench/lean/measure/load.mjs --runs 9 a=http://localhost:3321 b=http://localhost:3322 -- '/?mock=true'
node bench/lean/measure/load.mjs --caley --repeat 1 --h2 main=http://localhost:3302 lean=http://localhost:3301 -- /en/mail/ /en/tasks/
```

- Each load uses a fresh browser context, so the HTTP cache starts empty. `--repeat N` first makes N visits in the
  same tab, then goes to `about:blank`, then makes the timed visit. This is the repeat (warm HTTP cache) visit of
  lean-direct.md §8u and §8w.
- `--h2` puts each `http://` base behind its own HTTP/2 TLS proxy on a free port.
- The metrics, in ms from navigation start:
  - `fcp`: Chrome's first contentful paint.
  - `first`: the page's text in the first frame painted at or after FCP, as a percentage of its final text.
  - `text30` and `text98`: the first frame holding 30% or 98% of the final text.
  - `lcp`: Chrome's LCP, from its last `largest-contentful-paint` entry. `--lcp-element` adds a column naming the
    LCP element.
  - `cls`: layout shifts without recent input; the table shows the largest value over the runs.
  - `load`: the load event.
  - `script`: available with `--script <regex>`. It is the `responseEnd` of the first resource whose URL matches
    the regex.

  Text is measured as `document.body.innerText.length`, recorded on every animation frame. The time is taken from
  a message posted during the frame, which runs after the frame's paint. The page is read `--settle` ms after
  `load`.
- These options replace the scratch scripts `ff4.mjs`, `ff5.mjs`, `ff6.mjs` and `lcp-real.mjs`:
  - `FAST=1` becomes `--fast`.
  - `REPEAT=n` becomes `--repeat n`.
  - `CALEY=1` becomes `--caley`; the environment variable still works too.

### ab.mjs: paired A/B

```sh
node bench/lean/measure/ab.mjs [--pairs 9] [--order abba|random] [--seed 1] [--metrics fcp,text98,lcp] [--conf 0.95] \
  [load.mjs options] [nameA=]<baseA> [nameB=]<baseB> [-- <path> ...]

node bench/lean/measure/ab.mjs --caley main=http://localhost:3302 lean=http://localhost:3301 -- /en/mail/ /en/calendar/
```

- **Order.** For every pair and page, A and B are loaded back to back. With `abba` (the default), round 1 runs
  A then B, round 2 runs B then A, and so on. With `random`, a seeded coin picks the order of each pair. Either
  way, machine drift and any first-or-second position effect fall on both sides equally.
- **Report.** For each page and metric the tool prints:
  - the median of A and the median of B;
  - the median of the paired differences B − A;
  - a sign-test interval for that median;
  - a percentile bootstrap interval (4000 resamples, seeded);
  - in how many pairs B was lower.

  Then it prints one verdict line per metric, for example
  `/en/mail/ FCP: B is 42 ms sooner, B - A 96% CI [-70, -18]`. If the interval contains 0, the line reads
  "no clear difference".
- **The sign-test interval** takes order statistics of the differences, [d(k), d(n−k+1)]. It needs no assumption
  about their distribution. Its coverage is exact and is printed with it. With 9 pairs it is [d(2), d(8)] at 96.1%.
  With fewer than 6 pairs no 95% interval exists: the tool shows [min, max] with its lower coverage, for example
  93.8% at 5 pairs, and says so.
- **Cost.** 9 pairs is the default, enough for a 95% interval and quick. Throttled weather takes about 2 minutes
  per page. For close calls, use 15 to 25 pairs.
- The raw pairs go to the JSON file. `V=1` prints each pair as it is measured.

### lh.mjs, lh-agg.mjs, lantern.mjs

```sh
node bench/lean/measure/lh.mjs [--runs 3] [--preset mobile|desktop] [--caley | --cookie STR] [--idle 2] \
  [--save-assets] [--out DIR] [--lh BIN] [name=]<base> ... [-- <path> ...]
node bench/lean/measure/lh-agg.mjs <dir> ...              # or <label>=<file>,<file>,...
node bench/lean/measure/lantern.mjs [--short] [--fcp] [--all] <report.json> ...
```

- **lh.mjs** runs Lighthouse with `--throttling-method simulate --only-categories performance` and the headless
  Chrome flags the benchmark uses.
  - Runs are interleaved: run 1 of every page of every build, then run 2, and so on.
  - Before each run it waits until the load average is below 2; `--idle 0` turns that off.
  - Reports go to `<out>/<build>/<page>-<run>.json`, where `/` is named `home`.
  - At the end it prints the medians (score and each run's score, FCP, LCP, TBT, CLS, SI).
  - Chrome comes from `CHROME_PATH`, else `CHROME`, else Playwright's Chromium.
  - Weather's published Lighthouse setup (Flask-like server under `/sinter/app/`, one shared Chrome) remains
    `bench/lean/tools/weather-lh.sh`. RealWorld's remains `bench/direct/tools/realworld/lh.sh`, which also starts
    the API.
- **lh-agg.mjs** prints the same table for existing reports.
- **lantern.mjs** re-runs Lighthouse's simulator on a report saved with `--save-assets`. It prints the requests and
  CPU tasks that the simulated LCP (and, with `--fcp`, FCP) waited on. `--short` prints one line per report. This
  is how lean-direct.md §8v explained RealWorld's simulated LCP.

### probe.mjs

```sh
node bench/lean/measure/probe.mjs timeline   <url>                  [--fast] [--caley] [--repeat N]
node bench/lean/measure/probe.mjs profile    <url> [--from 0 --to 10000 --top 30]
node bench/lean/measure/probe.mjs initiators <url> <url substring>  [--throttle]
node bench/lean/measure/probe.mjs trace      <url> <out.json>       [--repeat N]
node bench/lean/measure/probe.mjs trace-sum  <trace.json> ...
```

- **timeline** prints:
  - each resource's start, end, and encoded and transferred bytes;
  - each frame in which the text length changes, with the start of the text;
  - long tasks;
  - FCP, DOMContentLoaded and load.
- **profile** prints V8 sampling-profile self time by function. Times count from the first sample in a script of
  the page's origin; the profile cannot be aligned to navigation start.
- **initiators** prints the JS stack behind each matching request. It runs unthrottled unless `--throttle` is given.
- **trace** writes a Chrome trace. With `--repeat 1` it traces a repeat visit.
- **trace-sum** sums main-thread self time by trace event, from the start of the document's parse to FCP. Script
  names are printed without their hashes. It reports the median over the traces given, then each trace's value.
  lean-direct.md §8w used it to explain why the repeat visit paints later.

### click.mjs

```sh
node bench/lean/measure/click.mjs [--runs 5] [--modes early,late] [--fast] [--h2] [--caley] [--errors] [name=]<base> ... \
  -- '<label>|<path>|<click selector>|<effect selector>[|<fill json>]' ...
node bench/lean/measure/click.mjs a=http://localhost:3321 -- 'forecast|/?mock=true|.forecast-item|.forecast-item__details'
```

- **early** clicks the target as soon as it is visible and enabled. The tool looks the target up again when the
  click fires, because the node it first saw may have been replaced by the render. **late** clicks 2 s after
  `load`.
- Reported per case:
  - when the target became visible;
  - click to effect: the time until the effect selector is visible;
  - click to settled: the last DOM mutation within 2 s of the click;
  - failures, meaning no effect within 8 s, or a navigation;
  - how many clicks reached the target.
- The load is throttled as in load.mjs, on a 1280x800 viewport. This tool checked that a click made before the page
  script has run is neither lost nor run twice (lean-direct.md §8r, §8x).

### h2proxy.mjs

```sh
node bench/lean/measure/h2proxy.mjs [--strip-csp] 4321=3321 4301=http://localhost:3301
```

Starts one HTTPS server per pair. Each speaks HTTP/2 (HTTP/1.1 is also allowed) and forwards to the backend,
rewriting the backend's redirects to the proxy's origin. `--strip-csp` drops Content-Security-Policy headers. The
tools ignore certificate errors.

## Where the scratch scripts went

- `ff4.mjs`, `ff5.mjs`, `ff6.mjs`, `lcp-real.mjs` became `load.mjs`.
- `click.mjs` and `click3.mjs` became `click.mjs` (click3's re-lookup of the target).
- `ctl.mjs`, `ctprof.mjs`, `ctinit.mjs`, `rep-trace.mjs`, `rep-sum.mjs` became the `probe.mjs` subcommands.
- `bm-chain2.sh`, `lcp-lh.sh`, `bm-cookie.mjs` became `lh.mjs`.
- `bm-lhagg.mjs` and `lcp-agg.mjs` became `lh-agg.mjs`.
- `lcp-lantern.mjs` and `lcp-paths.sh` became `lantern.mjs`.
- `h2proxy.mjs` stayed `h2proxy.mjs`.
- `bm-chain3.sh` and `bm-batch.sh` were chains of `load.mjs` runs with a load-average wait; that is now `--idle`.
