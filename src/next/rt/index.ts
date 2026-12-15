// The next back end's browser runtime (docs/proposals/next-backend.md §1.1): small ES modules, each imported only by
// the pages that use it (core.ts, env.ts, dom.ts, if.ts, list.ts, res.ts...; CONTRACT.md says how they fit).
// test/next/imports.test.ts holds everything here to the imports rule (§4.3). Nothing imports this file.
export {};
