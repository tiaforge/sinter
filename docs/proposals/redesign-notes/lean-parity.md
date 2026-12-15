# The lean back end against the behaviour suite: what fails, and why

Redesign note (2026-12-11), gate 1 of [lean-direct.md](lean-direct.md) §7: the behaviour tests run against the lean back
end (`SINTER_BACKEND=lean`, `src/testing/lean.ts`), and each failure is either fixed or classed as behaviour the lean
back end drops on purpose. This note is the triage: every test in `test/behaviour/*.test.ts` that fails under lean,
with its class.

**Measured**, one vitest process per file, base `32592f0`:

- at the start: **935 of 1,269** passing in 123 files; `run.test.ts` (22 tests) and `reactivity-fuzz.test.ts` (1)
  hung, so 935 of 1,292 in all;
- after the fixes below: **994 of 1,292** (298 failing). Two `sync` backoff tests are timing-sensitive and fail only
  under load (they pass alone, before and after).

## The hangs

Both were lean bugs, and both were infinite chains of microtasks, which no test timeout interrupts:

- `run.test.ts`, "`<sn-resource then>` runs a call": a call resource's identity was `JSON.stringify(args)` read
  inside its effect, so it tracked every field under its arguments. The resource's `then` runs an action whose
  optimistic change writes into the object it passes (`open.is_read`); the failure's rollback wrote it back, which
  changed the identity, reloaded the resource, ran `then`, ran the action, failed, rolled back, and so on. The
  interpreter tracks what the arguments' expression reads, not their insides. Fixed: the JSON is taken untracked.
- `reactivity-fuzz.test.ts`, seeds 7, 14, 17: an island's prop setter fires an event in the middle of the flush;
  the page's handler for it ran inside the prop binding's effect, so the effect tracked what the handler read and
  wrote (`xs[0]`) and ran itself again forever. Fixed: handlers and actions run untracked (and a custom element's
  setter is called untracked).

## Fixed in this pass (files outside the three groups below)

In `src/lean/rt.ts` / `generate.ts` unless noted: the two hangs; the store tracks own-property descriptors (memo()
keys arguments by them, so a memoized helper over an array written in place went stale) and writes on the target,
not through the proxy as receiver (which made a write a tracked read of its own field); a list tracks its items, not
only its length (an in-place `reverse()` did nothing); `run(id)` starts the element's action (no click, `$event`
null, a closed dialog's actions bound first) instead of clicking it; actions' `data-sn-debounce`; key filters as
sinter's (`mod`, `loose`, a field's own keys, letters by `code`); SVG/MathML row templates; a list placeholder's
binding is an effect (it never went); focus moves to the twin with the same id when a branch swaps; props set on a
not-yet-upgraded custom element clone are set again through its class; a text node something replaced is found again;
`false` renders as "false"; `remove(list)` clears it; `ctx.signal` of a called function aborts on `pagehide`; a
text fill after an element in a row (`<i>…</i>{x.t}`) was written into the element; a text field's model waits for
the typing pause before the resource it feeds reloads; a field's `change` writes its model; scopes are made by
definition (a recursive template's item name is an inherited getter, which assignment hit); a handler that throws is
reported, not uncaught. Harness (`src/testing/lean.ts`): a root's state is found by its element's `data-sn` id (all
root states were registered on `document`, so `state(el)` got the last one); the mounted page's `env`.

Files that now pass whole under lean because of these: `run` (all but a dev warning), `reserve` (all but the cache
case), `islands`, `refocus`, `text-nodes`, `roots`, `call`, `typing`, `store-functions`, `anchor-fuzz`, `minify-fuzz`,
`wrapper-fuzz`, `keyless-list` (but its early case), and five `keys` tests.

## Counts

Classes: (a) a real behaviour gap; (b) N/A, the test checks the interpreter's internals (exact comment markers,
symbol marks, dev warnings and dev-only attributes, re-render or evaluation counts, the IR); (c) N/A, the early
script or `firstPaint()`; (d) N/A, client-side swap navigation, prefetch of the next page's data, or `destroy()` as a
swap uses it; (e) a harness gap, something the adapter in `src/testing/lean.ts` lacks.

| class | failing tests |
| --- | ---: |
| (a) behaviour gap | 161 |
| (b) interpreter internals / dev only | 41 |
| (c) early script / first paint | 55 |
| (d) client-side swap / destroy for a swap | 35 |
| (e) harness gap | 6 |
| **total** | **298** |

Class (a) by who fixes it:

