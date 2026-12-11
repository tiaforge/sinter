# Direct code instead of an interpreted IR: the weather spike

Running log (2026-12-11). Question asked: the weather page (`examples/weather`, the
[framework-benchmarks](https://github.com/lissy93/framework-benchmarks) weather app) ships 18.6 KB gzip of
JavaScript for 366 lines of source, against 6 KB for VanJS. Finer build flags on the core removed only 0.7 KB
(§4). Would a different architecture close the gap? There are two of them: the build emits the page as plain DOM
code against a small runtime it can tree-shake, rather than a core that interprets an IR. Base `f4832e5`.
Nothing here is committed: the spike lives in the session's scratchpad.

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

`variants/X` in the scratchpad: the same `index.html`, styles, helpers, actions and request middleware as the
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

### What it is

A second back end on the existing compiler, written as a Vite post-plugin (`direct/plugin.mjs`, 238 lines) and
its runtime (`direct/rt.js`, 903 lines, 19.5 KB min / 13.1 KB gzip of source before tree-shaking).

- **Front end unchanged.** sinter's plugin still parses the pages, type-checks the expressions and builds the IR
  and `fns`. The post-plugin reads that page module and rewrites it.
- **No IR ships.** Each root, template and binding becomes a statement: `text(el, f)`, `attr(…)`,
  `when(anchor, cond, a, b)`, `list(anchor, items, key, row)`, `action(el, 'click', S, {…})`, `resource($, name,
  {…})`, `sync(…)`. Templates become functions that clone `<template id="sn-t-N">`, look up their nodes by path and
  bind them. Only the `fns` the page uses are emitted.
- **Reactivity moved into a proxy store.** Tracking is per object and key, so the IR's dependency lists, write
  lists and path tables go away. Effects flush in one microtask, in creation order.
- **Reused unchanged from sinter's dist:** config, the request layer (middleware, APIs, tokens, timeouts, origin
  checks, `SinterError`), env, URL, pages, helpers, safe, token, form. Tree-shaking drops what a page does not use.
- **Not implemented:** `swap`, `prefetch`, adopting what the early script rendered (it is cleared and rendered
  again; the early script itself works unchanged, see the RealWorld Lighthouse section),
  view transitions, dev diagnostics. The plugin reports each feature it drops per page.

### Correctness (measured)

| App | Suite | sinter | direct |
| --- | --- | --- | --- |
| weather | benchmark's Playwright tests | 22/22 | 22/22 |
| RealWorld | official e2e suite | 140/140 | 135/140 |
| Caley | 7 pages loaded signed in; visible text compared | – | 0 errors; identical text on all 7 |

The five RealWorld failures are exactly the ones stock sinter has with `swap: false` (measured: the tag filter and
the four settings tests read the page after a navigation). They are the missing swap, not the code generator.

Bugs the suites found in the prototype, each fixed:

- template nodes were looked up after an earlier anchor had already rendered into the clone (paths shifted);
- the sign-in guard did not re-check after a 401 cleared the token;
- a DELETE's write-through removed the row by identity; it now removes it by the resource's key;
- bindings wrote values the server had already rendered (extra style and layout work at mount, below).

### Bytes (measured, first-load JS, raw / gzip -9 KB)

Weather: sinter 46.1 / 18.8; the generated page 20.1 / 8.2 with sinter's request layer, 13.9 / 5.7 with the mini
runtime's own (the hand-written spike X: 9.6 / 4.3).

RealWorld (sinter as the example ships it: early paint and swap; the same with only `firstPaint: false`; direct,
which has neither):

| Page | sinter | sinter, `firstPaint: false` | direct |
| --- | --- | --- | --- |
| home | 88.1 / 36.3 | 75.4 / 31.2 | **35.5 / 14.2** |
| article | 153.1 / 58.6 | 144.8 / 54.7 | **108.3 / 39.3** |
| editor | 74.1 / 31.5 | 65.4 / 27.4 | **31.0 / 12.6** |
| login | 70.2 / 29.9 | 62.1 / 26.0 | **29.3 / 12.1** |
| profile | 84.7 / 35.4 | 75.4 / 31.0 | **35.7 / 14.3** |
| settings | 71.8 / 30.6 | 63.3 / 26.5 | **30.1 / 12.3** |

The shared runtime chunk is 26–27.5 KB raw / 10.8–11.5 KB gzip, against sinter's 58.6–65.5 KB raw / 24.5–28.0 KB
with `firstPaint: false`. The article is large in all three because of the Markdown renderer.

Caley (stock build, the same with `firstPaint: false`, direct):

| Page | sinter | sinter, no early paint | direct | direct vs no early paint |
| --- | --- | --- | --- | --- |
| calendar | 268.9 / 93.9 | 253.3 / 87.2 | **177.4 / 61.6** | −29% |
| mail | 479.8 / 143.3 | 455.3 / 134.5 | **346.6 / 106.6** | −21% |
| mail view | 322.0 / 107.4 | 311.5 / 102.6 | **246.3 / 81.1** | −21% |
| tasks | 225.1 / 81.8 | 210.4 / 75.6 | **122.5 / 44.2** | −42% |
| contacts | 161.6 / 61.9 | 149.0 / 56.4 | **62.8 / 24.8** | −56% |
| search | 201.4 / 75.2 | 185.3 / 68.0 | **122.8 / 45.2** | −34% |
| settings | 224.7 / 80.7 | 215.3 / 76.2 | **137.6 / 49.1** | −36% |

The page modules alone shrink 8–17% gzip (Caley mail 38.6 → 33.5 KB, calendar 17.1 → 14.6 KB). So §6's fear that
generated code compresses worse than the IR did not come true: the IR's dependency and path tables go with it.
Most of the saving is the runtime, as on the weather page.

### Mount time on Caley (measured)

4× CPU slowdown, a fresh browser context per load (cold cache), signed in to the demo backend, three builds
interleaved, 5 runs, medians. "Settled" is the time of the last DOM change within 5 s; script is Chrome's
`ScriptDuration` over the whole load.

First pass, all 7 pages:

| Page | script ms (sinter / no early paint / direct) | settled ms (sinter / no early paint / direct) |
| --- | --- | --- |
| tasks | 146 / 48 / **29** | 663 / 641 / **462** |
| contacts | 127 / 38 / **22** | 587 / **329** / 354 |
| search | 182 / **96** / 99 | 599 / **399** / 445 |
| settings | 72 / 44 / **26** | 372 / **357** / 420 |
| calendar | 185 / **87** / 111 | 582 / **501** / 734 |
| mail | 1382 / **1077** / 1124 | 888 / **858** / 1197 |
| mail view | 1044 / **980** / 1171 | 244 / **226** / 235 |

Calendar and mail settled later under direct in every run. The mutation timeline showed why: at mount, direct wrote
every binding even where the server-rendered value was already in the DOM (calendar: one extra batch of 31
mutations, layout and style 339 ms against 197). With writes skipped when the value is unchanged (sinter does the
same), second pass:

| Page | script ms (sinter / no early paint / direct) | settled ms (sinter / no early paint / direct) |
| --- | --- | --- |
| calendar | 133 / 81 / 122 | **481** / 621 / 572 |
| mail | 1306 / 1131 / 1235 | **1020** / 1385 / 1403 |
| settings | 44 / 31 / **19** | 299 / 284 / **259** |

What this says:

- On Caley's simple pages direct runs a third to a half of the script time of sinter without early paint.
- On the heavy pages, mount time is mostly the app's own code. Mail runs about 1.1–1.3 s of script in every build
  (its parser and temper). Direct neither wins nor loses there.
- §6's mount risk (40 → 90 ms in the earlier experiment) did not show up: direct's script time is within noise of
  sinter's on calendar and mail, and below it elsewhere.
- Stock sinter's early first paint still settles calendar and mail first. Direct has no early paint yet.
- Run-to-run noise is about as large as the differences on mail (655–1572 ms within one build), so these medians
  rank the builds only where the gap is wide.
- Direct does not refetch events, calendars and accounts after the server-event stream connects; sinter does. That
  makes fewer requests under direct and is a behaviour difference, not a saving.

Third pass, with sinter's early script in front of direct (`firstPaint` on, everything else as stock; the early
script paints Caley's embedded data, and direct then clears and re-renders it):

| Page | script ms (sinter / direct / direct + early) | settled ms (sinter / direct / direct + early) | LCP ms (sinter / direct / direct + early) |
| --- | --- | --- | --- |
| calendar | 161 / **83** / 192 | **539** / 629 / 600 | **596** / 612 / 740 |
| mail | 1058 / 1078 / **987** | **838** / 1071 / 1229 | **1008** / 1248 / 1160 |
| tasks | 135 / **28** / 110 | 629 / **515** / 594 | 620 / **560** / 596 |
| contacts | 112 / **23** / 83 | 463 / **339** / 375 | **372** / 492 / 444 |
| search | 131 / **110** / 138 | **463** / 478 / 532 | 348 / **308** / 424 |
| settings | 55 / **20** / 44 | **342** / 371 / 377 | **468** / 488 / 508 |
| mail view | **984** / 1077 / 1072 | 306 / 291 / **247** | 344 / 316 / **276** |

All loads: 0 errors and identical text. Where the early script paints real content, clearing and re-rendering it
costs what the early paint gained, and more. Mail settles about 400 ms after sinter in every run, and calendar's LCP
moves later because the re-render is a new LCP candidate. So the early script helps direct only where it paints
little (RealWorld) until direct adopts what it painted: binds the early nodes in place instead of replacing them,
as sinter's runtime does (`EARLY`/`EARLY_ROWS` on the start comments, `Symbol.for`, readable from any bundle).

### RealWorld Lighthouse (measured)

Lighthouse 12 as the framework benchmark runs it (mobile: 150 ms RTT, 1.6 Mbps, 4× CPU), local API, 5 runs, medians:

| Build | home score | home FCP / LCP ms | home CLS | article score | article FCP / LCP ms |
| --- | --- | --- | --- | --- | --- |
| sinter (early paint, swap) | 99 | 1353 / 1956 | 0 | 99 | 1428 / 1981 |
| sinter, `swap: false` | 99 | 1397 / 1815 | 0 | 99 | 1355 / 1954 |
| sinter, `firstPaint: false` | 91 | 1357 / 2378 | 0.154 | 97 | 1559 / 2509 |
| direct (no early paint) | 92 | 1358 / 2232 | 0.155 | 98 | 1354 / 2317 |

Against sinter with the same features off, direct is ahead: LCP 150–190 ms sooner, one or two points more. Both
lose to the early-paint build, even with no embedded data. With `firstPaint` on, sinter also writes the
`preconnect` to the API and `<link rel=preload as=fetch>` for the requests fixed at build time, and the layout
shift on home goes away.

**Direct with the early script.** The early script is a separate file the page module does not import, so it
works unchanged in front of direct code. What direct had to learn (three changes to `rt.js`):

- a root anchor drops what the early script rendered between its comments before rendering it itself. sinter's
  runtime does the same with anything it does not adopt; direct adopts nothing yet;
- finding an anchor's end comment counts the anchors nested in that early content;
- a `<template data-sn-text>` takes the early script's text node, or replaces the empty comment that holds its place.

Without these, the e2e suite fell to 117/140 (banners, loading states and texts twice). With them:

| Build | e2e | first-load JS gzip | home score | home FCP / LCP ms | article score | article FCP / LCP ms |
| --- | --- | --- | --- | --- | --- | --- |
| sinter as shipped | 140/140 | 29.9–36.3 KB | 99 | 1353 / 1956 | 99 | 1428 / 1981 |
| **direct + early script** | **135/140** | **15.9–19.2 KB** | **99** (two runs 100) | **1201 / 1804** | **99** | **1352 / 1953** |

The five failures are again the missing swap. Direct with the early script is ahead of the shipped build on every
number Lighthouse reports, at half the JavaScript. The head scripts are sinter's own and unchanged
(3.8–5.2 KB gzip); the rest is 12–14 KB.

Not adopting has a cost where the early script paints real content from embedded data: that content is removed and
rendered again, which costs DOM work and can count as a new LCP candidate. RealWorld without embedded data paints
little early, so it does not show there. Caley, which embeds its data, is measured above (third pass): there it does show.

### Adopting the early render (measured)

Direct now takes over what the early script painted instead of clearing it, the way sinter's runtime does: a
branch's nodes when the early script chose the same branch (`Symbol.for('sinter.early')` on the start comment), a
list's rows when it rendered as many as there are items (`Symbol.for('sinter.early.rows')`), and the text nodes
behind `<template data-sn-text>`. A template's creation function then walks the adopted nodes instead of cloning.
On Caley every early branch and row list was adopted and none cut (contacts: 122 branches, 20 row lists), and the
same number of element nodes is removed during the load as under stock sinter, page by page. RealWorld e2e: 135/140,
the five failures still the missing swap.

### Swap and prefetch

Both are sinter's own modules, unchanged. Direct gives them what they use of the core: the swap finds the page's app
through `instance(document)` (the plugin points `swap-run.js`'s import of the core at the direct runtime), and the
page registers its `boot` as sinter's page modules do (`Symbol.for('sinter.pages')`), so the swap can import the next
page without running it. The direct runtime's side is an adapter object (`root`, `env`, `ext`, `addCleanup`,
`afterFlush`, `ir.resources`, `resource(name)`, `req`, `destroy`). Prefetched data is read at the first load the way
the core reads it (shown, `loadedAt` null, then revalidated).

One fix came out of Caley: its mail page calls `navigate()` to its own URL with other query parameters while
loading, and with swap on each call became a full swap (mail settled about 300 ms after stock in every run). A
navigation that changes only `$url` parameters the page reads is now a same-document history change, as in sinter.

RealWorld e2e: **140/140**. Caley: a walk through all six sections by the navigation, then three Backs, gives the same
document at every step, the same text and no errors, under stock and direct.

### Parity

After swap and prefetch, the build reported these sinter features as missing in direct: RealWorld `cache`, `fields`,
`transition`; Caley `sse`, `cache`/`back`, `versions`, `options`, `navigate`, `typing`, `nested`. All are done now;
both apps build with every feature supported. Three ways:

- **sinter's module, unchanged, installed on the adapter:** `options`, `navigate`, `transition` (they need only the
  navigation chain, the root, the env and cleanup), `fields` (direct calls its `sent()` hook when an action sends and
  passes the failure to what it returns; the form's state is found through the core's `STATE` symbol, which the
  direct runtime exports), `cache` and `back` (direct calls `read`, `loaded` and `cleared` where the core's loader
  does, and gives each resource `base()` and `subscribe()`; the page's resource definitions now carry `select`,
  `total`, `cache` and the pager mode they read).
