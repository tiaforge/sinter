// The behaviour tests the testing module does not run, each with why. `test/lean-skips-setup.ts` skips them; LEAN_SKIPS=0
// runs them.
//
// - `platform`: sinter navigates as the platform does (full loads, the bfcache, speculation rules, cross-document view
//   transitions; a swap where the app turns it on): no Back cache of resources, no late commit of a handler's same-page navigation.

export type Why = 'platform';

/** by test file (its name without `.test.ts`): each test by its full name (its describe blocks and its own, space-joined), and why */
export const LEAN_SKIPS: Record<string, Array<[string, Why]>> = {
  'cache': [
    ["Back to a page restores its resources as they were left, without `cache`, then revalidates", 'platform'],
    ["Back ignores `cache`'s age; a paginated list comes back at its page; a POST resource is not kept", 'platform'],
    ["what Back restores is gone after a 401 and after clearStored()", 'platform'],
  ],
  'navigate-commit': [
    ["before the URL is committed, a `$url` write builds on the URL navigated to, and a navigation back is not dropped", 'platform'],
  ],
};
