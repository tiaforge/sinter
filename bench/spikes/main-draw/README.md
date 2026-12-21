# Spike: next's "draw" on main (not for merging)

The question: can main (6857f44) get the new back end's speed without the rewrite? A spike, not production code: the draw
and request scripts are written by hand for RealWorld's home and profile pages. A real version would be compiled by main's
early-render compiler (`src/compiler/early-render.ts`), which can already draw `data-sn-for` rows over *embedded* data.

## What it adds to a main build

1. **Early requests first** (`*-req.js`, ~300 B): a tiny head script, before `sinter-head`, starts the page's API requests.
   The head's request layer reuses them (`self.sn$E`), so the page module still takes them over without a second request.
2. **Draw** (`index-draw.js`, `profile-draw.js`, ~1.5 KB gzip, async, `fetchpriority="high"`): when the early responses
   arrive and the page module has not mounted, it renders the list rows (and the profile branch, the sidebar tags) from
   the page's own `<template>`s, and leaves them on the anchors (`sinter.early.rows`, `sinter.early`) the way main's
   early script does for embedded data.
3. **Runtime** (`src/runtime/app.ts`, two `SPIKE` blocks): data the draw parsed already counts as data at mount (the
   embedded-data path), so the rows are adopted, not rendered again; `sn$M` marks the mount (a later draw does nothing).
   The head (`sinter-head`) is patched to keep a clone of each early response (`self.sn$D`).

Adoption is checked by `probe/adopt.mjs` (no drawn row is removed at mount) and `probe/dom.mjs` (the final DOM is
byte-identical to main's).

## Recipe

```
node bench/gate/gate.mjs --build-only spike=.          # main + the runtime change
bench/spikes/main-draw/mk.sh <that build> <out>         # head patch + draw scripts
bench/spikes/main-draw/mkreq.sh <out>                   # early-request scripts, draw at high priority
node bench/gate/gate.mjs quick --runs 7 --pages home,profile,article,login --main <main build> reqhi=<out> next=<next build>
```

## Results (2026-12-21, thr.cold.h1.mock, 7 runs, medians; differences to main 6857f44)

| page | main shown | main + draw + early requests | next (9e5b9b2) |
|---|---:|---:|---:|
| home | 872 | 581 (−291) | 634 (−238) |
| profile | 856 | 577 (−279) | 600 (−256) |
| article | 904 | 892 (−12) | 760 (−144) |
| login | 470 | 472 (+2) | 434 (−36) |

FCP: next paints 36-60 ms before main and the spike (its head is 1.1 KB, main's two head scripts 5.1 KB, and next's
first frame is static HTML + CSS variants instead of an early render in JS).

Measured and dropped: script priorities alone (modulepreloads at normal priority: content −110..−170 ms but FCP
+30..40 ms, the trade PR #187 made the other way); a `preload` of the feed URL; no shared vendor chunk (no gain).

Earlier comparisons of next were against f4832e5; current main (no font preloads, vendor chunk) already has most of
next's FCP gain (home 744 → 520 ms).
