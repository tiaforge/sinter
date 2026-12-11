// The behaviour tests the lean back end does not run (SINTER_BACKEND=lean; docs/proposals/redesign-notes/lean-direct.md,
// gate 1), each with why. `test/lean-skips-setup.ts` skips them there; on the interpreter they all run.
//
// - `early`: what the separate early script does (its first paint, the page module taking it over). Lean has one script
//   per page, in the head, which renders as the parser passes the roots: there is no early file and no takeover.
// - `platform`: lean navigates as the platform does (full loads, the bfcache, speculation rules, cross-document view
//   transitions; a swap where the app turns it on): no Back cache, no data prefetch on a link's hover, no late commit
//   of a handler's same-page navigation.
// - `dev`: a dev build's warning or check. Lean has no dev module yet: the behaviour these tests check is right, the
//   warning is missing (to port before the interpreter goes, gate 2).

export type Why = 'early' | 'platform' | 'dev';

/** by test file (its name without `.test.ts`): the tests (a part of the full name, `>`-joined) and why */
export const LEAN_SKIPS: Record<string, Array<[string, Why]>> = {
  // ---- early
  'early-closed': [['', 'early']],
  'early-empty-embedded': [['', 'early']],
  'early-formatters': [['', 'early']],
  'early-loading': [['', 'early']],
  'early-paginated': [['', 'early']],
  'early-per-resource': [['', 'early']],
  'early-renderer': [['', 'early']],
  'early-requests-closed': [['', 'early']],
  'early-text-takeover': [['', 'early']],
  'empty-state': [['first paint over state the early file knows', 'early']],
  'first-paint': [
    ['the page module takes the first paint over without changing it', 'early'],
    ['rows over embedded data render early, and the page module adopts them', 'early'],
    ['early rows whose nested if/else and lists rendered early are adopted', 'early'],
  ],
  fold: [['the early script reads the value', 'early']],
  'keyless-list': [['the empty value before the page module', 'early']],
  'text-null': [['null and undefined are empty text: early, at takeover', 'early']],
  'branch-text-loop': [['early, then the page module', 'early'], ['an early branch with a nested if and a loop, adopted', 'early']],
  lets: [
    ['first paint and takeover > the takeover changes nothing', 'early'],
    ['a locale that changes between the early file and the takeover', 'early'],
    ['the same, early and after the takeover', 'early'],
    ['parsed once for each body, early and after the takeover', 'early'],
  ],
  anchors: [
    ['first paint and takeover > the early script renders the rows between the comments', 'early'],
    ['first paint and takeover > a stripped, duplicated or unpaired anchor is a dev warning', 'dev'],
  ],
  compute: [
    ['the early script > a result in the page', 'early'],
    ['an early-rendered component whose script loads lazily > a result in the page: painted early', 'early'],
    ['is dev warning 39', 'dev'],
  ],
  // (its other renders of each seed are compared: only the first paint before the page module is the early file's)
  'component-fuzz': [['random nested components', 'early']],
  'url-history': [['first paint: a model on $url is filled before the page module', 'early']],
  // ---- platform
  prefetch: [['', 'platform']],
  'signed-in': [["a guarded page's data is not requested ahead while signed out", 'platform']],
  cache: [
    ['Back to a page restores its resources as they were left', 'platform'],
    ["Back ignores `cache`'s age", 'platform'],
    ['what Back restores is gone after a 401', 'platform'],
  ],
  'navigate-commit': [['before the URL is committed, a `$url` write builds on the URL navigated to', 'platform']],
  // ---- dev
  'alias-event-detail': [["the dev module's write check fires", 'dev']],
  'alias-resource': [['throws in a dev build', 'dev']],
  'alias-script-state': [["the dev module's check fires", 'dev']],
  details: [['dev builds warn', 'dev']],
  'dev-errors': [['', 'dev']],
  'dev-writes': [['warning 36', 'dev']],
  'page-lang': [['dev warning 35', 'dev']],
  'pure-helpers': [['dev warning 37', 'dev']],
  recursion: [['dev builds warn about a value outside the candidates', 'dev']],
  'repeat-helpers': [['warning 38', 'dev']],
  strict: [['a runtime warning rejects the call that ran it', 'dev'], ['SINTER_STRICT turns it on', 'dev']],
  speculation: [['dev builds warn when the CSP blocked the inline rules', 'dev']],
  rendering: [['an empty placeholder (the server that fills it did not) is no data', 'dev'], ['an array as a URL path value is refused', 'dev']],
  href: [['a path value that is a dot segment is refused', 'dev']],
  run: [['a target in a data-sn-if branch that does not render: nothing, with a dev warning', 'dev']],
};
