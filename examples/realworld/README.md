# RealWorld (Conduit) with sinter

The [RealWorld](https://github.com/gothinkster/realworld) "Conduit" frontend as a multi-page sinter
app, talking to the public API at `https://api.realworld.show/api`.

A running copy: **https://realworld.tiaforge.dev** (the [server image](#the-server-as-an-image) below: the app with its own backend,
each page's data in its HTML, signed in too). [PageSpeed Insights](https://pagespeed.web.dev/analysis?url=https%3A%2F%2Frealworld.tiaforge.dev%2F) gave the
earlier image (signed-out data from the public API) a performance score of 100 (2026-11-26). The static build runs at
https://sinter-ct5.pages.dev (Cloudflare Pages, the public API).

A deployed build names its commit: `<meta name="commit">` on each page and `/version.txt` (`CF_PAGES_COMMIT_SHA` or `GITHUB_SHA`;
a local build writes neither; `vite.config.js`). `public/_headers` gives `assets/` (hashed names) a year's
`immutable` cache on Cloudflare Pages and Netlify.

```sh
npm install            # in the repo root first: npm run build
npm run dev            # http://localhost:5173
npm run build && npm run preview
CHROME=/path/to/chrome npm run e2e   # the official e2e suite (e2e/, unchanged)
```

## Layout

| File | Page | Paths (`data-sn-path`) |
| --- | --- | --- |
| `index.html` | home: global feed, your feed, tag filter, pagination, popular tags | `/`, `/tag/:tag` |
| `article.html` | article, Markdown body (`<md-doc>` over `md.parse(article.body)`, [@tiaforge-ui/sinter-markdown](../../packages/sinter-markdown)), comments | `/article/:slug` |
| `profile.html` | profile, follow, my/favorited articles | `/profile/:username`, `/profile/:username/:tab` |
| `editor.html` | new / edit article | `/editor`, `/editor/:slug` |
| `settings.html` | user settings, logout | `/settings` |
| `login.html`, `register.html` | auth | `/login`, `/register` |
| `src/layouts/conduit-layout.html` | the document every page shares: the head, the header and the footer; each page is its tag, with its state, its handlers and its title and description as props | |
| `src/components/` | header, footer, `conduit-seo` (the head component for the title and description), article meta, byline, preview, error list, favorite button (each page declares the `user` resource the header reads); `merge(article, …)` in the favorite button acts on the article where each use got it | |
| `src/sinter.config.js` | the suite's current-user rules (a response-only middleware: any 4xx from `GET /user` signs out, an empty 200 is an error) | |
| `src/islands.js` | `window.__conduit_debug__` | |
| `vite.config.js` | page entries, the dev/preview rewrites for the path patterns, `sinter({ apis })` | |
| `apis.js` | the API (`sinter({ apis })`): its spec, what each endpoint returns and its token (`localStorage.jwtToken`, sent as `Authorization: Token …`, stored from sign-in, sign-up and settings); pages write paths (`src="/articles"`), its origin is allowed on every page and its requests start before the stylesheets | |
| `openapi.yml` | the Conduit API spec ([realworld-apps/realworld](https://github.com/realworld-apps/realworld), MIT), which types every resource for `npx sinter check` | |

Everything the pages' expressions cannot do (storage, navigation) lives in the config module and the
islands; the pages are declarative.

The article's body is Markdown, rendered by the markdown library: `src/sinter.helpers.js` re-exports it as
`md`, `vite.config.js` lists it in `components`, and `article.html` writes
`<md-doc data-sn-with="{ doc: md.parse(article.body) }">`. It renders with the article, in the same frame,
so nothing after the body moves when it comes in. Raw HTML in a body shows as text (`md.parse`'s default,
`html: 'text'`), and sinter refuses a link's or an image's `javascript:` URL (it renders without it): the XSS
suite's payloads stay inert. Until 2026-11-17 the body was marked and DOMPurify in an island,
`<conduit-markdown>`; the comparison is in the [markdown library's docs](../../packages/sinter-markdown/docs/markdown.md#performance).
The parser loads with the article page. `<md-doc>` builds the body with its script renderer (`<md-view>`), and with embedded
data its early renderer (`md-view.early.ts`, [early renderers](../../docs/components.md#early-renderers)) builds it in the first
paint with the rest of the article; the page module's instance keeps those elements. Without the early renderer the body came
in at mount and moved the comments below it (Lighthouse mobile through sinter-axum, 2026-11-22: CLS 0.444 and a score of 79;
with it CLS 0.001, 100, and LCP the first paint, as the components' `templates: true` had). The API has a `token`, so what sinter-axum embeds is the signed-out answer:
`openapi.yml` marks the article, comments, list and profile reads as optional (`security: [{}, { Token: [] }]`) and the tags
public, and a visitor with a token stored gets those from the API, with it (until 2026-11-22 the spec said neither, and
nothing was embedded). With embedded data (`SINTER_EMBED`), the body renders in the early script
like the rest of the article, so the parser is in the article's early file (30.7 kB gzip with the shared script, `firstPaint.budget` raised to
40 KB in `vite.config.js`), and the page module takes that instance instead of a copy of its own
([own copies](../../docs/first-paint.md#own-copies)). Measured on the article page (Lighthouse mobile, a local
API, median of 5):

| | static | sinter-axum: first paint / LCP |
| --- | ---: | ---: |
| marked + DOMPurify, before | 2,412 ms | 1,410 / 2,129 ms |
| sinter-markdown, the body in the early script | 2,389 ms | 1,359 / **1,359** ms |
| sinter-markdown, the body at mount (`<md-doc data-sn-early="off">`) | | 1,354 / 2,127 ms |
| sinter-markdown, the parser lazy | 2,566 ms | 1,440 / 2,266 ms |

Until the page module shared the early file's parser (2026-11-17), the body in the first frame cost the parser twice:
91.8 kB of scripts transferred (brotli); now 67.2 kB, with 49 ms of blocking time instead of 70 and the same LCP
(Lighthouse mobile through sinter-axum, median of 9; a swap into the article, which runs no early file, loads the
parser's own chunk beside the page module: 857 ms from the click to the body instead of 958 on slow 4G).
At mount, what follows the body needed CSS to hold it back (CLS 0.452 without); in the first frame it needs none.

`SINTER_COMPUTE=1` beside `SINTER_EMBED=1` builds the article with the parser lazy and `md.parse` in `compute`
([helpers the server runs](../../docs/compute.md)): a server layer that runs `sinter-compute.mjs` writes the article's
tree into the page, so the body is in the first frame without the parser in the early file (4.7 kB gzip with
it, 26.8 kB without `SINTER_COMPUTE`, plus the 3.8 kB shared script, as the build reports them). The parser is not
downloaded on such a page: `<md-view>`'s script is a small chunk of its own that imports the builder only. Without
a server that runs it, the body renders once the parser has loaded, as with the parser lazy. Not measured with
Lighthouse yet.
The library is linked from `packages/` (`file:`), so `resolve.dedupe` in `vite.config.js` points its imports
of sinter at the app's.

The article lists keep their page in the URL with `model: $url.page` in their `paginate`: `?page=3` (or a reload,
or Back) loads the third page, in the early request and the embedded data too. The pager's links
and the home page's feed tabs are plain links that stay on the page when clicked
([same-page links](../../docs/navigation.md#same-page-links)): a new history entry and the list's
next page, no reload. "Global Feed" from `/tag/go` is another path: the home page is swapped in ([swaps](../../docs/navigation.md#swaps)). The active page is
`$meta.<name>.page`, the page shown.

The build is strict (warnings fail it) and warns about nothing. Below 768 px the Conduit theme gives its grid
columns no width, so the feed's column and the tags' are only as wide as their content until their rows arrive;
the build keeps what follows each of them hidden while its first rows load
([a box whose width follows the list](../../docs/first-paint.md#a-box-whose-width-follows-the-list)), so nothing
shown moves, and `SN529`, which says it moves, has nothing to report. The "Loading articles..." and "Loading tags..." lines are in the first
frame ([first paint](../../docs/first-paint.md#loading-branches)).

Every resource has `cache`: a page shows what the previous page loaded at once and revalidates.
A token stored or removed (signing in or out) drops it, since the cached data belongs to the previous
identity. Cached data does not set `$meta.<name>.loadedAt`, which stays null until the server answers;
with no token stored, `user` is loaded at once, empty, without a request, so the header and the home banner
know `$meta.user.loadedAt && !user` (signed out) before the first paint. The editor and settings pages, and the
home page's own feed, need a session (`data-sn-signed-in`): a signed-out visitor goes to `/login` before
anything paints. That is a convenience; the API refuses their requests all the same.

## Form errors

No form has a `data-sn-catch`: each has an `<error-list data-sn-with="{ error: $error }">`, its `.error-messages` list
reading `$error` (the form's last failed send) with the `errors()` helper's lines, and
`fieldErrors: () => null` in `src/sinter.config.js` marks no field, as the reference markup does. The
pages with a form load the fields module (1.1 KB gzip).

The buttons (favorite, follow, delete) have no catch either: a failed action without one bubbles
`sn-error`: a 401 goes to the login page (the API's `token.signIn`), and one handler on each page's root (home, profile, article) shows anything else in the page's `.error-messages` list (`<error-list data-sn-with="{ error }">`). Deleting a
comment keeps its catch: it fills the comments' own list (`commentError`). The comment form's list
sits inside its card, so `public/styles.css` pads it like the textarea (the one rule of ours next to
the theme's comment-form rules).

Follow/unfollow and comment deletion wait for the server; favorites are optimistic.

## e2e suite

The suite runs in `spa` mode by default (this app holds the token and calls the API from the
browser). Against a local backend (realworld-django-ninja, `e2e-local.sh`, 2026-11-16) `spa` passes all
140 tests with swaps on; with page loads instead (before swaps) it passed 136, failing the four settings
tests below, and `ssr` (`TEST_MODE=ssr`) all but one, before the fixes below; the rest of `ssr` is
skipped by the suite. The failures were assumptions in the suite, not app behavior:

- **Settings (4, `spa` only), fixed by swaps:** the `spa` branch keeps using the settings page after the
  PUT: three tests read the response body over CDP, one calls `page.evaluate` right away, and they read
  the current user at once. A redirect to the profile with a page load drops the body
  (`Network.getResponseBody: No resource`) and the JS context (`Execution context was destroyed`). With
  `sinter({ swap: true })` (vite.config.js) a link or `navigate()` swaps the next page in, in the same
  document ([docs/navigation.md](../../docs/navigation.md#swaps)). The settings form's `then` writes the
  saved user into `user` (`upsert`) and calls `navigate()` (the API's `token.from` stores the new token; the
  cache stays: the account is the same); the profile page shows the cached user at once and revalidates.
  Signing in, up and out navigate the same way.
  Against the shared public API, a run now and then shows another account right after registering
  (`pw` and the time in base 36, `John Doe`, `www.google.com:80/`: other clients' accounts), on paths
  with and without swaps: the API answers a new account's token with another account. Run against a
  local backend (`e2e-local.sh`) for a clean result.
- **Null/Empty Image and Bio Handling, "author avatars should render on other user articles in
  feed":** it reads the author of every `.article-preview`, the "Loading articles..." line included.
  That line now shows only while there is nothing to show (with cached articles, loading means
  updating them), so a reload into the cached feed counts 10. It needs a backend with 10 or more
  articles, which the suite leaves behind. Not run since this change.
- **Navigation and Filtering, "should display popular tags" (public API only):** it creates an article tagged `popular` and
  `trending` and expects both in the sidebar. The public API's `/tags` is a fixed list of 15 tags (`ai`, `api`, … `webdev`) that
  articles from other accounts never add to: the app's request got that list in the failing run's trace, right after the API had
  answered the article's `POST` with those two tags, and the same list came back to a request with the test account's token
  and one without (2026-11-26). No implementation can pass it against that API; against a local backend it passes.

With the mocked API (no backend), `error-handling` and `user-fetch-errors` pass except "should handle
403 when deleting another users comment", where the trash icon is not visible, probably because the
ionicons stylesheet from `code.ionicframework.com` cannot load without network access to it (written before the app served Ionicons itself, 2026-11-26).

In a full run, a test or two can time out in `page.goto` (10 s) under load and pass when run alone.

2026-11-26: against realworld-django-ninja on a local port (SQLite, `e2e-local.sh`) the suite passes 140 of 140 on the static build, and 140 of
140 on the embedded build behind sinter-axum's realworld server (the container image's). Against the public API the same code
failed 3 to 6 tests per run (134 to 137 passed): "popular tags" every time (above), and a few others that changed from run to run, passed
when run alone and failed the same way on the build from before that day's changes. Their traces show the app's last request, the
profile's or the author's list, with no recorded answer while the others were answered in under 100 ms, which the section's
warning about the public API under load fits; they pass on a local backend.

Against the official backend (realworld-apps/nitro-prisma-zod-realworld-example-app, Bun and SQLite, in a container, a fresh database) the
suite passes 140 of 140 too. It found one thing the Django backend hid: Nitro answers 401 to a bad token even on public reads, and
sinter signs the reader out on any 401, so five `user-fetch-errors` tests (a server error on `/api/user` must keep the token) failed. The
config module's `publicReads` now sends such a GET again without the token. Nitro's `/tags` lists only the 10 most used tags, so
"popular tags" fails on a database that earlier runs filled with other tags: reset it between full runs.

## Against a local backend

```sh
# a spec-compliant backend, e.g. https://github.com/c4ffein/realworld-django-ninja, on :8000:
#   DEBUG=True .venv/bin/python manage.py migrate && DEBUG=True .venv/bin/python manage.py runserver 8000
API=http://localhost:8000/api CHROME=/path/to/chrome ./e2e-local.sh
```

`e2e-local.sh` seeds the demo users the suite expects (`johndoe`, `janedoe`), builds a copy of the
app pointing at `$API` (the `servers` URL of its `openapi.yml`, which is the API's base in `apis.js`), points the specs that hardcode
`https://api.realworld.show` for their route mocks (`error-handling`, `user-fetch-errors`,
`health`) at `$API` in that copy, runs the suite and leaves `test-results/` behind.

The backend must answer invalid tokens with `401`. realworld-django-ninja needs `psycopg2-binary`
(its code imports `psycopg2`, which does not build without PostgreSQL headers) and an exception
handler that turns jwt_ninja's `APIError` into its 401 (unhandled, it is a 500).

The public API (`npm run e2e`) is slower and intermittently answers without CORS headers under
load, so runs against it vary by a few tests.

## The server as an image

The image is the app with its own backend: the pages, served by sinter's server layer
([@tiaforge-ui/sinter/server](../../docs/server.md)), and the official RealWorld API
([realworld-apps/nitro-prisma-zod-realworld-example-app](https://github.com/realworld-apps/nitro-prisma-zod-realworld-example-app),
Nitro, Prisma and SQLite) in one Bun process, the API at `/api` on the pages' own origin (`backend/server.mjs`).

```sh
docker run --rm -p 8080:8080 ghcr.io/tiaforge/sinter-realworld                        # http://localhost:8080
docker run --rm -p 8080:8080 -e CONDUIT_AUTH=token ghcr.io/tiaforge/sinter-realworld   # the SPA
```

| `CONDUIT_AUTH` | build | a visitor stays signed in with | a page's data | the e2e suite |
| --- | --- | --- | --- | --- |
| `cookie` (default) | `.build/cookie` (`SINTER_EMBED=1`) | an `HttpOnly; Secure; SameSite=Lax` session cookie the server sets | in the page, signed in too | `ssr` mode: 92 of 92 |
| `token` | `.build/token` | the token in `localStorage`, as RealWorld's SPA clients keep it | fetched by the browser | `spa` mode: 140 of 140 |

Both are the same pages: `apis.js` reads `CONDUIT_API=/api` (the API's base instead of the spec's server) and
`CONDUIT_AUTH=cookie`, which moves the spec's `Token` scheme into the cookie (in a copy of the spec under `.sinter/`):
every operation that takes the token is then cookie-secured, so sinter preloads it, requests it early and the server
layer puts its answer, the reader's own, into the page ([apis](../../docs/apis.md#requests)). The server sets the cookie from
the token the API issues (signing in, signing up, saving the settings) and turns it into the API's
`Authorization: Token …` for every `/api` request without one, its in-process ones included. The token stays configured
in the app for what reads it (the pages that need a session, signing out); no request carries it. Signing out goes
through the server, which ends the cookie (`signedOutUrl` in `src/sinter.helpers.js`; `/` in the other builds). A
placeholder the API has no data for (a 404 for an article that is gone) is left to the browser, which shows the API's
answer as the SPA does, instead of a page cut off at its data. The token build is the SPA, served as a static host
serves it (the paths of its `_redirects`).

What a visitor sees: the four articles of the seed (`backend/seed.mjs`, two authors, written for this app) and their
own, nothing of other visitors': their articles, comments, profiles and tags do not exist for anyone else
(`CONDUIT_ISOLATE=1`, the default; one Prisma extension, `backend/overlay/server/utils/conduit.ts`, that scopes every
read of articles, comments, tags and profiles to the seed's authors and the viewer). A public demo then shows nobody
what a stranger wrote. The database is new at every start, the signing key too, and the accounts of visitors older than a
day are removed every hour with everything they wrote.

The backend is built from its exact commit with three edits that each must match once and two added files
(`backend/setup.mjs`): a runtime entry that exports `fetch` instead of starting a server (the layer calls the API
in-process, no socket), the Prisma client wrapped in the scope, and its auth handler naming the viewer for it. Its schema
is created from its `schema.prisma` (its one migration is older than the schema).

```sh
node backend/setup.mjs && backend/build.sh          # the backend (git, bun), the app both ways (.build/)
CONDUIT_AUTH=cookie bun backend/server.mjs          # PORT (8080), HOST, CONDUIT_ISOLATE, DATA (the database file)
CHROME=/path/to/chrome backend/e2e.sh cookie        # the official suite against it (or token), CONDUIT_ISOLATE=0
```

Its routes look a path's parameter up as written, percent-encoded, so `setup.mjs` also has them decode it: without that, a user
named `ada@example.com` had no profile and an article titled `C++` was not found. `backend/e2e/` tests this, beside the suite.

`backend/e2e.sh` runs the suite with isolation off (its cross-user tests read one user's content as another), seeds its
demo users through the API and points its specs that mock the public API's URL at the server's. 2026-11-28: token 140
passed, cookie 92 passed and 48 skipped (the suite's SPA-only tests).

It serves plain HTTP and compresses with gzip: put the host's TLS in front (the session cookie is `Secure`; browsers
take it on `localhost` without TLS). Until 2026-11-28 the image was the embedded build behind sinter-axum's example
server, fetching each page's data from the public API (`api.realworld.show`), signed out only; that server is still
`packages/sinter-axum/examples/realworld.rs`.

Build it from the repository's root: `docker build -f examples/realworld/Dockerfile -t sinter-realworld .`
(the `Dockerfile` builds sinter, the app both ways, the backend, and bundles the server into one file). The *RealWorld
image* workflow (`.github/workflows/realworld-image.yml`) publishes `latest` and the commit's short sha for amd64 and
arm64 when the app or sinter change on `main`; the package is private until it is made public in its settings on
GitHub.
