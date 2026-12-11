# Direct code instead of an interpreted IR: the weather spike

Running log (2026-12-11). Question asked: the weather page (`examples/weather`, the
[framework-benchmarks](https://github.com/lissy93/framework-benchmarks) weather app) ships 18.6 KB gzip of
JavaScript for 366 lines of source, against 6 KB for VanJS. Finer build flags on the core removed only 0.7 KB
(§4). Would a different architecture close the gap? There are two of them: the build emits the page as plain DOM
code against a small runtime it can tree-shake, rather than a core that interprets an IR. Base `f4832e5`.
The compiler prototype of §7 and its tools are in `bench/direct`.

**Measured** marks a number from a run; **estimate** marks one derived from other numbers.

## 1. Was this tried before?

Partly. [runtime-size-speed.md](runtime-size-speed.md) §3 measured "bindings compiled to code instead of
interpreted IR" on Caley's mail page and dropped it: −7.6% min, +12.6% gzip, mount 40 → 90 ms. That experiment
kept the core and changed only how the bindings were encoded. On mail the page module is 60% of the bytes and the
core 10%, so the core was never the target there.

The spike here removes the core. On a small page the runtime is nearly everything: RealWorld home is 36.9 KB gzip,
of which the page module is 2.8 KB. The weather page is 18.6 KB, of which the page's own part is about 3 KB. On
pages like these the IR's encoding barely matters, and what the core carries for features the page does not use
matters a great deal. Neither the earlier experiment nor the flags in §4 reach that.

## 2. The spike

`variants/X` in the session's scratchpad (not committed): the same `index.html`, styles, helpers, actions and request middleware as the
sinter build. The sinter attributes are replaced by `data-b` markers, and `src/page.js` is written by hand as a
compiler would emit it, against `src/runtime/mini.js` (7.8 KB of source):

- `signal`, `effect` (ordered by creation, flushed in one microtask), `scope`/`dispose`/`onEnd`;
- bindings: `text`, `attr`, `cls`, `show`, `model`, `on`, `onKey` (key filters);
- `when(template, cond, render)` and `list(template, items, key, render)`, keyed, with no move for a row that is
  already in place;
- `configure({ request })` and the middleware chain, unchanged from sinter's contract;
- `resource({ when, src, call, select, then })` with `loading`, `error` and `loadedAt`, aborting on a new run;
- `persist(key, state)` with sinter's storage format (`sn:` + JSON).

The helpers, the actions (`locate(ctx)` with `ctx.signal`) and the middleware module are the same files the sinter
build uses. Only the module they import changes.

## 3. Results (measured)

Lighthouse as the benchmark runs it (mobile defaults: slow 4G, 150 ms RTT, 1.6 Mbps, 4× CPU; see
[weather-comparison.md](../../weather-comparison.md)), 5 runs each in one session, medians:

| Build | Score ×5 | FCP ms | LCP ms | JS raw | JS gzip | JS+CSS gzip |
| --- | --- | --- | --- | --- | --- | --- |
| sinter, `firstPaint: false` (B) | 100 | 1,203 | 1,504 | 64.2 KB* | 18.7 KB | 22.6 KB |
| sinter + finer core flags (S) | 100 | 1,203 | 1,505 | 44.3 KB | 18.0 KB | 21.9 KB |
| **direct code (X)** | **100** | **904** | **1,353** | **9.6 KB** | **4.3 KB** | **8.2 KB** |
| VanJS (published app) | 100 | 1,254 | 1,557 | – | – | 6.0 KB |

\* the benchmark's raw count includes CSS; JS alone is 46.1 KB.

Where X's 4.3 KB gzip goes: runtime 3.25 KB min, page 2.6 KB min, helpers 1.75, middleware 0.97, actions 0.29.

Correctness (measured): the benchmark's 22 Playwright tests pass on the first run with no retries. Screenshots of
London, Paris with a day expanded, and the error state match the sinter build pixel for pixel, apart from a button
hover state in the error shot.

Why first paint moved by 300 ms when the score did not: Lighthouse's simulation gives every request on the critical
path a share of the 1.6 Mbps link. The render-blocking stylesheet competes with the module script for bandwidth, so
14 KB less script lets the CSS arrive sooner. On a fast link the difference is a few milliseconds.

## 4. The flags spike, for comparison

Four more build flags on the core (early-script adoption, the wrapper layer, embed placeholders, import resolution):
JS gzip 18.69 → 18.00 KB, no Lighthouse change, sinter's suite 3712/3714 (both failures environmental). Not worth
its flags: everything the page does not use but the core still contains is spread too thinly for flags to remove.

## 5. What the spike does not have

The runtime covers what this page uses, and some of that only partly. A compiler would also need:

- refresh on Back/Forward and on focus, dedupe and the request cache, retries;
- the `SinterError` shape and codes, the URL safety checks on `src`;
- list diffing with minimal moves and the selection index;
- every other page feature: swaps, prefetch, early first paint, optimistic updates, view transitions, components,
  islands, embed, dev diagnostics. Each costs bytes only on pages that use it.

Estimate for this page with the first three items done: 12–15 KB raw, 5–6 KB gzip. That is a third of today's
bytes, close to VanJS.

## 6. The risk

The earlier experiment found that generated code compresses worse than an IR with repeated keys, and that V8 parses
and compiles a large generated module slowly on mount (40 → 90 ms). Both grow with the size of the page. A direct-code
back end could therefore win on small pages and lose on Caley. Only a compiler that emits real pages can show where the two cross:
see §7.

## 7. Compiler prototype

A second compiler back end turns each page's IR into plain DOM code. It matches sinter feature for feature on
RealWorld and Caley and saves 11–23% of first-load JavaScript. Mount time does not change measurably, so a full
migration is not worth it now. The code and its tools are in [bench/direct](../../../bench/direct/).

The numbers below are for the current build, measured from the repository. The git history of `bench/direct` has
the earlier stages.

### What it is

A Vite post-plugin (`plugin.mjs`) runs after sinter's own plugin, and a runtime (`rt.js`, with optional `rt-*.js`
modules) replaces sinter's core on the page.

- **Front end unchanged.** sinter's plugin still parses the pages, type-checks the expressions and builds the IR
  and `fns`. The post-plugin reads that page module and rewrites it.
- **No IR ships.** Each template and root becomes a table of bindings: an element path, a binder and its
  arguments. One small loop in the runtime walks the tables. Templates stay `<template>` elements in the HTML, so
  the page code carries no markup. Expressions used once are inlined into the table.
- **Reactivity in a proxy store.** Tracking is per object and key, so the IR's dependency lists, write lists and
  path tables go away. Effects flush in one microtask, outer before inner. A binding compares before it writes.
- **The early render is adopted, not redrawn.** The runtime binds what sinter's early script painted in place:
  branches, row lists and text nodes. On Caley the same nodes are removed during the load as under sinter.
- **sinter's own modules, unchanged:**
  - the features swap, prefetch, fields, cache, back, options, navigate and transition, which run on an
    adapter that imitates the core's internal `App`;
  - the request layer, config, env, URL, pages, token and form.
- **Rewritten to sinter's rules:**
  - actions (defaults, concurrency, `aria-busy`, disabled forms);
  - errors (`sn-error` with `{ error, element, resource }`);
  - optimistic undo and write-through;
  - history and typing (one commit per turn; a typing run pushes once, then replaces);
  - `versions` and server events (states, backoff, session probe, reload after a reconnect).
- **Loaded per page:**
  - server events, nested lists, paging, `versions` and typing into the URL, each only where a page uses it;
  - form serialization only where an action sends a form;
  - the bindings of closed dialogs, and templates only they use, in a separate chunk. It loads at the first
    pointer or key event, or when a dialog opens.

### Checks

| Check | Result |
| --- | --- |
| RealWorld e2e (official suite) | 140/140 |
| Caley text, 7 pages | the same as stock, on fresh demo data for both backends |
| Caley swaps and Backs | the same document, text and requests as stock at every step, no errors |
| Caley early render | the same nodes removed during the load as stock: everything adopted |
| Caley dialogs | every dialog opened, after a load and after a swap: the same text, elements and field values as stock |
| Caley history | a `then` after a click pushes, opening a mail pushes: the same history length as stock |
| Caley server events | a task made in another tab reloads the open page's data, as stock |
| Caley reconnect | backend restarted under an open page: the same requests as stock, only timings differ |
| Caley typing into search | first pause pushes, later typing replaces, Back clears it: as stock |

### Bytes (measured, first-load JS, gzip KB)

Caley's numbers leave out the OpenPGP library both mail pages load (128.8 KB). The closed-dialog chunks (7–11 KB per
Caley page: 1.5–9.1 KB) load later and are not counted. The later chunk makes the bundler regroup shared chunks,
which costs 0.5–0.8 KB of static imports a page; that is why tasks gains nothing from it.