- **Rewritten natively, to sinter's rules:**
  - Actions: native defaults prevented only for a submit, a link and a form's button; `block`, `latest` and
    queueing per element; `aria-busy`; a blocking form's controls disabled while it sends; nothing of `then`,
    `catch` or write-through after the page is gone (a swap).
  - Errors: the `sn-error` event carries `{ error, element, resource }` and is cancelable, then `onError`. Direct
    used to send the error itself as the detail, so RealWorld's layout handler, which reads `$event.detail.error`,
    got nothing. A resource whose load fails now reports through it too, once per failing streak.
  - Optimistic changes: every write the optimistic expression makes is undone on failure, not only `merge()`s.
  - Write-through: all of sinter's rules. A PUT or PATCH body goes into the item it describes; a POST to a keyed
    list's own URL upserts into it, or reloads it; a DELETE removes the row only when the URL is the row's. Direct had
    prepended every POST result to any keyed list of the schema. Nested lists (`comments>replies`) for write-through,
    `merge`, `remove` and `upsert`: before, `upsert` into a nested list did nothing and `remove` from one emptied the
    resource.
  - History (location and typing): a turn's `$url` writes commit once, after the effects ran, as the strongest kind
    asked. Typing commits at a 250 ms pause (the run's first commit pushes, later ones replace), a number field's
    burst pushes once, and a typed field's `change` commits at once. Resources that typing changed load at the pause.
    Direct had pushed or replaced at every write, and pushed for an explicit replace.
  - `versions`: a reload whose `ETag` or `Last-Modified` matches the shown data's, with the data unchanged since,
    stores nothing and still runs `then`.
  - Server events: the `connecting`/`open`/`retrying` states (direct had its own names); backoff from 1 s with
    jitter, reset after 10 s open; the session probe before each reconnect; what the stream feeds reloaded after a
    reconnect (quietly at the first open); closed for the back/forward cache and reopened on `pageshow`; a dead
    connection found by the heartbeat, and a reconnect when the network is back; `configure({ transport })`;
    `merge` and `remove` keyed by the payload; `then` only when the change applied.
- **Still different:** the server-event connection is not handed over across a swap (each page connects anew); a
  `then` or `catch` that follows a user's click writes `$url` as a replace, not a push (direct reads the user event
  from `window.event`, which an awaited response has lost); resources with `refresh`, `body` or `file:`, debounced or
  key-filtered actions, and dev builds' diagnostics are not done (neither app uses the first ones; the build reports
  them).

