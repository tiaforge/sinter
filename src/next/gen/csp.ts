// CSP for a built page's inline scripts (docs/proposals/next-backend.md §3.3): every inline script of the page (main's
// Speculation Rules, any the app wrote; sinter's own pages have none) gets a `sha256` source, so a policy without `'unsafe-inline'` allows them and
// nothing else. The outputs are built here from the pages' hashes; build/csp.ts writes them:
// - a CSP `<meta>` the page has: the hashes added to its `script-src` (`withMetaHashes`);
// - `.sinter/csp.json`, read by sinter-axum's and sinter-aspnetcore's CSP layers (`cspJson`);
// - the app's `_headers` (Netlify, Cloudflare Pages): each `Content-Security-Policy` it sets on a page gets that page's
//   hashes (`withHeadersHashes`); the build never writes a policy the app does not have;
// - a page whose scripts no policy governs (no CSP `<meta>`, no `_headers` policy with `script-src` or `default-src`):
//   a `<meta>` of its own, first in `<head>`, with `script-src 'self'`, the hashes and the origins of the external
//   scripts the page names, and nothing else (`withAutoMeta`, `autoPolicy`; only with `sinter({ csp: { script } })`).
// Pure string work, Node only (build time).
import { createHash } from 'node:crypto';

/** A page's CSP facts: its file in the build (`article.html`), the URLs it is served at, its inline scripts' hashes. */
export interface CspPage {
  /** the page's file in the build, from the output directory (`index.html`, `about/index.html`) */
  file: string;
  /** the paths it is served at (`/`, `/index.html`; `/article/:slug` from a `data-sn-path` rewrite) */
  urls: string[];
  /** its inline scripts' sources (`sha256-…`), in the order of the page; no repeats */
  hashes: string[];
}

/** `sha256-<base64>` of an inline script's text, as the browser hashes it (the element's text, UTF-8). */
export function scriptHash(text: string): string {
  return `sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}`;
}

/** A `<script>`'s type whose inline text a CSP's `script-src` governs (JSON and other data blocks are not run). */
const RUN = /^(|text\/javascript|application\/javascript|module|speculationrules|importmap)$/i;

/** The texts of the page's inline scripts that a CSP governs, in document order (comments skipped). */
export function inlineScripts(html: string): string[] {
  const out: string[] = [];
  const re = /<!--[\s\S]*?-->|<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  for (let m; (m = re.exec(html));) {
    if (m[1] === undefined) continue;
    const attrs = m[1];
    if (/\ssrc\s*=/i.test(' ' + attrs)) continue;
    const type = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    if (!RUN.test((type ? type[1] ?? type[2] ?? type[3] ?? '' : '').trim())) continue;
    out.push(m[2]!);
  }
  return out;
}

/** The hashes of the page's inline scripts, each once, in the order of the page. */
export function pageHashes(html: string): string[] {
  return [...new Set(inlineScripts(html).map(scriptHash))];
}

/** A source that makes `'unsafe-inline'` ignored (CSP 2+): a hash, a nonce, `'strict-dynamic'`. */
const OVERRIDES = /^'(?:sha(?:256|384|512)-|nonce-|strict-dynamic')/i;

/**
 * `policy` with `hashes` allowed in each directive that governs inline scripts (`script-src-elem`, `script-src`; with
 * neither, a `script-src` copied from `default-src`). A directive that allows every inline script already
 * (`'unsafe-inline'` with no hash, nonce or `'strict-dynamic'`) is left as it is: a hash would turn that off for the
 * app's inline event handlers. A policy that governs no script (no such directive) is returned unchanged.
 * `kept` is told of a directive left with `'unsafe-inline'`.
 */
export function withHashes(policy: string, hashes: readonly string[], kept?: (directive: string) => void): string {
  if (!hashes.length) return policy;
  const dirs = policy.split(';').map((d) => d.trim()).filter(Boolean).map((d) => d.split(/\s+/));
  const name = (d: string[]) => d[0]!.toLowerCase();
  const tokens = hashes.map((h) => `'${h}'`);
  let targets = dirs.filter((d) => name(d) === 'script-src-elem' || name(d) === 'script-src');
  if (!targets.length) {
    const fallback = dirs.find((d) => name(d) === 'default-src');
    if (!fallback) return policy;
    const copy = ['script-src', ...fallback.slice(1)];
    dirs.push(copy);
    targets = [copy];
  }
  for (const d of targets) {
    const sources = d.slice(1);
    if (sources.some((s) => s.toLowerCase() === "'unsafe-inline'") && !sources.some((s) => OVERRIDES.test(s))) { kept?.(d[0]!); continue; }
    // `'none'` allows nothing and cannot stand beside a source: the hashes take its place
    const keep = sources.filter((s) => s.toLowerCase() !== "'none'");
    d.splice(1, d.length - 1, ...keep, ...tokens.filter((t) => !keep.includes(t)));
  }
  return dirs.map((d) => d.join(' ')).join('; ');
}

