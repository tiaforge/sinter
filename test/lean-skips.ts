// The behaviour tests the lean back end does not run (SINTER_BACKEND=lean; docs/proposals/redesign-notes/lean-direct.md,
// gate 1), each with why. `test/lean-skips-setup.ts` skips them there; on the interpreter they all run.
//
// - `early`: what the separate early script does (its first paint, the page module taking it over). Lean has one script
//   per page, in the head, which renders as the parser passes the roots: there is no early file and no takeover.
// - `platform`: lean navigates as the platform does (full loads, the bfcache, speculation rules, cross-document view
//   transitions; a swap where the app turns it on): no Back cache, no data prefetch on a link's hover, no late commit
//   of a handler's same-page navigation.
// - `internals`: how the interpreter does it (its marks on elements, its anchor comments, how often it evaluates a
//   row): lean's result is the same.

export type Why = 'early' | 'platform' | 'internals';

/** by test file (its name without `.test.ts`): each test by its full name (its describe blocks and its own, space-joined), and why */
export const LEAN_SKIPS: Record<string, Array<[string, Why]>> = {
  'anchors': [
    ["first paint and takeover an early render that failed (nodes between the comments, no mark on the start) is cleared, not doubled", 'early'],
    ["first paint and takeover the early script renders the rows between the comments, and the page module adopts them: the same nodes", 'early'],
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
  'compute': [
    ["the early script a result in the page: the let is early, painted before the page module, which takes over without writing", 'early'],
    ["an early-rendered component whose script loads lazily a result in the page: painted early and kept; a prop changed before the script connects is built: module first", 'early'],
    ["an early-rendered component whose script loads lazily a result in the page: painted early and kept; a prop changed before the script connects is built: script first", 'early'],
  ],
  'destroy': [
    ["its handlers go with it: a click changes nothing (the marks on elements that stay are the swap's to clear)", 'internals'],
  ],
  'early-closed': [
    ["a field its state literal names more than once is not known to start as written `{ open: false, keep: false, open: true }`: the branch is in the first paint and the takeover writes nothing", 'early'],
    ["a persisted model writes the field the branch reads: kept, and the stored value opens it in the first paint", 'early'],
    ["a value the build computed counts as what its JSON gives back Infinity (an unlimited plan): `!limit` is false over the number, true over the embedded null", 'early'],
    ["a value the build computed counts as what its JSON gives back NaN (the mean of no values): `mean == null` over the embedded value", 'early'],
    ["in a row over embedded data: the branch over state is left out of the row, the one over the item is painted", 'early'],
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
  'selection': [
    ["a selection change re-evaluates only the rows it concerns; the result is the same as evaluating every row", 'internals'],
  ],
  'signed-in': [
    ["next-page data a guarded page's data is not requested ahead while signed out", 'platform'],
  ],
  'text-null': [
    ["null and undefined are empty text: early, at takeover and over constants", 'early'],
  ],
  'token': [
    ["the first paint signed out is known before the page module: the early script renders the signed-out branch, and the page module keeps it", 'early'],
    ["the first paint with a token stored: loading, not signed out", 'early'],
  ],
  'url-history': [
    ["first paint: a model on $url is filled before the page module", 'early'],
  ],
};