Checks after parity:

| | Result |
| --- | --- |
| RealWorld e2e | 140/140, three runs during the work and one on the final runtime |
| Caley text, 7 pages | the same as stock (mail differs only in demo timestamps: each backend has its own data) |
| Caley swaps and Backs | the same as stock at every step, no errors |
| Caley early render | the same nodes removed during the load as stock, page by page |
| Caley server events | a task made in another tab reloads the open tasks page's data (2 requests), as stock |
| Caley reconnect | the backend restarted under an open page: session probe with backoff, stream reopened, its data reloaded; the same requests as stock |

**Bytes after parity** (first-load JS gzip KB; Caley without the OpenPGP library both mail pages load, 128.8 KB,
as in the table above):

| Page | sinter as shipped | direct before parity (no early paint, no swap) | **direct now** (early paint, swap, prefetch, all features) | now vs shipped |
| --- | --- | --- | --- | --- |
| RealWorld home | 36.3 | 14.2 | **28.8** | −21% |
| RealWorld article | 58.6 | 39.3 | **53.7** | −8% |
| RealWorld login | 29.9 | 12.1 | **25.4** | −15% |
| RealWorld settings | 30.6 | 12.3 | **25.8** | −16% |
| Caley calendar | 93.9 | 61.6 | **79.5** | −15% |
| Caley mail | 143.3 | 106.6 | **125.9** | −12% |
| Caley mail view | 107.3 | 81.1 | **95.6** | −11% |
| Caley tasks | 81.8 | 44.2 | **69.4** | −15% |
| Caley contacts | 61.9 | 24.8 | **50.8** | −18% |
| Caley search | 75.2 | 45.2 | **63.0** | −16% |
| Caley settings | 80.7 | 49.1 | **69.7** | −14% |

