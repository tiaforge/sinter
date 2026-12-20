// A built page's HTML under the next back end (docs/proposals/next-backend.md §1.1, §2.2 as amended after the draw-pass
// decisions; CONTRACT.md "Draw pass" 12): no inline script. Where main's compiler left its head-script comment: the
// build's head file (parser-blocking, the page's code picked by `data-sn-head`), the CSS branches' rules, then the
// page's draw file (async); a page without a draw module gets its first-render file as an async script at the end of
// <body>. Pure string work, Node only.
import { metaPolicies, refusesInlineStyle } from '../gen/csp.js';

/** The comment main's compiler leaves where its head scripts would go (`headMark`): the next back end writes none there. */
const HEAD_MARK = /<!--sn-head-[0-9a-f]+-->/g, HEAD_MARK_ONE = /<!--sn-head-[0-9a-f]+-->/;

const attr = (v: string) => v.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);

/** Inserts `tag` before the last `</body>` (the end of the document when there is none). */
function atBodyEnd(html: string, tag: string): string {
  const at = html.lastIndexOf('</body>');
  return at < 0 ? `${html}${tag}\n` : `${html.slice(0, at)}${tag}\n${html.slice(at)}`;
}

/** Inserts `tag` before `</head>` (after the stylesheets Vite wrote), or before the body when the head is implied. */
function atHeadEnd(html: string, tag: string): string {
  const at = html.indexOf('</head>');
  if (at >= 0) return `${html.slice(0, at)}  ${tag}\n${html.slice(at)}`;
  const b = html.search(/<body\b/i);
  return b < 0 ? `${tag}\n${html}` : `${html.slice(0, b)}${tag}\n${html.slice(b)}`;
}

/**
 * The module script (and the modulepreload links) Vite wrote for `src`, removed: the page's Vite entry when its chunk
 * has no code (it only imported the page's stylesheets, which stay linked).
 */
export function withoutModule(html: string, src: string): string {
  const esc = src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return html
    .replace(new RegExp(`[ \\t]*<script type="module"[^>]*\\ssrc="${esc}"[^>]*></script>[ \\t]*\\n?`), '')
    .replace(new RegExp(`[ \\t]*<link rel="modulepreload"[^>]*\\shref="${esc}"[^>]*>[ \\t]*\\n?`), '');
}

/**
 * The page with its early links from gen/inline.ts (the preconnect and preload links) where main's compiler left its
 * head-script comment (after the leading `<meta>`s, before the first stylesheet or script); without one, after
 * `<head>`'s leading `<meta>`s.
 */
export function withHead(html: string, links: string[]): string {
  const tags = links.join('');
  if (!tags) return html;
  const mark = html.search(HEAD_MARK_ONE);
  if (mark >= 0) return html.slice(0, mark) + tags + html.slice(mark);
  const head = /<head\b[^>]*>(?:\s*<meta\b[^>]*>)*/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + tags + html.slice(head.index + head[0].length);
  return atHeadEnd(html, tags);
}

/** A page's scripts (URLs from the page). */
export interface PageTags {
  /** the build's head file and the page's index in it (`data-sn-head`) */
  head?: { src: string; key: number } | null;
  /** the CSS branches' rules (`<style>`) */
  style?: string | null;

  /** the page's draw file */
  draw?: string | null;
  /** with `draw`: the first-render file, preloaded with the stylesheets when the first frame waits for data */
  preload?: string | null;
  /**
   * with `draw` and `first`, not `preload`: the first-render file requested beside the draw script (a low-priority
   * preload where the page's templates begin), for a first frame that waits for data the HTML requests
   */
  beside?: boolean;
  /** without `draw`: the first-render file, `<script async src>` at the end of the body (preloaded where the page's templates begin) */
  render?: string | null;
  /** with `draw`: the first-render file, a `<template id="sn-f">` script the draw script clones (no script URL from a string: Trusted Types) */
  first?: string | null;
  /** the rest file, a `<template id="sn-r">` script rt/split.ts clones */
  rest?: string | null;
  /**
   * swaps on: the build's nav file (rt/swap.ts), a `<template id="sn-n">` script the rest module clones; a page without a
   * draw module also gets its first-render file as `<template id="sn-f">`, which a swap to it clones
   */
  nav?: string | null;
  /**
   * swaps on, an absolute base: the first-render and rest files of the swap list's pages (URL, low priority), as
   * `<template id="sn-s">` scripts in the head, which a swap keeps: the scripts it runs come from this page's parser,
   * not from the next page's HTML that XMLHttpRequest parsed (Gecko marks those started: a clone never runs)
   */
  lib?: Array<[string, boolean]> | null;
}

