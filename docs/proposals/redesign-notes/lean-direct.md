# A third of the JavaScript: compiled pages, one renderer, pay per use

Redesign note (2026-12-11). Question: how could sinter ship drastically less JavaScript without server rendering,
given that Solid ships less than half of sinter's bytes for the same apps? Should the direct back end
(`bench/direct` on `claude/tender-sagan-2yomjr`, write-up in its `direct-code.md`) become the only one? There are
no users to keep compatible, so a rewrite is allowed if the numbers justify it.

**Measured** marks a number from a run here; **estimate** marks one derived from other numbers. Base: main `f4832e5`;
direct at `e1036a1` (verified-2). Bytes are first-load JS, gzip -9, each file on its own (`bench/bytes/attr.mjs`).

## 1. Answer

- **Yes, Solid ships a third to a half of sinter's bytes for the same apps.** On the weather benchmark, Solid's JS is
  9.3 KB (9,261 B: its runtime ≈3.9 and the app ≈5.3) and sinter's 18.7 KB. On RealWorld, Solid's client-side app
  loads 11.0 KB on the home page and sinter 36.3 KB. Both measured; an earlier weather figure of ≈5 KB for Solid
  subtracted a stylesheet the benchmark never counted (§8z).
- **The gap is in how sinter is built, not in what it does.** Code generated for the weather page against a small
  runtime was 5.7 KB, and the same page written by hand 4.3 KB (both measured by the benchmark session).
- **Direct alone cannot close the gap.** The interpreter it replaces is about a third of a page's bytes. Direct at
  parity saves 11–23%, which is too little to justify a rewrite, as the benchmark session concluded.
- **A rewrite can close the gap if direct is the base and four other things change with it** (§4). The budget is
  about 10 KB for RealWorld's home page and 5 KB for the weather page (estimates), level with Solid on RealWorld and
  below it on weather.
- **The byte goal, restated: about a third less JavaScript than main on the weather page.** Reached and passed: 9.7
  KB against main's 18.7 (−48%) with a blocking head, 10.1 KB (−46%) with `head: 'async'` (§8z).
- **Recommendation: go all in, but as a budgeted rewrite with a gate early on, not as a port of today's runtime**
  (§6, §7).

## 2. Where the bytes are (measured)

RealWorld home, first-load JS by source (KB gzip):

| cost centre | shipped | direct (parity) | direct, no swap/prefetch/early script |
| --- | ---: | ---: | ---: |
| renderer and its rules: the interpreter (`app`, `store`) / direct's `rt.js` | 12.5 | 8.5 | 8.6 |
| head scripts: a second renderer for the first paint (`sinter-head`, `<page>-head`) | 5.2 | 5.2 | 0.3 |
| navigation: links, swap, prefetch, transition, Back cache (`cache`, `back`) | 5.0 | 5.0 | 3.0 |
| data features: pager, token, write-through, location, query-links, signed-in | 4.4 | 1.6 | 1.5 |
| request layer and its support: request, config, env, url, security, helpers, pages, handoff, form | 3.6 | 3.5 | 3.3 |
| the app: page code, components, config, helpers | 3.5 | 2.5 | 2.3 |
| bundler glue (code in shared chunks no source map covers) | 1.9 | 1.8 | 0.1 |
| **total** (with items under 0.05 KB) | **36.3** | **28.1** | **19.4** |

Where direct's `rt.js` goes on that page (`bench/bytes/sections.mjs`): render core (effects, store, bindings,
branches and lists, finding nodes) 3.2 KB; actions 1.7; resources over sinter's request layer 1.6; `$url`, history
and the sign-in guard 1.0; nested lists 0.5; components and the rest 0.6.

Weather page (one page, `firstPaint: false`): shipped 18.7 KB, of which the interpreter is 10.4; direct 11.9 KB, of
which `rt.js` is 6.5. The page's own code (generated page code, helpers, config, actions) is 2.9 KB in direct.

## 3. Solid, side by side (measured)

| app | sinter shipped | direct (parity) | Solid |
| --- | ---: | ---: | ---: |
| weather, JS | 18.7 | 11.9 | 9.3 (9,261 B: runtime ≈3.9 + app ≈5.3; §8z) |
| RealWorld home, JS | 36.3 | 28.1 | 11.0 (solid-realworld.netlify.app: `index.js` 8.9 + `Home` 0.9 + `ArticleList` 1.2) |

Solid does not do all that sinter does. Its RealWorld is a client-rendered SPA: an empty root until the script runs,
no early paint, no prefetch or view transitions. It also fails the official e2e suite
([realworld-comparison.md](../../realworld-comparison.md)), while sinter passes 140 of 140 with Lighthouse 100. None of
those features costs 25 KB, though. The gap comes from three ways sinter is built:

1. **An interpreter carries every rule for every page.** The core holds the rules of every action, write-through,
   history and pagination mode, whether the page uses them or not. Build flags (`core-parts`) removed only what
   could be cut whole; the benchmark session's finer flags on the weather page saved 0.7 KB.
2. **Two renderers.** The head script paints the first frame, then the module renders the page again and adopts
   what was painted. The URL, request and DOM-writing code ships twice, and the head script is 5.2 KB.
3. **Client-side navigation and a general request layer on every page.** Swap, prefetch, transitions and the Back
   cache are 5 KB on the home page. Middleware, retries, timeouts, origin checks, error shapes and API resolution
   ship whole wherever a page fetches anything.

## 4. The redesign

Direct removes cause 1 for the renderer only. Its parity port kept 2 and 3 by reusing sinter's modules through an
adapter, which is why it stopped at 28.1 KB. The redesign changes all three:

1. **Compile pages to code (direct), with no IR at run time.** Each page imports only the runtime functions it
   calls, and the compiler emits each behaviour specialized to its use: which resources a write updates, the pager
   mode, the history kind of each `$url` write, the request of each resource. Removes the interpreter, the core
   flags and the generic rules. Proven by the direct port: same suites passing, mount time level, page modules 8–17%
   smaller than the IR they replace.
2. **One renderer: the page's code is its head script.** The generated page code and the render runtime load as
   classic scripts in the head and render each root as the parser passes it. This is sinter's current early-script
   method (spec, "The early script renders as the parser goes"), with the full renderer in place of a subset, and the
   same code stays mounted as the live page. This removes the second renderer, adoption (`EARLY`, `EARLY_ROWS`), the
   handoff of early requests, the compiler's early-eligibility analysis (`early-parts`, `early-render`, `first-paint`)
   and the 5 KB head bundle. A page that gains nothing from an early paint, such as the weather page, loads the same
   code `async` instead: this is a build choice, not a second code path. The spec explains why a render-blocking
   module was dropped (Chromium painted the unrendered page on 61–90% of loads), so this has to be the parse-time
   classic script, not a module.
3. **Load code for interactions after the first render.** Actions, forms, write-through, optimistic changes,
   server events and swap move to a chunk imported once the page has rendered, preloaded when idle. Clicks that come
   earlier wait for it. The head script then holds only rendering and loading.
4. **Platform navigation by default.** Full page loads with speculation rules (already emitted) and cross-document
   view transitions (`@view-transition`, CSS only), plus the bfcache. This ships no JavaScript. Swap becomes an
   opt-in lazy module, loaded on the first navigation, for apps that need state to survive one: Caley's
   server-event stream, and RealWorld's SPA-mode e2e tests, which read `localStorage` right after the URL changes
   and fail when the document is replaced (5 of 140).
5. **A small request core, extended per use.** About 1 KB for fetch, JSON, the token header, aborts, middleware and
   the error shape. Retries, refresh, dedupe, versions and the Back cache are emitted only for the resources that
   ask for them.

## 5. Budget (estimate)

RealWorld home, KB gzip:

| part | direct, no swap/early (measured) | target |
| --- | ---: | ---: |
| render core | 3.2 | 2.5 (no early adoption, no anchor counting) |
| behaviour rules (actions, resources, `$url`, nested) | 5.4 | 2.5–3 (specialized; nested not used here) |
| pager | 0.6 | 0.5 |
| request layer, token, config, env, url, form | 4.2 | 1.5 |
| navigation leftovers (links, transition, Back cache, head hold) | 3.3 | 0 |
| the app and glue | 2.4 | 2.4 |
| **first load** | **19.4** | **≈10** (Solid: 11.0) |
| on the critical path (in the head) | – | ≈7–8 (the rest is the interaction chunk) |

Weather: ≈5 KB (generated code against a mini runtime measured 5.7, by hand 4.3; Solid 9.3).

Caley gains less in proportion, because its own code and libraries are most of its bytes. Direct-opt is already
72.8 KB against 93.9 shipped on calendar. A lean back end takes the runtime part further, but not the app's code.

## 6. Going all in: the trade

For:

- **It closes the gap to Solid.** Each of §4's changes is worth 3–8 KB on the home page, and §4.1–4.3 only work with
  generated code: an interpreter cannot run in the head (its core alone is 16 KB), and it cannot specialize rules or
  split off interaction code per page.
- **Less to maintain, not more.** The runtime (`app.ts` 2,094 lines plus about 40 feature modules), the early
  script (`early.ts`), the early analysis in the compiler and the core flags are replaced by one generator and a small
  runtime. Build-time prerendering could run the generated code against a DOM shim instead of evaluating the IR again
  in `prerender.ts`.
- **No second implementation to keep in step.** That was the benchmark session's main argument against direct.
  Without users, the interpreter is deleted when the new back end passes, not kept beside it.
- **The behaviour is already specified as tests.** About 1,100 behaviour tests drive pages through
  `@tiaforge-ui/sinter/testing` (`render()`), not through the interpreter's internals. Once that harness mounts
  generated code, they become the parity check, alongside RealWorld's 140 e2e tests and the benchmark session's Caley
  checks.
- **The front end stays.** Parsing, expansion, type checking and diagnostics are unchanged. The direct generator
  (`plugin.mjs`, 276 lines) already turns their output into running pages for three apps.

Against:

- **It is a rewrite of the runtime's behaviour.** Action queueing, write-through rules, history and typing commits,
  and server-event reconnection all have to be rebuilt specialized and match the tests. The benchmark session found
  bugs at each round of checks (history kinds, frozen objects, `$f.run`).
- **Platform navigation has gaps.** Cross-document view transitions are not in every browser, and speculation
  rules are Chromium only. Elsewhere a navigation is a plain page load, which is fast now that the cached script is
  small. Apps that need state to survive a navigation opt into swap.
- **The head script gets bigger.** About 7–8 KB parser-blocking instead of 5.2 KB, though the 28 KB module behind it
  goes away. This must be measured (gate 0): on Lighthouse's slow 4G, the weather page's two head scripts cost
  160 ms of first paint.
- **Speed is level, not better, apart from bytes.** Mount and settle times were level in the direct port. What
  improves is time spent downloading: the weather spike's first paint moved from 1,203 to 904 ms on Lighthouse
  mobile, because the stylesheet arrives sooner.

What not to do: SSR or resumability (excluded, and resumability needs SSR); sharing code between the head script and
the core (about 1 KB, measured by the size session, made moot by §4.2); property renaming in the interpreter (about
1 KB); delegated listeners (about 0, measured by the benchmark session); more parity-port optimisation (the measured
ceiling is 11–23%).

## 7. Plan, with a gate

- **Gate 0, the decision point.** A lean runtime and generator, written fresh rather than grown from `rt.js`, for
  the weather page and RealWorld's home, login and article: one renderer in the head, the interaction chunk,
  platform navigation, the small request core. Pass if:
  - weather ≤ 6 KB, 22 of 22 tests passing, Lighthouse 100;
  - RealWorld home ≤ 13 KB, its e2e passing apart from the swap-only tests, CLS 0, Lighthouse level with shipped or
    better.

  **Kill criterion:** if RealWorld home cannot get under about 18 KB with its first paint intact, stop, and take the
  cheap wins in the current design instead (platform navigation by default, about −5 KB).
- **Gate 1.** The testing harness mounts generated code. The behaviour tests run against it, and failures are fixed
  or the behaviour is dropped on purpose. RealWorld 140/140 with swap on, all pages.
- **Gate 2.** Caley: server events, typing, nested lists, versions and dialogs, using the benchmark session's
  checks. Then delete the interpreter, `early.ts`, the early analysis and `core-parts`, and update the docs.

## 8. Gate 0: result (2026-12-11)

**Verdict: go.** RealWorld passes with margin, and the kill criterion (about 18 KB) is far off. Weather passes on
tests and Lighthouse but misses its size target: 7.4 KB, not 6. The prototype is in `bench/lean` (README there).

| | shipped | lean | target |
| --- | ---: | ---: | ---: |
| RealWorld home, first-load JS (KB gzip, 1 KB = 1000 B as above) | 36.3 | **12.4** | ≤ 13 |
| RealWorld login, register, settings, editor | login 29.9 | 9.0–9.7 | – |
| RealWorld profile | – | 12.3 | – |
| RealWorld article (most of it the markdown helper) | 58.6 | 35.6 | – |
| RealWorld e2e | 140/140 | 135/140 | all but swap-only |
| RealWorld home Lighthouse, median of 3 (score, FCP, LCP, TBT, CLS) | 91, 1530, 1969, 323, 0 | **99, 1213, 1805, 13, 0** | level or better, CLS 0 |
| weather, first-load JS (KB gzip) | 18.7 | **7.4** | ≤ 6 |
| weather tests | 22/22 | 22/22 | 22/22 |
| weather Lighthouse, median of 3 (score, FCP, LCP, TBT) | 100, 1258, 1558, 17 | **100, 902, 1353, 0** | 100 |

The scores are this container's: Lighthouse 12.8.2 (mobile, simulated throttling, as PageSpeed) on a CPU whose
benchmark index ran 874–1674 between runs. Shipped's 91 is its startup tasks crossing 50 ms under the 4× slowdown
(TBT 323–346 ms); on PageSpeed's faster machines they stay under it and shipped scores 100. The steadier comparison
is main-thread work under throttling: shipped 1.2–1.7 s, lean 0.5–0.65 s.

The 5 e2e failures, the same in two full runs: four settings tests read the save's response body after the page
has navigated away, which needs a swap (the app's config says so). The fifth, the tag filter test, passes on its
own (9/9 for its file) and fails only in the full run, in its fallback branch: when the article's new tag is not
among the 10 popular tags, it clicks the first one, `test`, and `.nav-link:has-text("test")` also matches the
signed-in `testuser…` link. Both builds render the tags before `load`, so it is the tag ranking at that point of
the run, not timing; shipped's run takes the other branch. Not resolved: it needs a full run of each with the tags
logged.

What the prototype is:

- **One classic script per page, in the head, before the stylesheets** (`plugin.mjs`, `sinter-lean:classic`): the
  page's ES chunks re-bundled into an IIFE after the build. It binds each root as the parser passes it, once the
  templates it renders exist (a MutationObserver, as `early.ts` does). No early script, no module, no
  modulepreloads; there is one renderer.
- **Platform navigation**: `swap: false, prefetch: false`, and `@view-transition { navigation: auto }`.
- **A small request core** (`net.js`, 74 lines); token handling (`net-token.js`) is installed only by pages that
  use tokens.
- **Pay per use, decided per page at build time.** The generator records which optional paths a page's IR uses
  (call, each, select, versions, pager, embedded data, typing, key filters, debounce, undo, dialogs, `$url`,
  `$now`, `$d`, the input types of models), and the page's script defines the others as unused
  (`globalThis.__snNo_<flag>`), so the minifier drops them. That took weather from 8.8 to 7.4 KB.

What it took that the plan did not foresee:

- **The first paint's build features were tied to the early script.** Font deferral (fonts after `load`, fitted
  fallbacks), the lists' wait/space rules and the head's preconnect/preload links are all only built when an early
  script exists. Without them, the home page had CLS 0.12 (the logo's font) and then 0.04 (the sidebar under the
  article list on mobile), and the tag test raced `load`. A prototype option, `sinter({ lean: true })`, keeps all
  three without an early script; the page's script runs the small `fonts()`.
- **The runtime was grown from `rt.js`, not written fresh.** It is the direct port, forked and trimmed (1,142
  lines). That kept the behaviour, but rewriting it fresh is still the way to the weather target.

What is left for weather's 6 KB: about 2.9 KB of it is the app (the page's bindings and expressions 1.1, its
helpers, the benchmark's mock middleware); the runtime is about 4.5. The largest runtime parts are the resource
loader (0.5), the request core (0.35), keyed lists (0.35) and the root binder (0.23). Getting 1.4 KB more is
structural: generated DOM code instead of binding tables walked by a generic path finder, and resource code
generated for its features instead of one loader with flags.

Open for gate 1:

- **The runtime is not shared between pages.** Each page's script carries its own copy (about 6 KB of the 12.4),
  which is the right call for the first load, but a second page pays for it again. Measure a shared, cached
  runtime file against one script per page, on a navigation.
- **The flags are a prototype's mechanism.** In the real back end the generator emits only what the page uses.

## 8b. Gate 1: status (2026-12-11)

The back end moved to `src/lean`; `render(html, { backend: 'lean' })` (or `SINTER_BACKEND=lean`) mounts its
generated code in the testing harness, and the behaviour tests run against it: 1,185 pass, none fail, 106 are skipped
on purpose (`test/lean-skips.ts`, each with why: 54 the separate early script, which lean does not have; 15 platform
navigation, no Back cache or hover prefetch; 34 dev warnings, to port before the interpreter goes; 3 the
interpreter's internals). RealWorld with swap on, token auth: 140/140 (`examples/realworld/backend/e2e.sh token`).

**Reactivity is the compiler's model.** Gate 0's runtime tracked reads through proxies. That cost 2–3× main on row
creation and a third more memory, and it threw away what the compiler already knows: the path table (`ps`) says what
each binding reads and each write changes. Now:

- each effect subscribes once, at creation, to the path nodes the build found for it; a re-run changes nothing;
- a handler, a model, an action's and a resource's `then`, and a server event mark the paths the build found they
  write; the runtime marks the fixed paths it writes itself (`$r.<name>`, `$meta.<name>`, `$url`, `$now`, ...);
- the flush spreads the marks through the table's reach entries, with the checks the build left (a row's index, the
  rows a callback marked), as main's interpreter does, but to the subscribers of each reached node instead of a walk
  of every binding;
- resource data is copy-on-write, so a change is a new object along its path and a kept row compares by identity;
- a simple row (value bindings and handlers only) makes no effects: one watcher per list, subscribed to the union of
  the template's dependencies, picks the rows a mark reaches (by index, by marked item, else each row's checks) and
  runs just those bindings;
- handlers are one function per binding, kept on the element with their scope, not a closure per row.

js-framework-benchmark (`self.mjs`, 8 loads × 10 reps, script ms; the same container, main in each run):

| | main | lean, proxies (before) | lean now |
| --- | ---: | ---: | ---: |
| create 1,000 rows | 3.9 | 8.6 | 6.0 |
| replace 1,000 | 7.3 | 15.3 | 9.3 |
| update every 10th | 1.2 | 1.1 | 0.7 |
| select | 0.6 | 1.7 | 0.6 |
| swap | 0.5 | 0.9 | 0.7 |
| remove | 0.7 | 1.7 | 0.8 |
| append 1,000 | 3.2 | 14.0 | 4.5 |
| clear | 4.0 | 5.6 | 4.2 |
| create 10,000 | 30.8 | 105.9 | 52.2 |
| heap with 1,000 rows (MB) | 2.38 | 4.00 | 2.84 |

Updates are at main or better; creation is still slower in script time (in total time, with layout and paint,
within about 10%): what is left is a closure per value binding and a scope object per row. A compile-time
prototype (generated make functions per template, `bench/lean/ct-prototype`) reached main's numbers, so that is the
next step if creation matters. The page ships 5.9 KB gzip (runtime 5.0, page 0.9) against main's 11.1.

Done since gate 0 besides: the runtime is shared and cached between pages (`lean({ shared })`), what a page imports
dynamically is a classic script of its own (RealWorld's article never loads its Markdown parser with `compute`),
the swap's code loads on the first swap, and server events render with the next frame (a burst renders once).

Open at the end of gate 1:

- **Data prefetch on hover: left out** (decided 2026-12-12). Lean navigates as the platform does; the speculation
  rules sinter emits prerender the next page in Chromium, and other browsers load it on the click. Its 10 tests stay
  skipped as `platform`.
- **Dev warnings** (34 tests): lean has no dev module. Gate 2 ports them before the interpreter goes. The write
  check (warning 36, a change no mark reaches) needs a new mechanism there, since nothing is tracked at run time.

## 8c. Gate 2: Caley (2026-12-12)

Caley (`tiavision/caley`: calendar, mail, tasks, contacts, search, settings; server events, typing, nested lists,
versions, dialogs) built with the lean back end and its own options (`swap: true`, `embed: true`, `compileHints`),
checked against the same app built by sinter as it ships, with `bench/direct`'s Caley tools (bench/lean/README.md has
the commands). Every one of its 16 pages compiles with nothing unsupported.

First-load JS, KB gzip (shipped's mail and mail view include OpenPGP's 128.8, a static import; lean's do not: it is a
script of its own, preloaded at low priority. Without it lean's mail was larger than shipped's, 181 against 143: §8f
found why and fixed it):

| page | shipped | lean |
| --- | ---: | ---: |
| calendar | 94.0 | 59.8 |
| contacts | 62.0 | 35.5 |
| tasks | 81.7 | 45.5 |
| search | 75.2 | 46.5 |
| settings | 80.7 | 49.2 |
| mail | 272.1 | 181.2 |
| mail view | 236.2 | 152.0 |

Checks, lean against shipped, both from fresh demo data (`gates.sh`), all the same: the visible text of the seven
pages; every dialog opened after a load and after a swap (its text, elements and fields) with no errors; swaps and
Back; history after an action's `then` writes the URL; search typing and its history; server events across tabs;
a backend restart (the same requests in the same order); nodes removed during load (within one).

Load at 4× CPU slowdown (`mount.mjs`, 9 interleaved cold loads each, medians; settled is the last DOM change):

| page | shipped: script, settled, LCP (ms) | lean |
| --- | --- | --- |
| calendar | 112, 421, 460 | 109, 325, 384 |
| mail | 745, 605, 732 | 712, 483, 608 |
| contacts | 74, 308, 260 | 69, 193, 260 |

What it took:

- **Exports.** An app's own modules import `@tiaforge-ui/sinter`, which a lean build resolves to the lean runtime; it
  lacked `onUnauthorized` and others. It now has every value the package exports (`test/lean-exports.test.ts`).
