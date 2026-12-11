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

This commit is the "per-page split" state measured in direct-code.md:
- RealWorld e2e passes 140/140.
- On Caley, text, swaps, removed nodes, server events, typing and reconnect behave the same as stock sinter.
- First-load JS is 10–21% smaller than stock sinter.

## Using it

The tools come from a scratch setup, and paths in them still point at that location
(`/tmp/claude-0/s/685324023975/scratchpad/...`). Adjust them before you run anything.

- `configs/realworld.vite.config.js`: examples/realworld's Vite config with `direct()` added after `sinter()`.
- `configs/caley.vite.direct.config.ts`: Caley's config with the direct back end. Place it in `caley/frontend`; it
  expects this folder at `../../direct`.
- `tools/realworld/`:
  - `make-copy.sh`, `build.sh`: copy and build the app;
  - `run-e2e.sh`: the official RealWorld e2e suite against a local backend (`backend/`);
  - `bytes.mjs`: first-load bytes per page;
  - `lh.sh`: Lighthouse.
- `tools/caley/`:
  - Correctness checks against a demo backend: `text.mjs`, `swaps.mjs`, `removed.mjs`, `ssecheck.mjs`,
    `typing.mjs`, `reconnect.mjs`.
  - `mount.mjs`: interleaved mount timing at 4× CPU slowdown.
  - `flat.sh`: flattens a Caley build so `tools/realworld/bytes.mjs` can measure it.
  - `serve*.sh`: start demo backends.

  Each script's header gives its usage.
