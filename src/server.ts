// A server layer for a build made with `sinter({ embed: true })`, on web-standard Request and Response:
// it answers the build's pages with their API data written into each placeholder (the head streamed
// first), and follows the build's URL rules. It runs wherever a fetch handler does: Node (Hono, srvx,
// @hono/node-server), Bun.serve, Deno.serve, Cloudflare Workers, Vercel and Netlify functions.
//
// The same layer as packages/sinter-axum and packages/sinter-aspnetcore, option for option; the URLs come
// from the browser runtime's own code (runtime/url.ts), so the request the server makes for a placeholder
// is the one the page would have made.
import { lists } from './runtime/lists.js';
import { recall } from './runtime/remember.js';
import { expand, readUrl, withParams } from './runtime/url.js';
import { pathTable as table } from './server-table.js';
import { chooseLanguage, requestLanguages, segmentOf, type Locales } from './locales.js';

/** A fetch handler: an app (Hono's `app.fetch`, a framework's handler) or the next one in a chain. Extra arguments (a Worker's `env` and `ctx`) are passed on. */
export type Handler = (request: Request, ...rest: any[]) => Response | Promise<Response>;

/** What a resolver receives: the placeholder's resource, the request the build describes for it (if any), the page's `$url` and the page request. */
export interface PlaceholderRequest {
  /** the page's file in the build (`index.html`) */
  page: string;
  /** the resource's name */
  resource: string;
  /**
   * the request the build describes, filled from `$url`: the resource's `src`, a paginated one at its first
   * page (or the page its `model` (paginate) parameter names); null when the build could not describe it, or its `when` does
   * not hold for this URL
   */
  url: string | null;
  /** the page URL's parameters: the query (an array parameter, as a list), then the path's `:name` segments */
  params: Record<string, string | string[]>;
  /** the page request (its headers include cookies: the data can be the user's) */
  request: Request;
  /** aborted when the page's time limit passes or the visitor goes away */
  signal: AbortSignal;
}

/**
 * Your code for a resource's data. It returns the data: a value (serialized as JSON), a JSON text
 * (`string`), its bytes (`Uint8Array`, `ArrayBuffer`), or a `Response` (a 2xx JSON one, as from `fetch`
 * or your API's handler). `null` or `undefined` leaves the resource to the browser.
 */
export type Resolver = (request: PlaceholderRequest) => unknown;

/** A placeholder's entry in `data`: a resolver, or `'skip'` (the browser requests it). */
export type Entry = Resolver | 'skip';

/**
 * A build's placeholders as types, from the `sinter-embed.d.ts` the build writes next to `sinter-embed.json`:
 * per page, each placeholder's resource and whether the build describes its request.
 */
export interface BuildTypes { pages: Record<string, Record<string, boolean>> }

type Pages<B extends BuildTypes> = B['pages'];
type PageOf<B extends BuildTypes> = keyof Pages<B> & string;
/** every name `data` may use: a resource (every page's), or `page.html:resource` (one page's) */
type Names<B extends BuildTypes> = { [P in PageOf<B>]: (keyof Pages<B>[P] & string) | `${P}:${keyof Pages<B>[P] & string}` }[PageOf<B>];
/** per placeholder the build cannot describe: an entry under its name or its page's, boxed so the alternatives stay a union */
type Needs<B extends BuildTypes> = {
  [P in PageOf<B>]: { [R in keyof Pages<B>[P] & string]: Pages<B>[P][R] extends false ? { need: { [K in R]: Entry } | { [K in `${P}:${R}`]: Entry } } : never }[keyof Pages<B>[P] & string];
}[PageOf<B>];
type AllOf<U> = (U extends unknown ? (x: U) => void : never) extends (x: infer I) => void ? I : never;
type Required_<B extends BuildTypes> = [Needs<B>] extends [never] ? unknown : AllOf<Needs<B>> extends { need: infer N } ? N : unknown;

/**
 * `data`: an entry per resource the server fills itself or leaves to the browser. With the build's types
 * (`embed<Build>`), a name no placeholder has is a type error, and so is a placeholder whose request the
 * build cannot describe without an entry.
 */
export type Data<B extends BuildTypes = BuildTypes> = string extends PageOf<B> ? Record<string, Entry> : { [K in Names<B>]?: Entry } & Required_<B>;

/**
 * The layer's options. With the build's types (`embed<Build>`), `data` is required when the build has a
 * placeholder whose request it cannot describe.
 */
export type EmbedOptions<B extends BuildTypes = BuildTypes> = Options<B> & ([Needs<B>] extends [never] ? { data?: Data<B> } : { data: Data<B> });

