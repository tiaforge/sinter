// The behaviour tests that do not run on the next back end yet (docs/proposals/next-backend.md §4.1, §6 task 1.9):
// `SINTER_BACKEND=next npx vitest run test/behaviour` skips them (test/next/skips-setup.ts), each for a reviewed reason
// of one of three kinds:
// - `early`: it tests main's early script (`render({ firstPaint })`, the early chunk): the next back end has none; its
//   inline script and CSS branches have their own tests (tasks 1.15, 1.16);
// - `later`: it needs a feature a later task generates (the task, or the phase that has none yet); the generator's own
//   "does not generate … yet" names it when such a test runs;
// - `internals`: it tests how main's interpreter works, not what a page shows.
// Keyed by file, then by test name (its describe titles and its title, joined by ` > `); `'*'`: every test of the
// file. A test that passes on next is never listed; `test/next/skips.test.ts` checks the list against the files.
//
// `WITHOUT` lists tests that run with what a later task generates left out (the generator's `todo: 'skip'`): each one
// reviewed, the page needs that feature (a persisted model that keeps a state field a binding) and the test never
// uses it. A test that needs an unimplemented feature is skipped, never passed without it.
//
// `SINTER_NEXT_SKIPS=off` runs every test (to review the list); `SINTER_NEXT_TODO=skip` leaves out what later tasks
// generate in every test (to find `WITHOUT` candidates).

export type Why = 'early' | 'later' | 'internals';
export interface Reason {
  why: Why;
  /** `later`: the task (`1.10`) or phase (`phase 2`) that brings it */
  task?: string;
  note: string;
}

const early = (note: string): Reason => ({ why: 'early', note });
const later = (task: string, note: string): Reason => ({ why: 'later', task, note });
const internals = (note: string): Reason => ({ why: 'internals', note });

// main's early script
const FIRST_PAINT = early('`render({ firstPaint })`: main\'s early chunk before the page module');
const EARLY = early('main\'s early script (its requests taken by the page module)');
// later tasks
const PERSIST = later('1.11', 'persisted state (`data-sn-persist`)');
const OPTIMISTIC = later('1.11', 'optimistic actions (`data-sn-optimistic`)');
const WRITE_THROUGH = later('1.11', 'write-through of an action\'s response');
const OPTIMISTIC_API = later('1.11', 'the islands\' `app.optimistic()`');

const LAZY_HELPERS = later('1.18', 'lazy helpers and `compute`');
const SIGNED_IN = later('phase 2', '`data-sn-signed-in` after a 401 or a `$url` change (at mount: task 1.15)');
const EMBED = later('phase 2', 'embedded data (`data-sn-resource`, `file:` resources)');
const SCRIPTS = later('phase 2', 'component scripts');
const EACH = later('phase 2', '`each` resources');
const IMAGES = later('phase 2', 'remote images');
const POST = later('phase 2', 'POST resources');
const REFRESH = later('phase 2', '`refresh` on a resource');
const RETURN = later('phase 2', 'resources loaded again on `pageshow` (bfcache) and `online` (req-refresh)');
const DEDUPE = later('phase 2', 'resources with one URL share one request (req-dedupe)');
const OPTIONS = later('phase 2', '`data-sn-options`');
const RETRY = later('phase 2', '`data-sn-retry`');
const NESTED = later('phase 2', 'nested lists: a store function through a nested source (`upsert(c.replies, …)`, a merge along the path)');
const LOCALES = later('phase 2', 'messages and locales (a `$locale` change)');
const FOLD = later('phase 2', 'a folded value embedded in the page (`$.$d`), with embed');
const QUERY_LINKS = later('phase 2', 'same-page query links');
const DEV = later('phase 2', 'the dev module\'s warnings (dev.ts)');
const STREAMS = later('phase 3', 'server-event streams (`<sn-sync>`)');
const PREFETCH = later('phase 3', 'next-page data (prefetch.ts)');
const BACK = later('phase 3', 'Back restores a page\'s resources as they were left (without `cache`)');
const TRANSITION = later('phase 3', 'view transitions between pages');
const KEYSET = later('none yet', 'keyset pagination (`paginate: { keyset }`): no rt module or task yet (gen: "not planned yet")');
const NOW = later('none yet', '`$now`: no task yet (gen: "not planned yet")');
const NAVIGATION = later('phase 3', 'the navigation chain (links.ts): `sn-navigate` handlers and guards, `navigate()` to this page');
const DIALOGS = later('none yet', 'bindings in a closed dialog wait for it to open (main\'s deferral): no task yet');
const FOCUS = later('none yet', 'the focus kept when the row or branch that holds it is replaced (main\'s row focus, refocus): no task yet');
const PROPS = later('none yet', 'a component whose props are equal values again keeps its subtree (main\'s props comparison): no task yet');
const RES_HANDLE = later('none yet', '`resource(name)`\'s `upsert` / `merge` / `remove` for app code (api.ts): no task yet');
// main's interpreter
const ANCHORS = internals('main\'s anchors of a row that is one branch (an empty comment per row): the next back end gives the branch its own');
const MARKS = internals('main\'s symbol marks on elements: the next back end keeps its own properties');
const HEAD = internals('main\'s head templates: the next back end keeps a page\'s templates in its module');
const SELECTION = internals('counts the evaluations of main\'s selection index');
const APP_IR = internals('reads main\'s `app.ir` / `app.fns`');
const APP_HOOKS = internals('replaces main\'s `app.warn` and `app.env.pushState`');
const CALLS = internals('counts a helper\'s calls at mount: the wire pass evaluates each binding again (§2.3), so a page calls it twice');

