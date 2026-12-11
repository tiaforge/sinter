# Lazy packages

Some packages are too heavy to ship with every page: a crypto library, a chart or map library, a PDF
renderer. List them in the Vite config, and sinter loads each one on first use instead of with the page:

```ts
// vite.config.ts
sinter({ lazy: ['openpgp'] })
```

App code imports the package as it always has:

```ts
// src/lib/pgp/compose.ts
import * as openpgp from 'openpgp';
import type { PrivateKey } from 'openpgp';

export async function encryptTo(keys: PrivateKey[], text: string) {
  const message = await openpgp.createMessage({ text });
  return openpgp.encrypt({ message, encryptionKeys: keys });
}
```

The build points every import of `openpgp` in your modules at stubs. Each stub loads the package, then
calls the real function; they share one `import()`, so the package is a chunk of its own, downloaded
once, by the first call. An action that awaits it waits for that download the first time, and its
element is busy (`aria-busy`, `$meta.<name>.loading` for a `<sn-resource call>`) meanwhile. Nothing in
the markup or the actions module changes.

## The one rule: every call is awaited

A stub returns a Promise, also for a function that is sync in the package. So a value imported from a
lazy package may only be called, and each call must be waited for:

```ts
const key = await openpgp.readKey({ armoredKey });              // awaited
return openpgp.encrypt({ message, encryptionKeys: keys });       // returned
openpgp.sign({ message }).then(show);                            // chained
void openpgp.verify({ message, verificationKeys });              // discarded on purpose
const [a, b] = await Promise.all([openpgp.readKey(x), openpgp.readKey(y)]);
const html = await marked.parse(md);                             // sync in the package: fine, awaited
```

What a call returns is the package's own object: `key.getFingerprint()` is an ordinary sync call.
Type-only uses (`import type`, annotations, `openpgp.PrivateKey` as a type) are erased and fine.

Anything else is `SN324` at its line, in the build, in dev and in `sinter check`, because it needs the
package loaded at once:

