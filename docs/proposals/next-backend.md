# The next back end: architecture and plan

Design document, before any code (2026-12-15). Base: `main` at `f4832e5`. Binding inputs: the coordinator's
decisions record (decisions 1 to 10, quoted here as D1 to D10) and the spikes S1 to S7. PR #185
(`claude/lean-rows-bytes-boot`, "the branch") is a reference: ideas named here are rewritten into this structure;
none of its files is copied.

**Measured** marks a number from a spike or the branch's notes; **budget** marks a target this plan sets; anything
else is a design choice for review.

## 0. In one page

- The compiler front end stays as it is. Its output, `CompiledParts` (the IR v2 with its path table `ps`, the
  expression functions `fns`, `prefetch`, `paint`, `embed`, diagnostics), is the input of a new **generator**
  (`src/next/gen`), which writes each page as direct DOM code that imports small ES modules from a new **runtime**
  (`src/next/rt`). There is no IR at run time, no interpreter, no feature flags: a page's imports are its features.
- One renderer, split per page by the build: a **first-render module** (what can render before any interaction) and,
  where it pays, a **rest module** (handlers, actions, forms, closed dialogs, branches that only an interaction or an
  error opens, lazy components), loaded after the first render. The first pass is cheap (§2.3, S7: CPU, not bytes, is
  the remaining gap): a paint pass that clones and writes values only, then a wire pass after the first paint that
  creates effects and subscriptions. Budget: first-render JS ms per page, by trace.
- Delivery: no external script before first paint. Module scripts (deferred by the platform); a per-page **inline
  early script** (budget 200 to 400 B raw) only where the page has requests decided by the URL and token, or CSS
  branches; its responses are handed to the runtime by a fixed contract. Branches on early client state (token
  present, `$url`) are **CSS branches**: both variants in the HTML, an attribute on `<html>` picks one. CSP hashes
  are emitted by the build.
- Navigation: browser navigation + speculation-rules HTML prefetch + next-page data on hover (main's `prefetch.data`,
  loaded after `load`). Swap is opt-in and simple (D6). Streams resume by event id (D7).
- Coexistence: `sinter({ backend: 'next' })` / `SINTER_BACKEND=next` in the Vite plugin and in `render()`. Main's
  back end stays the default and its suite stays green until parity; then the default flips and main's runtime,
  early script and early analysis are deleted.
- Phase 1 ends with weather and RealWorld (home, login, article measured; all seven pages built, since pages share a
  build) on the next back end, under the caps (home ≤ 10 KB, weather ≤ 6 KB gzip before first render), passing their
  suites, and level with S1-A's hand-built numbers (home cold throttled LCP ≈ 880 ms, article ≈ 896; main 1016 and
  1156).

## 1. Architecture

### 1.1 Module layout

All new code lives in new directories. Nothing under `src/runtime`, `src/*.ts` (main's runtime features) or
`src/compiler` changes behaviour in phases 0 to 3, apart from the additive compiler outputs named in §1.8.

```
src/next/
  gen/                 Node only: CompiledParts -> page code (build, dev server, testing)
    index.ts           generatePage(parts, opts): GeneratedPage
    plan.ts            the split: which nodes, templates, handlers, resources go first or rest (SplitPlan)
    emit-dom.ts        roots and templates -> make functions; value bindings; if / else / choice anchors
    emit-rows.ts       keyed lists: per-template row code (make / update / masks), or the generic row path
    emit-res.ts        resources: URL function, key, select, paginate mode, the extensions each one uses
    emit-act.ts        handlers, actions, models, forms (rest module unless the plan says otherwise)
    imports.ts         the import list of each module (the feature set: what a page imports is what it ships)
    inline.ts          the inline early script: requests, token read, branch attributes; its size check
    branches.ts        CSS branches: conditions on early client state, both variants, their CSS
    csp.ts             hashes of inline scripts; meta CSP (the page's, or one added), _headers, csp.json
  rt/                  browser: small ES modules, each imported only by pages that use it
    env.ts             the environment seam (time, timers, storage, history, fetch): browser default, testing's own
    core.ts            reactivity: path table, marks, flush, effects (§1.3)
    dom.ts             writers (text, attr, class, style, show, prop) with main's URL / style safety; tpl(), roots
    if.ts              if / else / choice anchors
    list.ts            keyed lists (§1.4)
    scope.ts           data-sn-state scopes, lets, props (data-sn-with), persist
    events.ts          one delegated listener per event type at the root; queues events until `rest` is loaded
    req.ts             the request core (§1.5), ≈1.5 KB
    req-token.ts       token header, sign-in redirect, 401 handling          (extensions: imported per use)
    req-token-issue.ts a response that issues a token (`f`): pages with a sign-in / issuing action only
    req-retry.ts, req-versions.ts, req-refresh.ts, req-dedupe.ts
    handover.ts        takes the inline script's responses (§3.1)
    res.ts             resources: load, meta, select, key, copy-on-write data
    res-cache.ts, res-pager.ts, res-call.ts (`call=`), res-each.ts, res-write.ts (write-through), res-optimistic.ts, res-embed.ts
    url.ts             $url, path patterns, history writes; url-links.ts (same-page links), url-signed-in.ts
    act.ts             actions: concurrency, body, then / catch, confirm, retry
    model.ts, form.ts, fields.ts, typing.ts, debounce.ts
    components.ts      component scripts; lazy.ts (data-sn-import, lazy helpers); computed.ts (compute)
    nested.ts, sse.ts (§3.6), messages.ts, images.ts (remote)
    prefetch.ts        next-page data on hover (loaded after `load`)
    preload.ts         data-sn-preload after `load`
    swap.ts            opt-in swap (loaded on hover)
    dev.ts             dev warnings, dev builds only (0 production bytes)
    api.ts             the app-facing API under `backend: 'next'` (§1.7)
  build/               Vite integration, called from src/vite.ts when backend is 'next'
    plugin.ts          virtual modules (first / rest), aliases, chunking, dev server
    html.ts            the page's HTML: script tags, inline script, CSP meta, preload after load
    caps.ts            the first-render byte count CI and the build both use
src/shared/            pure modules both back ends use, moved out of main's runtime with re-exports left behind
                       (paths.ts reach helpers, keys.ts $k, url encoding and path matching, safe.ts allowlists)
src/testing/next.ts    render()'s mount of the next back end (§4)
test/next/             unit tests of gen and rt, the imports rule, the skip list
scripts/caps.mjs       CI caps (§4.4)
```

The browser modules are published as `@tiaforge-ui/sinter/next/<module>` (package.json `exports`), so generated
code imports `@tiaforge-ui/sinter/next/list` and the bundler drops what no page imports.

### 1.2 What a compiled page looks like

Direct DOM code, not tables. The branch measured both: generated code per row template was smaller per row and faster
(§8zc: create 1k 3.9 ms against 4.2 for its table path, heap per row 306 B against 576), and direct page code was
8 to 17% smaller than the IR it replaced (§4). The generator emits, per page:

```js
// index.js: the first-render module (one per page, an entry)
import { page, txt, cls, href } from '@tiaforge-ui/sinter/next/dom';
import { when } from '@tiaforge-ui/sinter/next/if';
import { list } from '@tiaforge-ui/sinter/next/list';
import { resource } from '@tiaforge-ui/sinter/next/res';
import { pager } from '@tiaforge-ui/sinter/next/res-pager';
import { fmtDate } from './sinter.helpers.js';                // app helpers, as main imports them
const T = [/* template HTML strings, one per template */];
const PS = { p: [/* parents */], r: [/* reach entries */], x: {/* fixed paths */} };   // main's PathTable, as is
const R0 = [ /* row code of template 3: [make, update, masks, handlerIds] (§1.4) */ ];
page(PS, (pg, $) => {
  const articles = resource(pg, 'articles', ($) => `/articles?tag=${$.$url.tag ?? ''}`, { k: 'slug', pg: pager(10, 'offset', 'page') });
  txt(pg.root(4), ($) => $.$meta.articles.loading ? 'Loading…' : '', [17, 21]);   // deps: path-table node ids
  when(pg.root(5), 2, ($) => !!$.$r.user, [9]);                               // anchor, template, condition, deps
  list(pg.root(6), 3, ($) => $.$r.articles, [12], R0);
  pg.rest(() => import('./index.rest.js'));                                     // absent when nothing is split off
});
```

```js
// index.rest.js: handlers, actions, the templates only an interaction opens
import { action } from '@tiaforge-ui/sinter/next/act';
export default (pg) => {
  pg.on(0, action(pg, { m: 'POST', u: ($) => `/articles/${$.a.slug}/favorite`, ok: [12] }));
  pg.tpl(7, /* make function of the closed dialog's content */);
};
```

Rules:
- Every expression is one of main's `fns` (the compiler's code, unchanged), inlined as an arrow at its use. Helpers,
  namespaces and action functions are imported as `pageLines` imports them today (`helperImports`).
