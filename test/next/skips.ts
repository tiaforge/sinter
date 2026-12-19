// The behaviour tests that do not run on the next back end yet (docs/proposals/next-backend.md §4.1, §6 task 1.9):
// `SINTER_BACKEND=next npx vitest run test/behaviour` skips them (test/next/skips-setup.ts), each for a reviewed reason
// of one of six kinds:
// - `early`: it tests main's early script (its requests the page module takes, its built early file and head
//   scripts): the next back end has a head file and a draw script instead (their own tests: test/next/gen);
// - `later`: it needs a feature a later task generates (the task, or the phase that has none yet); the generator's own
//   "does not generate … yet" names it when such a test runs;
// - `internals`: it tests how main's interpreter works, not what a page shows;
// - `build` (test/vite): it reads what main's build writes (its page modules and chunks, dictionary files, log lines),
//   where the next back end writes other files for the same page (a head, draw, first and rest script per page);
// - `draw`: it tests the first paint, which on next is the draw pass (`render({ firstPaint })` and `firstPaint()` run
//   the page's draw module, then the first module adopts it: src/testing/next.ts), and the draw lacks what it needs or
//   draws it wrong (a gap of the draw, to fix or to cover);
// - `differs`: it tests the first paint, and next's draw shows what the runtime shows at mount where main's early
//   script left it to the page module, or next's runtime differs there (by design, or to review).
// Keyed by file, then by test name (its describe titles and its title, joined by ` > `); `'*'`: every test of the
// file. A test that passes on next is never listed; `test/next/skips.test.ts` checks the list against the files.
//
// `WITHOUT` lists tests that run with what a later task generates left out (the generator's `todo: 'skip'`): each one
// reviewed, the page needs that feature (task 1.11's persisted model was one, in a test that kept a state field a binding) and the test never
// uses it. A test that needs an unimplemented feature is skipped, never passed without it.
//
// `SINTER_NEXT_SKIPS=off` runs every test (to review the list); `SINTER_NEXT_TODO=skip` leaves out what later tasks
// generate in every test (to find `WITHOUT` candidates).

export type Why = 'early' | 'later' | 'internals' | 'build' | 'draw' | 'differs';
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
const draw = (note: string): Reason => ({ why: 'draw', note });
const differs = (note: string): Reason => ({ why: 'differs', note });

