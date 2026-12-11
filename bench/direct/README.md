# direct: compiling sinter pages to direct DOM code (spike)

A prototype compiler back end. It is not part of sinter's build or tests. The write-up, measurements and verdict are in
[docs/proposals/redesign-notes/direct-code.md](../../docs/proposals/redesign-notes/direct-code.md) (§7).

`plugin.mjs` is a Vite post-plugin that runs after sinter's own plugin. It reads each page module sinter emits
(`const ir`, `const fns`) and replaces it with generated code against `rt.js`:

- **`rt.js`, the core runtime:**
  - a reactive proxy store, and effects flushed in a microtask;
  - actions, write-through, optimistic undo, history and typing, errors (`sn-error`);
  - adoption of the early render;
  - an adapter (`APP`) on which sinter's own modules run unchanged: swap, prefetch, fields, cache, back, options,
    navigate, transition, plus the request layer, config, env, url, token and form.
- **Optional modules, imported only by the pages that need them:**
  - `rt-sse.js`: server events;
  - `rt-nested.js`: nested write-through and merges;
  - `rt-pager.js`: pagination;
  - `rt-versions.js`: ETag / Last-Modified;
  - `rt-typing.js`: typing runs in the URL.
- **Analysis helpers:**
  - `dumpraw.mjs`: dumps the page modules before rewriting;
  - `irsum.mjs` and `usage.mjs`: which IR features and runtime names each page uses;
  - `regions.mjs`: the gzip cost of each module in an unminified chunk.

The first commit of this folder is the "per-page split" state measured in direct-code.md. Later commits each pass the same
checks; their messages give the measurements. The split state:
- RealWorld e2e passes 140/140.
- On Caley, text, swaps, removed nodes, server events, typing and reconnect behave the same as stock sinter.
- First-load JS is 10–21% smaller than stock sinter.

## Using it

Run everything from `bench/direct` against a built sinter (`npm run build` at the repository root). The runtime
imports sinter's modules from `../../dist`. Output goes to `.work/` (git-ignored; `WORK` overrides it). See
`tools/env.sh` for the variables.

**RealWorld** (examples/realworld; needs `npm ci --prefix examples/realworld`, and for the API
`node examples/realworld/backend/setup.mjs`, which needs git and bun):

```sh
WITH_DIRECT=1 tools/realworld/make-copy.sh .work/rw-direct    # leave WITH_DIRECT out for stock sinter
tools/realworld/build.sh .work/rw-direct .work/rw-direct-dist
node tools/realworld/bytes.mjs .work/rw-direct-dist           # first-load bytes per page
tools/realworld/run-e2e.sh .work/rw-direct                    # the official e2e suite against a local API
tools/realworld/lh.sh .work/rw-direct-dist                    # Lighthouse (lighthouse on PATH, or LH=)
```

`make-copy.sh` renames the app's config to `vite.config.base.js` and puts
`configs/realworld.vite.config.js` in its place. That config adds `direct()`.

**Caley** (a separate checkout; build its backend with `cargo build`, then set `CALEY_BIN=<caley>/backend/target/debug/caley`):

```sh
tools/caley/install-config.sh <caley>/frontend               # writes vite.direct.config.ts there
(cd <caley>/frontend && ./node_modules/.bin/vite build -c vite.direct.config.ts --outDir "$PWD/.work/caley-dist" --emptyOutDir)
tools/caley/flat.sh .work/caley-dist .work/caley-flat && node tools/realworld/bytes.mjs .work/caley-flat
tools/caley/serve.sh 3005=<caley>/frontend/dist 3006=.work/caley-dist   # stock and direct, demo mode
node tools/caley/text.mjs http://localhost:3006 .work/text-direct.json /en/calendar/ /en/mail/   # and the others below
node tools/caley/mount.mjs 9 .work/mount.json stock=http://localhost:3005 direct=http://localhost:3006 -- /en/calendar/ /en/mail/
```

Mail and mail view load OpenPGP statically. Subtract its 128.8 kB gzip from their numbers when comparing with the
tables in direct-code.md.

Correctness checks: run each against both servers and compare the results.
- `text.mjs`: visible text;
- `swaps.mjs`: swap navigation and Back;
- `removed.mjs`: nodes removed during load, which shows an early render that was cut instead of adopted;
- `ssecheck.mjs`: server events across tabs;
- `typing.mjs`: search typing and history;
- `reconnect.mjs <port> <dist>`: a backend restart.

Timing: `mount.mjs` runs interleaved cold loads at 4× CPU slowdown. Don't run it while builds or tests run.
Each script's header gives its arguments.
