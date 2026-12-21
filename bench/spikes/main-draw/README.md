# Spike: next's "draw" on main

The hand-written spike below (commit 596535b) is superseded by the compiled draw (docs/first-paint.md#the-draw), which
the next commit builds into main's early files; its `SPIKE` runtime blocks are gone, so the recipe needs `git:596535b`.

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
node bench/gate/gate.mjs --build-only spike=git:596535b  # main + the spike's runtime change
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

## Ideas kept for later

Measured in next, not ported to main yet (in order of expected gain):

- **The article's first frame.** Next splits the article page into a first-render file and the rest (−143 ms shown on
  the article). Main draws the article's banner and comments now, but not its body: `md.parse` is a package, and the
  draw keeps packages out of the blocking head. An async draw file (as in the spike: `fetchpriority="high"`, after the
  head) could carry the parser without blocking the parser of the page.
- **A static first frame.** Next's first paint is HTML plus CSS variants for the facts it knows early (signed in or out),
  with a 1.1 KB head; main renders its first frame from 4-5 KB of blocking head scripts (FCP −16..−56 ms in next's
  favour).
- **A tiny early-request script** before `sinter-head` (the spike's `*-req.js`): requests leave ~1 parse of the shared
  head earlier.
- **Swap size**: next's navigation file is smaller than main's swap path.

## The compiled draw (main, 2026-12-21; thr.cold.h1.mock, medians vs main 6857f44)

| version | home shown | profile shown | FCP | gate |
|---|---:|---:|---:|---|
| draw in the page's blocking head (53d0367, 9 runs) | −218 | −165 | +16..+20 | FAIL (profile FCP) |
| async draw file at `fetchpriority="high"` (5 runs) | −179 | −165 | +28 | unsure |
| async draw file, default priority, shared head +127 B (5 runs) | −140 | −143 | ±0..+4 | PASS |

At high priority the async file arrives and runs before the first paint. The last row ships: the shared head holds only
the `drawn` hook; each draw file bundles `dw` and the renderer's parts it calls (~4 KB gzip, async).

Tried on top of the async draw (5 runs, vs main 6857f44), both dropped:

| variant | home shown | profile shown | article shown | FCP |
|---|---:|---:|---:|---:|
| async draw (shipped) | −131 | −149 | −8 | +8 |
| + the spike's early-request scripts before `sinter-head` | −129 | −153 | −21 | +12..+20 |
| + the article body drawn (package helpers allowed in the draw) | −124 | −143 | **+133** | ±0..+12 |

The early-request script gains nothing now that the page's head runs early anyway. The article's draw file (28 KB gzip)
holds a second copy of the markdown parser, which the page module also loads (page JS 57.6 → 85.5 KB): on 1.6 Mbps the
two compete and the body shows later. To draw it, the draw would have to share the parser's chunk with the page module
(an ES module draw that imports it), or the page module would have to take the parser from the draw.

Then the draw as an ES module chunk of the main build, sharing the parser's chunk with the page module (5 runs, vs main):

| variant | home shown | profile shown | article shown | FCP | JS before FCP |
|---|---:|---:|---:|---:|---:|
| async classic draw (shipped) | −165 | −155 | +29 | +8..+20 | +0.1 KB |
| ES module draw, article body drawn | +7 | +29 | **+184** | +16..+28 | +1.6..+5.5 KB |

Dropped. The module draw imports the runtime's `vendor` chunk (formatters, the component renderer) and the parser: the
same graph the page module waits for, so it runs barely before it, and the module fetches start before the first paint.
The article's body stays the page module's; a gain there needs next's approach (a first-render chunk of the page module
itself), not a separate draw.

## The article's first render (2026-12-21)

Main's article waits for 55 KB gzip at mount: its entry (27.8 KB, nearly all the markdown parser), `vendor` (25.7 KB,
sinter's runtime) and the config module (1.4 KB), the last two modulepreloaded at `fetchpriority="low"`. Next's waits for
one 36 KB first-render file at normal priority (9 KB of the rest at low priority after it).

Priority alone, on the shipped async draw (5 runs, vs main): the article's modulepreloads at normal priority show it
61 ms sooner but paint first 52 ms later (+1.4 KB before FCP); with the entry at `fetchpriority="high"` too, −50 / +48.
Dropped, as before on home.

What `vendor` holds (unminified, by module): `runtime/app.js` 58 KB, `store` 9, `pages` 9, `links` 6, `request` 5,
`token` 5, `paginate` 4.5, `write-through` 4, `swap` 4, `config` 4, `location` 4, `query-links` 3.5, `fields` 3,
`transition` 3, `optimistic` 2 ... The parts a first render does not need (links, swaps and transitions, forms and fields,
write-through and optimistic updates, query links: ~25 KB raw, roughly 7-8 KB gzip) are statically imported by
`runtime/app.js`, which is one module. A first-render chunk needs those behind a dynamic import the page loads after
mount: a split of the runtime, not of the build.
