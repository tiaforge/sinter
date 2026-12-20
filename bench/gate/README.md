# Performance gate

Measures builds of an app against `main` (f4832e5) on a slow phone and says PASS or FAIL. The acceptance rule
(docs: the back-end decisions) is: no page worse than main by more than 16 ms on FCP, LCP or "content shown".

## Usage

```
node bench/gate/gate.mjs [quick|full] [options] [name=]<build> ...
```

A build is one of:

- a directory with `index.html`: a built app, served as it is;
- a sinter source tree (a checkout or worktree; uncommitted and untracked, not ignored, files included): sinter is
  built in a copy (`npm run build`), then the app against it (Vite);
- `git:<ref>`: that commit, from `git archive` (no checkout is touched);
- `http://…`: an app already being served (e.g. a Caley backend);
- a source or `git:<ref>` followed by `+NAME=value` settings: the environment of both builds (sinter's and the app's),
  part of the cache key, e.g. `main=.` and `next=.+SINTER_BACKEND=next`
  (both back ends of one tree) in one run.

A build named `main` is always there: `git:f4832e5` unless you name one `main` yourself (or `--main <build>`).
Builds are cached by content in `$GATE_WORK/builds` (default `/tmp/sinter-gate`), shared by every worktree; node_modules
come from the main checkout by symlink (nothing is installed; run `npm ci` there and in `examples/realworld` once).

Examples:

```
node bench/gate/gate.mjs quick new=.                          # this worktree vs main, ~2-3 min
node bench/gate/gate.mjs full new=. prev=git:HEAD~1           # all cells, ~25-35 min for 3 builds
node bench/gate/gate.mjs quick --api public new=.             # against api.realworld.show
node bench/gate/gate.mjs quick --cells thr.nav.h1 new=.       # navigations only
node bench/gate/gate.mjs --build-only new=.                   # print the build directories
```

Modes:

| mode | runs | pages | cells |
|---|---:|---|---|
| `quick` (default) | 5 | home, article, login | `thr.cold.h1.mock` |
| `full` | 7 | home, article, login, profile | `thr.cold.h1.mock`, `thr.cold.h2.mock`, `thr.repeat.h1.mock`, `fast.cold.h1.mock`, `thr.cold.h1.public`, `thr.nav.h1.mock` |

Options:

- `--runs N`, `--pages a,b` (RealWorld: home, article, login, profile, tag), `--transitions a,b` (home-article,
  article-profile, home-login)
- `--cells c1,c2`: a cell is `<profile>.<visit>.<protocol>[.<api>]`
  - profile `thr`: 4x CPU slowdown, 150 ms latency, 1.6 Mbps down / 750 kbps up (Lighthouse's mobile profile, applied
    over CDP, not simulated), 412x823; `fast`: unthrottled
  - visit `cold` (fresh context), `repeat` (one earlier visit in the same tab: warm HTTP cache and storage), `nav`
    (navigation, below)
  - protocol `h1` (the static server) or `h2` (HTTP/2 over TLS, a local proxy with a self-signed certificate)
  - api `mock` (default) or `public`; `--api mock|public` overrides every cell
- `--max fcp=16,lcp=16,shown=16,nav=16,cls=0.01`: thresholds (ms; CLS absolute) over main
- `--settle MS` (1500): wait after both `load` and the content shown before reading the page
- `--api-delay MS`: server time for each mock API response (default 0)
- `--signin`: signed-in loads (`jwtToken` stored before the load): on the mock API a constant token, which it answers `/user` and
  `/articles/feed` with; on the public API a fresh user per load
- `--strip-csp`: drop Content-Security-Policy headers (inline-script experiments behind a backend that sends one)
- `--quiet 0.4`: before each load wait (up to 2 min) until at most this share of the machine's CPU time is busy
- `--app realworld|caley|weather`, `--rebuild`, `--no-lock`, `--out DIR`, `-v` (every run on stderr), `--build-only`

- `--report <gate-….json>`: evaluate a saved run again

Exit status: 0 PASS, 1 FAIL, 3 UNSURE (worse medians, runs disagree), other: error.

## What is measured

Per page load (`measure.mjs`), in Playwright's Chromium (full Chromium, new headless; `CHROME=` for another):