- **Values the build worked out** (`$d(n)`: a state's `noSelection()`) are written at the end of the body. The lean
  page makes its root states before the body is parsed, so they were undefined; the plugin moves the ones the page
  reads into the head, before its script.
- **Islands' server events**: `instance(document).on(name, fn)` (Caley's mail notifier).
- **A dictionary file dropped.** The plugin re-bundles the build's chunks into classic scripts; under a
  `package.json` with `sideEffects: false` (sinter's own, for a build inside this repository) a module that runs for
  its effect alone, the page's message dictionary, was tree-shaken. The re-bundles now keep every module's effects.
- **Compile hints** (`compileHints`, Chrome's `//# allFunctionsCalledOnLoad`) carry over to the classic scripts:
  without them the runtime and page were compiled lazily, at a cost of 25–90 ms of script per load.
- **`async` page scripts for an app.** With the scripts holding the parser (`head: 'block'`), mail, whose script
  includes OpenPGP, settled 130 ms later than shipped; `async` settles 120 ms sooner. The Caley config uses
  `async`; `block` stays the choice for pages whose first paint is their content (RealWorld).
- **Loading states.** With `block`, lean renders while the page parses, so a list's placeholders paint before its
  data arrives (contacts: 34 placeholder nodes replaced at about 70 ms); shipped mounts after parsing and, on a fast
  local server, has the data by then. With `async` the two match.

Left for gate 2: port the dev warnings (34 tests, §8b), then delete the interpreter, `early.ts`, the early analysis
and `core-parts`, and update the docs.

## 8d. Interaction code after the first render (2026-12-12)

§4.3, done: what only interactions need loads once the page has rendered (after `DOMContentLoaded` and the tasks it
queued), as classic scripts of its own, not in the scripts that hold the first paint.

- **Actions** (`src/lean/rt-act.ts`: running them, concurrency, write-through, `then`/`catch`). The runtime keeps
  a binder: it prevents a native default at once, reads what the action sends at the trigger (`args`: `when`, URL,
  body, a call's arguments), and hands that to the action code once it is there. A page with actions loads it after
  its first render; a trigger before then waits for it. `test/lean-late.test.ts` covers the wait;
  `LEAN_LATE=1` runs every behaviour test that way (1,186 pass).
- **Optimistic-only layers** (`rt-layers`), **same-page links** (`rt-qlink`) and **server-event streams**
  (`rt-sse`): the generator calls them through `later(() => import(...), (m) => m.f(...))`. A page with a stream
  keeps its layers at once, so a load that runs before the stream connects replays what the stream writes. A click on
  a same-page link before its script is there loads the page.
- **Build.** The shared runtime loads lazy scripts too. Vite's module preload helper becomes `(f) => f()`. With
  `shared: false`, a lazy chunk that reads the runtime's chunk is built for each page with that page's flags
  (`rt-act-<page>-c-*.js`), and the page's script puts what it reads on a global (`__snc…`).

First-load (blocking) JS, KB gzip:

| page | before | after | after, loaded later |
| --- | ---: | ---: | ---: |
| RealWorld home, shared runtime | 21.6 | 20.4 | 3.7 |
| RealWorld home, `shared: false` | 19.0 | 17.7 | 3.6 |
| RealWorld login, `shared: false` | 14.0 | 13.8 | 1.6 |
| RealWorld profile, `shared: false` | 18.8 | 17.5 | 3.6 |
| Caley calendar | 59.9 | 57.5 | |
| Caley contacts | 35.6 | 33.2 | |
| Caley mail | 181.2 | 178.6 | |

Pages with form actions gain least: their binder needs `args` and the form serializer at the trigger.

Checks: lean behaviour tests 1,188 pass (with the late-load test); RealWorld e2e 140/140 (swap on, token auth);
Caley's checks as in §8c, the same against shipped. With `shared: false` and swaps on, RealWorld fails the same 11
of auth and articles' 19 tests before and after: swaps need the shared runtime.

**First paint does not move.** The probe (4× CPU, 150 ms round trip, 1.6 Mbps; 9 runs, medians):

| RealWorld | FCP (ms) | text in the first painted frame | 98% of text at (ms) |
| --- | ---: | ---: | ---: |
| home, shipped | 692–700 | 24% | 946–950 |
| home, lean `block`, before | 804 | 24% | 921 |
| home, lean `block`, after | 796–812 | 24% | 917–919 |
| home, lean `async`, after | 656 | 16% | 915 |
| login, shipped | 644–660 | 100% | 611 |
| login, lean `block`, after | 748–756 | 100% | 733–736 |
| login, lean `async`, after | 640 | 90% | 700 |

With `block` the first painted frame holds what shipped's does, about 100 ms later, before and after this cut: 1.3 KB
less is within the noise. `async` paints before shipped but without all of its content. The blocking script holds the
runtime's render core (structure, bindings, finding nodes, effects, about 4.5 KB), the data layer (about 3 KB with
`net`), the page's code and the parts its first render needs; what is left to defer is small (morph's outgoing half,
key filters, `$f` functions), so the gap to shipped's first paint stays unless the render core gets smaller (§4.1:
generated DOM code instead of tables and the generic finder).

## 8e. Gate 2: done (2026-12-12)

The lean back end is sinter's only one. `sinter()` builds every page as classic scripts (`sn-rt-c-<hash>.js` shared,
`<page>-c-<hash>.js` per page; its `head` option places them: `'block'` before the stylesheets, `'async'` after), and
`render()` in src/testing mounts the same output. The interpreter, the early script (`early.ts`, the early
analysis, `core-parts`, the early renderers) and their tests are deleted: 227 files, +499 / -13,732 lines; src from
61,071 to 53,207 lines, test from 48,889 to 43,554. The compile options `early`, `observe`, `lean`, `prefetch` and
`prefetchLater` gave way to `preloads`; `firstPaint` and `lean` on `sinter()` are errors that say so; the
`./runtime` and `./runtime/early` exports are gone. docs/first-paint.md describes the page's script; the other guides
lost their early-script passages.

Before the deletion, the dev builds got the interpreter's warnings (src/lean/rt-dev.ts, folded away in a build), and
moving the test suite and the examples over found these, now fixed:

- a resource with `fx` (a constant) was refused; a page in a folder (`blog/post.html`) pointed at the wrong script;
- a lazy chunk that failed to load did not read as a stale build (its URL now rides on the error), and its
  modulepreload link was dropped (it is a `<link rel="preload" as="script">` now);
- Trusted Types: the runtime's comment markers used `innerHTML` (a fragment now), and a lazy script's `src` is set
  through a policy named `sinter` that accepts only scripts beside the page's (docs/security.md); the
  `@view-transition` style was inline (a constructed sheet now, for a strict `style-src`);
- embedded data placeholders after the scripts were not seen by a `block` script; binding errors reached the console
  of a production build;
- the app's config and early modules ran again on every swap; the early module was not shipped; an app's own module
  scripts ran in the head (the page's script is `defer` when the page has its own); source maps and the build's size
  lines described deleted files;
- two key filters that compiled to the same handler shared one (Enter toggled twice: weather's keyboard test);
- a page a server ended with `<body data-sn-failed>` was rendered over.

Checks, on the final tree: 3,315 tests pass (4 skipped), tsc clean, the size budgets hold; RealWorld's e2e 140/140
(swaps on); weather 22/22 in the dev server and on the build; sinter-markdown's 48/48. Weather ships 12.0 KB gzip
(runtime 8.9, page 3.2), 0.4 KB more than at cut 1 (§8d), for the Trusted Types loader, the constructed sheet and
the fixes above; the 7.4 KB of gate 0 was one script per page, before the shared runtime and gate 1's features.

Caley, built with the final tree (35 page scripts, `head: 'async'`, swaps on) against its stock build, through
bench/direct's gates: text identical on all 7 pages, swaps identical, dialogs identical (the first two rounds and
after a swap, no errors), the push-after-then, typing and server-event checks identical, the reconnect the same
requests in the same order, and nodes removed during load within one, as at §8c.

## 8f. Caley's page scripts, and HTTP/2 (2026-12-12)

Two faults in how the plugin placed scripts, found by looking at why Caley's mail page loaded slowly:

- **`defer` for stylesheet imports.** A page with its own module scripts gets its script `defer`, so the app's code
  runs after parsing. Caley's own scripts (`src/main/*.ts`) only import stylesheets, yet made every page script
  `defer`, whatever `head` said. Now only scripts that leave code count.
- **Lazy code inlined.** A chunk that only lazy chunks import (sinter-mail's parser, tree and engine, shared by its
  lazy components) was not a candidate for a lazy script, so its importers were inlined into the page's script with
  it; and a lazy chunk was dropped when the chunk importing it held one of its imports, where the pages holding that
  importer are what counts. Both are fixed (`test/vite/lean-chunks.test.ts`).

First-load JS after the fixes, KB gzip, without OpenPGP in either column (shipped's figures from §8c less its 128.8):

| page | shipped | lean before | lean |
| --- | ---: | ---: | ---: |
| mail | 143.3 | 178.6 | 99.8 |
| mail view | 107.4 | 149.5 | 70.7 |
| calendar | 94.0 | 59.8 | 58.5 |
| contacts | 62.0 | 35.5 | 34.0 |

First frame over HTTP/2 (Chrome speaks it only over TLS: a local h2 proxy in front of each build, the same handshake
for all), 4× CPU, 150 ms round trip, 1.6 Mbps, 5 runs, medians; FCP / text in the first painted frame / 98% of the
text at, ms:

| page | shipped | lean `async` | lean `async`, `fetchpriority="high"` | lean `block` |
| --- | --- | --- | --- | --- |
| mail | 1572 / 5% / 2141 | 860 / 4% / 2182 | 960 / 4% / 1766 | 1668 / 6% / 1898 |
| calendar | 1328 / 3% / 1456 | 812 / 1% / 1349 | 908 / 1% / 1253 | 1124 / 33% / 1203 |
| contacts | 1104 / 100% / 1074 | 736 / 100% / 946 | 820 / 100% / 908 | 924 / 100% / 908 |

An `async` script is fetched at low priority, behind the page's images; with `fetchpriority="high"` lean's text is
there 165–375 ms before shipped's on all three pages, and its first paint 280–610 ms sooner. The page's script now
carries it under `head: 'async'`. Without compile hints the numbers are the same (956 / 4% / 1777 for mail). `block`
gives calendar a third of its text in the first frame, at the cost of a later first paint on mail.

So no early script: with the page's script fetched at high priority, Caley's pages show their text sooner than
shipped's, early script and all. Mail's remaining 1.7 s is its data: its requests leave when the page's script runs.

## 8g. An early script again: a go/no-go (2026-12-12)

The early script sinter had before gate 2 started a page's requests and rendered what needs no data before the page's
own code arrived. Two prototypes on Caley, measured as in §8f (HTTP/2, 4× CPU, 150 ms, 1.6 Mbps; 5–7 runs, medians;
FCP / text in the first painted frame / 30% of the text in the DOM / 98% of the text, ms).

**Early requests: no.** A hand-made early script sent mail's nine first requests at parse time and the runtime took
their responses: the data was there at 570 ms instead of 1,600, and the text was not sooner (1,817 against 1,796; with
the lazy scripts preloaded as well, 2,147). Mail waits on its page script's bytes and on a chain of lazy scripts, not
on its data. What did help: without OpenPGP's low-priority preload, which takes the link while the page script loads,
mail's text came 180 ms sooner (1,616).

**Early render: no, as a script of its own.** A pass that renders, once, what the first render shows before data
(states with their kept values, the anchors' branches and rows, value bindings), from the page's own tables and
expression functions, in a standalone script at the end of the body; the page's script removes it and renders, in
one task. It was built (bench/lean/experiments/early-render.patch) and renders calendar's week (range, day headings,
placeholders) with the finished page the same. Its scripts, gzip: calendar 4.7 KB (6.9 with the data rows' templates,
5.5 with the branches the defaults rule out), contacts 1.4, tasks 1.5, mail 2.4, search 2.1, settings 2.7. Most of
calendar's is the app's own helpers (its messages, date formatting, `memo`), not the tables. Calendar:

| build | FCP | first frame | 30% text | 98% text |
| --- | ---: | ---: | ---: | ---: |
| lean `async` | 912–924 | 1% | 1,033–1,046 | 1,243–1,268 |
| + early, blocking, at the body's end | 1,028 | 33% | 939 | 1,273 |
| + early, `defer` | 920 | 1% | 1,040 | 1,262 |
| runtime and page `defer` | 876 | 1% | 1,071 | 1,239 |
| runtime and page `defer`, + early (blocking) | 988 | 33% | 892 | 1,240 |
| lean `async`, + early inline | 992 | 33% | 914 | 1,217 |
| runtime and page `defer`, + early inline | 940 | 33% | 842 | 1,176 |

(A hand-written early script, 1.35 KB: FCP 980, 33%, 98% at 1,267.) The first frame has the week, but no sooner than
the page's script would draw it: under `async` the shared runtime still holds the parser until about 870 ms, and the
page's script, fetched at high priority, follows about 150 ms later; an early script of its own needs its own round trip
and holds the first paint 60–110 ms for a week that shows 60–80 ms sooner. Only an inline early script with the
runtime deferred is ahead (the week 110–140 ms sooner, FCP +20–60 ms, the text 67 ms sooner), and that needs the
server's CSP to carry each page's hash (Caley's sends `script-src 'self'`: a backend change, kept in step with every
build) or a nonce per response; deferring the page's script costs mail 265 ms. Shelved.

Kept: sinter's `memo` is marked free of side effects (`/* @__NO_SIDE_EFFECTS__ */`), so a bundle drops a `memo(f)` it
does not use.

## 8h. `data-sn-preload` after the page's `load` (2026-12-12)

From §8g: the lazy scripts' low-priority preload links in the head take bandwidth from the page's script. Now the page's
script adds them once the window's `load` event has fired (at once if it already has), in the same order, with the
page's CSP nonce; the head has none. Caley, measured as in §8f (5 runs, medians; FCP / first frame / 30% / 98% text, ms):

| page | preloads in the head | after `load` |
| --- | --- | --- |
| mail (OpenPGP, 130 KB gzip) | 976 / 4% / 1,780 / 1,780 | 964 / 4% / 1,644 / 1,644 |
| calendar, contacts (no preload; the same files) | 920 / 1% / 1,043 / 1,257; 816 / 100% / 916 | 924 / 1% / 1,052 / 1,273; 828 / 100% / 931 |

Mail's text is 136 ms sooner (a first run, with tests running beside it: 1,772 against 1,634). Calendar's and contacts'
pages are byte for byte the same in both builds, so their 10–16 ms is the noise between the two servers. OpenPGP is
ready later; Caley's mail needs it only to open an encrypted message.

## 8i. What mail waits for (2026-12-12)

Mail after §8h, one load over HTTP/2 as in §8f (ms from navigation start):

| ms | |
| --- | --- |
| 244 → 869 | shared runtime (20.5 KB gzip) |
| 246 → 1,176 | mail's page script (79.2 KB gzip) |
| 1,250 → 1,424 | the first API requests (mailboxes twice, messages) |
| 1,280 → 1,581 | lazy scripts, 1–5 KB each (tags, tree, rt-act, rt-sse) |
| ~1,644 | 98% of the text |
| 1,819 → 2,032 | the same API requests again, nine of them, then the 34 KB engine and OpenPGP |

Everything waits for the page script, and asking for the data sooner does not help (§8g). At 1.6 Mbps each 10 KB
of it is about 50 ms. What it holds, gzip shared by source (bench/bytes, LEAN_MAP=1):

| part | KB |
| --- | ---: |
| the page's markup and bindings (mail/index.html) | 14.8 |
| mail's logic (lib/mail, actions/mail, checks, utils) | 11.4 |
| the reader (email-reader and the components only it uses) | 9.3 |
| compose and its OpenPGP glue (email-compose, lib/pgp) | 9.3 |
| calendar and tasks reached from mail (event-detail, import-dialog, calendar-task, alloy-calendar, lib/tasks) | 8.4 |
| the account and identity dialogs (email-account) | 6.0 |
| sinter's runtime parts in the page (pager, memo, retry, layers, each, cache …) | 5.2 |
| drag, drop and split panes (sinter-alloy) | 4.7 |
| the rest (messages, format, folders, nav …) | 9.7 |

Compose, the account dialogs and calendar's dialogs, 23.7 KB, are closed `<dialog>`s at load; with the reader, 33 KB
is code for what the first render does not show (about 120–165 ms). They are in the page's script because their
elements are in the page outside any `data-sn-if`, so sinter cannot tell they are not needed yet.

Measured: a copy of Caley with those five components reduced to their declarations, their dialogs' ids and their
slot (an upper bound) takes mail's page script from 79.2 to 61.0 KB and its text from 1,629 to 1,507 ms (7 runs,
medians, the same conditions). The two mailboxes requests are one per account (`for="a in accounts"`), not a
duplicate. The second wave is sinter's: when the stream opens, what it feeds and had loaded before loads again (it may
have missed events meanwhile, rt-sse.ts), after the first render.

## 8j. Closed dialogs after the page (2026-12-12)

§8i's lever, done without app changes: what only a page's closed `<dialog>`s render (the bindings of the roots in
them, and the templates only those reach) is the page's later module, a classic script of its own. The generator
had it (`later`, off since the port to classic scripts lost its loader). Now:

- The page's script calls `lateMod(load)` before its roots bind. The runtime fetches the later script at the window's
  `load` event. A root in a closed dialog is `[dlg, n]`: the later module's root `n`, bound when the dialog opens. A
  dialog that opens first fetches it at once and binds when it arrives (its markup is the build's meanwhile). A failed
  fetch is reported once (`sn-error`) and asked for again at the dialog's next opening.
- The later module's templates replace the page's placeholders (`0` in `TS`). Lists and ifs keep the same array.
- Constants only the later module reads (arrows, functions, literals) move into it, and the page's imports are
  trimmed to what it still reads, so a component or helper only a dialog uses leaves the page's script.
- lazyScripts: a later script may import a chunk the pages share that its own page's script does not hold. Before,
  such a lazy script was refused and its code stayed in the page. Now that page's build of it includes the chunk (a
  copy). A per-page lazy dependency reached only through a dynamic import is built too.
  (test/vite/dialog-later.test.ts)

Fetching on the visitor's first sign (a pointer, a key) or 4 s after `load` measured the same as at `load`, so it
loads at `load`.

Page scripts, gzip bytes (Caley):

| page | before | after | later script |
| --- | ---: | ---: | ---: |
| mail | 79,188 | 70,379 | 10,735 |
| mail/view | 50,153 | 43,915 | |
| calendar | 37,816 | 33,494 | |
| settings | 26,969 | 24,224 | |
| search | 24,301 | 20,834 | |
| tasks | 23,303 | 22,489 | |
| contacts | 13,507 | 12,315 | |

The stub copy's upper bound (§8i) was 61.0 KB for mail. The rest is what the page shares with its later module
(functions, constants, chunks), which stays in the page.

First render over HTTP/2 as in §8f. 98% of the text, ms, 9 runs, medians, timed after the frame's paint:

| page | before | after |
| --- | ---: | ---: |
| mail | 1,654 | 1,582 |
| calendar | 1,281 | 1,251 |
| contacts | 937 | 925 |
| settings | 993 / 987 | 984 / 985 |

Settings' first measurement said +45 ms. It sampled the text in `requestAnimationFrame`, which runs before that
frame's layout and paint. In one build the text was in the DOM at that callback, in the other only a task later; both
painted in the same frame. The page script arrived 15 ms sooner, and a trace showed the same paints. Timing each
frame after its paint (a message posted from the callback) showed no difference. Earlier tables in this note use
the callback's time, which reads a frame early where the text arrives in a task of its own.

Caley's gates (dialogs, swaps, typing, sse, reconnect) gave the same pages and no errors. The text diffs were the
demo data's (unread and task counts that change between runs).

## 8k. Mail's remaining levers, and the stream's reload (2026-12-12)

What is left of mail's first render after §8j, measured as there (HTTP/2, 4× CPU, 150 ms, 1.6 Mbps; 9 runs,
medians, text timed after the frame's paint). One load, ms from navigation start:

| ms | |
| --- | --- |
| 1,139 | the page's script has arrived; it runs 183 ms (trace), with 57 ms of rendering |
| 1,203 | its first requests leave (mailboxes for each account, messages) |
| 1,229 | `tags` and `tree`, the sinter-mail package's first dependencies (the reader's root has `data-sn-import`) |
| ~1,370 | the data is back; `tags` and `tree` at ~1,417 |
| ~1,580 | 98% of the text |

- **The reader out of the page's script: dropped.** It shows only when a message is open (an `if` on the message
  and its body). A copy with the reader reduced to its root (its `data-sn-import` kept) took mail's script from 70.4 to
  60.6 KB gzip, and the text only 35 ms sooner (1,595 to 1,560; the same build varies by about 30 ms between runs): the
  text waits for the data, not the script. A real split would cost a deep link (`/mail/?uid=…`) a fetch, or need an
  attribute.
- **Data to text: mostly the app's CSS.** About 35 ms of sinter's rendering, then about 130 ms of style, layout and
  paint, most of it recalculating the style of 800 elements against Caley's UI library (95 KB, 38 `:has()`, 583
  `:where()`): 227 elements take 51 ms before the page's script has arrived. Whether the three responses render in one frame or two
  is timing; in two, the first frame adds no text.
- **The lazy scripts: no.** `tags` and `tree` do not hold the text back (the package they come before arrives at
  ~2,460). Preloading them from the head made the page's script arrive 32 ms later and the text 28 ms later.
- **The collator: fixed** (`order`). Mail's three cached resources ordered by a number made an `Intl.Collator` before
  sorting, the document's first Intl object: 22 ms of locale data (4× CPU) before the page's requests left. It is now
  made once two strings are compared. The requests leave 46–50 ms after the script arrives instead of 64; the text
  12 ms sooner (1,597 to 1,585), calendar 14 (1,273 to 1,259).

**The stream's reload.** At its first opening a stream loads again what it feeds and had loaded before (the events sent
meanwhile were missed). On mail that is nine requests, because rt-sse loads after the first render and the stream
opens at ~1,850 ms, after all the data. The prototype (bench/lean/experiments/early-stream.patch) opened the
`EventSource` from the page's script, before `resources()`, kept its events until rt-sse took it over, and reloaded
only what had loaded before the connection opened. It works where the data is slower than the stream's response (its
test: data after 300 ms, no reload, early events applied in order). On Caley it changed nothing:

- Chromium sends an `EventSource`'s request when the current task ends: the page's script is one long task, so the
  stream's request left at 1,358 ms, after the data's at 1,183, and its response (a session check) took 250 ms.
  The data arrives first, so it is reloaded all the same, at 1,559 instead of 1,792.
- Reloading by the order the page asked for things instead is not safe: the network does not keep that order.
- Mail's text was 25 ms later with it (1,598 against 1,573; calendar the same). Not kept.

What the reload costs: Caley's API sends `ETag` with `Cache-Control: private, no-cache`, so with a trusted certificate
the browser asks again conditionally and unchanged data comes back as 304s without bodies. (The local h2 proxy's
certificate is self-signed, and Chromium keeps no HTTP cache for such a site: measured here, the nine responses came
again in full, about 5 KB.) Avoiding the requests themselves needs the server: an event id the responses reflect and
the stream can resume from (`Last-Event-ID`, or a query parameter on the first connection).

## 8l. Against main again (2026-12-12)

The branch at 326842c against `origin/main` (f4832e5: the interpreter and the early script), each app as written on
its branch, built the same way. HTTP/2 through the local proxy, 4× CPU, 150 ms, 1.6 Mbps; 9 interleaved runs,
medians; text timed after the frame's paint (§8j). FCP / text in the first painted frame / 98% of the text, ms:

| Caley | main | branch |
| --- | --- | --- |
| mail | 1,560 / 5% / 2,146 | 960 / 4% / 1,540 |
| calendar | 1,380 / 3% / 1,486 | 916 / 1% / 1,251 |
| contacts | 1,092 / 100% / 1,083 | 808 / 100% / 924 |
| tasks | 1,276 / 100% / 1,267 | 872 / 17% / 1,121 |
| settings | 1,244 / 100% / 1,241 | 868 / 17% / 952 |

| RealWorld | main | branch (`block`, its config) | branch, `head: 'async'` |
| --- | --- | --- | --- |
| home | 784 / 24% / 942 | 824 / 24% / 963 | 764 / 16% / 987 |
| login | 736 / 100% / 728 | 788 / 100% / 787 | 748 / 90% / 784 |
| article | 756 / 14% / 1,045 | 916 / 14% / 1,109 | 796 / 12% / 1,114 |

(A first run of main against `block`: home 796 / 936 against 832 / 977, login 732 / 728 against 776 / 778, article
764 / 1,048 against 912 / 1,123.) First-load JS, gzip: RealWorld home 36.5 to 23.0 KB, login 30.1 to 21.3.

Caley is ahead on every page, its text 145–600 ms sooner. RealWorld is behind, its text 20–70 ms later in either
mode, and with `block` its first paint 40–160 ms later. The article shows why: on main, what blocks the first paint
is the early script (`sinter-head` 3.5 KB, `article-head` 1.1 KB), which sends the article's request at 528 ms; its
28 KB bundle loads beside it. On the branch the shared runtime (17.8 KB) and the article's script (30 KB) block, and
the request leaves when the script has arrived, at 865. Caley's pages wait for their data either way (§8g); RealWorld's
are small and fast, so the early script's head start on the request is what they lack. The inline early script of §8g
(needs the page's hash or a nonce in the CSP) is the lever that measured ahead of this, on calendar.

Checks on the branch: RealWorld's e2e 140/140 (swaps on), weather 22/22 on the build, sinter-markdown 48/48, the
test suite 3,324 (4 skipped).

## 8m. The early-requests script (2026-12-12)

§8l left RealWorld's article behind main: its requests left when the page's script had arrived. The inline early script
of §8g would fix that but needs the page's hash or a nonce in the CSP. An external one needs neither. A go/no-go first,
by hand: `<script src="/assets/early-article.js">` right after `<head>`, adding two `<link rel="preload" as="fetch">`
for the article's URLs (258 B gzip). Article text 1,111 → 978 ms with `head: 'async'`, FCP +25 ms. That FCP cost is
bandwidth, not blocking: the script is small and arrives with the stylesheets.

Built: the compiler marks `er` on what the script may request (`earlyRequest`: the URL only `$url` and literals decide,
requested early by the preload rules, no `when`, not paginated, `for`, `call`, embedded or dialog-only, not already
preloaded). A literal URL of an API with a `token` counts: a link cannot send the token. The generator hands each
page's URL functions, `$url` patterns and API table to the plugin, which writes `<page>-er-<hash>.js` (about 1 KB gzip)
right after the head's charset. The script reads `$url`, sends each request as `net.ts` would (`Accept`, credentials,
static headers, the stored token, nothing the token is needed for when signed out), and keeps it in `__snER`. The
request layer's last step takes it when the request is the same at the end of the middleware chain (URL, GET,
credentials, headers), else sends its own. `load` aborts what nothing took. A fetch, not a preload link, so the token
goes with it, as main's early file did.

