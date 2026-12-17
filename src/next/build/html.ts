// A built page's HTML under the next back end (docs/proposals/next-backend.md §1.1, §2.2 as amended after S7): the
// page's first-render code runs synchronously at the END of <body>, before the first paint, either inline or as one
// classic blocking script preloaded from <head>. No blocking script goes into <head> but the inline early-request script
// (task 1.15, `withHead`). Pure string work, Node only.

/** How a page's first-render script is delivered (`sinter({ next: { render } })`). */
export type RenderMode = 'inline' | 'file';

/** What goes into one page: the script's code (inline) or its URL from the page (file). */
export type RenderScript = { inline: string } | { src: string };

/** The comment main's compiler leaves where its head scripts would go (`headMark`): the next back end writes none there. */
const HEAD_MARK = /<!--sn-head-[0-9a-f]+-->/g, HEAD_MARK_ONE = /<!--sn-head-[0-9a-f]+-->/;

const attr = (v: string) => v.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Code as the text of an inline `<script>`: `</script` and `<!--` cannot occur in it (the parser would end the element
 * or enter its escaped state). `<\/` and `<\!` mean the same inside a string, template, regular expression or comment,
 * where minified code can hold them (a template's HTML).
 */
export const inlineCode = (code: string): string => code.replace(/<(\/script|!--)/gi, (_, x: string) => `<\\${x}`);

/** Inserts `tag` before the last `</body>` (the end of the document when there is none). */
function atBodyEnd(html: string, tag: string): string {
  const at = html.lastIndexOf('</body>');
  return at < 0 ? `${html}${tag}\n` : `${html.slice(0, at)}${tag}\n${html.slice(at)}`;
}

/** Inserts `tag` after `<head>`'s start tag (before the body when there is none). */
function atHeadStart(html: string, tag: string): string {
  const m = /<head\b[^>]*>/i.exec(html);
  if (m) return html.slice(0, m.index + m[0].length) + tag + html.slice(m.index + m[0].length);
  const b = html.search(/<body\b/i);
  return b < 0 ? `${tag}\n${html}` : `${html.slice(0, b)}${tag}\n${html.slice(b)}`;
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

/** The inline early script's size above which the build warns (§3.1: 200 to 400 B is the aim; the caps fail above 800 B). */
export const EARLY_WARN = 600;

/**
 * The page with its head from gen/inline.ts: the inline early script (classic, inline: it runs as the parser reaches
 * it, before the stylesheets, which it does not wait for) and the preconnect and preload links, where main's compiler
 * left its head-script comment (after the leading `<meta>`s, before the first stylesheet or script); without one, after
 * `<head>`'s leading `<meta>`s.
 */
export function withHead(html: string, script: string | null, links: string[]): string {
  const tags = [...(script ? [`<script>${inlineCode(script)}</script>`] : []), ...links].join('');
  if (!tags) return html;
  const mark = html.search(HEAD_MARK_ONE);
  if (mark >= 0) return html.slice(0, mark) + tags + html.slice(mark);
  const head = /<head\b[^>]*>(?:\s*<meta\b[^>]*>)*/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + tags + html.slice(head.index + head[0].length);
  return atHeadEnd(html, tags);
}

/**
 * The page with its first-render script: inline, a `<script>` at the end of the body; file, a classic `<script src>`
 * there (blocking: it runs before the first paint, from the parsed body) and `<link rel="preload" as="script">` in the
 * head, so the request leaves with the stylesheets instead of when the parser reaches the end of the body. Main's
 * head-script comment is removed.
 *
 * `async` (`sinter({ firstPaint: false })`: the parsed HTML is a good first frame): the script does not wait for the
 * stylesheets. A blocking script after a stylesheet still loading holds the parser until it is in, then compiles and
 * mounts between the stylesheet and the first frame; an async one runs as soon as it can, on a cold load while the
 * stylesheets are still on their way (the main thread is idle then, and the page's requests leave earlier), else
 * possibly after a first frame of the static HTML. Inline: `<script type="module" async>` (an inline classic script
 * ignores `async`; the IIFE runs as a module alike); file: `<script async src>`.
 */
export function withRender(html: string, script: RenderScript | null, head: string | null = null, async = false): string {
  // the CSS branches' facts (gen/branches.ts): set on <html> before the body parses, where main's head scripts went (before
  // the stylesheets: an inline script after a stylesheet still loading would wait for it)
  let out = html, first = true;
  out = out.replace(HEAD_MARK, () => (head && first ? ((first = false), `<script>${inlineCode(head)}</script>`) : ''));
  if (head && first) out = atHeadStart(out, `<script>${inlineCode(head)}</script>`);
  if (!script) return out;
  if ('inline' in script) return atBodyEnd(out, `<script${async ? ' type="module" async' : ''}>${inlineCode(script.inline)}</script>`);
  out = atHeadEnd(out, `<link rel="preload" as="script" href="${attr(script.src)}">`);
  return atBodyEnd(out, `<script${async ? ' async' : ''} src="${attr(script.src)}"></script>`);
}

/**
 * A page with a draw script (CONTRACT.md "Draw pass"): the inline head script (`head`: none from a build, whose draw
 * script makes the early requests itself, "Draw pass" 12; a draw file from `SINTER_NEXT_DRAW=<dir>` keeps it), then the draw script where
 * main's head scripts went (before the stylesheets), `async`: requested first, it prepares while the stylesheets load
 * and draws once the document is parsed; and it does not hold the parser, so the stylesheets are requested at once (a
 * parser-blocking script there leaves them to the preload scanner, which a CSP `<meta>` stops: +130 ms on Caley,
 * +164..+192 on RealWorld, when the build still put its `<meta>` on draw pages; it no longer does, build/csp.ts). `blocking="render"` only with `block` (gen's `drawToken`: the first frame
 * depends on a stored token, so the HTML's static frame is right for no visitor: RealWorld's navbar and banner shift,
 * its editor shows before its sign-in redirect); otherwise the HTML is the page's static frame and paints without it
 * when the stylesheets come first (Caley's settings over HTTP/1.1: the draw script waits for a connection behind six of
 * them, FCP +96 ms with it; CONTRACT.md "Draw pass" 1). No render script in the body: the draw script requests it at
 * the first frame (`drawLoader`).
 *
 * `preload`: the first-render file's URL when the draw's first frame waits for data it cannot draw (a resource not
 * embedded): `<link rel="preload" as="script">` after the stylesheets, so it loads with them and the content does not
 * wait for a request made after the first paint (RealWorld's article: shown −157 ms). Not for a page the draw shows
 * whole: the preload slows the stylesheets and so its first paint (Caley's contacts: +72 ms FCP, `fetchpriority=low`
 * the same).
 */
/**
 * `headSrc` (gen's `headFile`): the page's head file, a classic `<script src>` the parser waits for, first (the CSS
 * branches' facts on `<html>`, the sign-in guard, the early requests: CONTRACT.md "Draw pass" 12), then `style` (the
 * CSS branches' rules, `<style>`), then the draw script, `async`: the HTML with its branches is a right first frame
 * for every visitor without it.
 */
export function withDraw(html: string, src: string, head: string | null = null, preload: string | null = null, block = false, headSrc: string | null = null, style: string | null = null, headKey?: number): string {
  const tag = `${head ? `<script>${inlineCode(head)}</script>` : ''}${headSrc ? `<script src="${attr(headSrc)}"${headKey != null ? ` data-sn-head="${headKey}"` : ''}></script>` : ''}${style ? `<style>${style.trim().replace(/<\//g, '<\\/')}</style>` : ''}<script async${block ? ' blocking="render"' : ''} src="${attr(src)}"></script>`;
  let first = true;
  let out = html.replace(HEAD_MARK, () => (first ? ((first = false), tag) : ''));
  if (first) out = withHead(out, null, [tag]);
  return preload ? atHeadEnd(out, `<link rel="preload" as="script" href="${attr(preload)}">`) : out;
}

/**
 * Whether a page's own CSP `<meta>` governs styles (`style-src`, `style-src-elem` or `default-src` without
 * `'unsafe-inline'`): its CSS branches' rules then go into its paint stylesheet (a file) instead of a `<style>`. (A
 * policy in a response header the build does not read: there the `<style>` is refused, every variant shows.)
 */
export function stylesInSheet(html: string): boolean {
  for (const m of html.matchAll(/<meta\s[^>]*http-equiv=["']?content-security-policy["']?[^>]*>/gi)) {
    const c = /\scontent=(?:"([^"]*)"|'([^']*)')/i.exec(m[0]);
    const pol = (c?.[1] ?? c?.[2] ?? '').replace(/&#39;|&apos;/g, "'");
    const dirs = new Map(pol.split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map((d) => [d[0]!.toLowerCase(), d.slice(1)]));
    const v = dirs.get('style-src-elem') ?? dirs.get('style-src') ?? dirs.get('default-src');
    if (v && !v.includes("'unsafe-inline'")) return true;
  }
  return false;
}
