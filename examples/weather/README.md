# Weather Front, in sinter

The weather app of [lissy93/framework-benchmarks](https://github.com/lissy93/framework-benchmarks), the same app
built in 16+ frontend frameworks, built with sinter: search a city, see its current weather and a 7-day forecast,
expand a day for its details; the visitor's position on the first visit (London when it is refused), and the last
city searched kept in `localStorage`. It uses the benchmark's shared stylesheets and mock data unchanged, and
passes its shared Playwright suite (22 of 22, `./e2e.sh`). How it compares with the other frameworks:
[docs/weather-comparison.md](../../docs/weather-comparison.md).

```sh
npm install
npm run dev      # http://localhost:3000/?mock=true answers from public/mocks, without the network
npm run build    # strict: a warning fails it
npm run check    # sinter check --strict
./e2e.sh         # the benchmark's suite, against a pinned copy of its repo
```

## Where things are

| File | What it holds |
| --- | --- |
| `index.html` | the page: three resources (the position, the place a city name is, its forecast), the search form, the loading and error states, the current weather and the forecast list |
| `src/sinter.helpers.js` | formatting and the WMO weather codes: plain functions the markup calls |
| `src/sinter.actions.js` | `locate()`: the browser's geolocation, as a resource's `call` |
| `src/sinter.config.js` | mock mode: a request middleware that answers the open-meteo requests from the shared mock data with `?mock=true`, or in a headless browser, as every app of the benchmark does |
| `src/sinter.types.ts` | the open-meteo responses, for `sinter check` |
| `src/styles/` | the benchmark's shared stylesheets (`assets/styles`), copied as they are (MIT, © Alicia Sykes) |

The data flow is three resources, each reading the one before:

```html
<sn-resource name="here" call="locate()" when="!city">              <!-- no city yet: where the visitor is -->
<sn-resource name="place" src="https://geocoding-api…?name={query}" when="query" select="results.0">
<sn-resource name="weather" src="https://api.open-meteo.com/v1/forecast?latitude={at.latitude}&…" when="at">
```

`query` is the city searched, or London once the position is refused; `at` is the place found, or the position.
Typing another city aborts what is still loading (the latest search wins); no fetch code, store or effect is written.

## Differences from the other implementations

- Pressure: the mock data has `surface_pressure` and no `pressure_msl`, which the other apps read, so they show
  "NaN hPa" in mock mode. This one reads `pressure_msl`, else `surface_pressure`.
- The city is stored when it is searched (the spec: "the user's city should be stored in localstorage"); the
  vanilla app stores it after its weather has loaded.
- The search field is `required` with a pattern that needs a character other than white space, so an empty
  search is the browser's validation message rather than an error state.

## Strict mode and the dev server

`npm run build` and `npm run check` are strict; the dev server is not. The benchmark's suite answers the APIs with
4xx responses and aborted requests on purpose, and runs the dev server: in strict mode a failed load is a runtime
warning that fails the page in Vite's overlay, which covers the page and its clicks, although the page shows the
failure in its error box. A resource's load error is dispatched from the mount root, the document, which no
`data-sn-on-sn-error` handler can reach (they are delegated from an element), so the page cannot mark it handled,
and `configure({ onError })` runs before the warning without ending it.