interface Options<B extends BuildTypes> {
  /** the build's output directory (`sinter-embed.json` and the pages), read with `node:fs` (Node, Bun, Deno) unless `read` is given */
  dir?: string | URL;
  /** the build's `sinter-embed.json`, parsed or as text, instead of reading it from `dir` (a Worker imports it) */
  manifest?: unknown;
  /** reads a page of the build, by its file (`index.html`): instead of `node:fs`, for runtimes without it */
  read?: (file: string) => string | Uint8Array | Promise<string | Uint8Array>;
  /**
   * the app's own API, for same-origin paths, called in-process (no socket); default: the handler given to
   * `wrap`, or the `next` given to `fetch`
   */
  api?: Handler;
  /** an API on another server, for same-origin paths (`http://127.0.0.1:4000`): where the page's own origin proxies `/api` to; used before `api` */
  upstream?: string;
  /** origins whose absolute URLs are fetched (`https://api.example.com`), without the page's headers: sinter's own requests to another origin carry no cookies either */
  origins?: string[];
  /** per resource: your function for its data, or `'skip'`. `articles` applies to every page, `profile.html:articles` to one */
  data?: unknown;
  /** the page request's headers passed on to `api` and `upstream` (default `cookie`, `authorization`, `accept-language`) */
  forward?: string[];
  /** how long a page waits for its data, all placeholders together, in ms (default 500) */
  timeout?: number;
  /**
   * how long a page opened with its remembered parameters (`data-sn-remember`) waits for the data that depends on them, in ms
   * (default 200, at most `timeout`): after that, or when its request fails, the browser requests it, and the page goes on
   */
  rememberTimeout?: number;
  /** the largest response put into a page (default 2 MiB) */
  maxBytes?: number;
  /**
   * whether the page is streamed (default): the head up to the first placeholder goes out at once, so the
   * browser loads stylesheets and scripts while the data is fetched. Without it, the page is sent in one
   * piece once the data is in, and a failure is its status (502, 504 on the time limit)
   */
  stream?: boolean;
  /** the pages' `Cache-Control` (default `private, no-cache`: the data may be the user's) */
  cacheControl?: string;
  /** the text sent instead of the rest of a page whose data could not be fetched */
  errorText?: string;
  /** where the browser goes when a page's data could not be fetched (`/error.html`): a page you serve with the error's status */
  errorRedirect?: string;
  /** the fetch for `upstream` and `origins` (default: the global one) */
  fetch?: typeof fetch;
  /** a placeholder's data could not be fetched; default: a `console.warn` */
  onError?: (failure: { page: string; resource: string; url: string | null; reason: string }) => void;
  /**
   * the build's helpers the server runs (`sinter({ compute })`): `false` turns them off; the build's
   * `sinter-compute.mjs` as a module, for runtimes without a file system (`manifest` and `read`). Default:
   * with `dir`, imported from there at startup when the build has one; else none
   */
  compute?: false | ComputeModule;
  /**
   * the most data a job runs on, in bytes: its resources' data as written into the page, summed (default
   * 128 kB). A job over it is not run (the browser computes it): the helper runs in the server's thread, and
   * its input is often what your users wrote
   */
  computeMaxBytes?: number;
  /** a helper's result could not be put into a page (the browser computes it instead); default: a `console.warn` */
  onComputeError?: (failure: { page: string; fn: number; reason: string }) => void;
}

/** The build's `sinter-compute.mjs`: runs job `fn` on the parsed data of the resources it needs, and returns its placeholder's JSON text, or null for none. */
export interface ComputeModule { compute(fn: number, data: unknown[]): string | null }

/** The layer: answers a request, or wraps a whole app. */
export interface Embed {
  /** Answers a page (with its data), a redirect or the manifest's 404; passes anything else to `next` (the static files, the app). */
  fetch(request: Request, next: Handler, ...rest: any[]): Promise<Response>;
  /** The app with the layer in front: `export default { fetch: sinter.wrap(app.fetch) }`. The app is also the in-process API, unless `api` is set. */
  wrap<H extends Handler>(handler: H): (request: Request, ...rest: any[]) => Promise<Response>;
}

// the manifest

type Part = string | { url: string };
type Cond = { url: string; eq?: string; ne?: string } | { not: Cond } | { and: Cond[] } | { or: Cond[] };
interface Placeholder { id: number; resource: string; src: Part[] | null; when?: true | Cond; query?: Array<[string, string]>; start?: { url: string; key: string; size: number; skip?: true; query: Array<[string, string]> }; headers?: Record<string, string> }
interface Route { from: string; to: string; status: number; file?: string; choose?: true }
interface Job { id: number; fn: number; needs: string[] }
interface Manifest { version: number; compute?: { module: string; worker?: string }; pages: Array<{ file: string; paths: string[]; arrays?: string[]; remember?: Remember; data: Placeholder[]; compute?: Job[] }>; routes?: Route[]; locales?: { base: string; list: string[]; at?: string; paths?: Record<string, string>; codes?: Record<string, string[]>; domains?: Record<string, string> }; origins?: Record<string, { folder: string; top: string[] }> }
/** `data-sn-remember`: the cookie of the parameters the page opens with again, at its URL without a query */
interface Remember { cookie: string; params: string[] }
/** a page's placeholder: one for a resource's data, or (with `job`) for a helper's result, with its needs as indexes of the page's placeholders */
type Slot = Placeholder | { id: number; resource?: undefined; job: Job; needs: number[] };
interface Page { file: string; paths: string[]; arrays?: string[]; remember?: Remember; parts: Uint8Array[]; /** with `remember`: where in the first part the parameters it was filled with go */ url: number; placeholders: Slot[]; data: number }
type Params = Record<string, string | string[]>;

const FILE = 'sinter-embed.json';
/** where the page is told which remembered parameters its data is of (runtime/remember.ts) */
const URL_MARK = '<script type="application/json" data-sn-url>';
const enc = new TextEncoder(), dec = new TextDecoder();