- **FCP**; **LCP** (Chrome's last candidate, with its element in the JSON);
- **shown**: the first painted frame in which the page's content selector (apps.mjs) is in the DOM, visible and has
  text (rAF + a message after the frame = about its paint);
- **98% text**: the first frame with 98% of the final body text;
- **CLS**: shifts without recent input; the table shows the worst run and lists the shifted nodes;
- **JS before FCP**: gzip bytes (encodedBodySize) of the scripts whose response ended before FCP; and all JS;
- **duplicate API requests**: the same method and URL requested twice in one load (e.g. an early request not adopted);
- **page errors**: uncaught exceptions and console errors.

Builds alternate in order from run to run (A B, B A, …) and pages interleave, so drift hits all builds alike; the
table shows medians and the difference to main.

**Navigation** (`nav` cells): load the `from` page cold, wait until the link is visible and 2 s more (prefetch rules in
place), move the mouse onto the link, press 200 ms later, release 60 ms after that. Reported: click → next content shown
(gated with `nav`), click → LCP (page loads only: Chrome stops LCP at input, a swap has none), click → next document
start, how many runs were swaps (same document), the next page's CLS (for a swap: every shift after the click), failed
runs. DevTools being attached turns Chrome's *prerendering* off, so a prerender cannot be measured here (prefetch works);
the S3 spike's raw-CDP harness detached DevTools for that (unthrottled only).

**Mock API** (`mock/`, `serve.mjs`): recorded api.realworld.show responses (signed out) over HTTP/2 with TLS, no server
time. Chromium reaches it under the real host name (`--host-resolver-rules`, `--no-proxy-server`), so the builds stay
byte-identical and early requests, preloads and preconnects keep working. With fast data the scripts are the critical
path; the public API (~0.5 s, variable) hides script costs and adds noise (±60-100 ms on LCP).

**Serving** (`serve.mjs`): gzip level 9, the build's `_redirects` (`/article/:slug` → article.html), `/assets/*`
`immutable` for a year, HTML `no-cache` with ETag.

## The measurement lock

Measurements on a shared machine distort each other (CPU throttling is relative to a loaded CPU). The gate takes an
exclusive `flock` on **`/tmp/sinter-gate.lock`** (`SINTER_GATE_LOCK=` to change; `GATE_LOCK=` still works) for the
whole measuring phase and waits for other holders; building runs before, without the lock, under `nice`. Any other
measuring tool should take the same lock: either with `takeLock()` (bench/gate/lock.mjs, below) or from the shell:

```
flock /tmp/sinter-gate.lock node my-measurement.mjs
```

`takeLock()` (lock.mjs, also exported by util.mjs) logs who holds the lock while it waits (at once and every 5 min:
the holder's pid, command and age), and one line with the pids when it takes and releases it. It holds the lock in a
child process (`flock -o <lock> node …`, the pid lsof shows with `W`), which lets go when:

- the measuring process calls release() or exits (its stdin closes), or the process is gone (checked every 2 s);
- someone kills that `flock` pid;
- it has held it for `SINTER_GATE_LOCK_MAX_MIN` minutes (default 90): it says so and the measuring process logs
  `WARNING … lock lost`: what it measures from then on is not protected.

A process started under `flock <lock> …` (the shell form above) shares that lock: its own `takeLock()` on the same
file sees the inherited file descriptor and does not take it again (before, it waited for itself forever while its
parent `flock` held the machine's lock, measuring nothing). The same for a second `takeLock()` in a process that
holds it already. And the measuring process does not rely on the child's `locked` line alone: when /proc/locks shows
its own `flock` holding the lock for 10 s without that line, it says so and goes on with the lock.

The lock does not stop other agents' builds, test suites and e2e runs, which load the CPU just as much. So before each
load the gate also samples /proc/stat for 300 ms and waits (up to 2 min) until at most 40% of the CPU time is busy
(`--quiet`). Each cell reports the median busy share; loads that started on a busy machine anyway are counted, and the
verdict is marked `NOISY` with a WARNING line: rerun those. Measured on this 4-CPU container: with another agent's
vitest + Playwright e2e running (load average ~10), main vs main differed by up to 250 ms; on a quiet machine, within
noise (README: Verification). `--no-lock` is for smoke tests only.

## Output

A Markdown report on stdout and in `$GATE_WORK/results/gate-<time>.md`, every run in `gate-<time>.json` (the
summaries, raw runs with LCP elements, shifts, API request counts), and the last line:

```
GATE: PASS — no build worse than main by more than 16/16/16 ms (FCP/LCP/shown), …
GATE: FAIL (2) — …     preceded by one "- FAIL <cell> <page> <build>: …" line per finding
GATE: UNSURE (1) — …   "- UNSURE …" lines: worse medians, but the paired runs disagree
```

When a build's median FCP, LCP or shown (nav: click → shown) is worse than main's by more than the threshold, the
paired runs decide (run i of the build was measured right next to run i of main): if the sign test's interval for the
paired differences lies above 0 (with 5 or 7 runs: the build was later in every pair; with 9: in all but one) it is a
**FAIL**, otherwise **UNSURE** (rerun with `--runs 9` or more). A build also FAILs when its worst CLS exceeds main's
by more than `cls`, when content is not shown in more runs than main, or when it has page errors or duplicate API
requests main does not have. Verdicts: `GATE: PASS` (exit 0), `GATE: FAIL` (1), `GATE: UNSURE` (3); `(NOISY)` is
appended when loads had to start on a busy machine.

`node bench/gate/gate.mjs --report <gate-….json> [--max …]` evaluates a saved run again (e.g. with other thresholds).

## Weather

`--app weather`: `examples/weather` (the page `/`, content shown = the current temperature). The app's files are always
this checkout's, built against each build's sinter (main at f4832e5 has no weather example), so every build renders the
same app; node_modules come from the main checkout's `examples/weather` (or `examples/realworld` when that has no Vite).
In a headless browser the app answers the open-meteo requests from its own mock data, and the position is refused
(London). Cells take no API suffix (`thr.cold.h1`).

## Caley

Not run in CI. Needs a Caley checkout with `frontend/node_modules` installed and the backend built (`cargo build`):

```
CALEY_DIR=/path/to/caley node bench/gate/gate.mjs quick --app caley --cells thr.cold.h2 new=.
```

- builds: Caley's `frontend/` is copied next to the sinter copy and built with Vite against it (`@tiaforge-ui/sinter`
  linked to the copy; the rest of node_modules from `$CALEY_DIR/frontend/node_modules`);
- serving: each build is served by its own backend process (`$CALEY_DIR/backend/target/debug/caley`, or
  `CALEY_BACKEND=`) in `DEMO_MODE` with `STATIC_DIR` = the build, on a free port; or pass `name=http://localhost:PORT`
  for a backend you started;
- each context signs in first (`POST /auth/login`, what "Enter the demo" sends, unthrottled; not through the build's
  own sign-in page, so a build whose sign-in page does not work yet is measured too), then the HTTP cache is cleared:
  a cold load is a true first visit;
- the build's cache key includes `CALEY_DIR`;
- pages: mail, calendar, contacts, settings, tasks, search, mail-view (full: the first five; quick: mail, contacts,
  calendar); content selectors on contacts (the first contact row), settings (the first CalDAV account's name), tasks
  (the first task's title), search (`?q=meeting`: the first result's title) and mail-view (one demo message in its
  own window, `/en/mail/view/?account_id=demo-work&mailbox=INBOX&uid=5`: its body's text); on mail and calendar
  "shown" is n/a and FCP, LCP and 98% text are gated; API requests counted are same-origin `/api/`;
- the backend sends a CSP: builds with inline scripts need their hashes in it, or `--strip-csp` for an experiment;
- HTTP/2 (`h2` cells) is what the spikes used for Caley.

## Files

`gate.mjs` (CLI, cells, interleaving), `build.mjs` (build specs, cache), `apps.mjs` (pages, transitions, app builds
and serving), `serve.mjs` (static server, HTTP/2 proxy, mock API), `measure.mjs` (one load, one navigation),
`report.mjs` (medians, tables, verdict), `util.mjs` (paths, lock), `mock/` (recorded API responses).

## Verification (2026-12-15, 4-CPU container, quick mode, `thr.cold.h1.mock`, 5 runs)

main vs main (`main2=git:f4832e5`), 26% CPU busy (median) from other processes: PASS in 1.5 min.

| page | FCP | LCP | shown |
|---|---:|---:|---:|
| home | 736 / 748 (+12) | 992 / 1008 (+16) | 995 / 1006 (+11) |
| article | 684 / 668 (−16) | 1160 / 1172 (+12) | 1164 / 1168 (+4) |
| login | 696 / 692 (−4) | 696 / 692 (−4) | 695 / 694 (−1) |

main vs the S1-A spike build (no external script before first paint, inline early requests): PASS in 3.5 min.

| page | FCP | LCP | shown | JS before FCP, KB |
|---|---:|---:|---:|---:|
| home | 736 / 488 (−248) | 1052 / 616 (−436) | 1055 / 608 (−447) | 7.9 / 3.4 |
| article | 672 / 488 (−184) | 1180 / 732 (−448) | 1175 / 724 (−451) | 4.0 / 0.0 |
| login | 688 / 508 (−180) | 688 / 508 (−180) | 687 / 492 (−195) | 5.1 / 18.9 |

On a machine loaded by another agent's test suite (load average 10-15) main vs main differed by up to 250 ms before
the CPU wait existed, and by +48 ms (home LCP, 3 of 5 pairs) with it: that run's verdict is UNSURE and NOISY, not FAIL.