/** Skipped on the next back end, by file, then by test name (`'*'`: the whole file). */
export const SKIPS: Record<string, Record<string, Reason>> = {
  'test/behaviour/alias-event-detail.test.ts': {
    'forced traced, against what the page\'s code does > the dev module\'s write check fires (warning 36): the claim is what it rests on': DEV,
  },
  'test/behaviour/alias-resource.test.ts': {
    'a write through state that holds a resource\'s item, or a value made from one > a write into the item through a value the build cannot follow throws in a dev build (what is left to the freeze)': DEV,
  },
  'test/behaviour/alias-script-state.test.ts': {
    'a component script\'s state > a script that gives its state only primitives and copies: its writes are followed, and the page shows them': SCRIPTS,
    'a component script\'s state > a script that keeps the prop\'s object: untraceable, and a write through its state still reaches the list': SCRIPTS,
    'a component script\'s state > forced traced (a stand-in that is not the script): the dev module\'s check fires': SCRIPTS,
  },
  'test/behaviour/anchors.test.ts': {
    'reserved comments: only the exact anchor forms > the page: author comments beside and in a list are left alone, by the runtime and the early script': FIRST_PAINT,
    'the runtime > a branch and its else, rows whose content renders nothing': ANCHORS,
    'the runtime > a list inside a closed dialog renders when it opens': DIALOGS,
    'the runtime > a recursive component whose props are the same values again does not render its subtree again; another value does': PROPS,
    'the runtime > a tree replaced by a copy of the path to a change: that path renders again, the components beside it whose props are the same do not': PROPS,
    'the runtime > a copy of the path through a component used inside itself, with tree slots: what is beside the path does not render again': PROPS,
    'first paint and takeover > the early script renders the rows between the comments, and the page module adopts them: the same nodes': FIRST_PAINT,
    'first paint and takeover > an early render that failed (nodes between the comments, no mark on the start) is cleared, not doubled': FIRST_PAINT,
    'first paint and takeover > a stripped, duplicated or unpaired anchor is a dev warning': FIRST_PAINT,
  },
  'test/behaviour/apis.test.ts': {
    'method="POST" resources > loaded with a POST of its body, again when the body changes; shared by URL and body': POST,
  },
  'test/behaviour/apply.test.ts': {
    'rule 1: the response Article patches the row in every list that holds it (by key), and the single resource the URL read': WRITE_THROUGH,
    'rule 1 by provenance: a single resource the URL read is patched; a nested entity (article.author) is patched at its path': WRITE_THROUGH,
    'rule 2: a POST to the list\'s own URL inserts the created item; a POST elsewhere does not; `then` still runs after': WRITE_THROUGH,
    'rule 2 without the item: body plus the returned key is the row; neither → the list is refetched': WRITE_THROUGH,
    'rule 3: a PUT body patches the row the URL named (unwrapped by the request schema; fields the item already has are left alone)': WRITE_THROUGH,
    'rule 3 without a spec: the body patches the row only when its keys are fields of the row': WRITE_THROUGH,
    'rule 4: a DELETE of a row\'s URL removes the row (no spec needed); a sub-resource DELETE does not; the single resource stays': WRITE_THROUGH,
    'order: write-through lands after the optimistic commit and before `then`, so `then` wins; a failure applies nothing': OPTIMISTIC,
  },
  'test/behaviour/branch-text-loop.test.ts': {
    'early, then the page module': FIRST_PAINT,
    'an early branch with a nested if and a loop, adopted, then refreshed': FIRST_PAINT,
  },
  'test/behaviour/cache.test.ts': {
    'confirmed changes are written on pagehide; optimistic ones are not': STREAMS,
    'embedded data wins over the cache and is cached itself': EMBED,
    'an entry over 256 KB is not written, with a dev warning': DEV,
    'Back to a page restores its resources as they were left, without `cache`, then revalidates': STREAMS,
    'Back ignores `cache`\'s age; a paginated list comes back at its page; a POST resource is not kept': POST,
    'what Back restores is gone after a 401 and after clearStored()': BACK,
  },
  'test/behaviour/call.test.ts': {
    'data-sn-call: actions that call a function > optimistic layers: shown at once, rolled back when the call throws, kept when then writes': OPTIMISTIC,
  },
  'test/behaviour/component-fuzz.test.ts': { '*': FIRST_PAINT },
  'test/behaviour/component-scripts.test.ts': {
    'per instance: connected with refs set, propsChanged once per render, state writes render, emit, disconnected': SCRIPTS,
    'a default export works; the refs of a nested component and of slot content are not the outer one\'s': SCRIPTS,
    'a script that throws in production: the error reaches the console, the rest of the page renders': SCRIPTS,
    'a component in a folder of its own (`files`): its script runs as one beside a flat file does': SCRIPTS,
    'refs inside a closed dialog, the dialog itself included, are set at mount; its other bindings and components wait': SCRIPTS,
  },
  'test/behaviour/components.test.ts': {
    'an action on a component\'s tag, triggered by its event > the change shows before the answer, and is kept on success': OPTIMISTIC,
    'an action on a component\'s tag, triggered by its event > a failure rolls the change back': OPTIMISTIC,
    'an action on a component\'s tag, triggered by its event > data-sn-when on the tag guards the action, reading the event': OPTIMISTIC,
    'slot content the build decides or unrolls stays its writer\'s > a `data-sn-if` the first paint decides: its branch emits the writer\'s events and is outside the box\'s styles': FIRST_PAINT,
    'slot content the build decides or unrolls stays its writer\'s > a loop over a constant list the first paint unrolls: its rows see the writer\'s state and their item': FIRST_PAINT,
  },
  'test/behaviour/compute.test.ts': {
    'the page module > a result in the page: the let has it, the same object at every read, and the module does not load': LAZY_HELPERS,
    'the page module > the same object at every read': LAZY_HELPERS,
    'the page module > a result for other arguments than the call has now: the module loads and the call is the browser\'s': FIRST_PAINT,
    'the page module > an empty placeholder: exactly the waiting let without compute': LAZY_HELPERS,
    'the page module > a result that is not usable (not JSON) is dev warning 39, naming the call, and no result': FIRST_PAINT,
    'the page module > a result that is not usable (JSON without `v`) is dev warning 39, naming the call, and no result': FIRST_PAINT,
    'the page module > a result that is not usable (JSON that is no object) is dev warning 39, naming the call, and no result': FIRST_PAINT,
    'the page module > a result is frozen at every depth, as memo() freezes the helper\'s own: a component cannot change it for later reads': LAZY_HELPERS,
    'the early script > a result in the page: the let is early, painted before the page module, which takes over without writing': FIRST_PAINT,
    'the early script > an empty placeholder: what reads the let is the page module\'s, as without compute; then it waits as before': FIRST_PAINT,
    'an early-rendered component whose script loads lazily > an empty placeholder ends as without compute: module first': FIRST_PAINT,
    'an early-rendered component whose script loads lazily > an empty placeholder ends as without compute: script first': FIRST_PAINT,
    'an early-rendered component whose script loads lazily > a result in the page: painted early and kept; a prop changed before the script connects is built: module first': FIRST_PAINT,
    'an early-rendered component whose script loads lazily > a result in the page: painted early and kept; a prop changed before the script connects is built: script first': FIRST_PAINT,
  },
  'test/behaviour/contacts.test.ts': { '*': STREAMS },
  'test/behaviour/destroy.test.ts': {
    'its handlers go with it: a click changes nothing (the marks on elements that stay are the swap\'s to clear)': MARKS,
    '`cache` writes confirmed changes when the app is destroyed, as on pagehide': STREAMS,
    'its streams close and its timers stop': STREAMS,
  },
  'test/behaviour/details.test.ts': {
    'dev builds warn when state changes outside sinter': DEV,
    'dev builds warn about duplicate keys and missing key fields': DEV,
  },
  'test/behaviour/dev-errors.test.ts': {
    'a binding that throws names its attribute, each use of shared code its own': DEV,
    'a model that cannot be set names its attribute': DEV,
    'a handler that throws names its attribute, each time it throws': DEV,
    'an action\'s `then` and a resource\'s `then` that throw name their attribute': DEV,
    'a stream event that cannot be applied and `page(…, \'last\')` without a total warn by code, with the same text': STREAMS,
    'an upsert or merge of a resource without `key` that holds a list warns: it changes the whole list': STREAMS,
  },
  'test/behaviour/dev-writes.test.ts': {
    'warning 36: a change no mark reaches > a custom element that changes a page object it was given: named, with what was marked and what ran': DEV,
  },
  'test/behaviour/each.test.ts': {
    'each: one resource fed by one request per item > loads every source and merges them into one ordered collection': STREAMS,
    'each: one resource fed by one request per item > an empty list is loaded once the list resource is: no requests, loadedAt set': STREAMS,
    'each: one resource fed by one request per item > a new list item adds a source; a removed one drops its items': STREAMS,
    'each: one resource fed by one request per item > a refetch event whose payload names a source reloads only that source': STREAMS,
    'each: one resource fed by one request per item > refresh() reloads every source; refetches in one task share one round': STREAMS,
    'each: one resource fed by one request per item > reloading one source keeps event changes to the others, and replaces its own': STREAMS,
    'each: one resource fed by one request per item > when turns every source off and drops the items; turning it on loads them again': EACH,
  },
  'test/behaviour/early-closed.test.ts': {
    'a branch the initial state closes: not in the early file, not in the first paint, and it opens with its state': FIRST_PAINT,
    'a page whose only early binding is such a branch keeps an early file, with nothing in it (what a build ties to it stays: fonts after the load)': FIRST_PAINT,
    'a branch the initial state opens stays early, and is taken over': FIRST_PAINT,
    'an else: kept, the else is in the first paint and taken over; an else-if chain: each branch an if of its own, the open one painted': FIRST_PAINT,
    'a persisted model writes the field the branch reads: kept, and the stored value opens it in the first paint': FIRST_PAINT,
    'a field that reads another state\'s field is not known to start as written: kept, and a stored value reaches it in the first paint': FIRST_PAINT,
    'a field its state literal names more than once is not known to start as written > `{ open: false, keep: false, open: true }`: the branch is in the first paint and the takeover writes nothing': PERSIST,
    'what a stored value reaches through a copy of an object opens the branch in the first paint > a child state copies an object, a persisted model writes into the copy': FIRST_PAINT,
    'what a stored value reaches through a copy of an object opens the branch in the first paint > the branch before the model in the document, and two copies deep': FIRST_PAINT,
    'what a stored value reaches through a copy of an object opens the branch in the first paint > a component keeps the object it is given in its own state, and persists a field of it': FIRST_PAINT,
    'what a stored value reaches through a copy of an object opens the branch in the first paint > an element of a state list, copied and persisted': FIRST_PAINT,
    'what a stored value reaches through a copy of an object opens the branch in the first paint > a form that edits a copy of the page\'s filter, its text persisted: the "clear" button over the filter': FIRST_PAINT,
    'a value the build computed counts as what its JSON gives back > Infinity (an unlimited plan): `!limit` is false over the number, true over the embedded null': PERSIST,
    'a value the build computed counts as what its JSON gives back > NaN (the mean of no values): `mean == null` over the embedded value': PERSIST,
    'in a row over embedded data: the branch over state is left out of the row, the one over the item is painted': FIRST_PAINT,
    'in a component: closed in one use and open in another, by the state each use passes or starts with': FIRST_PAINT,
    'Back to the page, its rows from the page cache: the branch is closed as on a load, and the page takes over': FIRST_PAINT,
  },
  'test/behaviour/early-empty-embedded.test.ts': {
    'the page module mounts an embedded resource loaded, not loading, without error': EMBED,
    'an empty embedded list: its empty state is in the first paint, and the page module adopts it': FIRST_PAINT,
    'a list with rows: no empty state at first paint or after': FIRST_PAINT,
    'a list through a component prop and a fill over `$slot`': FIRST_PAINT,
    'a placeholder the server left empty: the page module loads it, and the empty state waits for that load': FIRST_PAINT,
    'status the build does not know is the page module\'s: `when`, `paginate`, `loadedAt` as a value': FIRST_PAINT,
  },
  'test/behaviour/early-formatters.test.ts': { '*': FIRST_PAINT },
  'test/behaviour/early-loading.test.ts': {
    'a loading branch is in the first paint, and the page module adopts it': FIRST_PAINT,
  },
  'test/behaviour/early-paginated.test.ts': {
    'keyset: the early file requests the first page; the runtime takes it (no second request), $meta as after a normal first load; paging goes on': KEYSET,
    'offset: the early request is page 1 with the page size': PERSIST,
    'an early request that is not the runtime\'s first page is not taken: the runtime requests the page itself': KEYSET,
    'cache: the cached first page shows at once, the early response revalidates it': KEYSET,
    'page-model, offset mode with offset-param: the early file asks for the URL\'s page as the items to skip; the runtime takes it and pages on from there': PERSIST,
    'keyset with offset-param starts at page 1, whatever the URL says (`page-model` is for offset lists)': KEYSET,
  },
  'test/behaviour/early-per-resource.test.ts': {
    'the page module takes over what the early script painted and renders the rest when b loads': FIRST_PAINT,
  },
  'test/behaviour/early-renderer.test.ts': {
    'an embedded use renders in the first paint through the early renderer, and the instance keeps it': FIRST_PAINT,
    'without the data in the page, the early script leaves the root to the script, which renders at mount': FIRST_PAINT,
    'a renderer that returns false or throws leaves the root to the script': FIRST_PAINT,
  },
  'test/behaviour/early-requests-closed.test.ts': {
    'a request whose `when` the initial state makes false: not in the early file, and made by the page module when the state lets it': EARLY,
    'a `when` the initial state makes true: requested early, once, and taken by the page module': EARLY,
    'what the early script may see differently keeps the request early: a stored value, the URL, a call': PERSIST,
    'a selection persisted through a child state\'s copy of the object: nothing stored, no request; stored, its detail is requested from the head script': PERSIST,
    'a `when` over a field its state literal names twice: requested early, once, and taken by the page module': EARLY,
  },
  'test/behaviour/early-row-texts.test.ts': { '*': FIRST_PAINT },
  'test/behaviour/early-text-takeover.test.ts': { '*': FIRST_PAINT },
  'test/behaviour/empty-state.test.ts': {
    'over a fetched resource > a background `refresh`: silent, so the empty state stays': REFRESH,
    'over a fetched resource > a `for` fan-out: once every source answered, and once its list is known to be empty': EACH,
    'first paint > never while data is on its way: the early file paints the loading branch, not the empty state': FIRST_PAINT,
    'first paint > over state the early file knows: painted early, and adopted': FIRST_PAINT,
  },
  'test/behaviour/first-paint.test.ts': {
    'the page module takes the first paint over without changing it, and adopts the early branch': FIRST_PAINT,
    'an early branch that is not the one to show is replaced': FIRST_PAINT,
    'rows over embedded data render early, and the page module adopts them: the same nodes, nothing removed or rewritten': FIRST_PAINT,
    'early rows whose nested if/else and lists rendered early are adopted with every binding: the else branch, elements after a nested template, and all their nodes go with the row': FIRST_PAINT,
  },
  'test/behaviour/fold.test.ts': {
    'a folded value the browser still reads is written once, as embedded data > a value the early file reads stays in the head; one only the page module reads is at the end of the body': FIRST_PAINT,
    'a folded value the browser still reads is written once, as embedded data > the early script reads the value: its state is made with every field, a stored model shows it and a branch over another field is as its initial value says': FIRST_PAINT,
    'a folded value the browser still reads is written once, as embedded data > at run time and in the first paint: the value, a copy per state': FOLD,
  },
  'test/behaviour/forms.test.ts': {
    'data-sn-options on a text field: arrows mark an option, Enter and Tab pick it, Escape dismisses': OPTIONS,
    'dismiss bubbles to a form handler and is cancelable: an input can keep it': OPTIONS,
    'data-sn-options without an id on a text field controls the nearest listbox around the input': OPTIONS,
    'data-sn-options on a text field: aria-activedescendant follows the mark, options get ids': OPTIONS,
    'data-sn-options on a menu: it takes the focus, arrows, Home and End mark, Enter and Space click, the mark stays': OPTIONS,
    'data-sn-options: Escape on a list with nothing to close goes on, so a dialog around it closes': OPTIONS,
    'data-sn-options across: ArrowRight and ArrowLeft with aria-orientation="horizontal"; a tabindex of its own stays': OPTIONS,
  },
  'test/behaviour/href.test.ts': {
    'a link in every way > first paint: the early script fills a template over a persisted value, the page module takes it over': PERSIST,
  },
  'test/behaviour/http1.test.ts': {
    'a stream on another transport (here a mock) is not reported': STREAMS,
  },
  'test/behaviour/keyless-list.test.ts': {
    'the empty value > before the page module > embedded data that is `null`: `[]` early and in the page module': FIRST_PAINT,
  },
  'test/behaviour/lets.test.ts': {
    'a let over a helper: its expression, at every read > an <sn-sync> mapping reads the let': STREAMS,
    'first paint and takeover > early, then a handler after the takeover that changes its input and reads it sees the new value': FIRST_PAINT,
    'first paint and takeover > the takeover changes nothing (primitive arguments)': FIRST_PAINT,
    'first paint and takeover > the takeover changes nothing (an object argument, new objects at every call: rows adopted by position)': FIRST_PAINT,
    'a let may wait for a lazy helper module > undefined until the module arrives; its arrival renders what reads the let; a module without the package stays ordinary': LAZY_HELPERS,
    'a let may wait for a lazy helper module > a failed load takes the unhandled-error path, once; the let stays undefined': LAZY_HELPERS,
    'a let may wait for a lazy helper module > SN324 per module: anywhere but a let or a prop, with the hint; the module is not imported by the page': LAZY_HELPERS,
    'the locale, and results that are their arguments > a locale that changes between the early file and the takeover': FIRST_PAINT,
    'the locale, and results that are their arguments > a let over a namespace helper that reads the locale itself: the new language': LOCALES,
    'the locale, and results that are their arguments > the same, early and after the takeover': FIRST_PAINT,
    'memo(): the app\'s way to keep an expensive helper\'s result > a memoized helper in a let: parsed once for each body, early and after the takeover; its result frozen and shared': FIRST_PAINT,
  },
  'test/behaviour/navigate-commit.test.ts': {
    'navigate() to another query renders `$url`, the URL committed after the handler starts (true)': NAVIGATION,
    'navigate() to another query renders `$url`, the URL committed after the handler starts (false)': NAVIGATION,
    'before the URL is committed, a `$url` write builds on the URL navigated to, and a navigation back is not dropped': NAVIGATION,
  },
  'test/behaviour/navigate-event.test.ts': {
    'typing waits to commit, then a link to this page: the guards are asked once': NAVIGATION,
    'the link a navigation comes from is its trigger, with `sourceElement` or without it (true)': NAVIGATION,
    'the link a navigation comes from is its trigger, with `sourceElement` or without it (false)': NAVIGATION,
  },
  'test/behaviour/navigate-guard.test.ts': {
    'the handler sees every navigation: its kind, where to, and what started it': NAVIGATION,
    '$event.preventDefault() refuses a navigate() call and a link; once allowed, they go': NAVIGATION,
  },
  'test/behaviour/navigate.test.ts': {
    'to this page with only parameters it reads changed: in the page, a new entry, and the list follows': QUERY_LINKS,
  },
  'test/behaviour/navigation-chain.test.ts': {
    'navigate(): an intent with its source, kind and trigger; no decision, the page loads': NAVIGATION,
    'a decision runs, once, and nothing loads; a run that cannot (false) is a load, by the core': NAVIGATION,
    'every handler is asked; the first decision is the one that runs': NAVIGATION,
    'deciding runs nothing (next-page data asks), and observers see only what goes': NAVIGATION,
    'links: a plain click is an intent; a decision prevents the default, none leaves it to the browser': NAVIGATION,
    'Back and Forward: a traversal intent first; decided, `$url` is not read again': NAVIGATION,
    'handlers are asked in their rank, not in the order they were added': NAVIGATION,
    'a guard refuses when the navigation goes: nothing runs, nothing loads; deciding asks no guard': NAVIGATION,
  },
  'test/behaviour/optimistic-edit.test.ts': { '*': OPTIMISTIC },
  'test/behaviour/optimistic.test.ts': {
    'a successful request keeps its optimistic change > success commits the layer; failure rolls it back': STREAMS,
    'a successful request keeps its optimistic change > `then` writes win over the committed change': STREAMS,
    'a successful request keeps its optimistic change > a committed remove keeps the total down': STREAMS,
    'a successful request keeps its optimistic change > a server event during the request: both changes stay; a later event wins': STREAMS,
    'a successful request keeps its optimistic change > a load that answers after the success replays the change on its (older) response': STREAMS,
    'overlapping layers on one item, settling out of order > the newer succeeds first: it waits for the older, so the newest change stays on top': STREAMS,
    'overlapping layers on one item, settling out of order > the newer succeeds, the older fails: the newer change stays': STREAMS,
    'overlapping layers on one item, settling out of order > the older succeeds, the newer fails: the older change stays': STREAMS,
    'overlapping layers on one item, settling out of order > a server event wins over a succeeded change still waiting for an older one': STREAMS,
    'concurrency > queue: each queued request commits or rolls back its own layer': STREAMS,
    'concurrency > latest: a replaced waiting action is rolled back, the last one commits': STREAMS,
    'concurrency > block: a blocked trigger adds no layer': STREAMS,
    'islands: app.optimistic() keeps the change when `run` resolves': OPTIMISTIC_API,
    'data-sn-attr sets the live form state > a checkbox the user clicked unchecks when its optimistic change rolls back': OPTIMISTIC,
    'rows of a list sinter cannot trace to a resource (a helper\'s result) > keep their elements through a patch: the resource key, not the replaced object': OPTIMISTIC,
    'rows of a list sinter cannot trace to a resource (a helper\'s result) > a failed change reaches the page\'s sn-error handler, also from a row the optimistic remove took away': OPTIMISTIC,
  },
  'test/behaviour/page-lang.test.ts': {
    '<html lang="de">: the first paint and the live page write the date and number in German; $locale is "de"': FIRST_PAINT,
    'no lang: the engine\'s default, as before (and the last page\'s language does not carry over)': EMBED,
    'a locale source the app configures wins over <html lang>, and does not carry over to the next render': EMBED,
    'dev warning 35: text formatted in <html lang> at build while the app\'s locale source says another': FIRST_PAINT,
    'a test\'s own locale source survives a render with messages (render() drops only what it set)': EMBED,
  },
  'test/behaviour/paginate.test.ts': {
    'keyset pagination moves with cursors and tracks positions': KEYSET,
    'refetch repeats the current page exactly': STREAMS,
    'append mode keeps loaded items and refetches them in one request': STREAMS,
    'directions: the server names the directions its own way': KEYSET,
    'jump: keyset pages jump with an offset, then continue by cursor': KEYSET,
    'page() with a computed direction; a page number or other value where it cannot go is refused, with no request': KEYSET,
    'cursor fields that are null are left out, like URL template parameters': KEYSET,
    'an empty next page shows no positions; offset prev on page 1 and next on the last page do nothing': KEYSET,
    'page() does nothing past the ends: prev without hasPrev, next without hasNext, in every mode; first and last always load': KEYSET,
    'page() before the first load has come back does nothing for prev and next': KEYSET,
    'embedded data is the first page: positions, total and the next cursor come from it, with no request': KEYSET,
    'offset mode: embedded data is page 1, and page(3) asks for page 3': EMBED,
    'page-model with embedded data: the data is the URL\'s page (here 3 of 3), and paging goes on from it with the items to skip': EMBED,
    '`more`: the server says whether there are more items > keyset: exact in both directions, without a total': KEYSET,
    '`more`: the server says whether there are more items > without `more`, a full last page offers a next page that is empty': KEYSET,
  },
  'test/behaviour/prefetch.test.ts': {
    'resting on a link requests the page\'s data; the page shows it at once, then revalidates': PREFETCH,
    'a touch waits as a hover does; a scroll that starts on a link (pointercancel) requests nothing': PREFETCH,
    'passing over a link quickly requests nothing; a mouse press requests at once': PREFETCH,
    'a link followed again soon is not requested twice': PREFETCH,
    'a mutation drops what was prefetched, and a prefetch that overlapped one is not kept': PREFETCH,
    'resources of the next page that read different parts of one response share one request': PREFETCH,
    'data this page has from the same request is handed over without a request': PREFETCH,
    'the target page\'s array parameters are read as lists': PREFETCH,
    'a paginated resource is prefetched at the page the link names, and the next page shows it, then revalidates': PREFETCH,
    'keyset and append lists are prefetched at their first page only': PREFETCH,
  },
  'test/behaviour/pure-helpers.test.ts': {
    'dev warning 37: a helper called in a handler changed an argument > names the helper and each path it changed, once, with the hint; no warning 36 or 15 for the same change': DEV,
  },
  'test/behaviour/query-links.test.ts': {
    'a link that changes only parameters the page reads stays in the page: one entry, the list follows': QUERY_LINKS,
    'what loading the URL would show: a filter and a page show that page; a filter alone starts at 1': QUERY_LINKS,
    'a link to the current URL changes nothing; a `#hash` is the browser\'s, in the new entry': QUERY_LINKS,
    'typing waits to commit, then a link: the typed query gets its own entry first': QUERY_LINKS,
    'pending typing is committed before the link is compared: `?` clears the search, the typed URL is no duplicate': QUERY_LINKS,
    'array parameters through a link; a handler that writes $url without preventing: the link\'s query wins': QUERY_LINKS,
    '<area href>, target="_self" and a link in a row stay in the page; the address bar\'s #hash with the same query is the browser\'s': QUERY_LINKS,
    'a history call the browser refuses: the link loads': QUERY_LINKS,
    'a list parameter is a list right after a same-page navigation, before the next render': QUERY_LINKS,
  },
  'test/behaviour/reactivity-fuzz.test.ts': { '*': STREAMS },
  'test/behaviour/recursion.test.ts': {
    'a tree renders at any depth from one definition in the head': HEAD,
    'patch, remove and upsert along the path, at any depth': NESTED,
    'write-through at any depth > the response patches the nested item it is about; a DELETE of its URL removes it': WRITE_THROUGH,
    '<sn-component use>: dev builds warn about a value outside the candidates, once per value; not with data-sn-else': DEV,
  },
  'test/behaviour/refocus.test.ts': {
    'a toggle: the other branch\'s button with the same id keeps focus, both ways': OPTIMISTIC,
    'focus somewhere else is left alone; a swap without the focused element moves nothing': OPTIMISTIC,
    'a bound id in a list row: the row\'s own twin, not another row\'s': FOCUS,
  },
  'test/behaviour/refresh.test.ts': {
    'reloads in the background once the last load is `refresh` old': REFRESH,
    'any load starts the clock again: a stream that keeps the resource current leaves nothing to refresh': STREAMS,
    '`refresh()` and other loads that show `loading` still show it': REFRESH,
    'paused while the page is hidden; a refresh that fell due runs when it is shown again': REFRESH,
    'shown again before a refresh fell due: nothing is requested early': REFRESH,
    'nothing is refreshed while `when` is falsy; the next load starts the clock again': REFRESH,
    'a response with the version of the data shown is not stored again or re-rendered; `then` runs as for any load': REFRESH,
    '`Last-Modified` serves as the version without an `ETag`': REFRESH,
    'a change to the data since (a server event) makes the next response count, whatever its version': STREAMS,
    'on a page with a stream, the version check applies to every reload, not only refreshes': STREAMS,
    'a 304 that reaches the page (middleware sent the condition) keeps the data': REFRESH,
    'failures retry later with a growing wait, and are reported once until a load succeeds': REFRESH,
    'an `each` resource refreshes every source': EACH,
  },
  'test/behaviour/remote-images.test.ts': {
    'a fixed box from the stylesheets: 1x/2x/3x through the template, cover crop with {h}; other origins as they are': IMAGES,
    'without a cover template, a cover box is resized by width only; {url:raw} and {q}': IMAGES,
    'a fluid API image in a max-width container: sizes and widths from the bound': IMAGES,
  },
  'test/behaviour/rendering.test.ts': {
    'resources with the same src share one request': DEDUPE,
    'embedded data replaces the first request': EMBED,
    'an empty placeholder (the server that fills it did not) is no data: the page requests it, with no warning; invalid JSON still warns': EMBED,
    '$now refreshes every minute; helpers format with the locale': NOW,
    'relative() follows $now: "2 minutes ago" moves on without $now in the binding': NOW,
    '$locale assignment re-runs locale-dependent bindings': LOCALES,
    'persisted models restore from storage': PERSIST,
    'render() keeps <html> attributes: persisted state on <html> is read from <body>': PERSIST,
    'a dialog an event is closing keeps its content while it closes; it renders if the close was prevented': DIALOGS,
    'bindings in a closed dialog wait for it to open; bindings outside it do not': DIALOGS,
    'a dialog inside a row template defers the bindings inside it': DIALOGS,
    'an array as a whole query value is a repeated key; empty, it leaves the key out': DEDUPE,
    'an array as a URL path value is refused': DEV,
    'a locale change re-sorts an ordered resource': LOCALES,
  },
  'test/behaviour/repeat-helpers.test.ts': {
    'warning 38: a helper called with the same arguments again and again while the page renders > a let of the page read by every row: the helper, its calls, the time of the repeats, the let and memo()': DEV,
    'warning 38: a helper called with the same arguments again and again while the page renders > an argument memo() cannot key (an array of objects): the message names it': DEV,
    'warning 38: a helper called with the same arguments again and again while the page renders > once a helper, however often it happens again; another helper has its own': DEV,
    'warning 38: a helper called with the same arguments again and again while the page renders > different arguments at every call: nothing, whatever the calls cost': CALLS,
    'warning 38: a helper called with the same arguments again and again while the page renders > cheap repeats, and a few slow ones, stay under the limits; the limits are the test\'s to set': DEV,
    'warning 38: a helper called with the same arguments again and again while the page renders > many repeats of a helper that costs less than memo() would: nothing': DEV,
    'warning 38: a helper called with the same arguments again and again while the page renders > the renders that follow each other add up; renders further apart than the gap do not': DEV,
    'warning 38: a helper called with the same arguments again and again while the page renders > with memo() the repeats cost nothing: no warning': DEV,
  },
  'test/behaviour/reserve.test.ts': {
    'not for a list the build cannot count (a filter), nor one the page embeds': EMBED,
  },
  'test/behaviour/resource-then.test.ts': {
    '<sn-resource then> > runs after each load, with the store, $meta and $result current; state writes re-render': STREAMS,
    '<sn-resource then> > a failed load does not run it; the next successful one does': STREAMS,
    '<sn-resource then> > a superseded load does not run it; only the response that is stored does': STREAMS,
    '<sn-resource then> > not for the cached data shown at once; after the revalidation': STREAMS,
    '<sn-resource then> > embedded data counts as the first load': EMBED,
    '<sn-resource then> > `each`: once per source that answers, with that source\'s items': STREAMS,
  },
  'test/behaviour/retry.test.ts': {
    'without a policy a write is sent once and carries no key': OPTIMISTIC,
    'a network error waits, probes the session, and sends again with the same key': OPTIMISTIC,
    'each trigger has its own key': OPTIMISTIC,
    'a probe that keeps failing waits longer; a 401 ends the write': OPTIMISTIC,
    'a 5xx is a failed try: no probe; the policy gives up after its retries': OPTIMISTIC,
    'other 4xx fail at once': OPTIMISTIC,
    '429 waits for Retry-After, and fails at once when that is after the last allowed try': OPTIMISTIC,
    'a retried DELETE that finds nothing succeeded; a first try that finds nothing fails': WRITE_THROUGH,
    '`latest`: a newer trigger replaces the write waiting for a retry': OPTIMISTIC,
    'leaving the page asks while a write waits': OPTIMISTIC,
    '`online` ends the wait': OPTIMISTIC,
    'maxAge: no new try once it has passed': OPTIMISTIC,
    'an unknown policy fails the action; with no retry policies configured, the write is sent once': OPTIMISTIC,
    '`retry.get`: loads are retried, background refreshes are not': REFRESH,
    '`retry.get` leaves background refreshes of an `each` resource to `refresh` too': EACH,
    'a call with a policy: each request it sends follows it, with a key of its own; the function runs once': RETRY,
  },
  'test/behaviour/return.test.ts': {
    'pageshow after a bfcache restore and online refetch the resources; an embedded or `when`-false one is not requested': RETURN,
    'a resource a stream feeds is refetched by the stream module on reconnect, not twice': STREAMS,
  },
  'test/behaviour/row-focus.test.ts': {
    'deleting the focused row moves the focus to the same button in the next row': OPTIMISTIC,
    'the last row: the previous row; the only row: the list, made focusable': OPTIMISTIC,
    'a row another change removes: its link\'s focus goes to the next row\'s link; focus elsewhere stays': FOCUS,
  },
  'test/behaviour/run.test.ts': {
    'run(): starting an action from a handler > <sn-resource then> runs a call: the optimistic change shows at once, is kept on success': OPTIMISTIC,
    'run(): starting an action from a handler > a target in a data-sn-if branch that does not render: nothing, with a dev warning': DEV,
    'run(): starting an action from a handler > works from <sn-event then> and returns nothing': STREAMS,
    'run() in sinter check > an optimistic change that throws is the page\'s error, not an uncaught one': OPTIMISTIC,
    'data-sn-when: an action starts only where it holds > run(), a click and a debounced trigger: nothing is sent, nothing is asked, no optimistic change while it is false': OPTIMISTIC,
  },
  'test/behaviour/security.test.ts': {
    'injection > embedded data outside <head> is ignored': EMBED,
    'prototype pollution > patch fields and form names drop __proto__, constructor, prototype': RES_HANDLE,
  },
  'test/behaviour/selection.test.ts': {
    'a selection change re-evaluates only the rows it concerns; the result is the same as evaluating every row': SELECTION,
  },
  'test/behaviour/shared-templates.test.ts': {
    'templates shared by several definitions > the copies are kept once, and read their definition\'s props as `$pp`': APP_IR,
    'templates shared by several definitions > a string that spells a definition\'s props name is not renamed with it': APP_IR,
  },
  'test/behaviour/signed-in.test.ts': {
    'the page module > a condition over $url: only when it holds, also when a change makes it hold': SIGNED_IN,
    'the page module > a 401 that takes the token sends the visitor on; signOut() leaves it to the handler': SIGNED_IN,
    'the early script > signed out: to sign in before anything renders or is requested': FIRST_PAINT,
    'the early script > signIn a path: to it, the return URL stored as loginRedirect stores it': FIRST_PAINT,
    'next-page data > a guarded page\'s data is not requested ahead while signed out': PREFETCH,
  },
  'test/behaviour/speculation.test.ts': {
    'a prerendered page loads, connects its streams once shown, and refetches then': STREAMS,
    'a page that is not prerendered connects at once and loads once': STREAMS,
    'dev builds warn when the CSP blocked the inline rules (a report from before mount)': DEV,
  },
  'test/behaviour/store-functions.test.ts': {
    'merge(item) and remove(item) > optimistic: the layer acts on the source and rolls back': OPTIMISTIC,
  },
  'test/behaviour/strict.test.ts': {
    'a runtime warning rejects the call that ran it; warnings() has it either way': DEV,
    'SINTER_STRICT turns it on, and `strict: false` off again': DEV,
  },
  'test/behaviour/sync.test.ts': {
    'server events upsert, patch and remove': STREAMS,
    'an event without the item refreshes through its second <sn-event> (when); refreshes coalesce': STREAMS,
    'names islands listen to are subscribed on every connect: while open, while retrying, after a reconnect': STREAMS,
    'islands receive every server event, mapped or not': STREAMS,
    'reconnect goes through the session probe and refetches once': STREAMS,
    'the first open reloads, quietly, what the page loaded before it: the events sent meanwhile were missed': STREAMS,
    'a load still in flight when the stream first opens is not asked again': STREAMS,
    'a resource that has not loaded (its `when` false) is not loaded by the first open': STREAMS,
    'network errors back off and probe again; offline is not logged out': STREAMS,
    'a 401 from the probe leads to login and no reconnect': STREAMS,
    'pagehide closes the stream; pageshow probes and reconnects': STREAMS,
    'a stream that fails while the probe succeeds backs off: no probe-and-reconnect loop': STREAMS,
    'a server that accepts and closes at once backs off too, with or without the probe': STREAMS,
    'a connection that stayed open reconnects at once again when it drops, its backoff back at 1 s': STREAMS,
    'optimistic layers: overlapping actions and server events mid-flight': STREAMS,
    'islands use app.optimistic() with the same layers': OPTIMISTIC_API,
    '<sn-sync> inside a state element: src and event expressions read that state': STREAMS,
    '<sn-event> reads data-sn-let names around the sync in when and then, beside the payload, $event': STREAMS,
    '<sn-sync>s that share a stream URL share one connection, and all their events apply': STREAMS,
    '<sn-sync>s with different stream URLs keep their own connections': STREAMS,
    '`then` on <sn-event> runs after the change, with the payload and the sync\'s state in scope': STREAMS,
    '`then` without resource and op only runs the handler; `when` gates it; a payload that cannot apply skips it': STREAMS,
    'server events render with the next frame: a burst renders once; a handler still renders at once': STREAMS,
    'a hidden page renders server events in a microtask (no frames come)': STREAMS,
    '$meta.<resource>.live: connecting, open, retrying while the probe waits, open again; null for a resource no stream feeds': STREAMS,
    '$meta.<resource>.live is the worst state of the streams feeding the resource': STREAMS,
    '$meta.<resource>.live is connecting while the stream has not opened': STREAMS,
    'heartbeat: a stream silent for twice its heartbeat reconnects and reloads, quietly': STREAMS,
    'heartbeat: the name is subscribed on every connect, with no <sn-event> mapping it': STREAMS,
    'heartbeat: a hidden page is not reconnected; shown again after the silence, it reconnects at once': STREAMS,
    'heartbeat: a server slower than its heartbeat does not loop: forced reconnects back off': STREAMS,
    'going online reconnects an open stream and reloads what it feeds; with or without a heartbeat': STREAMS,
    'going online cuts a waiting reconnect short': STREAMS,
  },
  'test/behaviour/text-null.test.ts': {
    'null and undefined are empty text: early, at takeover and over constants': FIRST_PAINT,
  },
  'test/behaviour/toggle-concurrency.test.ts': { '*': OPTIMISTIC },
  'test/behaviour/token.test.ts': {
    'the token on requests > a token stored by a response the config names is used at once; the page-load cache and persisted state go': WRITE_THROUGH,
    'the token on requests > an action\'s 401 to a token replaced meanwhile is sent again with the new one, and stays on the page': WRITE_THROUGH,
    'the token on requests > an action\'s 401 that nothing shows goes to the sign-in page, with the return URL, signed in or out': WRITE_THROUGH,
    'the token on requests > a 401 the page shows stays on the page: a form that reads `$error`, a `data-sn-catch`, a sign-in form sent without a token': WRITE_THROUGH,
    'the token on requests > on an API at a relative base: an action\'s 401 signed out goes to the sign-in page; signOut() loads its resources again': WRITE_THROUGH,
    'the first paint > signed out is known before the page module: the early script renders the signed-out branch, and the page module keeps it': FIRST_PAINT,
    'the first paint > with a token stored: loading, not signed out': FIRST_PAINT,
  },
  'test/behaviour/transition-types.test.ts': {
    'page loads: the types on the browser\'s transition, on the page left and on the next': TRANSITION,
  },
  'test/behaviour/transition.test.ts': {
    'the followed row\'s element and the next page\'s element of the same name morph; the names go after': TRANSITION,
    'a link to elsewhere, or a navigation the click did not start, names nothing; back names a detail page\'s one element': TRANSITION,
    'a pending name older than PENDING_MAX is ignored (a page without the feature never took it)': TRANSITION,
    'with reduced motion asked for, nothing is named on either page and no pending name is kept': TRANSITION,
    'a swap holds its reveal until the element of the pending morph renders from the page\'s first response': TRANSITION,
    'a swap holds its reveal REVEAL_MAX at most, and not at all with the element there, no requests out or no morph pending': TRANSITION,
    'a transition aborted while it runs (the page navigates away) leaves no unhandled rejection': TRANSITION,
  },
  'test/behaviour/url-history.test.ts': {
    'a history call the browser refuses: a warning, $url keeps the value': APP_HOOKS,
    'first paint: a model on $url is filled before the page module': FIRST_PAINT,
  },
  'test/behaviour/wrapper-fuzz.test.ts': { '*': FIRST_PAINT },
  'test/behaviour/ws.test.ts': { '*': STREAMS },
};