/** As JavaScript evaluates a `when` over `$url`: an absent value is `undefined`, an empty string is falsy. */
const holds = (c: Cond, p: Params): boolean =>
  'not' in c ? !holds(c.not, p)
    : 'and' in c ? c.and.every((x) => holds(x, p))
    : 'or' in c ? c.or.some((x) => holds(x, p))
    : c.eq != null ? p[c.url] === c.eq
    : c.ne != null ? p[c.url] !== c.ne
    : !!p[c.url];

/** A `model` (paginate) parameter as the runtime's `toPage`: the whole number `parseInt` reads, else (or below 1) page 1. */
const toPage = (v: string | undefined) => {
  const n = parseInt(v ?? '', 10);
  return Number.isFinite(n) && n >= 1 ? n : 1;
};

/** The request the build describes for a placeholder at this URL, if any and if its `when` holds. */
export function describedUrl(s: Placeholder, p: Params): string | null {
  if (s.src == null) return null;
  // a `when` only the browser evaluates is the resolver's to decide (the startup check requires one)
  if (s.when && s.when !== true && !holds(s.when, p)) return null;
  // the runtime's template: literals, and indexes of functions that read `$url`
  const fns: Array<(x: Params) => string | string[] | undefined> = [];
  const tpl = s.src.map((x) => (typeof x == 'string' ? x : (fns.push((v) => v[x.url]), fns.length - 1)));
  let url: string;
  try { url = expand(tpl, p, fns); } catch { return null; } // a path value of `.` or `..`, refused as in the browser
  let query = s.query;
  if (s.start) {
    const n = toPage(p[s.start.url] as string | undefined);
    if (n > 1) query = s.start.query.map(([k, v]) => [k, k == s.start!.key ? String(s.start!.skip ? (n - 1) * s.start!.size : n) : v]);
  }
  return query?.length ? withParams(url, Object.fromEntries(query)) : url;
}

/**
 * Cuts the page at each placeholder, in document order; one that is missing or not empty means the HTML and
 * the manifest are from different builds. `jobs`: the helpers' placeholders to fill too (none when no
 * module runs them: theirs then stay empty, as in the file)
 */
function split(file: string, html: string, data: Placeholder[], jobs: Job[] = []): Pick<Page, 'parts' | 'placeholders' | 'data' | 'url'> {
  const slots: Array<Placeholder | Job> = jobs.length ? [...data, ...jobs] : data;
  const at = slots.map((s) => {
    const what = 'fn' in s ? `helper job ${s.fn}` : `\`${s.resource}\``;
    const open = `<script type="application/json" data-sn="${s.id}">`, i = html.indexOf(open);
    if (i < 0) throw Error(`sinter: ${file}: no placeholder for ${what} (data-sn="${s.id}"): the page and sinter-embed.json are from different builds`);
    const j = i + open.length;
    if (!html.startsWith('</script>', j)) throw Error(`sinter: ${file}: the placeholder for ${what} is not empty`);
    return { i, j, s };
  }).sort((a, b) => a.i - b.i);
  const parts: Uint8Array[] = [];
  let from = 0;
  for (const { j } of at) { parts.push(enc.encode(html.slice(from, j))); from = j; }
  parts.push(enc.encode(html.slice(from)));
  // (written by the build before the page's scripts, so ahead of every placeholder; a page whose head has none, by
  // another plugin's step, reads the cookie itself)
  const mark = html.slice(0, at[0]?.j).indexOf(URL_MARK), url = mark < 0 ? -1 : enc.encode(html.slice(0, mark + URL_MARK.length)).length;
  if (!jobs.length) return { parts, url, placeholders: at.map((x) => x.s as Placeholder), data: data.length };
  // a job's needs: the placeholders of its resources, in its order
  const where = new Map<string, number>();
  at.forEach((x, k) => { if (!('fn' in x.s)) where.set(x.s.resource, k); });
  const placeholders = at.map(({ s }): Slot => {
    if (!('fn' in s)) return s;
    const needs = s.needs.map((r) => {
      const k = where.get(r);
      if (k == null) throw Error(`sinter: ${file}: helper job ${s.fn} needs \`${r}\`, which the page has no placeholder for: the page and sinter-embed.json are from different builds`);
      return k;
    });
    return { id: s.id, job: s, needs };
  });
  return { parts, url, placeholders, data: data.length };
}

/** Every `<` as a JSON unicode escape, so the data cannot close its `<script>` (or open a comment): the same JSON, since in valid JSON `<` is only ever inside a string. */
export function escape(json: Uint8Array): Uint8Array {
  // most API responses have no `<`, and then nothing is copied
  let at = find(json, 0);
  if (at < 0) return json;
  const found: number[] = [];
  for (; at >= 0; at = find(json, at + 1)) found.push(at);
  const out = new Uint8Array(json.length + found.length * 5);
  let from = 0, o = 0;
  for (const i of found) {
    out.set(json.subarray(from, i), o);
    o += i - from;
    out.set(LT, o);
    o += 6;
    from = i + 1;
  }
  out.set(json.subarray(from), o);
  return out;
}
const LT = enc.encode('\\u003c');
// where `Buffer` exists (Node, Bun, Deno), its `indexOf` is a memchr; a typed array's is a loop
const B = (globalThis as { Buffer?: { from(a: ArrayBufferLike, o: number, n: number): Uint8Array } }).Buffer;
const find = B ? (u: Uint8Array, from: number) => B.from(u.buffer, u.byteOffset, u.byteLength).indexOf(0x3c, from) : (u: Uint8Array, from: number) => u.indexOf(0x3c, from);