Most of the earlier saving was features direct did not have. Against what it now does, the same as the shipped
build, it saves 4–7.5 KB gzip on RealWorld and 11–15 KB on Caley: 8–21%. Parity itself cost RealWorld 4–5 KB (the
reused `transition` 1.1 KB and `fields` 1.0 KB as their own chunks, `cache`, and the bigger direct runtime). The
direct runtime is one module, so a page pays for every action, history and write-through rule whether it uses
them or not; splitting it as sinter's features are split would take some of that back.

### Mount time on Caley after adoption and parity (measured)

As above (4× CPU, cold context, interleaved, 5 runs, medians), sinter as shipped against direct with the early
script, three passes:

| Page | settled ms: adoption / adoption + swap / parity (sinter → direct) | LCP ms at parity (sinter → direct) | script ms at parity (sinter → direct) |
| --- | --- | --- | --- |
| calendar | 677 → 568 / 604 → 684 / 556 → 565 | 612 → 628 | 159 → 161 |
| mail | 949 → 1231 / 801 → 880 / 937 → 918 | 1124 → 1048 | 1077 → 1163 |
| tasks | 583 → 584 / 643 → 557 / 547 → 594 | 544 → 600 | 128 → 123 |
| contacts | 514 → 367 / 512 → 430 / 437 → 406 | 360 → 324 | 93 → 92 |
| search | 582 → 457 / 452 → 440 / 519 → 435 | 332 → 296 | 163 → 120 |
| settings | 386 → 342 / 365 → 327 / 297 → 319 | 388 → 408 | 46 → 49 |
| mail view | 279 → 242 / 244 → 250 / 269 → 235 | 292 → 268 | 905 → 834 |