- Dependencies are node ids of main's path table (`ps`), written as literals at each binding. No proxies, no read
  tracking.
- Roots are found once by one scan of `[data-sn]` (main's ids); a template's nodes by fixed child steps from its
  clone (main's `TemplateDef.find` paths), kept by reference.
- A page's modules are evaluated once per document (§8zp): `page()` registers the mount under the module URL; a
  swap mounts the registered page again.
- No module has top-level side effects except `page()` and the app's own imports, so tree shaking works.

### 1.3 Reactivity: the compiler's model

Taken from main's IR and the branch's §8b, which measured it against proxies (create 1k 6.0 against 8.6 ms):
- `core.ts` holds `subs[node]` (effects by path node), a dirty set of `[node, scope]` marks, and `flush()`.
- An effect subscribes once, at creation, to the node ids its binding's `d` lists. It never re-subscribes.
- A write marks the nodes its code's `w` lists (handlers, models, `then`, actions, server events); the runtime marks
  the fixed paths it writes itself (`ps.x`: `$r.<name>`, `$meta.<name>`, `$url`, `$now`, `$s<sid>.**`).
- `flush()` spreads each mark through `ps.r` (main's `decode` / `passes` / `level` from `src/shared/paths.ts`), with
  the scope checks the build left (`{name}` segments, a row's index `#`, marked rows `~`), and runs each reached effect
  once, in creation order. Flush is a microtask; server events flush on the next frame (a burst renders once).
- Resource data is copy-on-write, so a kept row compares by identity.
- A throwing binding keeps the element's old value (D10); the dev module warns (main's warning 6).

### 1.4 Keyed lists and rows

- `list(anchor, tpl, items, deps, rows?)`: keys from the template's `key` / `keyFields` (main's IR), `$k` for
  escaping. Row code per simple template (value bindings and handlers only, one element, ≤ 32 values: the branch's
  §8zc rule): `make(rec, el)` finds and keeps the bound nodes, `update(rec, $, mask)` writes the values whose bits a
  mark reaches, `masks` maps dependency nodes to bits. One watcher per list, no effect per row. Handlers are made once
  per template and found from the row's record by the delegated listener.
- Other templates use the generic path: one effect per binding, created when the row is made.
- Reconciliation, from §8zh (each was a defect found only by measurement there): the first render inserts rows into
  the live parent one by one (no fragment); a full replace with no kept row is one `replaceChildren`; a run's
  decisions rest on `rows` (the last finished run) and `rs` (this run's rows by item), so a run that throws leaves the
  document as it was and the next run shows every row once; a repeated key is renamed until the name is free.
- Gates (phase 4): js-framework-benchmark create / replace / append / update / swap / remove / clear within 5% of
  main, create 10k within 5% (main 27.8 to 30.8 ms; the branch was 29.1 to 38), heap per row within 10% of main.

### 1.5 Requests and resources

**The request core** (`req.ts`, budget 1.5 KB gzip): `send(req)` = the middleware chain from `configure({ request })`,
`fetch`, JSON body / reply, `AbortController` per load with one shared abort reason (`GONE`: §8zm, an abort without
a reason kept every swap's closures alive), the timeout, the error shape (`SinterError`: status, body, message), the
API table (`$apis`: base, credentials, static headers) and the origin allowlist. Nothing else.

**Extensions**, imported only by pages whose resources or actions use them, decided by the generator from the IR:
`req-token.ts` (an API with a token: header, `signIn`, 401 → sign out; ≤ 650 B), `req-token-issue.ts` (a response
that issues the token, `f`: only pages with an action calling such an operation; ≤ 200 B), `req-retry.ts` (`data-sn-retry`, backoff),
`req-versions.ts`, `req-refresh.ts` (`refresh=`, focus / online), `req-dedupe.ts` (several resources, one URL),
`handover.ts` (the page has an inline early script; ≤ 300 B). In main these are one layer for every page (§2 of the branch's
notes: 3.6 KB on RealWorld home whatever the page uses).

**Resources** (`res.ts`): the generator writes each resource's URL function (main's compiled `u`), `when`, key,
select, total, order and its extensions; `res.ts` loads, marks `$r.<name>` / `$meta.<name>` and keeps the data
copy-on-write. `res-cache.ts` (`cache`: sessionStorage, shown on a repeat visit at mount, then revalidated; not drawn
before the script, D2), `res-pager.ts` (keyset / numbered / append, `model: $url.page`), `res-each.ts`,
`res-embed.ts` (server-embedded `data-sn` JSON), `res-write.ts` (write-through) and `res-optimistic.ts` are
separate. A resource whose operation needs a token and no token is stored is empty and loaded at mount, with no
request (main's rule; it is also what makes the token a CSS branch, §3.2).

### 1.6 Actions and other interaction code

Handlers (`on`), actions (`ActionDef`), models, forms, field errors, typing and debounce run only after an event, so
the plan puts them in the rest module (§2). `events.ts` (in the first module, budget 0.25 KB) registers one listener
per event type at the root (main's `IR.ev`); an event that arrives before the rest module ran is queued and replayed
in order once it has. Its default action:
- `submit` of a form with an action, and `click` on an element with an action or a handler whose code calls
  `preventDefault` (the compiler knows: `$event.preventDefault()` in the handler, or an action on a link): prevented
  at once, replayed later;
- every other event: not prevented (a plain link navigates, a checkbox toggles; its model writes on replay).

### 1.7 The app-facing API

Apps import `@tiaforge-ui/sinter` (`configure`, `header`, `onUnauthorized`, `loginRedirect`, `takeReturnUrl`,
`clearStored`, `navigate`, `signOut`, `instance(doc).resource(name)`, `apiOf`, `SinterError`, `date`, `relative`,
`number`, `bytes`, `attrAllowed`, `styleAllowed`), and `/retry`, `/ws`, `/messages`. RealWorld's config module and
`islands.js` do. Under `backend: 'next'` the plugin resolves these specifiers to `src/next/rt/api.ts` and its
siblings, with the same signatures, so app code does not change and main's interpreter never enters the bundle.
`api.ts` itself is small; what it wires (middleware, token hooks) is in `req.ts` and `req-token.ts`.

### 1.8 What the compiler gives, and the two additions

The generator reads `CompiledParts` as `compileParts` returns it today, with `early: false` (main's early analysis
does not run) and `paintCss` on (reserved space). Two additive outputs, behind `backend: 'next'` so main's output is
byte for byte unchanged:
1. `PrefetchParts.res[i]` gains `a` (the API's request settings, an index into a new `as` table, as `EarlyIR.as`) and
   `r` (needs the token): the inline script and next-page data then share one analysis (§3.1).
2. `CompiledParts.facts` (new): per `if` / `ch` / class / show binding of the first render, whether its condition
   reads only early client facts (token presence per API, `$url` params and path, see §3.2), with its fact set.

Everything else the generator needs is already in the IR: `dl` (inside a dialog), `lo` (low priority), the state
paths handlers write (`w`), templates and their keys, `ev`, `cp`, `lm`, `si`.

## 2. The split renderer

### 2.1 What goes first, what goes later

`gen/plan.ts` walks the IR from the page roots and puts each template, binding, handler and resource in **first**
or **rest**:

| goes to rest | how the compiler knows |
| --- | --- |
| every handler, action, model setter, form / fields / typing / debounce code | `Binding.k` `on` / `model`, `IR.actions` |
| templates inside a closed `<dialog>` (and their bindings) | `NodeDef.dl`, the dialog has no `open` |
| `data-sn-if` branches whose condition is false at first render and reads only state that handlers write | condition's deps ⊆ the union of handlers' `w`; its value with the initial state is false (main's build-time evaluation, `evaluation.ts`) |
| error branches (`$meta.<r>.error`, `data-sn-catch` lists) | the condition reads only `$meta.*.error` |
| lazy components and `data-sn-import` packages | `lm`, `imp` bindings |
| resources read only by rest templates (`lo` today) | `ResourceDef.lo` and the plan's reach |

Everything else is first: roots, branches that data or the URL can open (`loading`, empty states, `user`),
lists, pagers, lets, component templates rendered at first render, resources and their extensions.

A branch in rest that becomes true before the rest module has run (an error before it loaded) awaits it: the anchor
renders when the module arrives (one frame late, an error message).

**Split only where it pays.** If the rest module would be under 1 KB gzip (budget; to be tuned by S7 and phase 1),
the plan keeps one module per page. A page with no handlers has no rest module.

### 2.2 How both load

> **Amended after S7's final report.** Deferred and module scripts run after the browser's first (blank) paint; the
> branch's blocking first frame drew before it, and after a split the bytes no longer decide (S7: the pruned 15.7 KB
> arrive before the CSS). So the first module's paint pass runs **synchronously at the end of `<body>`**, before the
> first paint. Phase 1 builds two delivery modes and the gate picks one on cold **and** repeat visits:
> (a) the first-render code inline at the end of `<body>` (S7 settings 830 vs branch 818 cold; 30 to 50 ms behind
> files on a repeat visit: no HTTP or code cache), and (b) one classic blocking `<script src>` at the end of `<body>`,
> preloaded from `<head>` (cached and code-cached on repeat visits). The rest module stays deferred. The CI rule
> becomes: no blocking script in `<head>` besides the inline early-request script, no second renderer, at most one
> end-of-body render script. The list below describes the earlier module-entry plan; 1.13 and 1.21 adapt it.
>
> **Superseded (draw-head, 2026-12-18).** Both modes are gone, with the inline early script: no page gets an inline
> script. A shared head file (`app-head-<hash>.js`, parser-blocking, before the stylesheets) sets the CSS branches'
> facts, runs the sign-in guard and starts the early requests; an async draw file draws the first frame and loads
> the first-render file; a page without a draw file loads its first-render file async at the end of `<body>`
> (rt/CONTRACT.md "The build", "Draw pass" 12). A strict `script-src 'self'` allows it, and the build adds no CSP
> `<meta>` by default (one stops Chrome's preload scanner).
> **Amended by D-draw (§2.4):** a page with a draw module gets its draw script in `<head>` and its first-render script
> as a file after the first paint; the rules above hold for pages without one.

- The first module is the page's entry: `<script type="module" src="/assets/index-<hash>.js">` at the end of
  `<head>`, after the stylesheets. Module scripts are deferred by the platform: nothing external blocks the parser or
  the first paint (D1). Its static imports (the shared runtime chunk) get one `<link rel="modulepreload">` each, which
  Vite writes; the build keeps the first render to **two files** (shared runtime chunk + page entry; checked by the
  caps script).
- The rest module is a dynamic `import()`. It is requested at the end of `page()` (after the page's own requests have
  started), through `<link rel="modulepreload" fetchpriority="low">`, and evaluated when the first render has
  settled (every first-render resource loaded or failed) or at the first queued event, whichever comes first.
- **Shared chunk.** `build/plugin.ts` gives Rollup / Rolldown one group, `sn-rt`, for the `src/next/rt` modules that
  at least half of the pages' first modules import (main's `sinter-head` sharing, and the branch's §8zk rule); other
  runtime modules go into the pages that use them. Rest-only runtime modules (`act`, `form`, ...) form `sn-act`.
- Classic `defer` scripts (S1-A's form) against `type=module` was not measured; phase 1's gate compares the two
  (open question Q2).

### 2.3 A cheap first pass (CPU, not only bytes)

S7 (Caley contacts, early result, measured): an ideal pruned split (15.7 KB gzip before text) still shows the text at
871 to 963 ms, against 749 to 783 for the branch's dedicated first-frame renderer and 814 to 834 for main with levers.
Traces at 4x CPU: the first-frame renderer spends 46 ms of JS on the rows, the general runtime path about 105 ms for
the same rows with no unused code. So the remaining gap is CPU per first render. D2 stays (one renderer); its first
pass must cost what a dedicated first-frame renderer costs. The generator and runtime therefore have two passes over
the same generated code:

1. **Paint pass (before the first paint after data).** For each root and each row: clone the template (one
   `cloneNode(true)` of a precompiled `<template>`, or, for a list's rows, one `innerHTML` / `insertAdjacentHTML` of a
   string the generated row function builds with escaped values; which is cheaper is measured in task 1.21), fill
   values with direct writes (`node.data = v`, `setAttribute`, `className`) found by the fixed child steps, insert.
   Nothing else: no effect objects, no subscriptions, no row records kept beyond the list's key → element map, no
   listeners (the delegated root listeners of `events.ts` exist already and find handlers lazily). Generated code:
   each template gets a `paint(el, $)` function beside its `make` / `update`.
2. **Wire pass (after the first paint).** Scheduled with `requestAnimationFrame` + a task (or `scheduler.yield()`
   where present), and run at once if anything marks a path or an event arrives first: creates the effects /
   row records (`make` finds the nodes again from the painted elements), subscribes them, and evaluates each binding
   once; a value that changed since the paint pass is written (so data that arrived between the passes is correct).
   Large lists may wire rows lazily: a list's watcher wires a row the first time a mark reaches it or an event targets
   it (to be decided by measurement; lazy wiring trades steady-state code for first-pass time).

The paint pass is the first render; the wire pass is the same renderer making the page live. Tests run both passes
before `render()` returns (and `render(html, { wire: 'late' })` tests the window between them).

**Budget: first-render JS ms**, per page, measured by trace (4x CPU, cold, the harness of task 0.5 extended with
S2's `trace-scripts.mjs`): the main-thread time from the first module's evaluation to the paint pass's end. Targets:
Caley contacts ≤ 50 ms (the branch's first-frame renderer: 46 ms on its rows); RealWorld home and article ≤ the
branch's first-frame + page-script figures for those pages, measured once in task 0.5 as the reference; weather the
same. The caps script cannot measure it (it is a trace), so it is a phase-gate number, recorded per page in the gate
table, not a per-commit CI check (Q8 asks whether to add a CI trace job).

### 2.4 Draw pass (amendment D-draw)

> **Amended after the draw-only spike** (Caley contacts, hand-written draw, against main 6435864e with its quick
> fixes: cold h2 −111 ms shown, cold h1 −53, repeat −48, returning visitor −35). The contract is CONTRACT.md "Draw
> pass".

- **Design.** gen/emit-draw.ts writes, from the same plan and the same template HTML as the paint pass, a **draw
  module**: straight-line DOM code with no reactive setup (no scopes, effects, marks, row records). The build bundles
  it into one content-hashed classic script, `<script async blocking="render" src>` where main's head scripts went
  (before the stylesheets): it prepares (templates, `Intl.Collator`s) while the CSS loads, draws once the document is
  parsed (`readystatechange`), and no frame is painted before it ran. The rest of next (today's first-render script,
  then the rest module) is a file requested after the first paint. The runtime **adopts** the drawn nodes: the paint
  pass's `clone(t)` returns the drawn instance of `t` (in creation order per template) and the writers, which compare,
  write nothing; instances it does not adopt are removed at the end of the paint pass. No re-render (one costs LCP
  +100 to 220 ms: the spike). Clicks before the runtime are queued by the draw script and replayed (split.ts's queue);
  native links work.
- **Fallback.** A page the draw emitter cannot cover gets no draw module and keeps today's paint pass (incremental
  rollout); the adoption code is compiled out of its first-render script (pages without one do not grow).
- **Equality test.** For every fixture page and state: the drawn DOM equals the paint pass's DOM (DP-A).
- **CSP.** Chrome's preload scanner drops every preload of a scan that sees a CSP `<meta>` (not only those after it),
  so a parser-blocking script before the stylesheets leaves them to the parser (+130..+190 ms FCP). A draw page has no
  inline script, so the build adds no `<meta>` to it by default (user decision 2026-12-17, after the draw-head
  measurement: without it a parser-blocking head script costs nothing; `csp: { script }` still adds one).
- **CI rules** (caps.ts): one draw script in `<head>` per page is allowed (`<page>-draw-<hash>.js`, blocking or
  `async blocking="render"`), no render script beside it; the draw pass is the one allowed second renderer (it holds
  no rt module), guarded by the equality test. New report: **bytes before first paint** (the head's inline script and
  the draw script; without a draw script, everything before first render); no cap yet.

## 3. Delivery

### 3.1 The inline early script

> **Superseded (2026-12-18):** the same code is now each page's function in the shared head file
> (`app-head-<hash>.js`, `data-sn-head`), with no 800 B cap (the head file has its own ratchet). See rt/CONTRACT.md
> "The early script: the head file".

**What it does** (budget 200 to 400 B raw, minified; the build warns above 600 B and the caps script fails above
800 B): reads the stored token of each API the page's early requests need; sets the CSS-branch attributes on
`<html>` (§3.2); computes the URL of each early request from `location` (path patterns, query params, a pager's
`model` page); starts each with `fetch(url, { priority: 'high', headers, credentials, signal })`; hands them over.
Spike S1-A's version did the same in 1.3 KB raw and cost about 15 ms of main thread at 4x CPU (measured); the
generated one is specialised per page (no generic URL reader: each page's patterns compiled to a regexp or a split).

**Source**: `parts.prefetch` (the URL-only resources that next-page data also uses, so one analysis feeds both), with
the API settings and the token rule (§1.8). A resource whose operation needs the token is not requested without one.
`data-sn-signed-in` with no token: the script sends the visitor to sign in (main's `si` rule), before the body parses.

**When it pays.** Emitted only when the page has at least one request it can start, or a CSS branch. A request whose
URL is a constant, with no token, no middleware change and default credentials, is a `<link rel="preload" as="fetch"
crossorigin>` instead (main does this today, `preloadLinks`): zero bytes of script. A page whose only fact is a CSS
branch gets the attribute setter alone (≈60 to 120 B).

**Handover contract** (`handover.ts`, budget 0.3 KB, coordinator 2026-12-15; was 0.15):

```js
// written by the inline script
globalThis[Symbol.for('sinter.er')] = new Map([[url, { p: fetchPromise, c: abortController, s: signature }]]);
// signature: [method, credentials, ...headers].join('|'), the headers as Headers iterates them (sorted, lowercase
// names), each `name,value`: "GET|include|accept,application/json|authorization,Token …" (task 1.4: `,` not `:`, so
// handover.ts compares a spread Request's headers without mapping them); `url` absolute (`Request.url`'s form);
// `p` with a catch attached (an aborted or failed early request must not reject unhandled)
```

`req.ts` asks `handover.take(request)` after the app's middleware has run, before `fetch`: the entry for the URL is
used (and removed) only when the final request's signature equals `s`; otherwise it is aborted and a fresh request
goes out (main's contract, `runtime/handoff.ts` `take`, the same reasoning: a middleware may change a request). At
`load`, what nothing took is aborted; a handover module that runs after `load` sweeps in a microtask instead.

**Middleware qualification.** The build already decides whether the app's config may change requests
(`request-hooks.ts` `changesRequests`, a static analysis). When it may, the page gets no early requests unless the app
qualifies its middleware: `configure({ request: [mw], early: { safe: true } })` (the middleware passes the early GETs
on unchanged) or `early: { headers: { 'X-Client': 'web' } }` (it only adds these constant headers, which the inline
script then sends too). The build reads the declaration statically from the config module (as `changesRequests` reads
it). A wrong declaration costs a second request (the signature differs), never wrong data. RealWorld's `currentUser`
middleware changes only responses: `changesRequests` already says no for it (main hands its early responses over).

### 3.2 CSS branches for early client state

**Facts**: token present per API (`t`), and `$url` predicates (a param's presence or equality with a literal, a path
pattern's match). At most 3 facts per page (else none is used and the build reports it, info level).

**Finding them** (`gen/branches.ts`, from `CompiledParts.facts`): an `if` / else / choice anchor, class or show binding
rendered at first render whose condition, evaluated with the build-time evaluator under each combination of facts
(main's `evaluation.ts`, as `prerender` decides branches), is decided in every combination. A resource needing a token
counts as "empty, loaded" without a token and as "unknown" with one; "unknown" takes the branch of a truthy value (the
visitor is assumed signed in, as S1-A did: correct for every RealWorld page).

**Emitting**: both variants are written into the HTML at the anchor, as the template renders with no data (main's
prerender does this for constants), each top-level element marked `data-sn-v="<fact-expr>"`. The page's stylesheet
(not an inline `<style>`: no CSP change) gets `html:not([data-sn-f0]) [data-sn-v="f0"], html[data-sn-f0]
[data-sn-v="!f0"] { display: none !important }`. A variant whose top level holds bare text is not eligible (reported,
info level). Values a variant shows that come later (the user's name) get reserved space: main's `paint` reserves the
lists' space; text values get a hidden placeholder of the build's estimated width (`layout.ts`) inside the variant.

**At mount**: the runtime renders the anchor as always and removes its `[data-sn-v]` variants in the same task, so
no frame shows both or neither. (Adopting the matching variant instead of replacing it saves a few nodes' work; left
out of v1, main's adoption code is the kind of complexity this design avoids.) Goal CLS 0; checked in phase 1 on
RealWorld signed out and signed in.

### 3.3 CSP

`gen/csp.ts` collects the `sha256` of every inline script of each page (the early script, speculation rules, which
main already hashes). Outputs, per build:
- a page with a CSP `<meta>`: the hashes added to its `script-src` (main's speculation-rules mechanism, extended);
- `dist/.sinter/csp.json`: page path → `{ script: ['sha256-…'] }`, read by sinter-axum and sinter-aspnetcore's
  middleware to build the `Content-Security-Policy` header per page (packages change in phase 3);
- `dist/_headers` lines (Netlify / Cloudflare Pages) when the build has `redirects` on;
- a page no policy governs the scripts of: a `<meta>` of its own with `script-src 'self'` and the hashes (decided
  after 1.17, replacing the Caddy / nginx snippet files; `sinter({ csp })`, docs/security.md);
- one info line naming what a server that sends its own CSP header must do (as main does for speculation rules).

### 3.4 Fonts and `data-sn-preload`

- Fonts (D3): no font preloads by default (S1: preloads cost 120 to 190 ms FCP, LCP within noise). `fonts.preload`
  stays as an option; the build warns when the preloaded fonts' bytes exceed the page's first-render JS plus its
  embedded data. A font swap after load is fine where CLS stays 0 (`size-adjust` fallbacks: main's `font-metrics.ts`).
- `data-sn-preload` (D4): instead of `<link rel="modulepreload">` in the head, `preload.ts` (in the shared chunk only
  if most pages use it, ≈0.1 KB) adds those links at `load`.

### 3.5 Next-page data, prerender, swap

- HTML prefetch: main's speculation rules, unchanged. Prerender stays optional (`prefetch.html.prerender`).
- Next-page data (D5, S3: worth 70 to 130 ms on a navigation): `prefetch.ts` is imported at `load` by pages with
  `prefetch.data` (not in the first render). On hover (main's 65 ms), touch or press, it requests the next page's GET
  requests from the shared description module (main's `PrefetchPage` format, produced by `prefetch-build.ts`,
  unchanged) and stores them in sessionStorage as main does; the next page's `res-cache.ts` shows them at mount and
  revalidates. Pages without the inline script for that resource read it the same way.
- Swap (D6), `swap.ts`, opt-in (`swap: true`), loaded on hover. On hover, in parallel: the swap module, the next
  page's HTML (`fetch`), its first module and rest module (`modulepreload`), its data (as above). The click commits:
  1. one task: dispose the old page (every effect, listener and EventSource; aborts with the one `GONE` reason),
     replace `<body>`'s children with the next page's, moving `data-sn-permanent` elements untouched (`moveBefore`
     where the browser has it; no `await` between the removal and the move, so media keep playing), update the head
     (title, meta, stylesheets added before the body swap);
  2. mount the next page from the registry (its module evaluated once per document, §8zp), or import it first.
  Back / Forward: `popstate` with the history state the swap wrote; a delegated `click` listener on `document` for
  same-origin links of the build's page list; the Navigation API used where present, never required. Accept (D6):
  throttled swap no slower than a browser navigation (S3's harness), the dashboard's `e2e-swap.mjs` in three
  browsers, RealWorld e2e 140/140 with `swap: true`.
- The branch's open item 1 (a page error in Chromium from the view-transition opt-in on pages without script) does
  not arise if the opt-in stays in the app's stylesheet, as on main. Keep it there.

### 3.6 Streams

`sse.ts` (D7): records `lastEventId` of every event; a reconnect (its own, or the next page's connection to the same
URL after a swap) opens `new EventSource(url + '?last_event_id=' + id)` (a new `EventSource` does not send the
`Last-Event-ID` header); after the server's `resumed` event it skips the reloads it would do at open; a `reset` event
(unknown or too old id) reloads as today. Disposing a page closes its `EventSource`. No parking across a swap (the
branch's §8zo mechanism and its two uncovered cases go away). The server side (an id per event, a replay ring,
`resumed` / `reset`) is the app's: Caley's estimate is 90 to 110 lines (S5). sinter-axum's SSE helper, if it has one,
gets it in phase 3 (Q5).

## 4. Testing

### 4.1 render() on the next back end

`render(html, { backend: 'next' })`, or `SINTER_BACKEND=next` for a whole run, goes through `src/testing/next.ts`:
1. compile with the real compiler, as today (`compilePage`, `early: false`);
2. `generatePage(parts, { format: 'function', split: options.split ?? 'eager' })`: the same code as a build, with
   imports as parameters of one function instead of `import` statements, evaluated with `new Function` and given the
   rt modules (no module loader in happy-dom);
3. the rest module is loaded at once by default (`split: 'eager'`); `split: 'late'` holds it until `loadRest()`, for
   the tests of early events;
4. the runtime's `env.ts` takes main's `Env` shape (time, timers, storage, history, navigation, frames), so
   `render()`'s fake clock, storage and history drive it unchanged; `mockRequests` is a middleware for `req.ts`, and
   `mockStream` a transport for `sse.ts`;
5. it returns the same `Rendered`: the adapter implements what render() uses of main's `App` (`isDirty`, `flush`,
   `req.inflight` / `waiting`, `busy`, `mark`, `destroy`, `afterFlush`, `scopeState`, `resource(name)`).

Main's behaviour tests are the contract. A test that cannot apply (it tests main's early script, `firstPaint()`,
the core flags or the interpreter's internals) is listed in `test/next/skips.ts` with its reason, by file and name;
every skip is reviewed, and the early-script tests are replaced by tests of the inline script and CSS branches
(`test/next/inline.test.ts`, `test/next/branches.test.ts`). `render({ firstPaint })` and `firstPaint()` run the draw
pass on next (src/testing/next.ts: the page's draw module over the HTML, then the first module adopts it), so main's
first-paint tests run on it; those that find a gap of the draw are listed as `draw`, those where next shows what its
runtime shows at mount (main's early script left it to the page module) as `differs`. The skip list shrinks per phase;
its count is part of each gate.

### 4.2 Suites that gate (exact commands)

| suite | command | when |
| --- | --- | --- |
| types and build | `npm run typecheck && npm run build` | every commit |
| main's suite, main back end | `npx vitest run` | every commit (never red) |
| next unit tests and the imports rule | `npx vitest run test/next` | every commit |
| behaviour on next | `SINTER_BACKEND=next npx vitest run test/behaviour test/testing docs/recipes` | every commit from phase 1 (skips listed) |
| build tests on next | `SINTER_BACKEND=next npx vitest run test/vite` | phase 2 on |
| caps | `npm run caps -- --check` | every commit from the end of phase 1 |
| weather e2e (22) | `cd examples/weather && SINTER_BACKEND=next ./e2e.sh` | phase 1 gate on |
| RealWorld e2e (140) | `cd examples/realworld && SINTER_BACKEND=next backend/build.sh && backend/e2e.sh token` | phase 1: `swap: false` build, swap-only specs excluded; phase 3: 140/140 with swap |
| dashboard swap | `cd examples/dashboard && SINTER_BACKEND=next npx vite build && node e2e-swap.mjs chromium firefox webkit` | phase 3 |
| browser scripts | `node e2e/navigation/run.mjs`, `e2e/links`, `e2e/permanent`, `e2e/swap-csp` with `SINTER_BACKEND=next` | phase 3 |
| timing | the measurement harness (`spikes/s1s2/tools/meas.mjs`, its mock API; S3's `cdp.cjs` for navigation) under `flock …/measure.lock`, 7 runs, interleaved with main and S1-A | each phase gate |

### 4.3 The imports rule

`test/next/imports.test.ts` (the repository has no ESLint; main's `core-imports.test.ts` does the same kind of
check). It follows every value import, re-export and dynamic `import()` from `src/next/rt/**` and fails on:
- any file reachable from `package.json` `exports` `./runtime` and `./runtime/*`, and from `.` (`src/index.ts`): this
  is main's interpreter and its features, defined mechanically, so a new main feature is covered without editing the
  rule;
- `src/early*.ts`, `src/runtime/**`, `src/lean/**` (the branch's directory, by name);
- the specifiers `@tiaforge-ui/sinter` and `@tiaforge-ui/sinter/runtime*`.
Allowed: `src/next/rt/**`, `src/shared/**`, and type-only imports (`import type` from `src/ir.ts`,
`src/runtime/env.ts`'s `Env`). The same strict rule holds for the rest of `src/next` but its build-time code.
`src/next/gen/**` and `src/next/build/**` run at build time in Node (coordinator, task 1.8): they may import the
compiler (`src/compiler/**`, `src/ir.ts`, and whatever those reach transitively, main's runtime included: the rule
exists so main's runtime never ships in a next page, and these never ship) and Node modules, but must not import
*directly* `src/runtime/**`, `src/early*.ts`, `src/lean/**`, a file of main's interpreter the compiler does not reach
(`src/sse.ts`), or the package's runtime specifiers; and no `src/next/rt/**` values (they emit its specifiers as
strings). A second test builds the dashboard example with
`SINTER_BACKEND=next` and fails if any output chunk holds a module from the forbidden set (the bundle-level check D9
asks for).

### 4.4 Size caps in CI

`scripts/caps.mjs` (npm script `caps`), using `src/next/build/caps.ts`:
- builds `examples/realworld` and `examples/weather` with `SINTER_BACKEND=next` into a temp directory, with
  `build.manifest: true`;
- per page: **before first render** = the inline scripts' bytes + the entry module + its static import closure (from
  the manifest: `imports`, not `dynamicImports`), each file gzip -9 on its own, summed (the branch's
  `bench/bytes/attr.mjs` method); since 2026-12-19 (user decision) + the page's templates in its HTML (`<template
  id="sn-t-N">`: main's in the head, next's first-paint ones in the body), gzip -9 as one block, on both back ends
  (src/next/build/caps.ts says why one block);
- caps (D9): RealWorld `index.html` ≤ 10,240 B; weather ≤ 6,144 B; every RealWorld `.js` file ≤ 69,632 B (68 KB);
  inline early script ≤ 800 B raw (gone since 2026-12-18: no inline script; the head file has its own cap);
- structure checks: no `<script src>` without `type="module"`, `defer` or `async` in any built page; at most two
  script files before first render; no chunk with modules of both `src/next/rt` and main's runtime (one renderer);
- prints a per-module table (bytes by rt module, page code, app code), which each task's byte gate reads;
- CI: a step `npm run caps -- --check` after `npm run size -- --check` in the `test` job, on every commit. During
  phases 0 and 1 it reports without failing (`--report`); it fails from the phase 1 gate on.

## 5. Migration: two back ends, one green branch

- `sinter({ backend: 'main' | 'next' })`, default `'main'`; `SINTER_BACKEND` (listed in `proc.ts` `Switches`)
  overrides it for examples and CI. `render()` reads `options.backend ?? SINTER_BACKEND`.
- In `src/vite.ts`, `backend === 'next'`: the page's virtual module (`${PREFIX}${rel}.js`) is the generated first
  module (and `${rel}.rest.js` the rest), the `sinter:early` plugin and the head scripts are off, `firstPaint` is
  ignored (with an info line), and `build/html.ts` writes the script tags, inline script and CSP. Main's path is
  untouched: one `if` at each of those points, no shared state.
- Moving a pure module to `src/shared/` leaves a re-export at its old path; main's tests prove nothing changed.
- `npx vitest run` on the main back end is green on every commit; the next suites have explicit skip lists. Nothing
  of main is deleted before the flip.
- **Flip** (end of phase 4): default `'next'`; main's suites run on next (the skip list is empty or each entry is a
  dropped behaviour the coordinator accepted). **Removal** (phase 5): `src/runtime/**`, main's runtime feature
  modules, `early.ts`, `early-opaque.ts`, `compiler/early-parts.ts`, `early-render.ts`, `first-paint.ts`,
  `hand-off.ts`, `core-parts.ts`, the flags, the `sinter:early` plugin and `firstPaint`; then `backend` is removed and
  the docs updated (`docs/first-paint.md`, `navigation.md`, `testing.md`, `spec.md`).

## 6. Phased tasks

Each task: ≲ 1 to 2 h, one agent, one commit or a few, its own tests in `test/next/`. "Bytes" is the gzip of the rt
module(s) it adds, from `npm run caps -- --report`'s module table. Timing gates only at phase ends.

### Phase 0: ground (all parallel)

| id | task | gate |
| --- | --- | --- |
| 0.1 | `src/shared/`: move `paths.ts` reach helpers (`decode`, `passes`, `level`), `$k` / `BAD_KEY`, URL encoding / segments / `readUrl`, `safe.ts` allowlists; re-exports at old paths | `npx vitest run` green, `npm run size` unchanged |
| 0.2 | `backend` option and `SINTER_BACKEND` plumbing (vite.ts, render(), Switches); next path throws "not implemented"; imports-rule test with an empty `src/next/rt` | main suite green; rule test passes, and fails on a planted import |
| 0.3 | `scripts/caps.mjs` + `src/next/build/caps.ts`, run against main's builds (report only); CI step in report mode | prints RealWorld 7 pages / weather tables matching `npm run size`'s totals for main |
| 0.4 | weather example onto main: the branch's `examples/weather` app files (a4c60d2: HTML, helpers, actions, config, styles, mocks, e2e.sh; not its compileHints commit), on main's back end | `./e2e.sh` 22/22 on main (needs Q1) |
| 0.5 | measurement: a script that serves a build (gzip, _redirects, immutable assets), runs `meas.mjs` cold throttled 7 runs for home / article / login / weather against main and S1-A builds, prints the medians table | reproduces S1's main and S1-A numbers within ±60 ms |

### Phase 1: weather and RealWorld on the next back end

Runtime and generator in two tracks; the API between them (the `rt` function signatures in §1.2) is fixed by 1.1's
commit and changed only with both sides.

| id | task | depends | gate |
| --- | --- | --- | --- |
| 1.1 | `rt/core.ts` + `rt/env.ts`: page(), path table, mark, flush, effects; the signatures of dom / if / list / res as stubs | 0.1 | unit tests (marks reach the right effects, scope conds, order, a throwing effect); ≤ 0.9 KB |
| 1.2 | `rt/dom.ts`, `rt/if.ts`: writers with main's safety rules, roots, tpl / clone / find, if / else / choice | 1.1 | unit tests; dom + if ≤ 1.1 KB |
| 1.3 | `rt/list.ts`: keyed reconcile per §1.4 (first render insert, full replace, throwing run, repeated keys), generic rows | 1.2 | unit + differential tests against main's results on the same IR (port the idea of the branch's rowgen-differential corpus); ≤ 0.9 KB |
| 1.4 | `rt/req.ts`, `req-token.ts`, `req-token-issue.ts`, `handover.ts` | 0.1 | unit tests: middleware chain, abort reason, error shape, token, take() signature match / mismatch; ≤ 1.5 KB + 650 B + 200 B + 300 B (token and handover budgets raised, issue split out: coordinator 2026-12-15) |
| 1.5 | `rt/res.ts` + `res-cache.ts` | 1.1, 1.4 | unit tests; ≤ 1.2 + 0.4 KB |
| 1.6 | `rt/res-pager.ts` (numbered, offset, `model: $url.page`) + `rt/url.ts` ($url, patterns, history writes) | 1.5 | unit tests; ≤ 0.5 + 0.6 KB |
| 1.7 | `gen/emit-dom.ts`, `gen/imports.ts`, `gen/index.ts` (no split: all in first): roots, values, if, choice, lists, lets, state, components' templates | 1.1 sigs | generator snapshot tests on 10 fixtures; output parses; deps are node ids |
| 1.8 | `gen/emit-res.ts`: resources, pager, cache, token, `call=` resources | 1.7 | snapshots |
| 1.9 | `src/testing/next.ts` + `test/next/skips.ts`: render() on next; run `test/behaviour` | 1.3, 1.6, 1.8 | the behaviour files that touch only phase-1 features pass (list in the task); skip count recorded |
| 1.10 | `rt/events.ts`, `rt/act.ts`, `rt/model.ts`, `rt/form.ts`, `rt/fields.ts`; `gen/emit-act.ts` | 1.9 | behaviour: forms, call, optimistic-free actions, models, debounce pass on next |
| 1.11 | `rt/scope.ts` persist, `rt/res-optimistic.ts`, `rt/res-write.ts` (RealWorld favorite, comments) | 1.10 | behaviour: optimistic, apply / write-through files pass |
| 1.12 | `gen/plan.ts` split + rest module + event queue (§2) | 1.10 | tests with `split: 'late'`: a click / submit before rest replays; a link navigates; behaviour suite green with `split: 'eager'` |
| 1.13 | `build/plugin.ts` + `build/html.ts`: virtual first / rest modules, `sn-rt` / `sn-act` grouping, aliases of `@tiaforge-ui/sinter` (§1.7), dev server | 1.12 | a fixture app builds and serves (dev and build) in Chromium; `npm run caps -- --report` sees two files before first render |
| 1.14 | `rt/api.ts` + `instance(doc).resource()` | 1.4, 1.5 | RealWorld config and islands.js build against it; unit tests |
| 1.15 | `gen/inline.ts`: inline early script, compiler addition 1 (§1.8), `<link rel=preload as=fetch>` rule, middleware qualification | 1.13, 1.4 | browser test: one request per URL, adopted (signature), aborted at load when untaken, mismatch → second request; ≤ 400 B raw on RealWorld home / article |
| 1.16 | `gen/branches.ts` + compiler addition 2: CSS branches for token and `$url`, reserved placeholders | 1.13 | browser test: RealWorld home signed out / in, no frame with both or neither variant, CLS 0 |
| 1.17 | `gen/csp.ts`: meta (the page's, or one added), `csp.json`, `_headers` | 1.15 | `e2e/swap-csp`-style browser test with a strict meta CSP: no violation |
| 1.18 | the article's needs: sinter-markdown helper, `compute` / lazy helpers (`rt/lazy.ts`, `rt/computed.ts`), `data-sn-transition` left to CSS | 1.13 | RealWorld article renders its body in a browser; behaviour lazy / compute files pass |
| 1.19 | fonts warning and `preload.ts` (§3.4) | 1.13 | build test: warning fires on a fixture; `data-sn-preload` links appear after load |
| 1.21 | paint pass / wire pass (§2.3): `paint()` per template in `gen/emit-dom.ts` and `emit-rows.ts`, wire scheduling in `rt/core.ts`; measure clone + writes against a row HTML string with `innerHTML` on 1k rows and on RealWorld home | 1.3, 1.7 | behaviour suite unchanged with both passes; a data change and an event between the passes are correct; first-render JS ms on RealWorld home recorded and ≤ its budget |
| 1.20 | phase 1 gate run (below); fix-up tasks as found | all | the gate |

Parallel: 1.1 → {1.2 → 1.3}, {1.4 → 1.5 → 1.6}, {1.7 → 1.8} run as three tracks; 1.14 and 1.19 any time after
their dependency; 1.15, 1.16, 1.17, 1.18 in parallel after 1.13; 1.21 after 1.3 and 1.7, in parallel with 1.9 on.

**Phase 1 gate.**
- Tests: main suite green; `test/next` green; behaviour on next with the phase's skip list (count reported, each
  reason one of: main's early script, later-phase feature, interpreter internals); weather 22/22 (dev server, as
  `e2e.sh` runs it); RealWorld e2e on a `swap: false` build, 140 minus the swap-only specs (the branch counted 5).
- Bytes: caps pass in check mode (home ≤ 10 KB, weather ≤ 6 KB, scripts ≤ 68 KB, inline ≤ 800 B; the inline cap gone since 2026-12-18).
- Timing (0.5's harness, cold, 4x CPU / 150 ms / 1.6 Mbps, HTTP/1.1, 7 runs, interleaved, real API and mock API):
  RealWorld home and article LCP and content shown within 16 ms of S1-A's hand-built build in the same run (S1's
  medians: home ≈ 880, article ≈ 896 against main 1016 / 1156), FCP within 16 ms of S1-A, login and weather not worse
  than main by more than 16 ms on any of FCP / LCP / text; first-render JS ms (§2.3) within its budget; CLS 0 (signed in and out); repeat visit not worse than
  main by more than 16 ms on LCP (S4: S1-A was level; its FCP +28..44 on article is a known risk, R3).

### Phase 2: behaviour parity (parallel by feature, after phase 1)

Each task ports one feature family to `rt/` + `gen/`, removes its entries from the skip list, and keeps the caps:
nested lists; typing / debounce / confirm / options / select / location / query links; versions / refresh / retry /
dedupe; `each`; embed (`SINTER_EMBED`, RealWorld cookie mode); messages and locales; images (remote); component
scripts and early renderers (renderers become ordinary component code); `dev.ts` warnings (the write check, warning
36, needs a build-time mechanism: the generator's dev mode records each write's marks); `test/vite` build tests on
next. Gate: behaviour on next with skips only of the "main's early script / interpreter internals" kind; RealWorld
cookie mode e2e.
Pulled forward into phase 1 (task C, for the Caley gate item): embed (rt/res-embed.ts: `data-sn-resource` and
`embed: true`'s placeholders, and folded values `$.$d`), dedupe (rt/req-dedupe.ts) and nested items (rt/nested.ts:
store functions and write-through along a nested source). Nested lists themselves already rendered (generic rows,
painted, wired lazily); the RealWorld cookie-mode e2e is still to run.
Pulled forward too (task M, Caley's contacts and settings call `m.…()` messages): messages (the content namespaces'
entries compiled into the page module that calls them, as main's `contentLines`: no runtime) and `$locale` (rt/locale.ts:
read, write, ordered resources sorted in the locale on a page that writes it). Of the locales' tests only those that
need main's early script stay skipped.

### Phase 3: navigation and streams

`prefetch.ts` (next-page data, 10 tests main has), swap (§3.5), `sse.ts` with resume (§3.6) and `ws`, CSP in
sinter-axum / sinter-aspnetcore from `csp.json`. Gate: RealWorld 140/140 with `swap: true`; dashboard `e2e-swap.mjs`
in three browsers; `e2e/navigation`, `links`, `permanent`, `swap-csp`; throttled swap ≤ browser navigation (S3's
`cdp.cjs`); twelve swaps on Caley (or the dashboard) with no growth of DOM nodes or heap over main (§8zm's method).

### Phase 4: performance parity, then the flip

js-framework-benchmark (rows, D10 vs main, §1.4 gates), heap per row, Caley pages cold and repeat (S5 / S6 setup),
every RealWorld page against main (D: no loss > 16 ms). Then the default flips to `'next'`.

### Phase 5: removal

§5's list, one task per area, each green.

## 7. Risks and open questions for the coordinator

**Questions to decide.**
- **Q1. The weather example.** It exists only on the branch (a4c60d2). Porting its app files (not the branch's
  runtime) to main in task 0.4 is copying from the branch. Allow?
- **Q2. Module scripts or classic `defer`.** S1-A measured classic `defer` scripts; this design uses `type=module`
  (ES modules, dynamic `import()` for rest, Vite's normal output). Both are deferred and ordered. Not measured: the
  `modulepreload` of the shared chunk against a classic script's own fetch. Proposal: decide at the phase 1 gate by
  measurement; the generator's output is the same either way (a classic build would need Rolldown's IIFE output and a
  loader for the rest module, which the branch had).
- **Q3. When the rest module loads.** Proposed: requested at the end of `page()` with low priority, evaluated after
  the first render settles or at the first queued event. The alternative, requesting it at `load`, protects data
  requests more but delays interactions on slow links. S7 (coverage done, timing not yet) and phase 1 measure it.
- **Q4. Persisted state in the first frame.** Main's early script renders persisted values (`data-sn-persist`) before
  first paint; this design renders them at mount (one frame after the static HTML), unless they are booleans or short
  enums that the CSS-branch mechanism can take as a fact (a fourth fact kind, ≈20 B of inline script each). Accept
  the late value elsewhere, or extend facts?
- **Q5. Stream resume on the server.** D7 needs ids, a replay ring and `resumed` / `reset` events server-side. Does
  sinter ship that for sinter-axum / sinter-aspnetcore (or the dashboard's demo server), or only document it?
- **Q6. Middleware qualification syntax.** `configure({ early: { safe } | { headers } })` as proposed, or a property
  on each middleware function (`mw.early = …`)? The first is easier to read statically.
- **Q7. Phase 1 RealWorld e2e without swap.** All seven RealWorld pages must be built by the next back end (a build is
  one back end), and swap is phase 3. Proposed: phase 1's e2e gate is a `swap: false` build minus the swap-only specs;
  140/140 with swap in phase 3. Agree?
- **Q8. Inline the first-render code at the end of `<body>`?** S7's inline-pruned variant showed text at 805 to 881 ms
  on contacts (external pruned split: 871 to 963). Inline code is not cached across pages or visits, needs a CSP hash
  per page, and adds bytes to every HTML response; an inline script at the end of `<body>` does not block the first
  paint of what is above it. Options: inline only the page's own first-render code (small) and keep the shared runtime
  external; inline everything on the first visit only (needs a cookie or a server: out of scope for static hosts);
  or keep it external. Decide after S7's settings numbers and a phase-1 A/B on RealWorld home. Also: a CI trace job
  for the first-render JS ms budget (§2.3), or a phase-gate number only? **Decided (2026-12-18): external.** No
  inline code: it would not run under a strict CSP without a hash per page and build; the first frame is the draw
  file's, and the first-render file is cached across pages and visits.

**Risks.**
- **R1. The 10 KB cap on RealWorld home.** Budget before first render: rt ≈ 6.4 KB (core 0.9, dom + if 1.1, list
  0.9, req + token + handover 2.05, res + cache + pager 2.1, url 0.6, events 0.25, less what the shared chunk's
  minification saves) + page code ≈ 1.5 + app code (config, islands, helpers) ≈ 1.2 = ≈ 9.1 KB. The branch's runtime
  was 17.1 KB for the same page (all of it, not split), and S7's coverage found 7.7 to 9.9 KB of a 21.7 KB runtime
  used before first render. 0.9 KB of margin; the request core and the pager are where it would break first.
- **R2. CSS branches on real markup.** Variants with bare text, components whose root is text, nested facts and
  reserved widths for text values are new compiler work; the spike did it by hand for three spots. If eligible spots
  are few, RealWorld's signed-in header shifts (CLS) or shows late.
- **R3. Repeat visits.** S4: S1-A's first paint on a repeat visit of the article came 28 to 44 ms after main's (a loss
  by the 16 ms rule), its LCP 12 ms before. Main paints a shell early through its head script; this design paints
  only static HTML before the (cached) modules run. A known risk for the final check against main.
- **R4. Interaction before the rest module.** Queued events delay feedback on slow links; a click on an element whose
  handler would have prevented navigation is prevented only where the compiler can tell (§1.6). Measure INP-like
  delay in phase 1 (click at FCP + 100 ms).
- **R5. Parity breadth.** Main's behaviour suite is about 1,100 tests over 127 behaviour files; the branch found a
  defect class at every round of measurement that the suite did not catch (§8zq list). Each phase's gate includes a
  measurement, not only tests.
- **R6. Two back ends in `src/vite.ts`** (3,981 lines): the `if (next)` points must stay few. If they spread, put the
  next path in `src/next/build/plugin.ts` as a separate plugin set chosen at `sinter()`'s start.
- **R8. The two passes.** The wire pass evaluates every binding a second time and finds nodes again; that cost moves
  after the first paint but does not vanish (the time to interactive and the next frames pay it). Lazy wiring of rows
  reduces it and adds a code path the row tests must cover in both states.
- **R7. S7 may amend D2.** If S7 shows the split does not pay on Caley, §2 shrinks to "one module per page" and the
  plan's rest classification is used only for dialogs and lazy components.
