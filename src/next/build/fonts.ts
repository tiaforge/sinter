// Font preloads on the next back end (docs/proposals/next-backend.md §3.4, D3): none by default (S1: a preload took
// 120 to 190 ms from the first contentful paint, LCP within noise); `fonts.preload` stays an option, and the build warns
// for each page whose preloaded fonts weigh more than what its first render needs: its scripts (gzip) and the data it
// carries. A post plugin reads the finished pages (as build/csp.ts does).
// Node only. Imports no compiler or rt values (the imports rule, §4.3).
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Plugin, ResolvedConfig } from 'vite';

type Out = { type: string; fileName: string; source?: string | Uint8Array; code?: string };

const ATTR = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)?.slice(1).find((v) => v !== undefined) ?? null;
const gz = (s: string) => (s ? gzipSync(s, { level: 9 }).length : 0);

/** A page's weights: the fonts it preloads (bytes; files the build cannot see are left out), its scripts (gzip), its data (gzip). */
export interface PageWeights { fonts: number; script: number; data: number; preloads: string[] }

/**
 * What `html` loads for its first render: its font preloads' files and its scripts, as `size` (a same-origin URL's
 * bytes; null when not the build's) and `code` (a script file's text) find them; inline scripts and JSON data blocks as
 * written.
 */
export function pageWeights(html: string, size: (url: string) => number | null, code: (url: string) => string | null): PageWeights {
  const out: PageWeights = { fonts: 0, script: 0, data: 0, preloads: [] };
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    if (!/^preload$/i.test(ATTR(tag, 'rel') ?? '') || !/^font$/i.test(ATTR(tag, 'as') ?? '')) continue;
    const href = ATTR(tag, 'href'), n = href ? size(href) : null;
    if (href && n !== null) { out.fonts += n; out.preloads.push(href); }
  }
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = m[1]!, type = (ATTR(attrs, 'type') ?? '').toLowerCase(), src = ATTR(attrs, 'src');
    if (type === 'application/json' || type.endsWith('+json')) { out.data += gz(m[2]!); continue; }
    if (type && !/^(text\/javascript|application\/javascript|module)$/.test(type)) continue;
    out.script += gz(src ? code(src) ?? '' : m[2]!);
  }
  return out;
}

/** The post plugin that warns where a page's font preloads outweigh its scripts and data. */
export function fontWeightPlugin(): Plugin {
  let r: ResolvedConfig | null = null;
  return {
    name: 'sinter:next-font-weight',
    apply: 'build',
    enforce: 'post',
    configResolved(c) { r = c; },
    generateBundle(_, bundle) {
      const c = r!, base = c.base === '' || c.base.startsWith('.') ? '/' : c.base;
      const file = (url: string, page: string): Out | string | null => {
        if (/^[a-z][\w+.-]*:|^\/\//i.test(url)) return null;
        const path = url.split(/[?#]/)[0]!;
        const name = path.startsWith(base) ? path.slice(base.length) : new URL(path, `http://x/${page}`).pathname.slice(1);
        const o = bundle[name] as Out | undefined;
        if (o) return o;
        const pub = c.publicDir ? resolve(c.publicDir, name) : null;
        try { return pub && statSync(pub).isFile() ? pub : null; } catch { return null; }
      };
      for (const o of Object.values(bundle) as Out[]) {
        if (o.type !== 'asset' || !/\.html?$/.test(o.fileName)) continue;
        const html = typeof o.source === 'string' ? o.source : Buffer.from(o.source ?? '').toString('utf8');
        if (!/rel=["']?preload/i.test(html)) continue;
        const w = pageWeights(html, (u) => {
          const f = file(u, o.fileName);
          if (typeof f === 'string') return statSync(f).size;
          return f ? (f.code !== undefined ? Buffer.byteLength(f.code) : typeof f.source === 'string' ? Buffer.byteLength(f.source) : f.source?.length ?? 0) : null;
        }, (u) => {
          const f = file(u, o.fileName);
          if (typeof f === 'string') return readFileSync(f, 'utf8');
          return f ? f.code ?? (typeof f.source === 'string' ? f.source : Buffer.from(f.source ?? '').toString('utf8')) : null;
        });
        if (!w.fonts || w.fonts <= w.script + w.data) continue;
        const kb = (n: number) => `${(n / 1000).toFixed(1)} kB`;
        c.logger.warn(`sinter (backend next): ${o.fileName}: its font preloads (${w.preloads.join(', ')}) weigh ${kb(w.fonts)}, more than the page's scripts and data (${kb(w.script)} + ${kb(w.data)} gzip): they compete with its first render. Without \`fonts.preload\` the faces load after the page, its text painted in fitted fallbacks meanwhile (docs/first-paint.md#fonts-after-the-load)`);
      }
    },
  };
}
