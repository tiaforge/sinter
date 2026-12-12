# First paint

The first frame a visitor sees is already correct: the layout, the language, the current nav item,
values the visitor saved last time, and (with the optional server layer) the real data. No empty
states that jump, no layout shift. It works on a plain static host, on the first visit, in every
browser.

What can be in the first frame depends on where the value comes from:

| The value comes from | In the first frame | How |
| --- | --- | --- |
| A literal `data-sn-state` field | yes, even without scripts | [Build-time constants](#build-time-constants) |
| Messages, persisted values, helpers, `$locale`, the URL (`$url`), state | yes | [The page's script](#the-pages-script) |
| Your API, with the server layer | yes | [Embedded data](#embedded-data) |
| Your API, without it | after one round trip, started while the head is parsed | [Requests start early](#requests-start-early); its list's space and its loading branch are in the first frame: [reserved space](#reserved-space) |

## Build-time constants

A binding outside any `<template>` whose value is known at build time is written into the HTML
as the runtime would write it:

```html
<body data-sn-state="{ here: '/mail/' }">
  <a href="/mail/" data-sn-attr="{'aria-current': here === '/mail/' ? 'page' : null}">Mail</a>
  <a href="/calendar/" data-sn-attr="{'aria-current': here === '/calendar/' ? 'page' : null}">Calendar</a>
</body>
```

The built HTML already has `aria-current="page"` on Mail. This is what a browser with scripts
disabled shows.

A binding qualifies when it reads only `data-sn-state` fields with a constant initializer, and
constants. Fields count one by one: in `{ here: '/mail/', at: $now }`, `here` is still constant.
A helper call over constants is a constant too, when the helper's code can run at build time (it
uses only JavaScript's own deterministic globals: [static pages](static-pages.md#helpers-and-files-at-build-time)).
Other helpers, `$locale` and persisted values are not constants (the page's script renders those before the first paint). A
refused URL or style is left out.

A binding that reads nothing that can change, such as a component's prop given as a literal
(`<seo-tags data-sn-with="{ title: 'About' }">`) or a state field that nothing on the page writes
(`nav: 'home'` read by a nav link's class), is only in the HTML: the page script carries nothing for
it. One that reads state a handler, a model, a `then` or a component's script writes stays bound.
The same holds inside templates: such a binding is written into the template's markup, so every
row or branch is cloned with it. And a `data-sn-if` over state nothing writes is decided at build
time: its branch (or its `data-sn-else`) is page markup, written and painted like the rest. A
`data-sn-for` over a constant list (a literal, a prop given as one, state nothing writes) whose rows read
only the item, its index and constants is unrolled at build time: its rows are page markup too. This
goes on at any depth: a loop in a row over the row's item is unrolled the same way, a `data-sn-if` in a
row is decided per row, and an `<sn-component use>` renders the component each row or use chooses as
page markup; a component used inside itself over constant props (a content tree) is expanded the same
way, at any depth, up to 10,000 rows and components per page.
A component's templates are decided per use.

Such bindings on an `<img>`, and constant classes and styles, are written before the build
optimizes images and computes the layout, so a constant image is optimized like one you wrote
([images](images.md#what-is-optimized)) and a constant class counts for its `sizes` and for
[reserved space](#reserved-space).

A page where all of it is constant has nothing left to run, and ships no JavaScript at all: see
[pages without JavaScript](static-pages.md).

## The page's script

Everything else is rendered by the page's script, before the first paint. A built page has two classic scripts in
its head, before the stylesheets: the runtime, one file every page shares (cached across pages), and the page's own,
with its bindings and the parts of the runtime only it uses. The page's script renders each element as the parser
passes it, so what it shows is in the first frame, in Chromium, Firefox and Safari, with nothing hidden while it runs:

- messages, in the language picked from the visitor's saved choice or browser settings
- persisted values (`data-sn-persist`)
- state, including fields initialized by helpers or `$locale`
- the URL: `$url`'s query and its `data-sn-path` parameters (the current nav item, a tab from `?feed=`)
- `data-sn-if` branches and `data-sn-for` loops over all of that
- a resource's status before its data: no rows yet, and loading (`$meta.<name>.loading`), so a "Loading…" branch is
  in the first frame ([below](#loading-branches))
- embedded data ([below](#embedded-data))
- your own code in `src/sinter.early.ts` ([below](#your-own-early-code))

There is one renderer: what the first frame shows is what the page keeps, with no second pass to take over from.
What only interactions need (running actions, same-page links, server-event streams) is loaded as scripts of their
own once the page has rendered; a trigger before then waits for it.

What only a closed `<dialog>` renders is not in the page's script either: the bindings inside each `<dialog>` without
`open`, and the templates, components and helper modules only they use, are the page's later script, fetched after
the window's `load` event. Until a dialog opens, the build's markup is all it needs. One opened before the later
script is there renders when it arrives. If the fetch fails, `sn-error` reports it once, and the dialog asks again the
next time it opens. Nothing to configure: a page with dialogs for compose, settings or an account form gets a smaller
script (Caley's mail page: 79 → 70 KB gzip, its text 70 ms sooner on a throttled phone).

The first `Intl` formatter a document builds costs the browser about 10 ms, and about 40 ms on a phone (its locale
data, measured in Chromium; the ones after it a fraction of a millisecond). So a date in a date style alone (`date(v)`,
`date(v, 'long')`), on a page in one language, is not formatted with `Intl`: the build writes the style's patterns
into the page's script, which fills them in ([expressions](expressions.md#date-styles-from-the-build)). A date with a
time, `number()` and `bytes()` still build a formatter.

### Your own early code

`src/sinter.early.ts` is optional app code that runs before anything is rendered, for example to
connect another i18n library's locale, so the first paint is already in the visitor's language:

```ts
// src/sinter.early.ts
import { configure } from '@tiaforge-ui/sinter';
import { getLocale, setLocale } from './paraglide/runtime.js';
configure({ locale: { get: getLocale, set: setLocale } });
```

It is the first thing every page's script runs, before `src/sinter.config.ts`; both run once per document (a
[swap](navigation.md#swaps) runs the next page's script, which holds them too). The page's script holds the parser
while it runs, so keep it small.

### `head: 'block'` or `'async'`

By default (`sinter({ head: 'block' })`) the scripts come first in the head, before the stylesheets: their requests
start at once, and a stylesheet before them would hold them. The parser waits for them, and the page renders as it is
parsed.

`sinter({ head: 'async' })` makes the page's script `async` with `fetchpriority="high"` (an `async` script is
otherwise fetched at low priority, after the images) and puts it after the stylesheets, which keep their order. It
does not hold the parser: the first paint can come sooner, but without what the script renders, which follows
in a later frame. Use it for an app whose script is large (a mail client with a crypto library) and whose first frame
matters less than the time until it settles; keep `block` for pages whose first paint is their content.

A page with module scripts of its own (`<script type="module">` in the page or its layout) that leave code to run
gets its script `defer` (scripts that only import stylesheets do not count):
the app's code runs once the document is parsed, as a module script does, and the page renders with it.

## Embedded data

A resource can start with its data inside the page. If the head contains

```html
<script type="application/json" data-sn-resource="contacts">[{"id":1,"name":"Ada"}]</script>
```

then `contacts` has that data and makes no first request. The page's script reads it as it starts, so
bindings over it, `data-sn-for` loops included, are in the first frame. The build moves the placeholders before the
scripts in the head, so they are there when the script reads them.

This is decided per resource. A resource without embedded data renders once its response arrives; until then its
status is in the first frame (a "Loading…" branch, [below](#loading-branches)).

Who writes the JSON is up to you. A server that only fetches your API and writes the response
into the page is enough: it renders nothing. The placeholders must sit in `<head>`, once per resource;
anything else is ignored. An empty placeholder means "no data", and the page requests it itself, so
a server that fails or times out leaves a working page. Invalid JSON is a dev warning.

### The server layer

[`sinter-axum`](../packages/sinter-axum#readme) is a ready-made layer for Rust (axum), and
[`Sinter.AspNetCore`](../packages/sinter-aspnetcore#readme) the same for ASP.NET Core (minimal
APIs and MVC, NativeAOT-compatible), and [`@tiaforge-ui/sinter/server`](server.md) for JavaScript, on
web-standard `Request` and `Response` (Node, Bun, Deno, Workers, Hono and other fetch handlers). Build with:

```js
// vite.config.js
sinter({ embed: true })
```

Every resource whose request the page's URL decides (its `src`, `when` and `paginate`'s `model` read only
`$url`, constants and helpers) gets an empty placeholder, last in the head, so a streaming server sends
the stylesheets and scripts before it has the data. The build lists the placeholders in
`dist/sinter-embed.json`: per page, its paths and per placeholder the resource and the request the browser
would have made. Those resources are no longer preloaded or requested by the browser; the data comes
with the page. `vite dev` is unaffected.

Left out of embedding: `call` and `for` resources, resources with `early="off"`, and anything
whose request reads state, another resource or a non-constant helper (they stay with the browser).
The manifest is the contract if you write the server in another language. The layer costs about
2 ms per page and no rendering; see [first-paint-comparison.md](first-paint-comparison.md) for
measurements against a server-rendering framework.

Two things to know:

- The server fetches without the visitor's credentials. If the user's token lives in
  `localStorage`, the server cannot see it and writes the anonymous view; embedded data is not
  reloaded. Declare the token on the API (`apis.<name>.token`): its operations get no placeholder (unless the
  spec says the answer is the same for everyone), so the browser requests them, with the token.
- A server that cannot fetch a page's data may end the page with `<body data-sn-failed>` (what
  `sinter-axum`, `Sinter.AspNetCore` and `@tiaforge-ui/sinter/server` do). The page's script then binds nothing in it. Pages never write that attribute
  themselves.

For the browser-side cache that works without a server, see `cache` on a resource in
docs/resources.md.

### Helpers the server runs

A let that calls a helper of a [lazy package](lazy.md#helpers-that-wait) waits for the package, so it is not in the
first frame. When the call's arguments are only embedded data and constants, the server can run it and write the
result into the page:

```js
// vite.config.js
sinter({ embed: true, lazy: ['@tiaforge-ui/sinter-markdown'], compute: ['md.parse'] })
```

```html
<md-doc data-sn-with="{ doc: md.parse(article.body) }"></md-doc>
```

The page gets one more placeholder, after its data placeholders, and the build writes `sinter-compute.mjs`, which
the server layer runs once it has the article's data. With the result in the page, the page's script renders the
let with it in the first frame; the call parses nothing in the browser, and while the page has the result the
parser is not downloaded at all.

An empty placeholder is not a failure. A server without compute, a job that ran out of time, or arguments that have
changed since leave the page as it is without `compute`: what reads the let is not in the first frame, and the
page's script computes it once the package has loaded. Which calls qualify, and the contract for a server layer: [compute.md](compute.md).

## Requests start early

Without embedded data, a resource's request still leaves before the body is parsed:

- **Preload.** A resource with a literal same-origin `src`, no `when` and not `for`, `call` or
  embedded gets `<link rel="preload" as="fetch" crossorigin>` in the head. The request starts while
  the head is parsed. A paginated resource is preloaded at its first page.
- **The early-requests script.** A resource whose URL only the page's URL decides (`src="/articles/{$url.slug}"`),
  whose `when`, if any, reads only `$url` too, and that is not `for`, `call` or embedded, is requested by a small external script first in the
  head, `article-er-….js`, while the page's own scripts download. So is a resource with a literal `src` that a preload
  link cannot request, because its API sends a [token](#request-middleware-and-sign-in). A paginated list is requested
  at the page it starts at: its first page, or the page its `model` parameter names (`?page=3`). The script sends each request
  as the page's would (`Accept`, its API's credentials, static headers and token), and the page's request takes the
  response. A page with none of these has no such script. It is an external script, not an inline one, so a
  `script-src 'self'` CSP needs no change.
- **The page's script.** Every other resource whose `when` holds is requested as soon as the page's script runs, in
  the head: its URL may read state, persisted values, `$now`, `$url` or helpers.
- **Preconnect.** Every origin a literal `src` of a resource or stream names gets
  `<link rel="preconnect" crossorigin>`.

The page's script runs `src/sinter.config.ts` first, so its requests go through your request middleware. The
resource takes a preload's or the early-requests script's response when it loads, so there is one request. An early
response nothing took by the `load` event is cancelled.

### Request middleware and sign-in

A preload link cannot carry what your middleware adds. When the config module may change requests
(`configure({ request })`, `header()`), the build preloads nothing of an API without a `token`, and requests none of it
early: the browser gives
a preload's response to the page's request whatever headers that adds, so a token added by a middleware would never
be sent. With an OpenAPI spec, operations whose `security` is public or answered with cookies are still preloaded
([apis](apis.md#requests)).

What counts as changing requests is read from the config module's code. A `request` list whose entries each pass the
request on untouched keeps the preloads:

- `onUnauthorized(…)` imported from sinter: it only reads the response;
- a middleware of your own, written inline, as a function or `const` of the config module, or exported by an app module
  it imports, that hands the request it was given, unchanged, to `next`: every call of `next` passes that first
  parameter itself, the parameter is never reassigned or written into (nor by a function it is passed to), and the first
  `next(req)` comes first in the body, outside any `if`, loop, `try` or nested function, with no `return` or `throw`
  before it (a middleware that can answer or refuse before calling `next` counts as changing requests).

```js
configure({ request: [
  onUnauthorized(loginRedirect({ to: '/login/' })),   // keeps preloads
  async (req, next) => { const res = await next(req); log(req.url, res.status); return res; },   // keeps them
  (req, next) => next(new Request(req, { headers: { 'X-App': '1' } })),   // changes requests: no preloads
] });
```

`header()`, a `request` list the build cannot read (a spread, a variable it cannot resolve, a hook from a package or a
factory call), or a `request` anywhere else in the module count as changing requests. If the build is wrong about a
middleware, nothing breaks: a request the chain changed does not take the preload's response and is sent again, once.

A token the page keeps goes on its API instead, `sinter({ apis: { main: { token: { storage: 'local:jwt' } } } })`
([apis](apis.md#a-token)): the early-requests script and the page's script read it from the same storage and send it
with the API's requests; never a preload link, which cannot carry it. With none stored, a resource that needs it is not requested at all
and is empty, which the first frame shows: `$meta.user.loadedAt && !user` is the signed-out branch. A page that needs a
session (`data-sn-signed-in`) sends a signed-out visitor to sign in before anything paints.

If you control the API, sign in with a session cookie (`HttpOnly`, `Secure`, `SameSite=Lax`) rather
than a token the page keeps in localStorage and adds in a middleware. The browser sends the cookie with
preloads, so they work with no middleware and no configuration; and no script on the
page can read the cookie, which a token in localStorage cannot say.

### Other origins

A cross-origin `src` is preloaded only if its origin is listed in the build:

```js
sinter({ origins: ['https://api.example.com'] })
```

List API origins here, not in `configure({ origins })`: every page adds this list to the runtime's
allowlist, and nothing the runtime would refuse is preloaded. An origin listed only in
`configure()` is allowed but not preloaded. The build tells you which origins it
left to the page's script. Cross-origin preloads are sent without credentials.

### Keeping a resource out

`<sn-resource early="off">` keeps a resource out of the preload, the early-requests script and the server layer's
embedding. Use it
when a request middleware answers the request itself (a mock, its own cache): the early request would go unused. A
middleware that changes the request, for example adds an `Authorization` header, needs nothing: with such a config
nothing of its API is preloaded (see above).

### Low priority for dialog-only data

A resource that only elements inside a `<dialog>` read is preloaded with `fetchpriority="low"` and
fetched with low priority, so it does not compete with what the visitor sees.

## Google Fonts

A page's `<link rel="stylesheet" href="https://fonts.googleapis.com/css...">` is downloaded at
build time and bundled as one of your CSS files, and the page gets a preconnect to the font files'
origin. The fonts and their look are unchanged; the page loses a render-blocking request to another
origin. It is a file, not an inline `<style>`, so your CSP needs no change.

Downloads are cached in `node_modules/.cache/sinter/fonts`. If a build cannot download, it keeps
the link and warns. `sinter({ fonts: false })` turns this off (`fonts: { bundle: false, preload }` keeps the preloads).

To preload a face, opt in: `sinter({ fonts: { preload: ['Inter', { family: 'Inter', weight: 700 }] } })`
(a bare family means its regular face, 400 normal). A preload can make the first paint later,
because it competes with render-blocking files and text in that face waits for it, so measure.
The build fails if a page preloads a face none of its stylesheets use (in a `font-family` or
`font` declaration, directly or through a custom property: `font-family: var(--font-sans)`). Stylesheets on other
origins (an icon font's CSS) are left alone.

### Self-hosted fonts

The bundled Google Fonts CSS still loads the font files from `fonts.gstatic.com`: each visitor's
browser contacts Google, and a CSP needs `font-src https://fonts.gstatic.com`. To serve the files
yourself, use a local font package instead of the link, for example
[Fontsource](https://fontsource.org): `npm install @fontsource-variable/figtree`, then
`import '@fontsource-variable/figtree';` in your page module (or `@import` it in your stylesheet).
Vite bundles the font files as hashed assets, so `font-src 'self'` is enough.

`preload` works for these too: a face no Google Fonts stylesheet has is looked up in the
`@font-face` rules of the page's own bundled CSS, and the page preloads its Latin file (the one
whose `unicode-range` covers Latin letters). Use the family name the package declares:
`sinter({ fonts: { preload: ['Figtree Variable'] } })`. A variable face covers every weight in
its range with one file, so one preload covers them all. In dev, local faces are not preloaded.

### Fonts after the load

Text does not wait for its web font, and the font's file does not compete with what the first paint
needs. In a build, on a page with a script, sinter moves these `@font-face` rules of the page's
bundled CSS (Google Fonts stylesheets it bundles, Fontsource or any self-hosted font, your own
rules) into a stylesheet of their own, which the page's script links after the window's `load` event,
or 2 s after the first contentful paint when the load takes longer:

- a face with `font-display: swap`;
- a face of a **text font** with no `font-display` (or `auto`). The browser's default hides text for
  up to 3 s while the font loads; deferred, such a face gets `font-display: swap`.

Whether a font is a text font is read from its file: it has a glyph for each of a–z and fewer than
200 private-use code points. An **icon font** (its icons on private-use code points, with or without
letters for ligatures: Material Icons, Font Awesome, Ionicons) stays exactly as it is: in a fallback
font its text would be boxes or the icons' names. A face whose file the build cannot read stays as
it is too. For a family in subsets (`unicode-range`), the Latin face's file decides.

Until a font arrives, its text is painted in a **fitted fallback**: for each deferred face of Latin
text, of a text font, the page's stylesheet gets a face of the same weight and style in a family
named after it (and so does each face of that family that stays, such as one `fonts.preload` names, since
the browser would otherwise take the nearest weight of the fallback family) (`Inter Fallback`), made of a system font (`local("Arial")` or
`local("Times New Roman")`, Liberation on Linux; serif when a font list names the family before
`serif`) with `size-adjust`, `ascent-override`, `descent-override` and `line-gap-override` computed
from the web font's file. Sinter names that family right after the web font wherever the page's
bundled stylesheets list it (`font-family`, the `font` shorthand, a custom property):
`font-family: Inter, sans-serif` becomes `font-family: Inter, "Inter Fallback", sans-serif`. Lines
keep their height and nearly their width, so the swap moves little or nothing; where the font never
loads, the fitted face stays. A font list set from a `style` attribute or from a script is not
rewritten: its text waits in the next font it names. A family no font list of the build's
stylesheets names gets no fitted face (a Google Fonts URL often asks for more than the CSS uses),
nor does a monospace family, nor
does Android, which has neither system font (the face does not apply there).

- A reader who has had the fonts gets them at once: when the faces a page uses have loaded, the page's
  script notes the fonts stylesheet's name in `localStorage` (`sn-fonts`), and the next page load links
  it right away, so cached fonts are there for the first paint.
- The faces in `fonts.preload` stay where they are: you asked for them early.
- A face with `font-display` `block`, `fallback` or `optional` stays.
- A rule inside `@media`, `@supports` or `@layer` stays where it is.
- The page links the stylesheet inside `<noscript data-sn-fonts>` at the start of its head, so the fonts load without
  JavaScript too, and its stylesheets lose the rules: each one becomes a copy without them (a
  hashed file like any other; one fonts file per distinct set of faces).
- A page with nothing to run
  that links a stylesheet a deferring page changed links the same copy, and the fonts file as a
  plain stylesheet before it. Its fonts load as before (render-blocking rules, files on first use),
  every page caches one stylesheet, and the fitted fallback fonts apply there too while the fonts
  swap in.
- No inline script, style or `onload` attribute: the page's script adds a `<link>` element, so
  `script-src 'self'; style-src 'self'` needs no change. A [swap](navigation.md#swaps) adds the next
  page's fonts stylesheet with its other stylesheets.

Nothing changes in dev (`vite dev`), where the fonts load with the stylesheets. There is no option.

## Heavy packages

A package only some interactions need (crypto, charts, a PDF renderer) does not have to be on the
first paint's path: `sinter({ lazy: ['openpgp'] })` loads it on first call. Per page, in the markup,
`data-sn-import="openpgp"` loads it once its element has rendered, and `data-sn-preload="openpgp"`
fetches it once the page has loaded (its `load` event), so it takes no bandwidth from what the first paint needs. A `data-sn-let` over a helper module
that reaches such a package waits for it and is not in the first frame; the rest of the page is. See
[lazy packages](lazy.md#helpers-that-wait).

## Reserved space

Without embedded data, a list's rows arrive one round trip after the first paint, and everything
below the list moves down to make room for them. For a list whose size the stylesheets give, the
build holds that room from the first frame:

```html
<sn-resource name="people" src="/api/people" select="people" key="id" paginate="{ numbered: true, size: 12 }"></sn-resource>
<ul><template data-sn-for="p in people"><li class="row" data-sn-text="p.name"></li></template></ul>
```

```css
.row { height: 56px; border-bottom: 1px solid #ddd }
```

The built page has an empty, `aria-hidden` element after the template, 12 × 57 px tall (from a rule in the
page's stylesheet: no inline style, nothing for a CSP to allow). The page's script removes it in the same
update that inserts the rows, or as soon as no load is running (it ended empty or failed, or it never
started). Nothing moves when the rows arrive.

How many rows: a paginated resource's `size`. A list without pages has no count the build can
know, and gets no space. The list may be the resource itself (`p in people`) or a choice between
resources (`a in list` with `data-sn-let="{ list: $url.feed ? feed : articles }"`, or a resource with a
`when`): then the placeholder is a branch the page shows while one of them loads with no rows,
when it can tell (their `when` reads only the URL), so a resource that will not load holds nothing.
That branch's `<template>` stays after the rows once they are in, so a `:last-child` rule (or
`:nth-last-child()`, `:only-child`) never matches one of them; the space counts it the same way. Either
form needs the load to start when the page renders: a `src` or `when` that reads state or another
resource holds nothing.

How large: what the stylesheets say about each row in its place (`.row + .row`, `:first-child`,
Tailwind's `space-y-*` and `:nth-child()` rules are decided per row), at each screen width the media
queries split, and for any default font size a visitor has set (sizes in `rem` and `em` shrink with a
smaller one, and so does the space).

- A height the stylesheets fix (`height`, `block-size`, a grid's `grid-auto-rows`) is exact: the rows
  take exactly the space held.
- Otherwise the space is a lower bound for the layouts the build follows, never taller than the rows
  (a differential test lays random lists out in Chromium against it): a bound text counts as one
  line, an empty one too (as with fewer rows than a page, the space is then taller than what arrives),
  a `data-sn-if` or `data-sn-show` inside the row, a nested list, a float, the content of a
  closed `<details>`, a negative margin it cannot read, an element a binding may hide, or anything the
  cascade cannot decide counts as nothing. Lists it does not follow hold nothing: rows a component's
  own `<style>` reaches, a grid with explicit `grid-template-rows`, `zoom`, rows side by side without
  a width. A rule that may or may not apply (`:hover`, `@media (hover: none)`, `@supports`) counts at
  its least. An image with `width` and `height` counts as tall as the width it has at each screen width
  allows (`max-width: 100%`); form controls in their own font and line height; a link around a card's
  blocks as the blocks stacked; a branch and its `data-sn-else` as the lesser; `<br>` as a line. Text that
  wraps makes the rows taller than the space, and what follows moves by the difference, not by the whole
  list.
- Lines follow `line-height`. `normal` depends on the font, and the text may be in any face of its
  stack: a web font shows only once it has loaded (`font-display: swap`), and a family a platform
  lacks falls through to the next. So `normal` counts the least of them: each family the page
  ships (from its file, a local `@font-face`, Fontsource or Google Fonts, or the overrides of a
  fallback face: `ascent-override`, `descent-override`, `size-adjust`, `src: local(…)`), each
  system font the build has metrics for (Arial, Helvetica, Segoe UI, Roboto, San Francisco, Times
  New Roman, DejaVu, Noto and others), and the first generic family on every platform
  (`system-ui` is Segoe UI, San Francisco, Roboto or a Linux desktop's font; without one, the
  browser's default, serif). A family neither the page nor that table has metrics for (a web font
  from a stylesheet the build does not read, a font on the visitor's machine) counts as 1 × the font
  size. An explicit `line-height` avoids all of this: it is the same in every face.
- Widths: rows stacked in a block or a flex column take the container's width, as the placeholder
  does. Rows with a width of their own (`width` in px, rem, em) also work side by side in a flex row
  (the placeholder as wide as the rows and their gaps), and wrapping in one (as many lines as the
  container's width gives, at each screen width).
- Rows in a grid: the placeholder spans the grid rows the items fill, over every column (`auto-fill`
  and `auto-fit` columns are counted at each width).
- A height that follows the container's width (square cards in columns, a font size in `vw`) is held
  as a share of that width, exact at every width.
- Table rows in a `<tbody>`: each as tall as its tallest cell, with the table's vertical `border-spacing`
  between them (2 px by default; none with `border-collapse: collapse`, where the cells' borders count as
  nothing). The placeholder is a `<tr>`. With `table-layout: auto` the columns may still widen when the
  rows' text arrives: `table-layout: fixed` keeps them.

When fewer rows arrive than were held (the last page, an empty list), what follows moves up by
what is missing. Measured with the API answering after 500 ms (Chromium, 1280 px and 412 px wide,
`size: 12` with content below; a list of 56 px rows, a three-column grid of 160 px cards, a table
of one-line rows with collapsed borders; the median of 3 loads):

| Rows that arrive | List, without / with | Grid, without / with | Table, without / with |
| --- | ---: | ---: | ---: |
| 12 of 12, desktop | 0.081 / 0 | 0.102 / 0 | 0.083 / 0.001 |
| 12 of 12, phone | 0.183 / 0 | 0.227 / 0 | 0.242 / 0.003 |
| 7 of 12, desktop | 0.073 / 0.034 | 0.096 / 0.024 | 0.048 / 0.030 |
| 7 of 12, phone | 0.214 / 0.076 | 0.279 / 0.052 | 0.141 / 0.088 |
| none, desktop | 0 / 0.081 | 0 / 0.102 | 0 / 0.081 |
| none, phone | 0 / 0.183 | 0 / 0.227 | 0 / 0.235 |

(The table's 0.001 is its collapsed borders, which count as nothing.)

Builds only (`vite dev` serves the rules with the page's module, after the first paint, so it writes no
placeholders; it plans them the same way, so `SN529` says what a build says). Not for a resource
with embedded data (its rows are in the first frame), with a `src` or `when` over state or another
resource (the build cannot tell whether it loads at mount), `for` or `call`, rows a component's own
`<style>` reaches, or a list that is more than a choice between
resources (`people.filter(…)`: the build cannot count it), nor for rows side by side without a width of
their own (or with a `flex-basis`), absolutely positioned, with `content-visibility`, table rows outside
a `<tbody>`, or a template with more than one element. The build prints each paginated list it holds no space for, and why
(`sinter: index.html:43: no space held for this list's rows before its data: …`).

A "Loading…" branch over the same status right before the list (`$meta.people.loading && !people.length`,
one element) takes the placeholder's place: while it shows it has the rows' height and outer margins, and
the placeholder does not show. Any other loading indicator over the same status, anywhere on the page (a
branch after the list, a spinner in the header, a `data-sn-show`), leaves the list without one, as the two
together would be taller than the rows. The build reads each condition over the status (it does not run
it): an empty state, an error, or anything that cannot show while the resource loads with no rows never
meets the placeholder; a condition it cannot read counts as one that may show.

The runtime carries no code for it: the build writes the placeholder's removal as one of the page's own
bindings (about 60 bytes gzip per list; a branch for a list with a `when`), and its rules (about 180 bytes
gzip for a page with one list) in the page's stylesheet, which is one more stylesheet file for a page that
had none of its own (Vite merges it into the page's stylesheet when it has one): one shared rule per page,
then each list's height (and width, margins or grid span) per screen width, with the weight of an id, so
the author's rules for the row's tag do not reach it.

The build does the work: following the stylesheets for each list, at each screen width and default font
size. RealWorld (7 pages, a Bootstrap-sized theme) builds in 2.09 s against 1.93 s without it.

### A box whose width follows the list

A list inside a box whose width the stylesheets leave to its content (a flex item in a row with no
`flex-basis` or `width`, or a float) has a different problem: empty, the box is narrow and what is
beside it sits next to it; the rows widen it, and its neighbours move or wrap to the next line. When
the rows have a width of their own, the placeholder takes it, and the box is as wide from the first
frame. Otherwise the data decides the width, and no space the build could hold keeps the neighbours in
place. So, in a build, what follows the box stays invisible (`visibility: hidden`: laid out, not shown)
while the list's first rows load, and shows with them: what moves is not shown, so nothing visible
shifts. The build prints each box it does this for:

```
sinter: index.html:43: what follows <div.col-md-9> stays hidden while this list's first rows load: its width follows its content (below 768 px), so they would move it; data-sn-wait="off" on it keeps it shown
```

- Only at the screen widths where the box follows its content (RealWorld's theme: below 768 px; from there
  the columns have a width, and nothing is hidden), and only the boxes after it in its container.
- Only the first load: the list's resource that always loads, until it has rows or no load is running
  (the marker that hides them is removed for good); a choice between resources, while one the build can tell
  loads (`src` and `when` over the URL) makes its first load (`!$meta.<name>.loadedAt`). One it cannot tell
  (RealWorld's "Your Feed", whose `when` waits for the user) hides nothing. Cached rows show at once, so
  nothing is hidden then either.
- For at most 3 s, whatever happens (an animation in the rule): a page script that never runs leaves
  nothing hidden for good.
- It needs `:has()`; a browser without it shows them, and they move, as before.
- While they are hidden they are out of the accessibility tree and tab order, and their content
  (RealWorld's popular tags) shows only with the list: when what follows matters on its own, or holds the
  page's largest content, give the box a width of its own instead (`flex: 1 1 0`, or a basis of 100% where
  it takes the line, as grid systems do below their breakpoint), or give the rows one.

`data-sn-wait="off"` on the box keeps what follows it shown, and the build reports `SN529` instead,
naming the screen widths where the rows move it. The rules are 154 bytes in the page's stylesheet
(142 gzip on their own), and the marker a branch or a binding of the page; dev plans the same and hides
nothing. Measured on RealWorld's home page under the same conditions as the other implementations (the
API answering after 150 ms with 10 articles, 5 runs): Lighthouse mobile CLS 0.151 → 0.000, performance
93 → 100 (99–100), first and largest paint unchanged (1.53 s) ([bench/realworld/fair](../bench/realworld/fair/README.md)).

An image without a height in rows that arrive late (no `width` and `height` attributes, no `aspect-ratio`
or height in CSS) grows its row again when its file loads: `SN530`.

### Loading branches

A resource's status is known before its data: no rows, and loading if its `when` holds (or it has none). So a branch
over it is in the first frame:

```html
<template data-sn-if="$meta.people.loading && !people.length"><p>Loading…</p></template>
```

An embedded resource (its data in the page: `data-sn-resource`, `embed: true`) has loaded when the page renders, is
not loading and has no error, so a branch over that status is in the first frame too, and so is a list's empty state
over embedded data. A branch the status closes until the load ends (`data-sn-if="user"`, an error, "loaded and
empty") shows once it has.

## Page chrome outside data templates

Chrome is in the first frame only outside data templates. A `data-sn-if="user"` around
the navigation hides it until the user has loaded:

```html
<!-- Good: the nav is in the first frame, only the name waits -->
<nav data-sn-state="{ collapsed: false }">
  <input type="checkbox" data-sn-model="collapsed" data-sn-persist="nav-collapsed">
  <a href="/mail/"><span data-sn-text="m.mail()"></span></a>
  <template data-sn-if="user"><span data-sn-text="user.name"></span></template>
</nav>
```

Put only what needs data inside the template. The complete version is in
[docs/recipes/first-paint.html](recipes/first-paint.html).

## Turning it off

| To | Do |
| --- | --- |
| Let the first paint come before the page's script has run | `sinter({ head: 'async' })` ([above](#head-block-or-async)) |
| Keep one resource out of preload and embedding | `<sn-resource early="off">` |
| Skip Google Fonts bundling | `sinter({ fonts: false })` |
| Leave out Speculation Rules | `sinter({ prefetch: false })` or `<html data-sn-prefetch="off">`, see [navigation.md](navigation.md) |

## Testing

`render(html, { firstPaint: true })` from the testing module compiles the page as a build does (its head's
preloads, the build's placeholders), so a test sees what the built page renders:

```ts
import { render } from '@tiaforge-ui/sinter/testing';

localStorage.setItem('sn:nav-collapsed', 'true');
const page = await render(pageHtml, { helpers, firstPaint: true });
expect(page.root.querySelector('a[aria-current]')?.getAttribute('href')).toBe('/mail/');
```

## The head

Bindings in the head follow the same rules: in a page's head, a [layout's](layouts.md) or a head
component's, `<title data-sn-text>` and the `content` of a `<meta name|property|itemprop>` are
written into the HTML when they are build-time constants and rendered by the page's script as the head is
parsed. A value from a request renders when it arrives. Scrapers
that run no script (most link previews) see what is in the HTML: the constants, and the literal
content of the rest, so give each bound element a good fallback: `<title data-sn-text="…">My
Blog</title>`.

## Related

- [navigation.md](navigation.md): Speculation Rules and page transitions, for the frame after a click.
- [images.md](images.md): `width`/`height`, `srcset` and placeholder colors, so images do not shift
  the layout.
- [first-paint-comparison.md](first-paint-comparison.md): measurements.
- [lazy.md](lazy.md): packages loaded on first call, or when an element renders.
