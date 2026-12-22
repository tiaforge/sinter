# Between pages: next-page data, Speculation Rules, swaps, page transitions

A sinter app is multi-page: every navigation to another page is a page load. Three things make that
load feel instant, and none needs code in the pages:

| | What you get | Browsers |
| --- | --- | --- |
| [Next-page data](#next-page-data) | The next page's data is requested while the pointer rests on its link, and the page shows it at first paint. sinter does this. | all |
| [Speculation Rules](#speculation-rules) | The browser fetches the next page's HTML, or prerenders the whole page. sinter generates the rules and [handles your CSP](#speculation-rules-and-a-content-security-policy). | Chromium |
| [Swaps](#swaps) (opt-in) | A link fetches the next page and swaps it in instead of loading it, so marked elements stay: an audio player plays on, a drawer stays open, a scroll position is kept. | Chromium 135+, Firefox 147+, Safari 26.2+ (the Navigation API with `sourceElement`) |
| [Page transitions](#page-transitions) | Pages cross-fade (a CSS rule that temper enables). `data-sn-transition` morphs a list row into its detail page. Both use the browser's view transitions. | Chromium, Safari 18.2+ |

Where a browser lacks a feature, navigation is a normal page load.

Within a page, [the URL and the history](#the-url-and-the-history) behave as in a single-page app:
Back steps through the filters and pages the user chose. A link that changes only the query is to a
sinter page what a `#hash` link is to any page: [it stays on the page](#same-page-links).

## Links

A link is an `<a href>`. When its URL is built from data, write it as a URL template, the same as an
action's URL: `data-sn-href`.

```html
<a data-sn-href="/profile/{article.author.username}" data-sn-text="article.author.username"></a>
<a data-sn-href="/article/{a.slug}#comments">Comments</a>
<a data-sn-href="?tag={$url.tag}&page={n}" data-sn-text="n"></a>
```

- **Encoded:** each `{…}` value is URL-encoded (`ada lovelace` → `ada%20lovelace`, `a/b` → `a%2Fb`); a value
  that is exactly `.` or `..` in the path is refused, so it cannot climb a segment. Nothing to forget: no
  `encodeURIComponent`.
- **The query:** a whole query value that is `null`, `undefined` or `[]` leaves its parameter out
  (`?tag={$url.tag}&page={n}` is `?page=2` without a tag); an array repeats it (`?tag={tags}` →
  `tag=a&tag=b`). An array in the path is refused (`sinter check` types a path value as an action's).
- **The start** is literal: a path (`/profile/…`), this page's query or fragment (`?…`, `#…`), or an origin
  with its `/` (`https://example.com/…`), so a value never chooses the scheme or the host (SN207). A URL that
  comes whole from data (`i.href`, a markdown link's `node.url`) stays `data-sn-attr="{ href: i.href }"`,
  whose value is checked for its scheme when it is written.
- It is a bound `href` like that one in every way: next-page data and Speculation Rules match it, a same-page
  link, a swap and `data-sn-transition` work from it, and a template over constants is written into the HTML
  as a plain `href` (a page with nothing else to run ships no JavaScript). On `<a>` and `<area>`, or on the tag
  of a component whose root is one.
- A link to a page by its file (`/item.html?id={i.id}`) arrives through a redirect once the build gives
  the page its URL: SN521 names the URL to write (`/item/?id={i.id}`).

`navigate(url)` in a handler takes a URL, not a template: build it there with `encodeURIComponent`
(`navigate('/article/' + encodeURIComponent($result.article.slug))`).

## Next-page data

Nothing to write. When a link to another page of the app is about to be followed, sinter requests
the data that page loads first. The next page shows it at its first paint, then revalidates;
`$meta.<name>.loadedAt` stays `null` until the server answers, as with `cache`.

- **When:** the pointer rests on the link for 65 ms, or the link has focus that long. A mouse press
  starts at once. A touch waits 65 ms, and a scroll that starts on the link requests nothing. Skipped
  with `navigator.connection.saveData` or on 2g.
- **What:** the resources of the target page whose `src` and `when` read only `$url`, constants and
  your helpers. A paginated one is requested at the page its first load asks for: the page the
  link's URL names with `model: $url.page` (`/?page=3`: page 3), else the first page (keyset and
  `append` lists always). Resources that read state, other resources, `$now`, or that are `for`,
  `call`, `method="POST"` or embedded, are not prefetched. Data the current page already loaded from the
  same request is handed over without a new request (not a paginated list's page: that one is requested).
- **Which links:** same-origin links to one of the app's pages, matched by the pages' `data-sn-path`
  patterns (or their file paths). Give pages a `data-sn-path` so that `/article/slug` finds
  `article.html`.
- **Requests** go through your middleware (auth headers apply) with low priority. A failed one is
  dropped and never triggers `onUnauthorized` or a login redirect. Any mutation discards what was
  prefetched.
- **With [swaps](#before-the-click) on,** a page that is swapped in needs no second request: it starts with what was
  requested for it, `loadedAt` set.
- **Off:** `sinter({ prefetch: { data: false } })`, or `prefetch: false` for this and the Speculation Rules below; for one page, see [Opting a page out](#opting-a-page-out).
- **Testing:** `render(html, { pages: { 'article.html': articleHtml } })`.

## Speculation Rules

The browser does the fetching; sinter writes the rules into every page. They cover links to the
app's pages, with eagerness `moderate` (the pointer rests on a link, or a press starts). Links
that download, open elsewhere (`target`) or are `rel="nofollow"` are left out.

The rules name each page by its paths (`/about/`, `/about`) and a page per entry by its pattern
(`/blog/:slug`). From 16 plain paths in a rule (a site with a file per post), they are one pattern,
`/((?:blog/post-…|index\.html)?)\?*#*`, whose regular expression matches exactly those paths, so a page's
rules stay a few hundred bytes however many pages the site has, and match the same links as the list.

```js
sinter({ prefetch: { html: true } })          // default: the next page's HTML
sinter({ prefetch: { html: { prerender: 'auto' } } })   // the build decides per page (below)
sinter({ prefetch: { html: { prerender: true } } })   // the whole page, data included, before the click
sinter({ prefetch: { html: false } })         // none
sinter({ prefetch: { html: { delivery: 'header' } } })   // by a response header; see the CSP section
```

Prerendering runs the next page before anyone sees it: its requests go out and its custom elements start.
Streams (`<sn-sync>`) wait until the page is shown, and then every resource is reloaded, since it
may have loaded minutes earlier. Use it for apps whose pages do nothing on load but read, or let the
build pick those pages.

### Prerendering chosen per page

`prefetch: { html: { prerender: 'auto' } }` (with `delivery` beside it if you need it) prerenders the
pages the build can show do nothing on load but read, and prefetches the HTML of the others. A page
is prerendered when:

- every resource loads with a GET (`src`, also `for`): none has `call`, `method="POST"` or `then`;
- no handler is for an event the page can fire without a visitor: only clicks, keys, pointer, input,
  form, drag, clipboard and dialog-closing events, and `data-sn-on-sn-navigate`; not `load`, `error`,
  `toggle`, `focus`, `scroll`, `sn-error` or a component's own events;
- it has no component with a script, no other custom element, no lazy package that loads as it renders
  (`data-sn-import`, a helper of `sinter({ lazy })`; `data-sn-preload` only fetches), and no
  `<script>` of its own other than data (JSON, JSON-LD, an import map);
- it is not `<html data-sn-prefetch="off">` (that page is in no rule at all), and with swaps on it is a page
  that does not swap (those are in no rule either);
- the app's modules every page runs (`sinter.config`, `sinter.early`, the helpers and actions modules,
  and what they import) do nothing as they load: their top level only declares (functions, classes,
  constants from literals and functions, `import.meta.env`) and calls sinter's configuration
  (`configure()`, `header()`, `onUnauthorized()`, `loginRedirect()`, `memo()`), and a package they
  import says `"sideEffects": false` in its package.json. One that does more (an analytics call,
  `customElements.define()`, an import of a package that does not say) turns prerendering off for
  every page.

A stream (`<sn-sync>`) does not count: it connects once the page is shown. The build prints which pages
links prerender and, for each other one, what it found. A link whose URL another, prefetched page's
`data-sn-path` also matches (`/article/new` beside `/article/:slug`) is prefetched. The rules are the same
inline and by header.

Prerendering costs what the build cannot see: each prerendered page loads its data before anyone asks
(and, when shown, again), and a server that counts page views counts a page nobody may open (its
request carries `Sec-Purpose: prefetch;prerender`). That is why `true` stays the default.

## Speculation Rules and a Content Security Policy

> **With a CSP sent as a response header, add `'inline-speculation-rules'` to its `script-src`.**
> sinter writes the rules into every page as an inline `<script type="speculationrules">`, which
> needs no server setup, but a policy like `script-src 'self'` blocks it: the browser logs a
> violation and prefetches nothing. Next-page data still works. Dev builds warn in the console when
> this happens.

| Your setup | What to do |
| --- | --- |
| No CSP | nothing |
| CSP in the page (`<meta http-equiv="Content-Security-Policy">`) | nothing: the build adds the rules' hash to it |
| CSP header with a nonce, through Vite's `html.cspNonce` | nothing: Vite puts the nonce on the rules script, in build and dev |
| CSP sent as a response header | add `'inline-speculation-rules'` to its `script-src` (or the hash the build prints), or deliver the rules by header (below) |

`'inline-speculation-rules'` allows speculation rules only, no other inline script. The hash
(`sha256-…`, printed by the build when a page has no CSP `<meta>`) allows exactly these rules and
changes when the app's pages change. A policy that already allows inline scripts
(`'unsafe-inline'`) needs nothing; the build leaves such a `<meta>` as it is, since adding a hash
would turn `'unsafe-inline'` off for other inline scripts.

Everything else on this page, and the script that holds the first paint, works under
`script-src 'self'` as is.

### Delivering the rules by a response header

No CSP blocks rules delivered this way:

```js
sinter({ prefetch: { html: { delivery: 'header' } } })   // or { prerender: true, delivery: 'header' }
```

The build then writes `speculation-rules.json` at the site root and no inline script. Your server
has to:

- send `Speculation-Rules: "/speculation-rules.json"` with every page (under Vite's `base`:
  `"/app/speculation-rules.json"`; the build log prints the exact value);
- serve that file as `Content-Type: application/speculationrules+json`. The browser rejects
  `application/json`, which most static hosts use for `.json`.

`vite dev` and `vite preview` do both. For a host, for example:

```nginx
# nginx
location = /speculation-rules.json { default_type application/speculationrules+json; }
add_header Speculation-Rules '"/speculation-rules.json"';
```

```text
# Netlify / Cloudflare Pages: _headers in the build output
/*
  Speculation-Rules: "/speculation-rules.json"
/speculation-rules.json
  Content-Type: application/speculationrules+json
```

Browsers load Speculation Rules only as inline JSON (also when a script adds them) or from that
header. `<script type="speculationrules" src>` is not supported, and there is no `<link>` or
`<meta http-equiv>` form. A `<link rel="prefetch">` hint is no substitute: Chromium reuses its
response for the navigation only when the page is served cacheable (`max-age` above 0), which most
hosts do not do for HTML.

## The URL and the history

`$url` is bindable: `data-sn-model="$url.q"` on a search field, `$url.sort` on a select,
`model: $url.page` in a list's `paginate` ([Page in the URL](pagination.md#page-in-the-url)). Back and
Forward then restore what the user saw, reload and shared links show the same. The kind of entry is
decided where the write happens:

| Write | History |
| --- | --- |
| a handler run by the user's event (a click, a select's `change`), and what it causes (`emit`, an action it started and that action's `then`/`catch`) | new entry |
| a select, radio or checkbox model; a component's model | new entry |
| a number or range model | at its pause (250 ms): a burst of steps (spinner clicks, arrow keys) is one new entry, a later change another |
| `page()` | new entry |
| a text-field model: typing | at each pause (250 ms); the first commit of a typing run adds an entry, later ones replace it |
| a handler on `input` (a keystroke) | replaces, at once; on a checkbox, radio or select itself it is a choice: a new entry |
| a resource's or stream's `then`, `sn-error` handlers, anything no user event caused | replaces |
| a list's reset to page 1 after its URL changed | replaces (with a typing commit waiting, it goes into that one) |
| a [same-page link](#same-page-links) | new entry: the link's URL, as written |
| Back, Forward | writes nothing |

A typing run ends at a new entry, at `change` on the field (Enter, or leaving it, which a click on a
link does before navigating) and at Back or Forward. So typing "foo", Enter, then "bar" gives two
entries; typing slowly, pausing between words, gives one. There is no attribute to change these
rules, and no other pause.

| You do | URL | Back |
| --- | --- | --- |
| type "sinter" | `?q=sinter` | before the search |
| pick a tag | `?q=sinter&tag=go` | before the tag |
| page › twice | `…&page=3` | page 2 |
| change the tag on page 3 | `…&tag=js`, `page` removed | page 3 with the old tag |
| open a result, Back | | the same results (usually from the bfcache) |

- One flush writes the URL once, the strongest kind winning; a write that does not change the query
  does nothing. The other parameters keep their order; path parameters (`data-sn-path`) stay in the
  path and are read-only: changing one is a link to another page.
- Values are written as a reload reads them: numbers as strings (`0` is `'0'`), `true` as `'1'`;
  `false`, `null`, `undefined`, `''` and `[]` delete the parameter. A handler that reads its own write
  sees the string; `+$url.page` gives a number. `'0'` is truthy, as in JavaScript.
- A parameter bound to a `<select multiple>` or to checkboxes with a `value` is a list, decided at
  build time: `?tag=go&tag=js` reads as `['go', 'js']`, no parameter as `[]`. A single value written to
  it is wrapped. Test it with `$url.tag.length` (a bare list is always truthy: SN211); a parameter
  bound as a list in one place and one value in another is SN210.
- Browsers refuse history calls made too often (Safari throws): sinter keeps `$url` and warns in dev.

## Remembered parameters

A mail page keeps its account and folder in the URL, so that Back, reload and a shared link show the same. Its plain
URL (`/mail/`, a bookmark, a link in the menu) says nothing about them. Name them on `<html>`, and the page opens
there as the visitor left it:

```html
<html lang="en" data-sn-remember="account folder">
```

- **What is kept.** The named query parameters that the page has, in a cookie of this page (`sn-url-mail`, `Path=/`,
  a year, `SameSite=Lax`), saved whenever one changes. The page is the same in every language, and on every path of
  its `data-sn-path`; a tenant's ([axes](static-pages.md#a-site-per-tenant-axes)) is its own. A view over 2,048
  characters is not kept. The cookie goes with every request of the site, so remember a few short values; it is for a
  view, not for anything secret. If your cookie banner lists cookies, list it.
- **When it applies.** Only where the URL has no query. `/mail/?message=5` is taken as it is written, and leaves what is
  kept alone. Otherwise the page's first script puts the parameters into the address bar, in the same history entry,
  before anything reads `$url`: requests and the first frame are those of the full URL.
- **Clearing one.** `$url.folder = null` takes it out of the URL and the cookie. So does the page's own plain link
  (`<a href="/mail/">` on `/mail/`): it shows the plain page.
- **When it is gone.** If the page opened with what it remembered and a resource that reads one of the parameters is
  refused (a 4xx such as the 404 of a deleted account; not 401, 408, 425 or 429), the page takes them out of the URL and
  the cookie and loads what the plain URL shows. The visitor sees no error; request middleware and error reporting still
  see the failed request. State your page copied from `$url` is not reset, so read `$url` itself. Where the visitor's
  own URL names something that is gone, the error stays.
- **With embedded data.** The server layers read the cookie too, and fill the page as if its URL had the parameters
  ([the details](first-paint.md#remembered-parameters)). Update the layer with sinter: an older one refuses the build.
- **Next-page data** for a link to the plain URL is requested for the remembered one.

`data-sn-remember` goes on `<html>` or a layout's tag (elsewhere SN102). A name that is part of the page's path, or that
the page never reads, is SN401. For a value that is not in the URL, use
[`data-sn-persist`](attributes.md), which keeps it in `localStorage`, where no server sees it.

If the app has a [`src/sinter.early.ts`](first-paint.md#your-own-early-code), it may run before the URL has the
parameters: do not read `location.search` there.

## Same-page links

A plain click on a link to the page itself that changes only query parameters the page reads stays
on the page: a new history entry, and the page shows what loading the link's URL would show. Only
the state you made (`data-sn-state`) and the scroll position stay. Nothing to write (and `navigate(url)` in a handler,
`then` or `catch` follows the same rule, `{ replace: true }` in the current entry):

```html
<a data-sn-href="?tag={$url.tag}&page={n}" data-sn-text="n"></a>
<a href="?feed=following">Your feed</a>
```

- **Which clicks:** the primary button without Ctrl, Cmd, Shift or Alt, on a link with the same
  origin and path (path parameters included: `/tag/go?page=2` → `/tag/go?page=3` stays,
  `/tag/go` → `/` loads), when every parameter that differs is one the page reads (`$url.<name>`).
  A link with `download`, a `target` other than `_self` or `rel="external"`, a click a handler
  prevented, and a parameter the page does not read (`?lang=de`, one a server or a custom element acts on)
  load the URL as before. Middle-click and Ctrl/Cmd-click open a new tab, as always.
- **What follows:** `$url` takes the link's query, and everything that reads it follows as after
  Back or Forward: a list with a [`model`](pagination.md#page-in-the-url) loads the link's page, so
  `?tag=js&page=3` shows page 3 and `?tag=js` page 1. A text field's pending typing gets its own
  entry first. A link to the current URL changes nothing. A `#hash` in the link is followed by the
  browser, in the new entry.
- **What it does not do:** no other path or page (that is a page load, always); no cross-document
  view transition (the list keeps its rows until the response, as with `page()`); no
  `<form method="get">` (bind the field instead: `data-sn-model="$url.q"`).
- **Which pages:** the build loads it (`@tiaforge-ui/sinter/runtime/query-links`, about 0.7 KB gzip) on a
  page that reads a query parameter by name and has a link it can see goes to the page: a static
  `href` (`?page=3`, the page's own URL or its file, `about.html?q=1`), a `data-sn-href` template
  that starts with one, or a `data-sn-attr` `href` that does (followed through `+`, template literals,
  `?:`, `||` and `??`). A link it
  cannot see (an `href` from data, a helper, a link a custom element renders) loads its URL, as before. A
  page that reads `$url` whole or by a computed name (`$url[k]`), or has a `<base href>`, does not
  load it: every link loads. The same link in a layout stays on one page and loads from another: it
  depends on what each page reads. A parameter that is a path parameter (`/tag/:tag`) is not a
  query parameter the page reads, on any of its paths, as for `$url` writes.
- **Building the query:** `href="?page=3"` keeps only `page`, as any URL resolves: on `?tag=go` it
  drops the tag. Build the whole query: `data-sn-href="?tag={$url.tag}&page={n}"` (a tag that is not
  set is left out). A pager link (a query-only `href` or `data-sn-href` that sets a `model`
  parameter) that drops other parameters the page reads is SN519; a filter or tab link that drops the
  page is how the list starts at page 1, and needs nothing.
- Next-page data leaves same-page links alone. Speculation Rules on such a page leave out its own
  path with any other query, so a link there that changes a parameter the page does not read
  (and loads) is not prefetched either.
- A history call the browser refuses (Safari, called too often): the link loads.

For a pager, links are the recommended form: crawlable, a new tab, copy link, and on the page with
this. `page(next)` stays for relative moves and buttons. A pager link should carry
`aria-current="page"` for the active page.

## Swaps

Turned on for the whole app with `sinter({ swap: true })`. A link, `navigate()`, `location.assign()`, Back
or Forward to another page of the app then fetches that page's HTML (the same request a page load sends:
nothing changes on the server) and swaps it in: the body is replaced, the title and sinter's own head
nodes are the new page's, its stylesheets come and the old page's go, and the new page's code mounts in
the same step. Elements both pages mark with the same `data-sn-permanent` name are moved into the new
page as they are:

```html
<!-- in a layout or component every page uses -->
<details data-sn-permanent="dock">
  <summary>Player</summary>
  <audio controls src="/tone.wav"></audio>
  <textarea aria-label="Notes"></textarea>
</details>
```

The sound plays on, the notes keep their text and the drawer stays open. A kept element may bind: the
next page's code takes it over, so its bindings follow the new page (a prop the page passes, an active
link), and its rendered rows and branches are adopted, not built again. What the old page's code held for
it starts again: its `data-sn-state` from its initial value (unless persisted), its resources, and its streams unless the next
page declares the same URL ([sync.md](sync.md#connection-rules)).
Write such an element once, in the layout or a component every page uses: the build checks that every
page that keeps it writes it in that one place (`SN346`), and that it holds no `<slot>` (each page would fill
it with its own content). Constants a page passes it, and components in it, stay bindings, so the next
page's values apply. Leave playback to the media (`SN541` for a bound `muted`):
the next page writes each binding once when it mounts. A `data-sn-model` field inside it shows its state's
value again (persist it to keep what was typed). Focus inside a kept element stays; otherwise focus goes to
the document, as after a load. Each history entry keeps its scroll position, a
link's `#hash` is scrolled to, and the new title is announced to screen readers.

### Before the click

A swap starts before the click, so the next page is there soon after it. When a link to a page that swaps is about to
be followed (the pointer rests on it for 65 ms, it has focus that long, or a press starts on it), these are
requested side by side, and kept for one page at a time, the last one pointed at:

- the page's HTML, used if the click comes within 30 seconds;
- the scripts and stylesheets it needs that the document lacks, preloaded but not run. The build writes each page's
  files into one small list (`assets/pages-….json`, named by `<link data-sn-pages>` in every page that swaps), read
  about a second after the first page's `load`, or when the pointer or the focus first moves;
- its [data](#next-page-data).

As the link is pressed (the primary button, no modifier key), the page is read and its code runs (it is not mounted),
so the click has only the swap left. A press that ends elsewhere has run that page's modules: as each runs once per document, they do not run again later.

The scripts and stylesheets do not wait for the pointer: once a page has been idle for a while (from about 1.5 seconds
after the first page's `load`, half a second after a swap), those of the pages that links on the screen lead to are
preloaded at low priority, each file once per document. A page with a large module of its own is then there at the first
click too. No HTML and no data is requested for this.

What has not been requested by the click is requested then, also side by side. The next page mounts with the data that
is there and takes over the requests still on their way, so each is sent once. It asks again for data more than 5
seconds old at the click, and for data that a [stream](sync.md#connection-rules)'s events have changed since. Any
mutation discards the HTML and the data requested before it, and data is also dropped when the app clears what it stored (a sign-out).

Nothing is requested or run before the click with `navigator.connection.saveData` or on 2g, nor for a page with
`<html data-sn-prefetch="off">`. Only the data is requested for a link that loads its page (`data-sn-swap="off"`) or is
`rel="nofollow"`; for a page in another language, which is always loaded, the data and the files.
To turn it off for the app:

| `sinter({ prefetch })` | HTML and files | Data |
| --- | --- | --- |
| `{ html: false }` | at the click | before the click |
| `{ data: false }` | before the click | by the next page, once it has mounted |
| `false` | at the click | by the next page, once it has mounted |

Your server sees a `GET` for a page that is then not opened, as with [Speculation Rules](#speculation-rules): a page
whose `GET` has an effect opts out.

### What differs from a load

**What a swap does not do that a load does,** and which to check before turning swaps on:
- The next page's inline and classic scripts do not run, and `load` and `DOMContentLoaded` do not fire
  again (analytics that count loads count only the first). The build warns for such scripts in a
  page's body (`SN540`). App modules run once per document: per-page work goes in a listener for
  `sn-page`, which `document` gets after each page mounts, the first one included
  (`e.detail.kind` is `load`, `push`, `replace` or `traverse`).
- Another origin's module scripts on the next page (an analytics beacon your CDN injects) run after the swap,
  once per document, with their `integrity` checked, as on a load. The swap does not wait for them, and one that
  does not load (blocked by an extension) does not stop it: only the app's own modules do.
- Every page runs under the first page's response headers, its Content-Security-Policy included: one
  policy for the app. With a nonce policy, put each response's nonce in `<meta name="csp-nonce"
  content="…">` too: the swap trusts what the server gave the next page's nonce (its styles, its module
  scripts) and gives it the document's; markup with any other nonce stays blocked, as
  on a load.
- The attributes of `<html>` and `<body>` are the next page's: one that a script set at run time (a theme
  class) is set again in `sn-page`.
- Head elements other than the title, sinter's and the stylesheets (descriptions, Open Graph,
  canonical links) stay as the first page had them: they are for crawlers and link previews, which load
  each page.
- The old page's work that is still on its way when the swap happens finishes without it. A resource
  response that arrives afterwards is dropped: it is not stored and the resource's `then` does not run.
  An action's request still completes, because writes outlive the page as they do on a load. But its
  `then`, `catch`, write-through and sign-in redirect do not run, so a `then` that navigates can't move the
  visitor off the page they are on now. A write that fails is still reported to `onError`.

**What stays a page load:** a page that answers with an error or something other than HTML, a page with
another CSP `<meta>`, `<base>` or language, a form's navigation, a link with `rel="external"`,
`download` or another `target`, a reload, and anything where the browser has no Navigation API (or one without `sourceElement`: Chromium 102 to 134). Take a
page out with `<html data-sn-swap="off">` (links to it load it, and links from it are page loads), and a
single link with `<a data-sn-swap="off">`. The build lists the pages that swap: any other URL, such as an
API's logout link, is the browser's.

Pages that ship no JavaScript stay without it unless they keep an element: a link to one swaps it in
(requested once, nothing to mount); links from it, and Back and Forward from it, are page loads.
Speculation Rules leave out the pages that swap: the swap requests the next page itself. A link the server
redirects shows the redirect's address. A history write while the next page is fetched (a `$url` field
typed in, a script's `replaceState`) does not lose the link. A kept element may not be inside another, nor
be `<html>`, `<head>`, `<body>` or in the head (`SN346`).

## Refusing a navigation

`data-sn-on-sn-navigate` runs before any navigation away from the page while its element is on it (a link,
one to another site or with `rel="external"` too, `navigate()`, Back where the browser can still refuse
it), and `$event.preventDefault()` refuses it.
`$event` has `to`, `from`, `kind` (`push`, `replace`, `traverse`) and `trigger` (the link or the element
whose handler called `navigate()`):

```html
<form data-sn-state="{ dirty: false }" data-sn-on-input="dirty = true"
      data-sn-on-sn-navigate="dirty && $event.preventDefault()">
  <p data-sn-show="dirty">Save or discard your changes before you leave.</p>
```

It does not run on hover (next-page data asks no guard) or for a reload, which stays `beforeunload`'s.

## Opting a page out

`<html data-sn-prefetch="off">`: no other page prefetches this page's data or HTML (for a swap either), or prerenders
it. Use it for a page that does something when it loads, such as a logout page that clears the
session. The attribute is read at build time and does not stay in the page. Links cannot be opted
out one by one: the browser's rules can only skip a link by something in the page.

## Page transitions

**The fade** is one CSS rule, `@view-transition { navigation: auto; }`, which the browser applies.
temper has it on by default (turn it off with `@view-transition { navigation: none; }` in your
CSS); without temper, add it to your stylesheet, inside
`@media (prefers-reduced-motion: no-preference)` so reduced motion turns it off, as temper's does.

**The morph:** give the same `data-sn-transition` name to an element in a list row and to the
element it becomes on the detail page:

```html
<!-- list -->
<template data-sn-for="a in articles">
  <a data-sn-href="/article/{a.slug}"><h2 data-sn-transition="'article-' + a.slug" data-sn-text="a.title"></h2></a>
</template>

<!-- article.html, data-sn-path="/article/:slug" -->
<h1 data-sn-transition="'article-' + $url.slug" data-sn-text="article.title"></h1>
```

- Following the row's link morphs one into the other; going back morphs it back.
- Only that pair is named, and only during the transition: a list of a thousand rows asks the
  browser to capture one element, not a thousand.
- Style all morphs with `::view-transition-group(.sn-transition) { animation-duration: 300ms; }`
  (the names themselves are hashes).
- **The element must be there at the page's first paint**, which is when the browser captures it.
  When a morph is pending, sinter holds that paint until the page has mounted, but not until
  responses arrive. Render the element from `$url`, `cache`, prefetched or embedded data. Back to a
  list needs nothing: its rows come back as it was left ([Back and Forward](resources.md#back-and-forward)).
  A link to a list (not Back) morphs into it only with `cache` on its resource, or its rows arrive too
  late and it only fades.
- One morph per navigation. Navigations sinter starts itself (a redirect) do not morph, except a swap
  that loads its page instead: that load still morphs from the link's row.
- **Reduced motion:** when the visitor's system asks for reduced motion (`prefers-reduced-motion: reduce`),
  nothing morphs. The fade is your CSS: temper's rule turns it off then too; without temper, put your
  `@view-transition` rule inside `@media (prefers-reduced-motion: no-preference) { … }`.

**Swaps** follow the same rule as loads: a swap fades only where the stylesheet asks for page transitions
with `@view-transition { navigation: auto }` (and its `@media` holds), so reduced motion and temper's
setting apply. Morphs work across a swap, and each kept element is named for the transition (class
`sn-keep`), so it stays still while the page changes around it. On a swap, an element the next page renders from its first
response (a title inside `data-sn-if="article"`) still morphs: the old page stays on screen until it
is there, for at most 500 ms. On a page load it must render from what the page has when it mounts
(`$url`, `cache`, prefetched or embedded data).

**Types** tell a stylesheet what kind of navigation runs: `sn-push`, `sn-replace` or `sn-traverse`, and on
Back or Forward also `sn-back` or `sn-forward`. Every swap has them; a page load has them on pages with a
morph (`data-sn-transition`), where sinter's code is there for the browser's `pageswap` and `pagereveal`:

```css
:root:active-view-transition-type(sn-back)::view-transition-old(root) { animation-name: slide-to-right; }
```