| owner | (a) tests |
| --- | ---: |
| core rendering | 32 |
| data | 77 |
| URL/navigation | 38 |
| none of the three (this note's part 2, left open) | 14 |

The 14 class (a) failures outside the groups, left open: `reactivity-fuzz` (5 of 150 seeds: a helper's result that
holds a store proxy, which `structuredClone()` cannot copy: the proxy store leaks into helpers and scripts),
`selection` (an option's `selected` set while its row is built apart), `speculation` (streams connect before a
prerendered page is shown), `priority`, `apis` (POST resources), `reserve` and one `resource-then` (both the page-load
cache, the data group's), the other `resource-then` (`each`), `return` (2), `token` (2), `ws` (2: reconnect through
the probe, `pagehide`).

## Per file

Each failing test: its class, its name (describe blocks first), and why. A group in parentheses owns the file's class
(a) failures.

### alias-event-detail

- b: forced traced, against what the page's code does the dev module's write check fires (warning 36): the claim is what it rests on — dev module's write check (warnings 36/37)

### alias-resource

- b: a write through state that holds a resource's item, or a value made from one a write into the item through a value the build cannot follow throws in a dev build (what is left to the freeze) — dev build freezes resource data

### alias-script-state

- b: a component script's state forced traced (a stand-in that is not the script): the dev module's check fires — dev module's write check (warnings 36/37)

### anchors

- b: the runtime a branch and its else, rows whose content renders nothing — exact comment markers: an empty row is `<!--sn--><!--/sn-->`, the interpreter writes `<!---->`
- b: the runtime a recursive component whose props are the same values again does not render its subtree again; another value does — re-render counts (the tree renders right)
- b: the runtime a tree replaced by a copy of the path to a change: that path renders again, the components beside it whose props are the same do not — re-render counts (the tree renders right)
- b: the runtime a copy of the path through a component used inside itself, with tree slots: what is beside the path does not render again — re-render counts (the tree renders right)
- c: first paint and takeover the early script renders the rows between the comments, and the page module adopts them: the same nodes — early script / first paint
- b: first paint and takeover a stripped, duplicated or unpaired anchor is a dev warning — dev warning

### apis

- a: method="POST" resources loaded with a POST of its body, again when the body changes; shared by URL and body — POST resources (`resource.body`) unsupported

### branch-text-loop

- c: early, then the page module — early script / first paint
- c: an early branch with a nested if and a loop, adopted, then refreshed — early script / first paint

### cache (data)

- a: the next page shows the cached data at once, then revalidates — the page-load cache and the Back cache are not implemented
- a: a failed revalidation keeps the cached data and sets the error — the page-load cache and the Back cache are not implemented
- a: confirmed changes are written on pagehide; optimistic ones are not — the page-load cache and the Back cache are not implemented
- a: `cache="10m"` ignores older entries — the page-load cache and the Back cache are not implemented
- a: embedded data wins over the cache and is cached itself — the page-load cache and the Back cache are not implemented
- a: two pages that load the same thing share the entry, whatever they call it — the page-load cache and the Back cache are not implemented
- a: offset pages are cached per page — the page-load cache and the Back cache are not implemented
- b: an entry over 256 KB is not written, with a dev warning — dev warning
- a: a full storage drops the oldest entries and retries — the page-load cache and the Back cache are not implemented
- a: a resource turned off by `when` does not replace its cache entry with nothing — the page-load cache and the Back cache are not implemented
- a: Back to a page restores its resources as they were left, without `cache`, then revalidates — the page-load cache and the Back cache are not implemented
- a: Back ignores `cache`'s age; a paginated list comes back at its page; a POST resource is not kept — the page-load cache and the Back cache are not implemented
- a: what Back restores is gone after a 401 and after clearStored() — the page-load cache and the Back cache are not implemented

### component-fuzz

- c: random nested components: a state change renders what a fresh render, the constant build and the early takeover render — all 480 differences are "first paint over embedded data/computed result" (no early script)

### component-scripts (core rendering)

- a: a script that throws in production: the error reaches the console, the rest of the page renders — a script that throws is not caught / refs in a closed dialog not set at mount
- a: refs inside a closed dialog, the dialog itself included, are set at mount; its other bindings and components wait — a script that throws is not caught / refs in a closed dialog not set at mount

### components

- b: markup-only components props, slots in the caller's scope, fallback content, the root replaces the tag — reads the dev-only `data-sn-c` attribute

### compute

- b: the page module a result that is not usable (not JSON) is dev warning 39, naming the call, and no result — dev warning 39
- b: the page module a result that is not usable (JSON without `v`) is dev warning 39, naming the call, and no result — dev warning 39
- b: the page module a result that is not usable (JSON that is no object) is dev warning 39, naming the call, and no result — dev warning 39
- c: the early script a result in the page: the let is early, painted before the page module, which takes over without writing — early script / first paint
- c: an early-rendered component whose script loads lazily a result in the page: painted early and kept; a prop changed before the script connects is built: module first — early script / first paint
- c: an early-rendered component whose script loads lazily a result in the page: painted early and kept; a prop changed before the script connects is built: script first — early script / first paint

### destroy

- d: its handlers go with it: a click changes nothing (the marks on elements that stay are the swap's to clear) — app.destroy() as a swap uses it
- d: `cache` writes confirmed changes when the app is destroyed, as on pagehide — app.destroy() as a swap uses it
- d: a flush scheduled before destroy() does nothing after it (a stream's frame flush on the page swapped out) — app.destroy() as a swap uses it
- d: a load still on its way when the page goes: its response is not stored, and the resource's `then` does not run — app.destroy() as a swap uses it
- d: an action that fails after the page is gone: no `catch`, but the failure is still reported — app.destroy() as a swap uses it
- d: a form that shows its errors, failing after the page is gone: reported, since nothing shows it now — app.destroy() as a swap uses it

### details (core rendering)

- a: a form's reset restores its fields, and their models follow — form reset does not re-sync models
- b: dev builds warn when state changes outside sinter — dev warning
- b: dev builds warn about duplicate keys and missing key fields — dev warning

### dev-errors

- b: a binding that throws names its attribute, each use of shared code its own — dev messages naming the attribute (a throwing handler is now reported, not uncaught)
- b: a model that cannot be set names its attribute — dev messages naming the attribute (a throwing handler is now reported, not uncaught)
- b: a handler that throws names its attribute, each time it throws — dev messages naming the attribute (a throwing handler is now reported, not uncaught)
- b: an action's `then` and a resource's `then` that throw name their attribute — dev messages naming the attribute (a throwing handler is now reported, not uncaught)
- b: a stream event that cannot be applied and `page(…, 'last')` without a total warn by code, with the same text — dev messages naming the attribute (a throwing handler is now reported, not uncaught)
- b: an upsert or merge of a resource without `key` that holds a list warns: it changes the whole list — dev messages naming the attribute (a throwing handler is now reported, not uncaught)

### dev-writes

- b: warning 36: a change no mark reaches a custom element that changes a page object it was given: named, with what was marked and what ran — dev module's write check (warnings 36/37)

### each (core rendering)

- a: each: one resource fed by one request per item an empty list is loaded once the list resource is: no requests, loadedAt set — `each` resources: per-source loads, refetch, `when`
- a: each: one resource fed by one request per item a new list item adds a source; a removed one drops its items — `each` resources: per-source loads, refetch, `when`
- a: each: one resource fed by one request per item a refetch event whose payload names a source reloads only that source — `each` resources: per-source loads, refetch, `when`
- a: each: one resource fed by one request per item refresh() reloads every source; refetches in one task share one round — `each` resources: per-source loads, refetch, `when`
- a: each: one resource fed by one request per item reloading one source keeps event changes to the others, and replaces its own — `each` resources: per-source loads, refetch, `when`
- a: each: one resource fed by one request per item when turns every source off and drops the items; turning it on loads them again — `each` resources: per-source loads, refetch, `when`

### early-closed

- c: a branch the initial state opens stays early, and is taken over — early script / first paint
- c: an else: kept, the else is in the first paint and taken over; an else-if chain: each branch an if of its own, the open one painted — early script / first paint
- c: a field that reads another state's field is not known to start as written: kept, and a stored value reaches it in the first paint — early script / first paint
- c: what a stored value reaches through a copy of an object opens the branch in the first paint a child state copies an object, a persisted model writes into the copy — early script / first paint
- c: what a stored value reaches through a copy of an object opens the branch in the first paint the branch before the model in the document, and two copies deep — early script / first paint
- c: what a stored value reaches through a copy of an object opens the branch in the first paint a component keeps the object it is given in its own state, and persists a field of it — early script / first paint
- c: what a stored value reaches through a copy of an object opens the branch in the first paint an element of a state list, copied and persisted — early script / first paint
- c: what a stored value reaches through a copy of an object opens the branch in the first paint a form that edits a copy of the page's filter, its text persisted: the "clear" button over the filter — early script / first paint
- c: in a component: closed in one use and open in another, by the state each use passes or starts with — early script / first paint
- c: Back to the page, its rows from the page cache: the branch is closed as on a load, and the page takes over — early script / first paint

### early-empty-embedded

- c: an empty embedded list: its empty state is in the first paint, and the page module adopts it — early script / first paint
- c: a list with rows: no empty state at first paint or after — early script / first paint
- c: a list through a component prop and a fill over `$slot` — early script / first paint
- c: status the build does not know is the page module's: `when`, `paginate`, `loadedAt` as a value — early script / first paint

### early-formatters

- c: date() and number() are in the first paint, as the page module writes them; relative() waits for it (the clock) — early script / first paint

### early-loading

- c: a loading branch is in the first paint, and the page module adopts it — early script / first paint

### early-paginated

- c: keyset: the early file requests the first page; the runtime takes it (no second request), $meta as after a normal first load; paging goes on — early script / first paint
- c: offset: the early request is page 1 with the page size — early script / first paint
- c: an early request that is not the runtime's first page is not taken: the runtime requests the page itself — early script / first paint
- c: cache: the cached first page shows at once, the early response revalidates it — early script / first paint
- c: page-model, offset mode with offset-param: the early file asks for the URL's page as the items to skip; the runtime takes it and pages on from there — early script / first paint

### early-per-resource

- c: the page module takes over what the early script painted and renders the rest when b loads — early script / first paint

### early-renderer

- c: an embedded use renders in the first paint through the early renderer, and the instance keeps it — early script / first paint
- c: a renderer that returns false or throws leaves the root to the script — early script / first paint

### early-requests-closed

- c: a request whose `when` the initial state makes false: not in the early file, and made by the page module when the state lets it — early script / first paint
- c: a `when` the initial state makes true: requested early, once, and taken by the page module — early script / first paint
- c: what the early script may see differently keeps the request early: a stored value, the URL, a call — early script / first paint
- c: a page whose only early work was such a request keeps an early file, with nothing in it, and loads as before — early script / first paint
- c: a selection persisted through a child state's copy of the object: nothing stored, no request; stored, its detail is requested from the head script — early script / first paint
- c: a `when` over a field its state literal names twice: requested early, once, and taken by the page module — early script / first paint

### early-text-takeover

- c: a list of text rows: 3 rendered early, 1 by the page module — early script / first paint
- c: a branch whose top node is a text: rendered early, the other branch by the page module — early script / first paint
- c: a choice whose case is a text fill: rendered early, another candidate by the page module — early script / first paint
- c: the node lists the early script leaves for the page module are the nodes in the page: the texts, not the placeholders they replaced — early script / first paint

### empty-state (data)

- a: over a fetched resource `when` falsy: never loaded, so not empty (a search with nothing typed); typed, then cleared, the same — `$meta` status (`loadedAt`) under `when`, paging, fan-out
- a: over a fetched resource paginated: not while `page()` loads; a page with nothing on it is empty — `$meta` status (`loadedAt`) under `when`, paging, fan-out
- a: over a fetched resource a `for` fan-out: once every source answered, and once its list is known to be empty — `$meta` status (`loadedAt`) under `when`, paging, fan-out
- c: first paint over state the early file knows: painted early, and adopted — early script / first paint

### field-errors (data)

- a: a 422 marks each named field aria-invalid and shows its message next to it — a 422's field errors are not shown on the form (no fields module)
- a: sending the form again clears the errors; a success leaves none — a 422's field errors are not shown on the form (no fields module)
- a: an error with no field of that name still takes the unhandled path; other errors are untouched — a 422's field errors are not shown on the form (no fields module)
- a: a button's action inside a form shows the errors on that form's fields, from inside a template too — a 422's field errors are not shown on the form (no fields module)
- a: configure({ fieldErrors }) reads another error format; undefined leaves it to the default, null marks nothing — a 422's field errors are not shown on the form (no fields module)
- a: the form's markup reads its last failed send as $error: a summary with plain bindings, no toast — a 422's field errors are not shown on the form (no fields module)

### first-paint

- c: the page module takes the first paint over without changing it, and adopts the early branch — early script / first paint
- c: rows over embedded data render early, and the page module adopts them: the same nodes, nothing removed or rewritten — early script / first paint
- c: early rows whose nested if/else and lists rendered early are adopted with every binding: the else branch, elements after a nested template, and all their nodes go with the row — early script / first paint

### fold

- c: a folded value the browser still reads is written once, as embedded data the early script reads the value: its state is made with every field, a stored model shows it and a branch over another field is as its initial value says — early script / first paint

### forms (data)

- a: data-sn-options on a text field: arrows mark an option, Enter and Tab pick it, Escape dismisses — `data-sn-options` (listbox keyboard) missing; a debounced handler of a removed row still runs
- a: dismiss bubbles to a form handler and is cancelable: an input can keep it — `data-sn-options` (listbox keyboard) missing; a debounced handler of a removed row still runs
- a: data-sn-options without an id on a text field controls the nearest listbox around the input — `data-sn-options` (listbox keyboard) missing; a debounced handler of a removed row still runs
- a: data-sn-options on a text field: aria-activedescendant follows the mark, options get ids — `data-sn-options` (listbox keyboard) missing; a debounced handler of a removed row still runs
- a: data-sn-options on a menu: it takes the focus, arrows, Home and End mark, Enter and Space click, the mark stays — `data-sn-options` (listbox keyboard) missing; a debounced handler of a removed row still runs
- a: data-sn-options: Escape on a list with nothing to close goes on, so a dialog around it closes — `data-sn-options` (listbox keyboard) missing; a debounced handler of a removed row still runs
- a: data-sn-options across: ArrowRight and ArrowLeft with aria-orientation="horizontal"; a tabindex of its own stays — `data-sn-options` (listbox keyboard) missing; a debounced handler of a removed row still runs
- a: a debounced handler whose row was removed meanwhile does not run — `data-sn-options` (listbox keyboard) missing; a debounced handler of a removed row still runs

### href (URL/navigation)

- b: the URL a path value that is a dot segment is refused, as in an action's URL: the link has no href, and a warning says why — dev warning

### keyless-list

- c: the empty value before the page module embedded data that is `null`: `[]` early and in the page module — early script / first paint

### keys (core rendering)

- a: the nearest element with a matching filter handles the key; one with no match passes it on — key events: the nearest matching filter does not stop the walk up
- a: plain key handlers at two levels: the outer one sees the keys the inner one does not prevent — key events: the nearest matching filter does not stop the walk up
- a: a debounced plain key handler, and a field's plain handler, keep their keys from ancestors' filters — key events: the nearest matching filter does not stop the walk up

### lets (URL/navigation)

- c: first paint and takeover the takeover changes nothing (primitive arguments) — early script / first paint
- c: first paint and takeover the takeover changes nothing (an object argument, new objects at every call: rows adopted by position) — early script / first paint
- a: a let may wait for a lazy helper module a failed load takes the unhandled-error path, once; the let stays undefined — a lazy helper's failed load; `$locale` change does not re-run lets
- c: the locale, and results that are their arguments a locale that changes between the early file and the takeover — early script / first paint
- a: the locale, and results that are their arguments a let over a namespace helper that reads the locale itself: the new language — a lazy helper's failed load; `$locale` change does not re-run lets
- c: the locale, and results that are their arguments the same, early and after the takeover — early script / first paint
- c: memo(): the app's way to keep an expensive helper's result a memoized helper in a let: parsed once for each body, early and after the takeover; its result frozen and shared — early script / first paint

### navigate (URL/navigation)

- a: anywhere else, or a parameter the page does not read: the browser navigates, absolute — `navigate()` gives a relative URL to the browser, not an absolute one
- a: in `then`, with the response — `navigate()` gives a relative URL to the browser, not an absolute one

### navigate-commit (URL/navigation)

- a: navigate() to another query renders `$url`, the URL committed after the handler starts (true) — `navigate()` to another query: `$url` and history commit
- a: navigate() to another query renders `$url`, the URL committed after the handler starts (false) — `navigate()` to another query: `$url` and history commit
- a: before the URL is committed, a `$url` write builds on the URL navigated to, and a navigation back is not dropped — `navigate()` to another query: `$url` and history commit

### navigate-event (URL/navigation)

- a: typing waits to commit, then a link to this page: the guards are asked once — navigation guards / trigger element
- a: the link a navigation comes from is its trigger, with `sourceElement` or without it (true) — navigation guards / trigger element
- a: the link a navigation comes from is its trigger, with `sourceElement` or without it (false) — navigation guards / trigger element

### navigate-guard (URL/navigation)

- a: the handler sees every navigation: its kind, where to, and what started it — navigation guard (`$event.preventDefault()`)
- a: $event.preventDefault() refuses a navigate() call and a link; once allowed, they go — navigation guard (`$event.preventDefault()`)

### navigation-chain (URL/navigation)

- d: navigate(): an intent with its source, kind and trigger; no decision, the page loads — the interpreter's links chain installed on the app (client-side navigation)
- d: a decision runs, once, and nothing loads; a run that cannot (false) is a load, by the core — the interpreter's links chain installed on the app (client-side navigation)
- d: every handler is asked; the first decision is the one that runs — the interpreter's links chain installed on the app (client-side navigation)
- d: deciding runs nothing (next-page data asks), and observers see only what goes — the interpreter's links chain installed on the app (client-side navigation)
- d: links: a plain click is an intent; a decision prevents the default, none leaves it to the browser — the interpreter's links chain installed on the app (client-side navigation)
- d: Back and Forward: a traversal intent first; decided, `$url` is not read again — the interpreter's links chain installed on the app (client-side navigation)
- d: handlers are asked in their rank, not in the order they were added — the interpreter's links chain installed on the app (client-side navigation)
- d: a guard refuses when the navigation goes: nothing runs, nothing loads; deciding asks no guard — the interpreter's links chain installed on the app (client-side navigation)

### optimistic (data)

- a: a successful request keeps its optimistic change success commits the layer; failure rolls it back — optimistic layers (commit/rollback order, totals, replays)
- a: a successful request keeps its optimistic change a committed remove keeps the total down — optimistic layers (commit/rollback order, totals, replays)
- a: a successful request keeps its optimistic change a server event during the request: both changes stay; a later event wins — optimistic layers (commit/rollback order, totals, replays)
- a: a successful request keeps its optimistic change a load that answers after the success replays the change on its (older) response — optimistic layers (commit/rollback order, totals, replays)
- a: overlapping layers on one item, settling out of order the newer succeeds first: it waits for the older, so the newest change stays on top — optimistic layers (commit/rollback order, totals, replays)
- a: overlapping layers on one item, settling out of order the newer succeeds, the older fails: the newer change stays — optimistic layers (commit/rollback order, totals, replays)
- a: overlapping layers on one item, settling out of order the older succeeds, the newer fails: the older change stays — optimistic layers (commit/rollback order, totals, replays)
- a: concurrency queue: each queued request commits or rolls back its own layer — optimistic layers (commit/rollback order, totals, replays)
- a: concurrency latest: a replaced waiting action is rolled back, the last one commits — optimistic layers (commit/rollback order, totals, replays)
- a: concurrency block: a blocked trigger adds no layer — optimistic layers (commit/rollback order, totals, replays)
- e: islands: app.optimistic() keeps the change when `run` resolves — adapter has no `app.optimistic()` (islands)

### page-lang (URL/navigation)

- a: no lang: the engine's default, as before (and the last page's language does not carry over) — the locale source: `<html lang>` and configure()'s across renders
- a: a locale source the app configures wins over <html lang>, and does not carry over to the next render — the locale source: `<html lang>` and configure()'s across renders
- b: dev warning 35: text formatted in <html lang> at build while the app's locale source says another — dev warning
- a: a test's own locale source survives a render with messages (render() drops only what it set) — the locale source: `<html lang>` and configure()'s across renders

### page-model (URL/navigation)

- a: a handler or a field writing the parameter moves the list; a target past the last page is clamped; ?page=abc is page 1 — paginate `model`: clamping, fast next, failed page, reset on filter, typing fold
- a: fast `next`: from the page last requested; with no total known, ignored while a page loads — paginate `model`: clamping, fast next, failed page, reset on filter, typing fold
- a: a failed page: `$meta.page` stays, `next` counts from it, and asking for the failed page again reloads it — paginate `model`: clamping, fast next, failed page, reset on filter, typing fold
- a: a filter change starts at page 1 and deletes the parameter (a replace): Back restores the page with the old filter — paginate `model`: clamping, fast next, failed page, reset on filter, typing fold
- a: `when` a late `when` restores the URL's page (its first URL after mount); page() while it is false does nothing; turning false writes nothing — paginate `model`: clamping, fast next, failed page, reset on filter, typing fold
- a: lists bound to the same parameter page together, and reset together — paginate `model`: clamping, fast next, failed page, reset on filter, typing fold
- a: typing a filter on page 3: the reset to page 1 folds into the typing commit, one entry — paginate `model`: clamping, fast next, failed page, reset on filter, typing fold

### paginate (data)

- a: keyset pagination moves with cursors and tracks positions — keyset/append/more/jump paging modes
- a: refetch repeats the current page exactly — keyset/append/more/jump paging modes
- a: append mode keeps loaded items and refetches them in one request — keyset/append/more/jump paging modes
- a: directions: the server names the directions its own way — keyset/append/more/jump paging modes
- a: jump: keyset pages jump with an offset, then continue by cursor — keyset/append/more/jump paging modes
- a: page() with a computed direction; a page number or other value where it cannot go is refused, with no request — keyset/append/more/jump paging modes
- a: cursor fields that are null are left out, like URL template parameters — keyset/append/more/jump paging modes
- a: page() does nothing past the ends: prev without hasPrev, next without hasNext, in every mode; first and last always load — keyset/append/more/jump paging modes
- a: page-model with embedded data: the data is the URL's page (here 3 of 3), and paging goes on from it with the items to skip — keyset/append/more/jump paging modes
- a: `more`: the server says whether there are more items keyset: exact in both directions, without a total — keyset/append/more/jump paging modes
- a: `more`: the server says whether there are more items numbered and append — keyset/append/more/jump paging modes
- a: `more`: the server says whether there are more items any value: a next cursor counts as more while it is set — keyset/append/more/jump paging modes

### prefetch (data)

- d: resting on a link requests the page's data; the page shows it at once, then revalidates — next-page data prefetch (platform navigation has none)
- d: a touch waits as a hover does; a scroll that starts on a link (pointercancel) requests nothing — next-page data prefetch (platform navigation has none)
- d: passing over a link quickly requests nothing; a mouse press requests at once — next-page data prefetch (platform navigation has none)
- d: a link followed again soon is not requested twice — next-page data prefetch (platform navigation has none)
- d: a mutation drops what was prefetched, and a prefetch that overlapped one is not kept — next-page data prefetch (platform navigation has none)
- d: resources of the next page that read different parts of one response share one request — next-page data prefetch (platform navigation has none)
- d: data this page has from the same request is handed over without a request — next-page data prefetch (platform navigation has none)
- d: the target page's array parameters are read as lists — next-page data prefetch (platform navigation has none)
- d: a paginated resource is prefetched at the page the link names, and the next page shows it, then revalidates — next-page data prefetch (platform navigation has none)
- d: keyset and append lists are prefetched at their first page only — next-page data prefetch (platform navigation has none)

### priority

- a: a resource read only inside a dialog is requested with low priority — a resource read only in a closed dialog is not requested with low priority

### pure-helpers

- b: dev warning 37: a helper called in a handler changed an argument names the helper and each path it changed, once, with the hint; no warning 36 or 15 for the same change — dev module's write check (warnings 36/37)

### query-links (URL/navigation)

- a: a link that changes only parameters the page reads stays in the page: one entry, the list follows — links to this page that change only read parameters (in-page navigation)
- a: what loading the URL would show: a filter and a page show that page; a filter alone starts at 1 — links to this page that change only read parameters (in-page navigation)
- a: a link to the current URL changes nothing; a `#hash` is the browser's, in the new entry — links to this page that change only read parameters (in-page navigation)
- a: typing waits to commit, then a link: the typed query gets its own entry first — links to this page that change only read parameters (in-page navigation)
- a: pending typing is committed before the link is compared: `?` clears the search, the typed URL is no duplicate — links to this page that change only read parameters (in-page navigation)
- a: array parameters through a link; a handler that writes $url without preventing: the link's query wins — links to this page that change only read parameters (in-page navigation)
- a: <area href>, target="_self" and a link in a row stay in the page; the address bar's #hash with the same query is the browser's — links to this page that change only read parameters (in-page navigation)
- a: a history call the browser refuses: the link loads — links to this page that change only read parameters (in-page navigation)

### reactivity-fuzz

- a: random handlers: the page with memoized helpers agrees with the plain one, every scope marked whole changes nothing, and so after the takeover — 5 of 150 seeds: a helper result holding a store proxy, which structuredClone() cannot copy (the proxy store leaks into helpers and scripts; unfixed)

### recursion (core rendering)

- a: patch, remove and upsert along the path, at any depth — nested lists (`a>b`): patch/remove/upsert and write-through at depth
- a: write-through at any depth the response patches the nested item it is about; a DELETE of its URL removes it — nested lists (`a>b`): patch/remove/upsert and write-through at depth
- b: <sn-component use>: dev builds warn about a value outside the candidates, once per value; not with data-sn-else — dev warning

### rendering (core rendering)

- a: a list of strings or numbers keys by value and occurrence: duplicates reorder, insert and remove with no key and no warning — keyless lists of primitives: rows keyed by value and occurrence
- a: resources load, order, filter and expose $meta — ordered resources: locale-aware sort (Intl.Collator)
- a: state-dependent src refetches, latest wins, when gates loading — a superseded load's rows; latest wins
- a: resources with the same src share one request — resources with the same src do not share one request
- b: an empty placeholder (the server that fills it did not) is no data: the page requests it, with no warning; invalid JSON still warns — dev warning
- a: relative() follows $now: "2 minutes ago" moves on without $now in the binding — `$now` ticking for relative()
- a: $locale assignment re-runs locale-dependent bindings — `$locale` assignment does not re-run locale-dependent bindings
- a: a dialog an event is closing keeps its content while it closes; it renders if the close was prevented — a closing dialog keeps its content
- a: a computed list renders what its helper returns now, also when the helper hands back the objects it returned before — a computed list whose helper returns the same objects with new contents
- a: an array as a whole query value is a repeated key; empty, it leaves the key out — array query values as repeated keys
- a: an array as a URL path value is refused — an array as a URL path value is not refused (the message is dev, the refusal is not)
- a: a locale change re-sorts an ordered resource — ordered resources: locale-aware sort (Intl.Collator)
- a: the nearest element that handles a click wins: a row's handler does not run for its button or action; an emitted event goes on up — event delegation: the nearest handler wins, notifications stop when prevented
- a: custom events are notifications: inner to outer until a handler prevents them — event delegation: the nearest handler wins, notifications stop when prevented
- a: notifications: the other handlers on the preventing element still run; emit() is cancelable and listeners outside sinter see it — event delegation: the nearest handler wins, notifications stop when prevented
- a: notifications: island events, non-cancelable and non-bubbling custom events, plain Events — event delegation: the nearest handler wins, notifications stop when prevented

### repeat-helpers (URL/navigation)

- b: warning 38: a helper called with the same arguments again and again while the page renders a let of the page read by every row: the helper, its calls, the time of the repeats, the let and memo() — dev warning
- b: warning 38: a helper called with the same arguments again and again while the page renders an argument memo() cannot key (an array of objects): the message names it — dev warning
- b: warning 38: a helper called with the same arguments again and again while the page renders once a helper, however often it happens again; another helper has its own — dev warning
- b: warning 38: a helper called with the same arguments again and again while the page renders cheap repeats, and a few slow ones, stay under the limits; the limits are the test's to set — dev warning
- b: warning 38: a helper called with the same arguments again and again while the page renders many repeats of a helper that costs less than memo() would: nothing — dev warning
- b: warning 38: a helper called with the same arguments again and again while the page renders the renders that follow each other add up; renders further apart than the gap do not — dev warning

### reserve

- a: cached rows replace it when the page module mounts — cached rows (page-load cache)

### resource-then

- a: <sn-resource then> not for the cached data shown at once; after the revalidation — `then` and the page-load cache
- a: <sn-resource then> `each`: once per source that answers, with that source's items — `each` resource `then` per source

### retry (data)

- a: a network error waits, probes the session, and sends again with the same key — retry policies (probe, backoff, Retry-After, keys)
- a: each trigger has its own key — retry policies (probe, backoff, Retry-After, keys)
- a: a probe that keeps failing waits longer; a 401 ends the write — retry policies (probe, backoff, Retry-After, keys)
- a: a 5xx is a failed try: no probe; the policy gives up after its retries — retry policies (probe, backoff, Retry-After, keys)
- a: 429 waits for Retry-After, and fails at once when that is after the last allowed try — retry policies (probe, backoff, Retry-After, keys)
- a: a retried DELETE that finds nothing succeeded; a first try that finds nothing fails — retry policies (probe, backoff, Retry-After, keys)
- a: leaving the page asks while a write waits — retry policies (probe, backoff, Retry-After, keys)
- a: `online` ends the wait — retry policies (probe, backoff, Retry-After, keys)
- a: maxAge: no new try once it has passed — retry policies (probe, backoff, Retry-After, keys)
- a: an unknown policy fails the action; with no retry policies configured, the write is sent once — retry policies (probe, backoff, Retry-After, keys)
- a: `retry.get`: loads are retried, background refreshes are not — retry policies (probe, backoff, Retry-After, keys)
- a: a call with a policy: each request it sends follows it, with a key of its own; the function runs once — retry policies (probe, backoff, Retry-After, keys)

### return

- a: pageshow after a bfcache restore and online refetch the resources; an embedded or `when`-false one is not requested — pageshow/online refetch; stream reconnect refetch
- a: a resource a stream feeds is refetched by the stream module on reconnect, not twice — pageshow/online refetch; stream reconnect refetch

### row-focus (core rendering)

- a: deleting the focused row moves the focus to the same button in the next row — focus moves to the next row's twin when a focused row is removed
- a: the last row: the previous row; the only row: the list, made focusable — focus moves to the next row's twin when a focused row is removed
- a: a row another change removes: its link's focus goes to the next row's link; focus elsewhere stays — focus moves to the next row's twin when a focused row is removed

### run

- b: run(): starting an action from a handler a target in a data-sn-if branch that does not render: nothing, with a dev warning — dev warning

### selection

- b: a selection change re-evaluates only the rows it concerns; the result is the same as evaluating every row — evaluation counts
- a: a selection follows its outer side while something waits in a closed dialog (the index is not used then: every row renders) — an option's `selected` set while its row is built in a fragment: the select shows the wrong option (happy-dom; unfixed)

### shared-templates

- b: templates shared by several definitions the copies are kept once, and read their definition's props as `$pp` — compares the IR of a dev and a production build

### signed-in (data)

- a: the page module no token: to sign in, in the current entry, with the return URL; a token: stays — the sign-in redirect passes a URL object to replace() (`replace [object Object]`)
- a: the page module a condition over $url: only when it holds, also when a change makes it hold — the sign-in redirect passes a URL object to replace() (`replace [object Object]`)
- a: the page module a 401 that takes the token sends the visitor on; signOut() leaves it to the handler — the sign-in redirect passes a URL object to replace() (`replace [object Object]`)
- c: the early script signed out: to sign in before anything renders or is requested — early script
- d: next-page data a guarded page's data is not requested ahead while signed out — prefetch

### speculation

- a: a prerendered page loads, connects its streams once shown, and refetches then — a prerendered page connects its streams at once, not once shown (unfixed)
- b: dev builds warn when the CSP blocked the inline rules (a report from before mount) — dev warning

### strict

- b: a runtime warning rejects the call that ran it; warnings() has it either way — runtime warnings (dev)
- b: SINTER_STRICT turns it on, and `strict: false` off again — runtime warnings (dev)

### sync (data)

- a: an event without the item refreshes through its second <sn-event> (when); refreshes coalesce — server-event streams: refresh coalescing, first-open reload, heartbeat, online, shared connections
- e: names islands listen to are subscribed on every connect: while open, while retrying, after a reconnect — islands subscribe through `app.on()`, which the adapter lacks
- e: islands receive every server event, mapped or not — adapter has no `app.on()` (islands)
- a: the first open reloads, quietly, what the page loaded before it: the events sent meanwhile were missed — server-event streams: refresh coalescing, first-open reload, heartbeat, online, shared connections
- a: pagehide closes the stream; pageshow probes and reconnects — server-event streams: refresh coalescing, first-open reload, heartbeat, online, shared connections
- a: a stream that fails while the probe succeeds backs off: no probe-and-reconnect loop — timing: fails only in a loaded full run, passes alone (before these fixes too)
- a: a server that accepts and closes at once backs off too, with or without the probe — timing: fails only in a loaded full run, passes alone (before these fixes too)
- a: optimistic layers: overlapping actions and server events mid-flight — server-event streams: refresh coalescing, first-open reload, heartbeat, online, shared connections
- e: islands use app.optimistic() with the same layers — adapter has no `app.optimistic()` (islands)
- a: <sn-sync>s that share a stream URL share one connection, and all their events apply — server-event streams: refresh coalescing, first-open reload, heartbeat, online, shared connections
- e: server events render with the next frame: a burst renders once; a handler still renders at once — adapter has no `app.afterFlush`
- a: heartbeat: the name is subscribed on every connect, with no <sn-event> mapping it — server-event streams: refresh coalescing, first-open reload, heartbeat, online, shared connections
- a: heartbeat: a hidden page is not reconnected; shown again after the silence, it reconnects at once — server-event streams: refresh coalescing, first-open reload, heartbeat, online, shared connections
- a: going online reconnects an open stream and reloads what it feeds; with or without a heartbeat — server-event streams: refresh coalescing, first-open reload, heartbeat, online, shared connections
- a: going online cuts a waiting reconnect short — server-event streams: refresh coalescing, first-open reload, heartbeat, online, shared connections

### text-null

- c: null and undefined are empty text: early, at takeover and over constants — early script / first paint

### toggle-concurrency

- d: a quick second click on the swapped-in twin waits for the first request: the server ends as the page shows — the swapped-in twin (`swap`)
- d: block: the twin ignores clicks while the first request runs; latest: it keeps the newest — the swapped-in twin (`swap`)

### token

- a: the token on requests a token stored by a response the config names is used at once; the page-load cache and persisted state go — signOut()/a stored token do not clear the page-load cache and persisted state
- a: the token on requests signOut(): the token goes, with what the page kept; the resources that need it read as signed out — signOut()/a stored token do not clear the page-load cache and persisted state

### transition (URL/navigation)

- d: the followed row's element and the next page's element of the same name morph; the names go after — view-transition names across a client-side swap
- d: a link to elsewhere, or a navigation the click did not start, names nothing; back names a detail page's one element — view-transition names across a client-side swap
- d: a pending name older than PENDING_MAX is ignored (a page without the feature never took it) — view-transition names across a client-side swap
- d: with reduced motion asked for, nothing is named on either page and no pending name is kept — view-transition names across a client-side swap
- d: a swap holds its reveal until the element of the pending morph renders from the page's first response — swap reveal hold
- d: a swap holds its reveal REVEAL_MAX at most, and not at all with the element there, no requests out or no morph pending — swap reveal hold
- d: a transition aborted while it runs (the page navigates away) leaves no unhandled rejection — view-transition names across a client-side swap

### transition-types (URL/navigation)

- d: page loads: the types on the browser's transition, on the page left and on the next — transition types of a swap / page load chain

### url-history (URL/navigation)

- a: values are normalized as a reload reads them; order is kept; path parameters stay in the path — `$url` history: normalisation, push/replace by cause, number model text, array params
- a: an action's `then` started by a click pushes; a resource's `then` replaces — `$url` history: normalisation, push/replace by cause, number model text, array params
- a: `emit` from a click pushes; `run()` from a resource `then`, and the `sn-error` of its failure, replace — `$url` history: normalisation, push/replace by cause, number model text, array params
- a: a checkbox handler on `input` pushes (a choice); a list written to one value keeps its last item — `$url` history: normalisation, push/replace by cause, number model text, array params
- b: an object written to $url removes the parameter, with a dev warning — dev warning
- b: a history call the browser refuses: a warning, $url keeps the value — dev warning
- a: models on $url `change` (Enter, leaving the field) commits at once and ends the run — `$url` history: normalisation, push/replace by cause, number model text, array params
- a: models on $url a number model on $url keeps `1.0` as typed; a burst of steps (spinner, arrow keys) is one entry, a later change another — `$url` history: normalisation, push/replace by cause, number model text, array params
- c: first paint: a model on $url is filled before the page module — early script / first paint
- a: array parameters a <select multiple> or a checkbox group: a list, written as repeated keys, absent as [] — `$url` history: normalisation, push/replace by cause, number model text, array params
- a: array parameters read from the URL at mount and on Back — `$url` history: normalisation, push/replace by cause, number model text, array params

### ws

- e: islands that listen later receive their events — adapter has no `app.on()` (islands)
- a: a close reconnects through the session probe and refetches; the old socket is ignored — WebSocket transport: reconnect through the probe; pagehide reports an error
- a: pagehide closes the socket without reporting an error — WebSocket transport: reconnect through the probe; pagehide reports an error
