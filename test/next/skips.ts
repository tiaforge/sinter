// The behaviour tests that do not run on the next back end yet (docs/proposals/next-backend.md §4.1, §6 task 1.9):
// `SINTER_BACKEND=next npx vitest run test/behaviour` skips them (test/next/skips-setup.ts), each for a reviewed reason
// of one of four kinds:
// - `early`: it tests main's early script (`render({ firstPaint })`, the early chunk): the next back end has none; its
//   inline script and CSS branches have their own tests (tasks 1.15, 1.16);
// - `later`: it needs a feature a later task generates (the task, or the phase that has none yet); the generator's own
//   "does not generate … yet" names it when such a test runs;
// - `internals`: it tests how main's interpreter works, not what a page shows;
// - `build` (test/vite): it reads what main's build writes (its page modules and chunks, dictionary files, log lines),
//   where the next back end writes other files for the same page (a head, draw, first and rest script per page).
// Keyed by file, then by test name (its describe titles and its title, joined by ` > `); `'*'`: every test of the
// file. A test that passes on next is never listed; `test/next/skips.test.ts` checks the list against the files.
//
// `WITHOUT` lists tests that run with what a later task generates left out (the generator's `todo: 'skip'`): each one
// reviewed, the page needs that feature (task 1.11's persisted model was one, in a test that kept a state field a binding) and the test never
// uses it. A test that needs an unimplemented feature is skipped, never passed without it.
//
// `SINTER_NEXT_SKIPS=off` runs every test (to review the list); `SINTER_NEXT_TODO=skip` leaves out what later tasks
// generate in every test (to find `WITHOUT` candidates).

export type Why = 'early' | 'later' | 'internals' | 'build';
export interface Reason {
  why: Why;
  /** `later`: the task (`1.10`) or phase (`phase 2`) that brings it */
  task?: string;
  note: string;
}

const early = (note: string): Reason => ({ why: 'early', note });
const later = (task: string, note: string): Reason => ({ why: 'later', task, note });
const internals = (note: string): Reason => ({ why: 'internals', note });
const build = (note: string): Reason => ({ why: 'build', note });

// main's early script
const FIRST_PAINT = early('`render({ firstPaint })`: main\'s early chunk before the page module');
const EARLY = early('main\'s early script (its requests taken by the page module)');
// later tasks
const STREAMS = later('phase 3', 'server-event streams (`<sn-sync>`)');
const PREFETCH = later('phase 3', 'next-page data (prefetch.ts)');
const BACK = later('phase 3', 'Back restores a page\'s resources as they were left (without `cache`)');
const TRANSITION = later('phase 3', 'view transitions between pages');
const NAVIGATION = later('phase 3', 'the navigation chain (links.ts): `sn-navigate` handlers and guards, `navigate()` to this page');
const PROPS = later('none yet', 'a component whose props are equal values again keeps its subtree (main\'s props comparison): no task yet');
// main's interpreter
const ANCHORS = internals('main\'s anchors of a row that is one branch (an empty comment per row): the next back end gives the branch its own');
const MARKS = internals('main\'s symbol marks on elements: the next back end keeps its own properties');
const HEAD = internals('main\'s head templates: the next back end keeps a page\'s templates in its module');
const SELECTION = internals('counts the evaluations of main\'s selection index');
const APP_IR = internals('reads main\'s `app.ir` / `app.fns`');
const CALLS = internals('counts a helper\'s calls at mount: the wire pass evaluates each binding again (§2.3), so a page calls it twice');
// the build (test/vite)
const BUILT_EARLY = early('main\'s built early file and head scripts (values, texts, tables, fonts and requests placed for them)');
const SWAP = later('phase 3', 'page swaps (swap.ts): a page swapped in, its dictionary and kept elements');
const FILE_RES = later('phase 2', '`file:` resources (gen: "phase 2")');
const APP_CHECKS = later('none yet', 'the build\'s checks of the app\'s modules (SN206, SN208, SN324, SN325, SN346, SN350, SN521; `strict` warnings): main\'s Vite transform runs them, the next back end\'s page builds do not; no task yet');
const TRUSTED = later('none yet', 'Trusted Types: the next back end parses its templates with innerHTML, main keeps them in head templates; no task yet');
const PRELOAD = later('none yet', '`data-sn-preload` of a lazy package\'s chunk (a modulepreload in the page\'s head): no task yet');
const LAZY_STALE = later('none yet', 'a chunk the app\'s own `import()` cannot load is a stale page: no task yet');
const SOURCE_MAPS = later('none yet', 'the page bundle\'s source map lists the HTML: no task yet');
const BUILD_FILES = build('main\'s page modules and chunks (the page bundle, its runtime names, the early file)');
const DICTIONARY = build('main\'s dictionary files and dictionary element: the next back end compiles a page\'s texts into its scripts');
const COMPILE_HINTS = build('main\'s compile hint on the core\'s chunk');
const BUILD_LOG = build('main\'s build log lines (what a page ships, defers and weighs)');

