# The draw: next's first render of API data, on main

Status: implemented (2026-12-21): `docs/first-paint.md#the-draw`. On in every build that has first paint, unless the
config module's request middleware may change a response (`sinter({ firstPaint: { draw } })` decides then). Dev has no
draw.

## The question

The new back end (branch `claude/elegant-albattani-c3o3dk`) showed lists and branches over API data well before main
did. Could main get that without the rewrite? A hand-written spike on RealWorld's home and profile said yes; this is
the compiled version.

## What it does

A second early pass compiles the bindings over the data of the resources the early file requests (or preloads) into a
page's draw file: an `async` script. When a response arrives before the page module mounts, it
renders the rows and the branches over that data, on the anchors the early script leaves, and hands the data to the page
module, which takes it at mount as embedded data (no second request) and keeps the nodes. The file bundles all of the
early renderer it calls and meets the head scripts on the handoff object (`Prefetched`, src/runtime/handoff.ts), so it
may arrive before them.

A helper a package provides is drawn from outside the draw file: the package's modules it reaches go into a chunk of
their own (a `codeSplitting` group), which the page module imports and the draw `import()`s, so it is fetched and run once.
The draw does so after the first frame (`later`): on a repeat visit the package would otherwise run before it (FCP +36 ms).
A swap to the page fetches the chunk beside the page module (`<link data-sn-shared>`), or it would find it one round trip
later (+215 ms).
Where that cannot be (the config splits chunks, the package's code shares sinter's runtime) a page whose helper reads
drawn data gets no draw (what it fills at mount would move what the draw rendered after it).

## Measured

RealWorld, `bench/gate` (4x CPU, 150 ms, 1.6 Mbps, cold, HTTP/1.1, mock API), medians against main 6857f44. "Shown":
the page's content on screen.

| version | home shown | profile shown | article | FCP | gate |
|---|---:|---:|---:|---:|---|
| draw in the page's blocking early file (9 runs) | −218 | −165 | −27 | +16..+20 | fails on FCP |
| async draw file, `fetchpriority="high"` (5 runs) | −179 | −165 | | +28 | |
| **async draw file, default priority (shipped; 5 runs)** | **−140** | **−143** | ±0 | **+0..+4** | **passes** |
| next (9e5b9b2, 9 runs) | −248 | −271 | −169 | −36..−68 | |

Later the same day (medians of 5 runs against main with the draw above, 254534b):

| shown, ms (FCP) | home | profile | article | login |
|---|---:|---:|---:|---:|
| main with the draw | 741 (516) | 712 (488) | 954 (488) | 485 (488) |
| next (9e5b9b2) | 639 (460) | 606 (448) | 761 (488) | 452 (452) |
| **request script, page module at low priority, package helpers and token resources drawn** | **606 (480)** | **627 (452)** | **742 (488)** | **490 (492)** |

What made the request script pay this time: it is one packet (a 1.9 KB first version lost 90 ms to the second one), and
it asks for the draw file too. Tried and dropped then: the shared and the page's head script merged into one (nothing on
top of the priorities), renders batched per frame (+15 to +19 ms), only the CSS the first screen needs up front (±0).

Tried and dropped before (each measured with the gate):

- the article's body drawn with a second markdown parser in the draw file (28 KB): body shown 133 ms later;
- the draw as an ES module sharing the parser's chunk with the page module: it waits for the same chunks
  (`vendor`, the parser), home and profile lose the gain, the article +184 ms;
- script priorities (the page module's preloads at normal priority): content sooner, FCP +30..+52 ms.

On 2026-12-22, against main 9c9dea9 (the row above, medians of 5 runs; "mounted": the page script has taken the page over):

| ms | home | article | profile | login |
|---|---:|---:|---:|---:|
| first paint | 472 → 280 | 476 → 268 | 436 → 280 | 464 → 280 |
| content shown | 591 → 406 | 716 → 557 | 598 → 436 | 451 → 267 |
| largest paint | 592 → 408 | 720 → 428 | 600 → 440 | 464 → 280 |
| mounted | 793 → 611 | 821 → 768 | 772 → 611 | 724 → 537 |

What did it: every page needed two round trips before its first paint, the HTML and then its stylesheet and head
scripts. `firstPaint: { inline: true }` ([first paint](../first-paint.md#inlined)) puts those in the HTML. Only all of it pays:
with the scripts inlined and the stylesheet a file, the first paint came 100 ms later. The article's draw no longer waits for the
markdown parser with its title. Measured and dropped, or kept to where they pay:

- the page script's preloads from the first bytes of every page: mounted 17 to 39 ms sooner, content 17 to 20 ms later. Kept for
  pages that draw nothing (login, mounted 41 ms sooner);
- a draw on a page whose only data is preloaded: as files 47 ms later, in the page 133 ms sooner. So only there;
- a `modulepreload` that the draw adds: Chrome compiles the module on the main thread, 25 ms on a repeat visit. A
  `preload` as a script does not;
- the parser without its table of named entities (7.3 of 23.4 KB): the article's body 49 ms sooner. Not done: an entity
  that is not in a smaller table needs the whole one at once, and `md.parse` is synchronous.

## Still ahead in next

- **The first frame.** Next paints static HTML with CSS variants of the facts known early (signed in or out) from a
  1.1 KB head; main renders its first frame from two blocking head scripts (~5 KB). FCP −36..−68 ms.
- **The article's first render.** Next's article waits for one 36 KB file; main's for 55 KB (its entry, nearly all
  the markdown parser, and `vendor`, sinter's runtime, at low priority). The parts of `vendor` a first render does
  not need (links, swaps and transitions, forms and fields, write-through and optimistic updates: ~7-8 KB gzip) are
  imported by `runtime/app.ts` statically: a split of the runtime.
- **Swaps**: next's navigation code is 7.3 KB, main's 18.5 KB.

The spike's scripts, probes and the gate are on branch `claude/beautiful-fermat-5q94l3` (commit fca419f).