Every load: 0 errors, identical text. The first pass still had mail's self-navigations swapping (fixed in the
second). The second overlapped with two builds on the same machine. The spread within one build and page is as large
as any difference here (stock calendar 424–1052 ms in the second pass, 457–685 in the third). At parity the two are
level: direct is ahead on four pages and behind on three, by less than that spread, and its script time, which was a
third to a half of sinter's before the early script and the missing features came in, is now the same. Mount time
neither argues for direct nor against it.

### Verdict

Direct now does everything RealWorld and Caley use, with sinter's early paint, swap and prefetch, and passes
every check stock sinter passes. Against the shipped build:

- **Bytes:** 8–21% less first-load JavaScript (RealWorld 4–7.5 KB gzip, Caley 11–15 KB). Real, but most of the
  halving measured first was features direct did not have yet.
- **Speed:** level. Caley's mount, settle and LCP are within noise either way. RealWorld's Lighthouse with the
  early script, swap and prefetch was 99 with FCP 1242 / LCP 1803 ms against 1353 / 1956 (measured before the
  last parity work, not repeated after).
- **Correctness:** the same suites pass. The gaps left are listed under Parity; none shows in these two apps.
- **Cost:** parity came cheap because direct reuses eight of sinter's modules unchanged (swap, prefetch, fields,
  cache, back, options, navigate, transition) through an adapter that imitates the core's internal `App`: its
  `env`, `ext`, the navigation chain, `afterFlush`, `resource(name)`, `STATE`. A migration would have to make that
  surface a stated interface, or port the modules. Everything else that sinter's core decides (actions,
  write-through, history, typing, versions, server events) is a second implementation in the direct runtime,
  which has to track the first until the interpreter goes.

