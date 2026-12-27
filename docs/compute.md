# Helpers the server runs

A let that calls a helper of a [lazy package](lazy.md#helpers-that-wait) waits for the package, so it is never in
the first frame. With `compute`, the server runs that call and writes the result into the page: the let has its
value in the early script, and the call does not load the package.

```js
// vite.config.js
sinter({
  embed: true,
  lazy: ['@tiaforge-ui/sinter-markdown'],
  compute: ['md.parse'],
})
```

```html
<sn-resource name="article" src="/api/articles/{$url.slug}" select="article"></sn-resource>
<md-doc data-sn-with="{ doc: md.parse(article.body) }"></md-doc>
```

This page is for people who use it, and for people who write a server layer in a language sinter does not ship
one for. [first-paint.md](first-paint.md#helpers-the-server-runs) has the short version.

## What the build does

`compute` lists helpers as markup calls them: `'md.parse'` (a member of a namespace) or `'initials'` (a name of the
helpers module). Each one must be a helper of the helpers module whose module reaches a package of `lazy`, must be
pure (the check that decides whether a helper may run at build time accepts it), and the build must have
`embed: true`. Anything else is [SN351](diagnostics.md#sn351-compute-helper).

A call of a listed helper is **computable** when it is in a let or a prop that waits, and each argument is built
only from:

- literals, template literals without `${…}`, `-` on a number literal, and object and array literals of these;
- member chains with fixed keys (`article.body`, `post?.meta['lead']`, `tags[0]`) that start at a resource the
  page embeds for a server to fill (one with a placeholder in `sinter-embed.json`; not a build-time `file:` one).

State, a loop variable, `$url`, another call or an operator makes the call an ordinary waiting call. The build log
names the calls the server runs, per page:

```
sinter: article.html: the server runs md.parse(article.body) (data-sn="13") (docs/compute.md)
```

For each page with computable calls, the build

1. adds one empty placeholder per call (identical calls share one), last in the head, after the data placeholders;
2. lists the calls in `sinter-embed.json`;
3. writes `sinter-compute.mjs`, which runs them, and `sinter-compute-worker.mjs`, which runs it in a process of its own.

A page without a computable call is built exactly as without `compute`. `vite dev` is unaffected (it embeds no data).
`sinter check` types the let as before: `T | undefined`.

**Limits of the module's build.** `sinter-compute.mjs` comes from a build of its own, of the listed helpers alone, for
a server. Of the app's Vite config it keeps `resolve.alias`, `resolve.dedupe`, `resolve.preserveSymlinks`, `define`,
`base` and `mode`, and nothing else: not the app's plugins, not `resolve.conditions`.

- A helper whose module needs one of the app's plugins to resolve an import (a virtual module, tsconfig `paths`)
  stops the build: the check that the helper can run on a server cannot follow the import, and reports
  ``SN351 `md.parse` in `sinter({ compute })` cannot run on a server: `virtual:words` cannot be resolved with production conditions``.
  What Vite does without a plugin works (`?raw`, JSON, an alias).
- Packages are resolved for a server (`node` conditions, not `browser`). A package that ships a different Node build
  and browser build runs its Node build on the server: if the two give different results, the page has the server's
  for the arguments it was given, and the browser's once they change. List only helpers whose builds agree.

## In the browser

The call first looks for its result in the page, by helper and by the key of its arguments as they are now:

- A hit returns the result, the same object at every read, frozen at every depth as `memo()` freezes a result
  (change a copy). The early script paints with it, and the page module
  takes over without writing anything new. The call does not load the lazy package, and neither does a component
  that only renders the result: a script of a component library in `lazy` loads what it imports, not the library's
  helpers ([lazy.md](lazy.md#component-scripts)).
- A miss (an empty or missing placeholder, a result for other arguments) goes on as without `compute`: the early
  script leaves what reads the let to the page module, which loads the package and computes the let.

An empty placeholder is not a failure: it is what a server without compute, a job that timed out or a result that
could not be written leaves, and the page works as it would have without `compute`. A placeholder that holds
something else (not JSON, or not `{"k": …, "v": …}`) is no result either, and dev warning 39, which names the call:
``the result the server wrote into the page for `md.parse(…)` (`sinter({ compute })`) is not usable``.

A let is early when every lazy helper it calls is a computable call. A let that also calls one that is not stays out
of the early file, as before. On a [swap](navigation.md#swaps), the incoming page's placeholders are read as its data
placeholders are.

## The contract for a server layer

The JavaScript layer ([server.md](server.md)) imports the module and runs it on the server's own thread.
`sinter-axum` and `Sinter.AspNetCore` run it in worker processes, with a time limit. A layer in another language needs the four parts below.

### `sinter-embed.json`

Version 2, with two optional additions:

```jsonc
{
  "version": 2,
  "compute": { "module": "sinter-compute.mjs", "worker": "sinter-compute-worker.mjs" },
  "pages": [{
    "file": "article.html", "paths": ["/article/:slug"],
    "data": [{ "id": 11, "resource": "article", "src": ["/api/articles/", { "url": "slug" }] }],
    "compute": [{ "id": 13, "fn": 0, "needs": ["article"] }]
  }]
}
```

- The top-level `compute` is there only when some page has jobs or `html`. Its paths are relative to the manifest.
- A page's `compute` is there only when the page has jobs. `id` is the placeholder's `data-sn`; `fn` is the job's
  number in the module (one number for the whole build: the same call on several pages is one job); `needs` names
  the resources of the page's `data` the job reads, in the order it reads them.
- A page's `html` (experimental, [finished HTML](server.md#finished-html-for-chosen-pages)), `{ "fn": 1 }`, is the job that writes
  the page. It gets the answers of all the page's `data` in their order (`null` for none), and after them
  `{ "url": { "slug": "x" }, "none": [0], "zone": "Europe/Berlin" }`: the address's parameters, the places in `data` without an
  answer, and the time zone the layer was given (also the worker's `TZ`) or `null`. Its result is the page's whole HTML, not a
  placeholder's text: it is sent as it is, but for the data placeholders it left empty. The layer writes each answer there, `<` escaped.
  A layer that knows no `html`, or whose job has no result, sends the page as built with its placeholders filled.

A manifest without `compute` is a build without it: a layer works unchanged.

### The placeholder

```html
<script type="application/json" data-sn="13"></script>
```

The same form and number space as the data placeholders, after all of them. Filled, it holds the module's answer,
`{"k":"<key>","v":<result>}`, written like data: `<` escaped as `\u003c`, within the layer's size limit. Run a job
only when every resource in `needs` was filled with data; otherwise leave the placeholder empty. A resource left to
the browser (a `when` that does not hold, a skip) is the normal case of that, not an error.

**A job never fails a page.** No result, an error, a time limit or a missing worker leave the placeholder empty.

### `sinter-compute.mjs`

A self-contained ES module (nothing left to import) that uses only what the build-time check allows a helper: the
language's own globals, `URL`, `URLSearchParams`, `structuredClone`, `TextEncoder` and `TextDecoder`. It runs on
Node, Bun and Deno.

```ts
export function compute(fn: number, data: unknown[], fresh?: boolean): string | null
```

- `data[i]` is the parsed JSON of resource `needs[i]`, as the server received it (the module applies the resource's
  `select`, as the browser does).
- It returns the placeholder's text, or `null` when the arguments have no key (see below) or the result is not
  exactly what its JSON parses back to: `null`, booleans, finite numbers other than `-0`, strings, arrays without
  holes, and plain objects of these. Anything else (`undefined` in an object included) is `null`.
- A helper that throws makes `compute` throw.
- `fresh`: do not keep the result of the job's first `memo()` call, such as the one in `md.parse`. New texts are then
  answered faster and in less memory, repeated ones slower.

### `sinter-compute-worker.mjs`

A layer that is not JavaScript starts `node sinter-compute-worker.mjs` (or `bun`, or `deno run`) in the build's
directory and talks to it over its standard input and output. Every number is little-endian:

```
request   u32 n, then n bytes: u32 id, u32 fn, the JSON text [data0, data1, …] (UTF-8)
response  u32 n, then n bytes: u32 id, u8 status, then
            status 0: the placeholder's JSON text
            status 1: why there is none, as text
```

With `--fresh` after the file's name, the worker calls `compute` with `fresh` (sinter-axum does).

The worker answers its requests in order, one at a time, and ends when its input ends. Its standard output carries
frames only (a helper's `console.log` goes to standard error). Build the request's JSON by joining the resources'
bytes as received, `[` + bytes + `,` + bytes + `]`, without parsing them.

### The key

The key makes a result safe to use: the browser uses a result only when its key is the key of the arguments the
call has now. An argument has a key when `memo()` keys it (primitives, and plain objects and arrays of primitives);
a call with any other argument has none, and stays the browser's. The key is a 64-bit hash of each argument's memo
key (with a string's length), joined, so a long argument is not in the page twice. The module computes it; a layer
only copies the text.