| Refused | Why, and what to do |
| --- | --- |
| `openpgp.encrypt(…)` with nothing waiting for it | a forgotten `await` would leave a Promise where TypeScript sees a value: await it |
| `new Chart(…)`, `x instanceof openpgp.PrivateKey` | classes need the package: use them in a [component script](#component-scripts), or `await import('chart.js')` where needed |
| `openpgp.enums.…`, `openpgp.config.x = …` | constants and settings, the same |
| `keys.map(openpgp.readKey)`, passing `openpgp` around | a function or the namespace as a value: call it where it is needed |
| `import 'openpgp'`, `export … from 'openpgp'` | side effects and re-exports need the package: import what you call where you call it |

A stylesheet or asset of a lazy package (`import '@acme/mail/mail.css'`, `.svg`, a font) is not its code: Vite
bundles it with the page, the package still loads on first call, and the import is not refused.

Helpers are different: a helper module that reaches a lazy package loads whole, and only a
`data-sn-let` can wait for it ([below](#helpers-that-wait)).

A subpath is covered by its package: `lazy: ['openpgp']` covers `openpgp/lightweight`, which is a chunk
of its own. Your own heavy modules are not covered; a plain `import()` splits them, and the
[checks](#the-checks) and the [stale page](#a-stale-page) apply to those too.

## When it loads

By default, on first call. Two attributes, on any element of a page, a layout or a component, say
otherwise for the pages that need it sooner:

| When | Markup | What happens |
| --- | --- | --- |
| on first call | nothing | the first stub called loads the package |
| when an element is rendered | `data-sn-import="openpgp"` | the page module loads it when it renders the element: at takeover for an element outside templates, when its `data-sn-if` branch or row first renders otherwise. Never before takeover, so it does not compete with the page's own files |
| with the page | `data-sn-preload="openpgp"` | the build puts `<link rel="modulepreload" fetchpriority="low">` for the package's chunks into the page's head: fetched and compiled in parallel with the page bundle, after what the page needs to start, run on first call or by a `data-sn-import` |

```html
<!-- src/components/mail-reader.html: every page with a reader loads openpgp once it has taken over -->
<template data-sn-props="{ message: Message | null }">
  <div class="reader" data-sn-import="openpgp">…</div>
</template>
```

- The value is a list: `data-sn-import="openpgp, marked"`. A name that is not in `lazy` is `SN324`.
- The attributes take no expression. Put the element in a `data-sn-if` for a condition.
- `data-sn-preload` counts wherever it is in the page after components and the layout are expanded,
  inside templates too: it says the page may need the package. In a component, it applies to every page
  that uses the component; in a layout, to every page of the layout. A page that does not write its own
  head can still ask for it.
- A load `data-sn-import` starts that fails is silent; the call that needs the package reports it.
- On a slow network a big preload competes with the page bundle and the page's data: measure before
  preloading. The links have low priority, since the code is for later: a browser or server that orders by
  priority sends what the page needs to start first. Most servers send in the order they are asked, and the preload
  links come last in the head, so with them the low priority changes little (no gain measured with nginx's defaults). The two attributes are apart for that reason. `vite dev` writes no preload links.
  Measured in Caley's mail page (openpgp, 129.6 kB gzip; 150 ms, 1.6 Mbit/s, 4x CPU, 3 cold loads,
  2026-11-11): `data-sn-import` had openpgp ready at 2295–2364 ms, as the component that imported it
  before; with `data-sn-preload` as well, 2180–2218 ms, the list and the message body no later, but the
  `load` event about 60 ms later (it waits for the preloaded module).

## Component scripts

A component built around a library's classes (`new Chart(…)`) cannot use stubs. So a component script
that imports a lazy package, directly or through your modules, becomes lazy too: the page module does not
import it; it is loaded, with the package, when the component first renders. Inside it, any use of the
package is fine.

```ts
// src/components/task-ring.ts, unchanged; `lazy: ['chart.js']` in the config
import Chart from 'chart.js/auto';
export class TaskRing extends TaskRingComponent {
  connected() { this.#chart = new Chart(this.refs.canvas, { … }); }
}
```

- The component's markup does not wait: it is expanded at build time and rendered as before. Only the
  script waits.
- `connected()` runs once the script and the package have arrived, with the props of that moment; the
  first `propsChanged()` comes after it. An instance removed before then never starts.
- Until then the script's effects are missing: what it draws, its `this.state` writes, its events.
  Write the markup so the component reads well without them.
- Each lazy script is a small chunk of its own; the package is one chunk they all share. Three
  components that use chart.js download it once, and a page with one of them does not download the
  others' scripts. The build lists the package's chunk as a dependency of the script's, so both
  downloads start together.
- `data-sn-preload="chart.js"` preloads the package and the page's component scripts that load with it
  (for a component library in `lazy`: its component scripts on the page).
- The build log names each lazy script and the import chain that made it lazy (`src/components/x.ts loads
  with chart.js, when its component first renders: src/components/x.ts → src/lib/chart.ts → chart.js`),
  so an innocent import that makes a component wait does not go unnoticed. A script that should run at
  once reaches the package only through `await import()`.
- Custom elements (custom elements your app defines and imports) are your modules: they get the stubs.
- A [component library](libraries.md) in `lazy` is the package: each of its component scripts is a chunk of
  its own, loaded when its component first renders, whatever it imports (`lazy: ['@tiavision/sinter-mail']`,
  and `<mail-width>`'s script is not in the page's bundle). The chunk brings the library's modules the
  script imports by path. The script waits for the library's entry, or for another of its entry points, only
  when it reaches that by the package's name (`import { parse } from '@acme/doc'`, in the script or in a
  module it imports); a script that reaches none loads none, so a component that only renders a parsed tree
  does not download the library's parser.

## Helpers that wait

A helper runs while a binding renders, so it cannot wait for a download. A helper module that reaches a
lazy package through its imports is therefore loaded whole, like a [component script](#component-scripts):
the page does not import it, its imports of the package are not stubs, and once it has arrived its
functions are as synchronous as in the package. A `data-sn-let` that calls one of its helpers waits for it:

```ts
// src/sinter.helpers.ts
export * as doc from './lib/doc.ts';    // imports a heavy parser: loaded when a let first needs it
export * as toc from './lib/toc.ts';    // reads a parsed tree, imports no parser: an ordinary helper
```

```html
<!-- vite.config.ts: sinter({ lazy: ['some-parser'] }) -->
<article data-sn-let="{ tree: doc.parse(post.body) }">
  <template data-sn-if="tree"><doc-view data-sn-with="{ tree }"></doc-view></template>
  <template data-sn-else><p class="placeholder">…</p></template>
  <nav data-sn-text="toc.title(post)"></nav>
</article>
```

- The let is `undefined` until the module has arrived, and `sinter check` types it `T | undefined`. Unless
  your tsconfig turns on `strictNullChecks` (or `strict`), the check does not report an unguarded read
  (`doc.words`): guard every read (`data-sn-if="doc"`, `doc?.words`, `doc ?? fallback`). The arrival renders what reads it. Show something else meanwhile with `data-sn-if` on the let, or `??`. A
  let has no `$meta`: an app that needs loading and error states uses `<sn-resource call>`.
- A component prop is a let: `data-sn-with="{ tree: doc.parse(x) }"` waits the same way.
- Anywhere else (a binding, a handler, a state initializer) calling a helper of such a module is `SN324`,
  with the hint to name it in a let. The rule is per module: keep the helpers that do not need the
  package (`toc.title`, a reading time) in a module that does not import it, and they stay ordinary
  helpers. The page module imports every helper from the module that declares it, past the helpers
  module, so one such module does not hold the others back.
- The module loads with its packages when the first let that calls it is read, and its arrival computes
  the let again. A page whose main content needs it adds `data-sn-preload` for the package: measure first.
- A let that only a handler reads starts the load at that read: on the first click it is still
  `undefined` (the handler goes on with that), and from the module's arrival on it has its value. Read
  it in a binding too, or preload the package, when the first click needs it.
- A failed load leaves the let `undefined` and takes the unhandled-error path (`sn-error`, `onError`),
  once.
- A let that waits is not early. The rest of the page (the item's author, its date) still renders in the
  first frame. With a server that writes embedded data, the server can run the call instead and write its result
  into the page (`sinter({ compute })`, [compute.md](compute.md)): the let is then in the first frame, and the
  call does not load the package.
- Only the app's `lazy` option makes a package lazy. A helper module that reaches none is an ordinary
  helper: loaded with the page, early with embedded data, and in the early file too. For a parser, measure:
  with a 35 kB gzip parser that took 160 ms to parse an article (micromark), the early file was four times the
  first-paint budget and the first paint waited for the parse; with sinter-markdown's 21.8 kB parser on RealWorld's
  article (2026-11-17), the first paint did not move and the article's LCP was its first paint
  ([sinter-markdown](../packages/sinter-markdown/docs/markdown.md#three-places-one-function)).
- The modules between such a helper module and the package load whole with it too. One of them that a
  page also imports another way puts the package into that page's bundle, which is `SN325`.

## The checks

The stubs make every import of the package in your code lazy, so your code cannot undo the split. Two
leaks remain, and the build fails on both with the chain (`SN325`):

```
SN325 mail.html: the page bundle contains openpgp, which `sinter({ lazy })` loads lazily:
  mail.html → src/lib/autocrypt.ts → node_modules/autocrypt/index.js → openpgp
```

- **Another package imports it.** Add that package to `lazy` too, or load it with `import()`. An early
  file that bundles a lazy package (the early module, or a helper an early binding calls, imports it) is
  `SN325` as well.
- **A module the page loads with `import()` is also imported statically by the page.** The split does
  nothing for that page (Vite warns about this; for pages, sinter makes it an error).

A [component library](libraries.md) in `lazy` is source your app compiles, so its folder is not the test: what
must stay out of a page's bundle is what an import of the library by its name loads, its entry and its other
entry points (the `exports` of its `package.json`, such as `@acme/doc/parser`), whether another package
imports them or a module of the page does. Its other modules may be in the page, as your own are: a helper
that reaches none of those, an [early renderer](components.md#early-renderers) and the builder it imports. So
a library declares a helper pages call at once in a module of its own, and re-exports it from its entry. The
rule is the same for a library installed from npm and for one linked from a workspace.

Each page's log line in the build shows what it defers next to what it ships:

```
sinter: mail.html: JavaScript 21.4 kB gzip + 8.2 kB gzip shared: …; lazy: openpgp 129.7 kB gzip
```

## A stale page

A tab that stayed open across a deploy asks for chunks the new deploy no longer has. sinter tells that
from other failures: when a lazy load fails, it requests the chunk's URL again.

| The server answers | `$error` |
| --- | --- |
| 404 or 410, or a 200 that is not JavaScript (a host serving `200.html` for every missing path) | `stale: true`, the message "this page is out of date: reload it" |
| nothing (the network failed) | `status: 0`, as for any request |
| JavaScript | the module threw: `status: null` with what it threw |

```html
<button data-sn-call="pgp.decrypt(msg)" data-sn-catch="error = $error.stale ? m.page_outdated() : $error.message">…</button>
<!-- or once for the page: the unhandled-error path carries the flag -->
<body data-sn-on-sn-error="$event.detail.error.stale && openDialog('outdated')">
```

- Lazy packages, lazy component scripts, and an `import()` in an action function (when the browser names
  the module: Chromium and Firefox do, Safari does not, so there it stays the error the browser gave).
- sinter never reloads by itself: the page may hold a draft. A failed load is not cached; the next call
  tries again.
- Nothing old is kept on the server and no build id is needed: the URL is enough. Every navigation in a
  sinter app loads a page, so only a tab that stayed open is affected.
- `message` is English, as for sinter's other errors; show your own text from the flag.

## Testing

`render()` from `@tiaforge-ui/sinter/testing` accepts any name in `data-sn-import` and
`data-sn-preload` and loads nothing for them. Your functions import the package as they would anyway.
Under vitest with the app's Vite config the stubs apply, otherwise the real package does: both behave
the same, since every call is awaited.

`sinter check` types such a let `T | undefined`, but flags an unguarded read only under your tsconfig's
`strictNullChecks`: render the page before `load()` resolves, as below, to see what it shows meanwhile.

A helper module that waits: pass it as `lazyHelpers`, with its members and a function that loads it, and
a let that calls it is `undefined` until that function's promise resolves:

```ts
let open!: (m: object) => void;
const r = await render(page, { lazyHelpers: { doc: { members: ['parse'], load: () => new Promise((ok) => { open = ok; }) } } });
expect(r.root.querySelector('.placeholder')).not.toBeNull();
open(await import('../src/lib/doc.ts'));
await r.settle();
```
