# First paint

The first frame a visitor sees is already correct: the layout, the language, the current nav item,
values the visitor saved last time, and (with the optional server layer) the real data. No empty
states that jump, no layout shift. It works on a plain static host, on the first visit, in every
browser.

What can be in the first frame depends on where the value comes from:

| The value comes from | In the first frame | How |
| --- | --- | --- |
| A literal `data-sn-state` field | yes, even without scripts | [Build-time constants](#build-time-constants) |
| A stored sign-in token, or a `$url` parameter, in a `data-sn-if` | yes, decided before the body is parsed | [Branches the head file decides](#branches-the-head-file-decides) |
| Messages, persisted values, helpers, `$locale`, the URL (`$url`) | yes | [The draw script](#what-runs-before-the-first-paint) |
| Your API, with the server layer | yes | [Embedded data](#embedded-data) |
| Your API, without it | after one round trip, started by the head file before the stylesheets | [Requests start early](#requests-start-early); its list's space and its loading branch are in the first frame: [reserved space](#reserved-space) |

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
Other helpers, `$locale` and persisted values are not constants (the draw script handles those). A
refused URL or style is left out.

A binding that reads nothing that can change, such as a component's prop given as a literal
(`<seo-tags data-sn-with="{ title: 'About' }">`) or a state field that nothing on the page writes
(`nav: 'home'` read by a nav link's class), is only in the HTML: the page's code carries nothing for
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

<a id="the-early-script"></a>

## What runs before the first paint

Two words, one feature: *first paint* is the goal, and names the option (`sinter({ firstPaint: { budget } })`,
SN523); *early* is how sinter gets there, and names the parts that act before the page's code runs:
`data-sn-early`, `<sn-resource early>` and the early requests.

A built page has up to four scripts of its own, all classic scripts and all files (sinter writes no inline script):

| File | Loads | Holds |
| --- | --- | --- |
| the head file, `assets/app-head-<hash>.js` | parser-blocking, in the head before the stylesheets | one per build, shared by every page and cached across them: each page's facts for its [CSS branches](#branches-the-head-file-decides), its `data-sn-signed-in` guard and its [early requests](#requests-start-early). No app code |
| the draw script, `assets/<page>-draw-<hash>.js` | `async`, in the head, after the head file | the page's first frame, drawn from build-time plans |
| the first-render file, `assets/<page>-<hash>.js` | inserted by the draw script once the document is parsed (`async` at the end of the body on a page without a draw script) | the runtime and the page's code: it imports your config module first, then takes over what the draw drew |
| the rest file, `assets/<page>-rest-<hash>.js` | requested at low priority as the page mounts; it runs once the page has settled, or sooner when an interaction needs it | handlers, actions, forms, and the branches only an interaction or an error opens |

A page with no early code gets no head script, and a page whose rest is small is built as one file. With
[`swap`](navigation.md#swaps), the pages also load the build's nav file, `assets/app-nav-<hash>.js`, after the rest
file.

The **draw script** draws, with the page's own templates, anything that needs a little code but no interaction:

- messages, in the language of the page (texts are compiled in per page and language: [messages](messages.md))
- persisted values (`data-sn-persist`)
- state fields initialized by helpers or `$locale`
- the URL: `$url`'s query and its `data-sn-path` parameters (the current nav item, a tab from `?feed=`)
- `data-sn-if` branches and `data-sn-for` rows over all that, at any depth
- embedded data and server results ([below](#embedded-data)), rows a `cache` holds, the responses of the head file's
  early requests that have arrived by then, and next-page data prefetched on the page before
- a resource's status before its data: no rows yet, and loading when it will load (`$meta.<name>.loading`,
  `.error`, `.loadedAt`), so a "Loading…" branch is in the first frame ([below](#loading-branches))
- a component's [early renderer](components.md#early-renderers) (`<name>.early.ts` beside its script), for a use
  whose props the draw knows: what the script would build at mount, built before the runtime, on the pages that use
  it so

It runs as soon as it arrives (preparation only), and draws once the document is parsed. The drawing is never
postponed, and nothing hides the page while it loads: when the stylesheets and the HTML arrive before it, the browser
may paint the HTML's static frame first (its CSS branches already decided, its lists' space already held, the parts
the draw fills still empty) and the drawn content follows. A response to an
early request that comes after the drawing draws the page again, as long as the runtime has not taken over. The draw
sets up no binding and sends no request. A click or a submit on an element with a handler before the runtime runs is
recorded and replayed once the page has mounted, and what a visitor typed stays; a plain link or control works as
without script.

The **first-render file** then mounts the page: it computes the same values, finds the nodes the draw drew and
adopts them instead of rendering them again, so nothing flashes or resets. A value the draw got wrong costs one
write, not a re-render. A drawing that has not run by then never runs.

The build decides per page whether a draw script helps. A page whose draw would show none of its content (no
template, no component, and nothing written into the page's own elements but a field's value or the loading state
of data it does not have yet, such as the weather example's home, which waits for its forecast) gets none: its HTML
is its first frame, and its first-render file loads `async` at the end of the body, its requests leaving at once. A
page whose first frame waits only for data the HTML requests itself (a `<link rel="preload" as="fetch">`:
RealWorld's home and its tags) gets its first-render file preloaded at low priority beside the draw, so it can render
that data as it comes. A page whose first frame waits for data the draw cannot have (a resource that is not
embedded and not requested early) gets it preloaded with the stylesheets: the content needs the runtime. There is no
option for any of this; `sinter({ firstPaint: false })` is an error.

The built-in formatters `date()`, `number()`, `bytes()` and `relative()` are drawn too: the draw carries the
runtime's own, over the same locale, so a date under an article's title is in the first frame and the first render
writes nothing new. A page's draw script includes only the formatters its drawn bindings call. On a page in one
language a date in a date style alone (`date(v)`, `date(v, 'long')`) is not formatted with `Intl`, whose first
formatter costs the browser about 10 ms (about 40 ms on a phone): the build writes the style's patterns into the
page's scripts ([expressions](expressions.md#date-styles-from-the-build)). `relative()` is drawn with the browser's
clock when the draw runs.

`$locale`: on a page of an app without a locale source of its own, the draw uses the page's language. With
`configure({ locale })` in the config module, bindings over `$locale` are left to the first render, and a page whose
state or resources read `$locale` gets no draw script: its first frame is the HTML.

### What the draw leaves out

The draw holds what can show in the first frame, and nothing the runtime alone can show:

- a binding the build wrote into the HTML ([build-time constants](#build-time-constants));
- a binding that reads, whatever the state, data the first frame cannot have: a resource that is not embedded,
  cached, requested early or prefetched ([embedded data](#embedded-data));
- the data of a resource with `then`: the draw paints it loading, and the runtime runs `then` at mount;
- a branch whose data, from the cache or an early response, picks a component with a script (the script fills its
  element after the runtime, so what follows it would move);
- a branch the resources' status closes at mount ([loading branches](#loading-branches)), also on an API with a
  token: `data-sn-if="user"` is closed signed out and while the user loads, so only the signed-out branch
  (`$meta.user.loadedAt && !user`) is drawn;
- a branch that is closed when the page starts: a `data-sn-if` without a `data-sn-else` whose condition is made of
  state fields, literals and operators alone (`open`, `view !== 'grid'`, `step > 1 && !done`) and is false over the
  values `data-sn-state` writes for those fields. A closed menu or a form's error message is rendered by the page's
  code when a handler opens it; its template is in the rest file, not in the HTML;
- the setter of a `data-sn-model` (the draw only shows a model's value);
- a use with [`data-sn-early="off"`](components.md#leaving-a-component-out-of-the-first-frame), at any depth.

The rule for closed branches is narrow on purpose. Each field the condition reads must be written in
`data-sn-state` as a plain value: a string, a number, `true`, `false` or `null` (or a helper's result the build
computed and wrote into the page, when it is one of those). The condition reads the field itself, not something
inside it: `sel.busy` and `items.length` keep their branch drawn, because an object or a list can be reached from
elsewhere (a child state that copies it, a component that keeps it) and changed there by a stored value before the
first paint. Also kept, where the visitor's stored value or URL may open it before the first paint: a field with
`data-sn-persist` (on the state or on a model of the field), a field whose initializer reads another field, the URL
or the clock or calls anything the build did not run, a condition that calls a helper or a method, and every branch
of a page on which a persisted model writes inside an object (`data-sn-model="prefs.dense" data-sn-persist`). To let
a branch leave the first frame, keep what it reads in a field of its own: `selecting: false` rather than
`sel: { selecting: false }`.

<a id="your-own-early-code"></a><a id="own-copies"></a>

### No early module

The page's first app code is the config module, `src/sinter.config.ts`, which the first-render file imports before
the page mounts. There is no early module: an app's `src/sinter.early.ts` is not run, and a build, the dev server and
`render()` warn with [SN550](diagnostics.md#sn550-early-module-unused) (an error in [strict mode](strict.md)). Move
its `configure()` call into the config module, for example to connect another i18n library's locale:

```ts
// src/sinter.config.ts
import { configure } from '@tiaforge-ui/sinter';
import { getLocale, setLocale } from './paraglide/runtime.js';
configure({ locale: { get: getLocale, set: setLocale } });
```

What reads that locale (`$locale`, the date and number helpers) is then left out of the first frame and rendered
at mount. Sinter's own languages ([`inlang()`](messages.md)) need nothing of the kind.

### Size

The draw script does not block the parser, but the page's drawn frame waits for it, and the head file does block
it. The build prints each page's draw script, first-render, rest and head file sizes, and warns
([SN523](diagnostics.md#sn523-first-paint-budget)) when a page's draw script and the head file together are above
`sinter({ firstPaint: { budget } })` (gzip, default 10000 bytes). The helpers the draw calls and the components'
early renderers are in it: keep a heavy one out with `data-sn-early="off"` on the element, or by listing its package
in `sinter({ lazy })`, or raise the budget.

The draw bundles the helpers and renderers it calls; the first-render file has its own copy. A module both use
(a parser an early renderer calls) is downloaded twice, and state the draw's copy keeps is not the runtime's.

### Branches the head file decides

A `data-sn-if` at the page's top level whose condition is a stored sign-in token of an API, a `$url` parameter's
value (`$url.tab == 'all'`) or whether one is set, has every outcome's template written into the HTML, each marked
with the facts it needs. The head file, which runs before the body is parsed, sets an attribute on `<html>`
(`data-sn-f0`, …) for each fact that is true, and a rule hides the variants that do not apply. So a signed-in
visitor's navigation and a signed-out one's are both right in the first frame, and nothing moves when the draw runs.
The draw and the first render remove the variants that do not apply. A branch a stored token opens once its
resource has loaded is held as a hidden placeholder of its size until then.

The rules are a `<style>` after the head file, or, on a page whose own policy refuses an inline `<style>`
([security](security.md#content-security-policy)), a stylesheet file.

A top-level `data-sn-if` whose condition reads only `$url` and state saved with `data-sn-persist` works the same way
on a repeat visit, through the draw script instead of the head file (the condition may call your helpers). When the
visitor has a saved value, the draw script sets the fact as soon as it runs, before it draws. A cached draw script
runs before the half-parsed page can paint, so a frame painted before the drawing already shows the branch the
visitor left (Caley's mail: the search field over the remembered view). On a first visit nothing is saved, and the
branch appears when the draw runs. A page has at most three such facts; the token and `$url` ones come first.

### Templates at the end of the body

The templates a page's draw and first render clone are `<template id="sn-t-<n>">` elements at the end of its
`<body>`, followed by `<template id="sn-d">` (the draw starts once it is parsed), `<template id="sn-f">` (the
first-render file's script, which the draw inserts) and, for a page with a rest file, `<template id="sn-r">`.
Templates only an interaction opens are not in the HTML: the rest file builds them with DOM calls. sinter turns no
string into HTML or into a script URL, so the page works under Trusted Types without a policy
([security](security.md#csp-and-trusted-types)). An HTML post-processor, sanitizer or server layer must leave these
elements where they are: a page without them does not render.

### The stylesheets are asked for first

In builds, the page's stylesheets come right after the head file and the draw script, before anything else of the
page's. A server sends in the order it is asked, and over HTTP/2 from one large send buffer: a stylesheet asked for
after the scripts arrives after all of them, and the first paint waits for it. Measured on Caley (nginx 1.24 with
its defaults, HTTP/2, 1.6 Mbit/s on the path, 150 ms round trip, 4x CPU, cold): first paint 1,136 → 588 ms on mail,
808 → 548 ms on calendar, mount and largest paint unchanged. Stylesheets your page writes before its scripts stay
where they are. To measure page loads like this, see [bench/realnet](../bench/realnet/README.md): the browser's own
network throttling hides how a server orders its bytes.

### The page's code runs after the parse

The first-render file is inserted once the document is parsed (on a page without a draw script it is `async` at the
end of the body, after the HTML before it). It does not wait for the stylesheets, and runs before the window's
`load`. Your config module and the modules it imports run at its start: their top-level code must not read layout,
and a custom element must not read its children or later siblings in `connectedCallback` before sinter sets a prop;
read them then, or on an event.

## Embedded data

A resource can start with its data inside the page. If the head contains

```html
<script type="application/json" data-sn-resource="contacts">[{"id":1,"name":"Ada"}]</script>
```

then `contacts` has that data and makes no first request. The draw script reads it too, so
bindings over it, `data-sn-for` loops included, are in the first frame. The first render adopts
the rows that are there instead of cloning them again.

This is decided per resource. A binding that reads, whatever the state, the data of a resource without
embedded data (`feed.length`, a `data-sn-for` over `feed`) is drawn only when that data is there as the draw runs: a
`cache` entry, next-page data, or the response to an early request that came in time (a later one draws the page
again). Otherwise it waits for the runtime. A binding that reads it in one branch only (`$url.feed ? feed :
contacts`) is drawn when the URL picks `contacts`. A resource's status before data is always drawn (a "Loading…"
branch, [below](#loading-branches)).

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
  `sinter-axum`, `Sinter.AspNetCore` and `@tiaforge-ui/sinter/server` do). The draw script then neither draws nor
  loads the page's code, and nothing mounts. Pages never write that attribute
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
the server layer runs once it has the article's data. With the result in the page, the draw script paints the
let with it and the first render takes it over; the call parses nothing in the browser, and while the page has the
result the parser is not downloaded at all. With the package lazy and no result in the page, the first paint is as
early but the article follows once the package has loaded.

An empty placeholder is not a failure. A server without compute, a job that ran out of time, or arguments that have
changed since leave the page as it is without `compute`: what reads the let is not in the first frame, and the
page's code computes it once the package has loaded. Which calls qualify, and the contract for a server layer: [compute.md](compute.md).

## Requests start early

Without embedded data, a resource's request still leaves before the page's code is running:

- **Preload.** A resource with a literal same-origin `src`, no `when` and not `for`, `call` or
  embedded gets `<link rel="preload" as="fetch" crossorigin>` in the head. The request starts while
  the head is parsed. A paginated resource is preloaded at its first page.
- **Early request.** A resource whose URL and `when` read only the URL (`$url`), constants and an API's stored
  token is requested by the head file, before the stylesheets, with high priority, if its `when` holds. Its
  response is drawn when it arrives before the document is parsed (and draws the page again when it comes later,
  until the runtime takes over). A request whose URL reads state, a persisted value, `$now`, a helper or another
  resource waits for the first-render file.
- **Preconnect.** Every origin a literal `src` of a resource or stream names gets
  `<link rel="preconnect" crossorigin>`.

The page's resource takes the response when it loads, so there is one request. It goes through your
request middleware as always: the early response is used at the end of the chain if the request is
exactly the one sent early (the same URL, headers and credentials), so response middleware such as
`onUnauthorized` still runs. A request the chain changed does not take it: the early request is aborted and the
page's own is sent.

### Request middleware and sign-in

Early requests leave before your request middleware runs, so they cannot carry what it adds. When the
config module may change requests (`configure({ request })`, `header()`), the build
requests nothing early of an API without a `token`: an early request without, say, a token would be refused
(a 401 in the console) and sent again by the page with it, one wasted request per resource. A preload link would be worse: the
browser gives its response to the page's request whatever headers that adds, so the token would never
be sent. With an OpenAPI spec, operations whose `security` is public or answered with cookies are still
preloaded ([apis](apis.md#requests)).

What counts as changing requests is read from the config module's code. A `request` list whose entries each pass the
request on untouched keeps the early requests:

- `onUnauthorized(…)` imported from sinter: it only reads the response;
- a middleware of your own, written inline, as a function or `const` of the config module, or exported by an app module
  it imports, that hands the request it was given, unchanged, to `next`: every call of `next` passes that first
  parameter itself, the parameter is never reassigned or written into (nor by a function it is passed to), and the first
  `next(req)` comes first in the body, outside any `if`, loop, `try` or nested function, with no `return` or `throw`
  before it (a middleware that can answer or refuse before calling `next` counts as changing requests).

```js
configure({ request: [
  onUnauthorized(loginRedirect({ to: '/login/' })),   // keeps early requests
  async (req, next) => { const res = await next(req); log(req.url, res.status); return res; },   // keeps them
  (req, next) => next(new Request(req, { headers: { 'X-App': '1' } })),   // changes requests: none early
] });
```

`header()`, a `request` list the build cannot read (a spread, a variable it cannot resolve, a hook from a package or a
factory call), or a `request` anywhere else in the module count as changing requests. If the build is wrong about a
middleware, nothing breaks: a request the chain changed does not take the early response and is sent again, once.

When you know what your middleware does to these requests, say so in the config module, and the build sends them
early again:

```js
configure({ request: [authHeaders, logging], early: { safe: true } });           // passes them on unchanged
configure({ request: [appVersion], early: { headers: { 'X-App': '1' } } });       // adds only these constant headers
```

`early` takes one of the two forms (anything else throws). The build reads it from the config module's code. A
middleware that changes an early request anyway costs a second request: the early one is aborted, except a preload
link's, which the browser gives the page's request by URL.

A token the page keeps goes on its API instead, `sinter({ apis: { main: { token: { storage: 'local:jwt' } } } })`
([apis](apis.md#a-token)): the head file reads it from the same storage and sends it, so the API's resources are
requested early again, with the token, whatever the middleware; never by a preload link, which cannot carry it.
With none stored, a resource that needs it is not requested at all and is loaded, empty, at mount, which the draw
knows too: `$meta.user.loadedAt && !user` is the signed-out branch in the first frame, and a branch over the token
itself is [decided by the head file](#branches-the-head-file-decides). A page that needs a session
(`data-sn-signed-in`) sends a signed-out visitor to sign in from the head file, before anything paints.

If you control the API, sign in with a session cookie (`HttpOnly`, `Secure`, `SameSite=Lax`) rather
than a token the page keeps in localStorage and adds in a middleware. The browser sends the cookie with
preloads and early requests, so they work with no middleware and no configuration; and no script on the
page can read the cookie, which a token in localStorage cannot say.

### Other origins

A cross-origin `src` is preloaded and requested early only if its origin is listed in the build:

```js
sinter({ origins: ['https://api.example.com'] })
```

List API origins here, not in `configure({ origins })`: every page adds this list to the runtime's
allowlist, and nothing the runtime would refuse is sent early. An origin listed only in
`configure()` is allowed but requested by the page's code. The build tells you which resources it
left to the page's code (`requested by the page's code, not early: …`). Early requests carry the API's
`credentials`, as the page's own would.

### Keeping a resource out

`<sn-resource early="off">` keeps a resource out of the preload and the early request. Use it when
a request middleware answers the request itself (a mock, its own cache): the early request would go
unused. A middleware that changes the request, for example adds an `Authorization` header, needs
nothing: with such a config nothing of its API is requested early (see above); a token on the API keeps them.

### Low priority for dialog-only data

A resource that only elements inside a `<dialog>` read is neither preloaded nor requested early: the page's code
requests it with low priority, so it does not compete with what the visitor sees.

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
`@import '@fontsource-variable/figtree';` in your stylesheet.
Vite bundles the font files as hashed assets, so `font-src 'self'` is enough.

`preload` works for these too: a face no Google Fonts stylesheet has is looked up in the
`@font-face` rules of the page's own bundled CSS, and the page preloads its Latin file (the one
whose `unicode-range` covers Latin letters). Use the family name the package declares:
`sinter({ fonts: { preload: ['Figtree Variable'] } })`. A variable face covers every weight in
its range with one file, so one preload covers them all. In dev, local faces are not preloaded.

### Fonts after the load

Text does not wait for its web font, and the font's file does not compete with what the first paint
needs. In a build, on a page with a first-render file, sinter moves these `@font-face` rules of the page's
bundled CSS (Google Fonts stylesheets it bundles, Fontsource or any self-hosted font, your own
rules) into a stylesheet of their own, which the first-render file links after the window's `load` event,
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

- A reader who has had the fonts gets them at once: when the faces a page uses have loaded, the first-render
  file notes the fonts stylesheet's name in `localStorage` (`sn-fonts`), and the next page load links
  it right away, so cached fonts are there for the first paint.
- The faces in `fonts.preload` stay where they are: you asked for them early.
- A face with `font-display` `block`, `fallback` or `optional` stays.
- A rule inside `@media`, `@supports` or `@layer` stays where it is.
- The page links the stylesheet inside `<noscript data-sn-fonts>` at the start of its head, so the fonts load without
  JavaScript too, and its stylesheets lose the rules: each one becomes a copy without them (a
  hashed file like any other; one fonts file per distinct set of faces).
- A page without a first-render file (a page with nothing to run)
  that links a stylesheet a deferring page changed links the same copy, and the fonts file as a
  plain stylesheet before it. Its fonts load as before (render-blocking rules, files on first use),
  every page caches one stylesheet, and the fitted fallback fonts apply there too while the fonts
  swap in.
- No inline script, style or `onload` attribute: the first-render file adds a `<link>` element, so
  `script-src 'self'; style-src 'self'` needs no change. A [swap](navigation.md#swaps) adds the next
  page's fonts stylesheet with its other stylesheets.

Nothing changes in dev (`vite dev`), where the fonts load with the stylesheets. There is no option.

## Heavy packages

A package only some interactions need (crypto, charts, a PDF renderer) does not have to be on the
first paint's path: `sinter({ lazy: ['openpgp'] })` loads it on first call. Per page, in the markup,
`data-sn-import="openpgp"` loads it once the page has taken over, and `data-sn-preload="openpgp"`
fetches it with the page, for pages whose first content needs it. A `data-sn-let` over a helper module
that reaches such a package waits for it and is not drawn; the rest of the page is. See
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
page's stylesheet: no inline style, nothing for a CSP to allow). The page's code removes it in the same
update that inserts the rows, or as soon as no load is running (it ended empty or failed, or it never
started). Nothing moves when the rows arrive.

How many rows: a paginated resource's `size`. A list without pages has no count the build can
know, and gets no space. The list may be the resource itself (`p in people`) or a choice between
resources (`a in list` with `data-sn-let="{ list: $url.feed ? feed : articles }"`, or a resource with a
`when`): then the placeholder is a branch the draw shows while one of them loads with no rows,
when it can tell (their `when` reads only the URL), so a resource that will not load holds nothing.
That branch's `<template>` stays after the rows once they are in, so a `:last-child` rule (or
`:nth-last-child()`, `:only-child`) never matches one of them; the space counts it the same way. Either
form needs the load to start when the page mounts: a `src` or `when` that reads state or another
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

Builds only (`vite dev` serves the rules with the page's code, after the first paint, so it writes no
placeholders; it plans them the same way, so `SN529` says what a build says). Not for a resource
with embedded data (its rows are in the first frame), with a `src` or `when` over state or another
resource (the build cannot tell whether it loads at mount), `for` or `call`, rows a component's own
`<style>` reaches, or a list that is more than a choice between
resources (`people.filter(…)`: the build cannot count it), nor for rows side by side without a width of
their own (or with a `flex-basis`), absolutely positioned, with `content-visibility`, table rows outside
a `<tbody>`, or a template with more than one element. The build prints each paginated list it holds no space for, and why
(`sinter: index.html:43: no space held for this list's rows before its data: …`).
There is no switch: a page without a draw script holds the space too, since its first-render file runs after the HTML
may have painted.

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
  (the marker that hides them is removed for good); a choice between resources, while one the draw
  knows (`src` and `when` over the URL) makes its first load (`!$meta.<name>.loadedAt`). One it cannot tell
  (RealWorld's "Your Feed", whose `when` waits for the user) hides nothing. Cached rows show at once, so
  nothing is hidden then either.
- For at most 3 s, whatever happens (an animation in the rule): page code that never runs leaves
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

The draw knows a resource's status when the page mounts: no data, and loading if its `when` holds (or it has
none). So a branch over it is drawn before the runtime, and the first render adopts it:

```html
<template data-sn-if="$meta.people.loading && !people.length"><p>Loading…</p></template>
```

That holds for a resource that is not embedded or `call`, whose `src` and `when` read only what the draw knows
(`$url`, `$now`, `$locale`, your helpers; not state, another resource or the built-in formatters such as
`date()`). A `for` resource is drawn loading while an item of its list has a URL, and a POST resource as a GET. With `cache`, or in an app with next-page data, only
in a tab that holds no cached or prefetched rows of that resource: otherwise they are there at mount.
A branch the status closes at mount whatever the load does (`data-sn-if="user"`, an error, "loaded and
empty") is left out of the draw: the HTML shows it closed already. A list's empty state (the
`data-sn-else` after a `data-sn-for`, [resources](resources.md#loading-empty-error)) is such a branch while its
resources load; over state or a `file:` list, it is drawn or written at build time like any other.
An embedded resource (its data in the page: `data-sn-resource`, `embed: true`) has loaded when the page
mounts, is not loading and has no error, so a branch over that status is drawn too, and a list's empty
state over embedded data (also through a component's prop or a slot's `$slot`) is in the first paint, paginated or
not. `loading`, `error`, `loadedAt` and a pager's fields are drawn, also through a `data-sn-let` of the whole
status. A binding that shows `loadedAt` itself shows the time the draw ran, which the runtime keeps (the clock is
handed over, so nothing is written again at mount).

## Page chrome outside data templates

Chrome is drawn before the page's code only outside data templates. A `data-sn-if="user"` around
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
| Leave one component use out of the first frame | `data-sn-early="off"` on its tag ([components](components.md#leaving-a-component-out-of-the-first-frame)) |
| Keep one resource out of preload and early request | `<sn-resource early="off">` |
| Skip Google Fonts bundling | `sinter({ fonts: false })` |
| Leave out next-page data and Speculation Rules | `sinter({ prefetch: false })` or `<html data-sn-prefetch="off">`, see [navigation.md](navigation.md) |

There is no switch for the draw script itself: the build gives a page one only where it shows some of the page's
content ([above](#what-runs-before-the-first-paint)). `sinter({ firstPaint: false })` is a build error; remove it.

<a id="the-next-back-end"></a>

### Without a draw script

A page with no draw script (its draw would show none of its content) is the HTML with its build-time values, its CSS
branches and its lists' reserved space; its first-render file loads `async` at the end of the body, preloaded at low
priority where its templates begin, and its requests leave at once. Its web fonts still load after the window's
`load`. Early clicks are not replayed there: a native link or form works as without script until the page has
mounted.

## Testing

`firstPaint` from the testing module returns the page as the browser shows it before the first-render
file runs: build-time constants, then what the page's draw script draws over the HTML, generated as a
build generates it.

```ts
import { firstPaint } from '@tiaforge-ui/sinter/testing';

localStorage.setItem('sn:nav-collapsed', 'true');
const { root, html } = await firstPaint(pageHtml, { helpers, storage: localStorage });
expect(root.querySelector('a[aria-current]')?.getAttribute('href')).toBe('/mail/');
```

Options: `helpers`, `files`, `storage` (a `Storage` holding persisted values, keys prefixed `sn:`), `messages`,
`locale` and `url` (the page's address, for `$url` and the route's parameters), and the others of
[testing.md](testing.md#firstpaint). An app's `src/sinter.early.ts` is not run (SN550).

To test the takeover, pass `firstPaint` to `render`: `render(html, { firstPaint: { afterDraw } })`
mounts over that first paint, and `afterDraw` runs in between, so a test can assert what mounting
changes (it should be nothing).

## The head

Bindings in the head follow the same rules: in a page's head, a [layout's](layouts.md) or a head
component's, `<title data-sn-text>` and the `content` of a `<meta name|property|itemprop>` are
written into the HTML when they are build-time constants and drawn by the draw script when it
knows their inputs, once the document is parsed. A value from a request renders when it arrives. Scrapers
that run no script (most link previews) see what is in the HTML: the constants, and the literal
content of the rest, so give each bound element a good fallback: `<title data-sn-text="…">My
Blog</title>`.

## Related

- [navigation.md](navigation.md): next-page data, Speculation Rules and page transitions, for the
  frame after a click.
- [images.md](images.md): `width`/`height`, `srcset` and placeholder colors, so images do not shift
  the layout.
- [first-paint-comparison.md](first-paint-comparison.md): measurements.
- [lazy.md](lazy.md): packages loaded on first call, or when an element renders.
