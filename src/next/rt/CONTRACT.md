# The rt contract (fixed by task 1.1)

What generated page code (`src/next/gen`, task 1.7) and the runtime modules (tasks 1.2, 1.3, 1.5, 1.21...) agree
on. Changed only with both sides (docs/proposals/next-backend.md §6). The types are in `core.ts`, `dom.ts`, `if.ts`,
`list.ts`, `res.ts`; this file says how they fit. Module specifiers: `@tiaforge-ui/sinter/next/<module>`.

## A generated page

```js
import { page } from '@tiaforge-ui/sinter/next/core';
import { root, tpl, at, txt, cls, attr } from '@tiaforge-ui/sinter/next/dom';
import { when } from '@tiaforge-ui/sinter/next/if';
import { list } from '@tiaforge-ui/sinter/next/list';
import { resource } from '@tiaforge-ui/sinter/next/res';
const T = [1, 1, , 1];          // the templates the page has by template id (main's ids): 1, in its HTML (see "Templates")
const PS = { p: [...], k: {...}, r: [...], x: {...} };      // main's PathTable, trimmed (see "Size lever 2")
page(PS, T, (pg, $) => {
  tpl(2, (n, $) => { txt(at(n, [0, 1]), ($) => $.$r.user.name, [9]); });    // template 2's make function
  resource(pg, 'articles', ($) => `/articles?tag=${$.$url.tag ?? ''}`, { d: [17], k: ['slug'] });
  txt(root(4), ($) => $.$meta.articles.loading ? 'Loading…' : '', [17, 21]);
  when(root(5), 2, ($) => !!$.$r.user, [9]);
  list(root(6), 3, ($) => $.$r.articles, [12], { i: 'a', k: ['slug'] });
});
```

Changes by task 1.21: `bind(d, f, g?)` and `Fx.g` (a gatherer: list.ts's rows' watcher), flush no longer runs `pg.l`
(a mark wires only the painted rows it reaches), dom.ts's value writers (`setText`, `setAttr`, `setClass`, `setStyle`,
`setShow`, `setProp`), `RowCode` as `[find, values, masks, h?]` (1.1 sketched `[make, update, masks, h?, paint?]`),
`ListDef.d`, a list's first wired run renders the paint pass's rows again, `root` finds elements by a selector.
Changes by task 1.3: `pg.l` (rows waiting to be wired) and flush running it (no longer: 1.21); `endOf` makes a missing end comment
(never null).
Changes by task 1.2 (each unavoidable for the reason given where it is described): `at`'s counting of anchors,
foreign content flagged by `tpl`, text runs, nested owners and `again`, `pg.c`, `choice`'s item and index names (below).

Differences from §1.2's sketch, decided here: `page(PS, T, mount, opts?)` takes the templates it has ("Templates": no
HTML string since Trusted Types); `root(id)` and
`tpl(id, make)` are dom.ts functions on the current page, not `pg` methods (minified names, tree shaking); `mark`
takes the page first; fixed paths are marked by node (`pg.ps.x['$r.articles']`), not by name; list's fifth argument
is a `ListDef` (item / index names, key, row code). §1.2's `pg.on` is events.ts `on(el, id)` and `listen(pg, types)`
plus handlers.ts `handlers(pg, H)` (task 1.10, see "Events and actions"); `pg.rest` is task 1.12's.

## Rules for generated code