/** Run on the next back end with what later tasks generate left out (`todo: 'skip'`): reviewed, they do not use it. */
export const WITHOUT: Record<string, string[]> = {
  'test/behaviour/early-closed.test.ts': [
    'a field its state literal names more than once is not known to start as written > `__proto__` in the state literal: the first paint is what the page module renders',
  ],
  // (at mount, task 1.15: no 401 and no `$url` change in this test)
  'test/behaviour/signed-in.test.ts': [
    'the page module > no token: to sign in, in the current entry, with the return URL; a token: stays',
  ],
};

/** A test's key: its describe titles and its title. */
export const testName = (titles: string[]): string => titles.join(' > ');

/** Why `file`'s test `name` is skipped on next, or null. */
export function skipOf(file: string, name: string): Reason | null {
  const f = SKIPS[file];
  const r = f?.[name] ?? f?.['*'] ?? null;
  return r;
}

/** Whether `file`'s test `name` runs with what later tasks generate left out. */
export const runsWithout = (file: string, name: string): boolean => !!WITHOUT[file]?.includes(name);

/** A reason as the skip shows it. */
export const label = (r: Reason): string =>
  r.why == 'early' ? `next: main's early script: ${r.note}` : r.why == 'later' ? `next: later-phase feature (${/^\d/.test(r.task!) ? `task ${r.task}` : r.task}): ${r.note}` : `next: interpreter internals: ${r.note}`;
