# RealWorld: Lighthouse under the same conditions

`bench/realworld/lighthouse.mjs` audits the other implementations on their public demos. Each demo then has its own
host, its own CDN, its own API latency and, for SvelteKit, its own server fetching the data. This harness takes
the network out of the comparison: every implementation is built from an exact commit and served on one machine,
against the same local API and the same copies of the third-party files.

| what | the same for every implementation |
| --- | --- |
| source | an exact commit (`implementations.mjs`), the latest on its default branch on 2026-11-14; the edits listed there |
| theme | the RealWorld spec's `assets/theme/styles.css` (Conduit Minimal CSS v4) at `realworld-apps/realworld` 2558884: Angular and Vue 3 (official) through their `realworld` submodule, the others in their own copy (identical) |
| install | from each repo's lockfile (`--frozen-lockfile`, `npm ci`) |
| static hosting | one Node server (`world.mjs` `serveStatic`): HTTP/1.1, brotli, `immutable` for hashed file names, `no-cache` for the rest, the SPA's `index.html` for unknown paths (sinter: its page per path) |
| server rendering | SvelteKit on its Node adapter (`adapter-node` 5.5.8), its server-side fetches to the same API over plain HTTP |
| API | `api.realworld.show` answered locally: 25 fixed articles (10 per page), 6 tags, signed out; every answer after the same delay (`--delay`, default 150 ms) |
| third-party files | Ionicons, the Google Fonts stylesheets and font files: recorded once (`--record`), then served locally like a CDN copy, with their sha256 in `work/fixtures/manifest.json`; sinter's app serves its fonts and Ionicons itself (below) |
| browser | Chrome mapped to the local servers (`--host-resolver-rules`, no proxy); it trusts only the local certificate (`--ignore-certificate-errors-spki-list`) |
| audit | Lighthouse 13.6.0 (this directory's `../package.json`), mobile and desktop presets, a new Chrome with an empty profile per audit, runs interleaved across implementations, the median of `--runs` |

sinter's own app serves the fonts and the icon font the spec names itself. That is its choice, not the harness's, and the spec allows it
(Styles: fonts "however you prefer", icons "an icon stylesheet that provides them"). Source Sans Pro (300, 400, 600 and 700) and Lora
(400 and 700), the weights of the spec's Google Fonts link, come from `@fontsource`; Ionicons 2.0.1 from the `ionicons` package, whose CSS
and font files are byte for byte the ones on code.ionicframework.com (compared by sha256). The same families, weights and files, with no
connection to another origin: the longest chain of requests goes from 214 ms to the document's own. (Until 2026-11-26 it loaded no Lora,
as the older template's link had none: the logo and the article's text were in a generic serif.) It preloads none of the faces: a build
loads them after the window's `load`, the text painted meanwhile in fallbacks fitted to the fonts' metrics ([fonts after the
load](../../../docs/first-paint.md#fonts-after-the-load)), so the cards do not move when they arrive (CLS 0.000: the swap moves the
article's buttons beside the author by a few pixels, under 0.001) and the font files do not compete with the first paint's. (Until 2026-12
it preloaded three faces, 400, 300 and 600, which kept CLS at 0.000 instead of 0.087 before fonts loaded after the page; with the fitted
fallbacks they only made the first paint later: on a throttled cold load, home FCP 732 → 548 ms and article FCP 668 → 556 ms without
them.) The other implementations keep the template's links to the CDNs, and their commits are unchanged. Here every third-party file is
served from the same machine anyway, so these choices matter on the public site and not in the table below, which predates them. On the
public site, through the container's server: mobile FCP and LCP 1.10 s with Ionicons from the CDN, 0.95 s with it served by the app; 100 either way.

Each audit is checked: a failed request, or a client-rendered app that never requested the article list, is printed
and counted in the table. `check.mjs` also loads every home page once and checks it shows the API's 10 articles.

## Run it

```sh
cd bench/realworld && npm ci                     # Lighthouse, chrome-launcher, undici
npm run build --prefix ../../examples/realworld  # sinter's build (needs the repo's own build first)
node fair/setup.mjs                              # clones and builds the others into fair/work/ (bun, pnpm, npm)
CHROME=/path/to/chrome node fair/check.mjs --record   # records the third-party files, checks every page
CHROME=/path/to/chrome node fair/run.mjs --runs 5     # the tables: fair/work/results-<time>/results.md
CHROME=/path/to/chrome node fair/run.mjs --runs 3 --flow   # every page of a visit, signed out and signed in
CHROME=/path/to/chrome node fair/weight.mjs           # what the browser downloads (../weight.mjs), served the same way
```

`--flow` audits every page of a visit: home, a tag, an article, a profile, sign-in and sign-up signed out; home, the
article, the profile, the editor and the settings signed in as the API's reader (`world.mjs` `READER`, the answer to
`GET /user` with any token), each implementation signed in its own way (`signIn` in `implementations.mjs`: the token in
`localStorage`, Backtick's session cookie). The token or cookie is written before the audit on an empty document at the
app's origin, which the harness answers itself, so nothing of the app is loaded or cached first; Lighthouse then keeps
that storage (`disableStorageReset`), still in a new Chrome with an empty profile. An audit that ended on another page
than the one asked for (a signed-in page that sent the reader to sign in) is reported. `--pages home,in:settings` picks
pages by key.

Two sinter servers can be added by name: `sinter + sinter-axum` (the `SINTER_EMBED=1` build in
`examples/realworld/dist-embed` behind sinter-axum's example server, fetching from the world's API) and
`sinter container (cookie)` / `sinter container (token)` (the RealWorld image's server, `examples/realworld/backend`,
after its `setup.mjs` and `build.sh`). The container serves its own API, in-process, with its own seed: its pages are
the seed's article and author (`CONTAINER_PATHS`), its reader a user registered there before each signed-in audit. It
is not the world's API with its 150 ms, so its rows are not the others' conditions: it is the image as it runs.

`--only a,b` picks implementations by name; `--sinter label=dir` (run.mjs and weight.mjs) adds another sinter build,
served like the checkout's, e.g. one built from a copy of `examples/realworld` with other options. `weight.mjs` needs
Playwright (`PLAYWRIGHT_FROM=<a file whose node_modules have @playwright/test>`).

`work/versions.json` lists every commit, the theme's sha256 and the tool versions the builds used;
`results.json` every audit's scores with the Chrome and Lighthouse versions and the fixtures' checksum.
Scores still vary from run to run (Lighthouse simulates the network from what it observed, and the CPU is the
machine's): compare runs from the same machine and session, and report the range.

## Results (2026-11-28): every page, signed out and signed in

`--flow`, median of 3 interleaved runs (range), Chrome for Testing 158.0.8127.36, Lighthouse 13.6.0, API delay 150 ms,
fixtures `1cfd836fee5a5e0a`, one cloud VM. Solid + Backtick is in the harness now (`implementations.mjs`, 24976ac): built
from source, served by its own server (`src/dev.ts`, with the port, gzip as on Vercel, and Vercel's analytics script
left out: off Vercel it is a 404 in every audit), Solid recorded from cdn.jsdelivr.net like the other third-party files.
sinter is the static build at c9bce0c. No failed request; every signed-in audit stayed on its page.

Mobile:

| page | sinter | Angular | Vue 3 (official) | Solid + Backtick |
| --- | ---: | ---: | ---: | ---: |
| / | **100** (100–100) | 80 (80–81) | 79 (79–79) | 88 (88–89) |
| /tag/html | **100** (100–100) | 77 (75–77) | 67 (66–79) | 89 (88–89) |
| /article/article-25 | **99** (96–100) | 57 (55–71) | 79 (78–80) | 89 (89–89) |
| /profile/author1 | **99** (97–99) | 75 (74–78) | 71 (71–71) | 88 (87–97) |
| /login | **100** (100–100) | 88 (88–89) | 88 (88–89) | 95 (95–96) |
| /register | **100** (100–100) | 86 (85–88) | 88 (87–88) | 95 (95–96) |
| signed in: / | **98** (96–98) | 78 (78–81) | 73 (65–73) | 88 (88–89) |
| signed in: /article/article-25 | **97** (96–98) | 50 (48–54) | 80 (80–82) | 87 (87–87) |
| signed in: /profile/author1 | **99** (97–99) | 74 (73–76) | 74 (71–74) | 88 (88–99) |
| signed in: /editor | **100** (99–100) | 82 (80–82) | 85 (85–86) | 90 (88–90) |
| signed in: /settings | **100** (100–100) | 81 (79–84) | 87 (83–87) | 89 (89–90) |

Desktop: sinter 100 on every page; Backtick 99 (100 on sign-in and sign-up); Angular and Vue 3 (official) 75–77 on the
pages with a feed (their container moves when it arrives, CLS 0.77–0.79), 83–100 elsewhere.

sinter's pages under 100 are the ones whose largest element arrives with the API's answer: the article's body, the
profile's avatar (its URL is in the profile), and the first title of the feed signed in (the signed-out home page's
largest element is the banner, in the first frame; signed in there is no banner). Their FCP, TBT and CLS score 1; LCP
2.0–2.5 s scores 0.91–0.97, and 100 needs about 1.8 s. Three variants of the static build changed it by a point at most:
the early scripts inline in the HTML (FCP 190 ms earlier, LCP the same), no `swap` (17 KB less JavaScript before the data),
no font preloads (44 KB less). The static build waits for the API; the data has to be in the page.

The same pages with their data in the page, mobile, median of 3:

| page | static (above) | `sinter + sinter-axum` | `sinter container (cookie)` | `sinter container (token)` |
| --- | ---: | ---: | ---: | ---: |
| / | 100 | 100 (99–100) | **100** (100–100) | 99 (99–99) |
| /tag/… | 100 | 99 (99–100) | **100** (100–100) | 100 (100–100) |
| /article/… | 99 | 100 (98–100) | **100** (99–100) | 99 (99–99) |
| /profile/… | 99 | 99 (99–100) | **100** (100–100) | 99 (99–100) |
| /login, /register | 100 | 100 | **100** | 100 |
| signed in: / | 98 | 98 (98–98) | **100** (100–100) | 100 (99–100) |
| signed in: /article/… | 97 | 97 (96–97) | **100** (100–100) | 99 (99–99) |
| signed in: /profile/… | 99 | 98 (97–99) | **100** (100–100) | 99 (99–100) |
| signed in: /editor, /settings | 100 | 100 | **100** | 100 |

Desktop: 100 on every page in each of them.

- `sinter + sinter-axum` (the image until 2026-11-28) embeds the signed-out view only: signed in, the browser asks for
  everything, as in the static build, so those pages score the same.
- `sinter container (cookie)` (the image now: `examples/realworld/backend`, the official Nitro API in-process, a session
  cookie) has every page's data in the page, the signed-in reader's own too: its LCP is its first paint on every page
  (0.90–1.25 s), and it scores 100 everywhere. Its API is its own, without the world's 150 ms, and its data its seed.
- `sinter container (token)` is the same server serving the SPA (the browser asks its own origin for the data: no CORS
  preflight, no second connection), 99–100.

## Results (2026-11-27)

The implementations that pass the e2e suite and that this harness serves: sinter, Angular, Vue 3 (official). Backtick
was not in this run (Solid from a CDN, below). Chrome for Testing 158.0.8127.36, Lighthouse 13.6.0, API delay 150 ms,
one cloud VM (load 0.51 before, 0.76 after); median of 5 interleaved runs (range of the 5); fixtures
`77001a24496a0567`. sinter at 46426e1. No failed request.

| implementation | mobile | FCP | LCP | TBT | CLS | desktop | CLS |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **sinter** | **100** (100–100) | 901 ms | **901 ms** | 8 ms | 0.000 | **100** (100–100) | 0 |
| Angular | 85 (84–89) | 1.51 s | 2.98 s | 213 ms | 0.138 | 76 (76–76) | 0.767 |
| Vue 3 (official) | 77 (66–80) | 1.76 s | 3.95 s | 2 ms | 0.198 | 76 (76–76) | 0.793 |

In the same run, sinter built from a copy of `examples/realworld` with `swap`, `prefetch` and `firstPaint` off
(`--sinter`): mobile 98 (84–100), LCP 1.71 s, CLS 0.088; desktop 100. `weight.mjs` the same session (gzip KB, JS home /
home + article): sinter 35.2 / 67.5, the copy without options 26.2 / 54.7, Angular 98.4 / 123.1, Vue 3 (official) 48.7 / 72.3.

## Results (2026-11-22)

Only implementations that pass the official RealWorld e2e suite in their mode are audited now
([docs/realworld-comparison.md](../../../docs/realworld-comparison.md#official-e2e-suite) has the suite's results for
every implementation listed in `implementations.mjs`, and why Vue 3 (mutoe), Solid and SvelteKit are no longer in
the table). Added: Solid + Backtick (backtickjs/backtick-solid-realworld-example-app 24976ac, Solid 1.9.17, SSR on
Hono), the only Solid RealWorld that passes the suite. It is not in `implementations.mjs` yet: its pages load Solid
from cdn.jsdelivr.net through an import map, which this run's machine could not reach, so it was served from minified
local copies of the same Solid files by a scratch copy of this harness; its own server's API base is `API_BASE`.

Chrome for Testing 153.0.8010.12, Lighthouse 13.6.0, API delay 150 ms, one cloud VM; median of 5 interleaved runs
(range of the 5). sinter at 2fb0ea3. No failed request but Backtick's `/_vercel/insights/script.js` (a 404 off Vercel,
once per audit).

| implementation | mobile | FCP | LCP | TBT | CLS | desktop | CLS |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **sinter** | **100** (100–100) | 1.38 s | **1.38 s** | 0 ms | 0.000 | **100** (100–100) | 0 |
| Solid + Backtick | 89 (89–99) | 1.42 s | 3.66 s | 27 ms | 0.002 | 99 (99–99) | 0 |
| Angular | 88 (87–93) | 1.51 s | 2.89 s | 125 ms | 0.138 | 76 (76–76) | 0.767 |
| Vue 3 (official) | 79 (67–80) | 1.65 s | 3.76 s | 0 ms | 0.191 | 76 (76–76) | 0.794 |

An earlier run the same day with sinter at cfaec9d (before its web fonts loaded after the page) gave sinter mobile 100
(99–100), FCP and LCP 1.39 s; the others within a point or two (Backtick 89, Angular 87, Vue 3 (official) 79).

## Results (2026-11-14)

Chrome for Testing 153.0.8010.12, Lighthouse 13.6.0, API delay 150 ms, one cloud VM; median of 5 interleaved runs
(range of the 5), no failed request in any audit. sinter at 812eb90.

| implementation | mobile | FCP | LCP | TBT | CLS | desktop | CLS |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **sinter** | **93** (93–93) | 1.53 s | **1.53 s** | 0 ms | 0.151 | **100** (100–100) | 0 |
| SvelteKit | 92 (91–92) | 1.81 s | 3.16 s | 0 ms | 0.002 | 100 (100–100) | 0 |
| Solid | 90 (90–90) | 1.65 s | 2.55 s | 0 ms | 0.151 | 100 (100–100) | 0 |
| Angular | 88 (87–89) | 1.51 s | 2.81 s | 177 ms | 0.138 | 76 (76–76) | 0.767 |
| Vue 3 (mutoe) | 86 (85–86) | 1.44 s | 2.34 s | 0 ms | 0.227 | 76 (76–76) | 0.791 |
| Vue 3 (official) | 79 (79–82) | 1.50 s | 3.76 s | 59 ms | 0.198 | 76 (76–76) | 0.794 |

Reproduced from a fresh work directory (setup, check, then 3 runs): every median within one point (SvelteKit 93,
Vue 3 (official) 80), the same CLS for every implementation; fixtures `77001a24496a0567`.

- sinter's mobile CLS is the "Popular Tags" column (`.col-md-3`) moving down when the articles arrive in the narrow
  layout; Solid's is the same shift. The public demos did not show it: the live API had 4 articles then.
- With the tag list hidden while the feed's first rows load ([docs/first-paint.md](../../../docs/first-paint.md#a-box-whose-width-follows-the-list)),
  measured the same way afterwards: sinter mobile **100** (99–100), CLS 0.000, FCP and LCP 1.53 s; the others in that
  run within two points of the table (SvelteKit 93, Solid 90, Angular 89, Vue 3 (mutoe) 86, Vue 3 (official) 80).
- With the theme bundled into the build's CSS as well (4b64084: minified and hashed with the Google Fonts CSS, one
  stylesheet less): sinter mobile **100** on all 5 runs, FCP and LCP 1.38 s, CLS 0.000; desktop 100. The others
  unchanged (SvelteKit 93, Solid 90, Angular 88, Vue 3 (mutoe) 86, Vue 3 (official) 80; desktop as above).
  [docs/realworld-comparison.md](../../../docs/realworld-comparison.md#the-same-conditions) has this run.
- SvelteKit renders the feed on its server: almost no shift, and its largest paint waits for the API (3.16 s).
- Angular and both Vue apps on desktop: the page container moves when the feed arrives (CLS 0.77–0.79).

## What is still not the same

- **What each app does is its own.** Its markup, scripts, fonts it asks for and how it bundles CSS are its code:
  Angular inlines the Google Fonts CSS and loads its stylesheet without blocking the first paint; sinter bundles the
  Google Fonts CSS; Angular and Vue 3 (official) bundle and minify the theme, the others link it as a plain file.
- **Server rendering runs on this machine.** SvelteKit's HTML waits for its server's fetch of the API (the same
  delay); the client-rendered apps wait for theirs in the browser. That difference is the architecture, not the setup.
- **One machine, one network model.** Lighthouse's simulated slow 4G replays what it observed locally; a CDN at the
  edge with HTTP/2 is not modelled. Every implementation gets the same.
- **Not included:** React + Redux (last commit 2021), not attempted.