const CSP_META = /\bhttp-equiv\s*=\s*["']?content-security-policy["'\s>/]/i;

/** Whether the page declares its CSP in a `<meta http-equiv="Content-Security-Policy">`. */
export function hasCspMeta(html: string): boolean {
  return (html.match(/<meta\b[^>]*>/gi) ?? []).some((tag) => CSP_META.test(tag));
}

const unescapeAttr = (v: string) => v.replace(/&(?:#(\d+)|#x([\da-f]+)|(quot|apos|amp|lt|gt));/gi, (_, d?: string, x?: string, n?: string) =>
  d ? String.fromCodePoint(+d) : x ? String.fromCodePoint(parseInt(x, 16)) : ({ quot: '"', apos: "'", amp: '&', lt: '<', gt: '>' } as Record<string, string>)[n!.toLowerCase()]!);

/** The page with `hashes` added to each CSP `<meta>`'s policy (`withHashes`); a page without one is unchanged. */
export function withMetaHashes(html: string, hashes: readonly string[], kept?: (directive: string) => void): string {
  if (!hashes.length) return html;
  return html.replace(/<meta\b[^>]*>/gi, (tag) => {
    if (!CSP_META.test(tag)) return tag;
    return tag.replace(/(\scontent\s*=\s*)(?:"([^"]*)"|'([^']*)')/i, (_, a: string, dq?: string, sq?: string) => {
      const policy = withHashes(unescapeAttr(dq ?? sq ?? ''), hashes, kept).replace(/&/g, '&amp;');
      return dq !== undefined ? `${a}"${policy.replace(/"/g, '&quot;')}"` : `${a}'${policy.replace(/'/g, '&#39;')}'`;
    });
  });
}

/** Whether `policy` governs scripts: it has `script-src`, `script-src-elem` or `default-src` (the others' fallback). */
export function governsScripts(policy: string): boolean {
  return policy.split(';').some((d) => /^(?:script-src(?:-elem)?|default-src)$/i.test(d.trim().split(/\s+/)[0] ?? ''));
}

/**
 * Whether `policy` refuses a `<style>` element: its `style-src-elem`, else `style-src`, else `default-src` has no
 * `'unsafe-inline'` (or one a hash or nonce turns off).
 */
