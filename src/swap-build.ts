// The build's list of the pages that swap (`sinter({ swap: true })`, docs/proposals/swap-navigation.md §1):
// each page's path patterns (as next-page data matches them) and the names of the elements it keeps. A link
// swaps only to a URL that matches a page of the list; any other URL is the browser's, requested once.
// Pages with `<html data-sn-swap="off">` are not in it.

/** one page of the list: `m`, the paths it answers at; `k`, the names it keeps (`data-sn-permanent`); `o`, not requested ahead (`data-sn-prefetch="off"`) */
export interface SwapPage { m: string[]; k: string[]; o?: 1 }

/** the virtual module every page that swaps imports: the swap's stub with the list, as its default export (a feature); `early`: a page is requested when its link is about to be followed */
export function swapModule(pages: SwapPage[], early = false): string {
  const list = JSON.stringify(pages.map((p) => ({ m: p.m, ...(p.k.length ? { k: p.k } : {}), ...(early && p.o ? { o: 1 } : {}) })));
  return `import { swap } from '@tiaforge-ui/sinter/runtime/swap';\n${early ? "import { ahead } from '@tiaforge-ui/sinter/runtime/ahead';\n" : ''}export default swap(${list}${early ? ', ahead' : ''});\n`;
}

/** more pages than this: a page names none of their modules (its HTML would grow with the site) */
const NAMED_MAX = 40;

/**
 * Builds: what a page's HTML names of the other pages' modules (`<meta name="sn-pages">`), which the swap's stub fetches
 * with the page's HTML when a link to it is about to be followed (else they are known only once that HTML is there, a
 * round trip later). By the list's order: each page's URLs with commas, those this page loads left out, `-` for none, `!` for a page
 * in another language (a swap to it is a load).
 * In the HTML and not in the stub's module, whose hash every page's would then depend on. `pages`: the listed pages'
 * finished HTML (null: not requested ahead).
 */
export function namedModules(pages: Array<string | null>): (html: string) => string {
  const own = pages.map((h) => (h === null ? [] : [...h.matchAll(/<(?:script(?=[^>]*\stype="module")[^>]*\ssrc|link(?=[^>]*\s(?:rel="modulepreload"|data-sn-shared))[^>]*\shref)="([^"]+)"/g)].map((m) => m[1]!).filter((u) => u.startsWith('/') && !u.startsWith('//'))));
  const lang = (h: string | null) => /<html\b[^>]*?\slang="([^"]*)"/i.exec(h ?? '')?.[1]?.toLowerCase();
  return (html) => {
    if (pages.length > NAMED_MAX) return html;
    const list = own.map((us, i) => (pages[i] !== null && lang(pages[i]!) !== lang(html) ? '!' : us.filter((u) => !html.includes(`"${u}"`)).join(',') || '-'));
    return list.every((x) => x === '-') ? html : html.replace('</head>', () => `  <meta name="sn-pages" content="${list.join(' ')}">\n</head>`);
  };
}
