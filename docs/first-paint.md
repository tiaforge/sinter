# First paint

The first frame a visitor sees is already correct: the layout, the language, the current nav item,
values the visitor saved last time, and (with the optional server layer) the real data. No empty
states that jump, no layout shift. It works on a plain static host, on the first visit, in every
browser.

What can be in the first frame depends on where the value comes from:

| The value comes from | In the first frame | How |
| --- | --- | --- |
| A literal `data-sn-state` field | yes, even without scripts | [Build-time constants](#build-time-constants) |
| Messages, persisted values, helpers, `$locale`, the URL (`$url`) | yes | [The early script](#the-early-script) |
| Your API, with the server layer | yes | [Embedded data](#embedded-data) |
| Your API, without it | after one round trip, started before the page script runs | [Requests start early](#requests-start-early); its list's space and its loading branch are in the first frame: [reserved space](#reserved-space) |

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
`Math` in an expression is computed at build time too, except `Math.random`; `Date` and `Intl` are left to the browser.
Other helpers, `$locale` and persisted values are not constants (the early script handles those). A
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

## The early script

Two words, one feature: *first paint* is the goal, and names the option (`sinter({ firstPaint })`, its
`budget`, SN523); *early* is how sinter gets there, and names the parts that run before the first
paint: the early script, `src/sinter.early.ts`, `data-sn-early` and `<sn-resource early>`.

Anything that needs a little code, but no data, is rendered by an early script that runs before
the first paint:

- messages, in the language picked from the visitor's saved choice or browser settings
- persisted values (`data-sn-persist`)
- state fields initialized by helpers or `$locale`
- the URL: `$url`'s query and its `data-sn-path` parameters (the current nav item, a tab from `?feed=`)
- `data-sn-if` branches over that state
- a resource's status before its data: no rows yet, and loading when it will load (`$meta.<name>.loading`,
  `.error`, `.loadedAt`), so a "Loading…" branch is in the first frame ([below](#loading-branches))
- your own code in `src/sinter.early.ts`
- a component's [early renderer](components.md#early-renderers) (`<name>.early.ts` beside its script), for a use
  whose props are known early: what the script would build at mount, built before the first paint, on the pages
  that use it so

Each page gets two small classic scripts first in the head, before the stylesheets: one shared by
every page (so it is cached across pages) and one with the page's own bindings. A page whose
[early requests](#requests-start-early) read only the URL, the clock and constants has a third before
them, its request script. The shared one holds only the
parts of the early runtime the site's pages use (no reader of embedded data on a site without any, no request
machinery on a site without early requests). Nothing hides the
page while they run. They render each element as the browser parses it, before it can be painted,
so there is no flash in Chromium, Firefox or Safari. Attributes and classes are written as soon as
the element exists; its content once the parser has closed it.

The runtime then takes over: on mount it computes the same values, writes nothing new, and nothing
flashes or resets. Early code runs once and keeps no listeners.

The built-in formatters `date()`, `number()` and `bytes()` are early too: the early
file carries the runtime's own, over the same locale, so a date under an article's title is in the first frame
and the page script writes nothing new at mount. A page's early file includes only the formatters its early
bindings call. `relative()` reads the clock and waits for the page script.

The first `Intl` formatter a document builds costs the browser about 10 ms, and about 40 ms on a phone (its locale
data, measured in Chromium; the ones after it a fraction of a millisecond), and the early script would spend that
before the first paint. So a date in a date style alone (`date(v)`, `date(v, 'long')`), on a page in one language, is
not formatted with `Intl`: the build writes the style's patterns into the page's scripts, and the early script and
the page module fill them in ([expressions](expressions.md#date-styles-from-the-build)). On RealWorld's home page
with embedded data, the script that runs before the first paint went from 67 ms to 31 ms on a CPU slowed 4× (the
article page: 95 to 56 ms), and the first paint came 30 ms sooner. A date with a time, `number()` and `bytes()` still
build a formatter, before the first paint where an early binding calls them.

What waits for the page script: `$url`, `$now`, `$meta` (but a resource's status before its data, [below](#loading-branches)), `$el`, loop variables, store functions and
`relative()`.

### What an early file leaves out

An early file holds what can show in the first frame, and nothing the page script alone can show:

- a binding the build wrote into the HTML ([build-time constants](#build-time-constants));
- a binding that reads, whatever the state, data that is not in the page ([embedded data](#embedded-data));
- a branch the resources' status closes at mount ([loading branches](#loading-branches)), also on an API with a
  token: `data-sn-if="user"` is closed signed out and while the user loads, so only the signed-out branch
  (`$meta.user.loadedAt && !user`) is early;
- a branch that is closed when the page starts: a `data-sn-if` without a `data-sn-else` whose condition is made of
  state fields, literals and operators alone (`open`, `view !== 'grid'`, `step > 1 && !done`) and is false over the
  values `data-sn-state` writes for those fields. A closed menu or a form's error message is rendered by the page
  script when a handler opens it; the early script would only find it closed. Its markup is at the end of the
  `<body>`, not in the `<head>`;
- the setter of a `data-sn-model` that is not persisted (the early script only shows such a model's value);
- an [early request](#requests-start-early) whose `when` is such a condition and false over the initial values
  (`when="detail"` with `detail: null`: a dialog's data): the early script would not send it. The page script
  requests it when the state lets it, as before.

The rule is narrow on purpose. Each field the condition reads must be written in `data-sn-state` as a plain value: a
string, a number, `true`, `false` or `null` (or a helper's result the build computed and wrote into the page, when it
is one of those). The condition reads the field itself, not something inside it: `sel.busy` and `items.length` keep
their branch early, because an object or a list can be reached from elsewhere (a child state that copies it, a
component that keeps it) and changed there by a stored value before the first paint. Also kept early, where the
visitor's stored value or URL may open it before the first paint: a field with `data-sn-persist` (on the state or on a
model of the field), a field whose initializer reads another field, the URL or the clock or calls anything the build
did not run, a condition that calls a helper or a method, and every branch of a page on which a persisted model
writes inside an object (`data-sn-model="prefs.dense" data-sn-persist`). To let a branch leave the early file, keep
what it reads in a field of its own: `selecting: false` rather than `sel: { selecting: false }`.

A page whose early file is left with nothing this way keeps it, empty (about 120 bytes), so that what depends on a page
having one does not change: its [web fonts still load after the window's `load`](#fonts-after-the-load).

The same idea keeps the page itself small. The early script has the [texts of the messages](messages.md#messages-in-the-early-script)
its modules call written in, in the page's language, and carries no dictionary and no messages module; the messages
the page script calls are in a cached file it imports first ([the page's dictionary](messages.md#the-pages-dictionary)).
The HTML holds an entry only where the early script still reads one (a plural).

### Your own early code

`src/sinter.early.ts` is optional app code that runs before anything is rendered, for example to
connect another i18n library's locale, so the first paint is already in the visitor's language:

```ts
// src/sinter.early.ts
import { configure } from '@tiaforge-ui/sinter';
import { getLocale, setLocale } from './paraglide/runtime.js';
configure({ locale: { get: getLocale, set: setLocale } });
```

Because the early files block the parser, keep them small. The build prints each page's early size
(gzip, the page's script and the shared one together) and warns above `sinter({ firstPaint: { budget } })`
(default 10000 bytes), naming the largest modules. A heavy import in the early module, or in a
helper an early binding calls, shows up there.

### Own copies

Early code is bundled apart from the page script, so any module both use exists twice, as separate
instances. State you set early is not seen by the page script; set it again there, for example by
calling the same function from `src/sinter.config.ts`. sinter's own state (rendered values,
messages) is handed over for you. Don't configure the locale: sinter owns it.

Helper modules are the exception. When an early binding calls a helper (`md.parse(article.body)` with
[embedded data](#embedded-data)), the module that declares it is in the page's early file. If the page
script uses that module too, it uses the early file's instance instead of downloading a copy of its own.
The module's state (`md.parse`'s cache of trees) is then one for both, so the page script does not
parse the article again. This happens when:

- every early file that imports the module imports all of its exports (otherwise the early file would
  grow by the rest), and
- the build target supports top-level `await` (Vite's default does).

When the early file has not run (a [swap](navigation.md#swaps) runs no head script, or the script
failed to load), the page script imports the module's own copy, a chunk of its own, and waits for it
before it runs. On the pages whose early file has the module, the page names that chunk for the swap
(`<link data-sn-shared>`, which fetches nothing on a load), so it loads beside the page script (fetched, and
run by the page script, after [its dictionary file](messages.md#the-pages-dictionary)). A page
that uses the module but has no early copy of it fetches the chunk with the page (`modulepreload`).
A build in which no early file calls a helper module (no embedded data, nothing early that calls
one) is unchanged.

The build's line for each page names the modules of 4 kB or more that are still in both files, and
why a helper module was not shared:

```text
sinter: early script of index.html: … gzip; in the page bundle too: src/format.ts 6.2 kB (src/format.ts is not shared: the early file of index.html uses 2 of its 9 exports)
```

Split such a module (the helpers early bindings call in a module of their own), or accept the copy.

### The stylesheets are asked for first

In builds, the page's stylesheets come before the page script and its `modulepreload` links in the head (after the
early script). A server sends in the order it is asked, and over HTTP/2 from one large send buffer: a stylesheet asked
for after the modules arrives after all of them, and the first paint waits for it. Measured on Caley (nginx 1.24 with
its defaults, HTTP/2, 1.6 Mbit/s on the path, 150 ms round trip, 4x CPU, cold): first paint 1,136 → 588 ms on mail,
808 → 548 ms on calendar, mount and largest paint unchanged. Stylesheets your page writes before its scripts stay
where they are. To measure page loads like this, see [bench/realnet](../bench/realnet/README.md): the browser's own
network throttling hides how a server orders its bytes.

### A page's stylesheets, joined

Each stylesheet blocks the first paint, and Vite writes one for every chunk with CSS a page reaches: Caley's mail page
had 14. A build joins those a page links one after another, in their order, into one file, `assets/page-<hash>.css`. Where at
least three in four pages start (or end) with the same stylesheets, these stay apart from the page's others, in a file
of their own that the browser keeps from page to page. The page's own file is the page's alone: a rule two pages share may be
in both files. What stays a file of its own:

- a stylesheet that something loaded with `import()` brings, which would otherwise load it a second time;
- one of another origin, and whatever is on the other side of it or of an inline `<style>`;
- one with other attributes than its neighbour (`media`, `integrity`);
- one that starts with `@import`, `@charset` or `@namespace` only starts a new file.

With `build.manifest` the files the manifest names are written too. Measured on Caley's mail page (nginx, HTTP/2, 1.6 Mbit/s,
150 ms round trip, 4x CPU, cold): first paint 574 → 498 ms, repeat visits unchanged.

### The packages in one shared chunk

In builds, the modules of packages (`node_modules`, sinter's runtime among them) that several pages import are one
chunk, `assets/vendor-<hash>.js`, rather than one chunk for each set of pages that shares some of them: a page asks
for a few files instead of many, for some kilobytes of code it may not run (a feature two other pages use). A module
only one page imports stays in that page's script (a page in several languages is several pages), a module only
`import()` loads (the rest of a [swap](navigation.md#swaps)) is not in it, and a [lazy package](lazy.md) stays a chunk of its
own. A config that splits chunks itself (`build.rollupOptions.output` with `codeSplitting`, `advancedChunks`,
`manualChunks` or `inlineDynamicImports`) gets no vendor chunk: `codeSplitting: true` keeps Rolldown's default chunks.

On a page with an early script, the page script's `modulepreload` links (and the dictionary's) have
`fetchpriority="low"`: the stylesheets and head scripts the first paint waits for go first over the shared
connection. The page script itself has it too where something else shows the content first: on a page with a
[draw](#the-draw), and on one whose [embedded data](#embedded-data) the early script renders.

### The page script is `async`

In builds the page script is `async`, so it does not wait for stylesheets and starts its requests
sooner. It may therefore run before the body is parsed. sinter waits for the parse (and the early
script) before it mounts, but your code at the top level of a page-bundle module must not read the
body, and a custom element must not read its children or later siblings in `connectedCallback`; read them
when sinter sets a prop or on an event.

## Embedded data

A resource can start with its data inside the page. If the head contains

```html
<script type="application/json" data-sn-resource="contacts">[{"id":1,"name":"Ada"}]</script>
```

then `contacts` has that data and makes no first request. The early script reads it too, so
bindings over it, `data-sn-for` loops included, are in the first frame. The page script adopts
the rows that are there instead of cloning them again.

This is decided per resource. A binding that reads, whatever the state, the data of a resource without
embedded data (`feed.length`, a `data-sn-for` over `feed`) is not in the early script, nor are the
helpers only it calls: that data cannot be there before the page script, since the early script renders
as the HTML is parsed and never waits for a response (an early request's response goes to the page
script). A binding that reads it in one branch only (`$url.feed ? feed : contacts`) stays: it paints
when the URL picks `contacts`. A resource's status before data still is early (a "Loading…" branch,
[below](#loading-branches)).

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
  `sinter-axum`, `Sinter.AspNetCore` and `@tiaforge-ui/sinter/server` do). The page script then does not mount. Pages never write that attribute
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
the server layer runs once it has the article's data. With the result in the page, the early script paints the
let with it and the page module takes it over; the parser leaves the early file, the call parses nothing in the
browser, and while the page has the result the parser is not downloaded at all.

On RealWorld's article page, against the parser in the early file (the first row of [sinter-markdown's
table](../packages/sinter-markdown/docs/markdown.md#three-places-one-function)): the page's early script went from
26.8 kB to 4.7 kB gzip, the script that runs before the first paint from 54 ms to 31 ms on a CPU slowed 4×, and the
first paint, with the article in it both times, came 24 ms sooner (167 to 143 ms), and 300 ms sooner on a slow
connection (1,007 to 706 ms; 150 ms per request, 1.6 Mbit/s; Chromium, `@tiaforge-ui/sinter/server` on Node,
2026-12-10). With the package lazy and no result in the page, the first paint is as early but the article follows
later (at 325 ms, and at 1,423 ms on the slow connection).

An empty placeholder is not a failure. A server without compute, a job that ran out of time, or arguments that have
changed since leave the page as it is without `compute`: what reads the let is not in the first frame, and the
page module computes it once the package has loaded. Which calls qualify, and the contract for a server layer: [compute.md](compute.md).

## Requests start early

Without embedded data, a resource's request still leaves before the page script is running:

- **Preload.** A resource with a literal same-origin `src`, no `when` and not `for`, `call` or
  embedded gets `<link rel="preload" as="fetch" crossorigin>` in the head. The request starts while
  the head is parsed. A paginated resource is preloaded at its first page. A `src` that takes only values known at
  build time counts as literal (`/api/comments?post={post.slug}` on a page per entry). Safari does not
  preload data: the link's `media` keeps it from that, since WebKit would show a preload's response again on every later
  load of the tab, `Cache-Control: no-store` or not. The page's scripts request it there.
- **Early request.** A resource whose URL reads only things the early script knows (state without
  data, persisted values, `$now`, `$url`, helpers) is requested as soon as the early script runs,
  if its `when` holds. A resource with a `for` that they read is the empty list it is when the page script starts
  (`when="!hasMonth(nearDays, month)"`).
  When all of a page's early requests read only `$url`, `$now` and constants (and the app has no
  `src/sinter.early.ts`), a build gives them a script of their own, first in the head
  (`<page>-ask-<hash>.js`, about 1 kB gzip): they leave before the scripts that render have arrived.
- **Preconnect.** Every origin a literal `src` of a resource or stream names gets
  `<link rel="preconnect" crossorigin>`.

The page's resource takes the response when it loads, so there is one request. It goes through your
request middleware as always: the early response is used at the end of the chain if the request is
exactly the one sent early (a plain GET with no extra headers), so response middleware such as
`onUnauthorized` still runs.

### One file for pages alike

Pages whose head, request or draw scripts have the same text get one file for it, `pages-…`, so a visitor who goes from one
to the next has it already. On the pages of a [page per entry](static-pages.md#a-page-per-entry) those scripts often
differ in a request's URL alone (`/api/comments?post=…`). They share a file too: it has the start of the URL, and each
page's tag holds the end, in `data-sn-lit`. Pages that differ in anything else, or in more than 200 characters, get files
of their own. A strict CSP needs nothing for it ([what the tag can do](security.md#no-runtime-template-processing)).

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
  before it (a middleware that can answer or refuse before calling `next` counts as changing requests);
- a middleware that leaves every GET alone, since only GETs are requested early: its body starts with
  `if (req.method === 'GET') return next(req);`, or is `req.method === 'GET' ? next(req) : …`. What it does with other
  requests does not matter. It may also come from a package, and be made by a call (`uploads()`) of a function whose only
  `return` is the middleware.

```js
configure({ request: [
  onUnauthorized(loginRedirect({ to: '/login/' })),   // keeps early requests
  async (req, next) => { const res = await next(req); log(req.url, res.status); return res; },   // keeps them
  (req, next) => (req.method === 'GET' ? next(req) : next(new Request(req, { headers: { 'X-App': '1' } }))),   // keeps them
  (req, next) => next(new Request(req, { headers: { 'X-App': '1' } })),   // changes requests: none early
] });
```

`header()`, a `request` list the build cannot read (a spread, a variable it cannot resolve, any other hook from a
package or made by a call), or a `request` anywhere else in the module count as changing requests. If the build is wrong about a
middleware, nothing breaks: a request the chain changed does not take the early response and is sent again, once.

A token the page keeps goes on its API instead, `sinter({ apis: { main: { token: { storage: 'local:jwt' } } } })`
([apis](apis.md#a-token)): the early script reads it from the same storage and sends it, so the API's resources are
requested early again, with the token, whatever the middleware; never by a preload link, which cannot carry it.
With none stored, a resource that needs it is not requested at all and is loaded, empty, at mount, which the early
script knows too: `$meta.user.loadedAt && !user` is the signed-out branch in the first frame. A page that needs a
session (`data-sn-signed-in`) sends a signed-out visitor to sign in from the early script, before anything paints.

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
`configure()` is allowed but requested by the page script. The build tells you which origins it
left to the page script. Cross-origin early requests are sent without credentials.

### Keeping a resource out

`<sn-resource early="off">` keeps a resource out of the preload and the early request. Use it when
a request middleware answers the request itself (a mock, its own cache): the early request would go
unused. A middleware that changes the request, for example adds an `Authorization` header, needs
nothing: with such a config nothing of its API is requested early (see above); a token on the API keeps them.

### Low priority for dialog-only data

A resource that only elements inside a `<dialog>` read is preloaded with `fetchpriority="low"` and
fetched with low priority, so it does not compete with what the visitor sees.

### The draw

A page's draw file renders what reads an early request's data, as soon as the response is there,
without waiting for the page script. It is an `async` script of its own (`<page>-draw-<hash>.js`), so
the first paint does not wait for it, and it runs once the page is parsed. The page's request script
asks for it, after the requests (its tag is in a `<template data-sn-draw>`, which the request script
puts in the page: no script writes a URL, so a strict CSP and Trusted Types need nothing for it); on
a page without a request script the tag is in the head. A page with nothing to do before its first paint, whose
only early thing is preloaded data, gets no head script for it: the draw file alone, which takes the preloaded
responses itself and does nothing when the page script was there first (not in an app with an early module). The other scripts of a page with a draw have
`fetchpriority="low"`, and so has its page script when it is large (over 30,000 characters minified) or the draw takes a package's
helper: what they would show
first is drawn already. Where the browser has the files the page script waits for in its cache (a page after the first, or a
repeat visit), the request script leaves the draw out: the page script shows the data as soon. (Not in Safari, which does not tell the
script in time what came from its cache: the draw runs there on every page.) Builds only: `vite dev` has no draw.
A resource is drawn when it is preloaded or requested
early and its URL is known before the page script runs; not `call`, `each` or a resource with a
body. One whose API needs a token is drawn with its response, or, with no token stored, as loaded and
empty. What the draw renders:

- a binding that reads only drawn or embedded data, `$url`, `$now`, helpers, constants, and state that needs no data
  (its first value, or the one `data-sn-persist` stored);
- of a drawn resource's status, `loading` (false), `error` (null) and `loadedAt`: a loading branch
  is taken out and the branch over the data rendered; `total`, `hasNext` and a pager's other
  fields are left to the page script;
- a list's rows, which the page script then adopts, as with embedded data. When a later response arrives, rows that
  are there stay and are written again, with what it brings (a calendar's days: the events, then the tasks); a list
  with another number of items by then is rendered anew. A field the visitor is typing into is left alone;
- a resource with a [`for`](resources.md#fan-out-with-for), read beside drawn data, as the empty list it is when the page script starts.

The page script takes the drawn data at mount, as data: it sends no second request, and it keeps
the nodes the draw rendered. It evaluates every drawn binding again, so what changed in between is corrected then: a day
that ended, or state the request's URL reads (the page script then sends its own request, and shows none of the drawn
data). A response that is not 2xx, or one that arrives after the page script
mounted, is not drawn. Your own helpers are drawn, and bundled into the draw file. A helper a package
provides (`md.parse`, a re-export from `node_modules`) is drawn too: the modules it needs go into a
chunk of their own, which the draw (once the first frame has painted) and the page script both import, so
they are fetched and run once. The draw does not wait for that chunk with the rest: what needs no package (an
article's title) is rendered as soon as the data is there, what comes after a binding that waits keeps its place but is
not visible, and all of it shows once the package is there, so nothing seen moves.
That cannot be when your config splits chunks itself (`build.rollupOptions.output`), or when the package's
code imports parts of sinter's runtime; the page then has no draw, since what the helper renders
at mount would move what the draw rendered after it (an article's body above its comments).
Turn the draw off with
`sinter({ firstPaint: { draw: false } })`.

The draw reads a response as the server sent it, before your request middleware runs. So by default
there is no draw when the config module has a `request` middleware other than `onUnauthorized` or one that
[leaves every GET alone](#request-middleware-and-sign-in), which might change a response the page takes (the build says so). If yours hands a 2xx JSON response
on as it is, and only changes errors, as RealWorld's do, turn the draw on with
`sinter({ firstPaint: { draw: true } })`.

## Taps before the page is ready

The first paint comes before the page's script, so a visitor may tap a button, type into a field or send a
form that nothing handles yet. In a build, a page with handlers for `click`, `submit`, `input` or `change`
(a `data-sn-model` too) keeps those events in its head script, and the page script handles them, in order, as
it mounts:

- A tap on a button runs its handler or action, once per tap. What was typed, checked or chosen stays in its
  control and goes into its model.
- A form, a link or a submit button that has a handler or an action waits for it: the build marks it
  `data-sn-held`, and the browser neither sends the form nor follows the link before the handler ran. If the
  handler does not prevent the default, the browser goes on then.
- Enter in a field with a handler for it (`data-sn-on-keydown-enter` on an `<input>` or a `<textarea>`, a tag field
  that adds what was typed) runs that handler, and does not send the form. An `<input>` with a handler for every key
  (`data-sn-on-keydown`) waits with Enter too: if the handler does not prevent it, the form is sent then.
- Everything else goes on at once, as without a script: a plain link, a form sinter does not handle, a click
  with a modifier key, a link with `target` or `download`.

Other keys are not kept: a shortcut such as `data-sn-on-keydown-j` is heard once the page is ready. If the page
script fails to load, the browser gets its events back, and the last link that waited is followed.

The code is 0.4 kB (gzip) of the shared head script; a page without one gets a head script of its own for it
(`sinter-taps-….js`). `sinter({ firstPaint: false })` turns it off, and the dev server does without it. A form
sent where no script runs at all is a `POST`, so its fields are not in the URL
([triggers](actions.md#triggers)).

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
whose `unicode-range` covers Latin letters; the last of several, as browsers do). Use the family name the package declares:
`sinter({ fonts: { preload: ['Figtree Variable'] } })`. A variable face covers every weight in
its range with one file, so one preload covers them all. In dev, local faces are not preloaded.

### Fonts after the load

Text does not wait for its web font, and the font's file does not compete with what the first paint
needs. In a build, on a page with an early script, sinter moves these `@font-face` rules of the page's
bundled CSS (Google Fonts stylesheets it bundles, Fontsource or any self-hosted font, your own
rules) into a stylesheet of their own, which the early script links after the window's `load` event,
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
from the web font's file. Android has neither font, so a second family (`Inter Fallback Android`) has the
same faces made of its own, Roboto and Noto Serif. Sinter names both families right after the web font wherever the page's
bundled stylesheets list it (`font-family`, the `font` shorthand, a custom property):
`font-family: Inter, sans-serif` becomes
`font-family: Inter, "Inter Fallback", "Inter Fallback Android", sans-serif`. Lines
keep their height and nearly their width, so the swap moves little or nothing; where the font never
loads, the fitted face stays. A font list set from a `style` attribute or from a script is not
rewritten: its text waits in the next font it names. A family no font list of the build's
stylesheets names gets no fitted face (a Google Fonts URL often asks for more than the CSS uses),
nor does a monospace family. Where a device has none of a face's system fonts, the face does not
apply, and the text waits in the next font of the list.

- A reader who has had the fonts gets them at once: when the faces a page uses have loaded, the early
  script notes the fonts stylesheet's name in `localStorage` (`sn-fonts`), and the next page load links
  it right away, so cached fonts are there for the first paint.
- The faces in `fonts.preload` stay where they are: you asked for them early.
- A face with `font-display` `block`, `fallback` or `optional` stays.
- A rule inside `@media`, `@supports` or `@layer` stays where it is.
- The page links the stylesheet inside `<noscript data-sn-fonts>` at the start of its head, so the fonts load without
  JavaScript too, and its stylesheets lose the rules: each one becomes a copy without them (a
  hashed file like any other; one fonts file per distinct set of faces).
- A page without an early script (a page with nothing to run, or `data-sn-early="off"` everywhere)
  that links a stylesheet a deferring page changed links the same copy, and the fonts file as a
  plain stylesheet before it. Its fonts load as before (render-blocking rules, files on first use),
  every page caches one stylesheet, and the fitted fallback fonts apply there too while the fonts
  swap in.
- No inline script, style or `onload` attribute: the early script adds a `<link>` element, so
  `script-src 'self'; style-src 'self'` needs no change. A [swap](navigation.md#swaps) adds the next
  page's fonts stylesheet with its other stylesheets.

Nothing changes in dev (`vite dev`), where the fonts load with the stylesheets. There is no option.

## Heavy packages

A package only some interactions need (crypto, charts, a PDF renderer) does not have to be on the
first paint's path: `sinter({ lazy: ['openpgp'] })` loads it on first call. Per page, in the markup,
`data-sn-import="openpgp"` loads it once the page has taken over, and `data-sn-preload="openpgp"`
fetches it with the page, for pages whose first content needs it. A `data-sn-let` over a helper module
that reaches such a package waits for it and is not early; the rest of the page is. See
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
page's stylesheet: no inline style, nothing for a CSP to allow). The page module removes it in the same
update that inserts the rows, or as soon as no load is running (it ended empty or failed, or it never
started). Nothing moves when the rows arrive.

How many rows: a paginated resource's `size`. A list without pages has no count the build can
know, and gets no space. The list may be the resource itself (`p in people`) or a choice between
resources (`a in list` with `data-sn-let="{ list: $url.feed ? feed : articles }"`, or a resource with a
`when`): then the placeholder is a branch the early script shows while one of them loads with no rows,
when it can tell (their `when` reads only the URL), so a resource that will not load holds nothing.
That branch's `<template>` stays after the rows once they are in, so a `:last-child` rule (or
`:nth-last-child()`, `:only-child`) never matches one of them; the space counts it the same way. Either
form needs the load to start when the page module mounts: a `src` or `when` that reads state or another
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

Builds only (`vite dev` serves the rules with the page module, after the first paint, so it writes no
placeholders; it plans them the same way, so `SN529` says what a build says). Not for a resource
with embedded data (its rows are in the first frame), with a `src` or `when` over state or another
resource (the build cannot tell whether it loads at mount), `for` or `call`, rows a component's own
`<style>` reaches, or a list that is more than a choice between
resources (`people.filter(…)`: the build cannot count it), nor for rows side by side without a width of
their own (or with a `flex-basis`), absolutely positioned, with `content-visibility`, table rows outside
a `<tbody>`, or a template with more than one element. The build prints each paginated list it holds no space for, and why
(`sinter: index.html:43: no space held for this list's rows before its data: …`).
`sinter({ firstPaint: false })` turns it off with the rest of the first-paint work.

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
  (the marker that hides them is removed for good); a choice between resources, while one the early script
  knows (`src` and `when` over the URL) makes its first load (`!$meta.<name>.loadedAt`). One it cannot tell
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

The early script knows a resource's status when the page module mounts: no data, and loading if its
`when` holds (or it has none). So a branch over it renders before the first paint, and the page module
adopts it:

```html
<template data-sn-if="$meta.people.loading && !people.length"><p>Loading…</p></template>
```

That holds for a resource that is not embedded, `for` or `call`, whose `src` and `when` read only what the
early script knows (`$url`, `$now`, `$locale`, your helpers; not state, another resource or the
built-in formatters such as `date()`). With `cache`, or in an app with next-page data, only
in a tab that holds no cached or prefetched rows of that resource: otherwise they are there at mount.
A branch the status closes at mount whatever the load does (`data-sn-if="user"`, an error, "loaded and
empty") is left out of the early script: the HTML shows it closed already. A list's empty state (the
`data-sn-else` after a `data-sn-for`, [resources](resources.md#loading-empty-error)) is such a branch while its
resources load; over state or a `file:` list, it is painted early or written at build time like any other.
An embedded resource (its data in the page: `data-sn-resource`, `embed: true`) has loaded when the page module
mounts, is not loading and has no error, so a branch over that status is painted early too, and a list's empty
state over embedded data (also through a component's prop or a slot's `$slot`) is in the first paint. Not with
`when`, `paginate` or an `<sn-event>` feeding it, and not a binding that shows `loadedAt` itself (the time of the
mount), only one that tests it.
`loading`, `error` and `loadedAt` are known, also through a `data-sn-let` of the whole status; other status
fields (a page number) are the page module's, and a binding that reads one renders when it mounts. The values are compiled into the page's early file: its
runtime is the same.

## Page chrome outside data templates

Chrome renders before the page script only outside data templates. A `data-sn-if="user"` around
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
| Turn off the early script and reserved space for the app | `sinter({ firstPaint: false })`: bindings that need no data wait for the page script, and [a tap before it](#taps-before-the-page-is-ready) is not kept; build-time constants are still written into the HTML, and pages with nothing to run still ship no JavaScript |
| Keep one resource out of preload and early request | `<sn-resource early="off">` |
| Render early requests' data only from the page script | `sinter({ firstPaint: { draw: false } })`, see [the draw](#the-draw) |
| Draw although the config has request middleware | `sinter({ firstPaint: { draw: true } })`, when it hands 2xx JSON responses on as they are |
| Skip Google Fonts bundling | `sinter({ fonts: false })` |
| Leave out next-page data and Speculation Rules | `sinter({ prefetch: false })` or `<html data-sn-prefetch="off">`, see [navigation.md](navigation.md) |

## Testing

`firstPaint` from the testing module returns the page as the browser shows it before the page
script runs: build-time constants, then the early script, run as a build runs it: from the head,
rendering each part as the parser closes it (the test inserts the page again one node at a time).

```ts
import { firstPaint } from '@tiaforge-ui/sinter/testing';

localStorage.setItem('sn:nav-collapsed', 'true');
const { root, html } = await firstPaint(pageHtml, { helpers, storage: localStorage });
expect(root.querySelector('a[aria-current]')?.getAttribute('href')).toBe('/mail/');
```

Options: `helpers`, `files`, `storage` (a `Storage` holding persisted values, keys prefixed `sn:`), `messages`, `locale`, and
`early`, a function standing in for your `src/sinter.early.ts`.

To test the takeover, pass `firstPaint` to `render`: `render(html, { firstPaint: { early, afterEarly } })`
mounts over that first paint, and `afterEarly` runs in between, so a test can assert what mounting
changes (it should be nothing).

## The head

Bindings in the head follow the same rules: in a page's head, a [layout's](layouts.md) or a head
component's, `<title data-sn-text>` and the `content` of a `<meta name|property|itemprop>` are
written into the HTML when they are build-time constants and rendered by the early script when it
knows their inputs, as the head is parsed. A value from a request renders when it arrives. Scrapers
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
