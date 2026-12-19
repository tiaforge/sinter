// The first-render byte count (docs/proposals/next-backend.md §4.4): what a built page loads before its first render,
// each file gzipped at level 9 on its own and summed, the caps (DECISIONS D9) and the structure checks. Node only, and
// pure apart from gzip: the caller reads the files (scripts/caps.mjs for CI, the build later).
//
// Before first render = the page's inline scripts (raw bytes, gzip reported too) + every `<script src>` (classic head
// scripts included) + each module script's static import closure from Vite's build manifest (`imports`, never
// `dynamicImports`) + the page's `<link rel="modulepreload">` files. Each file is counted once per page.
// The next back end (CONTRACT.md "Draw pass" 12) writes no inline script: a page has the build's head file (kind
// `early`: classic, parser-blocking, in <head>, `data-sn-head`), then its draw script (`<page>-draw-<hash>.js`, kind
// `draw`, `async`), which requests the first-render file once the document is parsed (the script of the page's
// `<template id="sn-f">`, which it clones in; a script in a `<template>` is not the parser's); a page without a draw module has its
// first-render file as an async `<script src>` in <body> instead (kind `render`). Structure: no classic blocking script
// in <head> but the head file; at most one render script in <body>, none beside a draw script. Bytes before first
// paint: the head file, the draw script and inline scripts (the app's); a page whose first render is a script in
// <body>, the head file and inline scripts; else (main) everything before first render. On the next back end the
// first-render total (`firstRender` caps) is the first-render file (the one the draw script names counted as the
// page's own, kind `render`) and inline scripts: the head file and the draw script are capped apart.
//
// Both back ends write templates into the page's HTML (`<template id="sn-t-N">`; main: every row template, in the head;
// next: the ones the draw and the first render clone, at the end of the body, the rest file carrying the others as
// data), which a visitor downloads before the first render as the scripts. The first-render total counts them the
// same way on both (user decision 2026-12-19): the page's `sn-t-*` templates as written (outermost, comments
// included), concatenated in document order and gzipped -9 as one block (`PageReport.templates`): the HTML is one
// gzip stream, in which they are one stretch. On RealWorld and weather (2026-12-19) the block is 1.1 to 2.1 times what
// the templates add to the whole page's gzip (the upper side: no credit for what they share with the rest of the
// page), and a gzip per template would be 1.2 to 3.1 times the block (gzip's framing and a cold window each time). Not
// the next back end's `sn-f` / `sn-r` templates (their scripts are the files counted), nor its
// `sn-d` marker, nor an app's own `<template>`s. Bytes before first paint stay scripts only.
import { gzipSync } from 'node:zlib';

/**
 * The caps, in bytes. `firstRender` is per app and page (gzip -9 per file, summed); `file` is per app (gzip -9).
 * The first-render caps are a ratchet (user decision after the split, 2026-12-15: one size-lever-3 run, then the caps
 * set to what it reached, so pages cannot grow): the backend next's sizes after lever 3 (the larger of the inline and
 * file renders), rounded up to the next 128 B. D9's targets (RealWorld home 10 KB, weather 6 KB) are not met; lower a
 * cap when a page shrinks, never raise one without the user.
 */
