// URL templates as code: links and requests the compiled page fills, and the requests a page can start early.
import type { UrlTemplate, ResourceDef, SyncDef } from '../ir.js';
import { firstParams } from '../runtime/pages.js';
import { withParams } from '../runtime/url.js';
import { inLanguage } from '../locales.js';
import type { CompileOptions } from './types.js';

/**
 * The code that fills a link's URL template, as `expand` (runtime/url.ts) would: `urlCode` (`"/profile/" + $hv(a.author.username)`,
 * `"/" + $hq([["tag", t], ["page", n]])`), which needs none of `expand`, else `$href(tpl, [values])`.
 */
export function hrefCode(tpl: UrlTemplate, vals: string[]): string {
  return urlCode(tpl, vals) ?? `$href(${JSON.stringify(tpl)}, [${vals.join(', ')}])`;
}

/**
 * The code that fills a URL template exactly as `expand` (runtime/url.ts) does, with none of `expand`: the literals,
 * each path value through `$hv` (a dot segment or a list refused), each query value that is part of a parameter
 * through `$hv(v, 1)`, and a query with whole values (`?tag={t}`: null leaves the parameter out, a list repeats it)
 * through `$hq`. `vals`: each value's code, by the template's numbers. Null for a template of another shape (a `?` or
 * `&` in the fragment, an `&` in the path, an empty parameter, two values side by side in the query, a value that may or may not be a whole
 * value), which `expand` fills (`$href`); test/url-code.test.ts compares the two over random templates.
 */