| Page | sinter as shipped | direct | direct vs sinter |
| --- | --- | --- | --- |
| RealWorld home | 36.3 | 28.1 | −23% |
| RealWorld article | 58.6 | 52.2 | −11% |
| RealWorld editor | 31.5 | 24.9 | −21% |
| RealWorld login | 29.9 | 24.3 | −19% |
| RealWorld profile | 35.4 | 27.5 | −22% |
| RealWorld register | 29.9 | 24.3 | −19% |
| RealWorld settings | 30.6 | 24.7 | −19% |
| Caley calendar | 93.9 | 72.8 | −22% |
| Caley mail | 143.3 | 111.3 | −22% |
| Caley mail view | 107.3 | 85.6 | −20% |
| Caley tasks | 81.8 | 67.0 | −18% |
| Caley contacts | 61.9 | 48.2 | −22% |
| Caley search | 75.2 | 58.7 | −22% |
| Caley settings | 80.7 | 65.8 | −18% |

What saved bytes, measured on Caley mail and calendar unless noted:

| Change | Saving |
| --- | --- |
| Bindings as tables instead of a function per binding | mail −8.8, calendar −3.8 |
| Closed dialogs bound later | mail −6.3, calendar −2.5 |
| Optional parts loaded per page | 0.4–1.0 a page that skips them |
| Form serialization only where needed | RealWorld −0.2 a page |