export const CAPS = {
  firstRender: {
    // reached (inline / file): index 13548 / 13551, article 37721 / 37715, profile 13085 / 13086, editor 11834 / 11833,
    // login 10814 / 10813, register 10615 / 10612, settings 11372 / 11375; weather 10710 / 10710.
    // Rows fix (list.ts minimal moves, row code's handler marks at the first event; user approved ~150-250 B for the
    // LIS/rows fix), reached (inline / file): index 13738 / 13742, article 37909 / 37906, profile 13273 / 13270, editor
    // 12020 / 12020, login 10995 / 10996, register 10803 / 10804, settings 11561 / 11559; weather 10901 / 10899.
    // One delivery (2026-12-18: the head file, the draw script loading the first-render file; the early code and the
    // draw's templates out of the first-render file, which alone is counted now): index 12722, article 37522, profile
    // 12306, editor 11330, login 10681, register 10494, settings 10991; weather 10893 (caps lowered)
    // The page's HTML templates counted too (2026-12-19, user decision; a one-time re-baseline, the counted thing
    // changed), reached (scripts + templates): index 12692 + 843 = 13535, article 36808 + 1032 = 37840, profile 12237 +
    // 837 = 13074, editor 11164 + 660 = 11824, login 10515 + 360 = 10875, register 10328 + 359 = 10687, settings 10821
    // + 645 = 11466; weather 10438 + 516 = 10954 (each rounded up to the next 128 B)
    realworld: { 'index.html': 13568, 'article.html': 37888, 'profile.html': 13184, 'editor.html': 11904, 'login.html': 10880, 'register.html': 10752, 'settings.html': 11520 },
    weather: { 'index.html': 11008 },
  } as Record<string, Record<string, number>>,
  file: { realworld: 68 * 1024 } as Record<string, number>,
  /** script files before first render (§4.4 structure checks) */
  files: 2,
  /**
   * bytes before first paint (gzip -9, per app and page; `PageReport.paint`): no caps yet (D-draw: reported, the user
   * sets them)
   */
  firstPaint: {} as Record<string, Record<string, number>>,
  /**
   * a page's draw script, gzip -9 (HARD; with the head file it bounds what runs before the first paint, CONTRACT.md
   * "Draw pass" 12). Per app and page, a ratchet
   * (user decision 2026-12-17, replacing the flat 4096 B cap of D-draw, set against files growing until the gains are
   * gone): each page's draw script as it was when the caps were set (gzip -9, rounded up to the next 128 B, as the
   * first-render caps), so a page cannot grow; lower a cap when a page shrinks, never raise one without the user.
   * `default` (4096) is every other page's (an app or page not listed). A page over 4096 B is allowed only with gate
   * evidence that it beats main (6435864e); today two are: RealWorld home (index) and profile, with the draw-final
   * gate's evidence (2026-12-17; the cells in rt/CONTRACT.md "Draw pass" 10).
   */
  draw: {
    default: 4096,
    // reached (SINTER_BACKEND=next with the then SINTER_NEXT_DRAW=1, 274ae4b5): index 5286, profile 5180, article 2952, editor 3539,
    // settings 3066, login 2617, register 2623 (weather: no draw script, firstPaint false); with the runtime-started
    // guard ("Draw pass" 1, +7..9 B): index 5294, profile 5185, article 2959, editor 3547, settings 3075, login 2625,
    // register 2625 (settings' cap from this one: 3072 -> 3200); the drawing never postponed ("Draw pass" 1, −76..−85 B):
    // index 5217, profile 5108, article 2883, editor 3468, settings 2990, login 2545, register 2547 (caps lowered);
    // the early code in a head file of its own ("Draw pass" 12, draw-head): index 4934, profile 4816, article 2702,
    // editor 3241, settings 2870, login 2450, register 2453 (caps lowered)
    realworld: { 'index.html': 4992, 'profile.html': 4864, 'article.html': 2816, 'editor.html': 3328, 'login.html': 2560, 'register.html': 2560, 'settings.html': 2944 },
  } as { default: number } & Record<string, number | Record<string, number>>,
  /**
   * the head file, gzip -9 (HARD; CONTRACT.md "Draw pass" 12: the CSS branches' facts, the sign-in guard,
   * the early requests, which the parser waits for before the stylesheets): a ratchet per app and page as `draw`,
   * `default` every other page's
   */
  early: {
    default: 1024,
    // reached (draw-head, 2026-12-17), a file per page: index 624, profile 735, article 443, editor 498, settings 380,
    // login 311, register 311; one file for every page (cached across pages): 1101 on each page
    realworld: { 'index.html': 1152, 'profile.html': 1152, 'article.html': 1152, 'editor.html': 1152, 'login.html': 1152, 'register.html': 1152, 'settings.html': 1152 },
  } as { default: number } & Record<string, number | Record<string, number>>,
};

/** A page's head-file cap (`CAPS.early`): its app's entry for the page, else the default. */
export const earlyCap = (app: string | undefined, page: string): number => {
  const a = app === undefined ? undefined : CAPS.early[app];
  return (typeof a === 'object' ? a[page] : undefined) ?? CAPS.early.default;
};

/** The next back end's head file (plugin.ts: `app-head-<hash>.js`, one for every page, the hash 8 base64url characters). */
export const HEAD_FILE = /(?:^|\/)app-head-[\w-]{8}\.js$/;

/** A page's draw cap (`CAPS.draw`): its app's entry for the page, else the default. */
export const drawCap = (app: string | undefined, page: string): number => {
  const a = app === undefined ? undefined : CAPS.draw[app];
  return (typeof a === 'object' ? a[page] : undefined) ?? CAPS.draw.default;
};