The same settings as §8l (9 runs, medians). FCP / text in the first painted frame / 98% of the text, ms:

| RealWorld | main | `async` | `async` + early requests | `block` + early requests |
| --- | --- | --- | --- | --- |
| home | 788 / 24% / 931 | 768 / 16% / 980 | 768 / 16% / 992 | 820 / 24% / 961 |
| login | 728 / 100% / 726 | 748 / 90% / 785 | 752 / 90% / 795 | 784 / 100% / 787 |
| article | 752 / 14% / 1,031 | 796 / 12% / 1,105 | 828 / 12% / 964 | 984 / 100% / 979 |
| profile | 748 / 87% / 848 | 748 / 75% / 934 | 760 / 75% / 801 | 800 / 100% / 797 |

The article's text comes 141 ms sooner, 67 ms ahead of main, and the profile's 133 ms sooner, 47 ms ahead. Home and
login have an early script too, for the signed-in visitor's `/user`. Signed out it requests nothing, and they are
within noise (+10 ms; the same build ran home at 980 and 987). Home's articles are paginated and stay with the
page's script. With `block`, the article's data is back before its script has run, so its first frame has all of its
text, but that frame comes at 984. Caley: its config changes requests, so none of its resources qualify (as with
preloads) and its pages are unchanged. Kept. RealWorld's e2e 140/140, the test suite 3,324 (4 skipped),
`test/vite/early-requests.test.ts`. One fix on the way: the build's per-page maps (the runtime flags, the early
requests) are keyed by the source file, `open.html`, and the bundle names it `open/index.html`. A page
the build moves into a folder had kept all of the runtime's optional paths.

## 8n. Paginated lists, and RealWorld on `head: 'async'` (2026-12-12)

§8m left home behind main: its articles are a paginated list, which the early-requests script skipped, with a `when`
(`$url.feed != 'following'`). Both now qualify when they read only `$url`. The script requests a list at the page the
runtime starts it at: `firstParams`, or with `model` `pageParams` of the URL's page, put on the URL by `withParams` as
the pager does, so the strings match. Checked by hand, one request per URL: `/`, `/?page=2`, `/tag/dragons`, the
signed-out feed (none), a profile with `?tab=favorites&page=2`. RealWorld's config is now `head: 'async'`.

A correction to §8m: `/profile/eve` is not a user of the seeded API, so its profile row timed the 404 page on every
build. Below, `/profile/ada`. The same settings (9 runs, medians), FCP / text in the first painted frame / 98% of the
text, ms:

| RealWorld | main | §8m (`async`, early requests) | lists too |
| --- | --- | --- | --- |
| home | 796 / 24% / 936 | 776 / 16% / 997 | 784 / 16% / 880 |
| login | 724 / 100% / 718 | 752 / 90% / 790 | 752 / 90% / 784 |
| article | 740 / 14% / 1,031 | 824 / 12% / 968 | 828 / 12% / 961 |
| profile | 740 / 24% / 886 | 760 / 20% / 960 | 768 / 20% / 843 |