Is it a clear winner that makes a full migration worthwhile? **No.** At equal features it saves a tenth to a fifth
of the first-load bytes and nothing measurable in time, while the migration means rewriting the core's behaviour a
second time and turning internals into a contract. The parts worth keeping: the generator as a proof that the IR can
be compiled, the adoption and adapter design if direct is revisited, and the byte breakdown. It points at where the
remaining bytes are: the shared runtime chunk, which direct also had to grow back. A page that pays only for the
action, history and write-through rules it uses would help either design, and is the cheaper experiment, tried below.

### Per-page runtime split (measured)

The direct runtime was one module, and pages share it through one chunk, which holds everything any page of the
app uses. Five optional parts now live in their own modules, and the plugin imports each only into pages whose IR
needs it:

| Module | A page imports it when | Pages that use it |
| --- | --- | --- |
| `rt-pager.js` | a resource is paginated | RealWorld home, profile; Caley mail |
| `rt-typing.js` | a text field is bound to `$url` (a typed write) | Caley mail |
| `rt-nested.js` | write-through or a handler names a nested list | Caley settings |
| `rt-versions.js` | the page loads sinter's versions module | every Caley section |
| `rt-sse.js` | the page has a stream | every Caley section |

The core reaches them through a hooks object they fill in, or through options the generated code passes.

First-load JS, gzip KB:

| Page | Before the split | After | Change |
| --- | --- | --- | --- |
| RealWorld home | 28.8 | 28.6 | −0.2 (loads the pager) |
| RealWorld article | 53.7 | 52.7 | −1.0 |
| RealWorld editor | 26.1 | 25.1 | −1.0 |
| RealWorld login | 25.4 | 24.4 | −1.0 |
| RealWorld profile | 28.2 | 28.0 | −0.2 (loads the pager) |
| RealWorld settings | 25.8 | 24.8 | −1.0 |
| Caley calendar | 79.5 | 79.1 | −0.4 |
| Caley mail | 125.9 | 126.5 | +0.6 (pager and typing) |
| Caley mail view | 95.6 | 95.2 | −0.4 |
| Caley tasks | 69.4 | 69.0 | −0.4 |
| Caley contacts | 50.8 | 50.4 | −0.4 |
| Caley search | 63.0 | 62.6 | −0.4 |
| Caley settings | 69.7 | 70.1 | +0.4 (nested lists) |

Checks: RealWorld e2e 140/140 (twice). On Caley, text, swaps, the early render and server events match stock. Typing
into mail's search also matches stock: the first pause pushes one entry, later typing replaces it, one request per
pause, and Back clears the search. One bug came up and was fixed: a `call` resource took `false` for its versions
helper and threw.

A page that skips a part saves 0.4–1 KB (1–4%). A page that uses a part pays 0.4–0.6 KB more than before, the cost
of a separate chunk. A finer split of the core would not change this: on RealWorld only six small exports are used
by some pages and not others (`component`, `model`, `signedIn`, three formatters); on Caley every section uses all
of them. In the shared chunk the direct runtime is about 8.7 KB gzip measured alone; most of the rest is sinter's
own modules that every page needs (links, the request layer, swap, tokens, config, url, form).

So per-page loading recovers about 1 KB at best on these two apps. That is not enough to change the verdict:
direct saves 10–21% of first-load bytes against the shipped build, with the same features and mount time. The
pattern itself is cheap and kept: optional parts as modules the plugin adds per page. It pays off most on apps
whose pages differ more than these.
