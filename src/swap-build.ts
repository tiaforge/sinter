// The build's list of the pages that swap (`sinter({ swap: true })`, docs/proposals/swap-navigation.md §1):
// each page's path patterns (as next-page data matches them) and the names of the elements it keeps. A link
// swaps only to a URL that matches a page of the list; any other URL is the browser's, requested once.
// Pages with `<html data-sn-swap="off">` are not in it.

/** one page of the list: `m`, the paths it answers at; `k`, the names it keeps (`data-sn-permanent`) */
/** `r`: the page's path from the root (the nav file: its files and early requests, next/build/plugin.ts) */
export interface SwapPage { m: string[]; k: string[]; r?: string }

/**
 * The swap list's module as the dev server serves it (`/@sinter/swap.js`): the nav file's (next/build/plugin.ts, rt/swap.ts)
 * without its pages' files, which only a build has. Dev swaps nothing (every navigation a load): no page loads it.
 */
export function swapModule(pages: SwapPage[]): string {
  return `import { swap } from '@tiaforge-ui/sinter/next/swap';\nswap(${JSON.stringify(pages.map((p) => (p.k.length ? { m: p.m, k: p.k } : { m: p.m })))});\n`;
}
