// The CSP outputs of a build on the next back end (docs/proposals/next-backend.md §3.3; the hashes and files are
// gen/csp.ts's): once every page's HTML is final (a post plugin's `generateBundle`, after sinter's own page moves and
// Vite's HTML step), each page's inline scripts are hashed; a CSP `<meta>` gets its page's hashes, the app's `_headers`
// policies get the hashes of the pages they cover, and `.sinter/csp.json`, `.sinter/csp.caddy` and `.sinter/csp.nginx`
// carry them for a server that sends its own policy. One info line says what such a server must do.
// Node only. Imports no compiler or rt values (the imports rule, §4.3).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin, ResolvedConfig } from 'vite';
import { caddyMap, cspJson, hasCspMeta, nginxMap, pageHashes, pageUrls, rewritesOf, withHeadersHashes, withMetaHashes, type CspPage } from '../gen/csp.js';

/** Where the files for servers go, in the output directory. */
export const CSP_DIR = '.sinter';

type Asset = { type: string; fileName: string; source?: string | Uint8Array };
const text = (s: string | Uint8Array | undefined) => (typeof s === 'string' ? s : s ? Buffer.from(s).toString('utf8') : '');

/** The post plugin that hashes the built pages' inline scripts and writes the CSP outputs. */
export function cspPlugin(): Plugin {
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
      const rewrites = rewritesOf(own('_redirects') ?? '');
      const pages: CspPage[] = [], kept = new Set<string>();
      let metas = 0;
      for (const a of assets) {
        if (a.type !== 'asset' || !/\.html?$/.test(a.fileName)) continue;
        const html = text(a.source), hashes = pageHashes(html);
        if (!hashes.length) continue;
        pages.push({ file: a.fileName, urls: pageUrls(a.fileName, base, rewrites), hashes });
        // a CSP the page declares itself: its hashes added (main's Speculation Rules hash among them)
        if (hasCspMeta(html)) { metas++; a.source = withMetaHashes(html, hashes, (d) => kept.add(`${a.fileName} (<meta>, ${d})`)); }
      }
      if (!pages.length) return;
      // the app's own _headers: its policies on the pages, with their hashes
      const headers = own('_headers');
      const merged = headers ? withHeadersHashes(headers, pages, (d) => kept.add(`_headers (${d})`)) : null;
      if (merged !== null) {
        const a = bundle['_headers'] as Asset | undefined;
        if (a?.type === 'asset') a.source = merged; else this.emitFile({ type: 'asset', fileName: '_headers', source: merged });
      }
      this.emitFile({ type: 'asset', fileName: `${CSP_DIR}/csp.json`, source: cspJson(pages) });
      this.emitFile({ type: 'asset', fileName: `${CSP_DIR}/csp.caddy`, source: caddyMap(pages) });
      this.emitFile({ type: 'asset', fileName: `${CSP_DIR}/csp.nginx`, source: nginxMap(pages) });
      const done = [metas ? `${metas} page(s)' CSP <meta> got their hashes` : '', merged !== null ? "the policies in _headers got the pages' hashes" : ''].filter(Boolean).join('; ');
      c.logger.info(`sinter (backend next): the pages have inline scripts${done ? ` (${done})` : ''}. A CSP sent as a response header must allow them by hash: ${CSP_DIR}/csp.json (sinter-axum, sinter-aspnetcore), ${CSP_DIR}/csp.caddy, ${CSP_DIR}/csp.nginx; the hashes change with the pages. docs/security.md#content-security-policy`);
      if (kept.size) c.logger.info(`sinter (backend next): left as they are, as 'unsafe-inline' allows the inline scripts there (a hash would turn it off): ${[...kept].join(', ')}`);
    },
  };
}
