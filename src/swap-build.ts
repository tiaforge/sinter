// The build's list of the pages that swap (`sinter({ swap: true })`, docs/proposals/swap-navigation.md §1):
// each page's path patterns (as next-page data matches them) and the names of the elements it keeps. A link
// swaps only to a URL that matches a page of the list; any other URL is the browser's, requested once.
// Pages with `<html data-sn-swap="off">` are not in it.

import { posix } from 'node:path';

/** one page of the list: `m`, the paths it answers at; `k`, the names it keeps (`data-sn-permanent`); `o`: `data-sn-prefetch="off"` */
export interface SwapPage { m: string[]; k: string[]; o?: boolean }

/** the virtual module every page that swaps imports: the swap's stub with the list, as its default export (a feature) */
export function swapModule(pages: SwapPage[], ahead = true): string {
  return `import { swap } from '@tiaforge-ui/sinter/runtime/swap';\nexport default swap(${JSON.stringify(pages.map((p) => ({ m: p.m, ...(p.k.length ? { k: p.k } : {}), ...(p.o ? { o: 1 } : {}) })))}${ahead ? '' : ', 0'});\n`;
}

/**
 * The files the pages of a list need beside their HTML (`<link data-sn-pages>`, swap-run.ts `files`), so that a swap
 * requests them with the HTML and not once it has read it: `f`, the files, and `p`, each page's (indexes in `f`), in the
 * list's order. Read off the finished pages (`html`, by the page's place in the output): their module scripts, module
 * preloads, own copies and stylesheets; not those every page of the list has, which are loaded. Each URL is relative to
 * the list's own file, in `dir`, unless it is absolute. With pages in several languages, `l`: each page's (a swap shows no
 * page in another language, swap-run.ts `fixed`: it is loaded). Null when there is nothing to name.
 */
export function pageFiles(pages: Array<{ rel: string; html: string }>, dir: string): string | null {
  const own = pages.map(({ rel, html }) => {
    const head = html.replace(/<(noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ''), out = new Set<string>();
    for (const [tag] of head.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
      const at = (name: string) => { const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag); return m ? (m[1] ?? m[2] ?? m[3])!.replace(/&amp;/g, '&') : null; };
      const url = /^<script/i.test(tag) ? (at('type') === 'module' ? at('src') : null)
        : /^(modulepreload|stylesheet)$/i.test(at('rel') ?? '') || /\sdata-sn-shared\b/.test(tag) ? at('href') : null;
      // (another origin's script is not the app's: a swap runs it after the commit; a stylesheet not the build's, without
      // `crossorigin`, would not be the one preloaded)
      if (!url || (!/\scrossorigin\b/i.test(tag) && (at('rel') === 'stylesheet' || (/^<script/i.test(tag) && /^(https?:)?\/\//i.test(url))))) continue;
      out.add(/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(url) ? url : posix.relative(dir, posix.join(posix.dirname(rel), url)));
    }
    return out;
  });
  const all = [...(own[0] ?? [])].filter((f) => own.every((o) => o.has(f)));
  const f = [...new Set(own.flatMap((o) => [...o]))].filter((x) => !all.includes(x)).sort(), at = new Map(f.map((x, i) => [x, i]));
  const l = pages.map(({ html }) => { const m = /<html\b[^>]*?\slang\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(html); return (m ? m[1] ?? m[2] ?? m[3]! : '').toLowerCase(); });
  const many = new Set(l).size > 1;
  return f.length || many ? JSON.stringify({ f, p: own.map((o) => [...o].filter((x) => at.has(x)).map((x) => at.get(x)!)), ...(many ? { l } : {}) }) : null;
}