export function urlCode(full: UrlTemplate, vals: string[]): string | null {
  // the fragment: its values inside it (`#c-{id}`), never whole query values while it has no `?` or `&`
  const h = full.findIndex((p) => typeof p === 'string' && p.includes('#'));
  let tpl = full, hash: UrlTemplate = [];
  if (h >= 0) {
    const lit = full[h] as string, k = lit.indexOf('#');
    tpl = [...full.slice(0, h), lit.slice(0, k)];
    hash = [lit.slice(k), ...full.slice(h + 1)];
    if (hash.some((p) => typeof p === 'string' && /[?&]/.test(p))) return null;
  }
  const q = tpl.findIndex((p) => typeof p === 'string' && p.includes('?'));
  const path: UrlTemplate = q < 0 ? tpl : [...tpl.slice(0, q), (tpl[q] as string).slice(0, (tpl[q] as string).indexOf('?'))];
  if (path.some((p) => typeof p === 'string' && p.includes('&'))) return null;
  /** literals (adjacent ones as one) and values, joined by `+` */
  const concat = (ps: Array<string | { c: string }>) => {
    const out: Array<string | { c: string }> = [];
    for (const p of ps) if (p !== '') typeof p === 'string' && typeof out.at(-1) === 'string' ? (out[out.length - 1] += p) : out.push(p);
    return out.map((p) => (typeof p === 'string' ? JSON.stringify(p) : p.c)).join(' + ') || '""';
  };
  const vs = (ps: UrlTemplate, query: boolean) => ps.map((p) => (typeof p === 'string' ? p : { c: `$hv(${vals[p]}${query ? ', 1' : ''})` }));
  const tail = vs(hash, true);
  if (q < 0) return concat([...vs(path, false), ...tail]);
  // the query's parameters: split at each `&`
  const segs: UrlTemplate[] = [[]];
  for (const p of [(tpl[q] as string).slice((tpl[q] as string).indexOf('?') + 1), ...tpl.slice(q + 1)]) {
    if (typeof p !== 'string') { segs.at(-1)!.push(p); continue; }
    if (p.includes('?')) return null;
    p.split('&').forEach((x, i) => { if (i) segs.push([]); if (x) segs.at(-1)!.push(x); });
  }
  let whole = false;
  const parts: Array<Array<string | { c: string }> | string> = [];
  for (const s of segs) {
    // an empty parameter (`?&`, `a=1&`, `?{x}`, which may be empty): `expand`'s own clean-up of separators
    if (!s.some((p) => typeof p === 'string')) return null;
    const last = s.at(-1)!, prev = s.at(-2);
    if (s.length === 2 && typeof prev === 'string' && typeof last === 'number' && /^[^?&=#]*=$/.test(prev)) {
      whole = true;
      parts.push(`[${JSON.stringify(prev.slice(0, -1))}, ${vals[last]}]`);
      continue;
    }
    // a value last after `=`, or two values side by side: whether it is a whole value depends on the values
    if (typeof last === 'number' && (typeof prev === 'number' || (prev as string).endsWith('='))) return null;
    if (s.some((p, i) => typeof p === 'number' && typeof s[i + 1] === 'number')) return null;
    parts.push(vs(s, true));
  }
  if (whole) return concat([...vs(path, false), { c: `$hq([${parts.map((p) => (typeof p === 'string' ? p : concat(p))).join(', ')}])` }, ...tail]);
  return concat([...vs(path, false), '?', ...(parts as Array<Array<string | { c: string }>>).flatMap((p, i) => (i ? ['&', ...p] : p)), ...tail]);
}

/**
 * A template whose query is plain parameters alone (`?tag={t}&sort=new`: a whole value, or a literal that is written as
 * it stands), none of them one of `taken` or twice: its path as code and its parameters as `[key, value]` pairs (`$rq`).
 * Null for any other
 */
function wholeQuery(src: UrlTemplate, vals: string[], taken: string[]): { path: string; parts: string[] } | null {
  const q = src.findIndex((p) => typeof p === 'string' && p.includes('?'));
  if (q < 0 || src.some((p) => typeof p === 'string' && p.includes('#'))) return null;
  const lit = src[q] as string, path = urlCode([...src.slice(0, q), lit.slice(0, lit.indexOf('?'))], vals);
  if (path == null) return null;
  const keys = new Set(taken), parts: string[] = [], rest: UrlTemplate = [lit.slice(lit.indexOf('?') + 1), ...src.slice(q + 1)];
  // literal text and the value it ends in, if one does
  for (let i = 0; i < rest.length; i += 2) {
    const t = rest[i], v = rest[i + 1];
    if (typeof t !== 'string' || (v !== undefined && typeof v !== 'number') || (i && t && t[0] !== '&')) return null;
    const ps = (i ? t.slice(1) : t).split('&');
    if (i && !t) break;
    for (const [j, p] of ps.entries()) {
      const m = /^([\w.-]+)=([\w.-]*)$/.exec(p), value = j === ps.length - 1 && v !== undefined;
      if (!m || keys.has(m[1]!) || (value && m[2])) return null;
      keys.add(m[1]!);
      parts.push(`[${JSON.stringify(m[1])}, ${value ? vals[v as number] : JSON.stringify(m[2])}]`);
    }
  }
  return { path, parts };
}

/**
 * A resource's request URL as code: its template (`urlCode`; `$href` for a template of another shape) and a paginated
 * list's first-page parameters after it (`q`), as the pager adds them: literal text in the order `URLSearchParams` writes
 * them, a numbered list's page (`sp`: `code` reads it) an expression; `withParams` when the template has a query or a
 * fragment of its own, which the parameters are merged into. `uses`: the helpers it calls.
 */
export function requestUrl(src: UrlTemplate, vals: string[], q: Record<string, string> | undefined, sp: { k: string; s: number; o?: 1; code: string } | undefined, uses: Set<string>): string {
  const nums = src.filter((p): p is number => typeof p === 'number');
  const call = (name: string) => (uses.add(name), name);
  let u = urlCode(src, vals);
  if (u == null) u = `${call('$href')}(${JSON.stringify(src.map((p) => (typeof p === 'number' ? nums.indexOf(p) : p)))}, [${nums.map((p) => vals[p]).join(', ')}])`;
  // (a query of plain parameters: the page's go after them, in one call)
  const w = q ? wholeQuery(src, vals, [...Object.keys(q), ...(sp ? [sp.k] : [])]) : null;
  if (w) u = w.path;
  for (const h of ['$hv', '$hq']) if (u.includes(`${h}(`)) uses.add(h);
  if (!q) return u;
  // page n of a numbered list, from what the URL says (the pager's pageParams): the first page's with it set
  const page = sp ? (sp.o ? `(${call('toPage')}(${sp.code}) - 1) * ${sp.s}` : `${call('toPage')}(${sp.code})`) : null;
  const ps: Array<[string, string | null]> = Object.entries(q).map(([k, v]) => [k, page != null && k === sp!.k ? null : v]);
  if (page != null && !(sp!.k in q)) ps.push([sp!.k, null]);
  if (w) return `${call('$rq')}(${u}, [${[...w.parts, ...ps.map(([k, v]) => `[${JSON.stringify(k)}, ${v == null ? page : JSON.stringify(v)}]`)].join(', ')}])`;
  if (src.some((p) => typeof p === 'string' && /[?#]/.test(p)) || u.startsWith('$href(')) {
    return `${call('withParams')}(${u}, { ${ps.map(([k, v]) => `${JSON.stringify(k)}: ${v == null ? `String(${page})` : JSON.stringify(v)}`).join(', ')} })`;
  }
  const parts: Array<string | { c: string }> = [];
  ps.forEach(([k, v], i) => {
    const t = (i ? '&' : '?') + new URLSearchParams([[k, v ?? '']]).toString();
    if (typeof parts.at(-1) === 'string') parts[parts.length - 1] += t; else parts.push(t);
    if (v == null) parts.push({ c: `(${page})` });
  });
  return [u, ...parts.map((p) => (typeof p === 'string' ? JSON.stringify(p) : p.c))].join(' + ');
}

// ---- first paint

/** A resource whose request is fixed at build time: a literal `src`, no `when`, not `each`, `call` or embedded (a paginated one: its first page). */
export const fixedRequest = (r: ResourceDef) => !r.call && !r.each && r.data == null && r.when == null && r.paginate?.start == null && r.src.length > 0 && r.src.every((p) => typeof p === 'string');

/** URLs of the resources whose request is fixed at build time (callers pass only those it may request early: same-origin or a listed origin): the page preloads them from its HTML (low priority when every resource of that URL is `lo`). */
export function preloads(resources: ResourceDef[]): Array<{ url: string; lo: boolean }> {
  const urls = new Map<string, boolean>();
  for (const r of resources.filter(fixedRequest)) {
    const u = withParams((r.src as string[]).join('').replace(/[?&](?=#|$)/, ''), r.paginate ? firstParams(r.paginate) : null);
    if (/^\/(?!\/)/.test(u) || /^https?:\/\/[^/?#]+\//i.test(u)) urls.set(u, (urls.get(u) ?? true) && !!r.lo);
  }
  return [...urls].map(([url, lo]) => ({ url, lo }));
}

/** The origins literal `src`s name (`https://api.example.com/…`), of resources and streams: the page preconnects to them. */
export function preconnects(resources: ResourceDef[], syncs: SyncDef[]): string[] {
  const out = new Set<string>();
  for (const { src } of [...resources, ...syncs]) {
    const m = typeof src[0] === 'string' && /^https?:\/\/[^/?#]+/i.exec(src[0]);
    if (m) out.add(m[0]);
  }
  return [...out];
}

/** an API's `signIn` in the page's language, when it is one of the site's pages (`inLanguage`) */
export function localSignIn<T extends { to: string }>(s: T, l: CompileOptions['locale']): T {
  if (!l?.list || !l.pages) return s;
  const to = inLanguage(s.to, l.name, { base: l.list[0]!, list: l.list, ...(l.paths ? { paths: l.paths } : {}) }, l.base, l.pages);
  return to === s.to ? s : { ...s, to };
}
