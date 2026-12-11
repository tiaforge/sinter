// The behaviour tests the lean back end does not run (SINTER_BACKEND=lean; docs/proposals/redesign-notes/lean-direct.md,
// gate 1), each with why. `test/lean-skips-setup.ts` skips them there; on the interpreter they all run.
//
// - `early`: what the separate early script does (its first paint, the page module taking it over). Lean has one script
//   per page, in the head, which renders as the parser passes the roots: there is no early file and no takeover.
// - `platform`: lean navigates as the platform does (full loads, the bfcache, speculation rules, cross-document view
//   transitions; a swap where the app turns it on): no Back cache, no data prefetch on a link's hover, no late commit
//   of a handler's same-page navigation.
// - `dev`: a dev build's warning or check. Lean has no dev module yet: the behaviour these tests check is right, the
//   warning is missing (to port before the interpreter goes, gate 2). Also what only a dev build writes (`data-sn-c`).
// - `internals`: how the interpreter does it (its marks on elements, its anchor comments, how often it evaluates a
//   row): lean's result is the same.
// - `todo`: a known gap, to close: server events render in a microtask, not with the next frame (a burst renders
//   once per message).

export type Why = 'early' | 'platform' | 'dev' | 'internals' | 'todo';

/** by test file (its name without `.test.ts`): each test by its full name (its describe blocks and its own, space-joined), and why */
export const LEAN_SKIPS: Record<string, Array<[string, Why]>> = {
  'alias-event-detail': [
    ["forced traced, against what the page's code does the dev module's write check fires (warning 36): the claim is what it rests on", 'dev'],
  ],
  'alias-resource': [
    ["a write through state that holds a resource's item, or a value made from one a write into the item through a value the build cannot follow throws in a dev build (what is left to the freeze)", 'dev'],
  ],
  'alias-script-state': [
    ["a component script's state forced traced (a stand-in that is not the script): the dev module's check fires", 'dev'],
  ],
  'anchors': [
    ["first paint and takeover the early script renders the rows between the comments, and the page module adopts them: the same nodes", 'early'],
    ["first paint and takeover a stripped, duplicated or unpaired anchor is a dev warning", 'dev'],
    ["the runtime a branch and its else, rows whose content renders nothing", 'internals'],
  ],
  'branch-text-loop': [
    ["early, then the page module", 'early'],
    ["an early branch with a nested if and a loop, adopted, then refreshed", 'early'],
  ],
  'cache': [
    ["Back to a page restores its resources as they were left, without `cache`, then revalidates", 'platform'],
    ["Back ignores `cache`'s age; a paginated list comes back at its page; a POST resource is not kept", 'platform'],
    ["what Back restores is gone after a 401 and after clearStored()", 'platform'],
  ],
  'component-fuzz': [
    ["random nested components: a state change renders what a fresh render, the constant build and the early takeover render", 'early'],
  ],
  'components': [
    ["markup-only components props, slots in the caller's scope, fallback content, the root replaces the tag", 'dev'],
  ],
  'compute': [
    ["the early script a result in the page: the let is early, painted before the page module, which takes over without writing", 'early'],
    ["an early-rendered component whose script loads lazily a result in the page: painted early and kept; a prop changed before the script connects is built: module first", 'early'],
    ["an early-rendered component whose script loads lazily a result in the page: painted early and kept; a prop changed before the script connects is built: script first", 'early'],
    ["the page module a result that is not usable (not JSON) is dev warning 39, naming the call, and no result", 'dev'],
    ["the page module a result that is not usable (JSON without `v`) is dev warning 39, naming the call, and no result", 'dev'],
    ["the page module a result that is not usable (JSON that is no object) is dev warning 39, naming the call, and no result", 'dev'],
  ],
  'destroy': [
    ["its handlers go with it: a click changes nothing (the marks on elements that stay are the swap's to clear)", 'internals'],
  ],
  'details': [
    ["dev builds warn when state changes outside sinter", 'dev'],
    ["dev builds warn about duplicate keys and missing key fields", 'dev'],
  ],
  'dev-errors': [
    ["a binding that throws names its attribute, each use of shared code its own", 'dev'],
    ["a model that cannot be set names its attribute", 'dev'],
    ["a handler that throws names its attribute, each time it throws", 'dev'],
    ["an action's `then` and a resource's `then` that throw name their attribute", 'dev'],
    ["a stream event that cannot be applied and `page(…, 'last')` without a total warn by code, with the same text", 'dev'],
    ["an upsert or merge of a resource without `key` that holds a list warns: it changes the whole list", 'dev'],
  ],
  'dev-writes': [
    ["warning 36: a change no mark reaches a custom element that changes a page object it was given: named, with what was marked and what ran", 'dev'],
  ],
  'early-closed': [
    ["a branch the initial state opens stays early, and is taken over", 'early'],
    ["an else: kept, the else is in the first paint and taken over; an else-if chain: each branch an if of its own, the open one painted", 'early'],
    ["a field that reads another state's field is not known to start as written: kept, and a stored value reaches it in the first paint", 'early'],
    ["what a stored value reaches through a copy of an object opens the branch in the first paint a child state copies an object, a persisted model writes into the copy", 'early'],
    ["what a stored value reaches through a copy of an object opens the branch in the first paint the branch before the model in the document, and two copies deep", 'early'],
    ["what a stored value reaches through a copy of an object opens the branch in the first paint a component keeps the object it is given in its own state, and persists a field of it", 'early'],
    ["what a stored value reaches through a copy of an object opens the branch in the first paint an element of a state list, copied and persisted", 'early'],
    ["what a stored value reaches through a copy of an object opens the branch in the first paint a form that edits a copy of the page's filter, its text persisted: the \"clear\" button over the filter", 'early'],
    ["in a component: closed in one use and open in another, by the state each use passes or starts with", 'early'],
    ["Back to the page, its rows from the page cache: the branch is closed as on a load, and the page takes over", 'early'],
  ],
  'early-empty-embedded': [
    ["an empty embedded list: its empty state is in the first paint, and the page module adopts it", 'early'],
    ["a list with rows: no empty state at first paint or after", 'early'],
    ["a list through a component prop and a fill over `$slot`", 'early'],
    ["status the build does not know is the page module's: `when`, `paginate`, `loadedAt` as a value", 'early'],
  ],
  'early-formatters': [
    ["date() and number() are in the first paint, as the page module writes them; relative() waits for it (the clock)", 'early'],
  ],
  'early-loading': [
    ["a loading branch is in the first paint, and the page module adopts it", 'early'],
  ],
  'early-paginated': [
    ["keyset: the early file requests the first page; the runtime takes it (no second request), $meta as after a normal first load; paging goes on", 'early'],
    ["offset: the early request is page 1 with the page size", 'early'],
    ["an early request that is not the runtime's first page is not taken: the runtime requests the page itself", 'early'],
    ["cache: the cached first page shows at once, the early response revalidates it", 'early'],
    ["page-model, offset mode with offset-param: the early file asks for the URL's page as the items to skip; the runtime takes it and pages on from there", 'early'],
  ],
  'early-per-resource': [
    ["the page module takes over what the early script painted and renders the rest when b loads", 'early'],
  ],
  'early-renderer': [
    ["an embedded use renders in the first paint through the early renderer, and the instance keeps it", 'early'],
    ["a renderer that returns false or throws leaves the root to the script", 'early'],
  ],
  'early-requests-closed': [
    ["a request whose `when` the initial state makes false: not in the early file, and made by the page module when the state lets it", 'early'],
    ["a `when` the initial state makes true: requested early, once, and taken by the page module", 'early'],
    ["what the early script may see differently keeps the request early: a stored value, the URL, a call", 'early'],
    ["a page whose only early work was such a request keeps an early file, with nothing in it, and loads as before", 'early'],
    ["a selection persisted through a child state's copy of the object: nothing stored, no request; stored, its detail is requested from the head script", 'early'],
    ["a `when` over a field its state literal names twice: requested early, once, and taken by the page module", 'early'],
  ],
  'early-text-takeover': [
    ["a list of text rows: 3 rendered early, 1 by the page module", 'early'],
    ["a branch whose top node is a text: rendered early, the other branch by the page module", 'early'],
    ["a choice whose case is a text fill: rendered early, another candidate by the page module", 'early'],
    ["the node lists the early script leaves for the page module are the nodes in the page: the texts, not the placeholders they replaced", 'early'],
  ],
  'empty-state': [
    ["first paint over state the early file knows: painted early, and adopted", 'early'],
  ],
  'first-paint': [
    ["the page module takes the first paint over without changing it, and adopts the early branch", 'early'],
    ["rows over embedded data render early, and the page module adopts them: the same nodes, nothing removed or rewritten", 'early'],
    ["early rows whose nested if/else and lists rendered early are adopted with every binding: the else branch, elements after a nested template, and all their nodes go with the row", 'early'],
  ],
  'fold': [
    ["a folded value the browser still reads is written once, as embedded data the early script reads the value: its state is made with every field, a stored model shows it and a branch over another field is as its initial value says", 'early'],
  ],
  'href': [
    ["the URL a path value that is a dot segment is refused, as in an action's URL: the link has no href, and a warning says why", 'dev'],
  ],
  'keyless-list': [
    ["the empty value before the page module embedded data that is `null`: `[]` early and in the page module", 'early'],
  ],
  'lets': [
    ["first paint and takeover the takeover changes nothing (primitive arguments)", 'early'],
    ["first paint and takeover the takeover changes nothing (an object argument, new objects at every call: rows adopted by position)", 'early'],
    ["the locale, and results that are their arguments a locale that changes between the early file and the takeover", 'early'],
    ["the locale, and results that are their arguments the same, early and after the takeover", 'early'],
    ["memo(): the app's way to keep an expensive helper's result a memoized helper in a let: parsed once for each body, early and after the takeover; its result frozen and shared", 'early'],
  ],
  'navigate-commit': [
    ["before the URL is committed, a `$url` write builds on the URL navigated to, and a navigation back is not dropped", 'platform'],
  ],
  'page-lang': [
    ["dev warning 35: text formatted in <html lang> at build while the app's locale source says another", 'dev'],
  ],
  'prefetch': [
    ["resting on a link requests the page's data; the page shows it at once, then revalidates", 'platform'],
    ["a touch waits as a hover does; a scroll that starts on a link (pointercancel) requests nothing", 'platform'],
    ["passing over a link quickly requests nothing; a mouse press requests at once", 'platform'],
    ["a link followed again soon is not requested twice", 'platform'],
    ["a mutation drops what was prefetched, and a prefetch that overlapped one is not kept", 'platform'],
    ["resources of the next page that read different parts of one response share one request", 'platform'],
    ["data this page has from the same request is handed over without a request", 'platform'],
    ["the target page's array parameters are read as lists", 'platform'],
    ["a paginated resource is prefetched at the page the link names, and the next page shows it, then revalidates", 'platform'],
    ["keyset and append lists are prefetched at their first page only", 'platform'],
  ],
  'pure-helpers': [
    ["dev warning 37: a helper called in a handler changed an argument names the helper and each path it changed, once, with the hint; no warning 36 or 15 for the same change", 'dev'],
  ],
  'recursion': [
    ["<sn-component use>: dev builds warn about a value outside the candidates, once per value; not with data-sn-else", 'dev'],
  ],
  'rendering': [
    ["an empty placeholder (the server that fills it did not) is no data: the page requests it, with no warning; invalid JSON still warns", 'dev'],
    ["an array as a URL path value is refused", 'dev'],
  ],
  'repeat-helpers': [
    ["warning 38: a helper called with the same arguments again and again while the page renders a let of the page read by every row: the helper, its calls, the time of the repeats, the let and memo()", 'dev'],
    ["warning 38: a helper called with the same arguments again and again while the page renders an argument memo() cannot key (an array of objects): the message names it", 'dev'],
    ["warning 38: a helper called with the same arguments again and again while the page renders once a helper, however often it happens again; another helper has its own", 'dev'],
    ["warning 38: a helper called with the same arguments again and again while the page renders cheap repeats, and a few slow ones, stay under the limits; the limits are the test's to set", 'dev'],
    ["warning 38: a helper called with the same arguments again and again while the page renders many repeats of a helper that costs less than memo() would: nothing", 'dev'],
    ["warning 38: a helper called with the same arguments again and again while the page renders the renders that follow each other add up; renders further apart than the gap do not", 'dev'],
  ],
  'run': [
    ["run(): starting an action from a handler a target in a data-sn-if branch that does not render: nothing, with a dev warning", 'dev'],
  ],
  'selection': [
    ["a selection change re-evaluates only the rows it concerns; the result is the same as evaluating every row", 'internals'],
  ],
  'shared-templates': [
    ["templates shared by several definitions the copies are kept once, and read their definition's props as `$pp`", 'dev'],
  ],
  'signed-in': [
    ["next-page data a guarded page's data is not requested ahead while signed out", 'platform'],
  ],
  'speculation': [
    ["dev builds warn when the CSP blocked the inline rules (a report from before mount)", 'dev'],
  ],
  'strict': [
    ["a runtime warning rejects the call that ran it; warnings() has it either way", 'dev'],
    ["SINTER_STRICT turns it on, and `strict: false` off again", 'dev'],
  ],
  'sync': [
    ["server events render with the next frame: a burst renders once; a handler still renders at once", 'todo'],
  ],
  'text-null': [
    ["null and undefined are empty text: early, at takeover and over constants", 'early'],
  ],
  'url-history': [
    ["first paint: a model on $url is filled before the page module", 'early'],
  ],
};
