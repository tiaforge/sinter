# Security

sinter never creates HTML from data. Every remaining way data can reach the DOM is closed at build
time or checked at runtime, and the core uses no Trusted Types sinks, so pages run under
`require-trusted-types-for 'script'` and without `unsafe-eval`.

You do not configure any of this. This guide lists what is enforced, so you know what the build
error or the removed attribute means, and what stays your job.

## Sinks and how each is closed

| Sink | Risk | Rule |
| --- | --- | --- |
| `data-sn-text` | none | `textContent` only |
| `data-sn-attr` names | event handlers such as `onclick` | keys must be literal; computed keys, spread (`...obj`) and `on*` names are `SN207` |
| `data-sn-attr` URL values | `javascript:` links and forms | runtime scheme allowlist, see [URL attributes](#url-attributes) |
| `data-sn-attr` `style`, `srcdoc` | CSS injection, HTML | `SN207`; styles go through `data-sn-style` |
| `data-sn-attr` `id`, `name` from data | DOM clobbering of other scripts | warning `SN503` |
| `data-sn-style` | CSS that loads URLs | literal property names, no spread; values set with `style.setProperty`; values containing `url(`, `image(`, `image-set(` or a backslash are rejected at runtime |
| `data-sn-with` | `innerHTML` and friends | only on custom elements; literal keys, no spread; `innerHTML`, `outerHTML`, `srcdoc` are `SN207` |
| `data-sn-class` | applying arbitrary existing classes | computed keys allowed (low risk); sets classes only, never other attributes |
| any binding on `<script>`, `<style>`, `<iframe>`, `<object>`, `<embed>`, `<base>`, `<meta>`, `<link>` or SVG `<animate>`, `<set>`, `<animateMotion>`, `<animateTransform>` | script execution, page takeover | `SN207` |
| `data-sn-attr="{ content: … }"` on a `<meta>` with a literal `name`, `property` or `itemprop` | none: a description or `og:title` is text to the browser | allowed; any other key, any other attribute, and any binding on a `<meta http-equiv>` (a refresh, a policy) or `<meta charset>` is `SN207` |
| URL templates of resources, actions and streams | requests to an attacker-chosen origin, leaked headers | see [Requests and origins](#requests-and-origins) |
| store merges, form serialization, `merge` fields, `$url` | prototype pollution | keys `__proto__`, `constructor` and `prototype` are dropped; objects built from input have a null prototype |
| `data-sn-persist` | secrets left in localStorage | `SN207` on `type="password"` and on fields with `autocomplete` `cc-*`, `one-time-code`, `current-password` or `new-password` |

Build errors carry a code; see docs/diagnostics.md. To show markup, bind data to a custom element's
property with `data-sn-with`, and let that element decide how to render it.

## URL attributes

`href`, `src`, `action`, `formaction`, `poster`, `cite`, `data`, `ping` and `xlink:href` are
checked when a binding sets them, and so is every candidate in `srcset`.

- Allowed: `http:`, `https:`, `mailto:`, `tel:` and relative URLs. `data:` and `blob:` only in `src`
  of `img`, `video`, `audio` and `source`.
- A rejected value removes the attribute; dev builds warn with the element and the value.
- The scheme is read as the URL standard reads it, so leading spaces or control characters, tabs
  inside the scheme and mixed case cannot disguise `javascript:`. A relative URL is judged by the
  scheme of the element's base URL.
- `configure({ urlSchemes: ['webcal:'] })` adds schemes. `javascript:`, `vbscript:` and `data:`
  outside media can never be added.
- Only the scheme is checked. A protocol-relative `//other.example` or an `https:` URL to another
  origin is allowed, as in static HTML. If a link target must stay on your site, check that in the
  helper that builds it.

## No runtime template processing

Frameworks that process directives found in the live DOM run any directive that server-rendered
user content contains (client-side template injection). sinter cannot have this bug: directives
exist only at build time, and the runtime never reads a `data-sn-*` attribute. Markup with
directives that gets injected into a page is inert HTML.

The runtime reads only the `data-sn` ids the build assigned, and checks them at mount:

- Each id must appear exactly once, on an element with the tag the build recorded. A missing,
  duplicate or mismatched id is not bound, and dev builds report it.
- Embedded data (`data-sn-resource`) is accepted only from `<head>`, once per resource name. Anything
  else is ignored with a dev error.
- The runtime never reads named properties of `window` or `document`, the pattern behind most DOM
  clobbering gadgets.
- Configuration comes only from `configure()` in JavaScript, never from the DOM, so injected markup
  cannot change request scope, headers or schemes.

## Requests and origins

- A URL template must start with a literal same-origin path (`/` followed by a non-slash) or an
  origin you listed. A leading interpolation or `//` is `SN207`. This closes the bug where a full
  URL in a parameter replaces the intended base.
- At runtime, a resolved URL whose origin is neither the page's nor a listed one is refused and
  reported through `onError`. List origins in `sinter({ origins: [...] })`; see
  docs/configuration.md.
- Interpolated values are encoded with `encodeURIComponent`. In the path, a value that is exactly `.`
  or `..` (or a list) is refused, and the URL is not built: URL parsers read `%2E%2E` as `..`, so no
  encoding keeps it from climbing a segment. In a query value, `.` and `..` become `%2E` and `%2E%2E`.
- A link's URL template (`data-sn-href`) follows the same rules (it may also start with `?` or `#`),
  so a value never chooses a link's scheme or host either.
- Header middleware such as a CSRF header applies to same-origin requests only, unless you scope it
  to a listed origin. A CSRF token does not leak to third-party hosts.
- Stream URLs of `<sn-sync>` follow the same rules.

## Client state is untrusted

`data-sn-state`, `$url` and persisted values can be changed by the visitor in the browser, and
`$url` by anyone who sends them a link. Validate every request on the server as if the page did not
exist. URL values also reach models (a field bound to `$url.q` shows what the link says) and
a list's `model` (`?page=99999` asks the API for that page): the text is set as a value, never as markup,
and the page number is parsed as a whole number, but the server decides what a request may ask for.
Names that could reach prototypes (`__proto__`, `constructor`, `prototype`) are dropped from `$url`.

Persisted keys are namespaced `sn:`. They are cleared by `loginRedirect`; call `clearStored()`
on sign-in and sign-out. The page-load cache and next-page data entries (in `sessionStorage`) are cleared on any
401 and by `clearStored()` too.

## Outside sinter's control

- Custom elements, your helpers and `onError` handlers are trusted code. Do not pass server data, including
  `$error.message`, to HTML sinks (`innerHTML`) from them.
- Embedded JSON must be serialized with `<` written as `<`, so it cannot close its
  `<script>`. `sinter-axum` does this.
- The server rejects state-changing requests that lack the CSRF header, never changes state on
  `GET`, and never answers credentialed CORS requests for arbitrary origins (which would defeat
  the header check).
- Send JSON with `Content-Type: application/json` and `X-Content-Type-Options: nosniff`.
- A page with sensitive data restored from the back/forward cache after logout is caught by a
  session probe on `pageshow`, before any stream reconnects. A server that must never show such a
  page again sends `Cache-Control: no-store`.
- Expressions are code you wrote. Their sandbox is a guardrail against mistakes, not a security
  boundary.
- With swaps on (`sinter({ swap: true })`), the next page's HTML is fetched and swapped in: it is
  trusted as a load of it would be (your server's own HTML), but it runs under the first page's response
  headers, so all pages that swap need one policy. Only the names the pages' code lists are kept, so a
  `data-sn-permanent` injected into either page keeps nothing ([navigation.md](navigation.md#swaps)).
  Another origin's module scripts on the next page (an analytics beacon a CDN injects) run after the swap,
  as on a load: the swap makes a script element for each, with the page's attributes (its `integrity`
  and `crossorigin`; under a nonce policy only one carrying the page's nonce). This is the one script
  element sinter makes from code (below).

## CSP and Trusted Types

Expressions are compiled at build time, so a policy needs no `unsafe-eval`. The core writes no
HTML, so `require-trusted-types-for 'script'` works without a policy of your own: the templates a
page's draw and first render clone are `<template>` elements at the end of its `<body>`, templates only an
interaction opens are built with DOM calls, and the scripts the page loads later (its first-render and rest
files, and with swaps the next page's) are clones of `<template>` scripts in the page. No HTML or script URL
comes from a string. An HTML post-processor, sanitizer or server layer that drops, moves or rewrites those
`<template>` elements breaks the page ([first paint](first-paint.md#templates-at-the-end-of-the-body)). Built pages are
tested under that policy, and sinter's own tests fail if the runtime or generated code uses an HTML
or script-URL sink. One exception, by name in those tests: with swaps on, another origin's module
scripts on the next page run after a swap (as on a load), through a script element the swap
makes with the script's URL. Under `require-trusted-types-for 'script'` that URL goes through your
default policy; with none, or one that refuses it, the script does not run and the swap warns in the
console (`sinter: a script of the page swapped in did not run`), the page still swaps. The e2e navigation pages run under `script-src 'self'` and fail on any violation report.

What the build adds to the page and how it fits a strict policy:

- **Scripts and fonts are files.** The head file, the draw script, the first-render and rest files, the nav file
  and bundled Google Fonts CSS are separate files, so `script-src 'self'` and `style-src 'self'` are enough.
- **Speculation Rules** are an inline `<script type="speculationrules">`. A CSP in a `<meta>` gets
  their hash added by the build; a CSP sent as a response header needs
  `'inline-speculation-rules'` in `script-src`, or deliver the rules as a file with
  `prefetch: { html: { delivery: 'header' } }`. See [navigation.md](navigation.md#speculation-rules-and-a-content-security-policy).
- **Embedded data** (`<script type="application/json">`) is data, not executed, so a script-src
  policy does not apply to it.
- **Style bindings in the first frame are `style` attributes.** A `data-sn-style` value the build
  renders into the HTML (a size from state, a colour from embedded data) is written as a `style`
  attribute, which `style-src 'self'` alone blocks: the element shows without it until the page's
  code sets it through the CSSOM, which the policy allows. For a right first frame, allow the
  attributes with `style-src-attr 'unsafe-inline'` (they cannot run code); `style-src` itself can stay
  `'self'`.

### Content Security Policy

Sinter writes no inline script: a page's code is in files (the shared head file, the page's draw
script, its first-render and rest files), so a strict
`script-src 'self'` allows it as it is. The inline scripts a built page can have are your own (an
inline `<script>` in your HTML) and the Speculation Rules (`prefetch.html`). The build hashes each
(`sha256`) and adds the hashes to the policies you have, never `'unsafe-inline'`.

**By default the build adds no CSP `<meta>`**: in Chrome a CSP `<meta>` stops the preload scanner, so
the stylesheets behind the parser-blocking head file would be requested only once it has run
(measured: first paint +170 ms on a throttled phone profile). A policy you send as a header costs
nothing of the kind. With `csp: {}` (or `csp: { script: [...] }`) a built page whose scripts no
policy of yours governs gets one, first in `<head>` (right after `<meta charset>`), before any script:

```html
<meta http-equiv="Content-Security-Policy" content="script-src 'self' 'sha256-…'">
```

Styles are not restricted by it. If your own policy restricts them (`style-src` or `default-src`
without `'unsafe-inline'`, in a `<meta>` or in `public/_headers`), the rules for a page's CSS branches,
which otherwise go in a `<style>` after the head file, go in a stylesheet file of their own.

It holds `'self'`, the page's inline scripts' hashes and the origins of the external scripts the
built HTML names (a `<script src>` or `<link rel="modulepreload">` on a CDN, an absolute `base`), and
nothing else: styles, images, fonts and requests are not restricted, so no app breaks on them. An
inline script that the build did not write (injected markup, a server that changes a script's text)
is refused. The dev server adds no `<meta>` (Vite's HMR runs inline scripts).

With `csp: { … }` a page gets it unless one of these already governs its scripts (has `script-src`, `script-src-elem`
or `default-src`): a CSP `<meta>` of the page, or a `Content-Security-Policy` line in `public/_headers`
whose URL pattern covers the page. Those get the hashes instead:

- **A CSP `<meta>`** in the page gets its page's hashes in `script-src` (and `script-src-elem`; with
  neither, a `script-src` copied from `default-src`).
- **`public/_headers`** (Netlify, Cloudflare Pages): each `Content-Security-Policy` line gets the hashes
  of the pages its URL pattern covers; every other line is kept as written.

Under the build's `<meta>`, what a hash or the HTML's own origins cannot allow is refused. A page with
an inline event handler (`onclick="…"`) or a `javascript:` URL gets no `<meta>`, with an info line
(use `data-sn-on-*` or `addEventListener`). Also refused: scripts your code loads at runtime from
another origin (an analytics tag that adds its script), `eval` and `new Function` in a library,
WebAssembly, and workers from `blob:` URLs. Add the sources such a page needs, or turn the `<meta>` off:

```js
sinter({ csp: { script: ['https://www.googletagmanager.com', "'wasm-unsafe-eval'"] } })
sinter({ csp: false }) // the default: no <meta>; the hashes still go to your own policies and csp.json
```

**Headers from your server or proxy.** A browser enforces every policy a page has, the header's and
the `<meta>`'s: a script runs only if each allows it. So a header for what a `<meta>` cannot carry
(`frame-ancestors`, `report-to`, `sandbox`) works beside the build's `<meta>` as long as it has **no
`script-src` and no `default-src`**:

```
Content-Security-Policy: frame-ancestors 'none'; base-uri 'self'; object-src 'none'; report-to csp
```

A header with `script-src` or `default-src` (which applies to scripts when `script-src` is absent)
would refuse the inline scripts (yours, the Speculation Rules) unless it names their hashes, which can
change with every build. If you
want such a header, send it with the hashes: the build writes them to `.sinter/csp.json`
(`{ "version": 1, "script": [every hash], "pages": { "<file>": { "urls": [...], "script": [hashes] } } }`;
`urls` are the paths the page is served at, `/article/:slug` from a `data-sn-path`), which the
middleware of [sinter-axum](../packages/sinter-axum/README.md#content-security-policy) (`Csp`) and
[Sinter.AspNetCore](../packages/sinter-aspnetcore/README.md#content-security-policy) (`UseSinterCsp`)
read to add each page's hashes to the header. A path no page lists gets every page's hashes. The
build's `<meta>` (with `csp: { … }`) stays beside it (both apply).

A directive that already allows every inline script (`'unsafe-inline'` with no hash or nonce) is left
as it is, with an info line: a hash would turn it off for your own inline event handlers.

## Supply chain and build

- The runtime has no dependencies; the compiler has few, pinned and reviewed on update. The package
  has no install scripts.
- Releases are published only from CI with npm trusted publishing and provenance; maintainer
  accounts use 2FA and hold no long-lived publish tokens.
- The compiler uses a spec-compliant HTML parser (the browsers' algorithm, no regular expressions)
  and serializes from that tree, so the compiler and the browser agree on which element an
  attribute belongs to.
- Component files are read from `src/components/` inside the project root only, symlinks included.

## Related

- [first-paint.md](first-paint.md): embedded data and early requests.
- docs/attributes.md: every binding, with its rules.