/** Skipped on the next back end, by file, then by test name (`'*'`: the whole file). */
export const SKIPS: Record<string, Record<string, Reason>> = {
  // the recipes' tests (docs/recipes), in the gate's behaviour run (docs/proposals/next-backend.md §4.2)
  'docs/recipes/first-paint.test.ts': {
    'the page module takes over without changing what was shown, then fills in data': FIRST_PAINT,
  },
  'docs/recipes/offline-draft.test.ts': {
  },
  'docs/recipes/partial-events.test.ts': {
    'an event with the item applies it; one without reloads the list': STREAMS,
  },
  'docs/recipes/signalr.test.ts': {
    'applies hub messages to the list': STREAMS,
  },
  'docs/recipes/sse-sync.test.ts': {
    'applies server events to the list': STREAMS,
    'a removed person closes the dialog that shows them': STREAMS,
  },
  'docs/recipes/url-pagination.test.ts': {
  },
  'test/behaviour/alias-event-detail.test.ts': {
  },
  'test/behaviour/alias-resource.test.ts': {
  },
  'test/behaviour/alias-script-state.test.ts': {
  },
  'test/behaviour/anchors.test.ts': {
    'reserved comments: only the exact anchor forms > the page: author comments beside and in a list are left alone, by the runtime and the early script': FIRST_PAINT,
    'the runtime > a branch and its else, rows whose content renders nothing': ANCHORS,
    'the runtime > a recursive component whose props are the same values again does not render its subtree again; another value does': PROPS,
    'the runtime > a tree replaced by a copy of the path to a change: that path renders again, the components beside it whose props are the same do not': PROPS,
    'the runtime > a copy of the path through a component used inside itself, with tree slots: what is beside the path does not render again': PROPS,
    'first paint and takeover > the early script renders the rows between the comments, and the page module adopts them: the same nodes': FIRST_PAINT,
    'first paint and takeover > an early render that failed (nodes between the comments, no mark on the start) is cleared, not doubled': FIRST_PAINT,
    'first paint and takeover > a stripped, duplicated or unpaired anchor is a dev warning': FIRST_PAINT,
  },
  'test/behaviour/apis.test.ts': {
  },
  'test/behaviour/apply.test.ts': {
  },
  'test/behaviour/branch-text-loop.test.ts': {
    'early, then the page module': FIRST_PAINT,
    'an early branch with a nested if and a loop, adopted, then refreshed': FIRST_PAINT,
  },
  'test/behaviour/cache.test.ts': {
    'confirmed changes are written on pagehide; optimistic ones are not': STREAMS,
    'Back to a page restores its resources as they were left, without `cache`, then revalidates': STREAMS,
    'Back ignores `cache`\'s age; a paginated list comes back at its page; a POST resource is not kept': BACK,
    'what Back restores is gone after a 401 and after clearStored()': BACK,
  },
  'test/behaviour/call.test.ts': {
  },
  'test/behaviour/component-fuzz.test.ts': { '*': FIRST_PAINT },
  'test/behaviour/component-scripts.test.ts': {
  },
  'test/behaviour/components.test.ts': {
    'slot content the build decides or unrolls stays its writer\'s > a `data-sn-if` the first paint decides: its branch emits the writer\'s events and is outside the box\'s styles': FIRST_PAINT,
    'slot content the build decides or unrolls stays its writer\'s > a loop over a constant list the first paint unrolls: its rows see the writer\'s state and their item': FIRST_PAINT,
  },
  'test/behaviour/compute.test.ts': {
    'the page module > a result for other arguments than the call has now: the module loads and the call is the browser\'s': FIRST_PAINT,
    'the page module > a result that is not usable (not JSON) is dev warning 39, naming the call, and no result': FIRST_PAINT,
    'the page module > a result that is not usable (JSON without `v`) is dev warning 39, naming the call, and no result': FIRST_PAINT,
    'the page module > a result that is not usable (JSON that is no object) is dev warning 39, naming the call, and no result': FIRST_PAINT,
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
  },
  'test/behaviour/dev-errors.test.ts': {
    'a stream event that cannot be applied and `page(…, \'last\')` without a total warn by code, with the same text': STREAMS,
    'an upsert or merge of a resource without `key` that holds a list warns: it changes the whole list': STREAMS,
  },
  'test/behaviour/dev-writes.test.ts': {
  },
  'test/behaviour/each.test.ts': {
    'each: one resource fed by one request per item > loads every source and merges them into one ordered collection': STREAMS,
    'each: one resource fed by one request per item > an empty list is loaded once the list resource is: no requests, loadedAt set': STREAMS,
    'each: one resource fed by one request per item > a new list item adds a source; a removed one drops its items': STREAMS,
    'each: one resource fed by one request per item > a refetch event whose payload names a source reloads only that source': STREAMS,
    'each: one resource fed by one request per item > refresh() reloads every source; refetches in one task share one round': STREAMS,
    'each: one resource fed by one request per item > reloading one source keeps event changes to the others, and replaces its own': STREAMS,
  },
  'test/behaviour/early-closed.test.ts': {
    'a branch the initial state closes: not in the early file, not in the first paint, and it opens with its state': FIRST_PAINT,
    'a page whose only early binding is such a branch keeps an early file, with nothing in it (what a build ties to it stays: fonts after the load)': FIRST_PAINT,
    'a branch the initial state opens stays early, and is taken over': FIRST_PAINT,
    'an else: kept, the else is in the first paint and taken over; an else-if chain: each branch an if of its own, the open one painted': FIRST_PAINT,
    'a persisted model writes the field the branch reads: kept, and the stored value opens it in the first paint': FIRST_PAINT,
    'a field that reads another state\'s field is not known to start as written: kept, and a stored value reaches it in the first paint': FIRST_PAINT,
    'a field its state literal names more than once is not known to start as written > `{ open: false, keep: false, open: true }`: the branch is in the first paint and the takeover writes nothing': FIRST_PAINT,
    'what a stored value reaches through a copy of an object opens the branch in the first paint > a child state copies an object, a persisted model writes into the copy': FIRST_PAINT,
    'what a stored value reaches through a copy of an object opens the branch in the first paint > the branch before the model in the document, and two copies deep': FIRST_PAINT,
    'what a stored value reaches through a copy of an object opens the branch in the first paint > a component keeps the object it is given in its own state, and persists a field of it': FIRST_PAINT,
    'what a stored value reaches through a copy of an object opens the branch in the first paint > an element of a state list, copied and persisted': FIRST_PAINT,
    'what a stored value reaches through a copy of an object opens the branch in the first paint > a form that edits a copy of the page\'s filter, its text persisted: the "clear" button over the filter': FIRST_PAINT,
    'a value the build computed counts as what its JSON gives back > Infinity (an unlimited plan): `!limit` is false over the number, true over the embedded null': FIRST_PAINT,
    'a value the build computed counts as what its JSON gives back > NaN (the mean of no values): `mean == null` over the embedded value': FIRST_PAINT,
    'in a row over embedded data: the branch over state is left out of the row, the one over the item is painted': FIRST_PAINT,
    'in a component: closed in one use and open in another, by the state each use passes or starts with': FIRST_PAINT,
    'Back to the page, its rows from the page cache: the branch is closed as on a load, and the page takes over': FIRST_PAINT,
  },
  'test/behaviour/early-empty-embedded.test.ts': {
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
    'keyset: the early file requests the first page; the runtime takes it (no second request), $meta as after a normal first load; paging goes on': EARLY,
    'offset: the early request is page 1 with the page size': EARLY,
    'an early request that is not the runtime\'s first page is not taken: the runtime requests the page itself': EARLY,
    'cache: the cached first page shows at once, the early response revalidates it': EARLY,
    'page-model, offset mode with offset-param: the early file asks for the URL\'s page as the items to skip; the runtime takes it and pages on from there': EARLY,
    'keyset with offset-param starts at page 1, whatever the URL says (`page-model` is for offset lists)': EARLY,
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
    'what the early script may see differently keeps the request early: a stored value, the URL, a call': EARLY,
    'a selection persisted through a child state\'s copy of the object: nothing stored, no request; stored, its detail is requested from the head script': EARLY,
    'a `when` over a field its state literal names twice: requested early, once, and taken by the page module': EARLY,
  },
  'test/behaviour/early-row-texts.test.ts': { '*': FIRST_PAINT },
  'test/behaviour/early-text-takeover.test.ts': { '*': FIRST_PAINT },
  'test/behaviour/empty-state.test.ts': {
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
  },
  'test/behaviour/forms.test.ts': {
  },
  'test/behaviour/href.test.ts': {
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
    'the locale, and results that are their arguments > a locale that changes between the early file and the takeover': FIRST_PAINT,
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
  },
  'test/behaviour/page-lang.test.ts': {
    '<html lang="de">: the first paint and the live page write the date and number in German; $locale is "de"': FIRST_PAINT,
    'dev warning 35: text formatted in <html lang> at build while the app\'s locale source says another': FIRST_PAINT,
  },
  'test/behaviour/paginate.test.ts': {
    'refetch repeats the current page exactly': STREAMS,
    'append mode keeps loaded items and refetches them in one request': STREAMS,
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
  },
  'test/behaviour/query-links.test.ts': {
  },
  'test/behaviour/reactivity-fuzz.test.ts': { '*': STREAMS },
  'test/behaviour/recursion.test.ts': {
    'a tree renders at any depth from one definition in the head': HEAD,
  },
  'test/behaviour/refocus.test.ts': {
  },
  'test/behaviour/refresh.test.ts': {
    'any load starts the clock again: a stream that keeps the resource current leaves nothing to refresh': STREAMS,
    'a change to the data since (a server event) makes the next response count, whatever its version': STREAMS,
    'on a page with a stream, the version check applies to every reload, not only refreshes': STREAMS,
  },
  'test/behaviour/remote-images.test.ts': {
  },
  'test/behaviour/repeat-helpers.test.ts': {
    'warning 38: a helper called with the same arguments again and again while the page renders > a let of the page read by every row: the helper, its calls, the time of the repeats, the let and memo()': CALLS,
    'warning 38: a helper called with the same arguments again and again while the page renders > different arguments at every call: nothing, whatever the calls cost': CALLS,
  },
  'test/behaviour/reserve.test.ts': {
  },
  'test/behaviour/resource-then.test.ts': {
    '<sn-resource then> > runs after each load, with the store, $meta and $result current; state writes re-render': STREAMS,
    '<sn-resource then> > a failed load does not run it; the next successful one does': STREAMS,
    '<sn-resource then> > a superseded load does not run it; only the response that is stored does': STREAMS,
    '<sn-resource then> > not for the cached data shown at once; after the revalidation': STREAMS,
    '<sn-resource then> > `each`: once per source that answers, with that source\'s items': STREAMS,
  },
  'test/behaviour/retry.test.ts': {
  },
  'test/behaviour/return.test.ts': {
    'a resource a stream feeds is refetched by the stream module on reconnect, not twice': STREAMS,
  },
  'test/behaviour/row-focus.test.ts': {
  },
  'test/behaviour/run.test.ts': {
    'run(): starting an action from a handler > works from <sn-event then> and returns nothing': STREAMS,
  },
  'test/behaviour/security.test.ts': {
  },
  'test/behaviour/selection.test.ts': {
    'a selection change re-evaluates only the rows it concerns; the result is the same as evaluating every row': SELECTION,
  },
  'test/behaviour/shared-templates.test.ts': {
    'templates shared by several definitions > the copies are kept once, and read their definition\'s props as `$pp`': APP_IR,
    'templates shared by several definitions > a string that spells a definition\'s props name is not renamed with it': APP_IR,
  },
  'test/behaviour/signed-in.test.ts': {
    'the early script > signed out: to sign in before anything renders or is requested': FIRST_PAINT,
    'the early script > signIn a path: to it, the return URL stored as loginRedirect stores it': FIRST_PAINT,
    'next-page data > a guarded page\'s data is not requested ahead while signed out': PREFETCH,
  },
  'test/behaviour/speculation.test.ts': {
    'a prerendered page loads, connects its streams once shown, and refetches then': STREAMS,
    'a page that is not prerendered connects at once and loads once': STREAMS,
  },
  'test/behaviour/store-functions.test.ts': {
  },
  'test/behaviour/strict.test.ts': {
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
  'test/behaviour/toggle-concurrency.test.ts': {
  },
  'test/behaviour/token.test.ts': {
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
    'first paint: a model on $url is filled before the page module': FIRST_PAINT,
  },
  'test/behaviour/wrapper-fuzz.test.ts': { '*': FIRST_PAINT },
  'test/behaviour/ws.test.ts': { '*': STREAMS },
  // the build's tests (test/vite)
  'test/vite/back-restore.test.ts': { '*': BACK },
  'test/vite/build.test.ts': {
    'builds a page: rewritten HTML, page module, helpers, namespace members and called actions': BUILD_FILES,
    'next-page data: every page shares one module describing the pages; `prefetch: false` leaves it out': PREFETCH,
    'next-page data with `sinter({ apis })`: the request with its API\'s base and configured shape': PREFETCH,
    '`embed: true`: placeholders for the resources only the URL decides, last in the head; those are not preloaded; `early="off"` and state-dependent ones keep the browser\'s request': BUILT_EARLY,
    'a page that uses data-sn-transition gets the hold script in its own head script, before its page module; others do not': TRANSITION,
    'first paint: a classic head script per page over one shared by every page, before the page module; nothing render-blocking': BUILT_EARLY,
    'first paint: an early binding that checks a URL: the check is in the shared head script once, not in the page\'s': BUILT_EARLY,
    'first paint: an early module\'s dynamic import is inlined, without a deprecated-option warning': BUILT_EARLY,
    'first paint in the dev server: the early script as in builds, one classic script first in the head, the runtime bundled in': BUILT_EARLY,
    'source maps in the dev server: the page and early modules map their expressions to the HTML': BUILD_FILES,
    'source maps in a build with build.sourcemap: the page bundle\'s map lists the HTML': SOURCE_MAPS,
    'messages without localePrefix: a page whose markup has no `m` gets the messages its modules call, in the base language': DICTIONARY,
    'messages: unknown keys, wrong parameters and `m[key]` in a module fail the build': APP_CHECKS,
    'strict: the build\'s warnings fail it after it has run, all of them; `allow` keeps a code a warning': APP_CHECKS,
  },
  'test/vite/compile-hints.test.ts': { '*': COMPILE_HINTS },
  'test/vite/compute.test.ts': {
    'only a page with a computable call loads the lookup; a page whose let only waits loads none of it': BUILD_FILES,
  },
  'test/vite/date-tables.test.ts': { '*': BUILT_EARLY },
  'test/vite/dialog-popover.test.ts': { '*': DIALOGS },
  'test/vite/dictionary-file.test.ts': {
    'the build > a file per page and language, with every entry the page\'s modules call; none for the page whose dictionary is small': DICTIONARY,
    'the build > the head scripts have their messages\' texts (docs/messages.md#messages-in-the-early-script): the page keeps no entry, and no dictionary element': DICTIONARY,
    'the build > a small dictionary (under 1,024 bytes of JSON) stays in the page, whole: no file, no import, no preload': DICTIONARY,
    'the build > the file is asked for with the page: a module preload right after the entry script, after the stylesheets, before the other preloads': DICTIONARY,
    'the build > a change of one text: the dictionary file and the entry chunk that imports it get new names, in that language alone': DICTIONARY,
    'the build > a head script that reaches the messages in a way the build does not read (a package\'s `t(key)`): the page keeps its whole dictionary': DICTIONARY,
    'the build > a head script whose module has another binding named `m` (`catch (m)`): the page keeps its whole dictionary, and the build says why': DICTIONARY,
    'the build > without `localePrefix` (one language), the HTML left as written, source maps and compile hints on: the same, in the base language': DICTIONARY,
    'the build > `sourcemap: \'inline\'`: the map in the entry chunk\'s last comment moves down by the import and the hint too': DICTIONARY,
    'in Chromium, on the built site > a swap to a page with other entries, Back, and Forward: each page\'s messages have their texts': SWAP,
    'in Chromium, on the built site > a page loaded first that has no dictionary file, then a swap to one that has: its texts are there': SWAP,
    'in Chromium, on the built site > the dictionary file arrives a second late: the page module waits for it, the first paint stays as it is, and no message shows its key': DICTIONARY,
  },
  'test/vite/dictionary-lang.test.ts': {
    'a swap from /b/ (lang="EN") to /, the first message called after it': SWAP,
    'a swap from / (lang="en") to /b/, the first message called after it': SWAP,
  },
  'test/vite/dictionary-swap-shared.test.ts': {
    'the built pages: the second page names the helper\'s own copy for a swap, and its entry chunk imports a dictionary file': DICTIONARY,
    'a swap to it, its dictionary file late: the own copy runs after the file, and its message has its text': SWAP,
  },
  'test/vite/early-builds.test.ts': {
    'pages with the same early source share one build, with the bytes each has built alone; another source builds apart': BUILT_EARLY,
    'pages whose early sources differ in one literal share one build of their shape, each with the bytes of its own': BUILT_EARLY,
  },
  'test/vite/early-flags.test.ts': { '*': BUILT_EARLY },
  'test/vite/early-requests.test.ts': {
    'a listed origin is preloaded and requested early; early="off" and an unlisted origin are not': BUILT_EARLY,
    'a page with early requests: the shared and the page\'s head script, classic, first in the head, before the stylesheets; nothing render-blocking': BUILT_EARLY,
    'in Chromium: the requests leave while a slow stylesheet loads (a paginated resource\'s first page too), once each, and the page renders their data': BUILT_EARLY,
  },
  'test/vite/early-shared.test.ts': {
    'a page whose early file calls a helper module > the module is in the early file once, and in the page bundle only as its own copy, which the page does not load': BUILT_EARLY,
    'a page whose early file calls a helper module > the stub and the early file name the module by the same key; no mark is left': BUILT_EARLY,
    'a page whose early file calls a helper module > a page that reaches the module without it in its early file fetches the own copy with the page': BUILT_EARLY,
    'a page whose early file calls a helper module > a module the early file uses in part stays a copy of its own, and the build names it': BUILT_EARLY,
    'a page whose early file calls a helper module > the swap keeps its code for the own copy': BUILT_EARLY,
    'a page whose early file calls a helper module > in a browser: the early instance on a load, the own copy with the early file blocked': BUILT_EARLY,
    'a build target without top-level await shares nothing, says why, and the swap has no code for an own copy': BUILT_EARLY,
    'the early runtime\'s stateless exports a page alone uses > are in that page\'s early file, not in the head script every page loads': BUILT_EARLY,
  },
  'test/vite/early-texts.test.ts': {
    'the build > an early script whose messages are plain texts has the texts, in its page\'s language, and no messages module; the page no dictionary': BUILT_EARLY,
    'the build > a plural in the early script: it reads the dictionary, and the page keeps that entry alone; the other texts are written in': BUILT_EARLY,
    'the build > a message referenced in a way that stays in the early script: built again with every reference as written, its entry kept in the page': BUILT_EARLY,
    'the build > the shared head script (one for every page): texts only when every page has the same; else its messages read the dictionary': BUILT_EARLY,
    'the build > an entry only a head script\'s source names, which its minified code no longer has, is not kept in the page': BUILT_EARLY,
    'the build > early sources in two languages that differ only in a literal (a message of the markup) share no build: each has its texts': BUILT_EARLY,
    'the build > without `localePrefix` (one language): the texts of the base language': BUILT_EARLY,
    'in Chromium, on the built site > /en/ (a module that imports the messages under another spelling): the first paint, the page module held back, shows what the page module shows': BUILT_EARLY,
    'in Chromium, on the built site > /de/ (a module that imports the messages under another spelling): the first paint, the page module held back, shows what the page module shows': BUILT_EARLY,
  },
  'test/vite/early-values.test.ts': { '*': BUILT_EARLY },
  'test/vite/embed-fields.test.ts': { '*': FILE_RES },
  'test/vite/fonts-defer.test.ts': {
    'a page with an early file: its swap faces move to a stylesheet in <noscript>, the others stay render-blocking': BUILT_EARLY,
    'a page whose early work the build left out (a branch its state closes at first) keeps its early file, and its fonts after the load': BUILT_EARLY,
    'a page that never had anything to run early has no head script, as before: its faces stay in its stylesheet': BUILT_EARLY,
  },
  'test/vite/head-bindings.test.ts': { '*': BUILT_EARLY },
  'test/vite/html-step.test.ts': {
    'pages of every kind: the same files and log lines with the step skipped where it changes nothing': BUILD_LOG,
  },
  'test/vite/late-describe.test.ts': {
    'pages of their own: described off their heads, the same files as with a description compiled per page': PREFETCH,
    'every page module written before the page with data to request ahead compiled gets its import': PREFETCH,
  },
  'test/vite/layouts.test.ts': {
    'the merged head is what the build sees: the layout\'s script and stylesheet bundled, the early scripts first, the preload': BUILT_EARLY,
  },
  'test/vite/lazy-alias.test.ts': {
    'helper modules that reach the package through an alias or a .mts file load whole with it, as through a relative import': BUILD_FILES,
    'a component script that reaches the package through an alias loads with it, and data-sn-preload preloads it': PRELOAD,
  },
  'test/vite/lazy-preload-subpath.test.ts': { '*': PRELOAD },
  'test/vite/lazy.test.ts': {
    'the package is a chunk of its own, which the page bundle does not import statically': BUILD_FILES,
    'the first call loads the package; a removed chunk is a stale page': BUILD_FILES,
    'data-sn-preload: a modulepreload link for the package\'s chunk, in the page\'s head': BUILD_FILES,
    'data-sn-import: the package loads once the page has taken over, with no call': BUILD_FILES,
    'a component script that imports a lazy package is a chunk of its own, beside the package\'s': BUILD_FILES,
    'the app\'s own import() in an action: a removed chunk is a stale page too': LAZY_STALE,
    'a helper module that reaches the package: a chunk the page loads with import(), with the package; the page imports the others\' members from their modules': BUILD_FILES,
    'SN324 fails the build at the use': APP_CHECKS,
    'SN325: a package that imports the lazy one, and an app module both imported and loaded with import()': APP_CHECKS,
    'the build log: what each page defers, and why a component script is lazy': BUILD_LOG,
  },
  'test/vite/libraries.test.ts': {
    'a package namespace by its declaring modules: the plain member is in the page, the lazy one\'s module loads with its package when the let needs it': BUILD_FILES,
    'the library itself in `lazy`, and a page that calls another helper of the app at run time: the helpers module\'s re-export of the library is dropped, not refused': BUILD_FILES,
    'the library in `lazy`: a component script is a chunk of its own, not in the page (it is the package, whatever it imports), and loads none of the library it does not import': BUILD_FILES,
    'the library in `lazy`, preloaded by a page: its component scripts on the page are preloaded, without a warning that nothing imports it': BUILD_FILES,
    'the library in `lazy`: a component script that imports the library by its name loads with it': BUILD_FILES,
    'the library in `lazy`, installed or linked: a plain helper of it in the page is no SN325, and the log names the same parts': BUILD_FILES,
    'the library in `lazy`, installed: its early renderer in a page\'s early file is no SN325': BUILD_FILES,
    'the library in `lazy`, installed or linked: SN325 when another package brings one of its entry points into a page\'s bundle or early file': APP_CHECKS,
    'the library in `lazy`: a helper the page calls that the library\'s entry itself declares is SN325, with what to do': APP_CHECKS,
  },
  'test/vite/locales.test.ts': {
    'each page in each language > a page that runs: its messages compiled in, the app modules\' in the page; no picker, no language file': DICTIONARY,
    'link templates: a start that names one of the site\'s pages is in the page\'s language; an API\'s is as written': BUILD_FILES,
  },
  'test/vite/messages-reach.test.ts': {
    '`m[key]`: SN350, saying what to write': APP_CHECKS,
    'a computed key: SN350, saying what to write': APP_CHECKS,
    '`export { m }`: SN350, saying what to write': APP_CHECKS,
    '`export { m as all }`: SN350, saying what to write': APP_CHECKS,
    'a re-export of `m`: SN350, saying what to write': APP_CHECKS,
    'a re-export of `t`: SN350, saying what to write': APP_CHECKS,
    '`export *`: SN350, saying what to write': APP_CHECKS,
    '`export * as`: SN350, saying what to write': APP_CHECKS,
    'a namespace import: SN350, saying what to write': APP_CHECKS,
    'a default import: SN350, saying what to write': APP_CHECKS,
    '`t(key)`: SN350, saying what to write': APP_CHECKS,
    '`state()`: SN350, saying what to write': APP_CHECKS,
    '`import()`: SN350, saying what to write': APP_CHECKS,
    'TypeScript\'s `import = require()`: SN350, saying what to write': APP_CHECKS,
    'an alias: SN350, saying what to write': APP_CHECKS,
    'the file\'s path: SN350, saying what to write': APP_CHECKS,
  },
  'test/vite/namespaces.test.ts': {
    'the messages as a namespace: inlang() with nested keys, plurals and the chain, through the messages formatter': BUILD_FILES,
    'what a page ships of the messages: nothing without a call; the module alone for plain texts; the formatter for a plural': DICTIONARY,
  },
  'test/vite/origins.test.ts': {
    'a tenant on its own domain, and one on the site > next-page data per origin: the domain\'s pages name its paths, the site\'s theirs': PREFETCH,
  },
  'test/vite/page-urls.test.ts': {
    'a link built at run time that names a moved page by its file (an expression): the build says so': APP_CHECKS,
    'a link built at run time that names a moved page by its file (a link\'s URL template): the build says so': APP_CHECKS,
  },
  'test/vite/pages.test.ts': {
    'data-sn-for on <html> in a build > next-page data: each entry at its own path, with what it requests ahead (one description for all)': PREFETCH,
  },
  'test/vite/remote.test.ts': {
    'dev: the page uses the dev server\'s service; it resizes allowed origins and its own paths, and refuses others': IMAGES,
    'build: the production template in the page bundle; Vercel is told the widths': IMAGES,
    'in Chromium at 2x: the rows load the 80 px file of the dev service': IMAGES,
  },
  'test/vite/site-core.test.ts': {
    'a site\'s core > the parts no page uses are compiled away, those one page uses are kept': DIALOGS,
  },
  'test/vite/size-report.test.ts': { '*': BUILD_LOG },
  'test/vite/static-pages.test.ts': {
    'a site with nothing to run: no script, no .js file, the scoped styles linked; the HTML is complete': BUILD_LOG,
    'firstPaint: false drops only the early script: constants are still written in, and a page with nothing to run ships no JavaScript': BUILD_LOG,
    'a mixed site: the page with data keeps its scripts, the static page has none': BUILD_FILES,
    'sinter({ static }) > the build says why a page ships JavaScript, and how much': BUILD_LOG,
  },
  'test/vite/stream-handover-size.test.ts': { '*': STREAMS },
  'test/vite/strict-dev.test.ts': {
    'strict dev server: a runtime warning is printed in the terminal and shown in the overlay': DEV,
  },
  'test/vite/stylesheets-first.test.ts': {
    'in a build > firstPaint on: the built stylesheets come before the entry script and its modulepreloads': BUILT_EARLY,
    'in a build > firstPaint off: the built stylesheets come before the entry script and its modulepreloads': BUILT_EARLY,
    'in a build > firstPaint on: the early head scripts still come first, before every stylesheet': BUILT_EARLY,
  },
  'test/vite/swap-url-lists.test.ts': { '*': SWAP },
  'test/vite/swap.test.ts': {
    'a build: a kept element ships the module only with swaps on; SN540 names the inline script': SWAP,
    'a kept element that binds is one markup on every page that keeps it (SN346 across the pages)': APP_CHECKS,
  },
  'test/vite/trusted-types.test.ts': { '*': TRUSTED },
  'test/vite/url-history.test.ts': {
    'a pager of links: a plain click stays on the page, Back returns, Ctrl-click opens a new page, a #hash is the browser\'s': QUERY_LINKS,
  },
};

/** Run on the next back end with what later tasks generate left out (`todo: 'skip'`): reviewed, they do not use it. */
export const WITHOUT: Record<string, string[]> = {};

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
  r.why == 'early' ? `next: main's early script: ${r.note}` : r.why == 'later' ? `next: later-phase feature (${/^\d/.test(r.task!) ? `task ${r.task}` : r.task}): ${r.note}` : r.why == 'build' ? `next: main's build output: ${r.note}` : `next: interpreter internals: ${r.note}`;