/** A draw script's file (plugin.ts: `<page>-draw-<hash>.js`, the hash 8 base64url characters). */
export const DRAW_FILE = /-draw-[\w-]{8}\.js$/;

export const gzip9 = (b: Uint8Array | string): number => gzipSync(typeof b === 'string' ? Buffer.from(b) : b, { level: 9 }).length;

export interface ManifestChunk {
  file: string;
  src?: string;
  name?: string;
  isEntry?: boolean;
  isDynamicEntry?: boolean;
  imports?: string[];
  dynamicImports?: string[];
  css?: string[];
}
export type Manifest = Record<string, ManifestChunk>;

/** `body`: in <body> (a classic one there is the next back end's render script); `head`: it has `data-sn-head` */
export interface ExternalScript { src: string; module: boolean; defer: boolean; async: boolean; body?: true; head?: true }
/**
 * `inline`: the page's inline scripts (an app's own: sinter writes none). `cloned`: the scripts in a `<template>` (the
 * parser runs none of them), by the template's id: the next back end's first-render file (`sn-f`, the draw script
 * clones it in) and rest file (`sn-r`), build/html.ts `withScripts`
 */
export interface PageScripts { external: ExternalScript[]; inline: string[]; preloads: string[]; cloned: Record<string, string> }

const attr = (attrs: string, name: string): string | undefined => {
  const m = new RegExp(`(?:^|\\s)${name}(?:\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+)))?(?=\\s|$)`, 'i').exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : undefined;
};
/** types a browser runs as script; anything else (JSON, importmap, speculationrules, templates) is data */
const JS_TYPES = new Set(['', 'module', 'text/javascript', 'application/javascript']);

/** The scripts of a built page, in document order: external, inline (code only), modulepreload hrefs. */
export function pageScripts(html: string): PageScripts {
  const out: PageScripts = { external: [], inline: [], preloads: [], cloned: {} };
  const noComments = html.replace(/<!--[\s\S]*?-->/g, '');
  // where the body starts: its tag, else the end of the head (a page without either is all head)
  const b = noComments.search(/<body\b/i), body = b >= 0 ? b : noComments.search(/<\/head\s*>/i);
  // the outermost `<template>`s: where each starts and ends, and its id
  const tpls: Array<{ at: number; end: number; id: string }> = [];
  for (let depth = 0, m, re = /<(\/?)template\b([^>]*)>/gi; (m = re.exec(noComments));) {
    if (!m[1]) { if (!depth++) tpls.push({ at: m.index, end: noComments.length, id: attr(m[2]!, 'id') ?? '' }); }
    else if (depth && !--depth) tpls.at(-1)!.end = m.index;
  }
  for (const m of noComments.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attrs = m[1];
    const type = (attr(attrs, 'type') ?? '').trim().toLowerCase();
    if (!JS_TYPES.has(type)) continue;
    const src = attr(attrs, 'src'), inBody = body >= 0 && m.index! > body;
    const t = tpls.find((x) => x.at < m.index! && m.index! < x.end);
    if (t) { if (src !== undefined && t.id) out.cloned[t.id] ??= src; continue; }
    if (src !== undefined) out.external.push({ src, module: type === 'module', defer: attr(attrs, 'defer') !== undefined, async: attr(attrs, 'async') !== undefined, ...(inBody ? { body: true as const } : {}), ...(attr(attrs, 'data-sn-head') !== undefined ? { head: true as const } : {}) });
    else if (m[2].trim()) out.inline.push(m[2]);
  }
  for (const m of noComments.matchAll(/<link\b([^>]*)>/gi)) {
    if ((attr(m[1], 'rel') ?? '').toLowerCase().split(/\s+/).includes('modulepreload')) {
      const href = attr(m[1], 'href');
      if (href) out.preloads.push(href);
    }
  }
  return out;
}