- Every value is a function of the scope, `($) => …` (main's `fns`, inlined); dependencies are path-table node ids,
  literal arrays. Nothing else is evaluated eagerly.
- **The mount runs twice** (paint pass, then wire pass, §2.3). It must be safe to: everything in it is a call of an
  rt function, and each rt function does its one-time work once (a resource is made once per page and name; `tpl`
  registering again is harmless; a branch or list painted in the first pass is found again, not drawn again).
  App code with side effects (helpers called at mount) does not go in the mount body; only in value functions.
- A template's make function `(first, $) => void` binds its nodes, found with `at(first, path)` from the first node
  of its content (main's `NodeDef.path`), in scope `$` (also the current scope `C.s`). It runs in either pass, on a
  fresh clone or on painted nodes. `at` counts an anchor's start and end comments as a node each and what is
  rendered between them as none (as the compiler counts), so a lookup after an anchor is right whether its branch or
  rows were painted before it or not (task 1.2: 1.1's `at` counted plain siblings).
- Template HTML (`T[t]`): see "What the generator emits"; foreign content is flagged by `tpl(t, make, 1)` (task 1.2).
  A one-node template is cloned alone, no fragment (`TemplateDef.o` needs no flag).

## Core (`core.ts`)

- **Context.** `C.p` (page), `C.s` (scope), `C.o` (owner) are the current context (one exported object: the
  repository exports no `let`): set by `page()` for the mount, by
  `under(p, s, o, f)` for anything else (a branch's content, a row), by core for an effect while it runs (its page,
  scope and owner). Writers read them; they take no page argument. `under` also catches: a throw in `f` is reported to
  `p.err` and breaks nothing else (D10: what was not written keeps its old value).
- **`bind(d, f, g?)`** is the one way to make a binding. Paint pass (`C.p.w == 0`): `f(C.s)` runs once, nothing is
  kept. Wire pass and after: an effect (`Fx`) owned by `C.o`, subscribed to each node of `d`, run once now. `f` reads
  the value and writes it, comparing with what the node shows (so the wire pass does not rewrite painted values).
  `g` (task 1.21): the effect's gatherer; a flush calls `g(entry, values)` for each reach entry a mark reaches it by,
  in place of the scope check, and runs the effect when `g` returns truthy (list.ts: which rows, which values).
- **Owners.** An `Owner` is an array of effects, cleanups and nested owners (task 1.2); `drop(o)` ends them, nested
  ones too (effects are forgotten by the next flush that meets them). if / list give each branch / row its own owner,
  pass it to `under`, and put it in the owner they were called in (a list: one owner holding its watcher and its rows'
  owners), so dom.ts `again(o)` can run every effect under a row or branch again: a kept row whose item is a new
  object, a choice's new props (main's forced walk of a row). `cleanup(fn)` adds to `C.o`. An effect's own re-runs
  use the owner it was made in.
- **`mark(pg, w, s?, typed?)`**: node `w` (from the generated code's `w` lists, or `pg.ps.x[name]` for `$r.<name>`,
  `$meta.<name>`, `$url`, `$now`, `$s<sid>.**`), its `{name}` segments from the writer's scope `s`. A microtask
  flush follows. `typed`: a keystroke made it; an effect that only keystrokes reached sees `C.t` true
  (res.ts waits for the next keystroke, as main's `TYPING`).
- **`flush(pg)`**: wires the page first if it was not; then rounds while marks remain (an effect may mark; ≤ 100):
  each effect a mark reaches (`ps.r` + scope checks, `reaches()`, or its gatherer `g`) runs once per round, in
  creation order. It does not wire the rows list.ts painted (`pg.l`, task 1.21: a second flush before the first
  paint wired them all): a list's rows' watcher wires the ones a mark reaches.
  Scope check `[3, t]` (a row written through `$.$m`) asks `pg.mk(t, s)`, which list.ts sets.
- **`wire(pg)`**: the wire pass, once. Scheduled by `page()` after the first paint (env `frame`, then a task), or run
  at once by `flush` (a mark came first) or by events.ts (an event came first). Marks made before it are dropped: no
  effect existed, and it evaluates every binding after them (a list's first wired run renders the rows the paint
  pass drew again, task 1.21: they are kept, not made).
- **`page(PS, T, mount, opts?)`**: makes the page (`pg.$` is the page scope: modules add `$r`, `$meta`, `$url`,
  `$m`, `$s<sid>`), runs the paint pass, schedules the wire pass (`opts.wire`: `'now'` for render(), `'late'` for
  tests of the window between the passes). `opts.root`: where roots are found (default the document);
  `opts.err`: reports throws from the start (the paint pass's too).
- **`destroy(pg)`**: drops everything; later marks and passes do nothing.

## Env (`env.ts`)

One function per capability (`now`, `timeout`, `clear`, `micro`, `frame`, `send` (fetch), `storage`, `session`,
`href`, `navigate`, `replace`, `replaceState`, `pushState`, `random`, `listen`, `hidden`), each the browser's own
unless `setEnv(e)` set an override (main's `Env` shape: render()'s fake clock, storage and history work unchanged).
Import the functions, never `globalThis` timers or `fetch` directly. req.ts's `R.env` is these functions (task 1.5).

## Resources (`res.ts`, task 1.5)

- **`resource(pg, name, url, o)`** returns a `Res`: `name`, `data` (`$.$r.<name>`, a getter on the page scope),
  `meta` (`$.$meta.<name>`, the same object: `loading`, `error` (`SinterError` | null), `loadedAt` (Date | null: null
  until the server answers on this page, as main's), `total` (with `o.t`), `live` (sync.ts); `total` and `live` are
  null from the mount, so a helper that reads the status whole sees docs/diagnostics.md SN303's fields, as main's;
  the draw's status has them only where its code reads a status whole or those fields, emit-draw.ts `E:M`), `load()`. Made once per page and name
  (`pg.rs`); every call (both passes) binds `r.c(C.t)` on `o.d`: the paint pass's run is the first load, the wire
  pass's makes the reload effect. Marks go through `mark()` whatever the pass (core decides what a mark before the
  wire pass costs).
- **Data** is replaced per load (copy-on-write): select `o.s`, list with `o.k` / `o.ls` (not an array: `[]`), one row
  per key, sorted by `o.o` (nulls last, strings by a numeric collator). Empty: `[]` with `o.k` / `o.ls`, else null.
- **Extensions** `o.x` run once, before the first load, with `(r, pg)`: they read `r.o`, `r.w()` (the URL now) and
  `r.u` (the URL of the data; null while `when` is false), write with `r.set(data, total?)` (marks `$r.<name>`), hear
  each stored load through `r.ok` (called with the response body: res-pager.ts reads `more`; with none when res-cache.ts
  shows an entry, task 1.9, so the pager's meta follows the cached page), and end with the page
  through `pg.o` (as res-cache.ts does). An extension may replace `r.w` and `r.set` (res-pager.ts: the page's
  parameters, appended pages); res.ts calls them through `r`. `r.p(target)` is `page(name, target)` (res-pager.ts).
  Order in `o.x`: `call` first (it changes what `r.w()` gives), then a pager, then `cache` (the cache reads `r.w()` at
  creation), then `after` (`then`), then `embed` last (it stores at creation: the others hear it); task F: with `embed`,
  the cache is `cacheEmbedded` after it, which once it stored reads no entry (main's rule) and counts the embedded data
  as a load's. An extension may
  also replace the load with `r.f(u, init)` (default req.ts's `send`; a replaced load is never skipped signed out):
  res-call.ts does.
- **Order and total** (task 1.11): `sort(o, d)` is the load's sort, exported for items.ts (an upsert or merge keeps
  `o.o`); `r.set` marks `$meta.<name>` when it changes `meta.total` (an optimistic remove counts down).
- **Scope** (task 1.8): the URL and `o.w` are read in `C.s` as it is where the resource is made (the page scope in the
  mount; a state scope inside `state()`), so a resource declared in a `data-sn-state` element reads `$s<sid>`; `$r` and
  `$meta` are always the page scope's (`pg.$`).
- **Signed out**: `R.so(url)` (req.ts's field, set by req-token.ts from `needs()`): true, no request; the resource is
  loaded and empty (also after a 401 that took the token). **Failures**: `meta.error`, then `fail(r, e, pg)`:
  `onFail.f(r, e, pg)` (fail.ts: `sn-error` on `pg.n`, then `onError`), or, before the rest module that holds fail.ts
  has run (task 1.12), a waiter (`pg.wt`) and `pg.nd()` (the rest module is needed now). **Typing**: `C.t` waits `TYPING` ms (env `timeout`, kind `debounce`).
- **`pages`** (res.ts): the live pages with resources by root (`pg.n`), added at the first resource, removed when the
  page is destroyed: api.ts's `instance(root)` and `signOut()` find them there.
- **res-cache.ts**: `cache` (any age) and `cacheFor(ms)` are the extensions (they show an entry; `cacheFor` an older
  one too on Back or Forward); `clear()` removes every entry; any 401 clears, on
  every page that makes requests (req.ts `clearCache`: in the terminal and around the whole send, as main's). The
  writes are **res-cache-write.ts**'s (task 1.12: the rest module's): `puts(pg)` gives each cached resource (`r.cw`)
  its write, after each load that stored data (one stored before it came is written as it comes) and as the page is
  left, only if a load stored some on this page (task 1.9, main's: a page left before its load answered does not
  replace the entry it did not show). A page left before the rest module ran writes nothing.
  What a token come or gone clears (`T.changed`) is stored.ts's `clearStored()` (persisted state `sn:`, `sn:c:`, `sn:p:`),
  which req-token.ts calls and api.ts exports: side-effect free, so neither pulls in the other or res-cache.ts.
- **Next-page data** (phase 4: on by default in a build, as main's prefetch.ts; `prefetch: false` or
  `{ data: false }` turns it off): **prefetch.ts** `ahead(pg, d)` gives, `d` the pages as main's build describes them
  (`PrefetchPage`) with what reads them (**prefetch-pages.ts** `prefetch(pages, lists?)`: the page a URL is one of and
  its scope, `at`; a resource's data in a response, `x`): a link about to be followed (pointer resting 65 ms, a touch
  as long, a mouse press at once, focus) requests that page's URL-decided resources ahead (`x-sinter-prefetch`, low
  priority, no retry; a 401 on one does not start the app's sign-in, api.ts) and stores `sn:p:[url, select, total]`
  (`{t, items, total}`); resources reading one response share its request; data this page loaded from the same
  request is handed over without one; entries go after every write (and a prefetch that overlapped one is not kept:
  the page's own count), after a 401, and when older than 30 s as a page starts. **res-ahead.ts** `ahead` takes: the
  extension (after the cache's) of a resource the generator can restore (`GenOpts.ahead`): the entry is removed and,
  under 30 s old, shown as a load's data (`loadedAt` null; it revalidates). render() turns both on (`ahead(pg,
  prefetch(pages, lists))`, every restorable resource taking). **A build**: the module of the pages is
  src/prefetch-build.ts `nextPrefetchModule` (one per origin, main's description as data, imports only
  prefetch-pages.ts and the app's helpers), a lazy chunk of its own (`assets/prefetch-<hash>.js`, built apart from
  the page's runtime: it runs none); each page's rest module (a page built whole: its mount's wire pass) calls
  `load(pg, import(<module>))` (`GenOpts.prefetch`: the line is written with `PREFETCH_MARK`, pointed at its origin's
  module, or taken out when no page of its origin has data to request ahead, as the page's scripts are bundled, every
  page compiled: vite.ts `nextPrefetch`). Only the taking side is first-render code, and only on the resources the
  page's own description lists, on a page that does not swap, in an origin with other pages (+45 to +55 B gzip a
  RealWorld page when its pages were in; weather, one page: none). Dev builds have neither side. **Pages that swap
  are left out** (as from the Speculation Rules): a link
  to one is the swap's, which fetches its HTML and first-render file as the pointer rests on it and its data as the
  navigation starts; requested ahead as well, the data only competed with those (RealWorld home to article, thr.nav,
  11 runs: 439 ms click to shown with it, 406 without; base 400). So an app whose pages all swap (RealWorld, Caley)
  has neither side: no module of the pages, no taking side.
- **res-back.ts** (phase 3, main's back.ts): Back and Forward restore every resource without `cache` the generator can
  restore (not `call`, `for`, `method="POST"`, `file:`, embedded or `append`): on Back or Forward only (`traversal()`:
  render()'s `env.traversal`, else a swap's `sn$b`, else the load's `back_forward`, or a swap's reload mark `sn:back`,
  which the rest module's `puts` removes) its entry is shown, and its data is written only as the page is left
  (`cw.b`). **Where** (decided for phase 3: no first-render bytes where the page had none): on a page with a `cache`
  resource (it carries res-cache.ts already) the extension `back`, at the mount, as main; on any
  other page (weather) `backs(names)` at the rest module's top level, as it arrives (its function runs only once the
  page settled: too late; the page from res.ts `pages`, the document's), before `puts`, and only while the resource's first load
  is out (no load stored data yet): until the rest module has run, the page shows its loading state, and a response
  that came first is kept. Main restores at the mount on every page.
- **res-embed.ts** (task C, phase 2 pulled forward): `embed(id, si?)`, the extension of a resource with embedded data
  (`ResourceDef.data`: `data-sn-resource`, or `embed: true`'s placeholder a server fills): it reads `<head>`'s
  `script[data-sn="<id>"]` as the resource is made, so the mount's paint pass renders the data, stores it as a load
  stores a response (select, keys, order, total; `loadedAt` now; then `r.ok`: its own copy of res.ts's steps, so pages
  without embedded data pay nothing) and sets `r.u` to `r.w()`, so the first load finds the URL unchanged and sends nothing. Not used: empty or blank (the
  server did not fill it: the page requests it), invalid JSON (`console.warn`, main's dev warning 5), outside `<head>`
  (not found), `when` false, and with `si` (req-token.ts: the URL's token is stored) for the signed-out answer of an
  operation whose token is optional (`ResourceDef.so`). `fold(pg)` sets `$.$d(id)` (main's): a folded value the build
  embeds (`<script type="application/json" data-sn>`, head or end of body), parsed per read; the mount calls it first
  on a page whose code reads `$.$d(`. `fixed` (after `embed`), a `file:` resource (`ResourceDef.fx`): its embedded
  value is a constant the build read; `r.c` and `r.load` do nothing (no first load, reload, refresh, `online` or
  `pageshow` reload) and `loadedAt` stays null (main's); with no value in the page (every read folded) it stays empty.
- **req-dedupe.ts** (task C): overlapping GETs of one URL and the same headers share one request (main's
  `loadShared`): a wrap on `R.wrap` (after the token's, so the token header is in the key) that sends the first with its
  own controller (`call.i.signal` replaced), gives each caller a `clone()` of the response, ends a caller's wait on its
  own abort and aborts the request when no caller waits. Side-effect import, on a page whose resources' URL code is the
  same but for the query (the generator's guess; main shares any two): two resources over one response (Caley's
  `contacts` and `addressbooks`) send one request, and the head file's early response (handover.ts: one taker)
  serves both.
- **res-refresh.ts** (phase 2): `refresh(ms)`, the extension of a resource with `refresh` (before `then` in `x`): a
  background load once the last stored load (`r.ok`) is `ms` old (±10 %, env `random`), its own (`raw`, then res.ts's
  store steps, a copy): `$meta.loading` stays false, a failure while failing is not reported again, the wait doubles
  after each failure (up to 30 s, never below `ms`); nothing while hidden (one that fell due runs at
  `visibilitychange`), while a load runs, with no URL or signed out; a 401 that took the token reloads through res.ts.
  Versions: an `R.wrap` (installed with the first `refresh`) keeps each GET response's `ETag` / `Last-Modified` by
  URL; a background response with the version of the data shown (its base unchanged since, `r.vs`) or a 304 stores
  nothing, calls `r.ok` with what the stored load gave and moves `loadedAt`. A load res.ts starts meanwhile wins:
  `r.load()` (`refresh()`, a stream's reload) aborts the background request first (so req-dedupe.ts does not join it),
  a changed URL drops its answer. A GET response that overlapped another of its URL keeps no version (main: per load).
  `versions` (the generator adds it to every resource of a page with a stream or a `refresh` but `call`, `for`, POST
  and `file:`; main's versions on such a page): res.ts's loads follow the same rule, through `r.set` (a load's
  response is a `set` after `loadedAt` moved). A 304 to a resource's load (marked `SendInit.v`: res.ts's loads and
  refresh's own) of a URL whose data has a version is answered by the wrap as an empty 204 and counts as unchanged
  (main's rule, versions.ts: its own loads only); any other 304 is an error, an app's `request()` to that URL too
  (phase 4: the wrap took every GET's before). A version holds while the base is what
  its load stored (none after a load the journal replayed writes on).
- **res-post.ts** (phase 2): `post(body)`, the extension of a `method="POST"` resource (first in `x` but `ordered`):
  `r.w()` is the URL, a NUL and the body's JSON (the identity of a load: res.ts loads again when either changes), and
  `r.f` POSTs that body to that URL; loads of one URL and body share one request, aborted when no load waits (main's
  `loadShared`). Not with the page-load cache (the compiler refuses it); a `refresh` of it is res.ts's load (shown).
- **res-each.ts** (phase 2): `each(url, list, item, of?)`, the extension of `for="a in accounts"` (the resource's own URL
  argument is `null`): it takes over the resource's loading (`r.c`, `r.load`, `r.w()` (`''` while `when` holds, else
  null), `r.f` set; `r.bg` the background reload res-refresh.ts calls): one GET per item's URL (`url` with the item as
  `item`), merged into one keyed collection (`r.set`, so `ordered` sorts it), a source's items replaced by its next
  response, a removed item's source dropped with its items; `loading` while any loads, `loadedAt` once all answered (no
  sources: once `of`'s resource is loaded); `r.ok` per source that answers (`then` with its items).
- **res-call.ts** (task 1.8): `call(run)` is the extension of `<sn-resource call>`: the resource's URL function is the
  call's arguments' function (main's `call.args`), `run` main's compiled `call.run`, `($a, $c) => fn(...$a, $c)`. The
  identity of a load is `call:` + the arguments' JSON (no JSON: the same values keep it); a load calls `run(args,
  { signal, request: send, el: null })`; a throw that is no `SinterError` (or abort) becomes one with status null.
  render()'s busy count around a call (main's `app.busy`): src/testing/next.ts wraps the action functions it gives the page.

## The app-facing API (`api.ts`, task 1.14)

`@tiaforge-ui/sinter` under `backend: 'next'` (§1.7), main's exports with main's signatures (types app code names are
main's own, imported type-only). No top-level side effect (task 1.12: the `sn-error` report, `onFail.f`, and
`unhandled` moved to **fail.ts**, whose one top-level statement sets it; the generator imports fail.ts on every page
with resources, in the rest module of a split page). `cfg` holds `configure()`'s options for the modules that read them (act.ts: `confirm`, `fieldErrors`;
sync.ts: `transport`, `sessionProbe`; retry: `retry`); fail.ts's `unhandled(e, target, name?)` is the error path for act.ts and lazy.ts; `signIn(url)` /
`signedIn(url)` are main's token hooks for act.ts and url-signed-in.ts. The formatters (`date`, `relative`, `number`,
`bytes`) are helpers.ts's (task 1.8); `configure({ locale })` sets their locale (`L.get`). `$apis(table, origins?)` is
for generated code (task 1.8: main's `$apis` / `$origins`). A resource's writes (`upsert`, `merge`, `remove`),
`request(url, init?)` and `optimistic(change, run)` (task 1.11) go through `W.w`, which api-writes.ts sets as it loads:
without it they throw an error naming it. `on(event, fn)` (phase 3: app code's server-event listeners on the page, see
Streams) is api-on.ts's, a method spread into each instance from res.ts `pages.n` as it loads (the page by the
instance's `root`); the build imports it ahead of an app module that calls `.on(` (the same `writesHook`), and without
it an instance has no `on`. Pages pay only for what they use: RealWorld and weather carry neither module's code. The build imports it ahead of an app module (not in node_modules) that
imports `@tiaforge-ui/sinter` and calls `.upsert(`, `.merge(`, `.remove(`, `.request(` or `.optimistic(` (plugin.ts
`writesHook`, a `transform` in the first-render, lazy-chunk and dev builds); render() imports it always; package.json `sideEffects` lists it. So a page whose app code
only reads keeps them out of its first render. `subscribe` throws a clear error (streams, phase 3);
`navigate()` has no swap hook yet (swap.ts, phase 3). `configure({ urlSchemes })` refills dom.ts's `schemes` (main's
defaults and the configured ones), which `attr` and `attrAllowed` both read. Phase 1 limits (coordinator, accepted):
`instance(root)` finds only pages with a resource (the registry is res.ts's, not core's); `resource(name)` returns a
new view object on each call (not identity-stable; the data and meta it reads are the resource's own). The generator
imports `@tiaforge-ui/sinter/next/fail` on pages with resources (1.8, as api; 1.12: fail), and package.json
`sideEffects` lists fail.ts (1.13: api.ts, until 1.12).

## Pagers (`res-pager.ts`, task 1.6)

- Two extensions, a page imports the one its list uses: **`pager(o)`** for `paginate: { numbered, … }` (`o`: `z` size,
  `l` size parameter, `p` page parameter or with `o: 1` (`numbered: 'offset'`) the skip parameter, `m` the `model`
  parameter name, `y` the `more` path) and **`append(o)`** (`z`, `l`, `y`, `c` the cursor `($) => ({…})` read with
  `$.$p` the last item in a child of the page scope, `d` `[direction parameter, first value, next value]`).
  `paginate: { keyset, … }` is **`keyset(o)`** in **res-keyset.ts** (phase 2; main's keyset moves): `z`, `l`, `y`,
  `c` as append's (read on the first item for `prev`, the last for `next`), `d` `[direction parameter, first, prev,
  next, last values]`, `j` with `jump: true` the skip parameter. It uses res-pager.ts's `wrap`, keeps the move the URL
  asks for (a reload repeats it), sets `$meta` as main's `received` (positions counted from where the move started,
  null where unknown; with `j`, `page` the page that holds the last item shown) and sets `r.p` itself (no `r.pm`;
  `pagers` skips it): a page number without `j`, or a target that is not a direction, sets `$meta.<name>.error`,
  warns (`sinter: page(…): …`) and reports through `fail`, with no request; `prev`/`next` past the ends (before the
  first load too) do nothing; a jump past the last page known from the total is the last page.
- The request URL is the resource's URL, then `?` (or `&` if it has a query), then the page's parameters in this order:
  numbered `page|skip, size`; append and keyset `cursor fields…, size, direction` (keyset's jump `skip, size,
  first`; `first` and `last` send no cursor) (a reload after appending: `size` = the items
  loaded, `first`; after appending, a dependency's mark that leaves the URL without the page's parameters as it was
  loads nothing, as main's). The early script (1.15) computes an early page request the same way (main's `withParams`
  re-encoded the base query; this does not).
- `page(name, target)` compiles to `r.p(target)` on `$.$r`'s resource (`pg.rs[name]`). A computed target that is not a
  direction sets `$meta.<name>.error` (`page(name, "x"): not a direction`) and reports it through `fail`; the
  compiler refuses the rest (numbers and anything but `'next'` on append). `r.p` is **res-page.ts**'s (task 1.12: the
  rest module's): `pagers(pg)` sets it on each pager of the page from what the extension keeps on the resource
  (`r.pm`); the generator calls it after the resources (in the rest module of a split page).
- `model`: the generator includes the `$url.<model>` node (`ps.x['$url.<model>']`, a fixed path) in the resource's
  `d`, and the page calls `url()`; `page()` writes `$url.<model>` with `$.$u` (kind push) and marks it.

## `$url` (`url.ts`, task 1.6)

- **`url(pg, patterns?, arrays?)`** is the mount's first call on a page that reads `$url` (the wire pass's call does
  nothing): `$.$url` is the query (the last of a repeated name, unsafe names dropped), `arrays` (`IR.urlArrays`) as
  lists, and the `:name` segments of the first pattern (`IR.path`) that matches; one object for the page's life.
- **Writes** are **url-write.ts**'s (task 1.12): `writes(pg)`, after `url(pg)`, sets `$.$u` / `$.$l`, the flush's
  write and the popstate listener (and reads the URL again if it changed since `url()`); the generator calls it in the
  rest module of a split page, unless a resource's `then` writes `$url` (then in the mount). As main's compiler writes
  them: `$.$u(name, $.$url.name = v, kind?)` (`$.$l` for an array parameter);
  the handler's own `w` marks follow as for any write. The value is normalized as a reload reads it (none for `null`,
  `false`, `''`, an object; `true` is `'1'`; a list keeps its last item). After the flush the query is written once:
  `pushState` when the strongest write asked for a push (`kind` 4: a model / choice per the compiler, the pager; or no
  kind and `U.e`, the event whose handlers run, is the user's and not `input`), else `replaceState`; nothing when the
  query is unchanged. **events.ts (1.10) sets `U.e`** while handlers run and around what they cause (an action's
  `then`); kinds 2 / 3 (typing, a number field's burst) go to the typing module through `pg.ul.t` (absent: replace).
- **Back / Forward** (`popstate`): `$url` read again in place, `ps.x.$url` marked, pending writes dropped, nothing
  written; `pg.ul.b` is 1 until the flush that follows has run (the pager restores the URL's page). A swap's
  interception of popstate (phase 3) comes before this listener.

## What each track implements against this

| module | task | owns |
| --- | --- | --- |
| `dom.ts` | 1.2 | writers (`txt`, `attr`, `cls`, `sty`, `show`, `prop`: each one `bind`), `clone(t)` (the page's `<template id="sn-t-<t>">`'s content, or what `C.p.T[t]` makes for a rest module's template (tree.ts), once per page, kept in `pg.c`; task F: returns the clone's first node, its others its fragment siblings), `put(first, ref)` (insert a clone's nodes), `again(o)`, `endOf(start)`, `schemes` (the URL schemes `attr` allows; the app-facing API adds configured ones); `root`, `tpl`, `at` |
| `if.ts` | 1.2 | `when`, `choice`: paint the branch; in the wire pass find it between the anchor's comments and run its make under a branch owner |
| `list.ts` | 1.3, 1.21 | `list`: paint rows (row code, or make in the paint pass), then two watchers (`bind`: the list's, and its rows' gatherer) and row records; sets `pg.mk`, `$.$m`. 1.3 did the reconcile and the generic rows (painted, wired after the paint); row code and wiring by marks are 1.21's |
| `scope.ts` | 1.7 (state) | `state(el, sid, init, body)`: `data-sn-state`, the object made once per element (both passes bind to it), `body` run in the child scope with `$s<sid>`; `stateOf(el)` |
| `persist.ts`, `res-optimistic.ts`, `res-write.ts`, `api-writes.ts` | 1.11 | done (see Optimistic changes, write-through, persisted state) |
| `res.ts` | 1.5 | done (see Resources); `res-cache.ts` done; `res-pager.ts` (1.6) done (see Pagers), `res-keyset.ts` (phase 2) done; `res-call.ts` (1.8) done; `res-embed.ts`, `req-dedupe.ts` (task C) done |
| `url.ts` | 1.6 | done (see `$url`) |
| `split.ts`, `fail.ts`, `url-write.ts`, `res-page.ts`, `res-cache-write.ts` | 1.12 | done (see The split) |
| `api.ts`, `stored.ts` | 1.14 | done (see The app-facing API) |
| `helpers.ts` | 1.8 | done: what generated code calls besides rt functions (see Helpers) |
| `locale.ts` | M | done: `$locale`, ordered resources in the locale (see Messages and `$locale`) |
| `clock.ts` | phase 2 | done: `$now`, `clock(pg)` first in the mount of a page whose code reads it (`IR.now`, `relative()` too): a `Date` now, a new one every minute (env `timeout`, kind `clock`) marking `ps.x.$now`; the draw sets `$.$now` itself |
| `events.ts`, `handlers.ts`, `exec.ts`, `fns.ts`, `act.ts`, `model.ts`, `form.ts`, `fields.ts`, `items.ts`, `typing.ts` | 1.10 | done (see Events and actions) |
| `sync.ts` | phase 3 | done (see Streams) |
| `api-on.ts` | phase 3 | done (see Streams: app code's listeners) |

## Events and actions (task 1.10)

- **The first-render part** (events.ts, imported by the mount): `listen(pg, IR.ev)`, in the mount of a page with
  handlers (after its resources, before its nodes): one capture listener per type at `pg.n` (once per page), calling `pg.h(e)` when set (task 1.12 queues what
  comes before). `on(el, id, s = C.s)` on each element with `on` / `model` bindings, where its node is bound (the
  mount, a template's make, row code's `h`): `el.snh` its record list id, `el.sns` its scope. Both passes and painted
  rows run it, so the dispatcher needs no wired row to find an element's handlers and scope. Row code's `h` runs at
  the first event that reaches its row (`RH`, `marks(el)`: see Lists), not when the row is made. A model also gets
  `model(el, kind, value, deps)` (model.ts): its value written as a binding; a `<select>` (kinds `select`, `multi`)
  gets `select(el, kind, value, deps)` instead (size lever 3: the sync only on pages with one): synced again when its
  options change (a `MutationObserver`: a list inside it renders after its own binding) and once after the mount,
  unless the user's pick is on its way (main's rule).
- **The handler code** (the rest module's from task 1.12): `const H = [[record, …], …]` at the module's top (one list
  per element id) and `handlers(pg, H, fx?)` (handlers.ts) in the mount, which sets `pg.h`. A record (`Rec`): `e` the
  event, `f` the code, `w` the paths it writes, `d` a debounce (ms), `k: keys, q, m` a key filter, `a: act({ … })` an
  action; a model's: `r: read` (model.ts), `n` its kind, `f` its value, `s` its setter. `fx` adds store functions of
  other modules to `$f`: `signOut` (api.ts), `...items(pg)` (items.ts: `upsert`, `merge`, `remove`, copy-on-write,
  keys `__proto__` / `constructor` / `prototype` dropped); fns.ts has `navigate`, `openDialog`, `closeDialog`,
  `closePopover`, `refresh`, `page`, `emitAt`, `run` (size lever 3: fns.ts, `B`; exec.ts `exec`, `as`, `after`,
  `afterOwn`; handlers.ts re-exports them). A text, number or range model on `$url` (the compiler's `typing`
  feature) adds `typing(pg)` (typing.ts, after `handlers`): url.ts's `pg.ul.t`, main's typing.ts (a run's first
  commit pushes, later ones replace, `change` commits at once, a burst pushes once at its pause; Back drops it:
  `ul.t(0)`); a text model on `$url` has `u: 1` in its record (its `change` ends the run).
- **Dispatch** (main's): the wire pass first if it has not run; a model on the target writes first; then from the
  target up to `pg.n`, each element's records of the type; main's rules for where the walk stops. A handler runs in
  `Object.create(el.sns)` with `$el`, `$event`, `$f`, then marks `w` in that scope. Before an element's handlers run,
  the outermost painted generic row around it is wired (list.ts `ROW` on a painted row's scope, `ListDef.h` set by the
  generator for a template with handlers): that row only, not `pg.l`. `U.e` (url.ts) is the outermost event while
  handlers run (none for the `submit` a `run()` causes) and is restored around what they cause later (debounced runs,
  an action's `then` / `catch`); a resource's `then` runs with `U.e` null.
- **Actions** (act.ts `act(ActDef)`): main's trigger (native defaults prevented), `data-sn-debounce`, `when`, URL and body
  (or a call's arguments) taken at the trigger, `confirm` (`cfg.confirm`), concurrency per element (`block`, `queue`,
  `latest` keeps the last waiting one), `aria-busy`, a blocking form's controls disabled; `then` with `$result`, a
  failure shown on the form (fields.ts `fields`, given as `fe` on pages with the compiler's `fields` feature), else
  `catch` with `$error`, else a 401 to the API's sign-in page (api.ts `signIn`), else `unhandled`. `fm: form`
  (form.ts) where the body is the form's fields or form-encoded. fns.ts's `B.n` counts debounced runs and queued
  actions (render()'s busy). Optimistic changes (`o`) and write-through (`ap`): task 1.11, below. `data-sn-retry`
  (phase 2): `r: "<policy>"`; its request (a call: each request it sends, `{ ...policy, ...init }`) carries `retry` and
  a `stop` signal, which a newer `latest` trigger aborts (the waiting write ends; a running try is never aborted).
- **retry.ts** (phase 2): `@tiaforge-ui/sinter/retry` under the next back end (build/plugin.ts `PUBLIC_RT`), main's
  `retry({ policies, get })` with main's shape (`has`, `wrap(method, url, init, headers, layer, env)`), so render()
  hands over main's policy object. `retry()` puts one `R.wrap` in place (`use()`, after the token's) that sends a request
  through `cfg.retry.wrap(…)` unless its init says `retry: false` (res-refresh.ts's background loads); `L.waiting`
  counts requests waiting between tries (render()'s settle). The probe is `cfg.sessionProbe`.
- **ws.ts** (phase 4): `@tiaforge-ui/sinter/ws` under the next back end (build/plugin.ts `PUBLIC_RT`), main's
  `webSocketTransport({ protocols, decode })` and `decodeMessage`, the same behaviour: a `Transport` an app's
  `configure({ transport })` returns, which sync.ts drives as its EventSource. The stream URL resolves against env.ts's
  `href` (main's: `envOf(config)`), so a page that uses it carries no module of main's.
- **fields.ts** sets the form's `$error` through scope.ts's new `sidOf(el)` (the sid `state()` keeps on the element) and
  marks `ps.x['$s<sid>.$error']`.
- **`then`** on a resource (exec.ts `after`, not named `then`: a module exporting `then` is a thenable, `await import()`
  of it never settles; `afterOwn(f, w?)` when its code calls no `$f` function: no `fns`. Size lever 3: exec.ts holds no
  handlers.ts / act.ts code, so a first render that runs a `then` keeps the dispatcher in the rest module): res.ts calls each `r.ok` hook with `(body, data)`, `data` what that load stored (a pager's
  page); res-cache.ts calls them with neither for the data it shows, which `then` skips. A page gone loads nothing
  (res.ts: a refresh after `destroy()` sends no request).
- **dom.ts, for handler pages' rows**: `setText(el, v, n)` with `n` `+` on an element writes the text after it (main's
  `W.x`: a `<template data-sn-text>` after an element, `txt(el, f, d, "+")`); a style group writes only the entries that
  changed since its last value (kept on the element), its first write to an element without a `style` attribute only
  the set ones; a class off on an element without a `class` attribute leaves it without one.

## Optimistic changes, write-through, persisted state (task 1.11)

- **items.ts** is the one place resources' items are written from code: an `Op` is `[r, key, f, a?]` (the item of `key`
  becomes `f(item)`, null removes it; `a`: added at the end when absent, for `upsert`); `run(d, t, op)` applies one to data and total (copy-on-write, keyed by `r.o.k`, sorted by `o.o`,
  a single resource's object merged or nulled), `put(op)` writes it (`O.w` when res-optimistic.ts has hooked in, else
  `r.set`). Every merged or upserted object goes through `clean` (`__proto__`, `constructor`, `prototype` dropped). The
  module-level `upsert(r, x)`, `merge(r, x, fields)`, `remove(r, x)` take a resource; `items(pg)` the `$f` store
  functions by name (`merge` / `remove` of an item find the first resource that holds it).
- **nested.ts** (task C, main's src/nested.ts): nested items. `nested(pg)` replaces items.ts's store functions in `$f`
  on a page whose code calls `upsert([…], owner, field, item)` (`upsert(c.replies, x)`) or names a source under a row
  (`comments>replies`): the item is found by identity under the rows through those lists at any depth, else as a row
  by key, else by key under the rows; the objects on its path are copied and the top row merged (items.ts `merge`, so
  optimistic layers record it). `throughNested(ap, S)` is `through` plus main's rules 1, 3, 4 for `ap.nt`.
- **res-optimistic.ts**: `record(pg, change)` runs the change with the store functions recording `Op`s, one layer per
  resource written, and returns `settle(ok)`. The resource's `set` is wrapped (`layered`): loads, `then`, write-through
  and app code write the base, the layers applied again over it (`show`, marks `$r.<name>`, and `$meta.<name>` when the
  total changes). A success commits the layer once the older ones settled; a failure drops it; a base write to an item
  drops a committed-but-waiting layer's write to the same item (main's rule). `optimistic(pg, change, run)` is the
  app-facing one. The journal (main's): writes that join a layered resource's base while a load runs (from where
  res.ts sets `r.u`) are replayed on that load's response. `journal(pg)` (the rest module of a page with a stream,
  before its streams) layers every resource of the page but `call`, `for` and POST ones. Known differences from main
  (whose store marks every load): a `refresh` background load (res-refresh.ts) starts no mark, so its response gets
  the writes since the last res.ts load started (replayed again: upserts and merges come out the same); and on a page
  with a stream, a write made before the rest module runs (before `journal(pg)`) is not journaled, so a load running
  then can answer over it (only the first module's own writes: resource `then` code; events and handlers come later).
- **act.ts**: `ActDef.o` (`opt(f)`: the change code `f` run with the record's scope and `$f`) runs when the request
  starts (a throw is `unhandled`, the request still goes); `latest` dropping a waiting run drops its layer; success
  settles before `ap`, then `then`; failure settles before `catch`. `ActDef.ap` is `through(ap, S)` (res-write.ts),
  called with the 2xx response when the page is still live.
- **res-write.ts**: main's four rules (see its header) on the compiler's `ApplyDef`; `S` maps the page's keyed
  resources to their schema names. Writes only the fields that change, through items.ts. Nested targets (`ap.nt`):
  nested.ts's `throughNested`.
- **persist.ts** (`data-sn-persist`, imported only by pages that persist): a state's init is wrapped in `kept(init, key)`
  (stored fields the init has replace its values; read in the paint pass, so the stored state is in the first frame);
  `save(key, sid, n)` stores the state after each flush that changed it: `n` is a node the generator adds to the path
  table (`ps.r` of every node under `$s<sid>` reaches it; gen/emit-dom.ts `savedNode`). A persisted model:
  `keepModel(el, key, setter, value, w)` at the start of its scope's block (restores once per element through the
  setter, marks `w`, then stores on change). Storage errors are ignored; keys `sn:<key>`, cleared by `clearStored()`.

## What the generator emits (task 1.7), and what it asks of the runtime

- `T[id]` is a template's content HTML as the compiler wrote its head template (`<template id="sn-t-N">`, removed from
  the page's HTML). A template with no head template gets its anchor's markup: a wrapper (`TemplateDef.a`, its content
  one if / choice anchor) `<!--sn--><!--/sn-->`, a text run (`tx`) `<!--sn--><!----><!--/sn-->`. Holes: templates the
  page cannot render.
- Every template the page can render is registered with `tpl`, also one with nothing bound (`tpl(2)`: the make function defaults to one that binds nothing), so an
  anchor never waits for a make function that would not come.
- A text run (a root or template node `#` with a `text` binding, `n: '+'`) is `txt(startComment, f, d)`: dom.ts writes
  the text node between the comments (task 1.2: the text node after the start comment, made in place of the empty
  placeholder comment when there is none; a text node itself is written as its own `data`).
- **Agreed (coordinator, task 1.2):** `choice(anchor, c, f, d, names)`: the fifth argument is each case template's
  props name (`TemplateDef.item`: `$p<t>` for a component, `$sl<t>` for a slot's fill); the case's scope sets it and
  `$pp`, as main does. if.ts also takes an optional sixth, each case's internal index name (`TemplateDef.ii`, set to
  0 as main's `setRow` does); the generator may leave it out.
- **Foreign content** (`TemplateDef.w`: `T[t]` is `<svg>…</svg>` / `<math>…</math>`, the rows its children): the
  generator registers it with `tpl(t, make, 1)` (emitted since task 1.21); `clone(t)` then gives the children of that element (parsed inside
  it, so in the SVG / MathML namespace).
- **A class binding's first write on a clone (`NodeDef.cl`)** needs no flag: `cls` always writes the class's state
  (`classList.toggle(n, on)`, which adds or removes nothing when it is already so), so a class the template's source
  `class` attribute gave is removed on a falsy first value. Main's flag only lets it skip that call on clones without
  a `class` attribute.

## Size lever 2: what the generator writes compactly

The page code is near what it says after gzip (glue and repetition cost little); what is left out is what the runtime
never reads, and a const only where it saves a function per row (measurements: the lever 2 report).
- **The path table** (gen/compact.ts): `p` and `k` are read by `mark()` only, for the `{name}` segments above the
  written node; `k` keeps its `{name}` entries and `p` a node's parent only where a `{name}` node is above it (a hole
  elsewhere: `ps.p[n]` is undefined and the walk up stops). `r` and `x` as the compiler wrote them. A dev table (with
  `n`) is written whole. A module that needs more of `p` / `k` (a dev check, a write by path) changes compact.ts with it.
- **`ListDef.ii`**: absent means `$i<t>` (the compiler's name for template `t`'s internal index); written only when it
  differs.
- **`tpl(t)`**: a template with nothing bound (the make function defaults to one that binds nothing).
- **Functions** used twice or more are one `const` where a row's template (a list's, or one it renders) uses them, so
  every row shares it; elsewhere (the mount's code, a branch's) each use is written in place, which compresses better.

## dom.ts and if.ts (task 1.2)

- **Roots** (task 1.9): an id found twice in the page (`data-sn` or `<!--sn N-->`) is no root, neither node is bound
  (main's rule: a forged duplicate binds nothing; in a dev build the dev module warns, warning 1).
- **Writers** compare with what the node shows and write only a difference (text: the only text node's `data`;
  `attr`: `getAttribute`; `show`: `hidden`; `prop`: the property); `cls` uses `classList.toggle`; `sty` always sets
  (style values are normalized by the browser). `attr`: main's form state rule (`checked`, `selected`,
  `indeterminate`, `value` also go to the property), `urlAllowed` against `document.baseURI` and `schemes`;
  refused values remove the attribute (in a dev build the dev module warns, main's warning 7; a style value, 8). `sty`: `STYLE_BAD` removes the
  property. `cls` with `n` empty keeps the class it showed on the element (`el.snc`), so the wire pass removes the
  paint pass's name when it changed between them. `prop` keeps the values it wrote (`el.snp`) and does not set the
  same value again (main's binding compares with its last value: a setter-only property reads undefined, and an
  island's setter may act, fire an event a listener writes on); on a custom element that is not defined or not upgraded
  at its first write, it sets the latest values again (own property deleted) once it is, as main does.
- **Anchors** keep their state on the start comment (`sni`: end, branch shown, its owner and scope, wired): a branch
  painted by the paint pass (or by a row painted before it was wired) is found by the next call on the same anchor.
  An anchor whose end comment is missing gets one after its start.
- **`choice(anchor, c, f, d, n?, x?, D?)`**: `n[case]` is the case template's item name (main's `TemplateDef.item`, the
  props' name in its scope; `$pp` is set too, as main's `setRow`), `x[case]` its internal index name (`TemplateDef.ii`,
  set to 0). The 1.1 signature had no way to name the props (names are minified per page). A new props object for the
  same case runs every effect of the branch again (`again`), unless props.ts keeps it (below); `D`: the written path
  nodes that reach one of `d` from inside the value it reads (the generator's `inside`, main's), which props.ts
  needs (absent: never kept).
- A branch whose template is the rest module's (task 1.12: not in `pg.T` yet) shows nothing new: the anchor keeps
  what it shows, queues a waiter (`pg.wt`) and asks for the rest module (`pg.nd`); the waiter runs the anchor's effect
  again in its own context once the rest module ran (if the page was not rewired meanwhile). Focus moving
  to an `id` twin when a branch is replaced (main's `TWIN`) is phase 2.

## Templates (Trusted Types: dom.ts `clone`, tree.ts, gen/index.ts `withTemplates`, gen/tpl-data.ts)

docs/security.md promises that the core writes no HTML: `require-trusted-types-for 'script'` works without a policy
and without a CSP change. So no code of the runtime or the generator's turns a string into HTML or a script URL
(test/next/sinks.test.ts fails on `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `srcdoc`, `DOMParser`,
`createContextualFragment`, `document.write`, a script element made from code, a `src` set from code, in rt/*.ts and in
every fixture's generated first-render, rest and draw modules; test/vite/trusted-types.test.ts runs built pages under
the policy, both back ends).

- **Where a template is.** The templates the draw module and the first module render are `<template id="sn-t-<id>">`
  elements at the end of the page's body (gen/index.ts `withTemplates`; their content `shortHtml`'s): the draw's
  first, then `<template id="sn-d">` (the draw starts once that is parsed, emit-draw.ts `selfStart`: the others may
  still be loading), then the first module's. The modules' `T` (and the draw's `self.sn$T`) have 1 for each; dom.ts
  `clone` and the draw's take the content by id (`document.getElementById`), once per page. A page without a draw
  module has them all before its first-render script (async, at the end of the body), which a
  `<link rel="preload" as="script" fetchpriority="low">` where they begin requests as early as before (html.ts
  `withRender`; Caley's mail, 7 kB gzip of templates: LCP +72 ms without it).
- **The rest module's templates are not in the HTML** (they would be bytes before the first frame for what only an
  interaction opens). The rest module carries each as data (gen/tpl-data.ts, from parse5's tree of its HTML: the
  nodes the parser makes) and calls `tree(pg.T, { <id>: data })` (tree.ts): `T[id]` becomes a function that makes
  the content (a fragment, in a `<template>`'s content document: no custom element upgraded before an insertion, as
  a parsed template's), which `clone` calls once (`x.call ? x() : …by id`). Data: a node list, each node `"text"`,
  `[0, "comment"]` or `[tag, name, value, …, children?]`; a digit before a tag changes the namespace (1 SVG, 0 HTML,
  in `<foreignObject>`). What tree.ts does not make (MathML, an attribute in a namespace such as `xlink:href` or
  `xmlns`, a `<template>` inside, a name `setAttribute` refuses) stays in the HTML (`tplData` null). tree.ts is only
  in a page whose rest module has data (~180 B gzip). test/next/gen/tpl-data.test.ts: every template of RealWorld,
  weather and the fixtures, built, equals parse5's tree and Chromium's parse of its HTML.
- **A page built whole** (its rest file under `SPLIT_MIN`): its HTML is the split generation's (no rest templates), so
  its one module carries them as data (`GenOpts.dataT` = the split's `GeneratedPage.dataT`, `tree(T, {…})`).
- **Lazy chunks** (lazy packages, component scripts, lazy helper modules, an app's `import()`) carry no templates on
  this back end: every template is the page module's. Should a chunk ever render a template of its own, it carries it
  as tree.ts data, as the rest module does (nothing parsed from a string; not in the HTML of every page that may load
  it).
- **Scripts the page's code loads** are clones of the page's `<template id="sn-f">` (the first-render file, which the
  draw script inserts) and `<template id="sn-r">` (the rest file, split.ts) scripts (`document.importNode`): their
  URLs are in the HTML, none in code. caps.ts reads `sn-f`'s as the page's first-render file and counts no script in a
  `<template>` among the parser's.
- **render()** (src/testing/next.ts): the templates the HTML holds go into the test document's `<head>` as
  `<template id="sn-t-N">` (a build's are at the end of the body); the rest module's data as in a build.
- **Bytes** (gzip -9, against c1d26ac5): JS down on every page (draw -293..-788 B on RealWorld, first-render file
  -9..-734 B; Caley's mail first-render -7.3 KB), the HTML up (+244..+888 B RealWorld, Caley's mail +7.5 KB), the
  rest file +160..+190 B (tree.ts). The `firstRender` caps count scripts only: the templates now in the HTML are not
  in them.

## list.ts (task 1.3)

- **State** on the start comment (`snl`): the end comment, `r` the rows of the last run that ended, in document
  order. A row owns its nodes from its first to its last (both stable); `pg.M[t]` runs on its first node.
- **A run** computes every scope (for a key function) and every key before it changes anything, so a key that throws
  leaves the document and `r` as they were (§1.4, §8zh); a row binding that throws fails alone (each is a `bind`).
  Keys: a key function's value (`'k' + v`), the key fields (`'r' + values`), a primitive by type and value, an object
  by identity; a key the run gave already is renamed (a NUL and a count) until the name is free. In the wire pass's
  first run, an object item without a key takes the key of the row painted at its position, if any (main's takeover
  adoption by position: a let over a helper evaluated again has new objects with the same contents). Kept rows whose item
  is a new object (or whose index changed and `ri`, or `dv`) run their effects again (`again`), or are painted again
  if not wired yet. Rows that go: one `replaceChildren(start, end)` when none is kept and the list is all its parent
  holds, else row by row; their owners are dropped. With no row kept, the new rows go into the live parent one by
  one in item order; else from the end backwards, each before the row after it: new rows put, kept rows moved unless
  they are in a longest increasing run of their old indexes (`lis`, main's minimal moves: a swap of rows 1 and 998 of
  1,000 is two moves, as in main; rows fix: before it, a row moved forward past many moved every row between). Focus restoring when a focused row goes (main) is not done (phase 2).
- **Painted first** (§2.3; coordinator rule after 1.1): rows are made with `bind()` in its paint mode (the make
  function runs with `pg.w` 0: values written, nothing kept) in the paint pass and while `pg.l` is not 0, i.e. until
  the first paint after the first rows is over. Data that arrives between the passes runs the wire pass at once (core
  `flush`); the list's first wired run then paints its rows and queues their wiring in `pg.l`: a frame then a task
  wires them (`pg.l` becomes 0, rows made from then on are wired at once). A painted row found by its list's first
  wired run is kept (the same elements), rendered again (a mark before the wire pass was dropped: task 1.21) and
  wired the same way. Rows wired: the make function runs again on the painted nodes with effects (writers compare,
  so nothing is rewritten), nested anchors and lists find their painted state on their comments.
- **Wired by a mark** (task 1.21): `ListDef.d` (the generator's: the dependency nodes of the row template's
  bindings, nested templates' included) is what the list's second watcher subscribes to; its gatherer finds the
  painted rows a mark reaches (core's scope checks in the row's scope, a name the row's scope does not have passing:
  `near`) and wires those, whole (their nested lists' rows too), before effects created later run. A list without `d`
  is not told: its painted rows show a mark's change once wired after the paint. Events arriving before the row
  wiring: events.ts (task 1.10) needs the row's scope (`Row.s`, kept painted or wired) and, for a generic row, its
  effects: it should wire that row (the gatherer's way), not all of `pg.l`.
- **Row code** (`ListDef.r`, task 1.21; the generator emits it for a list's simple template: every bound node an
  element, bindings value writers or handlers, no state, dialog or `$el`, ≤ 32 values): `[find, values, masks, h?]`.
  `find(first)` gives each value's node from a row's first node (fixed steps, no anchor); `values[i]` is
  `[writer, f, name?]`, the writer one of dom.ts's value writers (what the binding writer would write, compared with
  what the node shows), `f` the value of the row scope; `masks` maps a dependency node to the bits of the values that
  read it. A row of row code has no effect and no owner content, painted or wired: the same writes paint it, render a
  kept row whose item changed (all values), and apply a mark (the rows' watcher subscribes to the masks' nodes; its
  gatherer ORs the mask into each row the mark reaches, by core's checks in the row's scope; then writes those
  values). A value that throws keeps its node's old value (reported). Its nodes are found again for each write
  (`find`; rows fix: none kept per row, measured cheaper than keeping them: jsfb 10k rows heap 4.05 MB against 4.62,
  update every 10th no slower). Its owner is one shared empty owner (`NO`), kept out of the list's owner.
  `h` (task 1.10) is `(first, $) => void`: it marks the row's elements that have handlers (`on(at(first, path), id, $)`).
  Rows fix: not run when the row is made. Each element of the row's own (its roots) gets events.ts's `RH` (the row),
  and `marks(el)` (events.ts) runs `h` for each row around `el` whose `RH` is set, then clears it: the dispatcher
  (fns.ts `recs`, so `run()` and the reset sync too) and split.ts's queue call it before they read `snh`. A row so
  costs one property on its root, not `snh` / `sns` on each element with handlers (jsfb 10k rows: 341 against 261
  B per row on main before; under main after). Rows are cloned (`cloneNode` of the parsed template) and written, not built as an
  HTML string: measured cheaper (see Measured), and a string's leading and trailing whitespace merges with the next
  row's.
- **Selection values** (`RowCode[4]` `s`, phase 4 rows parity; `[find, values, masks, h | 0, s]`): `s = [d, v]` for a
  row code's values the compiler found as `row side === outer side` (or `!==`; `Binding.s`, main's select.ts): `d`
  maps each dependency node only the outer side reads to those values' bits, `v` holds `[bit, rowSide, outerSide]`.
  The gatherer takes those bits out of a mark on such a node (the rest as above) and the watcher writes the value
  only on the rows whose row side equals the outer side's value before or after (the value of no other row changes):
  one call of the row side per row, not a write. The value before is kept on the list once every row was rendered
  with it: a run that made every row (or the wire pass's first, which renders the paint pass's again), or such a
  mark; unknown (none yet, an outer side that threw, no row to read it in), the mark writes the value on every row.
- **Quick reconcile** (`ListDef.q`, phase 4 rows parity): the generator sets it on row code of a list of a state path
  with no key (objects keyed by identity) whose row values read a field of the item. A run past the wire pass's first
  matches rows by item identity from both ends; when the items between are none (a run of rows removed) or the two
  ends of the rest swapped (the rest the same), it removes or moves those rows and writes the indexes of the rows
  after the first change, without the keys, their set and the old rows' map (main's reconcile fast paths). Otherwise
  the full reconcile (an insertion path, rows made and put one by one, measured slower: 4x append script +23%). It is its
  own function, as the selection's start (`run` kept small: inlined in it, append and create measured ~0.3 ms slower
  at 1x, V8's inlining budget).
- Both are compiled out of a page whose lists have neither (`__SN_SEL__`, `__SN_QR__`, set per page from
  `GeneratedPage.rows` as core.ts `PROPS`): list.ts then minifies to the same bytes as without them.
- **`$.$m(item, v)`** adds the item to a set cleared after the flush that follows (a microtask queued after the
  flush's); `pg.mk(t, s)` is whether `s[item name of t]` is in it (the item name registered by the list of template
  `t`).
- **Measured** (Chromium, 1,000 jsfb rows, cold page, median of 31): first render on the paint path 21 ms (4x CPU 61)
  against 31 (80) on the wired path; the wiring after the paint 11 (27).
- **Measured, task 1.21** (Playwright Chromium, 4x CPU, cold page per sample, medians of 31, a shared machine: load
  average 5.5 to 16; scripts in the task's scratchpad, `p1-21/bench`). First-render JS ms: main thread from the page
  script's evaluation (one classic blocking script at the end of `<body>`, generated by gen and bundled with rt) to
  the end of the flush that renders data arriving after the mount (the paint path). Contacts-like page (100 rows:
  initials, name, org, email, a style and two class bindings): row code 26.6 ms, generic rows 29.6; rows made wired
  (the wired path) 25.4 / 28.6; the mount with no data 11.1. The branch's first-frame renderer drew Caley contacts in
  46 ms (S7). RealWorld-home-like page (10 previews with a nested tag list, so generic rows; 20 popular tags, row
  code): 24.6 ms, all generic 23.5, wired 25.4 / 23.1, no data 10.8. Rows of 1,000 jsfb rows (4x, 21 samples, load
  ~9): row code painted 53.6 ms, wired 57.3, in the paint pass 41.5, and no wiring after the paint (0 against 25 ms
  for generic rows, whose paths measured 75.5 / 73.1 / 71.6 there). Row paint, 100 contact rows (4x, 21 samples, load
  ~1): clone + writes 12.9 ms, one HTML string for all rows 14.5, a string per row 16.4.

## Helpers (`helpers.ts`, task 1.8)

The generator imports from `@tiaforge-ui/sinter/next/helpers` each name the page's functions call: the built-in
helpers `date`, `relative`, `number`, `bytes` (main's names and results, test/next/helpers.test.ts compares them),
`$k`, the URL fillers `$href`, `$hq`, `$hv` (src/shared), and for a page in one language `$lang(l)` / `$dates(l, t)`:
the generator writes `$lang("<lang>")` first in the mount of a page whose code calls a formatter, and, when it calls
`date`, `const date = $dates("<lang>", tables)` at the top of the module (main's `dateTablesCode`) in place of importing
`date`. The locale is `L.get` (api.ts's `configure({ locale })` sets it), else `$lang`'s, else the browser's.
`relative()` without its second argument reads env.ts's `now`. Nothing runs as the module loads.

## Messages and `$locale` (task M, phase 2 pulled forward: gen/index.ts `contentDecl`, locale.ts)

- Content namespaces (`sinter:content/<ns>` in the helpers manifest; main's `m.key()` messages, `inlang()`): no runtime.
  As main's compiler/index.ts `contentLines`, each entry a module's code calls is a const of that module (the first
  module and the rest module each declare their own), in the page's language (`GenOpts.contentNs`: the build's
  `CompileOptions.contentNs`, the parts' own at the page's point first; `GenOpts.locale`): `const m$key = () => "Text"`
  or `(p = {}) => …` for a plain message (the namespace's `inlineFn`; `{param}` text for `format: null`), else
  `(p) => format(entry, p, "<lang>")` with `format` imported from the namespace's formatter module
  (`@tiaforge-ui/sinter/messages/format`), only by a module that has such an entry. Entries the code does not call are
  not written. Without `contentNs` a call is `later` (phase 2) as before.
- `$locale` (locale.ts, imported only by a page whose code reads or writes `$.$locale`): `locale(pg)` after `$lang`
  defines `$.$locale` (main's page accessor): it reads `L.get` (the app's source, else `$lang`); a write sets
  `cfg.locale` (none: nothing, main's `$lang` source ignores it too) and the handler's `w` marks `$locale`, so bindings
  that depend on it (formatters, namespace helpers: the compiler's `$locale` dependency) run again. `$lang` is also
  written for a page that reads `$locale` without calling a formatter.
- Ordered resources (phase 2: every page, not only one that writes `$locale`): the extension `ordered` (locale.ts),
  first in `x`, sorts what the resource stores (a load, embedded data, an appended page, an item write) with a collator
  for `L.get()` (one per locale), and a `$locale` write stores each again (sorted, `$r.<name>` marked), as main's store
  sorts by the app's locale. Under optimistic layers the write re-sorts the base (`r.set(L.b, L.t)`, which
  res-optimistic.ts's `set` takes as a re-sort: no journal replay) and the layers stay; what the layers make is sorted
  with `ordered`'s sorter too (`r.so`). The draw sorts with the page's language (`DrawIn.lang`; the browser's without one).

## Resources in the generated page (task 1.8, gen/emit-res.ts)

- The mount takes the page, `(pg) => { … }`, when something takes it (otherwise `() => { … }`).
- The mount's first calls, in this order, each where it applies: `$apis(table, origins?)` (api.ts; a page with
  resources, actions or `data-sn-signed-in`, with `GenOpts.apis`: main's `runtimeApi` table, a `signIn` in the page's
  language, `GenOpts.origins` and the APIs' origins); `url(pg, patterns?, arrays?)` (a page that reads or writes
  `$url`: a binding's dependency or write, a resource's, a pager's `model`); `$lang("<lang>")`.
- Then every resource, before templates are registered and before any binding (a binding that reads `$.$r.<name>`
  finds it, wherever the resource is declared). Those of the page scope first, in markup order; then those declared
  inside a `data-sn-state` element (`ResourceDef.scope`), inside the same `state(root(id), sid, init, () => { … })`
  calls as that element and the state roots around it (outermost first; `state` makes the object once per element, so
  the element's own call later binds to the same one). A scope whose state inits read a resource another scope
  declares comes after that scope (page order otherwise, and for a cycle).
- `import "@tiaforge-ui/sinter/next/fail";` on every page with resources (its top-level `onFail.f`; in the rest module
  of a split page), and `$apis` from api.
- `resource(pg, name, url, { d, w, k, s, t, o, ls, lo, x })`: `url` the compiled URL (main's `u`; for `call`, the
  arguments' function), `d` the dependency node ids, `w` `when`, the rest as `ResOpts` (each written only when set),
  `x` the extensions as calls, in this order: `call(run)` (res-call), `pager({ z, l, p, o?, m?, y? })` or
  `append({ z, l, c, d, y? })` (res-pager, from main's `Paginate`: `numbered: 'offset'` is `p` the skip parameter and
  `o: 1`; append's `d` is `[direction parameter, first value, next value]`), `cacheFor(ms)` / `cache` for any age, or
  `back` (res-back, a page with a `cache` resource; on others `backs(names)` at the rest module's top level; built whole, `backs(names, pg)` after the resources). With `model: $url.<m>`, `d` includes `ps.x['$url.<m>']`.
- `import "@tiaforge-ui/sinter/next/req-token";` (a module imported for its effect; `sn$im(spec)` in `function` form)
  on a page whose resources may request from an API with a `token` (`GenOpts.apis`; the API by the URL's literal
  start, the longest base, as `apiFor`; a `call` resource or a start that leaves the API open: any API with a token).
- Action functions a `call` resource runs are imported as main imports them (`$a$name`, `$a$ns$member`, from
  `GenOpts.actions`).
- `then` (task 1.10): the extension `after(f, w?)` (exec.ts; not named `then`: a module exporting `then` is a thenable), or
  `afterOwn(f, w?)` when the code has no `$.$f` (lever 3), last in `x`.
- Embedded data (task C): `embed(id)` (res-embed.ts) last in `x`, `embed(id, si)` for `ResourceDef.so`.
- `file:` resources (`fx`, phase 2): `embed(id)` then `fixed` (res-embed.ts); the URL is the compiled `""` (`u`). The
  draw pass draws its constant (`loadedAt` null, never loading); it refuses one with `then`.
- Each resource with an `order` (task M, phase 2: on every page): `ordered` (locale.ts) first in `x`.
- `refresh(ms)` (res-refresh.ts) before `then` in `x`.
- `returns(pg, fed?)` (res-return.ts, phase 2) on every page with resources, after them (in the rest module of a split
  page): at a bfcache restore (`pageshow` with `persisted`) and at `online` each resource with a URL loads again
  (`r.load()`), but those a stream feeds (`fed`, their names: the stream reloads them as it reconnects).
- `post(body)` (res-post.ts) for `method="POST"`, after `ordered`.
- `each(url, list, item, of?)` (res-each.ts) for `for`, first in `x`; the resource's URL argument is `null`.
- Keyset pagination is emitted (res-keyset.ts; the draw
  pass draws it before its first page, and refuses it over embedded, cached or early data; the early script requests
  its first page as append's). Resources a stream
  feeds load as any other; the stream is phase 3's.

## The build (task 1.13)

`sinter({ backend: 'next' })` (src/next/build/plugin.ts, called from src/vite.ts): main's compiler (no early analysis:
`firstPaint` and next-page data are off), then `generatePage` per page. A page's **first-render module** is the
generated module with the app's config module imported first (`import "/src/sinter.config.js"`): its `configure()`
runs before the mount. Specifiers: `@tiaforge-ui/sinter/next/<m>` resolve to `src/next/rt/<m>.ts` (`dist/next/rt/<m>.js`
in the package, export `./next/*`), and `@tiaforge-ui/sinter` to `api.ts`, in the app's modules too. Package.json
`sideEffects` lists the rt modules with top-level hooks (handover, req-token, req-token-issue, res-cache, fail, api-writes,
api-on): every
other rt module must stay free of top-level effects, or a page that imports it only for them loses it.

- **Builds**: Vite's page entry imports only the page's stylesheets (no module script is left for it). The
  first-render module is bundled apart, one classic script (IIFE) per page, runtime included and tree-shaken: always
  a file, never inline (sinter writes no inline script, "CSP" below). A page with a draw module ("Draw pass") has
  its draw file load it (7). A page without one (its draw would show none of its content, "Draw pass" 14, or the emitter does not cover it) gets
  `<script async src>` at the end of `<body>` (html.ts `withScripts`), the head file (12) still at the head mark for
  its CSS branches' facts, its guard and its early requests. The split (1.12, below): the rest module is a later script.
  An async script does not wait for the stylesheets: on a cold load it may mount while they load, or after a first
  paint of the static HTML (which is the page's first frame: the CSS branches already decided by the head file).
  The body is parsed when it runs whenever the HTML arrives before it (the usual case; `page()`'s roots are looked up
  at mount, and the mount reads no layout).
- **Dev**: the page's entry is the first-render module itself (a module script in `<head>`, deferred: it runs after
  the parse, before `DOMContentLoaded`); a change reloads the page.
- What the generator leaves for a later task is a warning per page (`todo: 'skip'`), not an error, in phase 1.

## The split (task 1.12: gen/plan.ts, split.ts, the build's rest file)

- **What goes where** (gen/plan.ts, gen/index.ts with `GenOpts.split`): the rest module holds the handler table and
  `handlers()` / `typing()`, actions, models' readers, forms, field errors, `signOut`, the action tokens (emit-act.ts,
  emit-res.ts write their imports to `Cx.ri`); the templates of `if` branches the first render cannot open and what
  only they render (an **error branch**, false while each `$meta.<r>.error` is null over sampled `$meta` / `$r` /
  `$url` values; a branch on **state only handlers write**, false with the states' initial values, an outer state's
  read as an initializer reads it, a persisted state's fields unknown, and each literal a resource's `then` sets);
  and the runtime first paint does not run: fail.ts (the `sn-error` report), url-write.ts (`$url` writes, popstate),
  res-page.ts (`page()`), res-cache-write.ts (the cache's writes). The first module's `T` has holes for the rest's
  templates; the rest module puts them in (as data, `tree(pg.T, {…})`, "Templates"; one tree.ts cannot make is in the
  page's HTML, `Object.assign(pg.T, { <id>: 1 })`) and registers their make functions.
- **Module shape**: `module` form, `export default (pg) => { … }` (`Rest`); the first module calls
  `split(page(…), 1)` (a build: the rest file's script is the page's `<template id="sn-r">`'s, build/html.ts
  `withScripts`). `function` form (render()): a body returning the function; `split: true` (none).
- **split.ts** (first side): `split(pg, src?)` sets `pg.eq` (events.ts calls it while `pg.h` is unset), `pg.nd`
  (needed now) and the settle check (each frame: no resource loading, then a task); with `src`, `sn$.r = (f) =>
  arrive(pg, f)` and a clone of the page's `<template id="sn-r">` script (`<script async fetchpriority=low src>`,
  `document.importNode`: no script URL from a string, Trusted Types) appended to `<head>`. `arrive(pg, f, now?)`: the rest module
  runs once, when it is there and settled or needed: `under(pg, pg.$, pg.o, f)`, then the waiters (`pg.wt`), then the
  queued events through `pg.h`. Queued: an event whose target or an ancestor has handlers (`snh`); a `submit`, and a
  plain click (no modifier, button 0, no `target`) on a link with handlers, are held (`preventDefault`) and done after
  the replay (`form.submit()`, `navigate(href)`) unless a handler prevents them. Anything else is left alone, except
  links `links(pg, ok)` holds: a click listener on the document (bubble phase, so a click already held above, its
  default prevented, is not held twice) for a plain click (the same test as above: no modifier, no `target`; another
  button fires no `click`) on a link `ok` takes, while the rest module has not run and the page has not ended. It
  prevents the default, asks for the rest module now (`pg.nd`), and through a waiter clicks each link held again, in
  order, each in a task (the rest module may run within the click, where `a.click()` does nothing), so it goes as a
  click then would. The listener is not removed (it then holds nothing; removing it cost RealWorld's home its last
  bytes under the cap). One `links` per page: a later kind of held link (swaps') gives one `ok` taking both.
  `hold(pg)` is `links` for same-page links: `a.pathname`, `a.search` against `location` (the same path, another
  query). The generator wraps `split(…)` in it on a page whose `same()` is the rest module's (`IR.urlReads`, not
  `navThen`; `GeneratedPage.hold`, render() calls it). Main installed its navigation in its mount; on next, without
  `hold`, a click at the first paint in e2e/links (Chromium, 4x CPU) loaded the page 13 times in 20; with it 0 to 3 in
  20, each before the first-render file ran (the draw's paint; main's early renderer had that gap too). Cost before
  the first render (gzip -9, caps): RealWorld home +104 B (13,457 to 13,561, cap 13,568), profile +101 (12,992 to
  13,093); other pages +0 (sizes.test.ts: `hold` +101 B over split.ts's 500). Who asks for it early: if.ts (a branch whose template is the rest's), res.ts (`fail` before fail.ts ran), handlers.ts (`$f.run`
  before the table is there: a waiter).
- **The build** (plugin.ts): three nested builds per split page: the first script as generated (a probe: which
  modules it holds, their exports), the rest module against it (each module the first script holds is a virtual
  `\0sn-bridge:<id>` whose exports are pure reads of `sn$.b["sM_E"]`, M the module's place among the sorted module ids and E the export's among
  its sorted exports, so every build gives the same keys: one runtime, one page context; built a second time with
  each key the first build kept replaced by its place in that list, `sn$.b[i]`: the same code), then the first
  script again with the rest file's URL and, appended, `(globalThis.sn$ ??= {}).b = [ … ]`, the exports the rest
  file kept in that order (phase 4: an array, no key names in the first script: 88–99 B gzip less per RealWorld
  page than the keyed `Object.assign` it was). Size lever 3: a stateless runtime function the rest reads (plugin.ts `COPY`: env.ts's
  functions, `model.read`, api.ts's `signIn` / `signInTarget` / middleware helpers, res.ts `sort` / `at`, res-cache.ts
  `keys`, req.ts `isAbort`, scope.ts `sidOf`, url.ts `REPLACE` / `PUSH`, exec.ts `exec`) comes from a copy of its module
  in the rest file (`<id>?sn-copy`, its own imports bridged as any), not from the first script: the first script no
  longer keeps code only the rest uses, nor a table entry for it. Never copied: state, classes (`instanceof`), symbols.
  The build's `origins` join the allowlist without APIs too (`$apis([], origins)`). The rest file is `assets/<page>-rest-<hash>.js` (its map as the first script's), an IIFE
  calling `sn$.r(f)`. A rest file under `SPLIT_MIN` (1024 B gzip -9) is not split: the page is built whole. Dev
  serves pages whole.
- **render()**: `split: 'eager'` (default: the rest module runs as the page mounts) or `'late'` (held until the test
  calls `app.rest()`); `SINTER_NEXT_SPLIT=demand` (internal): it arrives when first needed (cache writes never ask).

## Component scripts, lazy loads, server results (task 1.18: components.ts, lazy.ts, computed.ts, gen/emit-lazy.ts)

- **`cmp(el, f, d, w?)`** (components.ts): a `cmp` binding. `f` gives `[class, props, state keys]` on a component's
  root, `[the root's state object, name]` on a `data-sn-ref` element (main's values). The instance is made at the
  root's first run in either pass (one per root element, per page), with `props` (live), `state` (each key written
  through: a write marks `w[j]`, the root's state paths in key order), `refs` (by the root's state object), `root`,
  `early` (true when the draw's early renderer filled the root: "Draw pass" 13). Hooks run in a microtask after the render that caused them (main ran them after
  its flush): `connected`, `propsChanged` (a prop is another value), `disconnected` (the root left the page: checked
  after any run and when an owner holding a `cmp` is dropped; the page's `destroy` ends every instance). A class
  marked `l` (lazy.ts `later`) is a loader: the instance starts once it resolves, with the props of then. `Component`
  is the base of the build's generated `<Name>Component` classes (`@tiaforge-ui/sinter/runtime/components` resolves
  to this module under next, as `.../runtime/lazy` does to lazy.ts for the build's lazy-package loader modules).
- **lazy.ts**: `lazy(load, file?, base?)` (one cached `import()`, a failed one retried; main's signature, which the
  loader modules call), `later(load, pkgs)` (the module with its packages' loaders, marked `l`, `u` reports a
  failure), `lets(pg, lm)` (`$.$w` / `$.$z` on the page scope; `lm[i]` loads helper module `i`; its arrival marks
  `$lz.<i>`; a failed load is `unhandled` once). `L.b`: loads running (render()'s `busy`).
- **computed.ts**: `computed(pg, cp)` after `lets`: `$.$q` looks a call up in the page's placeholders
  (`head > script[data-sn=<id>]`, src/shared/compute-key.ts `results`), else it is `$z`'s.
- **Generated** (emit-lazy.ts): a script's class imported from its module; a lazy script
  `const $cm$x = later(() => import(module).then((m) => m[export]), [loaders])`; a lazy helper module
  `const $lh$i = later(() => import(module), [loaders])`; a package's loader `import { load } from
  "/@sinter/lazy/<pkg>.js"` (the build's loader module, shared with the app's stubs and `data-sn-import`);
  `lets(pg, [...])` and `computed(pg, [...])` in the mount's setup. `function` format: no `import()`; the loaders are
  imported from the test's modules by these specifiers (`sn$load` for a helper module).
- **Build**: in a first-render script's nested build every dynamic import is external, written
  `import("__SN_LAZY_<n>__")`; the modules so named are built after the scripts in one ES build (code splitting on,
  the app's resolution through `NextDeps.app`, vite.ts's `nextApp`: component bases, `<script>` modules, lazy loaders
  and stubs, `lazyTransform`), emitted as assets, and each mark becomes its chunk's URL (from the base; under a
  relative base, `new URL(…, document.baseURI)`). Lazy code is never in a first-render script. A lazy chunk bundles its
  own copy of any rt module it imports (a lazy script's `Component`, `attrAllowed`'s schemes): state such a copy keeps
  is not the page's (known limit).
- **stale.ts**: `imp(p)`, an app module's own `import()` (build/stale.ts wraps each one in the first-render and rest
  scripts' builds, not a package's, the runtime's or the generated modules'): a module that did not load, as the
  browser names it, is asked for again (lazy.ts `loadError`): a 404 or 410, or a host's HTML page, is a stale page
  (`$error.stale`), as main's call.ts reports it. A page whose app code has no `import()` imports none of it.

## State known before the script runs: CSS branches (task 1.16, gen/branches.ts)

The first-render script runs at the end of `<body>`: a browser may paint the static HTML first. A built page
(`GenOpts.branches`, on with main's paint stylesheet, off in dev) writes, at each root `if` anchor whose condition the
build can decide under the state at mount (a resource loading; with no token, one its token's GET needs loaded empty;
one whose `when` is false off), every outcome's template into the HTML, its top-level elements marked
`data-sn-v="<expr>"`: an expression over at most three **facts** (`f0|!f1&f2`; `''` always). A fact is a stored token
of an API, `$url.<p> == '<literal>'` or `$url.<p>` set; a classic script at the start of `<head>` sets
`data-sn-f<i>` on `<html>` for each true one; the paint stylesheet hides the variants whose expression is false. A
branch a stored token opens once its resource loads is written before its anchor as a **held placeholder**
(`data-sn-h="<anchor>"`, `aria-hidden`, `visibility: hidden`): it keeps the space.

**Persisted facts** (p5-mailcls, 2026-12-20; branches.ts `persistedFacts`, "Draw pass" 15). A root `if` anchor the
facts above leave undecided whose condition reads persisted state (`data-sn-persist`) gets its template in the HTML as
a variant of one more fact, `data-sn-f<i>` set by the draw module's top level, not the head file (the condition may
call the app's helpers, which the build never runs; the draw imports them). Only when: the condition, and the init of
every state it reads (and those those inits read), read nothing but `$url` parameters and those states (no resource,
embedded or folded data, row, `$el`, locale or clock: no other `$` read in the compiled code); at least one of those
states is persisted; no persisted model writes into them; its template is plain (`mark`) and the draw module draws it
(not the rest module's); the page has a draw module (else nothing is written). The fact is true when one of those
states' keys is stored (`localStorage['sn:<key>']` present) and the condition, evaluated over the states as the
drawing makes them (init, then the stored fields: persist.ts `kept`), is truthy; a throw leaves it unset. So a first
visit (nothing stored) is unchanged: the anchor empty until the drawing. Only the true branch is written (an `else`
is not: a first visit would show it). One fact per distinct condition over the same states (Caley's mail: its
toolbar and its search field share one). The page's facts count against `MAX_FACTS` (3) together: the URL and token
facts are chosen first; a persisted anchor past the limit is left to the drawing (a note), never one of those. The
variant is removed as any (`unvary`: the drawing's first step and the mount's).

- dom.ts `unvary()`: the page's first statement; removes every variant but the held placeholders.
- dom.ts `hold(id, f, d)`: a `bind` that removes anchor `id`'s held placeholders once `f($)` (the anchor's condition,
  or its resources no longer loading) is true.
- fonts.ts `fonts()`: the deferred web fonts (`<noscript data-sn-fonts>`, main's `deferFonts`) as main's early
  script loads them: after `load` (2 s after the first paint at most), at once when `localStorage['sn-fonts']` holds
  their URL. Called by the first-render module of a page whose stylesheet has fitted fallbacks (`NextDeps.fonts`).

## The early script: the head file (task 1.15, gen/inline.ts)

- In a build, each page whose early code is not empty gets its function in the build's shared head file (`<script
  src="/assets/app-head-<hash>.js" data-sn-head="<i>">`, at main's head mark, else at the start of `<head>`; "Draw
  pass" 12), draw module or not; no page gets an inline script. The code
  that sets the CSS branches' facts (task 1.16: `data-sn-f<i>` on `<html>`, computed as branches.ts `headScript`
  computes them, with the names the requests read anyway) and starts the requests whose URL only the browser knows:
  it reads `location` (`$url` as url.ts reads it: the query's last value, the first `data-sn-path` pattern with as
  many segments), the stored token (req-token.ts's storage and key) and nothing else. (A fact the script cannot read,
  over a list parameter, keeps branches.ts's own facts script, first in the same function.) Each
  request goes out with `priority: 'high'`, the headers req.ts and req-token.ts send (`accept`, the API's static
  headers, the token header when one is stored, `configure({ early: { headers } })`'s), the API's credentials, and is
  put in `self[Symbol.for('sinter.er')]` (absolute URL -> `{ p, c, h, k? }`, handover.ts above: `h` the headers object
  in Headers' order, `k` the credentials unless `same-origin`). The URL is the resource's own compiled URL function
  printed again (literals, `$.$url.<name>`, operators, `$hv`, `$hq`), the pager's parameters added as res-pager.ts
  adds them; code of any other shape leaves the resource to the page. A request whose API needs the token is made
  only with one stored; a path value `$hv` refuses skips that request only; a segment that does not decode, or storage
  that refuses, ends the script (the page's code sets nothing it needs: `unvary()` keeps the variants right).
- `data-sn-signed-in` (signed-in.ts): first in the function, with no token stored (req-token.ts's storage and key) and
  its condition true (a condition over `$url` the script prints as above, else no guard here), the visitor goes to the
  API's `signIn` as api.ts `signInTarget` sends them (the return URL in sessionStorage `sn:return` where the options
  allow it, a return parameter), with `location.replace`; then `<html>` is hidden, `self.sn$si` set, and the script
  stops (no fact, no request): before anything is painted, on draw pages too (main's head script did the same). Storage
  that refuses ends the script before the flag: the page's guard decides then. signed-in.ts `guard` with `sn$si` set
  stops the mount without navigating again (a second `replace` would restart the navigation); the draw module draws
  nothing (its own guard: then only `self.sn$si`) and its loader requests nothing ("Draw pass" 7). There is no size
  cap on the function (the head file has its own ratchet, caps.ts `CAPS.early`): every guard and every request the
  script can print is there (RealWorld's home's guard, its profile's articles).
- A constant URL a link can request as the page will (main's `preloaded`: no token, no headers, no `model`) is a
  `<link rel="preload" as="fetch" crossorigin>` instead; an API on another origin gets a `preconnect` link.
- Source: `CompiledParts.prefetch` compiled with `backend: 'next'` (compiler addition 1): each entry's resource name
  `n`, its API's settings `a` (into `as`), `r` needs the token, `p` preloaded, `l` waits for the page (`lo`,
  `loadsLate`, an origin not allowed). Main's parts are unchanged.
- A page whose script requests anything imports handover.ts (its effect); the rest of the page is unchanged. With a
  draw module, the draw reads the responses' bodies from clones and res.ts stores such a body at a load's start
  (`R.ed`, "Draw pass" 11).
- `configure({ early: { safe: true } | { headers } })` (api.ts; read statically from the config module,
  request-hooks.ts `earlyDeclared`): the app's `request` middleware passes the early GETs on unchanged, or only adds
  these constant headers. Without it, an app with middleware sends early only what main's early file would
  (`changesRequests`, compiler `loadsLate`: an API's own token requests, operations the spec says are public). A middleware that changes a request anyway makes a second request (handover.ts aborts the early
  one), except a preload link's, which the browser matches by URL.
- A guard the script cannot print (a condition over what it does not read) stays the page's: its first-render code
  calls **`guard(pg, { s, k }, signIn, f?)`** (signed-in.ts) after `url()`: no token stored and `f` true, the visitor
  goes to `signIn` (`replace`, the return URL as api.ts stores it), the document is hidden, and the mount returns
  (`pg.si`). Asked again when req-token.ts's `T.changed` runs, until the page is destroyed (a 401 that took the token;
  `signOut()` does not call it, so it leaves the page to its handler). With `f` the page calls **`guardUrl`** (the same
  arguments): also after a `$url` change's flush and its history write (url.ts `Loc.a`; url-write.ts calls it), so the
  return URL has the change.

## CSP, font preloads, `data-sn-preload` (tasks 1.17, 1.19)

- **CSP** (gen/csp.ts, build/csp.ts: a post plugin, after every other HTML change). Sinter writes no inline script
  on this back end: a page's inline scripts are the app's own and the Speculation Rules (vite.ts, both back ends).
  Each is hashed (`sha256`, the text as written; classic, module, speculation rules, import maps; not `src`, not
  JSON); a CSP `<meta>` of the page gets its page's hashes, the app's `_headers` policies the hashes of the pages
  their pattern covers (`'unsafe-inline'` without a hash or nonce is left alone); `.sinter/csp.json`
  (`{ version: 1, script, pages: { <file>: { urls, script } } }`, for sinter-axum's `Csp` and Sinter.AspNetCore's
  `UseSinterCsp`). By default (and with `csp: false`) the build adds no `<meta>`: a CSP `<meta>` stops Chrome's
  preload scanner, so every request of the page starts later, and the stylesheets behind the parser-blocking head
  file only once it has run (draw-head measurement 2026-12-17, RealWorld cold h1 throttled, 7 runs: stylesheet
  requests at 396 ms with the `<meta>`, 182 without, FCP 672 vs 480). With `csp: { script }` (also `{}`) a page whose
  scripts no policy governs (no `script-src`, `script-src-elem`, `default-src`) gets the build's own `<meta>`, first
  in `<head>` after `<meta charset>`: `script-src 'self'`, its hashes, the origins of the external scripts its HTML
  names (`<script src>`, modulepreload, `data-sn-late`) and the sources given, nothing else; none on a page with an
  inline event handler or `javascript:` URL, or in dev. An inline script added after the build, or one whose text
  the server changes, is refused under such a policy. A page whose own policy refuses an inline `<style>` (its
  `<meta>`, also one another plugin wrote, or a `_headers` line; `style-src`/`style-src-elem`/`default-src` without
  `'unsafe-inline'`, gen/csp.ts `refusesInlineStyle`) gets its CSS branches' rules as a stylesheet file
  (`<page>-sn-<hash>.css`, plugin.ts `sheets`) instead of the `<style>`.
- **Font preloads** (build/fonts.ts): none by default; a page whose `<link rel=preload as=font>` files weigh more than
  its scripts plus its JSON data (gzip) is a build warning.
- **`data-sn-preload`** (build/preload.ts, rt/preload.ts): on a page with a first-render script, each chunk is an inert
  `<link data-sn-late href>` (vite.ts `withPreloads` asks `NextBackend.preloadTag`), and the script calls `preload()`,
  which replaces each with `<link rel=modulepreload crossorigin fetchpriority=low>` at `load` (at once if loaded). The
  chunks are the app build's (main's lazy stub in the app's own modules) or the first-render scripts' lazy chunks (1.18,
  by the specifier each is imported with: the package or a subpath, `NextBackend.lazyFiles`). A
  page with no script keeps main's head links. When the split (1.12) lands, `preload()` belongs in the rest module.

## render() on the next back end (`src/testing/next.ts`, task 1.9)

- The page is compiled as render() compiles it (dev build by default) and generated with `format: 'function'`; the test's
  helpers, namespaces and action functions are modules of their own (`sinter-test:…` specifiers), rt modules by their
  specifiers. A dev build has the dev module (below, "Dev module"); `render(html, { dev: false })` a production page.
- render()'s `Env` is set with `setEnv`; main's `configure()` options are carried over at each render (`R.mw` = the
  app's middleware then `mockRequests`, `R.origins`, `cfg.onError`, `cfg.confirm`, `L.get` from main's locale source,
  `schemes`). `page(…, { root: document, wire: 'now' | 'late', err })`; after the wire pass the rows list.ts painted are
  wired at once (`pg.l` run, then 0): both passes have run when render() returns, unless `wire: 'late'`.
- The adapter (`NextApp`) gives render() and the tests what they use of main's `App`: `isDirty` (`pg.q`), `flush()`,
  `req.inflight` (this page's sends, a wrap first on `R.wrap`), `busy` (action functions running), `mark(path)` (a fixed
  path, `$s<sid>.**` for `state(el).update()`), `destroy()`, `page`, `env` (env.ts's overrides), `resource(name)`
  (api.ts `instance(document)`), `afterFlush` (after render()'s own flushes only), `scope(el)`, `wire()`, `warn` (the
  dev module's `Page.dv.w`: a test may replace it, as main's `app.warn`). A path the page does not have marks node -1.
  What the dev module reported with its place (rt/dev.ts `told`) is not reported again as a plain error.
  The generated code runs in strict mode, as a module does (a write into a frozen resource item throws).
- A page that needs what the generator does not generate yet fails the render with `NotGenerated`, never renders
  without it, unless the test lets it run without it (`todo: 'skip'`).

## Dev module (phase 2: rt/dev.ts, gen/dev.ts; main's src/dev.ts)

A page compiled with `dev` (`CompiledParts.features` has `dev`: render()'s default, the dev server) imports rt/dev.ts;
a production page has none of it, and the runtime's hooks for it go from a build to the byte (the RealWorld and weather
builds are identical with and without them).
- **The flag.** Each runtime module that calls a hook has its own `const DEV = typeof __SN_DEV__ == 'undefined' ||
  __SN_DEV__` (not an export: one would move the build's bridge keys, `s<module>_<export>`); the build's transform
  writes `__SN_DEV__` false (build/plugin.ts, as `__SN_DRAW__`), and the minifier drops what it guards. Unbundled
  (render(), the dev server) the hooks are in, and inert without `Page.dv`.
- **The hooks** (`Page.dv`, `DevHooks`, set by `dev(pg)`): `b(q)` as each round of a flush starts (after the wire pass,
  with its marks), `a()` as it ends (core.ts; main's `beforeFlush` / `afterFlush` at each pass: a handler run in the
  middle of a round, an island's event from a prop's write, marks for the next round, which checks its writes); `w(code, …args)`, main's `app.warn` (dom.ts: a root id twice, 1, a refused URL, 7, a
  refused style value, 8; fns.ts `run()` with no target: 20; url-write.ts a history call the browser refused, 26, in
  place of `pg.err`, an object written to `$url`, 27; fail.ts a failure nothing handled, 16, on the page whose root holds
  the target, of the pages with resources; res-write.ts and nested.ts: 21, what one write-through applied, a
  `console.debug` trace on each application and never a warning, as main's: `trace(pg, m, url)` collects
  `<resource>: merge[ .<path>] | upsert | upsert body+key | refresh | remove`, nested items their own line,
  `merge <fields>[ .<path>] | remove nested`); `d(key)` (list.ts, a key a run gave already: 11; a list of primitives
  without a key is keyed by value and occurrence and says nothing).
- **What the generator writes** (gen/dev.ts): `dev(pg)` first in the mount and `end(pg)` last (the wire pass's `end`
  ends the mount's render: warning 38's counts, the write checks' first look); every function a binding, model setter,
  handler, action's `then` / `catch`, resource's `then` or URL runs gets a function index per place (identical code
  shares one in the compiler's table) and is written as `x(f, code, kind, tag, place)`: a throw is reported with its
  place in the markup (`Binding.at`, `ActionDef.at`, `ResourceDef.at`; codes 6, 9, 24, 17) and thrown on, so the runtime
  handles it as in production. A handler's place is noted for "What ran" (36, 37). The compiler's dev calls go to
  rt/dev.ts: `$.$hv(…)` → `hv(…)` (38: counted in the wire pass and in flushes, not in the paint pass, which the wire
  pass evaluates again, nor in handlers), `$.$hc(…)` → `hc(…)` (37), `$.$f.$snw` → `S.w` (`<sn-component use>`'s
  values). The analyses read the functions as a production build has them. `state()` is rt/dev.ts's (it notes the live
  states), and each resource's first extension is `res` (items frozen, as main's `prep`; 13, 14 from the response; 19
  when the data is over the page-load cache's limit). The path table is written whole (`n`, the segments' names). A
  static page still gets a module (the warnings at mount: 22, 25).
- **The write checks**: as main's (warning 36 against the marks of the flush, `covers`; 15 for a state no mark is in;
  both quiet after a 37), over the states `state()` noted, keyed by state object.
- The messages, the sink (`Symbol.for('sinter.warnings')`), the snapshots and `REPEATS` are src/shared/dev.ts, main's
  dev module's too.
- Not ported (no feature on next yet, or another's): 2 and 31 (a missing root, an anchor without its end), 4 (res-embed.ts
  warns 5 itself), 18 (streams), 28/29/33 (streams), 23 (retry policies), 30 (`page(…,
  'last')`), 32 (the early script's resend), 35 (`<html lang>` formatting), 39 (compute placeholders).

## Draw pass (D-draw: gen/emit-draw.ts writes it, dom.ts / if.ts / list.ts / events.ts adopt it, the build delivers it)

A page may get a **draw module** (`GeneratedPage.draw`): straight-line code, generated from the same plan and the same
template HTML as the paint pass, that draws the paint pass's DOM before the runtime is loaded. The build bundles it
into one classic script (IIFE; it may import the app's helpers and the pure rt functions the paint pass writes with: dom.ts's writers, url.ts, helpers; never core.ts or a stateful module), `<script async
src>` after the head file and the CSS branches' rules (12), before the stylesheets; no inline script beside it, and
no build CSP `<meta>` by default ("CSP" above). The runtime's paint pass then **adopts** what it drew instead of making it again. The rules below
are the whole interface; nothing else of the draw module is seen by the runtime.

1. **When it draws.** Top level (it runs as soon as it arrives, usually before the stylesheets): preparation only
   (templates parsed, `Intl.Collator`s made) and the early-event listener (6). The drawing itself once
   `document.readyState != 'loading'`: at once if so, else at `readystatechange` (a `requestAnimationFrame` loop as a
   fallback), once. It is never postponed (user decision 2026-12-17): a frame painted before the drawing shows the
   HTML's static frame (dynamic roots are empty anchors), then the drawing moves what follows them and the content
   comes later. draw-fix postponed it a frame when every stylesheet was in (claimed Caley settings FCP −92 ms; the
   draw-final gate measured −20 with the postponement and −12 without it, cold h1, 7 runs: no gain) and that caused
   RealWorld home's repeat visit CLS 0.769 (the sidebar moved when the feed was drawn), Caley search's repeat and
   returning visits' content +26..+56 ms; without it, cold unchanged, those cells pass. Its cost: Caley's settings'
   repeat visit, where main paints its shell first, FCP +20..+36 ms against main (draw-paint gate, 11 runs; with the
   postponement −36), its content −76..−131 (with it −62). **`blocking="render"`** (draw-paint, removed with
   draw-head's head file, 12, and the cleanup of 2026-12-18) was set when the first frame depended on a stored token
   (a sign-in guard, or a resource drawn whose request sends the token): the HTML's static frame was then right for
   no visitor. Since the head file decides the CSS branches and the guard before the first paint, it is. Without it, over HTTP/2 the stylesheets
   come with the draw file and the static frame painted before the draw ran: RealWorld's home shifted when its navbar's
   links and banner were drawn (CLS 0.043 signed out, 0.234 signed in, profile 0.020 signed in) and its editor showed
   before the sign-in redirect on repeat visits (5 of 7). Only then: on a page with no token, the static frame paints
   without the draw file when the stylesheets come first (Caley's settings over HTTP/1.1, the draw file behind six
   stylesheets: FCP +96 ms against main with the attribute). Measured instead (draw-paint gate, 7 runs): the draw file
   as a parser-blocking `<script src>` before the stylesheets (FCP +164..+192 ms on every RealWorld page, +156 on
   Caley's settings: the build's CSP `<meta>`, then on every page, stopped the preload scanner; draw-head measured it
   without the `<meta>`: FCP −8..−20 vs the async script, "CSP" above); the signed-out navbar and banner in the static HTML,
   replaced when the state differs (signed in CLS 0.149). The attribute is Chrome's (Safari and Firefox paint the
   static frame first, as before). A drawing
   that has not run when the runtime starts never runs: the runtime's first `root()` sets `sn$q` to 0, with a queue or
   without (4), and the draw tests it (on a repeat visit the first-render file, cached, can run before the drawing:
   drawn then, the drawing went into a page the runtime had rendered and was not adopted, and the early responses'
   redraw (11) removed the page's content: RealWorld's article showed no article on repeat visits, Caley's tasks its
   task lists twice). Never test `document.body`: an async script can run while the body is half parsed. It reads the page's embedded data (`script[data-sn="<id>"]`),
   `location`, storage: the inputs the paint pass reads synchronously, and nothing the paint pass would wait for.
2. **What it draws: exactly the paint pass's DOM, or less.** Every node it adds is a node of a template instance the
   paint pass would make (a root anchor's branch, an `if` / `else` / choice branch, a list row, at any depth), with
   the template's HTML as `T[t]` has it, inserted where the paint pass's `put` would insert it (before the anchor's end
   comment, rows in item order). Values (text, attributes, classes, styles, `hidden`) are written as the paint pass's
   writers write them, on template nodes and on the page's own nodes (`data-sn` roots). It draws nothing the paint
   pass would not render synchronously (a branch waiting for a resource not embedded or early-read (11), a promise, the rest module's
   templates, a closed dialog's content). In a build (12) the page keeps its CSS-branch variants (§3.2) and
   held placeholders: the drawing first removes the variants (`[data-sn-v]:not([data-sn-h])`, the mount's `unvary()`),
   and after the roots each held placeholder whose anchor's condition holds or whose resources are not loading (the
   mount's `hold()`, tested at once; a drawing again tests again). A branch a
   resource's page-load cache entry would show is not drawn when it holds a component's script (`cmpGated`, as in 11:
   the draw leaves the script's element empty, so what follows would move when the runtime fills it; gen/index.ts
   `drawIR`). A resource with `then` is drawn without its embedded data (p4-drawcov, 2026-12-19): the runtime runs
   `then` on it at mount, which the draw does not run, so the draw paints it loading and the runtime's paint pass
   corrects it (4, 5; draw-adopt.test.ts); a cache entry under `then` is drawn as any (exec.ts runs no `then` for data
   a cache showed: the paint pass shows the same). A `for` resource (res-each.ts) is drawn as the runtime has it before
   its sources answer: loading while an item of its list has a URL (the requests are the runtime's: the draw sends
   none, and the early script requests no `for` resource), else loaded once its list's resource is, never from the
   cache (res-cache.ts finds no entry for it). A POST resource is drawn loading, as a GET (never skipped signed out:
   no token test); keyset pages before their first page; a `file:` resource's constant, never loading. DP-A's
   equality test: drawn DOM == paint-pass DOM for every fixture page and state.
3. **The queue.** `self.sn$q`: a flat array, three entries per template instance it made, in the order it made them:
   `t, first, last` (`t` the template id, the index in `T`; `first` / `last` the instance's first and last top-level
   node, the same node for a one-node template). `last` is the last node once its values are written, as list.ts
   records a row it makes (`top.lastChild` after the make function): a text binding at the end replaces the template's
   empty placeholder comment with its text, so the text node, not the comment (an adopted row's end; the comment would
   make a removal of the row remove every node after it). A template with no nodes makes no instance (the draw puts
   nothing; the paint pass's own rows). Push before or after inserting, but before the runtime runs (i.e. by
   the end of the draw). A drawing again (11) removes every instance the queue holds and makes a new queue: `sn$q` is
   always the drawn DOM's instances in the paint pass's clone order for the state drawn.
4. **Adoption (runtime).** At the page's first `root()` the runtime takes `sn$q` (and sets it to 0). The paint pass's
   `clone(t)`, at its k-th call for template `t`, returns the k-th recorded instance of `t` (in place, already
   filled) instead of a new clone: so per template, the draw makes instances in the order the paint pass clones them
   (document order, depth first: a row, then what its make function clones, then the next row). `put` leaves an
   adopted instance where it is (moved only when it is under another parent than the anchor's end). A list row
   adopted gets `last` as its last node. `if` / choice anchors do not clear the drawn nodes between their comments
   before adopting. Writers compare, so nothing drawn right is written again; something drawn differently is
   corrected by the paint pass's writes (a wrong value costs a write, not a re-render).
5. **Not adopted.** At the end of the paint pass (`page()`, before it returns: the same task, no frame in between),
   every recorded instance the paint pass did not adopt is removed (`first` to `last`). Drawn values on the page's own
   nodes need nothing: the paint pass writes them again where they differ.
6. **Early events.** The draw module registers, at its top level, `document.addEventListener('click', E.f, true)`
   with `E = self.sn$e = []` and `E.f = (e) => E.push(e)` (more types the same way, the page's `ev` ones only); on a
   page with model bindings, `E.f` also marks the target of an `input` or `change` event (`snt = 1`): model.ts does
   not write to a marked control until `read()` takes its value at the event's replay (what the visitor typed before
   the runtime stays), and keeps the control's value with the event (`snv`; split.ts does the same for the events it
   queues before the rest module): the model's replay reads each event's value, not the control's at the replay
   (typed, Enter, typed again: each value in turn; handlers.ts passes it to model.ts `read`). On a page with a
   `submit` binding, `E.f` holds a form sent inside an element the build marked `data-sn-s` (gen/index.ts
   `markSubmits`: each element with a `submit` binding, an action's form or a `data-sn-on-submit`, in the page or a
   template; only in a build with a draw module): `preventDefault()`, the queued event's replay runs its handlers or
   action. Not held, a form with an action would go natively, a GET of the page with its fields, a password too, in
   the URL. Any other form is sent natively, and nothing else is prevented: a native link or control works as without
   script. events.ts `listen()` removes `E.f` (for
   `click` and the page's types), sets `sn$e` to 0, and in a microtask (after `split()`) passes each queued event to
   the page's root listener: an event on an element with handlers is queued for the rest module and replayed
   (split.ts), as an event between the passes is today.
7. **Loading the rest.** The draw script's loader of the page's first-render script (a file; in a generated module
   its own start, emit-draw.ts `selfStart`, -35 B gzip per page; a module the build did not generate gets plugin.ts
   `drawLoader` appended): a clone of the page's `<template id="sn-f">` script (`FIRST_MARK`; `document.importNode`,
   no script URL from a string: Trusted Types; a script the parser makes in a template runs once a clone is inserted,
   and no preload scanner requests it), inserted (async: low priority) as soon as the document is parsed, in the task
   that sees it (`readystatechange`, or at once when the draw script runs later): then `sn-f` and every template the
   first render clones are in. Before the drawing when both happen in that task; a drawing started earlier, at
   `<template id="sn-d">` (9), does not insert it. A script inserted before the page's `load` holds `load` back until
   it ran, so the app's code (first render, its requests, the rest module it requests) runs before `load`, as main's
   page module did (RealWorld's e2e reads the app's debug hook right after a reload; tools take `load` as ready).
   Inserted a frame later (`requestAnimationFrame`, before), `load` fired 25-56 ms before the request; nothing with
   `sn$si`. Nothing either on a page a server ended with its error text (`<body data-sn-failed>`, server.ts
   `errorTail`, sinter-axum: the head up to its first placeholder, then that body): once parsed, no `sn-f` means the
   body is not the page's, and the draw script neither loads nor draws (`done` 3; `drawLoader`: no insert), as main's
   `parsed()` never resolved there. The first-render file runs nowhere else on such a page (it is the end of the
   page's own body, or `sn-f`'s); +6..9 B gzip per draw file (RealWorld; an attribute test was +20..22).
   Preloaded with the stylesheets only when the page's first frame waits for data the draw cannot draw (a resource
   not embedded: `<link rel="preload" as="script">` after the stylesheets, html.ts `withScripts`): the content needs the
   runtime, and a request after the first paint cost RealWorld's article +200 ms of shown (its profile, whose
   articles the inline script's cap then left to the page: LCP +52 ms vs main without it, FCP +44 with it); a page
   the draw shows whole is not preloaded, nor one whose waiting data the HTML requests (`<link rel="preload"
   as="fetch">`: RealWorld's home, its tags; build/plugin.ts `waitsForData`): any preload, `fetchpriority=low` too,
   slows the stylesheets (Chrome does not hold a preload back for them; Caley's contacts +72 ms FCP, RealWorld's
   home +24..64). **Beside the draw** (p4-autodraw, 2026-12-20): a page whose first frame waits only for data the
   HTML requests (`waitsForData` with the early responses drawn but not the `<link rel="preload" as="fetch">`s;
   plugin.ts `beside`), which the first-render file renders, gets `<link rel="preload" as="script"
   fetchpriority="low">` of it where its templates begin (before `<template id="sn-f">` without any; html.ts
   `lowPreload`, as a page without a draw module has): the file is in flight with the draw, inserted as before.
   RealWorld's home: 98% text −121 ms (7/7 paired runs; FCP/LCP/shown within noise), against firstPaint: false's −150
   with shown +72. The same preload on every draw page cost Caley's contacts, which the draw shows whole, FCP +48 /
   shown +60 (1/7 better): not there. The first-render script
   requests the rest module as today (split.ts); a preload of the rest beside the first-render file slowed both
   (measured). A page whose draw would show none of its content has no draw module (14).
8. **Cost for pages without one.** The adoption code is compiled out of a page whose bundle has no draw module (the
   nested build defines `__SN_DRAW__` false). Unbundled (render(), dev) it is in, and inert without `sn$q`.
9. **`T` reuse.** The draw module sets `self.sn$T` at its top level: a sparse array, 1 for each template it draws
   (its HTML the page's `<template id="sn-t-N">`, "Templates") by template id (the page's `T` indices), holes elsewhere; `GeneratedPage.drawT` lists those
   ids. A build generates the first module with `GenOpts.shareT`: its `T` has holes at `drawT`'s ids (and at the rest
   module's, as before), and `page()` fills each hole from `sn$T` (`T[i] ??= sn$T[i]`) before the paint pass (in the
   `DRAW` code: compiled out of pages without a draw module, whose `T` is whole and whose bytes are unchanged). The
   first-render file is only ever requested by the draw script's loader, which the build appends to the end of the
   draw script: if the draw script's top level did not run to its end, there is no first-render script, so `sn$T` is
   always there when `page()` needs it. (gen/draw-adopt.test.ts: every covered fixture drawn, then mounted with the
   shared `T`, equals the page mounted alone.)
10. **Caps (HARD, caps.ts).** A page's draw script ≤ its cap (`CAPS.draw`, `drawCap`: gzip -9; its early code is
   the head file's, under `CAPS.early`, 12), and no first-render script in the HTML beside it; over the cap, or with
   one, `caps --check` fails. The caps are a
   ratchet per app and page (user decision 2026-12-17, replacing the flat 4096 B cap): each page's draw script as it
   was when they were set, rounded up to the next 128 B like the first-render caps, so a page cannot grow; a cap is
   lowered when its page shrinks and never raised without the user; an unlisted page's is 4096 B (`default`). A page
   is allowed over 4096 B only with gate evidence that it beats main (6435864e); today RealWorld home (index, 5286 B,
   cap 5376; 5217 B, cap 5248 since the drawing is never postponed, 1) and profile (5180 B, cap 5248; 5108 B, cap 5120). Their evidence, the draw-final gate (2026-12-17, against main, thr
   profile, 7-11 runs, FCP / LCP / content shown): home cold h1 +4 / −232 / −230, cold h2 −40 / −156 / −170, repeat
   −12 / +24 / +23, returning −52 / −4 / −7; profile cold h1 −20 / −208 / −221, cold h2 −4 / −160 / −169, repeat
   −32 / −12 / −7, returning −44 / −16 / −16; navigation article → profile −57. Its layout shifts (cold h2 0.043,
   repeat 0.769: the HTML's static frame painted before the drawing) are gone with 1's no postponement and
   `blocking="render"`; the draw-paint gate (2026-12-17, 11 runs, same profile; CLS = main's): home cold h1 −8 / −212 /
   −221, cold h2 −20 / −200 / −208, signed in cold h2 −4 / −180 / −188, repeat +8 / −28 / −45; profile cold h1
   ±0 / −200 / −206, cold h2 +8 / −152 / −165, signed in cold h2 +12 / −168 / −173. Caley (outside the repository's caps check) has pages over 4096 B
   as well (settings, search, tasks, mail view); its gate cells are the evidence for its pages. Its limits, at the
   sizes measured when p4-drawcov gave mail, calendar and the start page draw files (2026-12-19, gzip -9; user
   decision: accepted, kept here because `caps --check` builds only this repository's apps, so a `CAPS.draw.caley`
   entry would never be checked): mail 16649 (/de/ 16942: every template the page may show, nothing decided at build;
   a smaller mail draw is on the backlog), mail view 10179, tasks 8480, calendar 7099, search 4369, contacts and
   settings 3583, start page 966. A Caley page's draw file is not to grow past these without the user. `caps --report` prints
   each page's draw bytes, its cap and its bytes before first paint.
11. **The early requests' responses** (handover.ts's map, "The early script: the head file", 12). On a page whose draw module
   draws a resource the head script requests, the module's top level reads, for each entry of the map, a 2xx JSON
   response's body from a `clone()` as it arrives (the response itself is never read: it stays the runtime's) and
   leaves it on the entry as `b` (a failure, another status or type, an abort: no `b`). The drawing takes a resource's
   `b` (by the absolute URL its resource code computes) as res.ts stores a response (select, key, order, total, pager
   meta; loaded), so the first drawing draws every response that came before the document was parsed. A body that
   comes after the drawing draws the page again (3: what was drawn removed, then the drawing, a new queue), unless
   the runtime has taken the queue (`sn$q` is not that drawing's array, `!==`: a drawing that queued nothing has `[]`,
   which `==` the runtime's 0; the runtime renders it) or a visitor's events
   are queued (`sn$e` not empty: their targets stay; the runtime renders it). Not drawn: a resource with `then`, and
   one whose data picks a template holding a component's script (emit-draw.ts `cmpGated`: the script fills its
   element after the runtime's paint, so what follows it would move): their branches are the runtime's.
   Without a response, next-page data (`sn:p:`, prefetch.ts, under 30 s old; res-ahead.ts takes it at mount) is drawn
   as the runtime shows it (after the cache entry; loading; not a pager's nor a `cmpGated` one's) and left in place.
   **Runtime side** (compiled out without a draw module, `DRAW`). A load's start (res.ts `go`) asks handover.ts's `R.ed(url)`: an entry of that URL with a `b` is
   stored at once, as a load that worked (the paint pass renders, and adopts, what the draw drew; `$meta.loading`
   stays false), and the load still sends its request: it takes the entry in `R.inner` as before (signature checked,
   one request per URL), which marks the entry taken (`u`); a response taken so is not stored again. On a mismatch the
   early request is aborted and the page's own response, when it comes, replaces the data (a wrong declaration costs
   a second request and a correction, as without a draw). gen/draw-handover.test.ts: drawn after each response ==
   the paint pass with the same responses loaded; then mounted: the same at once, every drawn node kept, no request
   sent again.

12. **The head file (draw-head, 2026-12-17; every page since the cleanup of 2026-12-18).** The early code ("The early
   script": the CSS branches' facts on `<html>` first, then the sign-in guard, the requests, the handover map) is a
   head file, a classic `<script src>` where main's head scripts went, before the stylesheets, which the parser waits
   for (as main's head scripts). One file for every page of the build, `app-head-<hash>.js` (each page's code a
   function, picked by the script element's `data-sn-head`; the same code once), so the browser has it cached on
   every later page: a file per page cost a round trip on each cross-page load (draw-head gate, 11 runs, throttled
   h1: RealWorld home → login shown 393 ms per page, 247 shared, main 618; editor signed out → login shown 722 / 586,
   main 805; RealWorld's file: 1101 B gzip for seven pages, a page's own 311..735). Then the CSS branches' rules in a
   `<style>` (no stylesheet file: on a page without a paint stylesheet that is one more render-blocking request; in
   the paint stylesheet, or a file of their own, where the page's CSP refuses a `<style>`: "CSP"); then the draw
   script, `async`, never `blocking="render"`, or on a page without a draw module the first-render script, `async`
   at the end of `<body>` ("The build"). The HTML with its branches is the right first frame for every visitor
   (signed in or out, any browser) without the draw, which draws the rest when it comes. Possible since the build
   adds no CSP `<meta>` ("CSP"): with it Chrome's preload scanner does not run, and a parser-blocking script before
   the stylesheets cost FCP +164..+192 ms. The draw module knows what the file did (`DrawIn.pre`: its guard only
   reads `self.sn$si`, a resource after an unconditional guard needs no token test, the handover map read with
   `?.`, as the file may be absent). Caps: the head file has its own ratchet (`CAPS.early`, gzip -9), and is not
   counted as one of the page's script files.

   **What it replaced** (removed 2026-12-18 with the switches `SINTER_NEXT_DRAW`, `SINTER_NEXT_HEAD`,
   `SINTER_NEXT_RENDER` and `sinter({ next: { render } })`): an inline early script at the head mark under an 800 B
   cap (requests over it left to the page), the first-render code inline at the end of `<body>` (or a `'file'`
   mode), and before the head file the draw module's first statement as the early code. No inline script means no
   script hash to keep in step with a server's policy and no build `<meta>`; a page without a draw module (RealWorld
   under the former `firstPaint: false`, examples/weather) costs the first-render file's round trip where the inline code had
   none. In `function` format (render(), the tests) the early code is `EarlyHead.script` as before
   (gen/inline.test.ts).
13. **Components' early renderers (p4-renderers, 2026-12-19; main's `<name>.early.ts`, docs/components.md#early-renderers).**
   A component with a script and an early renderer beside it (a default export; compiler `CompiledParts.scripts[].early`)
   is rendered by the draw where the draw draws a use of it: the use's `cmp` binding becomes, in the draw module only,
   its props alone (`($) => ({ … })`, the class left out) and `cr(root, renderer, props, loading)` (emit-draw.ts) runs
   the renderer on the root with them, as main's early file (`cr`, early.ts) did: a renderer that returns `false` or
   throws (reported in a timeout) leaves the root to the script; while a resource the props read is loading (not
   embedded, not from the cache or an early response: main's early script did not know it either) it is not run.
   Where the first frame knows such a resource is loading (`firstFrame`'s `waits`: its URL known at build time, no
   token or pager), the use is left to the runtime at build time: no `cr`, the renderer not bundled (2026-12-20; no
   page of RealWorld, with or without `SINTER_EMBED`, Caley or weather changed: each build byte-identical).
   In a branch or row the draw draws, `cr` runs on the clone before it is inserted: the root is not connected (a use
   that is the template's top node has no parent; checked 2026-12-21), as docs/components.md says.
   One that filled the root sets `snE = 1` on it (a drawing again, 11, sets it again from 0). **Runtime side**
   (components.ts): the instance made on that root has `early` true and the mark goes; its script keeps what is there
   (md-view: `connected()` builds nothing). A script that loads lazily: a prop another value (`Object.is`) before it
   loads drops the mark (main's rule), but the wire pass's first evaluation, which evaluates again what the paint pass
   had (a let's object anew), does not. The module is imported only by a page whose draw draws a use (`GeneratedPage
   .drawR`), and the adoption is compiled out of the first-render script of every other page (`__SN_ER__`,
   build/plugin.ts): a page without renderers has the files it had, to the byte. `cmpGated` (2, 11) still keeps a
   branch holding a component's script out of the cache's and early responses' drawings, renderer or not (drawing it
   would bundle the renderer, and what it imports, into that page's draw for those visits: RealWorld's article
   +23.3 kB gzip on every visit, over its cap). Bytes (RealWorld, `SINTER_EMBED`, gzip -9): article draw 4159 ->
   27478 (md.parse with markdown-it and its full entity table, user decision; and `md-view.early.ts`), first-render
   37136 -> 37174; every other file the same. The separate-chunk variant (the renderer in a chunk the draw requests)
   was rejected: the chunk could come after the drawing (a race), the root then filled late.

14. **No draw where it would show nothing (p4-autodraw, 2026-12-20; replaces `sinter({ firstPaint: false })`, which
   is main's only: on next it is an error, vite.ts).** emit-draw.ts `bare` (`Draw.bare`, `GeneratedPage.drawBare`): the
   first frame draws no template, runs no component's early renderer (13), has no held placeholder, and every value it
   writes into the roots (outside a closed `<dialog>`; not one the build wrote, `Binding.pw`) is a field's value
   (`model`: the weather example's saved city), an attribute nothing paints (`aria-*`, `role`, `title`, `tabindex`) or
   one that reads a resource's loading status (`$meta`: the loading state the HTML shows), and reads no data the draw
   has: a resource's that is embedded, cached, requested early (11) or a `for` resource's, `$url`, a folded value
   (`$.$d`) or the server's results (`$.$q`). Any other value (a text from state through a helper: the messages
   fixtures) is content. What is left the first render writes a frame later. The build then
   generates the page without a draw (plugin.ts, as for a page the emitter does not cover): its first-render file
   async at the end of the body, preloaded (low) where its templates begin (html.ts `withRender`); reserved space and
   the head file as before; early events before the runtime are not replayed (6 is the draw's). Measured (gate quick,
   thr.cold.h1.mock, 7 runs, paired vs the draw): the weather example's home shown −156 (7/7; −38 vs main, which the
   draw lost by +109), Caley's mail view (its 0.6 kB draw drew nothing: `data-sn-early="off"` on its reader) FCP −144
   / shown −93 (7/7); every other measured page keeps its draw (RealWorld's, Caley's mail and contacts: their files
   unchanged). Bytes: the draw script (weather 2.1 kB gzip, mail view 0.6) and 0.3 kB of adoption code in the
   first-render file. SN551 still reports a draw left bare by `data-sn-early="off"` alone.

15. **Persisted facts (p5-mailcls, 2026-12-20; §3.2 "Persisted facts").** The module's top level, after its functions and
   before the early-event listener, sets those facts on `<html>` (preparation: `<html>` only, no body access; each fact
   in its own `try`): `$url` read as the drawing reads it, each state the condition needs made as `PK` makes it (`PR` and
   `PK` are module-level on such a page), the compiled condition called with the drawing's own function. On a repeat
   visit the cached draw file runs before a frame of the half-parsed body can paint (that frame showed the anchor empty,
   then the drawing moved what follows: Caley's mail, the search field over the remembered view, CLS 0.046 in about half
   of the repeat visits over HTTP/1.1); the frame now shows the variant, and the drawing puts the same template in its
   place. A draw file that comes after a painted frame (not cached) sets the fact as it draws: one shift, as before
   (measured: the draw file held 600 ms, 0.0457 on both). The drawing ends in the DOM it draws without the variant, and
   the first module adopts it (test/next/gen/persisted-facts.test.ts: stored state and `$url` each deciding either way,
   nothing stored). Bytes on such a page: the variant's HTML and the module's top-level code (Caley mail: HTML +243 B,
   draw +145 B gzip; tasks +166 / +109); none elsewhere (RealWorld has no persisted state: identical).

### The draw module's templates (gen/emit-draw.ts `firstFrame`; implements point 9's draw side)

- The draw module holds only the first frame's templates (gen/emit-draw.ts `firstFrame`): from the roots through every
  anchor, an `if` / choice / list whose value the initial state decides (only state fields with constant inits: no
  resource, `$url`, token, row value, helper or global; not persisted, not written by a resource's `then` or a persisted
  model) contributes only the template that value picks; any other anchor every template it may render. Anchors and
  bindings inside a `<dialog>` (`NodeDef.dl`) are not drawn (closed at start: the runtime renders them; "or less").
  A component use with `data-sn-early="off"` (and what it holds: `NodeDef.lt`, from the compiler's `lateNodes`, as
  main's early script leaves it out) is not drawn: none of its bindings, and no template one of its anchors renders,
  wherever else that template is rendered (an instance left out would shift the adoption of that template's others,
  "Draw pass" 4).
- `$locale` (p4-drawgaps): the page's language (`DrawIn.lang`) when the app sets no locale source (`GenOpts.appLocale`,
  the compiler's `appLocale`: no `configure({ locale })` in its config or early module) and the page has one: what the
  runtime's `$lang` gives at mount (`$.$locale` set once in the drawing). Otherwise it is not known before the runtime
  (the app's config module is the first-render file's; next runs no early module before the draw): a binding that reads
  it, or with the app's source one that calls a built-in formatter (which reads that source too), is left out as a
  `data-sn-early="off"` use is (its branch's templates too); a state's init or a resource that reads it gives no draw
  module. A source the build does not see (dev warning 35 on main) still differs: the paint pass corrects the text.
- Persisted models (p4-drawgaps, gen/kept.ts): a state a persisted model writes is not known at build (as a persisted
  state), here and in the split's plan (plan.ts), and a state that copies one of its fields (`{ shown: pinned }`) reads it
  so; a model that writes into an object (`mine.open`, a list's element) may write into another state's, copied
  (`{ mine: prefs }`): then no object a state holds is known. The models of the page's roots that write another state
  than their own, or into an object, take their stored values before the rest of the mount (`modelsFirst`: each in its
  states, `state()` keeping their objects on their elements), in the first-render module and in the draw alike: in
  document order a branch before such a model would be painted closed and opened by the wire pass a frame later.
  Interaction-only templates (an edit form behind a state flag, a closed dialog's rows) and the rest module's are not
  in it.
- The server's results (`sinter({ compute })`, p4-drawgaps): a draw whose code calls a helper the server runs
  (`$.$q`) runs rt/computed.ts's `computed` over the page's placeholders, as the mount does, with `$.$w` letting the
  call through: a result in the page is the let's value (the same frozen tree the paint pass reads), so what reads it
  is drawn and adopted; a miss calls `$z`, which the draw has not, so what reads the let is left out (the paint pass
  renders it waiting). Only pages with such a call import it into their draw.
- The drawing's time (p4-drawgaps): a draw whose page reads the time it writes (`$now`, `$meta.<name>.loadedAt` other
  than as a test, `!…` / `… ?` / `… &&` / `… == null`, or a `$meta` object whole: emit-draw.ts `readsClock`) sets
  `self.sn$t = Date.now()` once and writes `new Date(self.sn$t)`; the runtime's `now()` (env.ts) gives `self.sn$t`
  until the paint pass ends (dom.ts `drawn()` clears it with `p.dz`), so the resources' `loadedAt` and `$now` of the
  paint pass are the drawing's: nothing is written at the takeover. Later reads take the clock. The build defines
  `__SN_CLOCK__` (env.ts `CLOCK`) for each first-render script, true only when its draw module sets `self.sn$t`, so
  the handover is in no other page's script (unbundled, render() and dev: in, inert without `sn$t`).
- It sets `self.sn$T` at its top level: a sparse array, 1 by the paint pass's template ids (`T`'s indices) for each
  template it draws (in the page's HTML, "Templates"), holes for what it does not hold; `GeneratedPage.drawT` lists the ids it holds. Proposal for the runtime:
  a first-render module built with a draw module writes `T` with holes at `drawT`'s ids, and `page()` fills a hole
  from `self.sn$T` (`T[i] ??= sn$T[i]`) before the paint pass, so no template is shipped twice.
- What the build knows about the first frame, beside constant state: a form's `$error` (compiler/walk.ts: null until
  a send fails, only a handler writes it) is null, so its error branch is not drawn, whatever the rest of the form's
  init reads (an init that throws is `{}` at run time: only a condition null and undefined decide alike is decided);
  a resource whose first load does not depend on the token (below) has a known status.
- What the module reads, specialised at build (the same values as the runtime's code; gen/draw.test.ts): `$url`, only
  the names its code reads, from `location` as url.ts reads them (url.ts's `url()` where code reads `$url` whole or
  passes the scope on); a resource's need of its API's token (signed out: loaded empty), decided from its URL's path
  where the path says (emit-draw.ts `needsToken`; a value's segment where an operation path has a word: the run-time
  test), none after the early code's sign-in guard over the same token with no condition (the draw only runs signed
  in); `date` off the build's tables without the formatters' locale source and cache (helpers.ts `$datesDraw`: a draw
  formats in the page's language); a class by name with the module's own toggle (dom.ts `setClass` for a class named by
  the value); a `value` attribute and one style property with the module's own writers (dom.ts `setAttr`'s property
  and attribute, whose URL check passes any `value`; `setStyle`'s one property, safe.ts `STYLE_BAD` refused; a page
  with a style group uses `setStyle` for both); `memo()` (`@tiaforge-ui/sinter/memo`) calls through, keeping nothing
  (the draw runs once; plugin.ts `DRAW_MEMO`).
- The built-in messages the app's modules call, in every per-page build of a next page (draw, first-render and rest
  scripts; plugin.ts `NextDeps.fold`, vite.ts `nextFold`): each call the text in the page's language (i18n-build.ts
  `inlineTexts`, as main's early scripts; an entry that is not a plain text a call of the namespace's formatter),
  `getLocale()` the page's language (its `<html lang>`), a message referenced without a call a function, or, when one is
  left in the script, built again with references as written and their entries put where messages.ts reads them (a
  next page has no dictionary element for its app modules' messages). Lazy chunks (one build for every page and
  language) are not folded: their calls read the messages module, and each page's first-render file ends with the
  registration of the entries, in its language, that the lazy chunks it and its rest module load call (plugin.ts
  `NextDeps.lazyMessages`, vite.ts `nextLazy`: main's dictionary-file text; a module calling an entry that is not a plain
  text registers the formatter, as in the app's build). Neither Caley nor RealWorld has such a call today. A draw file whose app modules only call messages has no messages module. Caley's draw files (en, gzip -9): contacts
  4580 -> 4151, settings 4855 -> 4606, search 5514 -> 4732, tasks 11330 -> 10014, mail view 12445 -> 12573 (its texts,
  which before were keys). RealWorld's draw files (gzip -9): editor 4292 -> 3650, home 5954 -> 5461, profile 5875 -> 5362, article
  3315 -> 3054, settings 3790 -> 3181, login / register 2939 -> 2720.
- A draw module's bytes (2026-12-17, attribution by kind: scripts/draw-attr.mjs and a per-line pass): its templates,
  expressions and the app's code are most of it; its structure is cheap under gzip (every `try`/`catch` of Caley's
  tasks file: 109 B of 10014; writers as a table read by a loop: at most ~40 B before the loop's own bytes, not
  done). Done: the first-render loader in the module's own frame loop; the resource code's pager paths only for the
  page's pager kinds; templates with shorter attributes (gen/tpl-html.ts `shortHtml`: the same nodes, in every module's
  `T`); a shorter URL check (the same check); no foreign-content set without foreign templates; the roots in one walk.
  Caley (en): contacts 4151 -> 4042, settings 4606 -> 4488, search 4732 -> 4636, tasks 10014 -> 9902, mail view 12573 ->
  12405; RealWorld: home 5463 -> 5286, profile 5363 -> 5180, article 3056 -> 2952, editor 3648 -> 3539.

## UI behaviour (phase 2: options.ts, …)

- `options(pg)` (options.ts, main's src/options.ts): the root `keydown` / `input` / `mousedown` listeners of
  `data-sn-options`, once per page (`pg.op`). The generator emits it at the top of the mount of every page whose HTML
  has the attribute (from the mount on, as main installs it; a page that is otherwise static still gets a module in
  render(); a build ships none for a static page, as main's).
- `same(pg, reads)` (query-links.ts, main's src/query-links.ts with links.ts's click): same-page links and
  `navigate()` to this page with only read parameters changed (`IR.urlReads`), after `writes(pg)` and the handlers;
  the rest module's (a click on such a link before it ran is held: split.ts `hold`). It is the same-page step of the page's navigation chain
  (nav.ts: `ch.s` for a click or a call, `ch.e` for a `navigate` event, which it intercepts). It uses `Loc` hooks:
  `ul.p(u?)` (url-write.ts: `$url` read again, from `u` if given, and marked, as after Back), `ul.f` and `ul.t(REPLACE)`
  (typing.ts: what typing waits to commit, committed now; whether it waits), `ul.at` / `ul.h()` (the URL a same-page
  navigation went to, the page's URL for `$url` writes until the address bar shows it: WebKit may commit later).
- The navigation chain (nav.ts, phase 3; main's links.ts and navigate.ts), the rest module's, made by `same()` or by
  `guards(pg)` (a page with a `data-sn-on-sn-navigate` handler: `IR.ev` has `sn-navigate`; the compiler marks the
  elements `data-sn-navigate`). A navigation goes to every guard first (an `sn-navigate` event, not bubbling, to each
  marked element: `$event` is `{ to, from, kind, trigger }`; one `preventDefault()` refuses it), then to the same-page
  links, then to the swap (swap.ts), else the browser. With the Navigation API (`sourceElement`), its `navigate` event is
  the one source: the page's own listener, or, while the swap runs (`sn$N`), the swap's, which offers it to the page
  first (`self.sn$c.t(e)`: true when refused or taken). Without it, a link's click (bubble phase) and `navigate()` ask
  the chain themselves; Back and Forward are not asked. `navigate()`: a handler's (fns.ts: `pg.nv(url, o, element)`,
  the element its trigger) and app code's (api.ts: `sn$c.n`) are, with the API, the browser's navigation (`info.t` the
  trigger). A navigation whose guards were asked just now (a link to another site, which WebKit fires no event for;
  typing's retry; the swap's own again) is marked `sn$a = [url, time]` and asks none again within a second.
- `focus(pg)` (focus.ts, main's row focus and refocus): sets the page's `fo` hook (core.ts `Page`), which list.ts
  (`pg.fo(a)`: a run, before the document changes; its rows before are `a.snl.r` until the run replaces them) and
  if.ts (`pg.fo(a)`: an if's branch replaced, not a choice's) call with the anchor's start comment; what it decides runs in a microtask (the flush's rendering done). The rest module of
  every page with a list or an if calls it (once per page). On a page with actions, `twins(pg)` after it wraps the
  hook: an if's branch swap also hands an action running on an element with an id in the old branch (act.ts's state
  `sna`, whose `e` is the element it shows on) to the element with that id in the new one.
- `props()` (props.ts, main's `sameProps` / `inside` and its walk with forces 3 and 2): sets core.ts's `C.sp` and
  `C.ag` hooks, once (global). The rest module of every page with a choice or a component used inside itself (a `for`
  whose template's item is `$p<t>`, its `ListDef.pd`: the writes inside a value the list reads) calls it. `C.sp(o, a,
  b, D)`, called by if.ts (a wired choice's same case) and list.ts (a definition's kept row): whether the component
  with owner `o` is kept as it is, its props `b` the same values as `a` (each `Object.is`; the compiler's `$f` / `$a`
  entries compared by their entries) and none of `D` marked in the flush round (`pg.m`, the round's marks, core.ts)
  nor in a deep run around it; it marks `o` a component's (`c`) and deep (`d`) when a write reached inside. `C.ag(o)`
  is dom.ts `again()` in its place: it does not go into a component's owner (the anchor's or list's effect, which
  runs before it in the owner, compares its props) unless deep, an owner the hook marked deep runs everything below
  it, and an owner runs once per outermost call (a row a list's effect ran again is not run again after it). The
  calls of the hooks are compiled out of a page whose modules do not use props.ts (core.ts `PROPS`, the build's
  `__SN_PROPS__`).
- `dlg(n, body, d)` / `dialogs(pg)` (dialog.ts, main's deferral): the generator writes the bindings and model of a
  node with `NodeDef.dl` (not its `on()` mark, not its refs) inside `dlg(node, () => { … }, deps)`. Paint pass: nothing
  while its dialog is closed. Wire pass: the effects `body` makes are wrapped as they are added to the current owner
  (`dlg` puts an owner whose `push` wraps an effect's `f`): while the dialog is closed, or one the current event is
  about to close, an effect waits (kept by dialog.ts) and runs when it opens (`toggle`) or the close did not happen (a
  task later). A node whose dialog is closed when it is wired waits whole, made at the first open or the first change
  of `deps` that finds it open (a list's own effects, under its own owner, wait only for that). `dialogs(pg)` (its
  capture listeners: toggle, click, submit, keydown) comes before `listen()`, so it runs before the handlers.
- Remote images (remote.ts: src/shared/remote.ts, main's, re-exported): a page whose functions call `$ri` (the compiler's
  `$ri.src(v, w, r)` / `$ri.set(v, ws, r)` for a bound `<img src>`, `images.remote`) declares
  `const $ri = remote(config)` in each module that uses it (first, rest, draw: gen/index.ts `imports`).

## Streams (phase 3: sync.ts, gen/emit-sync.ts; main's src/sse.ts)

- **`sync(pg, url, events, heartbeat?)`** per `<sn-sync>`: the rest module's (built whole: the mount's wire pass,
  `if (pg.w)`), after the resources and the handlers, inside the `state()` calls around it (its URL and its events'
  code read `$s<sid>`, as a resource's). `events` are `Ev` records: `n` the name, `r` / `o` the resource and op
  (`upsert`, `merge`, `remove`, `refresh`), `v` the value, `c` `when`, `t` `then`, `w` the paths `then` writes. The
  payload is `$.$p` in a child of the sync's scope; `then` runs through exec.ts `exec` (`$f` with the page's store
  functions: its code joins emit-act.ts's `T`).
- One connection per resolved URL (`pg.sy`), started in a microtask after the first `sync()` (once the page is shown,
  for a prerendered page: its resources are loaded again first). Transport: `cfg.transport(url)` (api.ts, from
  `configure({ transport })`; render() gives its mock streams there), else an EventSource. Main's rules for the
  probe (`cfg.sessionProbe`, through req.ts `raw`, aborted with the page), backoff, heartbeat, `online`, `pagehide` /
  `pageshow`, and the reloads at open (see the module's header). Writes go through items.ts (`upsert`, `merge`,
  `remove`: optimistic layers and `clean` hold).
- Rendering: the changes of a server event wait for the next frame (`pg.f` held while they are applied, then env
  `frame` flushes: a burst renders once); a flush already due takes them; a hidden page flushes in a microtask.
- Refreshes in one task share one load (`r.rq`; fns.ts `refresh()` calls it for a resource a stream feeds); quiet when
  every caller was (`$meta.loading` stays false); an `each` resource (res-each.ts `ez`: its sources, a source's load,
  an item's URL) reloads only the sources the payloads name.
- `$meta.<resource>.live` (`connecting`, `open`, `retrying`): the worst state of the connections feeding it, set by
  sync.ts. `null` (res.ts's initial status; the draw's too, where it reads it) until the rest module ran and `sync()`'s
  microtask set `connecting` (main sets `connecting` as the resource is made): accepted (coordinator, phase 3), so the
  first render's code costs nothing on pages with streams; markup that reads it before then sees `null`, as "not
  connected yet" (checked 2026-12-21 with `split: 'late'`: `null` before `rest()`, `connecting` after).
- App code's listeners: `instance(root).on(name, fn)` (api-on.ts, imported with the app module that calls it) keeps them on the page (`pg.sl`, from the first render on:
  a component script's `connected()`), and calls `pg.sn(name)` (sync.ts: subscribed at once on an open connection);
  every connect subscribes the mapped names, the listened ones and `heartbeat`.
- Dev: warnings 28 (an event that threw), 29 (missing key fields), 33 (an item into a keyless list), 18 through
  `DevHooks.o` (an EventSource stream over HTTP/1.1, shared/dev.ts `protocolOf`).
- Early streams (user decision, phase 3, option d): the page's first module opens each `<sn-sync>` stream whose URL is
  a constant (sync-open.ts `open(url, names)`, called by the generator before `page(…)`), after the first paint (a
  frame, then a task) and before the wire pass, when no `transport` is configured (the config module ran first) and
  the page is not prerendered: an EventSource with credentials, listening to the mapped names and `heartbeat`, its
  events kept in order in `self[Symbol.for('sinter.es')]` (absolute URL -> `{ s, b, n, t, f?, e? }`); closed if
  nothing took it at `pagehide` or after a minute. Nothing is opened for a URL a page's own connection already has
  (sync-open.ts `own`, a count per URL while the page lives: a background tab whose rest module connected before the
  open's frame, or a stream between a drop and its reconnect). sync.ts's first connect to the URL takes it: its state (open;
  failed: `lost`, the probe and backoff), then its events so far in order, then the live ones. Its first open reloads
  (quietly) what loaded before the stream was opened (`t`) and data from the page's HTML (res-embed.ts sets `e`); a
  load in flight as it was opened is not asked again (main's rule, with the stream opened while the loads run). The names
  app code listens to (`instance(root).on('name', …)`, written as a string literal) are kept too, in the same order:
  the build finds them in the module with the call (plugin.ts `writesHook`) and has it call `heard(names)`, which a
  stream opened later listens to as well, and one open already at once; they reach the listeners the page has when it
  takes the stream over (the wire pass's components). A name not seen by the build is subscribed once the page takes
  the stream (dev warning 40 says its earlier events were not kept). At most 1000 events are kept (main's swap
  handover, src/sse-handover.ts): past it the oldest go (`l`), and the first open reloads what the stream feeds,
  not quietly, except a resource loading then (every event that went came before the takeover). Not opened before the
  first paint: on HTTP/1 its connection competes with the page's files (Caley mail, 7 runs: FCP +32 ms; opened after
  the paint it is level with no early stream over 11 runs, HTTP/1 and HTTP/2). Not from the build's head file: on Caley the head file was a new parser-blocking request (no early requests
  there), 50 to 70 ms later on contacts (gate, phase 3). Pages without streams import nothing of it.
- With swaps on, streams are handed over across a swap (see "Swaps").
- The journal and the version check on every reload: res-optimistic.ts `journal`, res-refresh.ts `versions`.

## Swaps (phase 3: rt/swap.ts, gen/index.ts `swap`, build/plugin.ts nav file, html.ts `nav`)

- `sinter({ swap: true })`, builds: each page of the swap list (vite.ts `swapPages`, main's list) gets
  `<template id="sn-n"><script async fetchpriority="low" src="/assets/app-nav-<hash>.js"></script></template>` at the
  end of its body; its rest module (or, built whole, its mount) clones it as its last step (gen `NAV_LOAD`): the build's
  nav file, one classic script per swap list (an origin's), rt/swap.ts with the list. It holds no page runtime and runs
  once per document (`self.sn$N`). A click before it has run is a page load; nothing else waits for it. Dev serves no
  nav file: every navigation is a load there (so no dev-only check of a swap is possible).
- A page with swaps: its first-render module hands its mount to `self.sn$w`: the head file's (it runs the mount and
  keeps its page in `self.sn$p`), or the swap's while it loads the file (it takes the mount for its commit). A page
  without a head file says the head file's itself (`self.sn$w || …`). The head file also keeps its table of page
  functions in `self.sn$H` (its `data-sn-head` index). A page without a draw module also has its first-render
  script as `<template id="sn-f">` (the swap's way to run it).
- The swap (main's swap.ts + swap-run.ts, same rules): the Navigation API's `navigate` event (with `sourceElement`) for a
  same-origin URL of the list; the HTML fetched by `XMLHttpRequest` with `responseType = 'document'` (no HTML parsed from
  a string: Trusted Types hold without a policy; test/vite/trusted-types.test.ts); its first-render script cloned from
  its `sn-f` template (scripts the XHR parser made never run; a template's do once cloned, except in Gecko, which marks
  the XHR parser's template scripts "already started" too, a flag a clone keeps) and run with `sn$w` set (one hook while
  any swap's file loads, which hands each file's mount to the swap that runs it, by `document.currentScript`: a
  navigation started while the one before it waits for its file loads a second file at once; test/vite/swap-live-scripts.test.ts). With an
  absolute base, each page of a swap list has the list's first-render and rest files as `<template id="sn-s">` scripts
  in its head (html.ts `lib`, ~70 B gzip for e2e/permanent's five files), which a swap keeps: the next page's `sn-f` and
  `sn-r` scripts are replaced by clones of those before anything runs them (swap.ts `live`), so every engine runs
  scripts the loaded page's parser made, with no script element from code and no engine told apart; a file the list
  lacks (a newer build's page) is a load. With a relative base each page's list is relative to it, as its other URLs
  (2026-12-20; the relocation of a page that moves rebases them too): `live` takes the script whose URL resolves to the
  next page's file from the page shown (where the first-render file runs, before the commit; `code` checks the next
  page's URL, where the rest file runs, resolves it alike), so from the page loaded the swaps reach the pages at its folder depth and, on a site at its
  origin's root, the shallower ones; a deeper page is a load (as `code` made it before), whose list the swaps then use
  (test/vite/swap-live-relative.test.ts). Before, a relative base had no list and Gecko waited on the next page's own
  clone forever; its
  new stylesheets loaded and held; then one task: `destroy(sn$p)` (the page shown destroyed), head (stylesheets by URL
  or text: the CSS branches' `<style>`; the page's own nodes, swap.ts `owned` as main's: the title, `data-sn` elements,
  anchors with what they rendered (a layout's head slot filled by one page), `sn-t-N` templates, and its data scripts,
  `script[data-sn]`: embedded resources and server results, the next page's in place of the page shown's, whose ids
  are the next page's elements' too: dom.ts `root` binds nothing to an id found twice, and a root not found threw; as old as the next page's HTML,
  up to 30 s after a hover fetch, as on main: a stream handed over reloads what an event changed since), `<html>`/`<body>` attributes, body swapped around the kept elements, the draw
  globals reset (`sn$q`, `sn$e` 0; `sn$si` gone; `sn$T` the `sn-t-N` templates the new
  body has: no draw runs on a swap), `sn$b` (a traversal: res-cache.ts / res-back.ts restore on Back and Forward), the next page's head function (facts, guard, early
  requests), then its mount. `sn-page` on `document` after each swap (and once when the nav file starts).
- A swap that cannot take its page loads it instead (swap.ts `fail`, main's). Before the URL commits (a link, its
  `precommitHandler`), the load starts at once and aborts the swap's navigation, so the swap fails no navigation with
  an error of its own: Firefox reported that error as the page's uncaught error while the page was still there (CI,
  e2e/swap-csp "errors: [\"sinter: loaded instead\"]"; test/vite/swap-load-instead.test.ts). After the URL commits
  (a traversal, or a navigation that cannot be canceled), the handler throws, as main's does, and a reload follows.
- What a load of the next page requests first, a swap requests at once (a swap is not slower than a load; RealWorld
  home → article shown 1076 ms before, a load 747). The nav file's list has, by page, its first-render file (`f`, its
  URL from the base; none for a relative base) and its early requests (`e`: gen/inline.ts `EarlyHead.nav`, the head
  file's requests as `function(L,M)` of the next page's URL and a map: no facts, its sign-in guard only stops it):
  - the navigation's start: `e` (its requests in parallel with the HTML) and a preload of `f`;
  - a link the visitor is about to follow (a pointer resting on it 65 ms, pressed, focused; not on `saveData`): `f`
    preloaded and the HTML fetched ahead (one at a time, used once within 30 s), as the Speculation Rules' `moderate`
    would for a load; a pointer passing over fetches nothing;
  - the early requests' map (`Symbol.for('sinter.er')`, handover.ts) is the swap's before the next page's file runs
    (handover.ts reads it once, as the file runs); at the commit the head function's requests go into it, those the
    start sent taking their place (a request of the same URL, headers and credentials: no second request); without a
    head function (the page shown loaded no head file), the ones sent. What the page did not take is aborted at the
    next swap.
- The page registry api.ts `instance()` reads (res.ts `pages`) is the document's (`self.sn$L`): the next page's app
  code runs as its file loads, before the commit (below), and finds the page shown until then (RealWorld's e2e
  debug interface reads the user there right after the URL changes). The swap reads the page shown's requests from
  `sn$p` (its resources, `rs`).
- **App modules** (phase 4, narrow: build/once.ts, plugin.ts `sinter:next-once`): each page's first-render file
  bundles the app's modules (config, helpers, actions, islands) and its own runtime, so a swap runs them for the page
  it swaps in, when its file loads (before the commit). Main runs each once per document. Here:
  - an app module (not a package's, not sinter's) that exports nothing and whose top level does something (a statement
    other than an import, a declaration or a `configure()` call) runs once per document: its body behind
    `if(!(self.sn$o<k>||!(self.sn$o<k>=1)))`, `k` from its path in the app; nothing imports a value of it. Only when
    no module it imports statically (sinter's own and other once modules aside) keeps state each page has its own copy
    of (a `let`/`var`, a class, a const of an object, a call or `new`; `globalThis.x ??= …` is the document's): the
    once module would act on the first page's copies. The build decides at the chunk (`renderChunk`: the import graph),
    putting the test or `0` in place of a placeholder of the same length (the chunk's map stays right). Such a module
    stays per page, SN549's second form. A `configure()` call in a once module keeps its options on the document
    (`self.sn$c<k>`), and each later copy configures its page's runtime with them (the first page's functions, as main).
  - a module with exports runs per page, as before (its classes, `export let` and state are the page's: the spike that
    shared them broke `instanceof` and live bindings). Its top-level code (statements as above) is SN549, the build's
    and, swaps on, the dev server's (heuristic: never strict).
  - the config module that only configures (Caley's, RealWorld's) is an app module like the others: per page, which
    costs nothing (each page's runtime takes its own `configure()`).
  RealWorld: islands.js once (+15..25 B gzip a page); Caley: launch.ts once, common.ts per page (SN549).
- **Streams across a swap** (main's sse-handover.ts, docs/proposals/stream-handover.md; build flag `__SN_SWAP__`, set per
  page by plugin.ts: pages of an app without swaps carry none of it). The URL decides: an EventSource stream (not a
  configured `transport`'s: a configuration module that only configures runs per page, its factory can not be compared) stays open when the next
  page declares the same resolved URL. One mechanism with the early streams: with swaps, the registry
  (`Symbol.for('sinter.es')`, sync-open.ts `Es`) keeps every open EventSource record, its page's (`f` set) too.
  - The nav file's page table has `y`: each constant stream URL of the page with the names its events map (`0`: a URL
    over state). At the navigation's start (and when the HTML is fetched ahead on intent) the next page's names are
    listened to on the open records (`m.L`, sync-open.ts `add`), and `m.v` is when its data was asked (the start, or the
    HTML fetched ahead); every record notes when each name last reached its page (`z`).
  - The commit sets `m.w` (a token per swap) around `destroy(sn$p)`: sync.ts parks each open record of the page
    (`p`): its events kept again (`f` unset; `b`, at most 1000, the oldest going, `l`), `k` the swap, `c` the
    connection's state (open once, backoff, when it opened, its last quick reconnect), `p` the names listened to then,
    `v` the registry's `v` then. Records parked by a swap before and not taken move to this one.
  - The next page's first module opens nothing for a URL in the registry (sync-open.ts `go`); its first connect
    (sync.ts, the rest module: after `sn-page` and its listeners) takes the parked record as it takes an early one: its
    state (open: at once, `$meta.<r>.live` `open`; failed in the gap: the reconnect rules), then the events held, in
    order, then the live ones. Open, it follows the swap's rule instead of the first-open reload: a resource reloads only
    when an event of a name that feeds it reached the page shown since `v` (`z`), or its name was not listened to then
    (`p`), or an event held for it while it loads (its older response would undo it), or events were dropped (`l`).
    The data the navigation's start requested (gen/inline.ts `EarlyHead.nav`) is not asked again otherwise.
  - The swap closes what the next page does not declare a task after its mount; a parked record nobody took at the
    latest after 10 s (a page whose code did not run); every parked one at `pagehide`. Without a swap, `destroy`
    closes as before. A next page with a stream URL over state (`y` has `0`): the swap does not know its URLs, so what
    it parked stays until the 10 s, not until that page's streams started (accepted, phase 3).
  - A navigation that does not commit (Back, another navigation, a stop): the next page's file ran as the swap
    prepared, and its first module opened its streams (a frame and a task later). The nav file (swap-streams.ts `x`,
    on the navigation's abort, and again when the file it was running is done) closes, a frame and a task later, each
    record nobody took (no `f`, no `k`) opened since that navigation started (`t`), but the URLs the navigation that
    took over declares (`y`): that page's first module finds the record and takes it (one connection). That
    navigation has a URL over state (`y` has `0`): nothing is closed, what it does not take closes after sync-open.ts's
    minute. The page shown's streams (`f`) and the parked ones (`k`) stay.
  - A `<sn-sync>` URL is a literal path from `/` or an `https://` origin (SN207), so the next page's first module,
    resolving it against the page shown's URL as the swap prepares (sync-open.ts `open`), gets the URL its page has.
  - Configured transports (`configure({ transport })`) are not handed over: their connection closes with the page and
    the next page opens its own (accepted, phase 3). Phase 4's once per document is for modules that export nothing and
    do something (app modules, above): a config module that only configures runs per page, so its factory is each
    page's own and cannot be compared.
- **Kept rows and branches** (phase 5, main's swap-run.ts `handOver`; build flag `__SN_KEEP__`, rt/core.ts `KEEP`, set
  per page by plugin.ts: true only on a page of a swap list whose kept element binds, `CompiledParts.keptBound`; every
  other page carries none of it). A kept element's root anchors have the same ids on every page (its name's range,
  `keptBase`); template ids differ per page, so nothing is matched by template. At the commit, after `keepAt`, swap.ts
  `handOver(o)` turns each anchor's state in the kept element into a hand-over on its start comment (`snk`) and drops
  the state (`sni`, `snl`: the page shown's, marked wired): an `if` / choice its side shown + 1 (if.ts `Anchor.k`: 0 the
  `if`'s branch, 1 its `else`, a choice's case; 0 or missing: nothing handed over), a list its rows' `[first, last]` in
  order. No node is removed. The next page's code, at an anchor's first render: a branch of the same side is adopted
  (its make function runs on the nodes there, in the next page's scope; writers compare), another side clears them and
  renders its own; a list adopts the handed rows by position for its first run's rows (`snz` as a drawn row, dom.ts
  `put` leaves them in place), makes the rows past them and removes the handed rows past its items. Nested anchors
  hand over the same way, so what is inside an adopted row or branch is adopted in turn. So focus, selection, scroll
  and media inside a kept element's rows stay (test/vite/swap-kept-nodes.test.ts, e2e/permanent "the same nodes").
  The compiler writes no page constant into a kept element's templates either (prerender.ts `inKeptTpl`: their
  bindings stay, as the kept element's own), or an adopted node would keep the page before's value.
- **Another origin's module scripts** on the next page run after the commit, as main's (swap-run.ts `foreign`, the
  commit's loop after `boot()`): each `script[type=module][src]` of the next page's document (head or body) whose URL
  is of another origin, under a nonce policy only one with the page's nonce; swap.ts `rerun` makes a script element
  with its attributes (the `src` resolved, the nonce copied), in place of the inert one (a head's: appended to the
  head). The module map runs each URL once per document. The swap neither waits for them nor fails with them. The one
  script element made from code (test/next/sinks.test.ts allows it in `rerun` alone): under Trusted Types its `src`
  goes through the default policy; refused (or none), the script is left out with a console warning, the swap goes on
  (main threw there and loaded the page). Same-origin module scripts, classic and inline scripts of the next page do
  not run (main's: the same; its same-origin modules were the app's page modules).
- Gap, kept (decided 2026-12-20): a page with swaps and no head function morphs on a load only if its rest module ran
  by the first paint (see "View transitions"); otherwise the load fades. A head function for it would cost a
  render-blocking request (+224 ms FCP). e2e/permanent's "a swap that loads instead still transitions" checks the fade.

## View transitions (phase 3: rt/transition.ts, swap.ts)

- `data-sn-transition` binds `data-sn-vt` (the compiler's). `transition(pg)` (pages with the `transition` feature; a
  split page's first-render module's, from the mount on, as main's page module: the rest module runs once the page has
  settled, and Back or a link followed before then named nothing, e2e/navigation's Back with a slow API 0 of 4 morphs,
  now 4 of 4; first-render file +~810 B gzip, the rest module ~815 B less; a page with swaps keeps it in its rest
  module, which loads the nav file whose swap names the pair: RealWorld unchanged): on `pageswap` the followed link's row element is named (`leave`: its name stored as `sn:vt`
  with the time), on `pagereveal` the element of the pending name (`arrive`, at most PENDING_MAX old, removed), both
  until the transition finishes; reduced motion names nothing. The page-load transitions get sinter's types
  (`vtTypes`). A swap does the same itself (swap.ts: `leave` before `sn-pageswap`, `morphHeld()` then `arrive` after
  the commit, holding the reveal REVEAL_MAX at most while the pending element is missing and the page has requests out:
  the document's page registry), as the swapped-in page's rest module comes later.
- **A page load's hold** (phase 4, build/hold.ts; main's head hold script): the rest module's `pagereveal` naming comes
  too late on a load (it runs once the page has settled), so on a page that uses `data-sn-transition`, has a draw
  module and a head function already, the build puts a trigger first in its head function (`h()`, the head file's
  `HOLD`, once per file) and the naming at the end of its draw script (`NAME`). With a name pending (`sn:vt`, at most
  PENDING_MAX old; else the trigger reads sessionStorage and returns): the trigger turns the draw script's tag, as the
  parser inserts it, into a deferred `blocking="render"` script (it runs once the document is parsed and draws at
  once, before the first paint) and leaves the entry in `self.sn$vh`; the draw script's end names the element of that
  name on `pagereveal` (`arrive`'s rules: `ident`, the class, removed when the transition finishes) and removes the
  pending name, so the rest module's `arrive` finds none. With a body already there (a swap's commit runs the next
  page's head function) the trigger does nothing. Not held: a page without a draw module (its first-render script is
  at the end of the body, where nothing can hold the paint), a page without a head function (the head file is
  parser-blocking: one more blocking request cost e2e/navigation's list a first visit FCP +224 ms, throttled, CSP
  `<meta>`, 7 runs; such a page, one with no CSS branch over the URL or storage, no sign-in guard and no request
  whose URL only the browser knows, morphs on a load only if its rest module ran by the first paint, as before: the
  naming in its draw script without the hold named nothing, 0 of 9 runs with its files cold, 0 of 7 cached), and every page of a build whose pages all swap (a load between them is a click before the nav
  file has run; RealWorld: nothing changes). Cost (e2e/navigation, throttled 4x CPU, 150/100 ms latency): head file
  +233 B gzip, the item page's draw +263 B; a first visit (nothing pending) unchanged (item FCP 604 -> 572, list
  identical files, 7 runs); a morph navigation list -> item paints later, held for the draw (reveal +180..+194 ms,
  FCP +150..+170, 9 runs, item files cold or cached), and morphs 9/9 (0/9 before).
- The draw draws next-page data (rt/res-ahead.ts's `sn:p:` entry, under 30 s old, left for the runtime to take: the
  runtime shows it at mount), so a held first paint shows the data prefetched on hover (e2e/navigation step 3).
- Not yet: a page with swaps names its element on a page load only once its rest module has run (Back or a link to a
  page off the swap list before then morphs nothing).
