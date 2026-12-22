// `sinter({ firstPaint: { inline: true } })`, builds (docs/first-paint.md#inlined): what a page's first paint waits for
// (its stylesheets, the head scripts) and its draw, written into the HTML in place of the files' tags, so the first paint
// and the page's requests need the HTML alone and not a second round trip. The last step over the finished HTML: every
// step before it, and a swap (which takes the page as it was before, swap-run.ts), sees the files' tags.

import { posix } from 'node:path';
import { gzipSync } from 'node:zlib';
import { hasCspMeta } from './prefetch-build.js';

/** the most a page takes in, gzipped: beyond it a page is mostly stylesheet, and its files are better cached */
export const INLINE_MAX = 32 * 1024;

export interface InlinePage {
  /** the build's base, absolute (`/`, `/app/`, a CDN's URL) */
  base: string;
  /** the head scripts, in the order they run (files of the build) */
  scripts: string[];
  /** the draw file, when the page always has data to draw; its imports are relative to its own folder */
  draw?: string;
  /** the modules the draw takes from packages: asked for first */
  taken: string[];
  /** a file of the build as text, null when there is none */
  read(file: string): string | null;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const attrOf = (tag: string, name: string) => { const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag); return m ? (m[1] ?? m[2] ?? m[3])! : null; };
/** a tag's attributes that its inline form keeps */
const keep = (tag: string, names: string[]) => names.map((n) => { const v = attrOf(tag, n); return v === null ? '' : ` ${n}="${v.replace(/"/g, '&quot;')}"`; }).join('');

/**
 * Script code inside `<script>`: nothing in it ends the element, or starts the comment state in which `</script>` would
 * not. Both sequences only stand in strings, templates and regular expressions of minified code, where the escapes mean the same
 */
export const scriptText = (code: string) => code.trim().replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '\\x3C!--');

