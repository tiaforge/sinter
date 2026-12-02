# Notes for coding agents

- Data and behavior: sinter (`data-sn-*` attributes, `<sn-*>` elements). Read
  `node_modules/@tiaforge-ui/sinter/llms.txt` once, before editing pages, and not again.
- To look something up later, run `npx sinter docs <topic>`: one section (`layouts`, `static-pages`),
  an attribute or element (`data-sn-for`, `sn-event`), a diagnostic (`SN318`), or the lines with some
  words (`npx sinter docs optimistic rollback`); `npx sinter docs` lists the topics. It prints the
  installed version's docs: don't fetch sinter's docs from the web, which describe another version.
- To check what a page loads, renders and does (requests and their headers, each resource's state,
  history), run `npm run render` (index.html with `mocks.json`; add routes there as the API grows) or
  `npx sinter render page.html --api mocks.json` (`--help` for the steps: click, input,
  select, back, …) before writing browser scripts. A browser is only needed for layout and
  browser-specific behaviour.
- Styling: temper (`data-tm-variant`, `data-tm-tone`, `data-tm-layout`, … with fixed values; no classes for
  looks, no margins). Read `node_modules/@tiaforge-ui/temper/llms.txt` before editing markup, and
  `llms-full.txt` before building whole pages.
- Shared page markup (head, header, frame, toasts) is a layout: `src/layouts/app-layout.html`. Each page is only the
  layout's tag, `<app-layout data-sn-with="{ title: '…' }">…</app-layout>`, and its children fill the layout's slots
  (`slot="head"` for head elements). Change the shared parts there, not in each page.
- Browser APIs (storage, timers, canvas, `fetch`) are not allowed in expressions: put them in a
  component's script (`src/components/<name>.ts` beside `<name>.html`, extending the class imported
  from `./<name>.html`; it writes state, never nodes sinter renders).
- Types for `type="…"` go in `src/sinter.types.ts`.
- Run `npm run check` after editing: `tsc --noEmit` on the app's TypeScript, then sinter's and temper's
  checks (`npm run build` runs those two, not `tsc`). Strict mode is on: a warning
  fails like an error, and the dev server prints the browser's runtime warnings in the terminal. Fix
  what they report. Do not turn `strict` off, and add a code to `strict.allow` (with its reason) only
  when the user agrees that it should stay a warning.
- `server/api.js` is a demo backend. Do not grow it into the real one.