/**
 * The page with its scripts (CONTRACT.md "Draw pass"). Where main's head scripts went (before the stylesheets): the
 * head file, a classic `<script src>` the parser waits for (the CSS branches' facts on `<html>`, the sign-in guard, the
 * early requests: "Draw pass" 12; cached across pages, one file for the build), then `style`, then the draw script,
 * `async`: requested first, it prepares while the stylesheets load and draws once the document is parsed; it does not
 * hold the parser, and the HTML with its branches is a right first frame for every visitor without it (no
 * `blocking="render"`). No script in the body: the draw script requests the first-render file once the document is parsed
 * (plugin.ts `drawLoader`). `preload`: the first-render file when the draw's first frame waits for data it cannot draw,
 * `<link rel="preload" as="script">` after the stylesheets (RealWorld's article: shown −157 ms); not for a page the draw
 * shows whole (it slows the stylesheets: Caley's contacts +72 ms FCP). `beside`: the first frame waits only for data the
 * HTML requests (`<link rel="preload" as="fetch">`), which the first-render file renders: a low-priority preload where the
 * page's templates begin requests it beside the draw (RealWorld's home: 98% text −121 ms; on Caley's contacts, which
 * the draw shows whole, the same preload cost +48 ms FCP, so not there; CONTRACT.md "Draw pass" 7).
 *
 * A page without a draw module (one whose draw would show none of its content, CONTRACT.md "Draw pass" 14, or one the
 * draw emitter does not cover): its first-render file
 * `render` as `<script async src>` at the end of the body (it may run before the stylesheets are in, or after a first
 * frame of the HTML; its early requests left from the head file). A CSP `<meta>` is never added here (build/csp.ts):
 * in Chrome it stops the preload scanner, so the stylesheets behind the parser-blocking head file would wait for it.
 */
export function withScripts(html: string, t: PageTags | null): string {
  if (!t) return html.replace(HEAD_MARK, '');
  const tag = `${t.head ? `<script src="${attr(t.head.src)}" data-sn-head="${t.head.key}"></script>` : ''}${t.style ? `<style>${t.style.trim().replace(/<\//g, '<\\/')}</style>` : ''}${t.draw ? `<script async src="${attr(t.draw)}"></script>` : ''}`;
  let first = true;
  let out = html.replace(HEAD_MARK, () => (first ? ((first = false), tag) : ''));
  if (first && tag) out = withHead(out, [tag]);
  if (t.draw && t.preload) out = atHeadEnd(out, `<link rel="preload" as="script" href="${attr(t.preload)}">`);
  // the scripts the page's code loads: in `<template>`s, cloned in (`document.importNode`; scripts the parser makes in a
  // template run once a clone is inserted, and no preload scanner requests them), no script URL from a string (Trusted
  // Types, docs/security.md): the first-render file the draw script inserts (`sn-f`), the rest file split.ts inserts
  // (`sn-r`: before a first-render script in the body, which may run before the parser is past it)
  if (t.draw && t.first) out = atBodyEnd(out, `<template id="sn-f"><script async src="${attr(t.first)}"></script></template>`);
  if (t.draw && t.first && t.beside && !t.preload) out = lowPreload(out, t.first, true);
  if (t.rest) out = atBodyEnd(out, `<template id="sn-r"><script async fetchpriority="low" src="${attr(t.rest)}"></script></template>`);
  if (t.nav) out = atBodyEnd(out, `<template id="sn-n"><script async fetchpriority="low" src="${attr(t.nav)}"></script></template>${!t.draw && t.render ? `<template id="sn-f"><script async src="${attr(t.render)}"></script></template>` : ''}`);
  if (t.lib?.length) out = atHeadEnd(out, `<template id="sn-s">${t.lib.map(([u, low]) => `<script async${low ? ' fetchpriority="low"' : ''} src="${attr(u)}"></script>`).join('')}</template>`);
  if (!t.draw && t.render) out = withRender(out, t.render);
  return out;
}

/**
 * The first-render script of a page without a draw module: `<script async src>` at the end of the body, after the
 * page's templates (its clones look them up by id, so it must not run before the parser is past them). The templates
 * can be many kilobytes (Caley's mail: 57 kB, 7 kB gzip), so a `<link rel="preload" as="script">` where they begin
 * has the file requested where it was before they moved into the HTML (Caley's mail: LCP +72 ms without it);
 * `fetchpriority="low"` as the async script's own request.
 */
function withRender(html: string, src: string): string {
  return atBodyEnd(lowPreload(html, src, false), `<script async src="${attr(src)}"></script>`);
}

/** A low-priority `<link rel="preload" as="script">` of `src` where the page's templates begin (else, `sn-f`: before that template). */
function lowPreload(html: string, src: string, snF: boolean): string {
  const link = `<link rel="preload" as="script" fetchpriority="low" href="${attr(src)}">`;
  let at = html.indexOf('<template id="sn-t-');
  if (at < 0 && snF) at = html.indexOf('<template id="sn-f">');
  return at >= 0 ? `${html.slice(0, at)}${link}${html.slice(at)}` : html;
}

/**
 * Whether a page's own CSP `<meta>` refuses a `<style>` (`style-src`, `style-src-elem` or `default-src` without
 * `'unsafe-inline'`): its CSS branches' rules then go into a stylesheet file instead (the paint stylesheet when the
 * compile sees it; else plugin.ts `sheets`, which reads `_headers` too).
 */
export function stylesInSheet(html: string): boolean {
  return metaPolicies(html).some(refusesInlineStyle);
}
