// The CSP outputs of a build on the next back end (docs/proposals/next-backend.md §3.3; the hashes and policies are
// gen/csp.ts's): once every page's HTML is final (a post plugin's `generateBundle`, after sinter's own page moves and
// Vite's HTML step), each page's inline scripts are hashed; a CSP `<meta>` gets its page's hashes, the app's `_headers`
// policies get the hashes of the pages they cover, and a page whose scripts no policy governs gets a `<meta>` of its own
// (`script-src 'self'`, its hashes, its external scripts' origins; `sinter({ csp })`). `.sinter/csp.json` carries the
// hashes for a server that sends its own policy (sinter-axum, Sinter.AspNetCore). One info line says what was done.
// Node only. Imports no compiler or rt values (the imports rule, §4.3).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';
import {
  autoPolicy, cspJson, governsScripts, hasCspMeta, headersCover, inlineHandler, metaPolicies, pageHashes, pageUrls, rewritesOf, scriptOrigins,
  withAutoMeta, withHeadersHashes, withMetaHashes, type CspPage,
} from '../gen/csp.js';

/** Where the files for servers go, in the output directory. */
export const CSP_DIR = '.sinter';

/**
 * `sinter({ csp })` (the next back end): by default a page with inline scripts that no policy governs the scripts of
 * gets a `<meta>` (`script-src 'self'` and their hashes), a page without inline scripts none; `false`, no `<meta>`
 * added to any page (the hashes still go to a policy the app has, and to `.sinter/csp.json`); `{ script }`, a `<meta>`
 * on every such page, inline scripts or not, with these sources added to its `script-src`
 * (`'https://cdn.example'`, `"'wasm-unsafe-eval'"`; `{}`: none added).
 */
export type CspOption = false | { script?: string[] };

/** `sinter({ csp })` checked: `undefined` (the default), `false` or `{ script: [sources] }`; a typo fails the build. */
export function cspOption(v: unknown): CspOption | undefined {
  if (v === undefined || v === true) return undefined;
  if (v === false) return false;
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error(`sinter({ csp }): takes \`false\` or \`{ script }\`, not ${JSON.stringify(v)}`);
  const extra = Object.keys(v).filter((k) => k !== 'script');
  if (extra.length) throw new Error(`sinter({ csp }): no option \`${extra[0]}\`; it takes \`script\``);
  const script = (v as { script?: unknown }).script;
  if (script === undefined) return {};
  if (!Array.isArray(script) || script.some((s) => typeof s !== 'string' || !s || /[\s;,"]/.test(s))) {
    throw new Error(`sinter({ csp: { script } }): takes a list of CSP sources, each one word (\`['https://cdn.example', "'wasm-unsafe-eval'"]\`), not ${JSON.stringify(script)}`);
  }
  return { script: [...script] };
}

type Asset = { type: string; fileName: string; source?: string | Uint8Array };
const text = (s: string | Uint8Array | undefined) => (typeof s === 'string' ? s : s ? Buffer.from(s).toString('utf8') : '');

/** The post plugin that hashes the built pages' inline scripts and writes the CSP outputs. */
export function cspPlugin(option?: CspOption): Plugin {
  let r: ResolvedConfig | null = null;
  return {
    name: 'sinter:next-csp',
    apply: 'build',
    enforce: 'post',
    configResolved(c) { r = c; },
    generateBundle(_, bundle) {
      const c = r!, base = c.base === '' || c.base.startsWith('.') ? '/' : c.base;
      const assets = Object.values(bundle) as Asset[];
      const own = (name: string): string | null => {
        const a = bundle[name] as Asset | undefined;
        if (a?.type === 'asset') return text(a.source);
        try { return c.publicDir ? readFileSync(resolve(c.publicDir, name), 'utf8') : null; } catch { return null; }
      };
      const rewrites = rewritesOf(own('_redirects') ?? ''), headers = own('_headers');
      const pages: CspPage[] = [], kept = new Set<string>(), handlers: string[] = [];
      let metas = 0, added = 0;
      for (const a of assets) {
        if (a.type !== 'asset' || !/\.html?$/.test(a.fileName)) continue;
        const html = text(a.source), hashes = pageHashes(html), urls = pageUrls(a.fileName, base, rewrites);
        if (hashes.length) pages.push({ file: a.fileName, urls, hashes });
        // a CSP the page declares itself: its hashes added (main's Speculation Rules hash among them)
        if (hasCspMeta(html) && hashes.length) { metas++; a.source = withMetaHashes(html, hashes, (d) => kept.add(`${a.fileName} (<meta>, ${d})`)); }
        // no policy governs the page's scripts: one of its own, script-src only; by default only for a page with inline
        // scripts (a page with none, a draw page, gets none: in Chrome a CSP <meta> stops the preload scanner, so the
        // stylesheets behind a parser-blocking script wait for it, and every request starts later; `csp: { script }`
        // asks for it on every page)
        if (option === false || (option === undefined && !hashes.length) || metaPolicies(html).some(governsScripts) || (headers && headersCover(headers, urls))) continue;
        const handler = inlineHandler(html);
        if (handler) { handlers.push(`${a.fileName} (${handler})`); continue; }
        a.source = withAutoMeta(text(a.source), autoPolicy(hashes, scriptOrigins(html), option?.script));
        added++;
      }
      if (handlers.length) c.logger.info(`sinter (backend next): no CSP <meta> added to ${handlers.join(', ')}: a hash cannot allow an inline event handler or a javascript: URL. Move it into a script (data-sn-on-* or addEventListener). docs/security.md#content-security-policy`);
      // the app's own _headers: its policies on the pages, with their hashes
      const merged = headers && pages.length ? withHeadersHashes(headers, pages, (d) => kept.add(`_headers (${d})`)) : null;
      if (merged !== null) {
        const a = bundle['_headers'] as Asset | undefined;
        if (a?.type === 'asset') a.source = merged; else this.emitFile({ type: 'asset', fileName: '_headers', source: merged });
      }
      if (pages.length) this.emitFile({ type: 'asset', fileName: `${CSP_DIR}/csp.json`, source: cspJson(pages) });
      const done = [
        added ? `${added} page(s) got a CSP <meta> with script-src` : '',
        metas ? `${metas} page(s)' own CSP <meta> got their hashes` : '',
        merged !== null ? "the policies in _headers got the pages' hashes" : '',
      ].filter(Boolean).join('; ');
      if (done || pages.length) c.logger.info(`sinter (backend next): CSP: ${done || 'no policy changed'}. A policy your server sends with script-src or default-src must allow the inline scripts by hash: ${CSP_DIR}/csp.json (sinter-axum, Sinter.AspNetCore); the hashes change with the pages. docs/security.md#content-security-policy`);
      if (kept.size) c.logger.info(`sinter (backend next): left as they are, as 'unsafe-inline' allows the inline scripts there (a hash would turn it off): ${[...kept].join(', ')}`);
    },
  };
}