const html = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The end of a page whose data failed, from inside its head: a redirect to the error page if there is one, then a body with the text. */
function errorTail(text: string, redirect?: string) {
  const go = redirect == null ? '' : `<meta http-equiv="refresh" content="0;url=${html(redirect)}"><script>location.replace(${JSON.stringify(redirect).replace(/</g, '\\u003c')})</script>`;
  return `${go}</head><body data-sn-failed><p>${html(text)}</p></body></html>`;
}

/** The origin of an absolute URL, as text (a same-origin path goes after it; the Request parses the whole once). */
const originOf = (url: string) => {
  const i = url.indexOf('/', url.indexOf('//') + 2);
  return i < 0 ? url : url.slice(0, i);
};

const isJson = (type: string | null) => {
  const t = (type ?? '').split(';')[0]!.trim().toLowerCase();
  return t == 'application/json' || t.endsWith('+json');
};

/** The visitor's language among the site's: the `locale` cookie the pages record, else the first of `Accept-Language` the site has (`de-AT` is `de`), else the base. */
const choose = (l: Locales, h: Headers) => chooseLanguage(l, requestLanguages(h.get('cookie'), h.get('accept-language')));

const BUN = typeof (globalThis as { Bun?: unknown }).Bun != 'undefined';

// a placeholder's fill: its JSON, null (the browser requests it) or the failure's status
type Fill = Uint8Array | null | number;

// why a page's requests were aborted: made once, as an abort without a reason makes a DOMException each time
const LATE = new Error('sinter: the page\'s time limit passed'), LEFT = new Error('sinter: the visitor went away'), ENDED = new Error('sinter: the page ended');

/** what a resolver or a helper threw, as text; never throws itself (a thrown value may be anything: a Symbol, an object without a prototype, one whose `message` throws) */
function threw(e: unknown): string {
  try { return `threw ${(e as Error)?.message ?? e}`; } catch { /* below */ }
  try { return `threw ${String(e)}`; } catch { /* below */ }
  return 'threw a value that is not an Error';
}

/** calls a hook of the app's; one that throws is reported, not passed on (it would fail the page, or end the process from a promise nobody awaits) */
function hook<F>(name: string, f: (failure: F) => void, failure: F) {
  try { f(failure); } catch (e) {
    try { console.error(`sinter: \`${name}\` ${threw(e)}`); } catch { /* nothing more to do */ }
  }
}

/**
 * The layer for a build: reads its manifest and pages, and checks that every placeholder has a source (an
 * entry in `data`, or a request the build describes that this configuration can make); every problem is in
 * the error, one line each.
 */
