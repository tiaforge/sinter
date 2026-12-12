# bench/lean: the lean back end's tools

A back end that renders each page from classic scripts in the head, with platform navigation: by default a shared
runtime core every page loads (cached across pages) and a script of the page's own with its code and the optional
runtime paths it uses; with `lean({ shared: false })`, one script per page with only the paths that page uses. See docs/proposals/redesign-notes/lean-direct.md (§4 for the design, §8 for the
results). What a page imports dynamically (a lazy package's helpers, a component's script) is a classic script of its
own, loaded when the page asks: with `sinter({ compute })` and a server that runs the helper, RealWorld's article
never loads its Markdown parser (article script 30.5 to 7.3 KB gzip). A swap's code (src/lean/swap-run.ts) loads on
the first swap. Actions (src/lean/rt-act.ts), optimistic-only layers, same-page links and server-event streams
load after the first render (lean-direct.md §8d). It was grown from bench/direct (the direct port) at gate 0; gate 1 moved it to `src/lean` and gave it the
compiler's reactivity (lean-direct.md §8b).

## Files

The back end itself is in `src/lean` (gate 1 moved it there); this directory keeps the configs and tools.

- `src/lean/vite.ts` (`bench/lean/plugin.mjs` re-exports its build): the Vite plugin. It turns each page module into
  the generator's output, and after the build re-bundles each page's ES chunks into one IIFE
  (`assets/<page>-c-<hash>.js`), puts it in the head before the stylesheets, and removes the modules, modulepreloads
  and sinter's head scripts. It also adds `@view-transition { navigation: auto }`. Per page it defines the runtime
  paths the page does not use (`globalThis.__snNo_<flag>`) so the minifier drops them.
- `src/lean/generate.ts`: a page's IR and expression functions as binding tables and resource definitions.
- `src/lean/rt.ts`: the runtime (effects subscribed to the compiler's dependency paths, marks and the flush, node
  finding, bindings, structure, resources, actions, `$url` history, the page). `net.ts`: the request core. `net-token.ts`: tokens, installed by `$tokens()`. `env.ts`: the
  outside world, which the testing module replaces (folded away in a built page). `rt-*.ts`: optional parts a
  page imports where its IR needs them (pager, nested lists, forms, typing, versions, server events).
- `src/testing/lean.ts`: `render(html, { backend: 'lean' })`, or `SINTER_BACKEND=lean` for every render.
- `configs/`: Vite configs that add the plugin to RealWorld and weather. `make-rw.sh <dest>`: a RealWorld copy
  with `swap: false, prefetch: false, firstPaint: false, lean: true` and the lean config.
- `sinter({ lean: true })` (src/vite.ts, prototype option): with `firstPaint: false`, still builds font deferral,
  the lists' space and wait rules, and the head's preconnect/preload links.

## Commands

The API: `export PATH=$PATH:/root/.bun/bin` (tools/realworld uses `bun`). Lighthouse 12.8.2 installed in some
directory: `LH=<dir>/node_modules/.bin/lighthouse`. tools/INFRA.md has the setup and the stock baselines.

```sh
# RealWorld
bench/lean/make-rw.sh bench/lean/.work/rw-lean
cd bench/direct
tools/realworld/build.sh ../lean/.work/rw-lean ../lean/.work/rw-lean-dist          # API on :8000 (API_PORT)
for f in ../lean/.work/rw-lean-dist/assets/*-c-*.js; do gzip -9c $f | wc -c; done   # bytes per page
tools/realworld/run-e2e.sh ../lean/.work/rw-lean --reporter=line                    # 140 tests, ~3.5 min
PAGES=home LH=$LH tools/realworld/lh.sh ../lean/.work/rw-lean-dist 3               # Lighthouse, median of 3
node bench/lean/tools/smoke.mjs <dist> [port] [paths...]                            # errors, CLS, text

# weather
bench/lean/tools/weather.sh bench/lean/.work/w-lean     # classic build, ES twin with maps, bytes by source/section
LH=$LH bench/lean/tools/weather-lh.sh $PWD/bench/lean/.work/w-lean 3
# the 22 tests: a copy of examples/weather with a config that adds the plugin by absolute path, e.g.
#   import base from './vite.config.js'; import lean from '/abs/bench/lean/plugin.mjs';
#   export default { ...base, plugins: [...[base.plugins].flat(), lean({ head: 'async', viewTransitions: false })] };
MODE=preview bench/lean/tools/weather-e2e.sh <copy> vite.lean.config.js

# Caley (gate 2): a checkout of tiavision/caley; its backend needs Rust 1.98+ (rustup toolchain install stable)
(cd <caley>/backend && cargo +stable build); (cd <caley>/frontend && npm ci)
bench/lean/tools/caley-config.sh <caley>/frontend      # vite.lean.config.ts, and its sinter linked to this repo
(cd <caley>/frontend && ./node_modules/.bin/vite build --outDir $PWD/bench/lean/.work/caley-stock --emptyOutDir \
  && ./node_modules/.bin/vite build -c vite.lean.config.ts --outDir $PWD/bench/lean/.work/caley-lean --emptyOutDir)
cd bench/direct; export CALEY_BIN=<caley>/backend/target/debug/caley WORK=$PWD/../lean/.work
tools/caley/serve.sh 3005=$WORK/caley-stock 3006=$WORK/caley-lean      # fresh run dirs: rm -rf $WORK/caley-run-*
tools/caley/gates.sh 3005 $WORK/caley-stock $WORK/g-stock; tools/caley/gates.sh 3006 $WORK/caley-lean $WORK/g-lean
node tools/caley/tdiff.mjs $WORK/g-stock/text.json $WORK/g-lean/text.json   # bench/direct/README.md: the other checks
tools/caley/flat.sh $WORK/caley-lean $WORK/caley-lean-flat && node tools/realworld/bytes.mjs $WORK/caley-lean-flat; cd -

# a page with an sn-navigate guard, swap on: links and navigate() refused while dirty, swaps, Back (Chromium)
cd bench/lean/guard-check && ln -sfn ../../../examples/realworld/node_modules node_modules
npx vite build && (npx vite preview --port 4719 --strictPort &) && node check.mjs; cd -

# js-framework-benchmark: main against lean, in the same page loads
npm run build && cd bench/js-framework-benchmark
npx vite build --outDir dist && npx vite build -c vite.lean.config.js --outDir dist-lean
CHROME=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome node self.mjs dist dist-lean --loads 8 --reps 10

# where the bytes are
node bench/bytes/stmt.mjs <classic script> 40          # gzip cost of each top-level statement
DECL=1 node bench/bytes/sections.mjs <es chunk> /rt.js  # by declaration (sections without DECL)
```

## Results (2026-12-11, this container)

| | shipped | lean |
| --- | ---: | ---: |
| RealWorld home JS, KB gzip (1000 B) | 36.3 | 12.4 |
| RealWorld e2e | 140/140 | 135/140 |
| RealWorld home Lighthouse (score, FCP, LCP, TBT, CLS) | 91, 1530, 1969, 323, 0 | 99, 1213, 1805, 13, 0 |
| weather JS, KB gzip | 18.7 | 7.4 |
| weather tests | 22/22 | 22/22 |
| weather Lighthouse (score, FCP, LCP, TBT) | 100, 1258, 1558, 17 | 100, 902, 1353, 0 |

The e2e failures (two full runs, the same five): four settings tests read the save's response after the page has
navigated away (they need a swap), and the tag filter test, which passes on its own but in the full run takes its
fallback branch, where its locator also matches the `testuser…` link (lean-direct.md §8).