/** A URL in a page to a path in the build's output directory (`/assets/x.js` -> `assets/x.js`), or null when off-site. */
export function toOutPath(url: string, base = '/'): string | null {
  if (/^(?:[a-z][\w+.-]*:)?\/\//i.test(url) || url.startsWith('data:')) return null;
  let p = url.split(/[?#]/)[0];
  if (base !== '/' && p.startsWith(base)) p = p.slice(base.length);
  return p.replace(/^\.?\//, '');
}

/**
 * The static import closure of output files, through the manifest: each file, then what its chunk `imports`, depth
 * first, each once. Files the manifest does not know (classic head scripts) are returned as they are.
 */
export function staticClosure(manifest: Manifest, files: string[]): string[] {
  const byFile = new Map<string, ManifestChunk>();
  for (const c of Object.values(manifest)) if (!byFile.has(c.file)) byFile.set(c.file, c);
  const seen = new Set<string>();
  const out: string[] = [];
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    out.push(file);
    for (const key of byFile.get(file)?.imports ?? []) {
      const dep = manifest[key];
      if (dep) visit(dep.file);
    }
  };
  for (const f of files) visit(f);
  return out;
}

export type FileKind = 'head' | 'early' | 'draw' | 'render' | 'module' | 'import' | 'preload';
export interface FileBytes { file: string; kind: FileKind; raw: number; gzip: number }
export interface PageReport {
  page: string;
  files: FileBytes[];
  /** inline scripts (an app's own) */
  inline: { raw: number; gzip: number }[];
  /**
   * gzip -9 of each file + each inline script, summed: what the first render runs (the first-render file, the one a
   * draw script loads included; not the head file nor the draw script, which have caps of their own), + the page's
   * templates (`templates`)
   */
  total: number;
  /** `total` without the templates: the scripts' alone */
  scripts: number;
  /** the page's `sn-t-*` templates (`pageTemplates`): how many, raw bytes, gzip -9 as one block */
  templates: { n: number; raw: number; gzip: number };
  /**
   * gzip -9 of what runs before the first paint: the head file, the draw script, inline scripts; `total` on a page
   * with neither a draw script nor a render script in <body> (main: the first render runs before the first paint)
   */
  paint: number;
  /** the draw script's gzip -9, if the page has one */
  draw?: number;
  /** the head file's gzip -9, if the page has one */
  early?: number;
  /** raw bytes of the same */
  raw: number;
  /** files a page names that are not in the output (an off-site script, a missing file) */
  missing: string[];
  /** §4.4 structure problems (a classic blocking script, too many files) */
  problems: string[];
}

/**
 * What one page loads before its first render. `read` returns a file of the output directory (or undefined);
 * `size` defaults to gzip -9 and is there for tests.
 */
export function firstRender(page: string, html: string, manifest: Manifest, read: (file: string) => Uint8Array | undefined, opts: { base?: string; size?: (b: Uint8Array) => number; app?: string } = {}): PageReport {
  const size = opts.size ?? gzip9;
  const s = pageScripts(html);
  const report: PageReport = { page, files: [], inline: [], total: 0, scripts: 0, templates: { n: 0, raw: 0, gzip: 0 }, paint: 0, raw: 0, missing: [], problems: [] };
  const kinds = new Map<string, FileKind>();
  const ordered: string[] = [];
  const add = (file: string, kind: FileKind) => { if (!kinds.has(file)) { kinds.set(file, kind); ordered.push(file); } };
  let renders = 0, draws = 0, earlies = 0;
  for (const e of s.external) {
    const f = toOutPath(e.src, opts.base);
    if (f === null) { report.missing.push(e.src); continue; }
    const blocking = !e.module && !e.defer && !e.async, draw = !e.module && !e.defer && !e.body && DRAW_FILE.test(f) && !draws++;
    // (the head file: classic, blocking, in <head>, one, `data-sn-head`, CONTRACT.md "Draw pass" 12)
    const early = blocking && !e.body && !draw && !!e.head && HEAD_FILE.test(f) && !earlies++;
    if (blocking && !e.body && !draw && !early) report.problems.push(`classic blocking <script src="${e.src}">`);
    const render = !e.module && e.body;
    if (render) renders++;
    if (e.module) for (const g of staticClosure(manifest, [f])) add(g, g === f ? 'module' : 'import');
    else add(f, draw ? 'draw' : early ? 'early' : render ? 'render' : 'head');
  }
  if (renders > 1) report.problems.push(`${renders} render scripts in the body (at most one)`);
  if (renders && draws) report.problems.push('a render script beside a draw script (the draw script requests the first-render file)');
  // (the first-render file a draw script loads, "Draw pass" 7: its `<template id="sn-f">`'s script, which it clones in)
  if (draws && s.cloned['sn-f'] !== undefined) {
    const g = toOutPath(s.cloned['sn-f'], opts.base);
    if (g === null) report.missing.push(s.cloned['sn-f']);
    else add(g, 'render');
  }
  for (const href of s.preloads) {
    const f = toOutPath(href, opts.base);
    if (f === null) { report.missing.push(href); continue; }
    for (const g of staticClosure(manifest, [f])) add(g, 'preload');
  }
  for (const file of ordered) {
    const b = read(file);
    if (!b) { report.missing.push(file); continue; }
    const gz = size(b);
    report.files.push({ file, kind: kinds.get(file)!, raw: b.length, gzip: gz });
    // (the head file and the draw script have caps of their own, and are not the first render's: not in `total`)
    if (kinds.get(file) != 'draw' && kinds.get(file) != 'early') { report.total += gz; report.raw += b.length; }
    if (kinds.get(file) == 'draw') { report.paint += gz; report.draw = gz; const cap = drawCap(opts.app, page); if (gz > cap) report.problems.push(`draw script ${file} of ${gz} B gzip (cap ${cap} B)`); }
    if (kinds.get(file) == 'early') { report.paint += gz; report.early = gz; const cap = earlyCap(opts.app, page); if (gz > cap) report.problems.push(`head file ${file} of ${gz} B gzip (cap ${cap} B)`); }
  }
  for (const code of s.inline) {
    const b = Buffer.from(code);
    const gz = size(b);
    report.inline.push({ raw: b.length, gzip: gz });
    report.total += gz;
    report.paint += gz;
    report.raw += b.length;
  }
  // (the head file holds the early code, "Draw pass" 12: not counted as one of the files)
  const counted = report.files.filter((f) => f.kind != 'early').length;
  if (counted > CAPS.files) report.problems.push(`${counted} script files before first render (at most ${CAPS.files})`);
  if (!draws && !renders) report.paint = report.total + (report.early ?? 0);
  report.scripts = report.total;
  const t = pageTemplates(html);
  if (t.length) {
    const b = Buffer.from(t.join(''));
    report.templates = { n: t.length, raw: b.length, gzip: size(b) };
    report.total += report.templates.gzip;
    report.raw += b.length;
  }
  return report;
}

/**
 * The templates sinter writes into a page's HTML (`<template id="sn-t-N">`, the outermost ones), each as written
 * (comments included: a template's anchors), in document order.
 */
export function pageTemplates(html: string): string[] {
  const out: string[] = [];
  let depth = 0, at = 0, ours = false;
  // (a comment is skipped whole: a `<template` in one is no tag)
  for (const m of html.matchAll(/<!--[\s\S]*?-->|<(\/?)template\b([^>]*)>/gi)) {
    if (m[0][1] == '!') continue;
    if (!m[1]) { if (!depth++) { at = m.index!; ours = /^sn-t-\d+$/.test(attr(m[2]!, 'id') ?? ''); } }
    else if (depth && !--depth && ours) out.push(html.slice(at, m.index! + m[0].length));
  }
  return out;
}

export interface Violation { app: string; what: string; bytes: number; cap: number }

/** The D9 caps over an app's page reports and every script file of its build (`files`: path -> gzip -9). */
export function checkCaps(app: string, pages: PageReport[], files: Record<string, number>): Violation[] {
  const out: Violation[] = [];
  for (const p of pages) {
    const cap = CAPS.firstRender[app]?.[p.page];
    if (cap !== undefined && p.total > cap) out.push({ app, what: `${p.page} before first render`, bytes: p.total, cap });
    const dc = drawCap(app, p.page);
    if (p.draw !== undefined && p.draw > dc) out.push({ app, what: `${p.page} draw script`, bytes: p.draw, cap: dc });
    const ec = earlyCap(app, p.page);
    if (p.early !== undefined && p.early > ec) out.push({ app, what: `${p.page} head file`, bytes: p.early, cap: ec });
    const pc = CAPS.firstPaint[app]?.[p.page];
    if (pc !== undefined && p.paint > pc) out.push({ app, what: `${p.page} before first paint`, bytes: p.paint, cap: pc });
  }
  const fileCap = CAPS.file[app];
  if (fileCap !== undefined) for (const [f, gz] of Object.entries(files)) if (gz > fileCap) out.push({ app, what: f, bytes: gz, cap: fileCap });
  return out;
}

// ---- per-module attribution through source maps ----

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_INDEX = new Map([...B64].map((c, i) => [c, i]));

/** A source map's `mappings`, decoded: per generated line, its segments `[column, source?]` (absolute values). */
export function decodeMappings(mappings: string): [number, number | undefined][][] {
  const lines: [number, number | undefined][][] = [];
  let source = 0;
  for (const line of mappings.split(';')) {
    const segs: [number, number | undefined][] = [];
    let col = 0;
    if (line) for (const seg of line.split(',')) {
      if (!seg) continue;
      const v: number[] = [];
      let shift = 0, value = 0;
      for (const ch of seg) {
        const d = B64_INDEX.get(ch);
        if (d === undefined) throw new Error(`caps: bad VLQ character ${JSON.stringify(ch)}`);
        value += (d & 31) << shift;
        if (d & 32) { shift += 5; continue; }
        v.push(value & 1 ? -(value >>> 1) : value >>> 1);
        value = 0; shift = 0;
      }
      col += v[0];
      if (v.length >= 4) { source += v[1]; segs.push([col, source]); } else segs.push([col, undefined]);
    }
    lines.push(segs);
  }
  return lines;
}

export interface SourceMapLike { sources: (string | null)[]; mappings: string; sourceRoot?: string }

/**
 * A file's bytes shared among its sources: the characters each mapping segment covers, by source, scaled so the
 * shares sum to `total` (a file's gzip -9: the branch's bench/bytes/attr.mjs method). Unmapped characters go to null.
 */
export function attribute(code: string, map: SourceMapLike, total: number): Map<string | null, number> {
  const lines = code.split('\n');
  const decoded = decodeMappings(map.mappings);
  const chars = new Map<string | null, number>();
  const bump = (k: string | null, n: number) => { if (n > 0) chars.set(k, (chars.get(k) ?? 0) + n); };
  let all = 0;
  lines.forEach((text, i) => {
    // the newline belongs to the line it ends
    const len = text.length + (i < lines.length - 1 ? 1 : 0);
    all += len;
    const segs = [...(decoded[i] ?? [])].sort((a, b) => a[0] - b[0]);
    let covered = 0;
    if (!segs.length || segs[0][0] > 0) bump(null, Math.min(segs[0]?.[0] ?? len, len));
    segs.forEach(([col, src], j) => {
      const end = Math.min(j + 1 < segs.length ? segs[j + 1][0] : len, len);
      const n = Math.max(0, end - Math.max(col, covered));
      bump(src === undefined ? null : (map.sources[src] ?? null), n);
      covered = Math.max(covered, end);
    });
  });
  const out = new Map<string | null, number>();
  if (all === 0) return out;
  for (const [k, n] of chars) out.set(k, (total * n) / all);
  return out;
}

/**
 * The package's helper modules that are neither renderer: a subpath export an app's or a library's code imports under
 * either back end (`@tiaforge-ui/sinter/memo`: sinter-markdown's parser), which imports nothing but `src/shared/`
 * (test/next/caps.test.ts checks it). A chunk with one of them and rt modules still has one renderer.
 */
const HELPERS = new Set(['memo']);

/**
 * A source's row in the module table, from its path relative to the repository root (`rel`, posix) or to the app
 * (`app` true): rt modules, shared modules, the renderer-neutral helpers, main's runtime, sinter's packages, page code, app code, dependencies.
 */
export function moduleGroup(rel: string | null, app = false): string {
  if (rel === null) return '(unmapped)';
  const nm = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(rel);
  if (nm) return `dependency ${nm[1]}`;
  // (`sinter-page.html.js`: the next back end's generated page module, the entry of each first-render script)
  if (app) return /\.html(?:\.js)?$/.test(rel) ? `page code ${rel}` : `app code ${rel}`;
  let m = /^(?:dist|src)\/next\/rt\/(.+?)\.[jt]s$/.exec(rel);
  if (m) return `rt ${m[1]}`;
  m = /^(?:dist|src)\/shared\/(.+?)\.[jt]s$/.exec(rel);
  if (m) return `shared ${m[1]}`;
  m = /^(?:dist|src)\/next\/(.+?)\.[jt]s$/.exec(rel);
  if (m) return `next ${m[1]}`;
  m = /^(?:dist|src)\/(.+?)\.[jt]s$/.exec(rel);
  if (m) return HELPERS.has(m[1]!) ? `helper ${m[1]}` : `main ${m[1]}`;
  m = /^packages\/([^/]+)\//.exec(rel);
  if (m) return `package ${m[1]}`;
  return `other ${rel}`;
}

/** One renderer: a chunk whose sources include both the next back end's rt modules and main's runtime. */
export function mixesRenderers(groups: Iterable<string>): boolean {
  let next = false, main = false;
  for (const g of groups) { if (g.startsWith('rt ')) next = true; if (g.startsWith('main ')) main = true; }
  return next && main;
}