// main's early script
const EARLY = early('main\'s early script (its requests taken by the page module)');
// the draw pass (what `render({ firstPaint })` and `firstPaint()` run on next)
const DRAW_COMPUTE = draw('a waiting let over a helper the server runs (`sinter({ compute })`): its result in the page is not drawn (the draw has no placeholder lookup), the runtime renders it at mount');
const DRAW_LOCALE = draw('a page that reads `$locale` gets no draw module (gen `drawReason` "`$locale`"): its first frame is the HTML, the runtime renders the rest');
const DRAW_COPY = draw('a stored value that reaches a branch through a copy of an object or another state\'s field (`{ shown: pinned }`, `{ mine: prefs }`): the draw applies a persisted model to the field it names only, so the branch comes with the runtime');
const DRAW_RENDERERS = draw('components\' early renderers (`<name>.early.ts`): the draw has none (rt/components.ts: `early` always false), the script renders the root at mount');
const DRAW_TEXT_END = draw('a drawn row whose last node is a text binding: its queue entry\'s `last` is the empty placeholder comment the text replaced, so removing the row later removes every node after it in the parent');
const DRAW_EMPTY_ROW = draw('a list whose row template has no nodes (`<template data-sn-for>` empty): the draw throws (emit-draw.ts `K`: no first node, `n.parentNode` of null)');
const DRAW_EARLY_OFF = draw('`data-sn-early="off"` on a component use: the draw renders the use anyway');
const DRAW_LOADED_AT = draw('`$meta.<name>.loadedAt` as a value over embedded data: the draw writes its own time, the runtime then writes its own (the text changes after the takeover; main leaves it to the page module). (Also: a paginated embedded list\'s empty state is drawn, as the runtime shows it at mount)');
// next differs from main here (by design, or its runtime: to review)
const DIFF_CLOCK = differs('`relative()` over embedded data: the draw writes it with the browser\'s clock (`$.$now`, rt/clock.ts), where main leaves it to the page module');
const DIFF_DRAWS_MORE = differs('the draw shows what the runtime shows at mount where main\'s early script left it to the page module: a `when` over constant state, a paginated list\'s loading branch');
const DIFF_META = differs('a status read whole by a helper: next\'s `$meta.<name>` has no `total` / `live` fields at mount (main\'s are null), in the runtime as in the draw');
const ROWS_REPLACED = later('none yet', 'unkeyed rows over a let whose helper returns new objects at every call: the wire pass evaluates the let again and replaces every row (list.ts keys an object item by identity; main adopts them by position), after the draw as without it');
const WARN_39 = later('none yet', 'dev warning 39 (a compute result in the page that is not usable): rt/computed.ts has none (the dev module\'s, not generated)');
const WARN_ANCHORS = later('none yet', 'dev warnings 1, 2 and 31 (a stripped, duplicated or unpaired anchor): next\'s dom.ts has none');
// main's early script's own forms
const EARLY_MARKS = internals('main\'s early script\'s adoption marks (`Symbol.for(\'sinter.early.rows\')`, `sinter.early`) on its anchors: the draw records what it drew in `sn$q`');
const CACHE_KEY = internals('main\'s page-load cache key (`sn:c:` with the absolute request URL): next keys an entry by the URL as the resource writes it (res-cache.ts), the draw and the runtime alike');
const HEAD_PLACE = build('main\'s head: where the folded value stands beside its early script (the dev server\'s tag); next\'s page has a head file and a draw script');
// later tasks
const LATE_IMPORT = build('main\'s page modules written again with the prefetch import (`LATE_STATS.rewritten`): the next back end points each page\'s rest module at the module of the pages as its scripts are bundled, every page compiled, so none is written again (the two builds are still the same files)');
const HOLD = later('phase 4', 'a page load\'s morph hold (main\'s head hold script): on the next back end the pagereveal naming is the rest module\'s, so a cross-document load names the next page\'s element only if that ran by its first paint; swaps hold and name it themselves (swap.ts `morphHeld`)');
// main's interpreter
const ANCHORS = internals('main\'s anchors of a row that is one branch (an empty comment per row): the next back end gives the branch its own');
const MARKS = internals('main\'s symbol marks on elements: the next back end keeps its own properties');
const HEAD = internals('main\'s head templates: the next back end keeps a page\'s templates in its module');
const SELECTION = internals('counts the evaluations of main\'s selection index');
const CHAIN = internals('main\'s navigation chain API (links.ts `chain(app)`, `RANK`, intents\' `source`): the next back end\'s chain (rt/nav.ts) has a fixed order, guards, then same-page links, then the swap (navigate-guard, navigate-event, test/next/nav.test.ts, swap.test cover it)');
const APP_NAVIGATE = internals('calls main\'s runtime `navigate()` (src/runtime/app.ts) as app code: on the next back end app code gets api.ts\'s, through the chain (test/next/nav.test.ts runs these tests with it)');
const MORPH_HELD = internals('calls main\'s swap-run.ts `morphHeld(app)` (`app.afterFlush`, `app.ir`): the next back end\'s is the swap\'s own (rt/swap.ts `morphHeld`, covered in test/vite/trusted-types.test.ts)');
const APP_IR = internals('reads main\'s `app.ir` / `app.fns`');
const CALLS = internals('counts a helper\'s calls at mount: the wire pass evaluates each binding again (§2.3), so a page calls it twice');
// the build (test/vite)
const BUILT_EARLY = early('main\'s built early file and head scripts (values, texts, tables, fonts and requests placed for them)');
const BUILD_FILES = build('main\'s page modules and chunks (the page bundle, its runtime names, the early file)');
const DICTIONARY = build('main\'s dictionary files and dictionary element: the next back end compiles a page\'s texts into its scripts');
const COMPILE_HINTS = build('main\'s compile hint on the core\'s chunk');
const BUILD_LOG = build('main\'s build log lines (what a page ships, defers and weighs)');
const HTML_TEMPLATES = build('main\'s row templates in the page\'s HTML (head `<template>`s): the next back end\'s are in its scripts');