/** A stylesheet's text inside `<style>`, in the page: the URLs it has relative to its own folder, from the page instead. */
export function styleText(css: string, file: string, base: string): string {
  const dir = posix.dirname(file);
  const at = (u: string) => (/^([a-z][\w+.-]*:|\/|#)/i.test(u) || !u ? u : base + posix.join(dir, u));
  return css.trim()
    .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")\s]+))\s*\)/gi, (m, d?: string, s?: string, b?: string) => { const u = d ?? s ?? b!, to = at(u); return to === u ? m : `url("${to}")`; })
    .replace(/(@import\s+)(["'])([^"']+)\2/gi, (_, a: string, q: string, u: string) => a + q + at(u) + q)
    .replace(/<\/(style)/gi, '<\\/$1');
}

/**
 * The page with its first paint's files inlined, or why it keeps them (`why`): all of them or none, since one file left
 * is the same round trip, and the page's requests would then share the connection with it.
 */
export function inlinePage(html: string, p: InlinePage): { html: string; gzip: number } | { why: string } {
  if (hasCspMeta(html)) return { why: 'it has a Content Security Policy in a `<meta>`' };
  const end = html.search(/<\/head\s*>/i);
  if (end < 0) return { why: 'it has no head' };
  let head = html.slice(0, end), rest = html.slice(end), why = '';
  const file = (url: string | null) => (url !== null && url.startsWith(p.base) ? url.slice(p.base.length).replace(/&amp;/g, '&') : null);
  // (not in a `<noscript>` or a `<template>`: the fonts' sheet, the draw's tag)
  const part = /<(noscript|template|style|script)\b[^>]*>[\s\S]*?<\/\1\s*>|<link\b[^>]*>/gi;
  head = head.replace(part, (tag, el: string | undefined) => {
    if (el && el.toLowerCase() !== 'script') return tag;
    if (el) {
      const src = attrOf(tag.slice(0, tag.indexOf('>') + 1), 'src'), f = file(src);
      if (src === null || /\s(async|defer)\b|\stype\s*=\s*["']?module/i.test(tag.slice(0, tag.indexOf('>')))) return tag;
      const code = f !== null && p.scripts.includes(f) ? p.read(f) : null;
      if (code === null) { why ||= `its head loads ${src}`; return tag; }
      return `<script${keep(tag, ['nonce'])}>${scriptText(code)}</script>`;
    }
    if (!/(^|\s)stylesheet(\s|$)/i.test(attrOf(tag, 'rel') ?? '')) return tag;
    const href = attrOf(tag, 'href'), f = file(href), css = f !== null && f.endsWith('.css') && !/(^|\s)alternate(\s|$)/i.test(attrOf(tag, 'rel')!) ? p.read(f) : null;
    if (css === null) { why ||= `it links ${href}`; return tag; }
    // (`data-sn-href`: the stylesheet it is, for a swap)
    return `<style data-sn-href="${href}"${keep(tag, ['media', 'nonce'])}>${styleText(css, f!, p.base)}</style>`;
  });
  if (why) return { why };
  const drawn = p.draw !== undefined ? p.read(p.draw) : null;
  let drawing = false;
  if (drawn !== null) {
    // the draw at the end of the body: it draws once the page is parsed. Its packages' chunks, by a URL from the page
    const tag = new RegExp(`[ \\t]*<template data-sn-draw><script\\b[^>]*\\ssrc="${esc(p.base + p.draw!)}"[^>]*></script></template>\\n?`).exec(head)?.[0];
    const at = rest.toLowerCase().lastIndexOf('</body');
    if (tag && at >= 0) {
      const dir = posix.dirname(p.draw!);
      const code = drawn.replace(/\bimport\((["'`])(\.[^"'`]*)\1\)/g, (_, q: string, u: string) => `import(${q}${p.base}${posix.join(dir, u)}${q})`);
      head = head.replace(tag, '');
      drawing = true;
      rest = `${rest.slice(0, at)}<script${keep(tag, ['nonce'])}>${scriptText(code)}</script>${rest.slice(at)}`;
    }
  }
  // Nothing in the page blocks rendering any more, so the browser holds no low-priority file back behind it
  const take = (re: RegExp) => { const links: string[] = []; head = head.replace(re, (_, tag: string) => { links.push(tag); return ''; }); return links.join(''); };
  let first = '';
  for (const f of p.taken) first += take(new RegExp(`[ \\t]*(<link\\b[^>]*\\srel="modulepreload"[^>]*\\shref="${esc(p.base + f)}"[^>]*>)\\n?`));
  const low = /[ \t]*(<link rel="modulepreload"[^>]*\sfetchpriority="low"[^>]*>)\n?/g;
  if (first) {
    // The packages the draw waits for (an article's markdown parser) are asked for from the first bytes of the page. What
    // the page module imports is not asked for beside them: the draw asks for it once the page's data is there (early.ts
    // `draw`), and by the time it arrives the packages have. Without a draw, the page module does. As a script, not a
    // module: Chrome compiles a module preload that is added to the page at once, on the main thread, where the module
    // the page asks for itself is compiled off it (25 ms of a repeat visit, on a CPU slowed 4x)
    const later = take(low).replace(/ rel="modulepreload"/g, ' rel="preload" as="script"');
    if (later && drawing) head += `<template data-sn-later>${later}</template>`;
  }
  // a page that draws nothing has no data its scripts could delay: they are asked for from the first bytes
  else if (!drawing) first = take(/[ \t]*(<script type="module"[^>]*\sfetchpriority="low"[^>]*\ssrc="[^"]*"[^>]*><\/script>)\n?/g) + take(low);
  if (first) head = /<meta\b[^>]*\scharset\b[^>]*>/i.test(head) ? head.replace(/<meta\b[^>]*\scharset\b[^>]*>/i, (m) => m + first) : head.replace(/<head\b[^>]*>/i, (m) => m + first);
  const out = head + rest, gzip = gzipSync(out).length - gzipSync(html).length;
  return gzip > INLINE_MAX ? { why: `they are ${Math.round(gzip / 1000)} kB gzip, over ${Math.round(INLINE_MAX / 1000)}` } : { html: out, gzip };
}
