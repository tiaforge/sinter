// `data-sn-preload` on the next back end (docs/proposals/next-backend.md §3.4, D4): main writes a lazy package's chunks
// as `<link rel="modulepreload">` in <head>, fetched with the page; here they wait for `load`. vite.ts asks for each
// tag (`lateTag`): an inert `<link data-sn-late>` on a page whose first-render script imports rt/preload.ts
// (`PRELOAD`, added by plugin.ts), which makes it a modulepreload after `load`.
// Node only. Imports no compiler or rt values (the imports rule, §4.3).
import { RT } from '../gen/imports.js';

const attr = (v: string) => v.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);

/** A `data-sn-preload` chunk's tag on a page whose script adds it after `load`. */
export const lateTag = (href: string): string => `<link data-sn-late href="${attr(href)}">`;

/** What the first-render module of a page with `data-sn-preload` gets: rt/preload.ts, called at mount. */
export const PRELOAD = `\nimport { preload as sn$preload } from '${RT}preload';\nsn$preload();\n`;