What gave nothing:

- **Dropping markup the early render drew:** the page code carries none.
- **Skipping writes at mount:** every binding already compares before it writes.
- **One listener on the root:** about 0 KB, since each handler still needs its table row; event order and
  propagation would change.
- **Sharing a renderer with the early script:** 1 KB or less of overlap (estimated).
- **Dropping Vite's preload helper:** −0.1 KB; lazy chunks still need it for CSS.
- **Lazy token and links:** both run at mount (sign-in guard, the first navigation).
- **A finer split of the core:** on RealWorld only six small exports differ between pages; every Caley section uses
  all of them.

The shared chunk on RealWorld is about 15 KB gzip. The direct runtime is about 9 KB of it, and most of the rest is
sinter's own modules that every page needs: links, the request layer, swap, tokens, config, url.

### Mount time on Caley (measured)

4× CPU slowdown, a fresh browser context per load (cold cache), signed in to the demo backend, the two builds
interleaved, 6 runs, medians, measured before the closed-dialog chunk (a 4-run check after it: calendar 618 → 538,
mail 718 → 793, mail view 233 → 223). "Settled" is the time of the last DOM change within 5 s.

| Page | sinter, settled ms | direct, settled ms |
| --- | --- | --- |
| calendar | 565 | 544 |
| mail | 731 | 808 |
| mail view | 214 | 226 |
| tasks | 559 | 589 |
| contacts | 370 | 410 |
| search | 411 | 383 |
| settings | 324 | 340 |

Every difference is inside the run-to-run spread of 100–250 ms per page. The runtime's own work is about 90 ms of
calendar's load and 145 ms of mail's 1.7 s; the rest is app code (mail's parser), layout and network. §6's mount
risk (40 → 90 ms in the earlier experiment) did not show up.

### Still different from sinter

- The server-event connection is not handed over across a swap (each page connects anew).
- Not done: resources with `refresh`, `body` or `file:`; debounced or key-filtered actions; dev-build diagnostics.
  Neither app uses the first ones, and the build reports them.
- Risks not covered by the checks:
  - A dialog opened before its later chunk arrives is bound when the chunk arrives, so on a slow network it shows
    unbound content briefly. If the chunk fails to load, that dialog stays unbound until the next open retries.
  - The later chunk uses a virtual module and was tested only in builds, not on the dev server.
  - An object frozen after the store first read it still throws.
  - `$f.run` on an element that is not a form clicks it; sinter runs only its action.
  - The dialog checks cover rendering on open, not typing or submitting inside a dialog.

### Bugs the latest checks found

All fixed:

- Bindings inside a closed dialog failed when it first opened. No check opened a dialog until the dialog check was
  added.
- A `then` or `catch` after a click wrote `$url` as a replace instead of a push. The action now carries the event
  that started it, as sinter's does.
- Opening a mail replaced the history entry instead of adding one. A library's event inside the user's click did
  not count as the user's.
- A resource's `then` could not call `$f.run`.
- Frozen objects in the store threw on read.

### Verdict

Direct does everything RealWorld and Caley use, with sinter's early paint, swap and prefetch, and passes the same
checks as stock sinter. Against the shipped build:

- **Bytes:** 11–23% less first-load JavaScript.
- **Speed:** level. Caley's mount is within noise either way.
- **Cost:** direct reuses eight of sinter's feature modules through an adapter that imitates the core's internal
  `App`. A migration would have to make that a stated interface, or port the modules. Everything else the core
  decides (actions, write-through, history, typing, versions, server events) is a second implementation that has
  to track the first until the interpreter goes.

A saving of about a fifth of the bytes and nothing in time does not pay for rewriting the core's behaviour a second
time. Worth keeping:
- the generator, as proof that the IR can be compiled;
- the table-driven bindings, the adoption and the adapter, if direct is revisited;
- loading per page what only some pages need, which would help sinter's own core too.
