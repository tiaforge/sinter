// Vite's HTML step (`vite:build-html`) parses every page to find what it bundles or rewrites, and for a page with
// none of it writes the page as it came in. A built page that needs none of it can skip the parse (vite.ts: the page
// is stored before the step and put back in it, `SN_HTML_SKIP`); this says which pages those are. It errs on the side
// of the step: a page with anything the step reads or rewrites, or anything this does not recognise, goes through it.
//
// What the step does to a page (Vite 8, `buildHtmlPlugin`, and the hooks it runs), each one checked here:
// - `%NAME%` replaced by an env value (`htmlEnvHook`): no `%…%` at all;
// - its placeholders replaced (`__VITE_ASSET__`, `__VITE_PUBLIC_ASSET__`, `__VITE_INLINE_CSS__`): no `__VITE_`;
// - `vite-ignore` attributes removed: none;
// - module scripts bundled and replaced by the chunk's tags, classic scripts' `src` from the public directory, their
//   `import()`s resolved, an import map moved: no `<script>` but the Speculation Rules without `import`;
// - `<style>` and `style` attributes with `url()`/`image-set()` moved into the bundle's CSS: no `<style`, no `url(` or
//   `image-set(` anywhere;
// - asset URLs of `audio`, `embed`, `img`, `image`, `input`, `object`, `source`, `track`, `use`, `video` (src, srcset,
//   href, data, poster): none that names a file, so none at all or of another origin, and no srcset (rewritten as read);
// - `<link href>` (a stylesheet into the bundle, icons and the like hashed or from the public directory) and
//   `imagesrcset`: only links to another origin (`https://…`, `//…`) or `data:`/`#`, no `imagesrcset`;
// - `<meta content>` of the image names and properties it lists (`og:image`, `twitter:image`, `msapplication-…`):
//   none of those.
// The app-wide ones (a CSP nonce, `build.cssCodeSplit: false`, `build.chunkImportMap`, extra asset sources, another
// plugin's HTML hook) are checked by the plugin.

const ENV = /%(\S+?)%/;
const ASSET_ELEMENTS = 'audio|embed|img|image|input|object|source|track|use|video';
const ASSET_URLS = ['src', 'href', 'xlink:href', 'data', 'poster'];
const TAG = (name: string) => new RegExp(`<${name}(?=[\\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>`, 'gi');
const ASSET_TAGS = TAG(`(?:${ASSET_ELEMENTS})`), ASSET_STARTS = new RegExp(`<(?:${ASSET_ELEMENTS})(?=[\\s/>])`, 'gi');
const SCRIPT = /<script(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/script\s*>/gi;
const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const EXTERNAL = /^([a-z]+:)?\/\//;
const META_IMAGE = /^(?:msapplication-|twitter:image|og:(?:image|audio|video))/i;

/** an element's attributes (names lowercased; `&amp;` and `&quot;` decoded, enough for the URLs read here) */
function attrsOf(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of text.matchAll(ATTR)) out.set(m[1]!.toLowerCase(), (m[2] ?? m[3] ?? m[4] ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
  return out;
}

/** whether Vite's HTML step can change this built page, or might (in doubt: true) */
export function viteStepNeeded(html: string): boolean {
  if (ENV.test(html) || html.includes('__VITE_') || /vite-ignore/i.test(html) || /url\(|image-set\(/i.test(html) || /<style(?=[\s/>])/i.test(html)) return true;
  // the scripts: the Speculation Rules only (a classic inline script, which the step scans for `import()`)
  let scripts = 0;
  for (const m of html.matchAll(SCRIPT)) {
    scripts++;
    const a = attrsOf(m[1]!);
    if (a.size !== 1 || a.get('type') !== 'speculationrules' || /import/i.test(m[2]!)) return true;
  }
  // a `<script` the pattern above did not read whole (no end tag, an odd attribute): in doubt
  if ((html.match(/<script(?=[\s/>])/gi) ?? []).length !== scripts) return true;
  const own = (url: string | undefined) => !!url && !(url[0] === '#' || EXTERNAL.test(url) || /^\s*data:/i.test(url));
  let assets = 0;
  for (const m of html.matchAll(ASSET_TAGS)) {
    assets++;
    const a = attrsOf(m[1]!);
    if (a.has('srcset') || ASSET_URLS.some((k) => own(a.get(k)))) return true;
  }
  if ((html.match(ASSET_STARTS) ?? []).length !== assets) return true;
  for (const m of html.matchAll(TAG('link'))) {
    const a = attrsOf(m[1]!);
    if (a.has('imagesrcset') || a.has('vite-ignore')) return true;
    if (own(a.get('href'))) return true;
  }
  if ((html.match(/<link(?=[\s/>])/gi) ?? []).length !== [...html.matchAll(TAG('link'))].length) return true;
  for (const m of html.matchAll(TAG('meta'))) {
    const a = attrsOf(m[1]!);
    if (META_IMAGE.test(a.get('name')?.trim() ?? '') || META_IMAGE.test(a.get('property')?.trim() ?? '')) return true;
  }
  if ((html.match(/<meta(?=[\s/>])/gi) ?? []).length !== [...html.matchAll(TAG('meta'))].length) return true;
  return false;
}

/** what Vite's step is given instead of a page it does not change: it parses this, and the page is put back after */
export const STEP_STAND_IN = '<!doctype html><html><head></head><body></body></html>';

/** what stands for a page's body while Vite's step runs */
export const BODY_STAND_IN = '<sinter-body></sinter-body>';
const BODY = /<\/head\s*>\s*<body(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/i;
/**
 * A page whose `<body>` the step has nothing to do in (its scripts and stylesheets are in the head): the page with a
 * stand-in there, which the step parses instead, and what it stands for. Null in any doubt, and for a body too small to
 * matter.
 */
export function withoutBody(html: string): { page: string; body: string } | null {
  const m = BODY.exec(html);
  if (!m || html.includes(BODY_STAND_IN) || html.match(/<\/head(?=[\s>])/gi)!.length !== 1 || html.match(/<body(?=[\s/>])/gi)!.length !== 1) return null;
  const from = m.index + m[0].length, to = html.lastIndexOf('</body>');
  if (to - from < 1024) return null;
  const body = html.slice(from, to);
  return viteStepNeeded(body) ? null : { page: html.slice(0, from) + BODY_STAND_IN + html.slice(to), body };
}