Home's text comes 117 ms sooner, 56 ms ahead of main. The profile's comes 117 ms sooner, 43 ms ahead. Kept.
RealWorld now trails main only on login (+66 ms text, no data to request) and in first paint (+20–90 ms, the
stylesheets and the early script against main's one early file). Checks: RealWorld's e2e 140/140 on `async`, the
test suite 3,324 (4 skipped), a paginated case in `test/vite/early-requests.test.ts` that fails when the script's page
offset is wrong.

## 8o. Why Caley's contacts trails main with the levers (2026-12-13)

Main with low-priority modulepreloads and a vendor chunk (`bench/lean/experiments/main-caley-levers.patch`) drew
contacts' text at 873 ms against the branch's 1,053 (§8l's main comparison). Every run is a cold load: Chrome does not
cache responses from the proxy's self-signed certificate, so the sign-in pass warms nothing.

- **The bytes before the first render.** Main draws contacts with its early renderer and the page's head file, 5.6 KB
  gzip, in by about 450 ms; it renders while the stylesheets (19.5 KB) and the font (20 KB) still download, and the
  text shows as soon as they are in. On the branch the shared runtime (21.2 KB) and the page's script (12.3 KB) share
  that bandwidth; the runtime is in at about 750 ms, after the stylesheet, and the page's ~270 ms of rendering
  (4× CPU) comes after it. Contacts is the page where main's early renderer draws everything from stored data; on the
  others main's text waits for its full bundle, which is why the branch leads there.
- **Sensitivity.** The same build with 5.9 KB of incompressible padding in the shared runtime: text 989 → 1,043 ms
  (9 runs), about 9 ms per KB. The navigation modules the runtime carries (swap, links, transition, morph, about
  7 KB) would be about 60 ms if they loaded later; closing the whole gap would take the runtime off the critical path.
  Not done.
- **Fixed: the `data-sn` index.** `roots` cleared it at each pass and, while the document loaded, every lookup
  walked the whole document again: one walk per waiting root per pass (21 ms of contacts' profile). Now one walk per
  pass, and `R`/`A` walk again only for an id not found yet (5 ms).
- **Fixed: one request for two resources.** `contacts` and `addressbooks` both load `/api/contacts` (each its own
  `select`) with `refresh`, so through `rt-versions`, which called the request layer itself and sent one request
  each. It now shares concurrent loads of one URL as `shared` does (each reads a clone of the response, and so checks
  its own version); background reloads (`quiet`) share among themselves in both paths. The spec already said one
  request.

| contacts, 9 runs | FCP | 98% text |
| --- | --- | --- |
| main + levers | 800 | 803 |
| branch before | 856 | 1,053 |
| with both fixes | 824–880 | 989–1,020 |

Checks: the suite 3,325 passed (4 skipped); a test in `test/behaviour/refresh.test.ts` that fails without the shared
versioned request.

## 8p. The navigation script (2026-12-13)

§8o's lever: the navigation modules out of the shared runtime. With `shared: 'core'` they are now a chunk of their own,
`sn-nav`, written as `sn-nav-c-<hash>.js` (`__snnav`), which a page with swaps or `sn-navigate` guards loads as later
code (rt.ts `navs`, after DOMContentLoaded and a task); a page with neither never loads it. One file, cached across pages,
loaded once per document (a swap's next page finds it in `__snLd`'s cache); sinter's swap-run script reads it. What
stays in the core: `vt-types` and the new page's side of a morph (`rt-reveal.ts`, `pagereveal` fires at the first
render). The page takes the names it uses in the import's own callback (`import(…).then(({ swaps, … }) => …)`), so the
bundler keeps only what some page uses (a namespace would keep guards, transitions and same-page links in a swap-only
app). Before the script has run, a plain link click is held (default prevented, the script asked for at once) and the
last one clicked again once it has run (rt.ts `NAVR`: sinter's dispatch does not run the link's handlers twice); a
`navigate()` call waits; Back and Forward are the browser's. The early-click hold (`early()`) comes first: a marked link
held there is replayed into this one.

Caley (gzip -9): shared runtime 21,235 → 18,067 B, the navigation script 4,133 B (swaps, guards, sinter's chain), contacts'
script 12,445 → 12,517, the swap script 4,180 → 4,187. Before the first render: 33,680 → 30,584 B (−3.1 KB, about
28 ms at §8o's 9 ms per KB). The same settings as §8o. FCP / 98% of the text, ms, medians:

| Caley | base, 5 runs | nav, 5 runs | base, 9 runs | nav, 9 runs | base, 9 runs (again) | nav, 9 runs (again) |
| --- | --- | --- | --- | --- | --- | --- |
| contacts | 840 / 986 | 852 / 1,018 | 836 / 1,003 | 840 / 949 | 844 / 1,003 | 824 / 993 |
| mail | 976 / 1,813 | 972 / 1,807 | 1,008 / 1,729 | 968 / 1,725 | | |
| calendar | 932 / 1,313 | 944 / 1,362 | 972 / 1,395 | 964 / 1,405 | | |
| tasks | 924 / 1,247 | 888 / 1,206 | | | | |
| settings | 928 / 1,066 | 876 / 1,010 | | | 916 / 1,098 | 904 / 999 |

Contacts' text 10–54 ms sooner in the two 9-run sets (32 later in the 5-run one), settings 56–99, tasks 41; mail and
calendar wait for their data and are within noise. A small gain, as the bytes predicted. Clicked from contacts to
calendar in the rail right after the first paint (before the script had run) and 2 s after `load`: both swap, no load,
no errors. Kept.

## 8q. A first-frame renderer, spiked (2026-12-13)

`bench/lean/experiments/first-frame.patch` (opt-in `LEAN_FF=1`, `head: 'async'`, pages by `LEAN_FF_PAGES`): a shared
first-frame script (`ff.ts`, 2.7 KB gzip) and a per-page table file in the head, which draw the first frame once at
`interactive` (no reactivity, no handlers) from state defaults, `$url`, messages and the page's embedded data; the
shared runtime and page script go `defer fetchpriority="low"`, and the runtime throws the early nodes away and renders
in the same task. Contacts' first-frame data is the data the server embeds (`embed: true`), not the stored cache
(sessionStorage, empty in a fresh tab).

| 9 runs, FCP / 98% text | main + levers | HEAD | first frame |
| --- | --- | --- | --- |
| contacts | 840 / 821 | 836 / 961 | 760 / 786 |
| settings | 944 / 1,312 | 872 / 987 | 740 / 805 |

Critical path: contacts 30.6 → 4.6 KB, settings 42.5 → 6.5 KB. Tasks (5 runs) was 119 ms slower: its data needs the
page script's requests, which the low-priority defer delays; mail and calendar have nothing to draw early. Costs: the
page is interactive 60–100 ms later (the deferred runtime runs about 240 ms later); a click on a row the first frame
drew, or on a link, before the runtime does nothing or loads natively; formatters, components, `call` resources and
closed dialogs are not drawn early. CLS 0, no text change at the hand-over, early clicks on markup buttons held
(0 lost, 0 doubled). Estimated 1.5–2.5 weeks to make production-grade. Not merged.

## 8r. The first frame, built in (2026-12-13)

§8q's spike as a feature: automatic, no option, no environment variable. Code: `src/lean/ff.ts` (the shared script),
`src/lean/share.ts` (what it and the runtime share), `ffModule` in generate.ts (the tables and the rule's page half),
`firstFrames` in vite.ts (the files, the tags, the rule's build half); spec: docs/spec.md, "The first frame".

**The rule.** A page gets a first frame when all of these hold: the build is `head: 'async'` with classic scripts and
the shared runtime; no resource with a URL that the page's script requests at mount (one that is not embedded, not a
constant, not `lo`, not sent by the early-requests script, and whose `when` the build cannot read as false from the
states' literal fields); no embedded resource with a `then`; something to draw (a root's text, branch, row or case);
no module script of the page's own that leaves code to run; the tables do not import the runtime; and the tables'
gzip is at most a quarter of the shared runtime's and the page's own chunks' gzip (`FF_CAP`). No size cap beyond that
was needed: the largest tables are 7 KB gzip (Caley tasks, patched) against 53 KB.
Two changes from the rule as first written: a page whose resources the early-requests script sends qualifies
(RealWorld's login and register drew sooner, below), and a page with no data qualifies.

**Changes from the spike.**
- One shared `sn-ff-c-*.js`, built from `ff.ts` and imported by the tables as an IIFE global (`__snff`); the tables
  import only it (the URL helpers and `$k` are its own wrappers, so the tables never reach the runtime's chunk); the
  page's dictionary file is loaded before the tables where they call messages, and the page's script then does not
  copy it.
- The page flag: `__snNo_ff` is defined on every page without a first frame, so the runtime's hand-over code is
  dropped from a build where no page has one, as for the other per-page flags. `head: 'block'` builds carry none
  of it (test).
- `share.ts`: `readUrl`, `sortBy` (the runtime's `sorted`), the URL scheme check (`urlsOk`), `heldFor` (the
  early-click rule: what the runtime holds before it mounts) and `plainLink` (the navigation script's link rule).
  The first frame and the runtime use the same code.
- No `LEAN_FF_PAGES` list, no `__snPage`. The tables are strict: a template is drawn whole or not at all (a
  formatter, `$el`, `$f`, a paginated or fanned-out resource, a cached resource that is not embedded); a component's
  script and the page's imports are skipped (their markup shows, as before the runtime); a root binding it cannot
  draw is left alone; closed dialogs are not drawn.

**The gaps, and how each was closed.**
- Clicks before the runtime: from the start the script holds clicks and submits by the runtime's own rule
  (`heldFor`). Elements it draws that the page's script gives a handler are marked (`$ff`: 1 click or control, 2
  submit). On a page that swaps or has guards, a plain link click is held too. At the hand-over each held event, the
  focus, a value typed into a drawn field and the held link are mapped to their place in what the runtime rendered
  (anchor, offset, child path), then replayed exactly once (the runtime's `HELD`, with `x[5]` marking a re-targeted
  entry; the link through the navigation script). If the runtime never mounts, the window's `load` replays what was
  held natively. The test covers a button, a row's button, a row's form submit and a row link (a swap after
  release, then back).
- Formatters: skipped (the template becomes the page script's). Supporting them would put `Intl` formatting code in
  the shared script. Caley's pages that qualify have none on their drawn parts.
- Image flash in re-rendered rows: none. The runtime's new `<img>` finds the image in the memory cache and is
  complete in the same task (test: no image requested twice, all complete at the hand-over; Caley contacts: 0
  incomplete).
- `sorted`, `readUrl`, the click rule: shared (`share.ts`).
- The rt.ts hand-over: behind `__snNo_ff`.

**Fetch priority of the runtime and the page's script** (`defer` on a first-frame page; 7 runs, 4x CPU, slow 4G,
h2):

| FCP / 98% text, ms | low | auto | high |
| --- | --- | --- | --- |
| contacts | 728 / 709 | 744 / 726 | 988 / 970 |
| settings | 788 / 786 | 788 / 778 | 976 / 1,011 |
| search | 740 / 994 | 760 / 980 | 912 / 1,021 |

First click as soon as the target shows, absolute times (visible + click → effect, 5 runs): contacts row 898 / 891 /
1,077 ms, settings tab 941 / 957 / 1,029 ms. High lets the runtime compete with the stylesheets and delays the
first paint by about 250 ms. Low and auto are the same, so it is low.

**Results** (9 runs, 4x CPU, slow 4G, h2; main = main with the levers, HEAD = this branch before, new = with the
first frame):

| FCP / 98% text, ms | main | HEAD | new |
| --- | --- | --- | --- |
| contacts | 812 / 819 | 840 / 971 | 756 / 736 |
| settings | 928 / 1,307 | 888 / 1,023 | 788 / 786 |
| search | 892 / 879 | 920 / 1,020 | 760 / 995 |
| tasks (no first frame: requests `tasks`) | 796 / 1,373 | 876 / 1,186 | 880 / 1,177 |
| mail (requests `mailTasks`) | 976 / 2,357 | 968 / 1,704 | 944 / 1,713 |
| calendar (requests `weekDays`) | 884 / 1,474 | 920 / 1,385 | 924 / 1,325 |

The page's script finishes 45–90 ms later on the three pages (contacts 645 → 735 ms). Search's remaining text is
`<alloy-range>`'s, a component whose script draws it. Pages without a first frame are unchanged. Their runtime
carries the hand-over code (+225 B gzip in Caley's shared runtime, 18,067 → 18,292 B; +67 B of that is `share.ts`
alone).

**Bytes before the first paint** (gzip; HEAD's are the runtime and the page's script): contacts 30.6 → 6.2 KB
(`sn-ff-c` 4,035 + tables 2,141), settings 42.5 → 8.5 KB (+ dictionary 1,393 + tables 3,078), search 39.1 → 8.3 KB
(+ dictionary 1,641 + tables 2,602). The shared script is 4.0 KB gzip (the spike's was 2.7 KB): the hold and
hand-over, the URL scheme and style checks, `model`, `fattr`, choose/when/list.

**First clicks** (5 runs, the click when the target shows; failed means no effect):

| visible + click → effect, ms | main | HEAD | new |
| --- | --- | --- | --- |
| contacts row (opens the detail) | lost 5/5 | 1,073 + 65 | 771 + 125 |
| settings tab | lost 5/5 | 904 + 86 | 883 + 115 |

0 lost, 0 doubled with the first frame (main's prerendered markup does not hold a click on a row). A click 2 s after
`load` is no slower than on HEAD (contacts 88 → 59 ms, settings 15 → 21 ms).

**Caley tasks, made embeddable** (bench/lean/experiments/caley-tasks-embed.patch, its backend): with the tasks
data embedded the page qualifies once the tables may call `$k` (a computed member access, now the shared script's
own). Tables 7.1 KB gzip of 52.9 KB, the first frame equal to the runtime's render node for node on Today,
Scheduled and a list. 7 runs, the same build with and without the first frame:

| FCP / 98% text, ms | without | with |
| --- | --- | --- |
| tasks (Today) | 892 / 1,079 | 788 / 769 |
| tasks, Scheduled | 872 / 1,089 | 884 / 875 |

First clicks: a task's title 1,099 + 59 → 857 + 225 ms. A sidebar link clicked early loads the page natively 3 times
in 5 without the first frame (the navigation script is not there yet), and swaps 5 in 5 with it.

**RealWorld** (`head: 'async'` copy; 9 runs; without vs with): login FCP 780 → 672 ms, 98% text 830 → 827;
register 804 → 680, 887 → 834; home has no first frame (it requests `tags`), 828 → 828. Tables 376–470 B gzip on six
pages. e2e 140/140.

**Risks.**
- The page's script runs later on a first-frame page, so the first effect of an early click comes later than with
  HEAD (settings: about the same absolute time; contacts: 240 ms sooner, because the row shows sooner).
- The hand-over maps nodes by position. It relies on the runtime rendering the same nodes from the same data and
  templates. If they differ, a held click stays on its old, removed node and is lost, never doubled.
- A first frame is drawn from embedded data. A server that leaves a placeholder empty makes the resource show as
  loading, as the runtime would.
- 4 KB of parser-blocking script in the head on every such page. It is cached across pages, but it is paid on the
  first visit.

## 8s. Every page against main, with the first frame (2026-12-13)

HEAD (1edb3cf) against main as shipped and main with the two levers (`main-caley-levers.patch`), fresh builds, 9 runs,
HTTP/2, 4× CPU, 150 ms, 1.6 Mbps, cold. FCP / 98% text, ms (in brackets: text in the first painted frame).

| Caley | main | main + levers | branch |
| --- | --- | --- | --- |
| mail | 1,604 / 2,347 | 972 / 2,411 | 952 / 1,777 |
| calendar | 1,376 / 1,552 | 876 / 1,492 | 908 / 1,266 |
| contacts | 1,160 / 1,154 | 840 / 838 | 708 / 697 (first frame) |
| tasks | 1,376 / 1,373 | 780 / 1,347 | 868 / 1,164 |
| settings | 1,316 / 1,308 | 920 / 1,330 | 792 / 782 (first frame) |
| search | 1,328 / 1,325 | 904 / 894 | 776 / 1,026 (first frame, 64%) |

| RealWorld | main | branch |
| --- | --- | --- |
| home | 832 / 991 | 828 / 972 |
| login | 776 / 772 (100%) | 680 / 840 (first frame, 90%) |
| register | 748 / 744 (100%) | 684 / 811 (first frame, 90%) |
| article | 796 / 1,110 | 676 / 1,105 |
| profile/ada | 772 / 960 | 664 / 909 |

The branch's text comes first on every Caley page but search, against both mains (mail 634 ms ahead of main with
levers, calendar 226, tasks 183, settings 548, contacts 141); search trails main with levers by 132 ms: the rest of
its text is `<alloy-range>`'s, a component the first frame does not draw. RealWorld: first paint sooner on four pages
(64–120 ms), text level on home and article, sooner on profile (51 ms), later on login and register (68 ms): the
first frame draws 90% of their text, the rest (the signed-out nav links, under the user resource's branch) waits for
the runtime, where main's early renderer drew all of it.

## 8t. The first frame's two gaps: signed out, formatters (2026-12-13)

§8s left login, register (RealWorld) and search (Caley) behind main. Both causes, as found:

- **Signed out.** The layout's `<sn-resource cache name="user" src="/user">` is of an API with a `token`. The first frame
  did not draw what reads it at all: the page uses the page-load cache, so every resource not embedded was "unknown"
  and the navbar's four anchors were left to the runtime. The runtime itself read a signed-out resource as loaded and
  empty only after the request layer refused it (a 401 from net-token.ts `send`, settled in microtasks), so its
  synchronous first render showed "token being checked" and the guest links came a few microtasks later.
- **Search.** `<alloy-range>`'s button label is a root binding (the component is expanded into the page's roots) that
  calls `date`, the page's `$dates` formatter: a bad name, so the binding was not drawn. The component's script was
  never the obstacle: a component's script is constructed at the first render and its `connected` runs in a microtask
  after it (rt.ts `component`), and the tables already skipped `cmp` bindings. The old check also matched the string
  `'date'` in alloy-calendar's template, a false positive.

**Fixes and rules.**
- The runtime decides signed out at once: `load` asks `tok.out(id)` (net-token.ts), and where no token is stored for a
  request that needs one it fills the resource empty, runs the guards, marks it loaded (with `then`) and sends nothing,
  in the same task. The decision is `signedOut` in `src/lean/share-token.ts` (the API of a URL, `needsToken`,
  `storedToken`), shared by net-token.ts, net.ts (`apiBase`, `apiIn` in share.ts) and the first frame. The tables get
  the page's APIs (`b`, `t: { s, k, r }`) and each such resource's URL function.
- The page-load cache is read by the first frame as by the runtime (rt-cache.ts `read`: key `sn:c:` + `[url, select,
  total]`, the resource's `cache` age): signed out wins, else the entry's data shows, loading. A resource without
  `cache` on a caching page is no longer unknown (the runtime never reads an entry for it).
- Formatters are drawn until called: `date`, `number`, `relative`, `bytes` (imported, or a page's `const date =
  $dates(...)`) are bound in the tables to the shared script's `$x`, which throws a sentinel. A root's binding that
  throws it is left as it is; an anchor whose branch or row throws it is emptied and left to the runtime (not in the
  hand-over's list). A resource whose `when` or URL throws it reads as unknown (`$r`, `$meta` getters that throw).
  What runs before anything is drawn stays strict: root states, a persisted control's write, a declaration that is not
  a function.
- A branch whose condition the states' literal fields decide against at the first render is left out of the tables
  (alloy-range's `today: ''` calendar; error lists under `error: null`); a persisted control's field is no literal.
- The shared script carries the token check only in a build with a token API (`__snNo_tokens`), the cache read only
  in one where a page uses the cache (`__snNo_cache`).
- Still not drawn: a formatter that is reached (Caley search with `?start=`, RealWorld's article dates), root value
  bindings without dependencies (alloy-range's preset labels, in a closed popover: the only difference left between
  search's first frame and its first render, outside any drawn anchor), paginated, fanned-out and signed-out-answer
  resources.

**Bytes** (gzip): `sn-ff-c` Caley 4,035 → 4,268 (no token code), RealWorld 4,038 → 4,601 (token check about 260 B, the
cache read and the sentinel the rest). Shared runtime: Caley 18,292 → 18,319, RealWorld 17,036 → 17,199. Tables: Caley
search 2,602 → 2,712, contacts 2,141 → 2,150, settings 3,078 → 3,052; RealWorld login 474 → 464, register 491 → 480,
profile 445 → 580, article 417 → 1,294, editor 404 → 941, settings 398 → 814.

**Results** (9 runs, 4× CPU, slow 4G, h2; FCP / 98% text, ms, in brackets the text in the first painted frame; a
benchmark of another session ran on the machine at the same time):

| Caley | main + levers | HEAD | new |
| --- | --- | --- | --- |
| search | 876 / 874 | 760 / 1,012 (64%) | 756 / 751 (100%) |
| contacts | 824 / 824 | 744 / 729 | 716 / 708 |
| settings | 892 / 1,310 | 808 / 805 | 856 / 824 |

| RealWorld | main | HEAD | new |
| --- | --- | --- | --- |
| login | 732 / 726 | 660 / 825 (90%) | 668 / 662 (100%) |
| register | 744 / 741 | 664 / 798 (90%) | 672 / 659 (100%) |
| home (no first frame) | 804 / 983 | 812 / 949 | 820 / 953 |
| article | 784 / 1,070 | 640 / 1,034 | 672 / 1,037 |
| profile/ada | 772 / 915 | 648 / 881 | 680 / 870 |

An earlier 9-run pass of a build before the literal-branch pruning gave the same picture (search 1,027 → 759, login
818 → 683, register 815 → 683; settings 815 → 817, article 1,055 → 1,074, profile 941 → 906): settings' and
article's FCP differences are within the runs' spread.

Signed in (a token stored, 412 px): the first frame now draws the navbar's placeholder, the runtime renders the same,
then the user's items: CLS 0 on login and profile, where HEAD drew nothing there and shifted by 0.23 when the
placeholder came (main: 0). A stored token the API rejects still shifts when the guest links replace the placeholder
(0.08), as without a first frame. First frame equal to the runtime's first render node for node: RealWorld login,
register, article, profile signed out and in; Caley contacts, settings; search but for the preset labels above.
First clicks (Caley, 5 runs, head / new): none lost or doubled; early click → effect contacts row 137 → 170 ms,
settings tab 87 → 131 ms (an earlier pass: 144 → 147, 123 → 148), the page's script ending about 20 ms later.
Tests: test/vite/first-frame.test.ts (a component with a script, formatters not reached and reached, a resource
signed out, signed in, and from the page-load cache); suite 346 files; RealWorld e2e 140/140.

**Risks.** The runtime's signed-out answer is synchronous now: `then` and the guards run in the mount's task, where
they ran a few microtasks later. The page-load cache is read in two places from one key format (rt-cache.ts and
ff.ts). A formatter's call that is reached costs the whole anchor, as before. The early click's effect comes a little
later on Caley (the page's script runs later: more of the first-frame script to run first).

## 8u. Unthrottled, repeat visit, Lighthouse, and the weather app (2026-12-13)

(Measured at 1e4167d, before §8t closed the search and RealWorld login/register gaps; those rows predate it.)

HEAD (1e4167d) against main. "main" is `origin/main` = f4832e5, the main of §8l/§8s. The local `main` ref is stale
(3023261). Builds: Caley `caley-m1` (branch), `caley-main`, `cm-l3` (main + levers); RealWorld `rw-m1-dist` (branch,
`head: 'async'`), `rw-main-dist`. Weather was built fresh from clean worktrees (see below). Cold, **no throttling**
(`FAST=1`: no CPU or network emulation), HTTP/2 through the local proxy, 9 interleaved runs, medians.
FCP / text in first painted frame / 98% text, ms.

| Caley, unthrottled | main | main + levers | branch |
| --- | --- | --- | --- |
| mail | 156 / 5% / 298 | 164 / 5% / 288 | 108 / 4% / 211 |
| calendar | 144 / 3% / 192 | 136 / 3% / 198 | 76 / 2% / 148 |
| contacts | 124 / 100% / 102 | 88 / 100% / 83 | 100 / 100% / 92 |
| tasks | 124 / 21% / 148 | 88 / 21% / 135 | 72 / 15% / 111 |
| settings | 104 / 17% / 117 | 88 / 17% / 123 | 80 / 17% / 96 |
| search | 112 / 100% / 100 | 120 / 100% / 111 | 88 / 64% / 96 |

(load 1.8 at start, 1.2 at end)

| RealWorld, unthrottled | main | branch |
| --- | --- | --- |
| home | 88 / 13% / 118 | 88 / 13% / 106 |
| login | 76 / 100% / 71 | 72 / 100% / 73 |
| register | 68 / 100% / 70 | 68 / 90% / 78 |
| article | 72 / 14% / 112 | 76 / 12% / 125 |
| profile/ada | 72 / 24% / 109 | 64 / 20% / 103 |

(load 2.0 at start, 1.8 at end)

| Weather `/?mock=true`, unthrottled | FCP / first frame / 98% text |
| --- | --- |
| main (app as at a4c60d2: `firstPaint: false`) | 60 / 24% / 92 |
| main, early script on (default `firstPaint`) | 76 / 24% / 107 |
| branch, own config (`head: 'block'`) | 84 / 24% / 106 |
| branch, `head: 'async'` (bench/lean/configs/weather.vite.config.js) | 76 / 24% / 94 |

(the re-run, at load 1.2–1.6. The first batch, at load 3.0–7.3, gave 112 / 143, 128 / 166, 144 / 164 and 92 / 136, in
the order above)

Weather JS, gzip -9, what index.html loads:

| build | scripts | JS gzip | HTML gzip | CSS gzip |
| --- | --- | ---: | ---: | ---: |
| main (`firstPaint: false`) | module `index-*.js` 46.1 KB raw | 18,693 B | 1,604 | 3,896 |
| main, early script on | module 46.5 KB + `sinter-head` 3.8 KB + `index-head` 0.3 KB | 21,050 B | 1,671 | 3,896 |
| branch (block or async) | classic `sn-rt-c-*.js` 22.2 KB raw (9,427 gz) + `index-c-*.js` 8.2 KB raw (3,179 gz) | 12,606 B | 1,665 | 3,896 |

Verdict, unthrottled cold: Caley's win holds. Text comes 40–90 ms sooner on mail, calendar, tasks and settings
against both mains. Contacts trails main + levers by 9 ms. Search is level. RealWorld is level within about ±13 ms,
which is 1–2 frames: home and profile are sooner, register and article later, as in §8s. Weather: main wins by a
frame or two. Main without the early script paints at 60 ms with its text at 92. The branch paints at 76–84 ms, with
its text at 94 with `async` and 106 with `block`. The branch still loads 33% less JS (12.6 against 18.7 KB gzip).

### Repeat visit (warm HTTP cache)

`REPEAT=1 node ff5.mjs`: a first load, then 2.5 s, `about:blank`, and the timed second load in the same context.
Throttled (4× CPU, 150 ms, 1.6 Mbps), as ff5.mjs does without `FAST`. **Plain HTTP/1.1 straight to the backends
(Caley 3301–3303, serve.mjs 3311–3324), not through the h2 proxy**: Chrome does not cache responses from the
self-signed proxy. Hashed assets are `max-age=31536000, immutable` on both servers, and the pages are `no-cache`
(Caley also sends an etag). Runs: weather 9, RealWorld and Caley 7. FCP / first frame / 98% text, ms.

| Caley, repeat | main | main + levers | branch |
| --- | --- | --- | --- |
| mail | 348 / 5% / 706 | 384 / 5% / 689 | 456 / 91% / 667 |
| calendar | 308 / 3% / 427 | 296 / 3% / 435 | 364 / 100% / 360 |
| contacts | 308 / 100% / 297 | 312 / 100% / 313 | 348 / 100% / 328 |
| tasks | 288 / 21% / 418 | 276 / 21% / 425 | 304 / 21% / 434 |
| settings | 300 / 17% / 386 | 256 / 17% / 333 | 336 / 100% / 325 |
| search | 300 / 100% / 296 | 284 / 100% / 283 | 324 / 100% / 341 |

(load 2.0 at start, 2.2 at end)

| RealWorld, repeat | main | branch |
| --- | --- | --- |
| home | 328 / 24% / 387 | 348 / 100% / 342 |
| login | 292 / 100% / 284 | 280 / 100% / 277 |
| register | 268 / 100% / 256 | 276 / 100% / 272 |
| article | 300 / 14% / 370 | 312 / 100% / 352 |
| profile/ada | 296 / 24% / 340 | 312 / 100% / 354 |

(load 1.9 at start, 7.2 at end: noisy)

| Weather, repeat | FCP / first frame / 98% text |
| --- | --- |
| main | 252 / 24% / 495 |
| main, early script on | 264 / 24% / 471 |
| branch, `block` | 264 / 24% / 439 |
| branch, `async` | 248 / 24% / 437 |

(load 1.6–3.0)

Verdict, repeat visit: the race changes. On a warm cache the branch's first paint comes later than main's on every
Caley page (28–108 ms later than the better main) and on most RealWorld pages. That paint, though, often holds all the text (91–100% on
mail, calendar, settings, search, and RealWorld home, article and profile), while main's first paint holds a frame
with 3–24% of it. Text completes sooner on the branch on Caley mail, calendar and settings (by 8–67 ms against the
better main), on RealWorld home, article and login, and on weather (by 34–58 ms). Main wins Caley contacts (by 31 ms), tasks
(by 16) and search (by 45–58), and register (by 16) and profile (by 14) on RealWorld. Margins are at most
67 ms, smaller than cold, and the RealWorld batch was noisy.

### Lighthouse 12.8.2

Mobile default (simulated slow 4G, 4× CPU; `--emulated-form-factor desktop` is ignored), performance only, 3 runs
interleaved by build, medians, all runs at load ≤ 1.6. Plain HTTP. RealWorld uses serve.mjs (gzip). Weather uses
weather-lh.sh (uncompressed, Flask-like). Caley is served by the backends on 3301–3303, signed in by
`--extra-headers '{"Cookie":"<demo session>"}'`: each run reached `/en/mail/?account_id=demo-work&mailbox=INBOX` with
no 4xx. Columns: score (each run) / FCP / LCP / TBT / CLS / SI, ms.

| RealWorld | main | branch |
| --- | --- | --- |
| home | 99 (99,99,100) / 1,399 / 1,599 / 10 / 0 / 1,399 | 99 (99,99,99) / 1,508 / 1,959 / 2 / 0 / 1,508 |
| article | 99 / 1,505 / 2,107 / 6 / 0 / 1,505 | 99 (98,99,99) / 987 / 2,262 / 0 / 0.003 / 987 |
| login | 100 / 1,353 / 1,504 / 0 / 0 / 1,353 | 100 (100,100,99) / 1,052 / 1,698 / 0 / 0 / 1,052 |
| profile | 99 / 1,353 / 1,907 / 6 / 0 / 1,353 | 99 / 1,503 / 2,106 / 0 / 0 / 1,503 |

| Weather | score / FCP / LCP / TBT / CLS / SI |
| --- | --- |
| main | 100 / 1,202 / 1,502 / 0 / 0 / 1,202 |
| main, early script on | 100 / 1,352 / 1,654 / 0 / 0 / 1,352 |
| branch, `block` | 100 / 1,203 / 1,504 / 0 / 0 / 1,203 |
| branch, `async` | 100 / 1,201 / 1,502 / 0 / 0 / 1,201 |

| Caley | main | main + levers | branch |
| --- | --- | --- | --- |
| mail | 72 (70,72,74) / 2,899 / 5,151 / 209 / 0.046 / 2,899 | 78 / 1,970 / 5,055 / 176 / 0.046 / 1,970 | 86 (82,86,86) / 2,291 / 3,359 / 201 / 0.046 / 2,291 |
| calendar | 72 / 2,279 / 2,665 / 78 / 0.567 / 2,279 | 73 / 1,517 / 2,888 / 17 / 0.567 / 1,517 | 74 / 1,776 / 2,471 / 59 / 0.569 / 1,776 |
| contacts | 99 / 1,714 / 1,864 / 7 / 0 / 1,714 | 99 / 1,175 / 2,116 / 27 / 0 / 1,175 | 100 / 1,055 / 1,714 / 1 / 0 / 1,055 |
| tasks | 95 / 1,970 / 2,645 / 36 / 0.039 / 1,970 | 97 / 1,256 / 2,495 / 10 / 0.039 / 1,256 | 99 / 1,419 / 2,077 / 8 / 0.039 / 1,419 |
| settings | 96 / 2,120 / 2,347 / 5 / 0 / 2,120 | 97 / 1,361 / 2,414 / 0 / 0 / 1,361 | 99 / 1,356 / 2,163 / 0 / 0 / 1,356 |
| search | 97 / 1,974 / 2,270 / 51 / 0 / 1,974 | 98 / 1,401 / 2,266 / 13 / 0 / 1,401 | 100 / 1,358 / 1,788 / 0 / 0 / 1,358 |

Verdict, Lighthouse: Caley has the best score on every page against both mains (mail 86 against 72 and 78; tasks 99
against 95 and 97), with the lowest LCP on every page (mail 3.4 s against 5.2 and 5.1). Main + levers has the lower
FCP on mail (1,970 against 2,291), calendar (1,517 against 1,776) and tasks (1,256 against 1,419). Calendar's CLS
of 0.57 is the same on all three builds: the app's, not the branch's. RealWorld scores are level (99–100). The
branch has the lower FCP on article (−518 ms) and login (−301), but higher FCP on home (+109) and profile (+150), and
higher LCP on all four (+155 to +360 ms). Lantern's estimate puts its two blocking scripts (runtime + page) ahead of
the paint, where main's early script is small. Weather is a tie at 100: FCP 1,201–1,203 ms on the branch and on main
without the early script, and 1,352 with it.

### Builds and commands
- Weather worktrees: `git worktree add --detach .work/wt-head 1e4167d` and `.work/wt-main origin/main` (f4832e5).
  Main has no `examples/weather`, so `git archive a4c60d2 examples/weather | tar -x -C wt-main` put the app into
  wt-main as first written, with `firstPaint: false`. Both worktrees got `node_modules` -> repo symlinks and passed
  `npm run build`. Then `cp -a examples/weather/node_modules`: its `@tiaforge-ui/sinter -> ../../../..` symlink
  resolves to the worktree root. Build:
  `SINTER_STRICT=1 vite build [-c cfg] --outDir .work/<d> --emptyOutDir` into `wx-head` (own config), `wx-head-async`
  (`-c ../../bench/lean/configs/weather.vite.config.js`), `wx-main`, and `wx-main-fp` (`vite.fp.config.js`: the same
  config without `firstPaint: false`). Both worktrees were removed afterwards and the dists kept.
- Serving: Caley `tools/caley/serve.sh 3301=caley-m1 3302=caley-main 3303=cm-l3`. Static
  `tools/realworld/serve.mjs` on 3311/3312 (RealWorld) and 3321–3324 (weather). `h2proxy.mjs` on 43xx -> 33xx.
  API `bun api.mjs` on 8000.
- `FAST=1 [CALEY=1] node ff5.mjs 9 name=https://localhost:43xx ... -- <paths>`, through `$S/bm-batch.sh`, which
  waits for load < 2 (at most 10 min). Results: `$S/bm-fast-{wx,rw,caley}.txt`.
- Repeat visit: `$S/bm-chain3.sh`, which is
  `REPEAT=1 [CALEY=1] node ff5.mjs 7|9 name=http://localhost:33xx ... -- <paths>` per app, plus the weather re-run.
  Results: `$S/bm-fast-wx2.txt`, `$S/bm-rep-{wx,rw,caley}.txt`.
- Lighthouse: `N=3 $S/bm-chain2.sh`, interleaved per run, with a load check before every run. RealWorld uses
  `.work/lh-rw.sh` (a copy of lh.sh with `login` -> /login and `profile` -> /profile/ada; PORT=3313). Weather uses
  `weather-lh.sh` with PORT=3325 and CDP=4325. Caley runs
  `lighthouse http://localhost:330x/en/<page>/ --throttling-method simulate --emulated-form-factor desktop
  --extra-headers '{"Cookie":"id=..."}' --only-categories performance`, with the cookie from `$S/bm-cookie.mjs` (it
  clicks "Enter the demo" in Playwright). Medians come from `$S/bm-lhagg.mjs`. Reports are in `$S/bm-lh/`; the table
  is in `$S/bm-lh-table.txt`.
  A first pass was discarded: the load-wait loop overwrote the run counter, so runs overwrote one another.
  It is kept in `$S/bm-lh-bad/`.
- `$S` = /tmp/claude-0/s/733874447259/scratchpad.

## 8v. Lighthouse's LCP on RealWorld (2026-12-13)

§8u had the branch's Lighthouse LCP 155–360 ms behind main's on all four RealWorld pages, while FCP was sooner on two of them. Chrome's own LCP does not agree. Measured with PerformanceObserver at 4× CPU, 150 ms and 1.6 Mbps over HTTP/2, 9 runs, the branch's LCP is sooner on article (1,104 against 1,148 ms), login (688 against 832) and profile (908 against 968). Home is level within noise (98% text 1,040 against 1,024). The LCP element is the same in both builds: an article preview's description on home and profile, the article body's first paragraph, and login's static "Sign in" h1.

The cause is in Lantern. Its LCP graph holds every request that ended before the *observed* LCP, plus the evaluation of scripts that ran before it. On localhost that paint comes at 100–250 ms, after `load`. So the graph also holds what loads at `load`: the deferred fonts stylesheet and its faces, and the runtime's lazy chunks (`rt-act`, `rt-layers`, `rt-qlink`, `sn-nav`, requested once the first render is done). Lantern ties each such request to the script that started it. The fonts loader (`FONTS`, run at `load`) was in main's 3.5 KB head script but in the branch's deferred, low-priority page script, 30 KB on article. Every branch run's critical path was document → page script → `fonts.css` → `lora-latin-*.woff2`, against main's document → `sinter-head` → `fonts` → `lora`. Main's own LCP is bimodal for the same reason: home 1,652 or about 1,954–2,104, depending on whether Lora finished before the observed paint. §8u's main home median of 1,599 was the low mode.

Change: where a page has an early-requests script, the fonts loader goes into it. The stylesheet's URL comes from the build, because the script runs before the parser reaches the `<noscript>`. It still waits for `load`. Lighthouse, 5 runs, LCP before → after: home 1,956 → 1,874 (main 1,954), profile 2,110 → 1,937 (main 1,907), article 2,257 → 2,209 (main 2,000). Login is bimodal in both builds, 1,544 / 1,691 (main 1,504). Scores stay 99–100. Real, 15 runs head to head: login 688 → 692, profile 912 → 908, article 1,088 → 1,048, which is level. What Lantern still charges on article and login: the runtime's lazy chunks behind the runtime's evaluation (about +150 ms; main preloads its chunks at high priority in the head), and a simulation that shares bandwidth evenly over 6 HTTP/1.1 connections, where the three font preloads and the first-frame scripts compete with the page script. Chrome prioritises them. Preloading the lazy chunks in the head was not tried: §8r and the `AFTER_LOAD` note found head preloads taking bandwidth from the page script on Caley.

## 8y. Named access: no state read from `window` by name (2026-12-13)

A browser gives `window` a property for each element with an `id` (and a `<form>`, `<img>`, `<embed>`… `name`), on
the prototype chain below `Window.prototype`: a global that is not an own property of `window` reads the element.
The scripts read several such globals that were only defined in some builds or at some moments, and page content can
hold elements with any `id` (user content, Markdown that keeps `id`, a binding of `id` to data). Confirmed in
Chromium: on a first-frame page `<a id="__snFFLink" href="/x">` was clicked at mount (rt.ts `boot`) and at `load`
(ff.ts), and `<div id="__snER">` made `terminal` throw on every request of a page without an early-requests script.

Inventory (src/lean and the code vite.ts writes):

- Build-time flags, `globalThis.__snNo_<flag>` (61: generate.ts `on`, and `env`, `tokens`, `apis`, `retry`): defined
  only where true, so the shared runtime, the navigation, swap and lazy scripts and the first-frame script read the
  rest at run time (RealWorld: 21 names in sn-rt-c alone; an `<img name="__snNo_ff">` dropped the hand-over).
- Hand-over state between scripts: `__snER` (early-requests script to net.ts), `__snFF`, `__snHeld`, `__snFFLink`
  (ff.ts to rt.ts), `__snAppC`/`__snAppE` (vite.ts `once`: an element kept the app's config module from running),
  `__snTT` (the Trusted Types policy, `??=`: an element stood in for it and every lazy load threw), `__snswapP` (the
  swap script's load, `??=`). No `__snPage` exists.
- Safe as they are: `__snLd` (a top-level `var` in each script that has the loader: hoisted, an own property before
  anything reads it; `__snLdB` is written by that script before any read), `__snVt` (`var`), and the IIFE globals
  `__snrt`, `__snnav`, `__snff`, `__snswap`, `__snp_*`, `__snc_*`, `__snl_*` (`var` at the top of their script, read
  after it ran). `__snFFDebug` is a console switch: now read as `=== true`.
- Browser objects that are absent in some browsers: `trustedTypes` (the loader now checks `createPolicy` is a
  function); `navigation` and `NavigateEvent` (rt-swap.ts also requires `NavigateEvent.prototype.sourceElement`;
  rt-morph/rt-reveal only read optional fields; left as they are).
- Test hooks: src/testing/lean.ts sets the flags as globals while a page is mounted (vitest, from source); the dev
  server serves the runtime from source with no defines, so there the flags are still read (undefined: all on).
  Neither is production output.

Fixes: `flags(define)` (vite.ts) sets every name of `FLAG_NAMES` (generate.ts; generate throws on a flag of `on` not
in it) to `'false'` where the script's define does not make it `'true'`, in every re-bundle (page scripts, shared
runtime, navigation, swap, lazy, first-frame script and tables). False is what an undefined global meant, so behaviour
is unchanged and the minifier folds the checks. The hand-over state is one object at `globalThis[Symbol.for('sinter')]`
(share.ts `handed()`, vite.ts `SN` in the written code): `er`, `ff`, `held`, `link`, `appC`, `appE`, `tt`, `swap`,
next to the existing `Symbol.for('sinter.swapping')`/`('sinter.pages')`. A Symbol key is out of named access's
reach and needs no ordering between scripts (unlike a `var`, which only shields what the declaring script runs before).
Readers check types anyway: `er instanceof Map`, `typeof ff == 'function'`, `Array.isArray(held)`.

Checked in test/vite/clobber.test.ts: no `__snNo_` and none of the old names in any built script, and in Chromium,
pages whose content has an element named after each of them (and after every flag) behave as without: a first-frame
page (no click by itself, its handlers and branch once, the app modules once), a page without an early-requests
script (its request sent, its data shown), and swaps between them. It failed before (the first-frame page navigated
to `/x`; the other page never showed its data).

`fit`/`bindFit` with `__snNo_swap` (the review's ~0.6 KB on weather): already gone. Weather's shared runtime has no
swap path (`LEAN_NOMIN=1`: no `fit`, `bindFit`, `adoptable` or `KEPT` in any script); nothing to gate.

Bytes (gzip -9, the scripts a page loads), before -> after: RealWorld home 24,654 -> 24,432 (early-requests script
1,363 -> 1,378, shared runtime 17,767 -> 17,523, page 5,524 -> 5,531); weather 12,692 -> 12,653 (runtime 9,513 ->
9,454, page 3,179 -> 3,199). The flags that were read at run time now fold away.

## 8x. The first frame is the first render, checked (2026-12-13)

A review reproduced four ways in which the first frame (§8r, §8t) drew something the runtime's first render did not
(Chromium, built as test/vite/first-frame.test.ts builds, body HTML at the first frame against after the runtime's
first render), and one in which the hand-over then ran a held click on another item. Each is now a failing-first test
in test/vite/first-frame-equal.test.ts:

- Sort locale. With `configure({ locale: { get: () => 'sv' } })` and messages (`$lang` 'en'), a list `order="name"`
  of Zeta, Äpple, Alpha: the first frame sorted with `$lang` (Alpha, Äpple, Zeta), the runtime with the app's source
  (Alpha, Zeta, Äpple); a click held on row 2 then ran on Zeta. Now one sort, `share.ts` `sortBy`, with one locale
  rule: `loc()` the app's locale source, else `$lang`, else the browser's (`l || undefined`). The runtime passes
  `appConfig.locale?.get()`; the first frame its build's knowledge: the page's `$lang`, or, where the app sets its own
  source (project.ts `configuresLocale`, passed to the generator as `appLocale`, table value 1), a locale it cannot know
  before the app's config runs: comparing two strings then throws `NO`, so that resource is unknown and what reads it
  is the page script's (as is `$locale`). A list of numbers, or of one item, is still drawn.
- `new Intl.Collator(null)`. A page without messages that sorts strings has `lang` null in its tables; the constructor
  threw a TypeError and the outer catch emptied the whole first frame (RealWorld's article comments on a page-load
  cache hit with two or more). The same rule maps null to undefined.
- A signed-out resource's `then`. The runtime runs it in the first render's task (rt.ts `load`, signed out); the first
  frame did not, and literal-field pruning had removed the branch the `then` opens. The tables now flag a resource's
  `then` (`flags & 2`); signed out with one, the first frame draws nothing of the page (signed in, it is drawn as
  before, the `then` running after the response, after the first render).
- `total` missing from embedded data: NaN (`+pick(e, tot)`) against the runtime's null. Both now store a response
  through `share.ts` `received` (data by `select`, total as a number or null) and `inR` (a list an array, ordered),
  the runtime in `store`/`fill`, the first frame for embedded data, the cache's entry and signed out.

The hand-over (ff.ts `handOver`) mapped a held node by position and checked only `nodeName`. It now moves a held
click, the focus, a typed value or the held link only within an anchor the page rendered node for node as the first
frame drew it (`isEqualNode` over the anchor's nodes and its end); elsewhere the held node stays the old, detached
one, which the runtime's replay skips (`isConnected`): dropped, logged with `__snFFDebug` (set by the dev module).
Test: the embedded data changed under the held runtime, row 2 holds another item; the click is dropped, a later
click works.

Machine-checked equivalence:

- `src/lean/ff-check.ts` `ffDiff(first, then, drew)`: the two bodies agree on all the first frame drew. What it drew
  comes from the first frame itself in a build for the check (`globalThis.__snFFCheck`, defined by vite.ts from
  `SINTER_FF_CHECK=1`; false otherwise, the code folds away): `drew = { a: root anchors drawn, no: root elements whose
  binding it left (-1: all) }`, plus the generator's `part` (root elements with a binding the tables leave out). Anchors
  it did not draw and those roots' own attributes and text are not compared.
- render()'s first-frame mode (`firstFrame`, `SINTER_FF=1`, `SINTER_FF=log:<file>`; src/testing/lean.ts): generates
  the page's first-frame module, runs it in the page's environment (URL, storage, clock) before the page mounts, and
  rejects where `ffDiff` finds a difference. On for all of test/behaviour (test/lean-skips-setup.ts). Of the
  behaviour suite, recipes and test/testing, 3,227 renders (from 261 call sites in 67 files) have a first frame; 3,225
  draw something. Before the fixes below, 9 differed: a class toggled off wrote `class=""` (4 in
  constant-differential, components, selection; the runtime checks `contains` first, the first frame now too), a
  closed dialog inside a template was drawn (rendering, component-scripts: its bindings wait for it to open, so the
  generator now leaves them out), data embedded outside the head was drawn (security: the runtime reads only a
  script in the head, the first frame now too); and one test counted the first frame's `removeProperty` calls
  (style-groups; that test opts out). Now 0.
- RealWorld e2e (`tools/realworld/run-e2e.sh`, `FF_CHECK=1` by default): builds with `SINTER_FF_CHECK=1`, puts a
  hook first in each first-frame page's head (`ff-check.mjs inject`: `__snFFDebug`, the `ff` setter on the handed
  object wrapped, `ffDiff` at the hand-over and again after a microtask), reports each page load to a collector on
  `FF_PORT` (4175) by `sendBeacon`, and `ff-check.mjs report` fails the run on any difference or on no report.
  140/140, `FIRST FRAME checked=175 drawn=175 pages=41 differ=0`.

Bytes (gzip -9; a two-page build like the test's, a sorted list and a token resource): `sn-ff-c` 4,550 -> 4,738
(+188: the identity check at the hand-over, the shared `received`/`inR`, the locale rule, the `then` flag, the class
check, the head-only embedded data), shared runtime 9,715 -> 9,763 (+48); the tables unchanged (`part` only in a check
build).

## 8w. Why the repeat visit paints later (2026-12-13)

§8u's repeat visit, taken apart: Chrome traces of the second load (`devtools.timeline`, `v8`,
`disabled-by-default-v8.compile`; 4× CPU, 150 ms, 1.6 Mbps, HTTP/1.1, 5 loads per build and page, main-thread self
time from the start of the HTML's parse to FCP, medians). Builds: this branch at bc097a7 and main + levers (`cm-l3`).

| ms before FCP | branch | main + levers | where the branch's extra time goes |
| --- | ---: | ---: | --- |
| contacts (first frame) | 151 | 119 | code cache written 16 (main 3), first frame drawn 10, runtime 4 |
| calendar | 186 | 69 | page renders 48 (its script 20, bindings 28), code cache 22 (main 4), style + layout 34 (main 16) |
| tasks | 144 | 80 | code cache 24 (main 4), page script and bindings 24, style 19 (main 15) |
| mail | 319 | 127 | style 46 (main 22), page renders 67, layout 12, code cache 7 |
| RealWorld login (first frame) | 63 | 58 | the same within noise (FCP 260 against 269 in the traces) |

Three causes, in order of size:
- **The second visit compiles and writes the code cache before the paint.** Chrome writes a script's V8 code cache
  on its second run and reads it from the third. A classic script's cache is written right after it runs, in the same
  task (`v8.produceCache`: the shared runtime's 196 KB cache 2–15 ms, contacts' page script 145 KB 2–11 ms, the
  first-frame script and tables 3–5 ms), so on the branch it is before the first paint. Main's module scripts write
  theirs (`produceModuleCache`: 25 ms for the page module, 16 for vendor) after their first frame. On the third visit
  every script reads its cache (the runtime runs in 0.4–2.3 ms) and the cost goes.
- **On a page without a first frame, the page renders before the first paint.** The page's `async` script is cached,
  so it runs during the parse and binds each root as the parser passes it (spec, "It renders as the parser goes"),
  and the first paint comes after the whole render, with its style and layout: calendar's week, mail's list. Main
  paints its shell first (3–5% of the text) and renders afterwards. This is why the branch's first frame holds
  91–100% of the text. It is the design, not a stall.
- **On a first-frame page the first frame's own cost.** The parser-blocking script and tables, the draw (10 ms) and
  the runtime's evaluation (deferred, it runs in the parse's last task) come before the first paint. The page's
  script does not hold the paint: Chrome yields to rendering between deferred scripts, and in the traces the first
  frame's picture is painted between the runtime and the page's script.

**The trade, measured** (ff6.mjs = ff5.mjs plus CLS and LCP observers and `REPEAT=n` warm-up loads; 7 runs; FCP /
text in the first painted frame / 98% text / LCP / CLS (worst run), ms):

| second visit | branch | main + levers |
| --- | --- | --- |
| mail | 468 / 6% / 799 / 512 / 0.046 | 396 / 5% / 841 / 624 / 0.001 |
| calendar | 400 / 100% / 392 / 400 / 0 | 312 / 3% / 507 / 508 / 0 |
| contacts | 344 / 100% / 316 / 384 / 0 | 316 / 100% / 314 / 316 / 0 |
| tasks | 320 / 21% / 448 / 448 / 0.039 | 280 / 21% / 410 / 416 / 0.039 |
| settings | 324 / 100% / 348 / 376 / 0 | 284 / 17% / 382 / 392 / 0 |
| search | 316 / 100% / 372 / 316 / 0.001 | 292 / 100% / 292 / 292 / 0 |

(load 1.4 at start, 1.8 at end)

| third visit (code cache read) | branch | main + levers |
| --- | --- | --- |
| mail | 284 / 4% / 601 / 460 | 344 / 5% / 717 / 616 |
| calendar | 328 / 100% / 334 / 344 | 308 / 3% / 396 / 404 |
| contacts | 344 / 100% / 340 / 344 | 364 / 100% / 360 / 364 |
| tasks | 300 / 21% / 436 / 444 | 280 / 21% / 415 / 424 |
| settings | 316 / 100% / 318 / 328 | 272 / 17% / 325 / 340 |
| search | 316 / 100% / 328 / 316 | 308 / 100% / 345 / 308 |

(load 1.8 at start, 12.6 at end: another session's run began during the last pages. Traces of the third visit, 5
loads: contacts 88 ms before FCP on the branch against 122 on main, FCP 329 against 379)

Verdict: where the branch's first paint is later, it is mostly a paint of a different thing. On calendar and
settings main's earlier paint is its shell (3–17% of the text), and the branch's LCP and full text come 7–115 ms
sooner on both visits, CLS 0 on both builds. Mail: full text and LCP sooner on the branch (by 42 and 112 ms). The real losses are small:
contacts and search, where both paint all the text, by 24–80 ms on the second visit, level or ahead on the third;
tasks, by 20–40 ms on both visits (runtime and page script, no first frame). Tasks' CLS (0.039) is main's; mail's
0.046 (main 0.001) was not looked into (since: §8zd).

**Tried: the page mounts after the first frame's paint** (branch `repeat-yield-experiment`, ef29c51..39bb62c, not
kept). Where the first frame drew all of the first render and had not been painted when the page's script ran, the
runtime mounted after the next animation frame (`__snFFWait`), held interactions and early-request responses waiting
for it. Second visit, 13 runs: contacts 348 → 344, settings 332 → 324, search 316 → 336 (an earlier 7-run pass: 360
→ 312, 312 → 308, 324 → 328); RealWorld, 11 runs: login 260 → 268, register 276 → 264. Cold (h2, 11–13 runs):
contacts 744 → 736, settings 808 → 800, login 672 → 672, register 672 → 668. Within noise both ways: the traces
show why, the paint already comes before the page's script in most loads (above). Suite and test passed with it
(346 files; a test that the mount comes a frame after the draw failed without it).

Not tried, and why: writing the code cache on the first visit needs a service worker (Chrome writes the cache of
scripts a worker caches at install); yielding before a page without a first frame renders would paint its shell
first, as main does, and move its text and LCP later by at least a frame's style and layout, the trade the design
rejects. Scripts: scratchpad `rep-trace.mjs` (trace of the timed load; `WARM=n`), `rep-sum.mjs` (self time to FCP),
`rep-ana.mjs` (timeline), `ff6.mjs`.

## 8z. Byte work, and Solid's weather figure corrected (2026-12-13)

Another session's byte work (branch `claude/dazzling-faraday-50ytwy`), merged here and checked:
- **Guards the minifier could not fold, gone:** the `$now` clock, the model's debounce tail, `pp` in `list()`.
- **More per-page flags** in generate.ts's `on` table: simple rows (`rows`), lazy modules (`lz`), early requests
  (`er`), key filters (`kmod`, `klet`), reach checks (`conds`), persisted models (`mp`), `$f` (`f`), the sign-in guard
  (`si`), streams (`sse`, `fed`), constants (`fx`), low priority (`lo`), text marks (`tmark`), morph roots (`vt`) and
  key kinds (`kfn`, `kfl`, `kid`); `share` exact (`mayShare`: resources whose URLs start with literals that cannot
  begin the same string share no request); the refresh clock and the pager's and `total`'s `$meta` fields behind
  their flags; `acache` (a 401 clears the page-load cache) only where a page caches.
- **`typing` narrowed:** the clause "a resource and any text model" went; what is left (a typed `$url` write, a text
  model whose written path is a resource's dependency or reaches one through the path table, a resource whose code
  reads a typed state field) is the runtime's own condition for a resource to reload in a keystroke's flush (`spread`:
  a reach entry or the written node itself; a resource reached only through another resource's `$r` reloads after
  that one's response, past the keystroke's microtask). Kept as is.
- **One flight (`prog`), merged and then removed:** binding a small document's roots at DOMContentLoaded instead of as the parser passes them lets a paint come between parsing and binding; test/vite/reserve.test.ts failed 1 in 8 under CPU load with it, 0 in 28 without (the reviewing session, e745166). The progressive pass stays.
- **One script** for a build of exactly one page with a blocking head and nothing loaded later (`ONE`), no
  `@view-transition` prelude in a one-page build, `generatedCode: { symbols: false }` on the runtime.
- Found while checking: `lz` was off on a page whose only lazy load is its closed dialogs' later module, so a deploy
  that removed that script was reported as "did not load", not stale; and that report's `detail.error` was a promise
  (`callError` unawaited in `late`). Both fixed, with a Chromium test.

Weather, gzip -9 of `dist/assets/*.js` (the copy of the benchmark's app, its own config and the same with `head: 'async'`):

| build | blocking head | `head: 'async'` |
| --- | ---: | ---: |
| main (§8u, `firstPaint: false`, not re-measured) | 18,693 B | – |
| this branch before the merge (ac11466) | 12,693 B (two scripts) | 12,693 B |
| merged | 9,743 B (one script) | 10,061 B (runtime + page) |
| with e745166 (no `prog`; hold script for async) | 9,849 B (one script) | 10,140 B (453 B hold + 9,687 B async page) |
| Solid / Preact / VanJS (the benchmark's builds, JS only) | 9,261 / 10,106 / 5,767 B | |

Against main: −48% with a blocking head, −46% with `async`, past the goal of about a third (§1). RealWorld's shared
runtime went from 17,557 to 16,409 B (the other session's figure). Solid's figure: the benchmark session's write-up
gave "Solid ≈5.3 KB" as 9.2 KB of JS and CSS less a 3.9 KB shared stylesheet, but the benchmark counts no stylesheet:
the 9.2 KB is Solid's JS, its runtime ≈3.9 KB and the app ≈5.3 KB. §1, §3 and §5 now say 9.3 KB. RealWorld e2e 140/140
with the first-frame check (175 frames, none differ); the weather suite 22/22 in both head modes.

## 8za. Direct code measured; the path table wired at build (2026-12-13)

**Direct code instead of binding tables does not pay.** Two hand-edited spikes on the weather page (blocking head,
9,849 B at the time, every behaviour kept, the benchmark's 22 tests plus behaviour probes): bindings as generated
code with the runtime's primitives unchanged came to 9,567 B, of which 133 B was the path finder's slow walk (now
gone for every page, `P` in rt.ts); direct code by itself about 150 B (1.5%). The interpreter it removes is about
195 B gzip and the page part grows. Not done. (That is pages: rows differ, where one template's code serves every row
of a list and its memory per row counts more than its bytes: §8zc.)

**What pays is leaving out runtime paths by page facts.** The second spike went on to 7,594 B with every behaviour
kept: static effect wiring (566 B), events/hold/model (307), resource loader (255), list (241), unused scope fields
(178), empty marker ranges (132), smaller steps. With behaviours dropped it reached 5,672 B and still passed the
benchmark's 22 tests (list moves and focus 540 B, the request core's checks 400, the early-submit hold 204, the
editable and modifier checks 201, progressive binding 160, reloads on pageshow/online 153, abort and `sn-error`
126): that suite cannot tell 9.8 KB from 5.7 KB, so `test/vite/weather-behaviour.test.ts` now asks for them.

**Done from it:**
- Marker ranges: an anchor's end is the next node in a clone, and on a page with neither a first frame nor a swap
  (`A`, `P`); a row's or branch's range ends at its last node.
- The wired path table (the spec's lean section, "A wired path table"): `wire` in generate.ts, the wired way of
  `mark`/`spread`/`state` in rt.ts, flags `ins` (no write inside a value an effect reads) and `wired`. Tests:
  `test/lean-wire.test.ts` (every write list against every dependency list, as the compiler's table gives it),
  `test/vite/wired-mixed.test.ts` (a wired page and one with the compiler's table in one build, with and without
  swap), and the behaviour suite, which runs the wired way on every page that qualifies.

| weather, gzip -9 | blocking head | `head: 'async'` |
| --- | ---: | ---: |
| before (4cd9ceb) | 9,718 B | 10,013 B |
| marker ranges | 9,636 B | 9,936 B |
| wired table | 9,258 B | 9,556 B (9,103 + 453 hold) |
| Solid / VanJS | 9,261 / 5,767 B | |

RealWorld gets nothing from the wired table: each of its seven pages has a list with simple rows, so none is wired
and its shared runtime is the same size (16,482 before, 16,481 B after).

**The spike's other steps, as switches.** The spike's figures for the resource loader (255 B), the list (241),
events and model (307) and the scope fields (178) were mostly hand work that no page fact decides: helpers with one
caller left inlined, the list rewritten for this page's one list (its item name, its key, rows as arrays). What a fact
does decide is in: a quiet reload only with a clock or a stream; a loader's `url` and `page` only where write-through
or a pager reads them; a load with nothing to settle after it as one promise; the page scope's `$url`, `$f`, `$now`,
`$m`, `$d` only where an expression reads them (flag `cm` for `$m`); the request core without retry, tokens and cache
clearing. Weather 9,258 -> 9,110 B (async head 9,556 -> 9,401 B), RealWorld's shared runtime 16,481 -> 16,430 B.

**A second minifier over the built script (measured, not built in).** The bundler's minifier does not inline a
function with one caller or drop an unused parameter; others do. On the built weather script (9,110 B): swc
(`compress: { passes: 3 }`) 8,756 B, uglify-js 8,800 B, terser 8,864 B (node's gzip, level 9). On RealWorld: shared
runtime 16,481 -> 15,933 B and the index page's script 5,259 -> 5,194 B with swc. The benchmark's 22 tests pass on
the swc output. It would be a new dependency or a hook for the app to pass one.

## 8zb. swc as a second minifier, built in (2026-12-14)

**Built in, after oxc.** Each classic script's final text (with the compile hint, the view-transition prelude, the
fonts, the preloads and the loader put before the bundle's code) goes through swc before its name is hashed, and the
script keeps the smallest by gzip of oxc's output and two swc runs: swc's defaults (`compress: { passes: 3 }`) and the
same without inlining (`inline: 0, reduce_vars: false`). `squeeze` in vite.ts; the spec's lean section, "The second
minifier". `@swc/core` is an optional peer dependency (sinter's own devDependency): an app without it builds as before.

| gzip -9, B | today (oxc) | oxc then swc (built) | swc alone (rolldown `minify: false`) |
| --- | ---: | ---: | ---: |
| weather, blocking head | 9,110 | 8,771 | 8,757 |
| weather, `head: 'async'` (page + hold) | 9,401 | 9,083 | 9,069 |
| RealWorld shared runtime | 16,430 | 15,864 | 15,875 |
| RealWorld home, first load (er + rt + page) | 23,348 | 22,620 | 22,626 |
| RealWorld article, first load (er + ff + tables + rt + page) | 53,149 | 52,091 | 52,099 |
| RealWorld, every script | 102,474 | 100,249 | 100,236 |
| Caley shared runtime | 18,034 | 17,634 | 17,604 |
| Caley en/mail, first load (rt + page) | 88,608 | 87,741 | 87,707 |
| Caley en/calendar, first load | 51,738 | 51,240 | 51,212 |
| Caley, every script | 1,059,170 | 1,050,234 | 1,049,706 |

Every page of the three apps is smaller (RealWorld's seven by 0.7-1.1 KB, Caley's sixteen by 0.3-0.9 KB). The two
ways differ by less than 0.2%, so oxc stays: with it a script never grows (oxc's output is one of the candidates), an
app without `@swc/core` keeps today's output, and `LEAN_NOMIN` and `LEAN_NOSWC=1` mean what they say.

**Why two swc runs.** swc's defaults made Caley's mail page 700 B larger (70,646 -> 71,343) while its text shrank by
3.6 KB: inlining and `reduce_vars` (one-caller functions and single-use values put in their place) spread similar code
apart, and gzip found fewer matches; `hoist_funs` and `hoist_vars` (off by default) do the same. Without inlining the
page is 509 B smaller instead. On the runtimes the defaults win (RealWorld's 16,401 -> 15,817 against 16,128), so each
script takes the better; 15 of Caley's 91 scripts take the second (measured over the built files).

**Build time** (the swc step measured in the process; whole builds vary by more than that on this machine): weather
about 0.1 s of a 1.1 s build, RealWorld 0.5-0.8 s of 2.6 s, Caley 4.9-5.5 s of 35 s (its lazy scripts: openpgp and
the mail parser). swc alone costs about the same.

**Options checked.**
- `toplevel` (compress or mangle): drops `var __snrt` and `var __snLd` (no reader in the script), which every other
  script reads; off. The build also refuses a result whose top-level names differ from the input's.
- swc renamed a `var` inside a top-level `try` (the view-transition prelude's `__snVt`), which is a global: the guard
  refused every page script of a multi-page build until the prelude's sheet became a block's `let` (no global now).
- `unsafe`, `unsafe_arrows`, `unsafe_methods`, `unsafe_comps`, `unsafe_math`, `unsafe_proto`, `unsafe_regexp`,
  `unsafe_undefined`: no gain (weather 8,780 against 8,777; RealWorld's runtime the same byte count); off.
- `keep_fnames`: 230 B more on weather; nothing reads a function's name; off. `mangle: false`: 80 B more; on.
- Property mangling: not used (every cross-script contract and the generated tables are properties).
- `negate_iife: false`, and the wrapping function put back in parentheses: swc writes `var __snrt=function(){…}()`,
  without the parentheses V8 reads as "compile now".
- The build-time flags fold before swc sees the text (rolldown's `define`): no `__snNo_` is left in any script of the
  three apps, with or without swc. `Symbol.for("sinter")`, `__snLd`, `__snLdB`, `__snff`, `__snnav`, `__snrt`,
  `__snswap`, `__snp_*`, `__snl_*`, `__snc_*`: the same set of names in every app's scripts before and after.
- A page's `$d(n)` ids are read from the text before swc.

**Checks.** `test/vite/second-minifier.test.ts` (no script grows, top-level names and parentheses kept, names hash
the text); the repository's suite with swc on (it runs built scripts in Chromium in many tests; nine tests that matched
oxc's spelling, such as backquoted strings or the preload call's parameter names, now match either); RealWorld's e2e
suite 140/140 with every first frame the same (175 checked, differ=0); the weather benchmark's 22 tests on the built
app in both head modes; Caley's suite as before (the 4 known failures, 401 passed).

## 8zc. Generated rows: code per simple row template (2026-12-14)

**What it is.** A list's simple template (value bindings and handlers only, `t.sm`) whose content is one element, or
one element between white space (`t.os`, how templates are written), gets code of its own in the page script in place
of its dependency lists (generate.ts `genRow`, rt.ts `list`): `[make, update, masks, handlers]`. The list makes each
row's record itself (`sc, f, first, last, o, was, fx`, one shape per template); `make(r, el)` adds the nodes its
bindings write, found once by fixed `firstChild`/`nextSibling` steps from the row's element and kept on the record;
`update(r, S, m)` writes the values whose bit is in `m` through the same writers the table's binders use (`tw`, `aw`,
`xw`, `fw`, `cw`, `xc`, `sw`, `pw`, `setStyle`, `ssw`); `masks` gives each dependency its bits (one bit a value: a
template of more than 32 values stays the table's). The template's table entry keeps only its nodes' paths (a swap's adoption, `fit`, reads them).
The benchmark's row, as built:

    [(e,t)=>{e.n0=t.firstChild,e.n1=t.firstChild.nextSibling.firstChild,e.n2=…},
     (e,t,n)=>{1&n&&(…toggle(`danger`,…)),2&n&&W(e.n0,t.row.id),4&n&&W(e.n1,t.row.label)},
     {10:3,11:4,15:1}, [[`n1`,`click`,G(0,0,[15],0,e=>{…selected=e.row.id})],[`n2`,`click`,G(…)]]]

**Handlers once per template.** A generated template's handlers are made once (`on` without an element) and are
reached from the update function every record has (`r.fx.h`); the one thing put on a row is its record on the row's
element (`$r`, only where the template has handlers), set before anything is written into the row or it is inserted
(an event a write or the insertion causes, a custom element's, finds it). dispatch walks up from the target and, for
every element with a record, gathers that template's handlers of the event's type as `[element, handler, row
scope]`, before any runs; then, at each element, runs those whose element it is before its own `$h`, with the same
stop rule. Like `$h`, the record goes with the element wherever it is (outside code that reorders rows or moves one to
another parent) and for as long: a removed or ended row's element still answers (the blur and focusout Chromium sends
a focused element as it is removed; a destroyed test app's rows), so a removed row is marked by its index (`o` -1, which
the list's subscriber skips), not by dropping its `fx`; a swap's `leave` deletes the record with `$h`. Bound nodes are kept by
reference, not by position: a translation extension that wraps a text node in `<font>` moves element positions too.
Tried for the lookup and not kept: a registry on the rows' parent (`$R`) with a scan of the list's rows (16 µs an
event at the last of 10k rows, 512 µs at 100k) or a binary search by document position (not exact once outside code
moves rows, and `compareDocumentPosition` of siblings walks siblings in Blink); both need the parent when the list is
made, which a list at the top of a template's content does not have.

**Not generated** (the table's, decided at build time, the reason in `SN_ROWGEN_LOG`): several root nodes, text nodes
or marks of their own (`#`), a text after an element, foreign content, actions, state or dialogs in the row, more than
32 values, and a template one `for` uses where another use refuses it. `SN_ROWGEN=0` turns it off; generation off builds byte for
byte what the table path built (every script of weather and RealWorld, chunk hashes aside), which is why the value
binders keep two copies of their write where `rg` is off (one copy each costs weather 33 B and RealWorld's runtime 24 B).

| gzip -9, B | off (as before) | generated (every template that can be) | only with a handler or 2+ values |
| --- | ---: | ---: | ---: |
| weather (blocking / async) | 8,705 / 9,030 | the same | the same |
| RealWorld shared runtime | 15,722 | 16,025 (+303) | 16,099 (+377) |
| RealWorld, every script | 95,392 | 95,957 | 96,007 |
| RealWorld home / article first load | 21,759 / 51,065 | 22,163 / 51,367 | 22,239 / 51,439 |
| benchmark page script | 5,302 | 5,536 | - |

RealWorld generates its 20 simple templates (5 are not simple) and so drops the table path's simple rows (`rso`);
generating only some keeps both ways in its shared runtime, which is why the partial rule is larger.

**Memory and time (benchmark page, Chromium).** JS heap per row (heap after GC, (state - ready) / rows): 306 B at
10k rows against 576 B for the table path and 395 B for gen2; at 1k, 427 against 763 and 534; the official method
(measureUserAgentSpecificMemory, JavaScript) 289 against 566 and 384 at 10k. A row of one text: 231 against 277 B at
10k. Building the record as one literal in the generated code instead of `make` adding the node fields saved 0-10 B a
row (within the noise) and costs page bytes: not taken. After run-clear x5 nothing of the rows stays live (items,
records, scopes, row elements: 0), and the official method is back at the ready level; the harness's heap after one
gc() is bimodal (2.17 or 2.43 MB) and drops on a second. Script time (median of three exclusive `jfb.sh` runs):
create 1k 3.9 ms against 4.2 (off), 4.3 (combined) and 4.4 (gen2); replace 1k 6.3 against 6.9, 7.1 and 6.7; create
10k 33.5 against 36.7, 40.2 and 35.4; append 1k 2.8 against 3.4, 3.6 and 3.0; select, swap, remove, update and clear
within 0.2 ms. An event inside a generated row costs about 1 µs more than one in a table-path row, whatever the row
count (3-5 µs at 10k and 100k rows); outside any list it is the same.

**Checked.** The behaviour suite in both modes; `test/behaviour/rowgen-generated.test.ts` (every case twice, rows
generated and the table's, the same expectations); an independent black-box differential corpus and fuzz
(`rowgen-differential`, `rowgen-fuzz`: 206 cases, 2,000 seeds and a fresh 2,000 in chunks) and its real-browser check; weather end to end 22/22
in both head modes; RealWorld end to end 140/140 with every first frame the same (175 checked).

## 8zd. Mail's layout shift on the repeat visit (2026-12-14)

§8w's open item: on the second visit Caley's mail had CLS 0.046 in its worst run (main + levers 0.001), tasks 0.039 on
both builds. Builds: this branch at 5f0fc00 with Caley's benchmark config (`vite.lean.config.ts`, `head: 'async'`),
the same with the fix below, and `cm-l3` (main + levers); 4× CPU, 150 ms, 1.6 Mbps, HTTP/1.1 (Caley's backend), signed
in, a first visit then the timed one. Each `layout-shift` entry with its sources (`node`, `previousRect`,
`currentRect`), and in each animation frame the header's height, whether the search field is there and how many of
the page's `<template id="sn-t-N">` the parser has reached (scratchpad `zc-cls.mjs`).

**The cause: the page's templates were at the end of the body.** The one shift on mail, in every run that had it:

| run | FCP | first painted frame | shift at | source |
| --- | ---: | --- | ---: | --- |
| shifted (block build, 2 of 8) | 402–416 | header 49 px, no search field, 0–8 of 280 templates parsed | 540–625 | `div.message-list-scroll` 0,49 412×774 → 0,89 412×699 |
| shifted (async build, 1 of 8 idle, 4 of 12 under load) | 384–576 | the same, 0 templates parsed | 517–874 | the same, 0.0457 |
| not shifted | 439–656 | header 89 px with the search field, 59–280 templates parsed | – | – |

The page's script, cached, runs during the parse and binds each root once the parser has passed it *and the templates
it renders are there* (`roots` in rt.ts). The compiler puts every `sn-t-N` at the end of the body (`placeTemplates`):
on mail 81 KB of the 98 KB page, after `</main>`. The header's `<h2>` (a text binding) binds at once, but the anchors
after it (`<!--sn 47-->`…`<!--sn 51-->`: the toolbar, the search field behind `data-sn-if="cur.folder_id ||
cur.mailbox"`, true from the persisted view) wait for templates the parser has not reached. Where the browser paints
in that gap (the parser yields between chunks; likelier under load, so 0–33% of runs), the header is painted 40 px
short, and when the templates arrive the field renders and pushes the list down: 0.0457. Main never painted that gap:
its early file's templates (14 of them, the first render's) were in the head (`placeTemplates` with `early`, removed
with the early script in 43512c2), and its page module renders after the parse. Not fonts, images, the mail reader, a
placeholder or the rows: the one source is the list's scroll container, moved by exactly the field's 40 px.

**The fix (sinter, build).** On a page whose script binds as the parser goes (no first frame, not `defer`), the build
moves the page's templates to the end of the `<head>` (`templatesFirst` in src/lean/vite.ts, after the page's scripts
and stylesheets: nothing the browser fetches waits behind them). A root the parser passes then has its templates, binds
in the parser's task, and the browser cannot paint it unrendered: what the spec's "It renders as the parser goes"
promised. Pages with a first frame keep them at the end (the first frame draws at `interactive`, after the whole
parse; their page script is `defer`). Caley: mail, tasks, calendar (280, 87, 112 templates) move; contacts, settings,
search (first frames) do not. A swap appends the new page's templates to the head at the commit (src/swap-run.ts
`heads`), not while it prepares: until then the page shown still finds its own `sn-t-N` first. Test:
test/vite/templates-first.test.ts (the head, then once the page's script has been sent the body up to the paragraph
after a branch, the rest later; before the fix the branch is missing in the frames painted meanwhile and the paragraph
moves, after it neither).

**Before and after, mail, repeat visit:**

| | runs | runs with a shift | CLS max | FCP med | 98% text med |
| --- | ---: | ---: | ---: | ---: | ---: |
| branch, idle | 20 | 0 | 0 | 486 | 652 |
| fix, idle | 20 | 0 | 0 | 500 | 594 |
| branch, 3 busy cores beside | 12 | 4 | 0.0457 | – | – |
| fix, 3 busy cores beside | 12 | 0 | 0 | – | – |

ff6.mjs, 7 runs each, interleaved (FCP / text in first painted frame / 98% text / LCP / CLS max, ms):

| | branch | fix | main + levers |
| --- | --- | --- | --- |
| repeat: mail | 484 / 91% / 727 / 484 / 0 | 492 / 91% / 642 / 492 / 0 | 336 / 5% / 834 / 596 / 0.001 |
| repeat: tasks | 328 / 24% / 438 / 440 / 0.032 | 340 / 24% / 447 / 456 / 0.032 | 288 / 24% / 416 / 420 / 0.032 |
| repeat: calendar | 408 / 100% / 399 / 408 / 0 | 408 / 100% / 403 / 408 / 0 | 296 / 1% / 477 / 472 / 0 |
| cold: mail | 524 / 4% / 1548 / 1540 / 0.046 | 524 / 4% / 1599 / 1600 / 0.046 | 620 / 5% / 1574 / 1572 / 0.046 |
| cold: tasks | 460 / 17% / 845 / 856 / 0.032 | 452 / 17% / 843 / 852 / 0.032 | 596 / 24% / 826 / 832 / 0.032 |
| cold: calendar | 372 / 15% / 700→813 / 820 / 0.589 | 360 / 15% / 689→810 / 812 / 0.589 | 588 / 1% / 836 / 840 / 0.729 |

(load 0.9–2.4 for the repeat runs, 3.2–3.7 for the cold ones: another session was building. Calendar's 98% column
cold: 30% → 98%.) The race does not show in an idle 7- or 20-run sample, which is why §8w's 0.046 was a worst run;
under load it is a third of the runs before and none after. FCP, text and LCP move within noise; the templates cost
nothing visible on the cold visit (mail's head grows by 10.6 KB gzip, the shell's paint the same 524 ms).

*Correction to the load labels above.* A loop left running by mistake held one of the machine's four cores during the
20-run and the 12-run samples and during the cold ff6 pass. So "idle" there was one busy core, "3 busy cores beside"
was four, and part of the cold pass's load of 3.2–3.7 was that loop, not the other session's build. The repeat-visit
ff6 rows ran before the loop started. Branch and fix ran alternately under the same conditions in every sample, so
each comparison holds; only the labels overstate how idle the machine was.

**What remains is Caley's, on both builds:**
- *Tasks, 0.032 (0.039 in §8w's viewport accounting), every run, main the same.* `div.tasks-footer` (the quick-add row)
  moves 146 → 426 px when the tasks arrive: the footer renders as soon as `lists` (cached) has entries, above where the
  rows will be, and the rows come from `alloy-sortable`'s items and helpers (`openRoots`, `treeOf`), whose height the
  build cannot reserve. For Caley's authors: render the footer once the tasks have loaded (`data-sn-if="view === 'list'
  && smart !== 'completed' && lists.length > 0 && !!$meta.tasks.loadedAt"`: an element that appears is no shift), or
  keep it at the bottom of the scroll area (`.tasks-footer { position: sticky; inset-block-end: 0 }` with the column's
  `margin-block-start: auto`), so that rows arriving above it do not move it.
- *Mail, cold visit, 0.046 on all three builds.* The same field: the first paint is the server's markup, before the
  page's script has arrived, and the field is a branch of a persisted value. For Caley's authors: give the header the
  field's row before it renders (`.message-list-header { min-block-size: <header with the field> }`), or keep the field
  in the markup and hide it with `data-sn-attr="{hidden: !(cur.folder_id || cur.mailbox)}"` where no view is shown.
- *Mail, main, 0.0006:* `<alloy-range>`'s label widening (104 → 140 px) when its text arrives.
- *Calendar, cold, 0.59 (main 0.73):* the week's day cells growing as the events arrive. Not looked into.

**Checks.** The suite (356 files, 3,374 passed, 5 skipped: one more skip than §8zb's count, the VS Code test that needs
the example's install, absent from a worktree); three build tests that asserted the templates at the end of the body
now assert them last in the head (fonts-defer, head-bindings, trusted-types). sinter-markdown 47 of 48 (the parser
check fails on any copy whose `node_modules` are links: rolldown writes the resolved paths in its region comments).
RealWorld's e2e 140/140, every first frame the same (175 checked, differ=0): its home page (24 templates) is the one
that moves; the others have first frames.


## 9. How this was measured

- Builds: `examples/realworld` as shipped; the same with `bench/direct`'s plugin (`WITH_DIRECT=1` copies);
  the same with `swap: false, prefetch: false, firstPaint: false`; `examples/weather` as shipped and with the plugin.
  All with `--sourcemap`, API pointed at a local URL, Vite 8.
- `node bench/bytes/attr.mjs <dist> index.html`: per-source split of what the page loads (head scripts, module,
  static imports, modulepreloads; gzip -9 per file, shared by source map coverage).
- `node bench/bytes/sections.mjs <chunk.js> /rt.js`: `rt.js`'s share by its `// ----` sections.
- Solid RealWorld: the files of https://solid-realworld.netlify.app/ as served on 2026-12-11, gzip -9 each.
- The 5.7 / 4.3 KB figures: from the benchmark session's write-up (`docs/weather-comparison.md` and
  `docs/proposals/redesign-notes/direct-code.md` §3, §7 on `claude/tender-sagan-2yomjr`). Weather Solid, Preact and
  VanJS: the benchmark's own builds of each app, gzip -9 of their JS (§8z).
- Gate 0: `bench/lean/README.md` (builds, e2e, Lighthouse and byte tools, with their commands).
- Page-load timing, Lighthouse runs, traces and the early-click check (§8f to §8zb): the scratch scripts these
  sections name (`ff4.mjs` to `ff6.mjs`, `lcp-real.mjs`, `h2proxy.mjs`, `click3.mjs`, `ctl.mjs`, `ctprof.mjs`,
  `ctinit.mjs`, `rep-trace.mjs`, `rep-sum.mjs`, `bm-chain2.sh`, `bm-lhagg.mjs`, `lcp-lantern.mjs`) are now committed as
  `bench/lean/measure/`. Its README gives the throttling profile (Lighthouse's mobile profile applied through the
  DevTools protocol: 4x CPU, 150 ms, 1.6 Mbps, 412x823), how to build and serve each app, and which tool replaces
  which script. The old invocations map to it as follows: `FAST=1 REPEAT=1 CALEY=1 node ff6.mjs 9 a=… b=… -- <paths>`
  is `node bench/lean/measure/load.mjs --runs 9 --fast --repeat 1 --caley a=… b=… -- <paths>`, with `--h2` in place
  of a separately started `h2proxy.mjs`. `bm-chain2.sh` is `lh.mjs`, and `rep-sum.mjs` is `probe.mjs trace-sum`. For
  a go/no-go between two builds, `ab.mjs` interleaves paired loads (ABBA) and reports the median paired difference
  with a sign-test and a bootstrap 95% interval.

## 8ze. Pages with simple rows wired (2026-12-14)

§8za left pages with a list of simple rows unwired: the list's one subscriber picked its rows with the reach entry's
checks, and the wired way had none to give it. Without a condition in the entry, the pick is always the same: every
row, the values of the dependency that reached it (`t.by[d]`: a generated template's bits, §8zc, or a table
template's updaters). So the wired `spread` now hands the subscriber that dependency's number (`f.L?.(d)`, `~x` as
`x`), and a page is left unwired only for a conditional entry (a row's index, a callback's marked item: `needsChecks`).
Merged dependencies are safe: `genRow` builds its masks from the renumbered lists, and the writes that reach one of a
merged class reach all of it. Where every page is wired, the pick's condition branch goes too (`__snNo_conds`).

RealWorld has no conditional entry on any page (its only reason was the simple rows, 20 templates, all generated), so
all seven pages are wired and its runtime leaves out the table walk:

| gzip -9, B | before | after |
| --- | ---: | ---: |
| RealWorld shared runtime | 16,025 | 15,479 |
| RealWorld, every script | 95,995 | 94,526 |
| RealWorld home / article first load | 22,165 / 51,368 | 21,495 / 50,629 |
| weather, benchmark page | | byte for byte the same |

The benchmark page stays unwired: `data.forEach((row, i) => … row.label += …)` writes items a callback marked, a
condition. Wiring that would need the marked-row pick in the wired table: not done. Tests: `test/lean-wire.test.ts`
(a rows page, wired, the same reach), `test/vite/wired-mixed.test.ts` (the wired page has a generated rows list reading
a state besides its item; the unwired one a row handler writing its own item), and `SN_WIRE=0` (no page wired) with
`SN_ROWGEN_WIRE=1` in `rowgen-harness.ts`: the fuzz's pages, generated, wired against not.

With its page now wired, `test/vite/compile-hints.test.ts` showed that `squeeze` compared its runs' sizes with the compile
hint's line in front, which tipped a close choice: the hinted build took another minifier's text than the build without
it. Sizes are compared without the hint now (src/lean/vite.ts `minified`).

## 8zf. Paths a page's facts leave out (2026-12-14)

§8za's spike cut the weather page's script by hand in fifteen steps (its files: the reference branch
`claude/spike-weather-files`, `bench/lean/spike-weather/`, not merged). The wired table came from it then. What was
left of its steps was measured again on today's script, one cut at a time: most are paths of the runtime that this
page carries and never runs. Each was taken only as a fact the build reads off the page, so that a page which needs
the path keeps it, and only where it paid about 10 B gzip or more and changed nothing a page can observe.

| the fact | a page without it leaves out | weather, B gzip -9 (async head) |
| --- | --- | ---: |
| `eclick`: a root of the markup has a click handler | the early hold of clicks; submits are still held | 8,705 → 8,626 (9,030 → 8,961) |
| `clear`: a list may be all its parent holds | a list's step that empties its parent at once | 8,626 → 8,556 (8,961 → 8,896) |
| `kit`: a list's key reads more than the item | the scope made to call the key | 8,556 → 8,528 (8,896 → 8,871) |
| (no fact) the request layer's unset defaults | three `null` fields of `config` | 8,528 → 8,510 (8,871 → 8,855) |
| `else`: a branch has an else | the choice between a branch's two templates | 8,510 → 8,501 (8,855 → 8,845) |

(2026-12-15: the step the `clear` fact leaves out is wider since §8zh: a run that keeps no row, not only one that
leaves the list empty. The figures in the table are of 2026-12-14.)

RealWorld needs each of these paths, or never had it (no `data-sn-key`): its bytes move by the config literal alone,
10 B on the shared runtime. Where the facts come from: `eclick` is the test the compiler uses for the `data-sn-click`
mark; `clear` is a binding's `ld` from `anchors` (an element or text that is not white space before a root's list) and,
in a row, the list's path; `kit` is `itemKey`, which rewrites `($) => $.d.date` to `($) => $.date` from the syntax tree
and gives up on any form it does not know; `else` reads the branch bindings. One commit each.

Two independent checks tried to make a page behave differently with these five than without: a click before the
script on nine kinds of page, twelve key forms, seven branch forms, and for `clear` a reading of the two ways every
row can go, beside the test of where the focus lands. None found. One difference was argued and not shown: were a
page's `clear` wrongly off, a row's component would be disposed with its sibling rows already gone, not still
attached; the fact rules the case out.

Measured and left out: the loader's result without its array wrap (20 B: the store would run in the response's
microtask, one flush where there are two today, which a page can see); computeds emitted once as functions (12 B gzip,
738 B raw: the compiler would have to stop inlining a `data-sn-let` at every read); `$el` in a handler's scope (5 B),
the defs registry (8 B), a destructured `received` (9 B), a field rename (16 B on weather, 29 B over all of RealWorld).
Not applicable to weather as built now: one handler function per template (its handlers are in rows, §8zc) and a list
without its flags argument (it uses both flags).

Plain `$r` and `$meta` on a page where only a resource's own loads write them was built four times and is left out.
Its first version did not ask whether app code can reach the store handle (`instance(document).resource(name)`, whose
writes must mark); its second asked a scan of the module graph, which a `require` beside an import got past. The
independent checks caught both. The last asks nothing of the build: the loader marks by number what it changes, and
the store handle turns the entries of the resource it is taken for into cells, in place. That version passes the
suite and the checks' own tests (it had no independent check of its own), and it measures, in B gzip -9:

| build | without | with |
| --- | ---: | ---: |
| weather (async head) | 8,501 (8,845) | 8,433 (8,778) |
| two read-only pages with a cache and swaps, every script | 15,707 | 15,659 |
| the multilingual status page, runtime and page | 3,530 | 3,480 |

RealWorld does not move: every one of its pages keeps the cells. A page that only reads its resources, in a build
where another page keeps them, has them numbered a second way: 23 B more on the shared runtime (measured on the
status page while its runtime still kept RealWorld's needs, §8zg). So it pays 50 to 70 B on a site that only reads,
and costs a little on a site with one writing page. For that it puts a fact about the whole program between the
store and its marks: nothing but the loader writes these entries. Write lists, actions, store functions, layers,
pagers, streams and the first frame are on the list that keeps the cells, and every writer added later has to join
it; app code that imports the runtime's own `pageNow` and writes through it would render nothing. Too little for
that.

## 8zg. Build state that outlived a build (2026-12-14)

`FLAGS` (per page, the flags it turns off) and `APP` (whether a module of the app installs tokens, declares APIs or
imports the retry module) in src/lean/vite.ts are module-level, and the build-wide decisions read every entry: the
shared runtime's flags, the page-load cache's, the shared first-frame script's. So the second build of a process kept
in its shared runtime what the first one's pages needed. `npm run size` builds RealWorld, then the multilingual
example: the status page's runtime was 5,634 B gzip where the same build on its own gives 3,253 B (the page's line
5,853 against 3,486 B). A test file that builds several apps and a script that builds several sites had the same. A
single build in a fresh process never did: weather, RealWorld and the multilingual example built alone are
byte-identical before and after.

The decisions are now taken over the modules of the build at hand, which `buildEnd` has: the flags of its pages
(`flagsOfBuild`), and the app's facts kept per module and folded over them (`appOfBuild`). Not a reset in
`buildStart`: a watch build (Vite 8.3.5, rolldown 1.2.16) transforms every page module again on each rebuild, but not
an unchanged module of the app, whose facts a reset would lose. In every case measured the bytes came from `FLAGS`;
`APP` leaked without costing any there.

Ten test files had built with an earlier build's entries (62 run lean builds). In two the decision changed with the
fix: dialog-later (rows, rg, clear and kit are now off in its second build) and lazy (locale, lz). None fails, so
the leak hid no defect there. Left as it is: two builds that run at the same time in one process still share a
`FLAGS` entry for pages of the same name.

## 8zh. Rows against main: the first render, a full replace, a run's own state (2026-12-15)

The pull request was measured against `main` (the tables are in its description). `main`'s interpreter made rows
faster than this branch: creating 10,000 rows took 28 to 30 ms of script against 34 to 38, creating and replacing
1,000 about a tenth less, a swap 0.4 ms against 0.6. Profiles of both (unminified builds, 50 µs samples, the same
page) put about two thirds of the gap at 10,000 rows in one place:

| create 10,000, self ms per run | main | branch (0770dfc) |
| --- | ---: | ---: |
| inserting the rows | 7.8 (`insertBefore`, each row into the live `<tbody>`) | 14.2 (`append` into a fragment 4.2, the fragment into the `<tbody>` 10.0) |
| `cloneNode` | 10.9 | 12.3 |
| text and class writes | 5.0 | 5.6 |
| making a row, finding its nodes, its update | 4.8 | 6.3 |
| the list's own loop | 3.2 | 2.3 |
| all profiled | 33.7 | 42.9 |

**Three changes in `list()`** (rt.ts), each for one cause:

- **The first render** puts the rows into the live parent one by one, in item order, once every row is made and
  written. Through a fragment every row was inserted twice. The order and the nodes are the same, and an
  `<option selected>` still selects as the parser would have it.
- **No row kept, and the list is all its parent holds**: the old rows go by one `replaceChildren`, a full replace as
  a clear did before; the clear's own block is folded into that path, with its guards, and the `clear` fact (§8zf)
  leaves it out of a page as before. A row is still disposed while it is in the document.
- **A run's bookkeeping**: no `delete` from the old Map per kept row, no Set and no Map for the rows that stay in
  place (indexes into the run's rows), no second copy of the rows for `order` and the focus.

**A run that throws.** `run()` catches what an effect throws and the effect lives on. In a production build a simple
or generated row's binding that throws (an item with a missing field), or a key that does, ends the list's run in the
middle of its item loop. That loop had by then taken the rows it passed out of the old Map: the next run made them
again and the old ones stayed in the document (rows A B C, a run that fails at a fourth item, then A B C D: the
document showed A B C A B C D). A first form of the bookkeeping change, a mark on each kept row that the next loop
read, was wrong in two other ways: a marked row that later went stayed in the document, and after a failed reorder
the next run left the rows in the old order (the index the failed run had written made them look sorted).

The form kept needs no code for the failed case. Every decision of a run rests on two things: `rows`, which is the
last run that ended, in the order of the document, and `rs`, this run's rows by item. A kept row is told by
`rs[r.o] === r` (its `o` is this run's index of it; a row that goes is nowhere in `rs`, whatever an earlier run
wrote into it). Its place among the kept rows (`was`) is counted by the loop over the old rows, in their order, and
the focus's place among the rows that stay is that same count. `inOrder` writes nothing where nothing moved, and
nothing is reset. After a failed run the document is what it was (a row the run passed may show its new values);
the next run that ends shows its rows, each once, in item order. `main` differs in the failed run itself: its
interpreter renders the run and leaves the failing binding empty; a dev build of this branch does the same and warns
(warning 6).

**A repeated key's second name.** A key a run has used already is renamed (the key, a NUL and its count; an object
by its number). Where that name was itself another item's key (`'a\u00001'`, `'a'`, `'a'`), the second `'a'` took
the first item's place in the Map and 0770dfc showed two rows of the three. With the bookkeeping above it would
have been worse: a row that is in `rs` and not in `rows` is inserted and never disposed. The renaming now goes on
until the name is free (`while` for `if`, 3 B), so no two rows of a run share a key and every row of `rs` is in
`rows`.

**Measured.** The js-framework-benchmark page, ten runs on an idle machine, each with every build (8 loads × 10 per
run, create 10,000 8 × 3), the builds in another order in each run (five rotations and their reverses); script ms,
the median of the ten run medians and their range; the heap after a collection, MB:

| | main | 0770dfc | with the changes | vanillajs |
| --- | ---: | ---: | ---: | ---: |
| create 1,000 | 3.6 (3.3–4.1) | 3.6 (3.3–4.1) | 3.3 (3.0–4.0) | 2.8 (2.6–3.2) |
| replace 1,000 | 6.1 (5.8–6.7) | 6.9 (6.4–7.2) | 6.2 (6.0–6.7) | 5.6 (5.4–5.7) |
| append 1,000 | 3.0 (2.9–3.1) | 3.2 (3.1–3.3) | 3.1 (3.0–3.2) | 2.6 (2.5–2.7) |
| create 10,000 | 27.8 (26.4–30.1) | 33.5 (32.4–35.5) | 29.1 (27.9–32.9) | 26.9 (26.0–31.5) |
| swap two rows | 0.4 (0.3–0.4) | 0.5 (0.5–0.6) | 0.5 (0.4–0.5) | 0.1 (0.1–0.2) |
| remove a row | 0.5 (0.4–0.5) | 0.5 (0.5–0.6) | 0.5 (0.4–0.5) | 0.4 (0.4–0.5) |
| update every 10th | 1.0 (1.0–1.2) | 0.5 (0.5–0.6) | 0.5 (0.5–0.6) | 0.3 (0.2–0.3) |
| select a row | 0.4 (0.3–0.4) | 0.3 (0.3–0.4) | 0.3 (0.3–0.4) | 0.3 |
| clear 1,000 | 3.4 (3.2–3.7) | 3.3 (3.1–3.6) | 3.4 (3.2–3.6) | 3.2 (3.0–3.5) |
| heap: ready / 1,000 rows / after run-clear ×5 | 1.95 / 2.34 / 2.18 | 1.92 / 2.35 / 2.15 | 1.92 / 2.35 / 2.13 | 1.84 / 2.09 / 1.91 |

Run by run, before minus after: create 10,000 4.4 ms (the median; faster in all ten), replace 0.6 (all ten), create
1,000 0.4 (nine of ten); append, swap and remove one step of the 0.1 ms timer faster in seven; a clear one step
slower in seven of ten, its run medians overlapping (3.1–3.6 against 3.2–3.6). A first render on a cold page (one
click on a fresh page a sample, 15 rounds): 1.6 ms faster than 0770dfc at 1,000 rows (11 of 15) and 9.2 ms at 10,000
(13 of 15); against `main`, whose interpreter is slow cold, 4.5 ms faster at 1,000 (15 of 15) and 2.2 at 10,000 (11
of 15). With the layout the page then needs, the script is 8 to 22% of an operation, and the totals do not move
beyond their spread. An earlier single run on a loaded machine (load 0.94) had read create 10,000 level, 37.8
against 37.7: its loads ranged from 28.4 to 52.7 ms.

A page that is not the benchmark's, a `<dl>` with a header before its list (so the list is not all its parent
holds) and rows of two elements with a key and a handler (the table's rows, not generated), render part, ms
(measured before the change to repeated keys, which its items do not reach):

| | 0770dfc | with the changes |
| --- | ---: | ---: |
| first render, 1,000 rows | 3.91 | 3.17 |
| first render, 10,000 rows | 33.6 | 27.6 |
| full replace, 1,000 rows | 4.51 | 4.24 |
| full replace, 10,000 rows | 41.2 | 42.3 |

(the replace there goes row by row as before: level.)

| gzip -9, B | 0770dfc | with the changes |
| --- | ---: | ---: |
| weather (blocking / async) | 8,501 / 8,845 | 8,458 / 8,799 |
| RealWorld shared runtime | 15,472 | 15,415 |
| RealWorld, every script | 94,525 | 94,459 |
| RealWorld home / article first load | 21,489 / 50,621 | 21,431 / 50,564 |
| benchmark page script | 5,536 | 5,484 |

**What a page can observe.** A MutationObserver on the list's parent gets a record per row of a first render (one
before) and, for a full replace of a list alone in its parent, one record for the old rows and one per new row
(1,003 for 1,000 rows; 2,000 before). A custom element in a row is connected as its own row goes in, with the rows
before it in the document and the rows after it not yet; before, all rows were in. On a full replace of a list alone
in its parent the old rows' `disconnectedCallback`s run once all of them are out, and a selection or a caret that
was in a row that goes collapses to the start of the parent, before the list's start marker (after it when the rows
went one by one; in both it is before the new rows; a clear did so before). `main` gives the same records and the
same order in each case. Where the focus goes, which element a kept row is, and the order of the rows are as before
(the same result in every case of the differential, on `main` too).

**Checks.** Two new test files, 120 tests: test/behaviour/list-failed-run.test.ts (48: a key or a row's binding
that throws at the start, in the middle and at the end of a run, twice in a row, after a reorder; generated rows and
the table's) and test/behaviour/list-insert-replace.test.ts (72: the first render's order and its rows one at a
time, a full replace and a clear with the focus, with siblings, the one step taken once and its rows disposed, the
two markers kept, repeated keys). Eleven defects planted in the changed lines (the first render reversed or through
a fragment; the one step never taken, taken with a sibling there, without disposing, without the focus, losing the
start marker; a failed run's `delete` put back; kept rows told by the old mark; the reorder pass off; `if` for
`while`) each fail between 2 and 96 of them, and 22 of the 72 fail on 0770dfc. An independent comparison in Chromium
of the built pages before and after (pages with 14 and 16 lists, generated rows on and off; 289 seeds, 43,350 random
steps a build) found no difference in the document, in the focus or in what handlers and later writes reach; with
runs made to fail (135 seeds) the changed build showed each row once after every run that ended, where 0770dfc
doubled rows in every seed. That comparison was made before the change to repeated keys, which runs differently only
where a second name is itself a key; its eight tests fail without it. The suite: 370 files, 3,838 passed, 4 skipped.

**Tried and not kept.** `document.importNode` in place of cloning the template's content (no gain, worse together
with the first change); inserting each row as it is made instead of making all first (33.3 ms at 10,000 against 30.5
with the rows made first); inserting runs of new rows forward in later runs (no gain, and an append's rows would
connect in another order); writes that do not read first on a fresh clone (3.57 against 3.58 ms at 1,000);
`insertBefore` in place of `before` (8 B more, no time); a replace that only skipped the focus search (half the
gain, 10 to 15 B more).

**Left.** Against `main` an append is 0.1 ms behind (3.1 against 3.0) and a swap 0.1 (0.5 against 0.4; vanillajs
0.1): the run's passes over the kept rows. Creating 10,000 rows on a warm page is 1.0 ms behind (29.1 against 27.8, in
nine runs of ten). Memory at
10,000 rows is 307 B of heap a row against `main`'s 240: a row is a scope object and a record, where one object
would do (28 to 45 B a row by the micro figures, a change of shape for every list: not started). Unchanged and
known: a throw while a swap's kept rows are adopted, or in an `onEnd` while rows are disposed, is outside what the
run's own state covers; rows a failed run made stay alive, never inserted, until the list ends. A row's binding that
throws in a production build still ends its list's run, where `main` and a dev build leave that one binding empty:
the pull request's open decision.

## 8zi. A row's binding that throws (2026-12-15)

In a production build a value binding in a simple row whose expression threw (`r.o.t` for an item whose `o` is
null) ended its list's run. The binding was called inside the list's effect (rt.ts `effect`, the `ROW` branch; `call`
for a kept row; the list's subscriber), or as one statement of a generated row's update (`genRow`), with nothing
between it and `run()`'s catch. A first render showed no row at all, a later run kept the rows it showed, and nothing
was logged. A throw in the subscriber also skipped every later row's update of that flush. A dev build renders every
row: its functions warn 6 and give nothing, which is written (rt-dev.ts `dv`, `dw`). sinter 0.24.0's interpreter
(`main`) does the same in production, silently. Rows with a scope of their own (a branch in the row) and bindings
outside rows were not affected: each binding is an effect of its own there, and fails alone without writing.

**Six variants**, each a patch on 700e9c7's sources, behaviour in test/behaviour/list-binding-throws.test.ts (rows
good, bad, good; the failing binding first, in the middle, last; a class, an attribute and `show` failing; a row with
a scope of its own; an update in place, a kept row's update, rows added later):

| variant | what | production behaviour |
| --- | --- | --- |
| A | a `try` per table binding (`call`), per generated row's update | every row renders; a generated row's bindings after the failing one are not written, a table row's are: the two paths differ |
| B | A's table part; a `try` per binding statement of a generated row's update | every row and every other binding renders; the failing one writes nothing, its element stays as it was |
| D | A's table part; a generated row's update that throws runs again bit by bit | as B, without code per page; the row's other values are written twice where one throws |
| Cw | each value function caught once per template (generated: an IIFE, as `dw`; table: `ct(f)` in the template table) | as B, but the failing binding is written empty, as dev and `main`, in simple rows only |
| Ci | caught in the generated statement (`if (m & bit) { y = void 0; try { y = f(S) } catch {} write(y) }`); table as Cw | as Cw |
| Ch | a helper per call, `cv(f, S)` for `(f)(S)`; table as Cw | as Cw |

Bytes, gzip, against the base (sizes.sh; `SN_ROWGEN=0` in brackets): RealWorld shared runtime A +28 (+9), B +18 (+8),
D +50 (+8), Cw +16 (+15), Ci +0 (+15), Ch +14 (+16); every RealWorld script A +37, B +74, D +56, Cw +423, Ci +121,
Ch +112; article / home first load A +28 / +31, B +27 / +33, D +50 / +51, Cw +104 / +99, Ci +15 / +31, Ch +29 / +32;
the benchmark page's script A +23, B +21, D +43, Cw +38, Ci +25, Ch +18; weather +0 for all. A `console.error(e)` in
the catch costs 0 to 3 bytes where the catch is in the runtime, about +79 on every script where it is in each
generated statement (B, Ci).

**B is kept.** In a production build every value binding that throws now does the same thing: it fails alone and
its element stays as it was, in a simple row (generated or not), in a row with a scope of its own and outside rows.
The generated rows and the table's give the same result (rowgen-differential compares them in production too). It
has the lowest first-load cost of the variants that fail per binding, and no helper. C would write the binding
empty in simple rows only, while rows with a scope and bindings outside rows keep their element as it was: a page's
behaviour would depend on whether its row has a branch.

**Timing.** The js-framework-benchmark page, script ms, three runs with the labels in rotated order (8 loads x 10,
create 10,000 8 x 3), B against the base (hR3) and `main`'s build; per run the difference of medians B minus base:
create 1,000 +0.25, -0.35, 0.00; replace 1,000 +0.25, +0.30, +0.40; append 1,000 -0.05, +0.30, +0.10; create 10,000
-1.10, -1.70, -4.40; the other operations within 0.15. A 95% bootstrap interval of each difference contains zero in
every run except replace 1,000 in the third run (+0.05 to +1.05) and append 1,000 in the second (+0.10 to +0.55).
Replace 1,000 is the one operation slower in all three runs, by about 0.3 ms of 6.4 (5%); the others show no
difference at this precision. The load average before the runs was 0.3, 2.2 and 2.1.

**Not measured**: the timing of A, D, Cw and Ch, and of the table path; a property writer that throws (a custom
element's setter: caught with its binding in A, B and D, not in C); nested lists in a row beyond a branch; the first
frame (ff.ts empties an anchor whose row throws and leaves the list to the page's script, unchanged).

**What remains against `main`.** A production build of `main` writes the failing binding empty, in rows and
outside them; this branch leaves its element as it was. Closing it would take a wrapper on every production value
function (as `ct`, once per template and once per root binding), about the cost of Cw everywhere, for a case that is
a bug of the page.

## 8zj. Start-up: the roots scan and compile hints (2026-12-15)

Two changes measured on 2026-12-14 (on the tree before §8zf to §8zh) and brought to the branch.

**The roots scan goes on from where it stopped.** While the document loads, `roots` runs a pass for each batch of
parsed nodes. Each pass walked every element and comment of the document again, so the cost was nodes × chunks on a
long page that streams in. `index` now keeps its TreeWalker: for an id it has not found it goes on from the walker's
node, and it starts fresh when `found` is null or that node has left the page. Once the parser has stopped, a pass
walks the whole page: the observer's pass for the parser's last piece, which runs with `readyState` already
`interactive`, and the pass at DOMContentLoaded. A binding may have put a root before where the walk stopped, and
such a root is bound then, not by the next pass. A node the walk sees again (its node was moved back) is not taken
for a second node with that id. The weather example with 2,000 static rows (10,135 elements, 4 KB every 5 ms), three
loads a side: 7 to 14 walks over 36,378 to 74,454 nodes before, 2 to 3 walks over 20,092 to 30,129 nodes now (how
many walks the code before made depends on how many parser chunks each observer callback sees). An alternative found
elements with `querySelectorAll` and walked only comments; it saved a further 1.5 ms at 1x on the long page for 16
more bytes, and was not taken.

**compileHints in the examples.** The option existed, off by default, and `main` has it too: what it gives is the
examples' configuration, not the lean back end, and a comparison with `main` has to turn it on on both sides.
Weather, RealWorld and the bench's weather config now turn it on.

| main-thread JS, ms, 1x, n=8 interleaved (2026-12-15, 700e9c70) | base | roots | hints | both |
| --- | ---: | ---: | ---: | ---: |
| RealWorld article | 22.9 | 25.1 (+0.4 paired, noise) | 18.3 (−6.3, 8/8 lower) | 19.6 (−5.1, 7/8) |
| weather, 2,000 rows streamed in 4 KB pieces | 30.6 | 26.9 (−3.2, 8/8) | 30.8 (−1.2, 4/8) | 25.5 (−4.9, 8/8) |

(The roots columns: the change before its review's two fixes, the whole walk on the last piece's pass and the node
seen again. The final code alone, in a run of its own on the long page, load average 2.3: 32.9 -> 27.0 ms, paired
−6.4, lower in 8 of 8.)

| 2026-12-14 (older tree), 1x / 4x | base | roots | hints |
| --- | --- | --- | --- |
| weather | 19.4 / 91.4 | 19.5 / 83.4 | 15.9 / 69.1 |
| home | 22.5 / 88.5 | 20.3 / 88.0 | 13.9 / 59.9 |
| article | 36.0 / 194 | – | 26.5 / 137 |
| long page | 32.2 / 109.2 | 27.4 / 101.1 | – |

| gzip -9, bytes (2026-12-15) | base | roots | hints |
| --- | ---: | ---: | ---: |
| RealWorld shared runtime | 15,415 | 15,438 | 15,437 |
| weather (blocking head, every script) | 8,458 | 8,490 | 8,480 |
| every RealWorld script (27) | 94,476 | 94,502 | 94,655 |

(RealWorld built against a local API URL, so the absolute bytes are slightly below the shipped build's; the
differences are the same.) With both, the article's first load measured 50,806 B, 10 under its budget; §8zi's `try`
per binding adds 27, so the budget goes from 49.625 to 49.75 KB (scripts/size.mjs).

**Not covered.** No e2e or first-paint check would notice roots bound a task late: test/lean-roots-scan.test.ts is
the guard (it counts the walks and their nodes on a page that comes in in pieces, and fails on each half of the
change left out). A node a script inserts before the walker's place while the page loads is found once loading
ends, by `R` and `A` as by the passes; no caller in the runtime does that. Whether `compileHints` should be the
lean back end's default is open: every page measured paid its 22 B a script back, but the hint compiles every
function up front, on the background thread, and only Chromium reads it.

## 8zk. What every page imports goes into the shared runtime (2026-12-15)

The question: a single RealWorld visit loads less JavaScript than on `main` (home 36,523 -> 26,832 B gzip -9), but
every script of the seven-page build added up is 11% more (85,168 B in 23 files on `main`, 94,459 B in 27 at
700e9c70), and a visitor who sees four or more kinds of page downloads more than on `main`.

**Cause.** The shared files are smaller than `main`'s (29,328 against 37,160 B); the per-page files are 17,123 B
larger (65,131 against 48,008 B): the page scripts +10.3 KB, the early-requests scripts +2.3 KB, the first-frame tables
+4.5 KB (main's `<page>-head` held both jobs in one file). `main` code-split every module two or more pages import into
shared chunks; a lean page script is one self-contained IIFE with only the fixed core (`inShared`) outside, so each
carried its own copy of the app's config module (debug hook, request middleware, origins and APIs), sinter's
page-load cache, keys, paths and the like: about 2.2 KB gzip of each page script before its tables. The tables are
not the cause: home's are 2.3-2.6 KB gzip against `main`'s whole 2.9 KB page file (64 against 66 functions). Repetition
across the six pages without the article (sum of gzip / gzip of the concatenation): page scripts 23,086 / 7,942 B,
early requests (seven) 9,342 / 2,734 B, first-frame tables 4,489 / 2,136 B (zlib level 9).

**Rule** (`everyPage` in vite.ts, at `buildEnd`; a build of several pages, `SN_EVERY=0` off): the intersection of the
page modules' static import closures goes into the `sn-rt` code-splitting group, less
- virtual modules, files that are not scripts, navigation modules: their own chunks, or not code;
- the first-frame modules' closure: ff.ts drops a first frame whose tables read the runtime (a first try without this
  dropped every first frame);
- libraries and every module that imports one, to a fixed point over the build's modules (a cycle cannot hide one):
  each page tree-shakes a library to what it uses, the shared chunk would hold the union (the first try put the
  article's markdown library on every page: cold visits +18 to +23 KB);
- modules with a dynamic `import()`: their lazy scripts are made per page (`lean-chunks.test.ts` failed);
- sinter's messages modules, and so what imports them: a message called at a module's top level needs the page's
  dictionary file, which the page's script loads first (`dictionary-file.test.ts` failed);
- then, to a fixed point, a module that imports one that is neither moved nor in the runtime's own modules: the shared
  runtime and the page scripts are bundled apart, so it would be in both, two instances of its state (test/vite/
  rt-every.test.ts: a JSON module's object written by the config module and read by an action; without the rule the
  shared runtime holds a copy). On RealWorld it takes four modules out (safe, store, net, net-token) that are in the
  runtime anyway: 0 B. Source maps of the scripts: no module in both the shared runtime and a page script, before or
  after;
- order: where the app's early module stays in the pages, only sinter's own modules move, so the early module still
  runs before the config module (rt-every.test.ts, second case). What an app can still see: a moved module runs with
  the shared runtime, before the page's script, so before a page-only module the page imported earlier, and once per
  document.
Moved on RealWorld: dist/runtime/{config,flags,env,helpers}.js, keys.js, lazy.js, lean/{env,rt-cache}.js, paths.js,
back.js and the app's src/sinter.config.js and src/islands.js.

RealWorld, JS a cold visit loads (gzip -9 of each file; which files: an observed load in Chromium). `main` measured at
f4832e54; the cause above at 700e9c70; "before" and "rule" at 99d8b307 (the same build with `SN_EVERY=0` and without):

| page | main | before | rule |
| --- | ---: | ---: | ---: |
| home | 36,523 | 26,940 | 26,703 |
| login | 30,058 | 28,697 | 28,495 |
| register | 30,073 | 28,720 | 28,522 |
| article | 58,601 | 55,483 | 55,344 |
| profile | 35,611 | 31,801 | 31,552 |
| editor | 31,697 | 29,853 | 29,645 |
| settings | 30,768 | 29,325 | 29,126 |
| every script of the build | 85,168 | 94,743 | 87,875 |

Session, full loads with a warm HTTP cache (home, article, profile, login, register, editor, settings; the swap
script not counted), cumulative:

| pages | main | before | rule |
| --- | ---: | ---: | ---: |
| 1 | 36,523 | 26,940 | 26,703 |
| 2 | 66,257 | 62,119 | 60,837 |
| 3 | 70,557 | 68,679 | 66,243 |
| 4 | 72,634 | 73,704 | 70,160 |
| 5 | 74,726 | 78,752 | 74,104 |
| 6 | 78,155 | 84,933 | 79,171 |
| 7 | 80,655 | 90,586 | 83,719 |

The curves crossed `main`'s at the fourth kind of page (in the orders home first, login first and article first
alike); with the rule at the sixth. Weather (one page) 8,511 / 8,852 B (blocking / async head) and a one-page build
unchanged, the same files. scripts/size.mjs (its own build, zlib) reports 87,477 B for every script and 83,352 B for the
session at 99d8b307, budgeted at 87.25 and 83.125 KB.
On home (700e9c70), the shared runtime is parser-blocking and grows 911 B while the async page script shrinks 1,141 B; on the
first-frame pages both are `defer`.

**Not in this commit: the early-requests script in two (a)** (figures at 700e9c70). `sn-er-c-<hash>.js` (the request code once, cached) and
a `<page>-er` stub of 158 to 287 B with the page's request functions, both first in the head. Every script 87,583 ->
81,172 B, the session 83,427 -> 77,016 B (below `main` at every page count), but each first visit grows 191 to 473 B
over the rule alone (one more script before the early requests can leave, and the union of the helpers W/N/$hq on
pages that need none). a2 (the first page's API table and fonts' stylesheet as defaults in the shared part): every
script 81,172 with the rule (88,048 alone against 88,553), first visits 21 to 35 B more than (a). A trade for the
owner. Timing at 700e9c70 (throttled, HTTP/1.1, 8 cold loads, one run): the first API request leaves within the
spread (home 186 / 186 / 190 ms base / rule / with (a), article 404 / 408 / 405), home's FCP 842 / 840 / 878 ms. Not built: a more compact form of the tables (no construct dominates).
Caley (seven pages; a copy of its frontend built with the rule at 700e9c70, its own blocking head): 16 page loads
(English and German) and a swap session through its pages with no console error, page error or failed request, and the
same text as without the rule; every script 1,050,031 -> 976,569 B (`main` 624,360: the rest is mostly the lazy
libraries, which a build makes once per page); each first visit 340 to 437 B smaller. Not measured here: HTTP/2.

## 8zl. The first frame at the first paint, and home's (2026-12-15)

RealWorld shifted for a signed-in visitor on this branch and not on `main`: CLS 0.2308 on home, settings and editor in
1 to 4 of 8 cold loads at 412x823 (`main`: 0). The navbar's reserved signed-in row (three hidden items while `/user`
loads) came in 10 to 60 ms after the first paint and moved the page from y=56 to y=102; in every load that shifted, the
first painted frame had the bare navbar. `main` drew it before any paint (its head scripts bound each root as the
parser passed it). The spec had claimed this case since §8t ("the navbar's placeholder in the first frame, CLS 0.23 ->
0"); it held only where Chromium did not paint before the parser was done.

Two causes. A first-frame page drew at `readystatechange` to `interactive`, and Chromium may paint before that. Home
had no first frame: its tags are preloaded by a link, which `ffModule` counted as a request its script makes
("requests tags"), and its async script could run after the first paint (signed out, the banner came late too: 0.04).

The fix: ff.ts draws each root as the parser passes it (a mutation observer, as rt.ts's `pass`), the rest at
`interactive`; a first-frame page's templates go in the head (`templatesFirst`), since a root drawn early needs its
templates (without that the first pass threw and the whole first frame was dropped); a root that meets a template not
parsed yet waits for a later pass. A preloaded resource is marked (`pl`) and counts as requested early. Each pass walks
the body parsed so far for the roots that are left, so a root at the end of a long body costs one walk per parser task
until it comes; a page whose roots are all drawn costs nothing more.

Measured (8 cold loads a cell, signed in and out, unthrottled and 4x CPU / 150 ms / 1.6 Mbps): no shift in any cell
(home, settings, editor signed in; home, login, article signed out; the 0.0032 of the "Your Feed" pill is `main`'s
too). What it costs, signed-out home, throttled, HTTP/1.1, one run of 8 loads: first paint 854 -> 764 ms, 98% of the
text 975 -> 1,101 ms (`main` 746 / 1,021): home's script is `defer` now, behind the first-frame scripts, as on the
other first-frame pages. Home's cold visit +5.1 KB gzip (the shared first-frame script and its tables; 32,114 ->
37,232 B of HTML, scripts and CSS, `main` 47,173); the shared first-frame script +181 B. The runtime and the page
scripts are byte for byte the same.

Tried and left: home without a first frame and its async script `blocking="render"` (first paint 908 ms, 98% of the
text 1,020, no bytes): as a rule for every async page without a first frame it holds the paint of the pages that hold
an early click (three hold tests fail), and only Chromium knows the attribute. `head: 'block'` has no shift and no
first frame, and paints later.

A defect the RealWorld e2e's first-frame check found once home had a first frame: 15 of 272 page loads differed (home,
`/` and `/tag/<name>`, with the tags in the page-load cache). The first frame drew the tag pills and left the marker
after the list (space.ts `waitFor`, static form: `<i class="snw…m" hidden>`, whose only binding,
`($r.tags?.length || !$meta.tags.loading) && $el.remove()`, reads `$el`) to the page's script; the first render removes
it at once. While it is there the rule `.snw…:has(.snw…m) ~ :not(#_) { visibility: hidden }` hides what follows the box,
so the first frame hid the sidebar's neighbours that the page then showed. Home had no first frame before, so this never
met a cache hit. Now `ffModule` knows that binding by its shape (the only `imp` binding of the form
`($) => (cond) && $.$el.remove()`, written by `goneWithRows`) and gives the first frame its condition alone, a function
of its own; ff.ts `gone` removes the element where it holds. Where it does not (no rows yet, loading) the element stays,
as in the first render; where the condition reads something the first frame cannot know, the binding is left to the
page's script as before. The runtime finds no root for the removed marker and binds nothing there (a missing root is
skipped). RealWorld e2e with the check: checked 272, drawn 272, differ 0, 140 passed (before: 272 / 257 / 15).
Bytes: the shared first-frame script +14 B gzip (4,556 -> 4,570), home's tables +17 B (575 -> 592), the other pages'
tables unchanged; `size --check` within budget. Test: test/vite/first-frame-marker.test.ts (the rows cached at load:
before, the first frame kept the marker and the box's neighbour was hidden).

## 8zm. Swaps kept the pages they replaced (2026-12-15)

Found by the comparison with `main` on Caley: twelve swaps (calendar, mail, tasks, contacts, three times) left 34,382
DOM nodes and 16.8 MB, `main` 6,785 and 9.8 MB. RealWorld showed nothing: its pages are about 150 elements (1,093
nodes against 1,000 after four swaps). No test saw it: the suite swaps once or twice and never looks at what stays.

Two chains, from heap snapshots after eight swaps and a forced collection (1,957 of 2,117 detached roots on each):
1. The navigation's `abort` listener. Each swap adds one to the NavigateEvent's signal (rt-swap.ts `run`; src/swap.ts
   on pages with guards, which is Caley's) and never removed it. Chromium keeps a signal that can still abort, and its
   listeners; the listener's scope holds the ready promise `p`, whose result is prepare()'s commit closure
   (swap-run.ts), whose scope holds the parsed page with its templates and the page it replaced. One page a swap.
2. Abort reasons. With the listener gone the same pages stayed, through another path: `abort()` without a reason
   makes a new DOMException, whose stack data keeps the functions that were running and their scopes for as long as
   the signal lives. The aborts of a swap (unmount's resource controllers, `s.busy`, the run's controller) so linked
   each swap's closures to the previous swap's controllers, back to the first. Cutting chain 1 alone changed nothing
   on Caley (34,382 nodes again).

The fix: the listener is a named function, removed once the handler's commit is done, and `p` is dropped; and every
abort of the runtime's passes one reason made once, `GONE` (rt.ts; src/swap.ts has its own): rt.ts (the page's end,
the shared request, a resource's reload and its `when`, pagehide), rt-each.ts, rt-act.ts (`latest`), rt-versions.ts,
swap-run.ts, rt-swap.ts. `isAbort` reads the name, so nothing else changes; an abort's stack now names the module's
start, not the place that aborted.

Caley, DOM nodes / MB after a forced collection (one run a build):

| build | start | 4 swaps | 8 | 12 |
| --- | ---: | ---: | ---: | ---: |
| `main` | 2,592 / 2.95 | 4,452 / 9.21 | 4,917 / 9.49 | 6,785 / 9.77 |
| before | 2,537 / 2.68 | 13,396 / 10.34 | 23,889 / 13.65 | 34,382 / 16.79 |
| listener only | 2,537 / 2.68 | 13,396 / 10.43 | 23,889 / 13.75 | 34,382 / 16.92 |
| both | 2,537 / 2.68 | 3,253 / 9.17 | 3,255 / 10.42 | 3,257 / 11.57 |

Open: the heap of the fixed build still grows about 1.2 MB a round of four swaps with no DOM left behind (`main`:
about 0.3), not traced yet. The page the browser loaded first stays alive after the swaps (one page, not one a swap;
test/vite/swap-release.test.ts allows it). Why `main`, which has the same listener, does not hold the page through it
was not traced in its code. An app's own `abort()` calls are the app's. Bytes: 17 B on a two-page fixture's navigation
script and 30 B on Caley's for the listener.

With the stream kept across the swaps (§8zo, 344ed50f; one run, the same twelve swaps): 3,460 / 9.04, 3,462 / 9.92 and
3,464 / 9.94 after four, eight and twelve, and one `EventSource` for the whole session where the build without the
hand-over opened 16 (one a swap and the load). The heap is then within 2% of `main`'s (9.77 MB) and grew 0.02 MB in
the last round. About 210 nodes more than without the hand-over stay from the first round on and do not grow (+2 a
round); what holds them was not traced. A difference from `main` that remained here: a swap evaluated the next
page's classic script again, so what a page's modules add at module level (listeners on `navigation`, `window` and
`document`) was added once a visit; `main` evaluates a page's module once. Changed in §8zp.

## 8zn. One file for a lazy script the pages build the same (2026-12-15)

**What was done.** A lazy script that reads a chunk the pages share (or reads such a lazy script) is still built for
each page that can load it (vite.ts `lazyScripts`, `build(f, map, def, pg)`): with that page's flags, over what that
page's script holds of the chunk. The build no longer puts the page in its file name (`<chunk>-c-<hash>.js`, before
`<chunk>-<page>-c-<hash>.js`) or in its code, so builds that come out the same have the same content hash and are one
file. Builds that differ, because of other flags or a shared chunk the page does not hold, keep a file each, with no
grouping step. Each page loads the file under a name of its own, `<file>#<tag>`, where the tag is the page's entry's
place among the build's sorted entries, in base 36. The loader caches an instance per name (`__snLd.c[x[0]]`), so each
page still runs the script once and keeps its own instance, as with its own file. The browser fetches the URL without
the fragment (one download; another page's load is a memory or HTTP cache hit).

The script reads its tag from its own URL (`document.currentScript.src`, a wrapper's parameter `__snT`) and ends every
name it reads or writes with it:
- its exports go on `globalThis['__snl_<chunk>#<tag>']`, the global the page's loader table names for it;
- it reads its lazy siblings from their tagged globals, loaded first with the same tag;
- it reads what the page's script holds of a shared chunk from `globalThis['__snc_<chunk>#<tag>']`, where the page's
  script now puts it (before, an untagged `__snc_<chunk>` every page wrote).

A load page A asked for that arrives after a swap to B therefore sets A's names, never B's, and the sibling B loads next
sees B's instance. The members a page's script exposes stay its own: since §8zp a page's script is evaluated once
per document, so they are the same for the document's life. A chunk without exports (imported for its effect) has no
global in rolldown's output: it is wrapped all the same, publishes nothing, and its load is undefined, as before. The
match for rolldown's `var <global> =` allows its unminified spacing (`LEAN_NOMIN`).

What a swap does is unchanged. A -> B runs B's instance over B's script's members. On A -> B -> A, A's first instance
is reused, holding the members of A's first script run. When this was written the swap evaluated A's script again, so
those were no longer the members A's code read (the loader keeps A's name; `leave` clears no entry); since §8zp A's
script is not evaluated again and they are the same ones. A variant that gives each run of a page
its own instance (a run number in the loader, a store per run that `leave` drops, a script of an ended run inert) was
built and measured, and left: running the mail libraries again on each visit cost 373 to 415 ms of main-thread script
on a second visit to Caley's mail view (24 to 64 ms with this change), 1.1 to 1.9 s at 4x CPU (69 to 128 ms), and the
loader 48 B gzip on every page of a site with lazy scripts.

**Measured** (Caley's frontend built against 99d8b307 with the "what every page imports" change, before and after the
first version of this change, untagged names; then against 344ed50f with this change; Chromium, English pages, gzip -9):

| Caley | before | first version | this change (344ed50f) |
| --- | ---: | ---: | ---: |
| scripts in the build | 78 | 59 | 59 |
| whole build, gzip / brotli | 977,011 / 856,427 | 749,338 / 652,384 | 750,940 / 653,539 |
| lazy families with more than one file | 5 (24 files) | 0 | 0 |
| session, calendar first, 7 pages, framework | 325,141 | 296,872 | 297,781 |

Each lazy file built for a page is 43 to 59 B gzip larger than in the first version (the wrapper and the computed
names); the loader is unchanged. The first-visit and session figures of the last column also hold the commits between
the two trees (the swap leak fix, the stream hand-over), which were not separated. Safety, first version, both builds:
16 page loads (en and de) with no console error, page error or failed request and the same page text; the swap session
in rail order; mail -> mail view -> mail -> mail view with a message opened each time, mail view -> calendar -> mail,
mail -> calendar -> mail and mail view -> calendar -> mail view, step by step the same page and reader text. This
change: the same swap runs with no error, the reader text the same (the mail list's relative dates differ by one
character from the earlier run). RealWorld: `diff -r` of its build before and after the first version finds no
difference. `npm run size -- --check` passes.

**Not covered.** The test of a late load (test/vite/lazy-one-file.test.ts) holds page A's request until page B has
asked for the same file. Chromium serves B's script element from A's request while it is out, so both scripts run when
it arrives, A's first, and the untagged global of the first version ends on B's instance too: the test passes on it and
guards the names, not that ordering. The tag is an index into the build's entries: two builds into one output
directory that keep each other's files are not a case the build supports, and nothing checks it.

## 8zo. Streams kept across a swap (2026-12-15)

**What.** `main` (f4832e54, `src/sse-handover.ts`) keeps a stream open across a swap when the next page declares the
same URL, and replays what arrived in between. The lean back end closed the stream at the old page's leave and the
next page opened its own: a gap of 41 to 314 ms unthrottled and about 500 ms on a throttled phone on Caley, in which an
event was received by no connection. Data came back (the next page loads what the stream feeds when its stream opens),
but an event that feeds nothing reloadable (Caley's `<email-notifier>` for `new_email`, any `then` or `app.on`) was
lost. Now `src/lean/rt-sse.ts` parks an open connection when the scope that holds it ends: the old page's mappings,
listeners and heartbeat check go, the transport and the names it listens to stay, and what it receives is held (at
most 1000; past that the oldest go and what the stream feeds reloads at the replay). The next `<sn-sync>` with the same
URL and the same `configure({ transport })` function takes it: no connect, no reload at open, `live` is `open` at once.
A window closes one task after the first park (`setTimeout`; the next page's boot is synchronous and its stream module
is already loaded, so its `later` call has run by then), or at `pagehide`: what nobody took closes, what was taken
gets what it held, in order, and events that arrive meanwhile queue behind them. No code in the shared runtime or in
`swap-run.ts`: the module is loaded only by pages with a stream. The testing module mounts pages without a swap, so
there parking is on only where a test sets `globalThis[Symbol.for('sinter.streams')]`; its transport function is now one
for all renders (as a site's pages share theirs).

**Measured** at 99d8b307 with the rule of §8zk applied:
- Bytes, gzip -9 (a five-page test site; Caley): `rt-sse.js` 1,798 -> 2,107 B (+309) and 1,780 -> 2,087 B (+307). The
  shared runtime and the swap script are byte for byte the same apart from content-hashed file names; pages without a
  stream unchanged. A page with a stream pays +307 to +309 B on its first visit, plus 0 to 4 B in its own script (the
  stream module's hashed name). RealWorld has no stream: `npm run size` unchanged.
- Chromium, a built site with a local event server (test/vite/stream-handover-browser.test.ts): events every 2 ms
  across a swap; in three runs 52, 57 and 49 events arrived between the park and the window's close (went through the
  hold), and the next page's mapping got exactly what the browser received after the park, in order. One server
  connection across A -> B -> Back; a swap to a page without the stream or with another URL closes it. With the old
  rt-sse.ts the same test fails (the event sent from inside the commit never arrives).
- Caley (calendar -> mail, a message's flags changed from inside the commit, so `email_updated` is sent while the old
  page has left): base 3/3 lost (no connection open), this 3/3 received by the kept connection, and the mail page's
  `email_updated -> unread refresh` asked once, right after it. Each swap kept one `EventSource` (base made three:
  the mail page's own `replace` navigation is a second swap). 20 natural calendar -> tasks swaps per side, a task
  created 0 to 600 ms after the click: this 20/20 fresh, one `EventSource` per run, `task_updated` received once in
  each; base 17/20 fresh, its event received by no connection in 8 of 20 (gaps 53 to 372 ms on a loaded machine).

**Not covered.** An event of a name only the next page maps, sent during the swap, is not received (the old page's
`EventSource` did not listen to it; the next page's data loads after it, its `then` does not run). The replay is a task
after the leave, not after `sn-page` as on `main`: an `app.on` added in an `sn-page` listener gets only later events.
A `<sn-sync>` that renders later than the next page's boot (in a branch shown after data) connects anew. A
connection parked by a branch that closes (not a swap) stays open for one task. The heartbeat counts a held event as
received when it arrives, not at the replay. Not measured: throttled devices, HTTP/2, a transport other than
`EventSource` in a browser.

## 8zp. A page's script is evaluated once per document (2026-12-15)

**Cause.** After the two leaks of §8zm, Caley's heap still grew about 1.2 MB a round of four swaps (`main` 0.2 MB);
the DOM did not. A snapshot comparison of rounds 2 and 4 showed code: bytecode, compiled code and scope infos,
reached from page-script globals (`__snc_…`) and from listeners on `navigation`. Every swap evaluated the next page's
classic script (swap-run.ts `classic()`) again, with all it holds: the code each visit compiled was kept, and its
module-level code ran once a visit and added its listeners again. On a Caley build whose page scripts held
src/islands/common.ts, after eight swaps the document had 13 `navigate` and 11 `pageswap` listeners against `main`'s
3 and 1, 11 `currententrychange`, and `keydown`, `change` and `sn-page` growing the same way. All six are Caley's own:
src/islands/common.ts (`keydown`, `pageswap`, `navigate`, `sn-page`, `change`) and src/lib/dialog-history.ts
(`currententrychange`); sinter's own listeners stayed at one. N copies act N times: a keyboard shortcut clicked N
times, the drawer was closed N times, each `sn-page` handler ran N times. In a build where those modules are in the
shared runtime (every page imports them, and the shared runtime runs them once), the listeners no longer pile up, but
a module only some pages import stays in their scripts and still did, and every visit still compiled and kept its
page's code again and started its module-level state afresh.

**Change.** A page's script is evaluated once per document, as `main` evaluates a page's module once (and as
docs/navigation.md already said of app modules). `boot()` (rt.ts) registers the page under its script's URL at a
load too, not only when a swap loads it; prepare() (swap-run.ts) runs only the scripts not registered yet, and the
commit mounts the registered page as before. A second mount misses nothing: a page script's top level is its
definitions, its templates and `boot()`, and everything page-level is set inside the mount and cleared at the
page's end. The page's module-level state and its `__snc_<chunk>#<tag>` members are the same for the document's
life, so a lazy instance bound at the first visit is bound to what the page's code reads on every visit (§8zn's
A -> B -> A note). A script without a URL of its own does not register (none is built).

**Measured** (copies of Caley's frontend built against 8fe639fc and against it with this change, one run each,
desktop, forced collection before each reading). Twelve swaps (calendar, mail, tasks, contacts, back to calendar, so
the fourth swap goes back to the page the browser loaded), DOM nodes / MB (`measureUserAgentSpecificMemory`) / JS MB
after 4, 8 and 12 swaps:

| build | after 4 | after 8 | after 12 | EventSources |
|---|---|---|---|---|
| `main` | 4448 / 9.16 / 7.94 | 4917 / 9.45 / 8.16 | 5389 / 9.68 / 8.33 | 1 |
| 8fe639fc | 3460 / 9.09 / 7.72 | 3462 / 9.98 / 8.10 | 3464 / 10.00 / 8.27 | 1 |
| this change | 3459 / 8.78 / 7.48 | 3459 / 9.05 / 6.56 | 3459 / 9.19 / 6.70 | 1 |

After eight swaps the listeners on `navigation`, `window` and `document` are the same in both builds (`navigate` 3,
`currententrychange` 1, `pageswap` 1, as on `main`): in these builds Caley's common.ts is in the shared runtime. A
few of the page-level ones are 2 where `main` has 1 (`calendar-chosen`, `keydown` 5 against 4): a module two of the
pages import is in each of their scripts, once each; neither build adds more over the swaps. The swap into a page
visited before, click to `sn-page`, six per cell, medians: calendar -> mail 227 -> 214 ms at 1x CPU, 856 -> 951 ms
at 4x (the first context of each call ran at 1.0 to 1.4 s for both builds, the second at 0.7 to 0.9: order, not the
change); mail -> calendar 75 -> 67 ms at 1x, 307 -> 287 ms at 4x. Bytes gzip: the swap script 4,140 -> 4,147, the
shared runtime 21,099 -> 21,101, a page's script the same (calendar 5,570 -> 5,568). Tests:
test/vite/swap-script-once.test.ts (each script evaluated once over twelve swaps, module-level state kept, a
module-level listener acting once, a state value fresh at each mount; fails before: page b's script ran 6 times) and
test/vite/lazy-one-file.test.ts (A -> B -> A, then A's first load of the library binds to the chunk A's code reads;
its swap test now expects A's own reads to count on with the library's).

**Not measured.** Throttled devices beyond 4x CPU; an app whose module-level code relied on being run again at each
visit (none in the examples; docs/navigation.md has said modules run once per document).

## 8zq. The branch against `main`, and what is open (2026-12-15)

This section closes the day's work (§8zk to §8zp) for whoever takes it up. `main` is `f4832e54`. Both sides were built
and measured in one container, interleaved. Rows marked * were measured at `99d8b307` or before and not again; the
others with the change that moved them (§8zk to §8zp). No scorecard was measured in one run at the last head.

**Ahead of `main`.**

| measure | `main` | branch |
|---|---|---|
| script a first visit downloads, weather * | 18,693 B | 8,501 B (−54%) |
| same, RealWorld's seven pages | 30,058 to 58,601 B | 28,495 to 55,344 B (−5 to −13%) |
| same, Caley's seven pages, signed in * | 62 to 171 KB | 40 to 138 KB (−20 to −40%) |
| complete text, cold, slow phone, Caley as it is configured * | 1,542 to 2,588 ms | 1,122 to 1,907 ms |
| first paint / complete text, cold, slow phone, RealWorld over HTTP/2 | home 818 / 982 ms, article 782 / 1,088, login 748 / 744 | 714 / 900, 678 / 994, 688 / 683 |
| main-thread script of a cold start * | | 10 to 26% less where a page has work, login level |
| update every 10th of 1,000 rows * | 1.0 ms | 0.5 ms |

**Level.** 1,000 rows, create / replace / append / clear: 3.6 / 6.1 / 3.0 / 3.4 ms on `main`, 3.3 / 6.2 / 3.1 / 3.4 on
the branch; remove a row 0.5 and 0.5, swap two rows 0.4 and 0.5 (§8zh). Page loads on a fast machine and network
(within a frame or two) and swaps after the first one. The JS heap after one load (0.13 to 0.42 MB lower on six of
seven pages, Caley's mail 0.07 MB higher). Twelve swaps on Caley: 3,459 nodes and 9.19 MB, `main` 5,389 and 9.68
(§8zp).

**Behind `main`.**

| measure | `main` | branch |
|---|---|---|
| every script of the build, RealWorld | 85,168 B | about 88.6 KB (+4.1%) |
| a visit to all seven pages, RealWorld | 80,655 B | about 84.5 KB (+4.7%) |
| every script of the build, Caley | 624 KB | 751 KB (+20%; 1,050 KB before §8zk and §8zn) |
| a visit to seven pages, Caley | 281,713 B | 297,781 B (+5.7%) |
| complete text, RealWorld home over HTTP/1.1, cold, slow phone | 994 to 1,021 ms | 1,039 to 1,101 ms |
| first paint of a repeat visit * | | 32 to 48 ms later (RealWorld), 100 to 150 ms later (Caley's calendar and mail); that paint holds 91 to 100% of the text, `main`'s 1 to 5% |
| first paint, cold, blocking head, Caley as it is configured * | | 228 to 670 ms later (34 to 114 ms with `head: 'async'`) |
| build time * | RealWorld 2.2 s, Caley 43 s | 3.4 s and 51 s, peak memory +22 to 30%; two thirds is the second minifier |
| first swap into Caley's mail * | 283 ms | 470 ms |
| 10,000 rows: JS heap / create * | 12.6 MB / 27.8 ms | 13.1 MB / 29.1 ms |

**What `main` could take without the rewrite.**
- `compileHints`, an option `main` has (off by default). On the branch the article's start-up script went from 22.9
  to 18.3 ms (§8zj); on `main` it was not measured.
- sinter-markdown's entity table unpacked at its first use (`fb6e2e61`, applies to `main` as it is) and the ISO fast
  path in the ordering (`416b9873`, ported by hand to `main`'s src/runtime/store.ts):
  `bench/lean/experiments/main-article-levers.patch`, which applies to `f4832e54`. RealWorld's article at 4x CPU,
  main-thread script, medians of 10 loads, one interleaved run: `main` 182 ms, with the first change 164, with both
  144, the branch 128. With both, `main` was faster than without in 10 of 10 rounds; the 18 ms left favoured the
  branch in 7 of 10. No test was run on the port.
- Caley's first paint over HTTP/2: `bench/lean/experiments/main-caley-levers.patch` (§8s) takes it from 1.2 to 1.6 s
  to 0.8 to 1.0 s, level with the branch. The time to complete text does not move (mail 2,347 to 2,411 ms, the branch
  1,777).
- Not portable: the first-visit bytes (an interpreter's floor is about 9.6 KB on a one-binding page, against 2.9 KB)
  and the complete text sooner (no second renderer, requests started by the head).

**Costs the tables do not show.** Twelve breaking changes (CHANGELOG). 92 build flags a page where `main` has 29 a
site, row code in two forms, two heads. Defects found in the rewrite's own code since its head, each by a measurement
or a targeted check and none by the suite: handlers multiplying across swaps, build state leaking between builds
(§8zg), rows doubled after a failed run and a row short on repeated keys (§8zh), a list ended by one throwing binding
(§8zi), layout shifts on RealWorld (§8zl), pages kept by swaps (§8zm), stream events lost in a swap (§8zo), a page's
script evaluated at every swap (§8zp), and the page error of item 1 below.

**Open, none of it started.**
1. A page error in Chromium on a link from a page with a script to a same-origin page without one. A build of more
   than one page opts its pages in to cross-document view transitions from a script (`VT` in src/lean/vite.ts), so a
   page that gets no script is not opted in; on `main` the opt-in is the app's stylesheet's. Chromium starts the
   transition, aborts it in the incoming page ("Transition was aborted because of invalid state", "ViewTransition
   opt-in disabled") and reports the rejection there as unhandled. Nothing of sinter reads that promise: with every
   `pageswap` and `pagereveal` listener stopped the error came in 6 of 8 runs, with the transition skipped at
   `pageswap` or the opt-in added to the incoming page in 0 of 8. e2e/links/run.mjs meets it on its last link
   (`/?page=3` to `/other/`) and fails when the error arrives before its last check: locally in 2 of 10 runs at
   `99d8b307` and in 4 to 7 of 10 at each later commit; in CI it passed ten runs on five heads and failed both runs
   on 8fe639fc. The rewrite's head has the cause already. Ways out, none built: opt such pages in (an inline `<style>`,
   which a strict `style-src` blocks, or a stylesheet of their own); skip the transition at `pageswap` for a list of
   such pages the runtime would carry; add no opt-in of sinter's own in a build that has such a page. A same-origin
   page outside the build (a server's own page, an error page) is covered by none of them.
2. The first swap into Caley's mail, click to the final text: 470 ms against 283 on `main` (medians of 8; paired
   +171 ms, 7 of 8; throttled +508 ms, 4 of 4, though its first frame comes 372 ms sooner). Measured before §8zm to
   §8zp and not again. In the network log the mail page's own `replace` navigation to `?account_id=…&mailbox=INBOX`
   is a second swap that fetches the page's HTML again (17 KB twice). Not looked at further.
3. Two edge cases of the stream kept across a swap (§8zo): held events are replayed a task after the old page
   leaves, not after `sn-page`; an event whose name only the next page maps is not received during the swap.
4. 10,000 rows (the table above). One object a row is lighter there and heavier on short lists (break-even at 14 to
   68 rows); reconciliation by position was slower on create. Both left out.
5. The row commit (`700e9c70`, §8zh): a run of its differential tests on fresh seeds after the push was planned and
   not done, nor was `main`'s behaviour looked up for a repeated key whose second name collides with another key.
6. On `main` itself: on Caley its DOM nodes grow by about 470 and its memory by about 0.2 MB with every four swaps
   and did not level off in twelve (4,448, 4,917 and 5,389 nodes after 4, 8 and 12 swaps; 6,785 after 12 in another
   run). Whether that is `main`'s runtime or Caley's own code was not looked at.
7. Caley's own layout shifts are in its pages, not in sinter: the calendar below 960 px (0.59, on `main` as on the
   branch), mail's field (0.046) and the tasks footer (0.032). A change to each was tried on a copy of Caley (0.59 to
   0.002, 0.046 to 0.0006, 0.032 to 0); the three patches are Caley's and are not in this repository.

**The check before each push of §8zk to §8zp**, on the exact commit: the build, `tsc`, the whole suite, `npm run
docs` with the tree unchanged, the size check, the weather e2e with both heads, the RealWorld e2e with the first
frame compared on every load. Since §8zp also CI's browser scripts in Chromium (e2e/navigation, e2e/links five times,
e2e/permanent, e2e/swap-csp, the dashboard example's swap script) and sinter-markdown's own checks. e2e/links fails
in part of its runs by item 1.

**A recommendation, not a decision.** The session that measured this recommends parking the branch: not merging
it, bringing the changes of "What `main` could take" to `main`, and looking at item 6. The lead that parking gives up
is the cold visit on a slow phone (the first three rows of the first table). What is decided is the owner's and is
not recorded here.
