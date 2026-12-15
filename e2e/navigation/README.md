# Navigation e2e: Speculation Rules, morphs

sinter across page loads in headless Chrome: what only a real browser shows, beside the fakes in
`test/behaviour/speculation.test.ts` and `transition.test.ts`.

Two pages: a list ([`index.html`](index.html), served at `/`) and an item page
([`item.html`](item.html), `/item/:id`). [`server.mjs`](server.mjs) serves the build and a JSON API
on the same origin (no request interception: that turns prerendering off), logs every request with
its `Sec-Purpose` header, and can slow the API down. The pages declare a strict policy,
`<meta http-equiv="Content-Security-Policy" content="script-src 'self'">`; the build adds the inline
Speculation Rules' hash to it (see [docs/navigation.md](../../docs/navigation.md)).

The steps:

1. The list loads.
2. **Speculation Rules:** resting the pointer on an item's link requests its HTML (`/item/2` with
   `Sec-Purpose: prefetch`, the browser), and not its data: next-page data (`GET /api/items/2` on
   hover) went with the interpreter on 2026-12-11 (docs/spec.md, "Prefetching"; lean-direct.md §8b).
3. **The prefetched page:** with the API slowed to 1.5 s, following the link shows the item page
   from the prefetched HTML (`deliveryType: navigational-prefetch`, no second request for it), then
   the title from its one request for its data.
4. **Morph:** the item's title morphed from its row (a `::view-transition-group(sn-…)` beside
   `root`), and no element keeps its `view-transition-name` afterwards.
5. **Morph back:** `history.back()` reloads the list (no back/forward cache under DevTools); with
   the API slowed again, its rows (from `cache`) are there at its first paint, held by the hold
   script, so the title morphs into its row.
6. **CSP:** no `securitypolicyviolation` on either page. Without the hash (the same policy sent
   as a response header, which the build cannot see) this step fails and step 2 misses the HTML
   prefetch, checked 2026-11-09.

Not covered: prerendering (`sinter({ prefetch: { html: { prerender: true } } })`). Chrome does not prerender while
DevTools drives it (`PrerenderingDisabledByDevTools`); `test/behaviour/speculation.test.ts` covers
what sinter does when a prerendered page is shown.

```sh
npm install                       # in the repo root first: npm run build
CHROME=/path/to/chrome node run.mjs
CHROME=/path/to/chrome CHROME_ARGS=--no-sandbox node run.mjs    # as root, e.g. in a container
```

Building with `sinter({ prefetch: false })` makes steps 2 to 5 fail (checked 2026-11-09).