/** Skipped on the next back end, by file, then by test name (`'*'`: the whole file). */
export const SKIPS: Record<string, Record<string, Reason>> = {
  'test/behaviour/anchors.test.ts': {
    'the runtime > a branch and its else, rows whose content renders nothing': ANCHORS,
    'first paint and takeover > an early render that failed (nodes between the comments, no mark on the start) is cleared, not doubled': EARLY_MARKS,
    'first paint and takeover > a stripped, duplicated or unpaired anchor is a dev warning': WARN_ANCHORS,
  },
  'test/behaviour/cache.test.ts': {
  },
  'test/behaviour/component-fuzz.test.ts': { '*': DRAW_COMPUTE },
  'test/behaviour/components.test.ts': {
    'data-sn-early="off" > a use with it is left out of the early script and renders when the page module runs; another use is not': DRAW_EARLY_OFF,
  },
  'test/behaviour/compute.test.ts': {
    'the page module > a result that is not usable (not JSON) is dev warning 39, naming the call, and no result': WARN_39,
    'the page module > a result that is not usable (JSON without `v`) is dev warning 39, naming the call, and no result': WARN_39,
    'the page module > a result that is not usable (JSON that is no object) is dev warning 39, naming the call, and no result': WARN_39,
    'the early script > a result in the page: the let is early, painted before the page module, which takes over without writing': DRAW_COMPUTE,
    'an early-rendered component whose script loads lazily > a result in the page: painted early and kept; a prop changed before the script connects is built: module first': DRAW_RENDERERS,
    'an early-rendered component whose script loads lazily > a result in the page: painted early and kept; a prop changed before the script connects is built: script first': DRAW_RENDERERS,
  },
  'test/behaviour/destroy.test.ts': {
    'its handlers go with it: a click changes nothing (the marks on elements that stay are the swap\'s to clear)': MARKS,
  },
  'test/behaviour/early-closed.test.ts': {
    'a field that reads another state\'s field is not known to start as written: kept, and a stored value reaches it in the first paint': DRAW_COPY,
    'what a stored value reaches through a copy of an object opens the branch in the first paint > a child state copies an object, a persisted model writes into the copy': DRAW_COPY,
    'what a stored value reaches through a copy of an object opens the branch in the first paint > the branch before the model in the document, and two copies deep': DRAW_COPY,
    'what a stored value reaches through a copy of an object opens the branch in the first paint > a component keeps the object it is given in its own state, and persists a field of it': DRAW_COPY,
    'what a stored value reaches through a copy of an object opens the branch in the first paint > an element of a state list, copied and persisted': DRAW_COPY,
    'what a stored value reaches through a copy of an object opens the branch in the first paint > a form that edits a copy of the page\'s filter, its text persisted: the "clear" button over the filter': DRAW_COPY,
  },
  'test/behaviour/early-empty-embedded.test.ts': {
    'status the build does not know is the page module\'s: `when`, `paginate`, `loadedAt` as a value': DRAW_LOADED_AT,
  },
  'test/behaviour/early-formatters.test.ts': {
    'date() and number() are in the first paint, as the page module writes them; relative() waits for it (the clock)': DIFF_CLOCK,
  },
  'test/behaviour/early-loading.test.ts': {
    'with `cache`: only in a tab that has not cached this resource (its rows would be there at mount)': CACHE_KEY,
    'with `cache`: an entry without data is what the early file writes in, so the branch stays early': CACHE_KEY,
    'a `when` over state, or a status field the early file does not know: left to the page module': DIFF_DRAWS_MORE,
    'the whole status, as a helper reads it: every field as at mount': DIFF_META,
  },
  'test/behaviour/early-paginated.test.ts': {
    'keyset: the early file requests the first page; the runtime takes it (no second request), $meta as after a normal first load; paging goes on': EARLY,
    'offset: the early request is page 1 with the page size': EARLY,
    'an early request that is not the runtime\'s first page is not taken: the runtime requests the page itself': EARLY,
    'cache: the cached first page shows at once, the early response revalidates it': EARLY,
    'page-model, offset mode with offset-param: the early file asks for the URL\'s page as the items to skip; the runtime takes it and pages on from there': EARLY,
    'keyset with offset-param starts at page 1, whatever the URL says (`page-model` is for offset lists)': EARLY,
  },
  'test/behaviour/early-renderer.test.ts': {
    'an embedded use renders in the first paint through the early renderer, and the instance keeps it': DRAW_RENDERERS,
    'a renderer that returns false or throws leaves the root to the script': DRAW_RENDERERS,
  },
  'test/behaviour/early-requests-closed.test.ts': {
    'a request whose `when` the initial state makes false: not in the early file, and made by the page module when the state lets it': EARLY,
    'a `when` the initial state makes true: requested early, once, and taken by the page module': EARLY,
    'what the early script may see differently keeps the request early: a stored value, the URL, a call': EARLY,
    'a selection persisted through a child state\'s copy of the object: nothing stored, no request; stored, its detail is requested from the head script': EARLY,
    'a `when` over a field its state literal names twice: requested early, once, and taken by the page module': EARLY,
  },
  'test/behaviour/early-text-takeover.test.ts': {
    'adopted rows that end with a text: removing the first row removes its text, not the next rows': DRAW_TEXT_END,
    'adopted rows that end with a text: removing a middle row, then the first': DRAW_TEXT_END,
    'the node lists the early script leaves for the page module are the nodes in the page: the texts, not the placeholders they replaced': EARLY_MARKS,
  },
  'test/behaviour/first-paint.test.ts': {
    'first paint: an early binding reads `$locale` from `configure({ locale })` in the app\'s early module; without it, the binding waits': DRAW_LOCALE,
  },
  'test/behaviour/fold.test.ts': {
    'a folded value the browser still reads is written once, as embedded data > where the value stands: after the head\'s leading <meta>s, before the early script (the dev server\'s tag) and everything else of the head': HEAD_PLACE,
  },
  'test/behaviour/lets.test.ts': {
    'first paint and takeover > the takeover changes nothing (primitive arguments)': ROWS_REPLACED,
    'first paint and takeover > the takeover changes nothing (an object argument, new objects at every call: rows adopted by position)': ROWS_REPLACED,
    'the locale, and results that are their arguments > a locale that changes between the early file and the takeover': DRAW_LOCALE,
    'the locale, and results that are their arguments > the same, early and after the takeover': DRAW_LOCALE,
  },
  'test/behaviour/navigate-commit.test.ts': {
    'navigate() to another query renders `$url`, the URL committed after the handler starts (true)': APP_NAVIGATE,
    'navigate() to another query renders `$url`, the URL committed after the handler starts (false)': APP_NAVIGATE,
    'before the URL is committed, a `$url` write builds on the URL navigated to, and a navigation back is not dropped': APP_NAVIGATE,
  },
  'test/behaviour/navigation-chain.test.ts': {
    'navigate(): an intent with its source, kind and trigger; no decision, the page loads': CHAIN,
    'a decision runs, once, and nothing loads; a run that cannot (false) is a load, by the core': CHAIN,
    'every handler is asked; the first decision is the one that runs': CHAIN,
    'deciding runs nothing (next-page data asks), and observers see only what goes': CHAIN,
    'links: a plain click is an intent; a decision prevents the default, none leaves it to the browser': CHAIN,
    'Back and Forward: a traversal intent first; decided, `$url` is not read again': CHAIN,
    'handlers are asked in their rank, not in the order they were added': CHAIN,
    'a guard refuses when the navigation goes: nothing runs, nothing loads; deciding asks no guard': CHAIN,
  },
  'test/behaviour/optimistic.test.ts': {
  },
  'test/behaviour/page-lang.test.ts': {
    '<html lang="de">: the first paint and the live page write the date and number in German; $locale is "de"': DRAW_LOCALE,
    'dev warning 35: text formatted in <html lang> at build while the app\'s locale source says another': DRAW_LOCALE,
  },
  'test/behaviour/prefetch.test.ts': {
  },
  'test/behaviour/recursion.test.ts': {
    'a tree renders at any depth from one definition in the head': HEAD,
  },
  'test/behaviour/refresh.test.ts': {
  },
  'test/behaviour/repeat-helpers.test.ts': {
    'warning 38: a helper called with the same arguments again and again while the page renders > a let of the page read by every row: the helper, its calls, the time of the repeats, the let and memo()': CALLS,
    'warning 38: a helper called with the same arguments again and again while the page renders > different arguments at every call: nothing, whatever the calls cost': CALLS,
  },
  'test/behaviour/selection.test.ts': {
    'a selection change re-evaluates only the rows it concerns; the result is the same as evaluating every row': SELECTION,
  },
  'test/behaviour/shared-templates.test.ts': {
    'templates shared by several definitions > the copies are kept once, and read their definition\'s props as `$pp`': APP_IR,
    'templates shared by several definitions > a string that spells a definition\'s props name is not renamed with it': APP_IR,
  },
  'test/behaviour/transition-types.test.ts': {
  },
  'test/behaviour/transition.test.ts': {
    'a swap holds its reveal until the element of the pending morph renders from the page\'s first response': MORPH_HELD,
    'a swap holds its reveal REVEAL_MAX at most, and not at all with the element there, no requests out or no morph pending': MORPH_HELD,
  },
  'test/behaviour/wrapper-fuzz.test.ts': { '*': DRAW_EMPTY_ROW },
  // the build's tests (test/vite)
  'test/vite/build.test.ts': {
    'builds a page: rewritten HTML, page module, helpers, namespace members and called actions': BUILD_FILES,
    '`embed: true`: placeholders for the resources only the URL decides, last in the head; those are not preloaded; `early="off"` and state-dependent ones keep the browser\'s request': BUILT_EARLY,
    'a page that uses data-sn-transition gets the hold script in its own head script, before its page module; others do not': HOLD,
    'first paint: a classic head script per page over one shared by every page, before the page module; nothing render-blocking': BUILT_EARLY,
    'first paint: an early binding that checks a URL: the check is in the shared head script once, not in the page\'s': BUILT_EARLY,
    'first paint: an early module\'s dynamic import is inlined, without a deprecated-option warning': BUILT_EARLY,
    'first paint in the dev server: the early script as in builds, one classic script first in the head, the runtime bundled in': BUILT_EARLY,
    'source maps in the dev server: the page and early modules map their expressions to the HTML': BUILD_FILES,
    'messages without localePrefix: a page whose markup has no `m` gets the messages its modules call, in the base language': DICTIONARY,
  },
  'test/vite/compile-hints.test.ts': { '*': COMPILE_HINTS },
  'test/vite/compute.test.ts': {
    'only a page with a computable call loads the lookup; a page whose let only waits loads none of it': BUILD_FILES,
  },
  'test/vite/date-tables.test.ts': { '*': BUILT_EARLY },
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
    'in Chromium, on the built site > the dictionary file arrives a second late: the page module waits for it, the first paint stays as it is, and no message shows its key': DICTIONARY,
  },
  'test/vite/dictionary-swap-shared.test.ts': {
    'the built pages: the second page names the helper\'s own copy for a swap, and its entry chunk imports a dictionary file': DICTIONARY,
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
    'every page module written before the page with data to request ahead compiled gets its import': LATE_IMPORT,
  },
  'test/vite/layouts.test.ts': {
    'the merged head is what the build sees: the layout\'s script and stylesheet bundled, the early scripts first, the preload': BUILT_EARLY,
  },
  'test/vite/lazy-alias.test.ts': {
    'helper modules that reach the package through an alias or a .mts file load whole with it, as through a relative import': BUILD_FILES,
  },
  'test/vite/lazy.test.ts': {
    'the package is a chunk of its own, which the page bundle does not import statically': BUILD_FILES,
    'data-sn-preload: a modulepreload link for the package\'s chunk, in the page\'s head': BUILD_FILES,
    'data-sn-import: the package loads once the page has taken over, with no call': BUILD_FILES,
    'a component script that imports a lazy package is a chunk of its own, beside the package\'s': BUILD_FILES,
    'a helper module that reaches the package: a chunk the page loads with import(), with the package; the page imports the others\' members from their modules': BUILD_FILES,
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
  },
  'test/vite/locales.test.ts': {
    'each page in each language > a page that runs: its messages compiled in, the app modules\' in the page; no picker, no language file': DICTIONARY,
    'link templates: a start that names one of the site\'s pages is in the page\'s language; an API\'s is as written': BUILD_FILES,
  },
  'test/vite/namespaces.test.ts': {
    'the messages as a namespace: inlang() with nested keys, plurals and the chain, through the messages formatter': BUILD_FILES,
    'what a page ships of the messages: nothing without a call; the module alone for plain texts; the formatter for a plural': DICTIONARY,
  },
  'test/vite/remote.test.ts': {
    'build: the production template in the page bundle; Vercel is told the widths': HTML_TEMPLATES,
  },
  'test/vite/site-core.test.ts': {
    // (what a page without dialogs, actions or props leaves out holds on next too; `sinter.early.rows` is main's)
    'a site\'s core > the parts no page uses are compiled away, those one page uses are kept': BUILD_FILES,
  },
  'test/vite/size-report.test.ts': { '*': BUILD_LOG },
  'test/vite/static-pages.test.ts': {
    'a site with nothing to run: no script, no .js file, the scoped styles linked; the HTML is complete': BUILD_LOG,
    'firstPaint: false drops only the early script: constants are still written in, and a page with nothing to run ships no JavaScript': BUILD_LOG,
    'a mixed site: the page with data keeps its scripts, the static page has none': BUILD_FILES,
    'sinter({ static }) > the build says why a page ships JavaScript, and how much': BUILD_LOG,
  },
  'test/vite/stylesheets-first.test.ts': {
    'in a build > firstPaint on: the built stylesheets come before the entry script and its modulepreloads': BUILT_EARLY,
    'in a build > firstPaint off: the built stylesheets come before the entry script and its modulepreloads': BUILT_EARLY,
    'in a build > firstPaint on: the early head scripts still come first, before every stylesheet': BUILT_EARLY,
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
  r.why == 'early' ? `next: main's early script: ${r.note}` : r.why == 'draw' ? `next: draw pass: ${r.note}` : r.why == 'differs' ? `next: differs from main: ${r.note}` : r.why == 'later' ? `next: later-phase feature (${/^\d/.test(r.task!) ? `task ${r.task}` : r.task}): ${r.note}` : r.why == 'build' ? `next: main's build output: ${r.note}` : `next: interpreter internals: ${r.note}`;