export async function embed<B extends BuildTypes = BuildTypes>(options: EmbedOptions<B>): Promise<Embed> {
  const o = options;
  const dir = o.dir instanceof URL ? o.dir : o.dir != null ? o.dir.replace(/\/?$/, '/') : undefined;
  const fs = o.read ? null : await import('node:fs/promises');
  const read = o.read ?? ((file: string) => {
    if (dir == null) throw Error('sinter: embed() needs `dir`, or `manifest` and `read`');
    return fs!.readFile(dir instanceof URL ? new URL(file, dir) : dir + file, 'utf8');
  });
  const text = (v: string | Uint8Array) => (typeof v == 'string' ? v : new TextDecoder().decode(v));
  let m: Manifest;
  try {
    const raw = o.manifest ?? text(await read(FILE));
    m = typeof raw == 'string' ? JSON.parse(raw) : (raw as Manifest);
  } catch (e) {
    throw Error(`sinter: ${dir ?? ''}${FILE}: ${(e as Error).message} (built with sinter's Vite plugin, with \`embed: true\` or a \`data-sn-resource\` placeholder?)`);
  }
  // (3: 2, with a page that has remembered parameters, which a layer that does not know them would fill for its plain URL)
  if (m?.version !== 2 && m?.version !== 3) throw Error(`sinter: ${FILE}: version ${m?.version} (this layer reads versions 2 and 3: build and layer from the same sinter release)`);

  const data = (o.data ?? {}) as Record<string, Entry>;
  const origins = (o.origins ?? []).map((x) => x.replace(/\/+$/, ''));
  const upstream = o.upstream?.replace(/\/+$/, '');
  const allowed = (url: string) => origins.some((x) => url.startsWith(x) && /^([/?]|$)/.test(url.slice(x.length)));
  const sameOrigin = (url: string) => url[0] == '/' && url[1] != '/';

  // every placeholder has a source; every name is a placeholder's
  const problems: string[] = [];
  const names = new Set(m.pages.flatMap((p) => p.data.flatMap((s) => [s.resource, `${p.file}:${s.resource}`])));
  for (const n of Object.keys(data)) if (!names.has(n)) problems.push(`\`${n}\`: no page of the build has a placeholder for it`);
  for (const p of m.pages) for (const s of p.data) {
    if (data[`${p.file}:${s.resource}`] ?? data[s.resource]) continue;
    const first = typeof s.src?.[0] == 'string' ? s.src[0] : '';
    const why = s.src == null ? 'the build could not describe its request (its `src` calls a helper, or reads something other than `$url`)'
      : s.when === true ? 'its `when` is a condition only the browser can evaluate'
      : sameOrigin(first) || allowed(first) ? null
      : `\`${first}…\` is on an origin not allowed with \`origins\``;
    if (why) problems.push(`${p.file}: \`${s.resource}\`: ${why}; add \`${s.resource}: (req) => …\` or \`${s.resource}: 'skip'\` to \`data\``);
  }
  if (problems.length) throw Error(`sinter: ${problems.length} placeholder(s) have no source:\n  ${problems.join('\n  ')}`);

  // the helpers the server runs: the module given, else the build's from `dir`; without one, their placeholders stay empty
  let helpers: ComputeModule | null = null;
  if (o.compute) helpers = o.compute;
  else if (o.compute == null && dir != null && m.compute?.module) {
    const file = m.compute.module;
    const url = dir instanceof URL ? new URL(file, dir) : (await import('node:url')).pathToFileURL((await import('node:path')).resolve(dir, file));
    try {
      helpers = await import(/* @vite-ignore */ url.href);
    } catch (e) {
      throw Error(`sinter: ${url.href}: the build's helpers module could not be imported: ${(e as Error)?.message ?? e} (build and layer from the same build; \`compute: false\` serves the pages without it)`);
    }
  }
  if (helpers && typeof helpers.compute != 'function') throw Error('sinter: `compute`: not the build\'s sinter-compute.mjs (it exports no `compute` function)');
  const computeMaxBytes = o.computeMaxBytes ?? 131072;
  if (typeof computeMaxBytes != 'number' || !(computeMaxBytes >= 0)) throw Error(`sinter: \`computeMaxBytes\`: ${String(computeMaxBytes)} is not a number of bytes (0 or more; the default is 131072)`);

  const pages: Page[] = await Promise.all(m.pages.map(async (p) => ({ file: p.file, paths: p.paths, ...(p.arrays ? { arrays: p.arrays } : {}), ...(p.remember ? { remember: p.remember } : {}), ...split(p.file, text(await read(p.file)), p.data, helpers ? p.compute : undefined) })));
  const routes = m.routes ?? [];
  const locales = m.locales && { ...m.locales, at: m.locales.at ?? '/' };
  // tenants on their own domains (docs/static-pages.md#a-site-per-tenant-axes): a request on one whose first segment is
  // one of its folder's (`de`, `about`, `sitemap.xml`; `/` too) is that folder's; any other (the shared assets, an API) the site's
  const hosts = m.origins ?? {};
  const forward = (o.forward ?? ['cookie', 'authorization', 'accept-language']).map((h) => h.toLowerCase());
  const timeout = o.timeout ?? 500, rememberTimeout = o.rememberTimeout ?? 200, maxBytes = o.maxBytes ?? 2 << 20, stream = o.stream ?? true;
  const cacheControl = o.cacheControl ?? 'private, no-cache';
  const tail = errorTail(o.errorText ?? 'Error, please retry later.', o.errorRedirect);
  const streamTail = enc.encode('</script>' + tail), errorDoc = enc.encode('<!DOCTYPE html><html><head><meta charset="utf-8">' + tail);
  const fetchFn = o.fetch ?? fetch;
  const onError_ = o.onError ?? ((f) => console.warn(`sinter: ${f.page}: \`${f.resource}\`: ${f.url ?? ''} ${f.reason}; the page ends with the error text`));
  const onComputeError_ = o.onComputeError ?? ((f) => console.warn(`sinter: ${f.page}: helper job ${f.fn}: ${f.reason}; the browser computes it instead`));
  const onError = (f: Parameters<typeof onError_>[0]) => hook('onError', onError_, f);
  const onComputeError = (f: Parameters<typeof onComputeError_>[0]) => hook('onComputeError', onComputeError_, f);

  // the page for a path: the first, in the manifest's order, with a path that matches
  const pageRules = pages.flatMap((p, i) => p.paths.map((pattern) => ({ pattern, exact: false, i })));
  const pageAt = table(pageRules);
  const pageOf = (path: string) => { const k = pageAt(path); return k == Infinity ? null : pages[pageRules[k]!.i]!; };
  // the rule for a path: a redirect for exactly its `from`, a rewrite for a path its pattern matches; the first in order
  const routeAt = table(routes.map((r) => ({ pattern: r.from, exact: r.status != 200 })));
  const routeOf = (path: string) => { const k = routeAt(path); return k == Infinity ? undefined : routes[k]; };

  // the build's files that are the server's, not the site's: never served, under any spelling a static handler behind
  // the layer may read as one of them (percent-encoded, in other case, with `\\`, doubled or trailing slashes, `.`
  // segments, trailing dots or spaces or `::$DATA`, which Windows ignores), in any folder: the layer has no notion of a
  // base path, and a build under one (Vite's `base`) has them in that folder
  const secret = [...new Set([FILE, 'sinter-embed.d.ts', 'sinter-compute.mjs', 'sinter-compute-worker.mjs', m.compute?.module, m.compute?.worker]
    .filter((x): x is string => typeof x == 'string' && x != '').map((x) => x.slice(x.lastIndexOf('/') + 1).toLowerCase()))];
  const hidden = (path: string) => {
    let p = path.toLowerCase();
    // the common case, a path that cannot name one: no escape, no `\\`, none of the names
    if (!p.includes('%') && !p.includes('\\') && !secret.some((x) => p.includes(x))) return false;
    try { p = decodeURIComponent(path).toLowerCase(); } catch { return false; }
    // as a file server resolves it: `..` (which only a decoded `%2f..` can still hold here) goes up one
    const segments: string[] = [];
    for (const x of p.replace(/\\/g, '/').split('/')) { if (x == '..') segments.pop(); else if (x != '' && x != '.') segments.push(x); }
    const last = segments[segments.length - 1];
    return last != null && secret.includes(last.replace(/::\$data$/, '').replace(/[. ]+$/, ''));
  };

  /** a response's body, if it is a 2xx JSON one within maxBytes; else why not */
  async function body(res: Response, own = false): Promise<Uint8Array | string> {
    if (!res.ok) { await res.body?.cancel(); return `status ${res.status}`; }
    if (!isJson(res.headers.get('content-type'))) { await res.body?.cancel(); return 'not JSON'; }
    const length = res.headers.get('content-length');
    if (Number(length ?? 0) > maxBytes) { await res.body?.cancel(); return `over ${maxBytes} bytes`; }
    if (!res.body) return new Uint8Array();
    // on Bun, in one piece when the size is known to fit, or the response is the app's own (in-process),
    // checked once it is in: its bytes() is native, where reading the stream gives a 17 KB body in two
    // chunks to join in JavaScript (twice the time). Node's bytes() is undici's stream reading in
    // JavaScript, slower than the loop below
    if (BUN && (own || length != null)) {
      const all = await res.bytes();
      return all.length > maxBytes ? `over ${maxBytes} bytes` : all;
    }
    const chunks: Uint8Array[] = [];
    let n = 0;
    for (const reader = res.body.getReader(); ;) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > maxBytes) { await reader.cancel(); return `over ${maxBytes} bytes`; }
      chunks.push(value);
    }
    if (chunks.length == 1) return chunks[0]!;
    const out = new Uint8Array(n);
    let at = 0;
    for (const c of chunks) { out.set(c, at); at += c.length; }
    return out;
  }

  /** a resolver's value as JSON bytes, null for none */
  async function value(v: unknown): Promise<Uint8Array | string | null> {
    if (v == null) return null;
    if (v instanceof Response) return body(v);
    if (typeof v == 'string') return enc.encode(v);
    if (v instanceof Uint8Array) return v;
    if (v instanceof ArrayBuffer) return new Uint8Array(v);
    return enc.encode(JSON.stringify(v));
  }

  function forwarded(from: Headers) {
    const h = new Headers({ accept: 'application/json' });
    for (const n of forward) { const v = from.get(n); if (v != null) h.set(n, v); }
    return h;
  }

  /** the data for one placeholder; never rejects. `own`: the static headers of the resource's API (`sinter({ apis })`); `quiet`: a failure is not the page's */
  async function fill(req: PlaceholderRequest, api: Handler, rest: any[], own?: Record<string, string>, quiet?: boolean): Promise<Fill> {
    const withOwn = (h: Headers) => { for (const k in own) h.has(k) || h.set(k, own[k]!); return h; };
    const entry = data[`${req.page}:${req.resource}`] ?? data[req.resource];
    let got: Uint8Array | string | null;
    try {
      if (entry === 'skip') return null;
      if (entry) got = await value(await entry(req));
      else if (req.url == null) return null; // no request at this URL (its `when` does not hold)
      else if (sameOrigin(req.url)) {
        const init = { headers: withOwn(forwarded(req.request.headers)), signal: req.signal };
        got = upstream != null ? await body(await fetchFn(upstream + req.url, init)) : await body(await api(new Request(originOf(req.request.url) + req.url, init), ...rest), true);
      } else if (allowed(req.url)) got = await body(await fetchFn(req.url, { headers: withOwn(new Headers({ accept: 'application/json' })), signal: req.signal }));
      else return null;
    } catch (e) {
      if (req.signal.aborted) return 504;
      got = threw(e);
    }
    if (got == null || got instanceof Uint8Array) return got && escape(got);
    if (!quiet) onError({ page: req.page, resource: req.resource, url: req.url, reason: got });
    return 502;
  }

  /**
   * a helper's result, once the data it needs is in: its placeholder's JSON, or null (the browser computes
   * it). Never a failure: a page whose data failed ends at that data. `parsed`: the page's data as values,
   * each parsed once for all of the page's jobs
   */
  async function run(page: string, job: Job, needs: number[], fills: Array<Promise<Fill>>, parsed: unknown[]): Promise<Fill> {
    // never rejects: its promise is made at once and awaited only when the page reaches its placeholder, if ever
    try {
      const got = await Promise.all(needs.map((k) => fills[k]!));
      const result = ((): string | Uint8Array | null => {
        let size = 0;
        for (const f of got) {
          // its data failed (the page ends there), or is left to the browser (a skip, a `when` that does not hold): nothing to report
          if (typeof f == 'number' || f == null) return null;
          size += f.length;
        }
        // the helper runs in this thread: a large input (often what the site's users wrote) could hold it for long
        if (size > computeMaxBytes) return `its data is over ${computeMaxBytes} bytes`;
        const data: unknown[] = [];
        for (let n = 0; n < needs.length; n++) {
          const f = got[n] as Uint8Array, k = needs[n]!;
          if (!(k in parsed)) {
            try { parsed[k] = JSON.parse(dec.decode(f)); } catch (e) { return `\`${job.needs[n]}\` is not JSON (${(e as Error).message})`; }
          }
          data.push(parsed[k]);
        }
        let out: unknown;
        try { out = helpers!.compute(job.fn, data); } catch (e) { return threw(e); }
        if (out == null) return 'no result (its arguments have no key, or its result is not JSON)';
        if (typeof out != 'string') {
          // a module that returned a promise: its rejection, later, must not end the process
          try { if (typeof (out as PromiseLike<unknown>)?.then == 'function') Promise.resolve(out).catch(() => {}); } catch { /* not a thenable */ }
          return 'the module returned no text';
        }
        const bytes = enc.encode(out);
        return bytes.length > maxBytes ? `its result is over ${maxBytes} bytes` : escape(bytes);
      })();
      if (result == null || result instanceof Uint8Array) return result;
      onComputeError({ page, fn: job.fn, reason: result });
    } catch (e) {
      try { console.error(`sinter: ${page}: helper job ${job.fn}: ${threw(e)}`); } catch { /* nothing more to do */ }
    }
    return null;
  }

  const pageHeaders = { 'content-type': 'text/html; charset=utf-8', 'cache-control': cacheControl };

  /** a page with its data: every placeholder fetched in parallel, the page streamed or sent whole */
  function render(request: Request, page: Page, api: Handler, rest: any[]): Response | Promise<Response> {
    // what the page shows at its URL without a query is the visitor's, by the cookie
    const rm = page.remember && !new URL(request.url).search ? page.remember : null;
    const headers = rm ? { ...pageHeaders, vary: 'Cookie' } : pageHeaders;
    if (request.method == 'HEAD') return new Response(null, { status: 200, headers });
    const paramsAt = (url: string) => lists(url, page.arrays ?? [], readUrl(url, page.paths)) as Params;
    // `data-sn-remember`: the page is filled as if its URL had the parameters the cookie holds, and told so
    const kept = rm ? recall(request.headers.get('cookie') ?? '', rm.cookie, rm.params.join(' ')) : '';
    const plain = paramsAt(request.url), params = kept ? paramsAt(`${request.url.replace(/[?#].*$/, '')}?${kept}`) : plain;
    let head = page.parts[0]!;
    if (page.remember && page.url >= 0) {
      const v = escape(enc.encode(JSON.stringify(kept))), out = new Uint8Array(head.length + v.length);
      out.set(head.subarray(0, page.url));
      out.set(v, page.url);
      out.set(head.subarray(page.url), page.url + v.length);
      head = out;
    }
    // one signal for the page's requests: aborted at the time limit, when the visitor goes away, or when the
    // page ended early. A listener rather than AbortSignal.any, and an abort only while something is still
    // pending, with a reason made once: on most pages nothing is aborted, and that costs nothing
    // A streamed page hears the visitor go from its body's cancel (as a server drops a body): the page
    // request's own signal is not read, since a Node adapter makes a whole undici Request for it (a sixth of
    // a page's time on Node). An unstreamed page has no body yet, so it listens to the signal
    const stop = new AbortController(), signal = stop.signal, visitor = stream ? null : request.signal;
    const left = () => stop.abort(LEFT);
    if (visitor?.aborted) stop.abort(LEFT);
    else visitor?.addEventListener('abort', left, { once: true });
    let pending = page.data;
    // the time limit, for every placeholder together: a resolver that ignores its signal does not hold the page
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<Fill>((ok) => { timer = setTimeout(() => { stop.abort(LATE); ok(504); }, timeout); });
    // the data that depends on what the page remembered (a resolver's may): no URL the visitor asked for, so a slow or failed
    // one (an account that is gone) is left to the browser, whose page forgets what is refused (src/remember.ts)
    const loose = (s: Placeholder) => !!kept && (!!(data[`${page.file}:${s.resource}`] ?? data[s.resource]) || describedUrl(s, plain) !== describedUrl(s, params));
    let soon: ReturnType<typeof setTimeout> | undefined, slow: Promise<Fill> | undefined;
    const given = () => (slow ??= Promise.race([late.then(() => null), new Promise<null>((ok) => { soon = setTimeout(() => ok(null), rememberTimeout); })]));
    // each placeholder's fill, and whether it is in yet (a promise cannot be asked)
    const got: Fill[] = new Array(page.placeholders.length), has: boolean[] = new Array(page.placeholders.length).fill(false);
    const fills = page.placeholders.map((s, k) => {
      if (s.resource == null) return null as unknown as Promise<Fill>;
      const free = loose(s);
      return Promise.race([fill({ page: page.file, resource: s.resource, url: describedUrl(s, params), params, request, signal }, api, rest, s.headers, free).catch(() => 502 as Fill).then((f) => {
        pending--;
        if (free && typeof f == 'number') f = null;
        got[k] = f;
        has[k] = true;
        return f;
      }), free ? given() : late]);
    });
    // the helpers' results, each as soon as the data it needs is in (the page's time limit applies to that data)
    if (page.data < fills.length) {
      const parsed: unknown[] = [];
      page.placeholders.forEach((s, k) => {
        // (run never rejects; the catch is a backstop, as the promise may never be awaited)
        if (s.resource == null) fills[k] = run(page.file, s.job, s.needs, fills, parsed).catch(() => null).then((f) => { got[k] = f; has[k] = true; return f; });
      });
    }
    // the page is out (or ended early): stop whatever is still fetching
    const done = () => {
      clearTimeout(timer);
      clearTimeout(soon);
      visitor?.removeEventListener('abort', left);
      if (pending > 0) stop.abort(ENDED);
    };
    if (!stream) return whole(page, head, headers, fills, done);
    // the head up to the first placeholder at once; the rest as the data comes in, in order. A pull enqueues
    // all that is ready, then the stream waits: what is ready is sent together (as sinter-axum's body is,
    // and a compressor reading the stream can flush once), not copied into one chunk. A failed placeholder
    // ends the page there: still in the head, inside that placeholder's `<script>`
    let i = -1;
    /** the fill of placeholder `i`, then the page up to the next; false when the page ends here */
    const take = (f: Fill, out: Uint8Array[]) => {
      if (typeof f == 'number') { out.push(streamTail); return false; }
      if (f) out.push(f);
      out.push(page.parts[++i]!);
      return true;
    };
    const body = new ReadableStream<Uint8Array>({
      async pull(c) {
        const out: Uint8Array[] = [];
        let open = true;
        if (i < 0) { i = 0; out.push(head); }
        else open = take(await fills[i]!, out);
        while (open && i < fills.length && has[i]) open = take(got[i]!, out);
        for (const b of out) c.enqueue(b);
        if (!open || i >= fills.length) { done(); c.close(); }
      },
      // the visitor went away
      cancel: () => { if (pending > 0) stop.abort(LEFT); done(); },
    });
    return new Response(body, { status: 200, headers });
  }

  /** an unstreamed page: its status is known once the data is in */
  async function whole(page: Page, head: Uint8Array, headers: Record<string, string>, fills: Array<Promise<Fill>>, done: () => void): Promise<Response> {
    const all = await Promise.all(fills);
    done();
    const failed = all.find((f): f is number => typeof f == 'number');
    if (failed != null) return new Response(errorDoc, { status: failed, headers });
    const parts = [head, ...page.parts.slice(1)];
    let n = 0;
    for (const p of parts) n += p.length;
    for (const f of all) if (f instanceof Uint8Array) n += f.length;
    const out = new Uint8Array(n);
    let at = 0;
    parts.forEach((p, k) => {
      const f = k > 0 ? all[k - 1] : null;
      if (f instanceof Uint8Array) { out.set(f, at); at += f.length; }
      out.set(p, at);
      at += p.length;
    });
    return new Response(out, { status: 200, headers: { ...headers, 'content-length': String(n) } });
  }

  async function handle(request: Request, next: Handler, api: Handler, rest: any[]): Promise<Response> {
    if (request.method != 'GET' && request.method != 'HEAD') return next(request, ...rest);
    let url = new URL(request.url);
    const o = hosts[url.host], first = url.pathname.split('/')[1] ?? '';
    if (o && (first === '' || o.top.includes(first))) {
      url = new URL(`/${o.folder}${url.pathname}${url.search}`, url);
      request = new Request(url, request);
    }
    const path = url.pathname;
    // the manifest and its types describe the app's requests, the helpers' modules are the server's; they are not pages
    if (hidden(path)) return new Response(null, { status: 404 });
    const route = routeOf(path);
    // an unprefixed URL of a site with languages: to the visitor's, temporary, as it differs per visitor
    if (locales && route?.choose) {
      const p = /[:*]/.test(route.from) ? path : route.to;
      const rest_ = p.startsWith(locales.at) ? p.slice(locales.at.length) : p.replace(/^\/+/, '');
      // (a language on its own domain: there, without its segment)
      const lang = choose(locales, request.headers), d = locales.domains?.[lang];
      return new Response(null, { status: 302, headers: { location: d ? `${d}${locales.at}${rest_}${url.search}` : `${locales.at}${segmentOf(lang, locales)}/${rest_}${url.search}`, vary: 'Cookie, Accept-Language' } });
    }
    // an old file URL: a permanent redirect to the page's URL, with the query
    if (route && route.status != 200) return new Response(null, { status: route.status >= 300 && route.status < 400 ? route.status : 301, headers: { location: route.to + url.search } });
    const page = pageOf(path);
    if (page) return render(request, page, api, rest);
    // a path a page declares, for a page without embedded data: its file, as a host's rewrite serves it
    if (route?.file) return next(new Request(new URL('/' + route.file + url.search, url), request), ...rest);
    return next(request, ...rest);
  }

  return {
    fetch: (request, next, ...rest) => handle(request, next, o.api ?? next, rest),
    wrap: (handler) => (request, ...rest) => handle(request, handler, o.api ?? handler, rest),
  };
}
