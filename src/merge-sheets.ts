// Builds: the stylesheets a page links, joined into one or two files (docs/first-paint.md#a-pages-stylesheets-joined).
import { createHash } from 'node:crypto';
import { posix } from 'node:path';

/** what a bundle's file has that is read here: an asset's text, a chunk's code, imports and stylesheets */
export interface BundleFile { type: string; fileName: string; source?: string | Uint8Array; code?: string; imports?: string[]; dynamicImports?: string[]; viteMetadata?: { importedCss: Set<string> } }

interface Sheet { tag: string; at: number; name: string; alike: string; joins: boolean }

const text = (s: string | Uint8Array | undefined) => (typeof s == 'string' ? s : Buffer.from(s ?? '').toString('utf8'));
/** a rule that counts only at the start of a stylesheet */
const FIRST_ONLY = /@(?:import|charset|namespace)\b/i;

/** the stylesheets that chunks loaded on demand bring: Vite links them by URL as it loads the chunk, or finds them linked by the page */
function onDemand(bundle: Record<string, BundleFile>): Set<string> {
  const out = new Set<string>(), seen = new Set<string>(), todo = Object.values(bundle).flatMap((c) => c.dynamicImports ?? []);
  while (todo.length) {
    const f = todo.pop()!, c = bundle[f];
    if (seen.has(f) || c?.type !== 'chunk') continue;
    seen.add(f);
    for (const css of c.viteMetadata?.importedCss ?? []) out.add(css);
    todo.push(...(c.imports ?? []));
  }
  return out;
}

/** the longest start that at least three in four of these lists have (a page with styles of its own alone, a 404, does not count for the rest) */
function usual(lists: string[][]): string[] {
  let part: string[] = [], left = lists;
  while (lists.length > 1) {
    const at = part.length, next = new Map<string, string[][]>();
    for (const l of left) if (l[at]) next.set(l[at], [...(next.get(l[at]) ?? []), l]);
    const most = [...next].find(([, ls]) => ls.length >= lists.length * 0.75);
    if (!most) break;
    part = [...part, most[0]];
    left = most[1];
  }
  return part;
}

/**
 * A page's stylesheets, one after another, become one file per set: every one of them blocks the first paint, and over
 * HTTP/1.1 a browser asks for six files at once. In the order they were linked, so the cascade stays. The first and the last
 * ones, where nearly every page has the same (Vite links a page's own before or after them), are joined apart from the
 * page's others: their file stays in the cache from page to page. A stylesheet that a chunk loaded on demand brings
 * stays a file of its own, or that chunk would load it a second time.
 *
 * Joined are links side by side in the head that differ in nothing but the URL (`media`, a nonce), with no `<style>`
 * and no stylesheet of another origin between them. The files no page links any more are removed, unless `keep` (a manifest
 * names them) or something in the bundle does. `base`: the start of a page's asset URLs.
 */
export function mergeSheets(bundle: Record<string, BundleFile>, o: { base(page: string): string; emit(fileName: string, css: string): void; keep: boolean }): void {
  const lazy = onDemand(bundle);
  const pages = Object.values(bundle).filter((f) => f.type === 'asset' && /\.html?$/i.test(f.fileName)).map((page) => {
    const base = o.base(page.fileName), html = text(page.source), end = html.search(/<\/head\s*>/i), sheets: Sheet[] = [];
    // (whole elements and comments, so a link inside one is not taken for the page's)
    let joins = false;
    for (const m of html.slice(0, Math.max(end, 0)).matchAll(/<!--[\s\S]*?-->|<(noscript|template|style|script)\b[^>]*>[\s\S]*?<\/\1\s*>|<link\b[^>]*>/gi)) {
      const tag = m[0], href = /\shref="([^"]+)"/i.exec(tag)?.[1];
      if (/^<(style|noscript)/i.test(tag)) joins = false;
      if (!/^<link/i.test(tag) || !href || !/\srel="?stylesheet\b/i.test(tag)) continue;
      const name = href.startsWith(base) ? href.slice(base.length) : '', ours = bundle[name]?.type === 'asset';
      sheets.push({ tag, at: m.index, name: ours ? name : '', alike: tag.replace(href, ''), joins: joins && ours });
      joins = ours;
    }
    return { page, base, html, sheets };
  }).filter((p) => p.sheets.length);

  const names = pages.map((p) => p.sheets.map((x) => x.name)), first = usual(names), last = usual(names.map((n) => n.toReversed()));
  const joined = new Set<string>();
  for (const { page, base, html, sheets } of pages) {
    const has = (part: string[], own: string[]) => (part.every((n, i) => own[i] === n) ? part.length : 0);
    const own = sheets.map((x) => x.name), lead = has(first, own), tail = sheets.length - has(last, own.toReversed()), group = (i: number) => (i < lead ? 0 : i < tail ? 1 : 2);
    const runs: Sheet[][] = [];
    sheets.forEach((x, i) => {
      const run = runs.at(-1), y = run?.[0];
      if (x.joins && run && y && !lazy.has(x.name) && !lazy.has(y.name) && group(i) === group(i - 1) && y.alike === x.alike && posix.dirname(y.name) === posix.dirname(x.name) && !FIRST_ONLY.test(text(bundle[x.name]!.source))) run.push(x);
      else runs.push([x]);
    });
    let out = html;
    // (from the last, so the places before it stay)
    for (const run of runs.filter((r) => r.length > 1).reverse()) {
      const css = run.map((x) => text(bundle[x.name]!.source).trim()).join('\n');
      const fileName = posix.join(posix.dirname(run[0]!.name), `page-${createHash('sha256').update(css).digest('base64url').slice(0, 8)}.css`);
      if (!bundle[fileName]) o.emit(fileName, css);
      for (const x of run.toReversed()) {
        joined.add(x.name);
        const rest = out.slice(x.at + x.tag.length);
        out = x === run[0] ? out.slice(0, x.at) + x.tag.replace(base + x.name, () => base + fileName) + rest : out.slice(0, x.at).replace(/[ \t]*$/, '') + rest.replace(/^[ \t]*\n/, '');
      }
    }
    if (out !== html) page.source = out;
  }
  if (o.keep) return;
  for (const name of joined) {
    const file = posix.basename(name);
    if (!lazy.has(name) && !Object.values(bundle).some((f) => f.fileName !== name && (f.type === 'chunk' ? f.code ?? '' : /\.(html?|css|js|json|xml|txt)$/i.test(f.fileName) ? text(f.source) : '').includes(file))) delete bundle[name];
  }
}
