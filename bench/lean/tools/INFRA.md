# Measurement infrastructure (RealWorld + weather)

Scratchpad: `S=bench/lean/.work`. Repo: `/home/user/sinter`. Measured 2026-12-11 in the cloud container.

## Prerequisites (done once already; redo only in a fresh container)

```sh
export PATH=$PATH:/root/.bun/bin          # REQUIRED in every shell: the tools call `bun` (api.mjs); it is not on PATH by default
cd /home/user/sinter/examples/realworld && node backend/setup.mjs     # RealWorld API backend: clones Nitro app from github, bun install, build (~15 s)
cd $S && mkdir -p lh && cd lh && npm init -y && npm i lighthouse@12.8.2  # -> $S/lh/node_modules/.bin/lighthouse
git clone https://github.com/lissy93/framework-benchmarks $S/fb && git -C $S/fb checkout e58f6f68494f2ffce5ae6d50f271324592b4e316
npm --prefix /home/user/sinter/examples/weather install                 # weather-e2e.sh does this itself if missing
# $S/fb node_modules: weather-e2e.sh runs `npm ci` + installs @playwright/test@1.63.0 itself on first use
```
sinter's `dist/` must be built (it is). Chromium: `/opt/pw-browsers/chromium` (Chrome for Testing 158, Playwright rev 1243).

## (a) RealWorld e2e suite (official, 140 tests)

```sh
cd /home/user/sinter/bench/direct && export PATH=$PATH:/root/.bun/bin
SRC=/home/user/sinter/examples/realworld tools/realworld/make-copy.sh .work/<name>   # dest must not exist / be empty
tools/realworld/run-e2e.sh .work/<name>
```
- Prints `SUMMARY passed=140 failed=0 flaky=0 ...` and `total (build+serve+test): N s`. Exit code = playwright's.
- Starts the API (bun api.mjs, fresh SQLite DB) on :8000 if nothing answers there and stops it at exit; seeds 2 users.
- It copies the app again into `.work/runs/<name>.XXXX`, swaps the public API URL for the local one, `vite build`
  (whatever `vite.config.js` the copy has), `vite preview --port 4174`, playwright (1 worker).