export function refusesInlineStyle(policy: string): boolean {
  const dirs = new Map(policy.split(';').map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map((d) => [d[0]!.toLowerCase(), d.slice(1)]));
  const v = dirs.get('style-src-elem') ?? dirs.get('style-src') ?? dirs.get('default-src');
  return !!v && !(v.some((x) => x.toLowerCase() == "'unsafe-inline'") && !v.some((x) => /^'(?:sha(?:256|384|512)-|nonce-)/i.test(x)));
}

/** The policies of the page's CSP `<meta>`s, as written (entities decoded). */
export function metaPolicies(html: string): string[] {
  return (html.match(/<meta\b[^>]*>/gi) ?? []).filter((tag) => CSP_META.test(tag)).map((tag) => {
    const m = /\scontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    return m ? unescapeAttr(m[1] ?? m[2] ?? '') : '';
  });
}

/** Each element's tag name and attributes, in document order (comments, and the text of scripts and styles, skipped). */
function* tags(html: string): Generator<{ name: string; attrs: Map<string, string> }> {
  const re = /<!--[\s\S]*?-->|<(script|style|textarea|title)\b((?:[^>"']|"[^"]*"|'[^']*')*)>[\s\S]*?<\/\1\s*>|<([a-z][\w-]*)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  for (let m; (m = re.exec(html));) {
    const name = m[1] ?? m[3];
    if (!name) continue;
    const attrs = new Map<string, string>();
    for (const a of (m[2] ?? m[4] ?? '').matchAll(/([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
      const k = a[1]!.toLowerCase();
      if (!attrs.has(k)) attrs.set(k, unescapeAttr(a[2] ?? a[3] ?? a[4] ?? ''));
    }
    yield { name: name.toLowerCase(), attrs };
  }
}

/**
 * The origins of the scripts the page loads from another site, as CSP sources (`https://cdn.example`; `cdn.example` for
 * a protocol-relative URL): each `<script src>`, `<link rel=modulepreload>`, `<link rel=preload as=script>` and
 * `data-sn-preload`'s inert `<link data-sn-late>` with an absolute URL. A relative URL is the page's own origin: `'self'`.
 */
export function scriptOrigins(html: string): string[] {
  const out = new Set<string>();
  for (const { name, attrs } of tags(html)) {
    let url: string | undefined;
    if (name === 'script') url = attrs.get('src');
    else if (name === 'link') {
      const rel = (attrs.get('rel') ?? '').toLowerCase().split(/\s+/);
      if (rel.includes('modulepreload') || (rel.includes('preload') && (attrs.get('as') ?? '').toLowerCase() === 'script') || attrs.has('data-sn-late')) url = attrs.get('href');
    }
    const u = url?.trim();
    if (!u) continue;
    const m = /^(?:(https?):)?\/\/([^/?#\s]+)/i.exec(u);
    if (m) out.add(m[1] ? `${m[1].toLowerCase()}://${m[2]!.toLowerCase()}` : m[2]!.toLowerCase());
  }
  return [...out];
}

/**
 * Where the page runs code a hash cannot allow: an inline event handler attribute (`onclick`) or a `javascript:` URL.
 * The first one found (`<button onclick>`), or null.
 */
export function inlineHandler(html: string): string | null {
  for (const { name, attrs } of tags(html)) {
    for (const [k, v] of attrs) {
      if (/^on[a-z]+$/.test(k)) return `<${name} ${k}>`;
      if (/^(?:href|src|action|formaction|xlink:href)$/.test(k) && /^\s*javascript:/i.test(v)) return `<${name} ${k}="javascript:…">`;
    }
  }
  return null;
}

/**
 * The policy of the `<meta>` the build adds to a page no policy governs the scripts of: `script-src 'self'`, the inline
 * scripts' hashes, the origins of its external scripts, and the app's own sources (`csp: { script }`). Nothing else:
 * styles, images, fonts and requests stay unrestricted.
 */
export function autoPolicy(hashes: readonly string[], origins: readonly string[], extra: readonly string[] = []): string {
  return `script-src ${[...new Set(["'self'", ...hashes.map((h) => `'${h}'`), ...origins, ...extra])].join(' ')}`;
}

/**
 * The page with a CSP `<meta>` of `policy` first in its `<head>`, before every script it governs (after a
 * `<meta charset>` that comes first, which must stay within the first 1024 bytes).
 */
export function withAutoMeta(html: string, policy: string): string {
  const tag = `<meta http-equiv="Content-Security-Policy" content="${policy.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">`;
  const head = /<head\b(?:[^>"']|"[^"]*"|'[^']*')*>/i.exec(html);
  let at: number;
  if (head) {
    at = head.index + head[0].length;
    const charset = /^\s*<meta\b[^>]*\bcharset\s*=[^>]*>/i.exec(html.slice(at));
    if (charset) at += charset[0].length;
  } else {
    // no <head> tag: before the first element the parser puts in the implied head (after <!doctype> and <html>)
    const lead = /^(?:\s|<!--[\s\S]*?-->|<!doctype\b[^>]*>|<html\b(?:[^>"']|"[^"]*"|'[^']*')*>)*/i.exec(html)!;
    at = lead[0].length;
  }
  return html.slice(0, at) + tag + html.slice(at);
}

/**
 * A `_headers` URL pattern (Netlify, Cloudflare Pages: `*` any run of characters, `:name` one segment, an absolute URL's
 * host ignored) as a test of a path; a page's own `:name` segments stand for any value.
 */
function headerPattern(pattern: string): (path: string) => boolean {
  const path = pattern.replace(/^[a-z][\w+.-]*:\/\/[^/]*/i, '') || '/';
  const re = new RegExp(`^${path.split(/(\*|:[A-Za-z_]\w*)/).map((p, i) => (i % 2 ? (p === '*' ? '.*' : '[^/]+') : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('')}$`);
  return (url) => re.test(url.replace(/:[A-Za-z_]\w*/g, 'x').replace(/\*/g, 'x'));
}

/**
 * The app's `_headers` with each `Content-Security-Policy` (and `-Report-Only`) line given the hashes of the pages its
 * block's pattern matches (`withHashes`): a block that matches several pages gets each one's (one policy per URL: a
 * second line for the same header would be a second policy, which hosts join to the first). Every other line is kept
 * as written; null when no line sets a policy on a page.
 */
export function withHeadersHashes(own: string, pages: readonly CspPage[], kept?: (directive: string) => void): string | null {
  let matched: string[] = [], changed = false;
  const lines = own.split(/\r?\n/).map((line) => {
    if (!line.trim() || /^\s*#/.test(line)) return line;
    if (!/^\s/.test(line)) {
      const test = headerPattern(line.trim().split(/\s+/)[0]!);
      matched = [...new Set(pages.filter((p) => p.urls.some(test)).flatMap((p) => p.hashes))];
      return line;
    }
    const m = /^(\s+content-security-policy(?:-report-only)?\s*:\s*)(.*)$/i.exec(line);
    if (!m || !matched.length) return line;
    changed = true;
    return m[1] + withHashes(m[2]!.trim(), matched, kept);
  });
  return changed ? lines.join('\n') : null;
}

/**
 * Whether the app's `_headers` sets a policy that governs scripts (`governsScripts`, or `test`; a `-Report-Only` one
 * enforces nothing) on one of `urls`.
 */
export function headersCover(own: string, urls: readonly string[], test: (policy: string) => boolean = governsScripts): boolean {
  let matched = false;
  for (const line of own.split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    if (!/^\s/.test(line)) { matched = urls.some(headerPattern(line.trim().split(/\s+/)[0]!)); continue; }
    const m = /^\s+content-security-policy\s*:\s*(.*)$/i.exec(line);
    if (m && matched && test(m[1]!)) return true;
  }
  return false;
}

/** Every page's hashes, each once (what a server sends for a URL it cannot place). */
export const allHashes = (pages: readonly CspPage[]): string[] => [...new Set(pages.flatMap((p) => p.hashes))];

/** `.sinter/csp.json`: the hashes by page file, the URLs each is served at, and all of them for any other HTML. */
export function cspJson(pages: readonly CspPage[]): string {
  const by: Record<string, { urls: string[]; script: string[] }> = {};
  for (const p of [...pages].sort((a, b) => (a.file < b.file ? -1 : 1))) by[p.file] = { urls: p.urls, script: p.hashes };
  return JSON.stringify({ version: 1, script: allHashes(pages), pages: by }, null, 2) + '\n';
}

/**
 * The paths a page's file is served at under `base` (`/`): the file's own, and where a host serves it without a rule
 * (`/login` for login.html, `/docs/` and `/docs` for docs/index.html); `rewrites` adds the `_redirects` rules (200)
 * whose target is one of them (`/article/:slug` for article.html's `/article`).
 */
export function pageUrls(file: string, base: string, rewrites: ReadonlyArray<{ from: string; to: string }> = []): string[] {
  const b = base.endsWith('/') ? base : base + '/';
  const own = b + file, index = /(^|\/)index\.html?$/.exec(file);
  const urls = new Set([own]);
  if (index) { const dir = b + file.slice(0, index.index + index[1]!.length); urls.add(dir); if (dir.length > 1) urls.add(dir.replace(/\/$/, '')); }
  else urls.add(own.replace(/\.html?$/, ''));
  const bare = (u: string) => (u.length > 1 ? u.replace(/\/$/, '') : u);
  for (const r of rewrites) if ([...urls].some((u) => bare(u) === bare(r.to))) urls.add(r.from);
  return [...urls];
}

/** A `_redirects` file's rewrites (status 200, a path target), as `pageUrls` reads them. */
export function rewritesOf(redirects: string): Array<{ from: string; to: string }> {
  const out: Array<{ from: string; to: string }> = [];
  for (const line of redirects.split(/\r?\n/)) {
    const [from, to, status] = line.replace(/#.*/, '').trim().split(/\s+/);
    if (from && to?.startsWith('/') && (status ?? '').replace(/!$/, '') === '200') out.push({ from, to: to.split(/[?#]/)[0]! });
  }
  return out;
}