- **Another plugin (e.g. bench/direct's plugin.mjs):** make a stock copy, then replace the copy's `vite.config.js` with
  any ordinary config, e.g. rename the original to `vite.config.base.js` and write
  ```js
  import base from './vite.config.base.js';
  import direct from '/home/user/sinter/bench/direct/plugin.mjs';   // ABSOLUTE path: the copy is re-copied to .work/runs/…
  export default { ...base, plugins: [...base.plugins, direct()] };
  ```
  (that's exactly what `WITH_DIRECT=1 make-copy.sh` does with bench/direct/configs/realworld.vite.config.js).
  Relative imports outside the copy break because run-e2e.sh/build.sh build from a temp copy.
- Run time: ~187 s wall (build 7 s, tests 177 s).

## (b) RealWorld Lighthouse

```sh
cd /home/user/sinter/bench/direct && export PATH=$PATH:/root/.bun/bin
tools/realworld/build.sh .work/<name> .work/<name>-dist          # build for the local API (~3 s)
PAGES=home LH=$S/lh/node_modules/.bin/lighthouse tools/realworld/lh.sh .work/<name>-dist 3
```
- Prints `home: runs 3 score S (s1,s2,s3) FCP … LCP … TBT … CLS … SI …` (medians). Already reports CLS.
- `PAGES` is new (I added it to lh.sh: `for page in ${PAGES:-home article}`; default unchanged = home + article).
- Serves the dist with tools/realworld/serve.mjs on :4190 (gzip, _redirects), API on :8000 (started if absent).
- FORM=bench (default) = benchmark flags = Lighthouse mobile defaults (the `--emulated-form-factor desktop` flag is
  ignored by LH 12). FORM=desktop for `--preset desktop`. Reports in `.work/lh-out/<dist>-bench/`.
- Run time: ~38 s for 3 home runs.

## (c) Weather: benchmark Playwright suite (22 tests)

```sh
$S/weather-e2e.sh <weather-app-dir> [vite-config]            # default vite.config.js; config is a file in that dir
MODE=preview $S/weather-e2e.sh <weather-app-dir> vite.lean.config.js
```
- Registers the app as `sinter` in `$S/fb` exactly like examples/weather/e2e.sh (apps/sinter symlink -> app dir,
  frameworks.json entry, tests/config/playwright-sinter.config.js, `dev:sinter` script), then
  `CI=1 npx playwright test --config=tests/config/playwright-sinter.config.js --retries 0` (2 workers).
  The suite's webServer runs `npm run dev:sinter` on :3000 and tests `http://localhost:3000/?mock=true`.
- MODE=dev (default, what the suite does): `vite --config <cfg> --port 3000` (dev server).
  MODE=preview: `vite build --config <cfg>` into a temp outDir, then `vite preview` of it on :3000 — use this to test
  a build-only plugin (a dev server may never run it).
- Prints `WEATHER-E2E passed=N failed=N flaky=N ...` plus failing test names; exit code = playwright's.
- Env: RETRIES (default 0; the suite's CI default is 2), PLAYWRIGHT (default 1.63.0), FB, extra args -> playwright.
- If the app dir has no node_modules it runs `npm install` there; for a copy, symlink examples/weather/node_modules.
- Run time: ~26 s (dev), ~20 s (preview).

## (d) Weather Lighthouse

```sh
(cd <weather-app-dir> && SINTER_STRICT=1 ./node_modules/.bin/vite build [--config X] --outDir <dist> --emptyOutDir)   # ~1 s
$S/weather-lh.sh <dist> 3
```
- Serves the dist like the benchmark's serve.py (Flask send_file: uncompressed, no cache headers) at
  `http://127.0.0.1:3000/sinter/app/?mock=true&_cb=<ms>`; launches one headless Chrome with chrome_launcher.py's flags
  on CDP port 9222 and runs lighthouse.py's command: `lighthouse <url> --output json --quiet --port 9222
  --throttling-method simulate --emulated-form-factor desktop --chrome-flags … --only-categories performance`
  (= Lighthouse mobile defaults: slow 4G, 4x CPU).
- The dist must work under /sinter/app/ (examples/weather uses base './'; otherwise build with `--base /sinter/app/`).
- Prints `weather: runs 3 score S (…) FCP … (per run) LCP … TBT … CLS … SI …` (medians). Reports in `$S/lh-weather/<dist name>/`.
- Env: LH, CHROME, PORT (3000), CDP (9222), OUT. Refuses to start if 3000 or 9222 is in use.
- Run time: ~33 s for 3 runs.

## Baselines (stock sinter, this container)

| what | result |
| --- | --- |
| RealWorld e2e, stock copy | 140/140 passed, 0 flaky; 187 s wall (build 7 s, playwright 177 s) |
| RealWorld LH home, 3 runs (FORM=bench) | score 91 (91,99,91), FCP 1530 ms, LCP 1969 ms, TBT 323 ms, CLS 0, SI 1530 ms |
| Weather e2e, examples/weather, dev | 22/22, 24 s playwright, 26 s total |
| Weather e2e, scratch copy, preview + alternate config | 22/22, 18 s playwright, 20 s total |
| Weather LH, stock build, 3 runs | score 100 (99,100,100), FCP 1258 ms (1258,1293,1203), LCP 1558 ms, TBT 17 ms, CLS 0.0002, SI 1258 ms |

## Gotchas

- `bun` is not on PATH: `export PATH=$PATH:/root/.bun/bin` before run-e2e.sh / lh.sh, or the API won't start.
- Playwright version for weather: the fb lockfile's 1.64.0 wants Chromium rev 1248 and the RealWorld app's 1.61.1
  wants 1228; only rev 1243 is installed, which is 1.63.0 — hence weather-e2e.sh's default `PLAYWRIGHT=1.63.0`.
  (RealWorld's own config uses `CHROME=/opt/pw-browsers/chromium` as executablePath, so its version doesn't matter.)
- The weather suite (dev and preview) logs `geocoding-api.open-meteo.com` 403s from the agent proxy and sinter
  "unhandled error loading `place`" lines: expected (tests that exercise real/failed network); all 22 still pass.
- Chrome logs `www.google.com` / `redirector.gvt1.com` 403s during Lighthouse: background Chrome traffic, harmless.
- RealWorld LH home score swings 91–99 between runs (TBT-driven); use medians, and don't run LH alongside e2e/builds.
- Port use: RealWorld e2e 8000 (API) + 4174 (preview); RealWorld LH 8000 + 4190; weather e2e 3000; weather LH 3000 + 9222.
  Don't run weather e2e and weather LH at the same time (both want :3000).
- Use absolute paths for plugin imports in alternative vite configs (RealWorld builds from a temp copy; the weather
  app is reached through the `$S/fb/apps/sinter` symlink).
