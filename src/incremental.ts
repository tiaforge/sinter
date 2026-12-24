// Incremental builds (docs/incremental-builds.md): a build keeps what it compiled each page to, in
// `node_modules/.cache/sinter/pages`, with everything the compile read; the next build takes a page from there when none
// of it changed. This is the store and the comparison; the plugin (vite.ts) says what a page is compiled with.
//
// A page is taken from the store only when it can be shown to be the same. What a compile reads is:
// - the build itself (`epochOf`): the versions of sinter, Vite and Node, the installed packages, the Vite config and
//   sinter's options, the environment, and every script and stylesheet of the project. A change in any of them compiles
//   every page;
// - its options, by their values (`keyOf`): its entry, paths, URLs, stylesheets, languages, components' names. An option
//   the store does not know that holds a function is one it cannot compare, and the page is compiled;
// - its files: its source, layouts, components and `file:` sources, by their text;
// - the collections and `file:` globs it names, whole; except the list a `<html data-sn-for>` page is built over when no
//   page of its template reads more of it than its own entry (`ListTrack`), which is among the options (`page`);
// - its images, by their analysis.
// `SN_INCREMENTAL_AUDIT=1` compiles every page taken from the store too, and fails on the first difference.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { deserialize, serialize } from 'node:v8';
import type { CompileOptions, CompileResult, ListTrack } from './compiler/types.js';
import type { ImageInfo } from './compiler/images.js';
import type { Switches } from './compiler/proc.js';

/** the format of what is kept: another one is another epoch */
const FORMAT = 1;

const sha = (...xs: Array<string | Uint8Array>) => { const h = createHash('sha256'); for (const x of xs) { h.update(String(x.length)); h.update(':'); h.update(x); } return h.digest('base64url'); };
/** a value's digest, by what it holds (its fields in their order, which a loop over them shows); a function, or a value that holds itself, throws */
const digest = (v: unknown) => {
  const out: string[] = [], h = createHash('sha256');
  encode(v, out, 0);
  // (a site's whole list is millions of parts: given to the hash some at a time)
  for (let i = 0, text = ''; i < out.length; i++) { text += `${out[i]!.length}:${out[i]}`; if (text.length > 65536 || i === out.length - 1) { h.update(text); text = ''; } }
  return h.digest('base64url');
};
function encode(v: unknown, out: string[], depth: number): void {
  if (typeof v === 'string') { out.push('s', v); return; }
  if (v === null || typeof v === 'number' || typeof v === 'boolean' || typeof v === 'undefined' || typeof v === 'bigint') { out.push(typeof v, Object.is(v, -0) ? '-0' : String(v)); return; }
  if (typeof v !== 'object') throw new Error(`a ${typeof v}`);
  if (depth > 200) throw new Error('a value nested too deep');
  if (Array.isArray(v)) { out.push('a', String(v.length)); for (const x of v) encode(x, out, depth + 1); return; }
  if (v instanceof Map || v instanceof Set) { out.push(v instanceof Map ? 'm' : 'S', String(v.size)); for (const x of v) encode(x, out, depth + 1); return; }
  if (v instanceof Date || v instanceof RegExp) { out.push('v', v instanceof Date ? String(v.getTime()) : String(v)); return; }
  if (ArrayBuffer.isView(v)) { out.push('b', Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64')); return; }
  const keys = Object.keys(v);
  out.push('o', v.constructor === Object || !v.constructor ? '' : v.constructor.name, String(keys.length));
  for (const k of keys) { out.push(k); encode((v as Record<string, unknown>)[k], out, depth + 1); }
}
const readOr = (f: string): string => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };

/** options that are the same for every page of a build: compared once */
const SHARED = new Set(['root', 'helpers', 'actions', 'config', 'openapi', 'apis', 'complexity', 'expansionLimit', 'componentNames', 'libraries', 'lazy', 'helperFold', 'helperWrites', 'perCollections', 'origins', 'axisLists', 'remoteImages', 'compute']);
/** options that are no input of their own (the build's caches and logs), or whose answers are the epoch's: functions over the project's scripts and options */
const APART = new Set(['readFile', 'listFiles', 'globCache', 'componentCache', 'templates', 'definitions', 'units', 'foldLog', 'headMark', 'track', 'eventSenders', 'lazyModule', 'lazyScript', 'helperValues', 'componentCss', 'prefetch']);
/** options with a comparison of their own (`keyOf`, `Entry`) */
const OWN = new Set(['collections', 'contentNs', 'images', 'styles', 'minify', 'normalLineHeight', 'zeroWidth']);

/** what the plugin compiles a page with, and what the store needs to know of it */
export interface PageCompile {
  /** the page, by its path from the root */
  rel: string;
  /** its source page, and its language: what a template is compiled per */
  source: string;
  locale: string | undefined;
  html: string;
  options: CompileOptions;
  /** what `normalLineHeight` and `zeroWidth` answer from */
  heights?: ReadonlyMap<string, number> | undefined;
  zeros?: ReadonlyMap<string, number | null> | undefined;
  /** compile it whatever is kept: the first entry of each template, whose compile reports what is wrong with the list */
  always: boolean;
}

/** a page as it is kept: what its compile read, and the result */
interface Entry {
  id: string;
  key: string;
  /** its files, by path, with their texts' digests (null: there was none) */
  files: Array<[string, string | null]>;
  /** the lists it names, with their digests; `own`: the one its template is built over */
  lists: Array<[string, string]>;
  own: string | null;
  images: Array<[string, string]>;
  /** the comment that marks where the head scripts go, as that build wrote it (random in each) */
  mark: string;
  /** what its page module imports to request the next page's data; no matter to a page without one (`static`) */
  prefetch: string | null;
  /** the result has the content namespaces it was given */
  ns: boolean;
  out: Omit<CompileResult, 'check' | 'contentNs'>;
}

interface Index {
  epoch: string;
  /** by page, the id of the entry the last finished build wrote or used */
  pages: Map<string, string>;
  /** by template (source and language): its pages read its list whole */
  whole: Map<string, boolean>;
  /** by page kept out of Vite, or that could be: see `Finished` */
  finished: Map<string, Finished>;
}

/** a static page's finished HTML (kept in a file of its own): the bundle's files it names, in order, and what else is in it */
export interface Finished { names: string[]; extra: string }

export interface StoreHost {
  dir: string;
  root: string;
  epoch(): string;
  readFile(path: string): string;
  listFiles(dir: string): string[];
  imageInfo(file: string): ImageInfo | null | undefined;
  /** the page can not be kept, and why (once per reason) */
  refused(why: string): void;
}

export class PageStore {
  /** the pages of this build taken from the store, and those compiled */
  readonly count = { kept: 0, compiled: 0 };
  private index: Index | null = null;
  private readonly now = { pages: new Map<string, string>(), finished: new Map<string, Finished>(), files: new Map<string, string[]>() };
  private readonly tracks = new Map<string, ListTrack>();
  private readonly shared = new Map<string, string>();
  private readonly fileDigests = new Map<string, string | null>();
  /** a glob's files and their digest, once a build: listed for each page, the folder took a time that grew with the square of the entries */
  private readonly globs = new Map<string, { files: Set<string>; digest: string }>();
  private readonly texts = new Map<string, string>();
  private readonly lists = new WeakMap<object, string>();
  private readonly mentions = new Map<string, Mentions>();
  /** the templates with a page taken from the store */
  private readonly reused = new Set<string>();
  private readonly why = new Set<string>();
  constructor(private readonly host: StoreHost) {}

  private path(rel: string, ext = 'page') { return join(this.host.dir, `${createHash('sha256').update(rel).digest('hex').slice(0, 32)}.${ext}`); }

  /** the last finished build's index, if it was of this epoch */
  private last(): Index {
    if (this.index) return this.index;
    const epoch = this.host.epoch();
    try {
      const i = deserialize(readFileSync(join(this.host.dir, 'index'))) as Index;
      if (i.epoch === epoch && i.pages instanceof Map && i.whole instanceof Map && i.finished instanceof Map) return (this.index = i);
    } catch { /* none, or one that does not read */ }
    return (this.index = { epoch, pages: new Map(), whole: new Map(), finished: new Map() });
  }

  private entry(rel: string): Entry | null {
    const id = this.last().pages.get(rel);
    if (id === undefined) return null;
    try {
      const e = deserialize(readFileSync(this.path(rel))) as Entry;
      return e.id === id && Array.isArray(e.files) && typeof e.out?.html === 'string' ? e : null;
    } catch { return null; }
  }

  /** a text's digest, once per text (every page of a site mostly has the same stylesheets) */
  private text(s: string) { let d = this.texts.get(s); if (d === undefined) this.texts.set(s, (d = sha(s))); return d; }
  private file(f: string): string | null {
    let d = this.fileDigests.get(f);
    if (d === undefined) { try { d = sha(this.host.readFile(f)); } catch { d = null; } this.fileDigests.set(f, d); }
    return d;
  }
  private glob(g: { dir: string; match: string }): { files: Set<string>; digest: string } {
    const k = `${g.dir}\0${g.match}`, known = this.globs.get(k);
    if (known) return known;
    const top = g.dir.replace(/\/$/, '') + '/', re = new RegExp(g.match);
    let files: string[] = [];
    try { files = this.host.listFiles(g.dir).filter((f) => f.startsWith(top) && re.test(f.slice(top.length))).sort(); } catch { /* no folder: an empty list */ }
    const found = { files: new Set(files), digest: digest(files.map((f) => [f, this.file(f)])) };
    this.globs.set(k, found);
    return found;
  }

  /** the digest of what a page is compiled with, apart from what it reads by name; throws for an option that cannot be compared */
  private keyOf(c: PageCompile): string {
    const o = c.options as unknown as Record<string, unknown>, parts: string[] = [c.html];
    for (const k of Object.keys(o).sort()) {
      const v = o[k];
      if (v === undefined || APART.has(k) || OWN.has(k)) continue;
      parts.push(k);
      if (!SHARED.has(k)) { parts.push(typeof v === 'string' ? v : digest(v)); continue; }
      let d = this.shared.get(k);
      if (d === undefined) this.shared.set(k, (d = digest(v)));
      parts.push(d);
    }
    const css = (xs: CompileOptions['styles']) => xs?.map((s) => `${s.file}\0${this.text(s.css)}`).join('\0') ?? '-';
    parts.push(css(c.options.styles), css(typeof c.options.minify === 'object' ? c.options.minify.styles : undefined), JSON.stringify(typeof c.options.minify === 'object' ? 1 : c.options.minify ?? 0), digest([c.heights ? [...c.heights] : null, c.zeros ? [...c.zeros] : null]));
    const img = c.options.images;
    if (img) { const { info: _i, url: _u, styles, ...rest } = img; parts.push(css(styles), digest(rest)); }
    const ns = c.options.contentNs;
    if (ns) {
      // (a namespace's formatter is a script of the project or a package: the epoch's)
      const k = `contentNs\0${c.locale ?? ''}`;
      let d = this.shared.get(k);
      if (d === undefined) this.shared.set(k, (d = digest(Object.entries(ns).map(([n, x]) => [n, Object.entries(x).filter(([, v]) => typeof v !== 'function')]))));
      parts.push(d);
    }
    return sha(...parts);
  }

  private listDigest(name: string, o: CompileOptions): string {
    const glob = /^glob:([^\0]*)\0([\s\S]*)$/.exec(name);
    if (glob) return this.glob({ dir: glob[1]!, match: glob[2]! }).digest;
    const l = o.collections?.get(name.slice('content:'.length));
    if (!l) return o.perCollections?.has(name.slice('content:'.length)) ? 'per' : 'none';
    let d = this.lists.get(l.value);
    if (d === undefined) {
      // (a list that cannot be compared is another one in every build)
      try { d = digest([l.key, l.value]); } catch (e) { d = randomId(); this.host.refused(`the entries of \`${name}\` cannot be compared (${String((e as Error)?.message ?? e).split('\n')[0]})`); }
      this.lists.set(l.value, d);
    }
    return d;
  }

  private template(c: PageCompile) { return `${c.source}\0${c.locale ?? ''}`; }

  /** whether a kept page is what this compile would give */
  private holds(e: Entry, c: PageCompile, key: string): boolean {
    if (e.key !== key || e.ns !== !!c.options.contentNs) return false;
    if (!e.out.static && e.prefetch !== (c.options.prefetch ?? null)) return false;
    const whole = this.last().whole.get(this.template(c)) !== false;
    return e.files.every(([f, d]) => this.file(f) === d)
      && e.lists.every(([n, d]) => (n === e.own && !whole) || this.listDigest(n, c.options) === d)
      && e.images.every(([f, d]) => { const i = this.host.imageInfo(f); return i !== undefined && digest(i) === d; });
  }

  /** the images a kept page was compiled with, to be analysed before `compile` asks for them */
  images(rel: string): string[] {
    return this.entry(rel)?.images.map(([f]) => f).filter((f) => this.host.imageInfo(f) === undefined) ?? [];
  }

  /** whether `compile` would take the page from the store */
  kept(c: PageCompile): boolean {
    if (c.always) return false;
    const e = this.entry(c.rel);
    try { return !!e && this.holds(e, c, this.keyOf(c)); } catch { return false; }
  }

  /** the page's result: the kept one when nothing it was compiled from changed, else `run`'s, kept for the next build */
  compile(c: PageCompile, run: (o: CompileOptions) => CompileResult): CompileResult {
    const s = this.begin(c);
    return 'kept' in s ? s.kept : s.end(run(s.options));
  }
  /** the same with a compile that goes on elsewhere, which tells `read` the files it had read before */
  async compileAsync(c: PageCompile, run: (o: CompileOptions, read: (file: string) => void) => Promise<CompileResult>): Promise<CompileResult> {
    const s = this.begin(c);
    return 'kept' in s ? s.kept : s.end(await run(s.options, s.read));
  }
  /** the page's kept result, or the options to compile it with and what then keeps its result */
  private begin(c: PageCompile): { kept: CompileResult } | { options: CompileOptions; read: (file: string) => void; end: (out: CompileResult) => CompileResult } {
    let key: string;
    try { key = this.keyOf(c); } catch (e) {
      const m = `an option that cannot be compared (${String((e as Error)?.message ?? e).split('\n')[0]})`;
      if (!this.why.has(m)) { this.why.add(m); this.host.refused(m); }
      this.count.compiled++;
      return { options: c.options, read: () => {}, end: (out) => out };
    }
    const audit = (process.env as Switches).SN_INCREMENTAL_AUDIT === '1';
    const e = c.always && !audit ? null : this.entry(c.rel), good = e && this.holds(e, c, key) ? e : null;
    if (good && !audit) {
      this.count.kept++;
      this.reused.add(this.template(c));
      this.now.pages.set(c.rel, good.id);
      this.now.files.set(c.rel, [c.source, ...good.files.map(([f]) => f)]);
      return { kept: this.revive(good, c) };
    }
    this.count.compiled++;
    const infos = new Map<string, ImageInfo | null | undefined>(), img = c.options.images;
    const names = new Set<string>(), read = new Set<string>();
    const t = this.template(c);
    let track = this.tracks.get(t);
    if (!track) this.tracks.set(t, (track = { read: new Set() }));
    const end = (out: CompileResult): CompileResult => {
      if (good) {
        const { check: _c, contentNs: _n, ...now } = out;
        const was = this.revive(good, c), { contentNs: _w, ...kept } = was;
        const a = deserialize(serialize(now)) as Record<string, unknown>;
        // (a static page's module is not loaded, whatever it imports)
        const k = [...new Set([...Object.keys(a), ...Object.keys(kept)])].find((x) => !(out.static && /^(?:module|map)$/.test(x)) && !isDeepStrictEqual(a[x], (kept as Record<string, unknown>)[x]));
        if (k) throw new Error(`sinter incremental audit: ${c.rel}: the kept page's \`${k}\` is not what it compiles to now, and nothing it was compiled from changed`);
      }
      // (images it asked about that are analysed next: it is compiled again with them)
      if ([...infos.values()].some((i) => i === undefined) || out.diagnostics.some((d) => d.severity === 'error')) return out;
      // (a namespace loaded per axis: the page's own entries, which the plugin reads from the result)
      if (out.contentNs && out.contentNs !== c.options.contentNs) return out;
      this.keep(c, key, out, { infos, names, read, track });
      return out;
    };
    return { read: (f) => { read.add(f); }, end, options: {
      ...c.options, track,
      readFile: (f) => { read.add(f); return c.options.readFile(f); },
      ...(c.options.collections ? { collections: new Named(c.options.collections, names) } : {}),
      ...(img ? { images: { ...img, info: (f: string) => { const i = img.info(f); infos.set(f, i); return i; } } } : {}),
    } };
  }

  private keep(c: PageCompile, key: string, out: CompileResult, seen: { infos: Map<string, ImageInfo | null | undefined>; names: Set<string>; read: Set<string>; track: ListTrack }) {
    const { check: _c, contentNs, ...plain } = out;
    const globs = (out.globs ?? []).map((g) => ({ name: `glob:${g.dir}\0${g.match}`, ...this.glob(g) }));
    // its files: what the compile says and what it read, but for what a glob lists (the glob's digest has those)
    const files = [...new Set([c.source, ...out.files, ...seen.read])].filter((f) => !globs.some((g) => g.files.has(f))).sort();
    const lists = new Set<string>([...globs.map((g) => g.name), ...[...seen.names].map((n) => `content:${n}`)]);
    // the collections its files name: a definition linked from another page's compile reads none of them again
    let own = seen.track.list ? seen.track.list.glob ? `glob:${seen.track.list.glob.dir}\0${seen.track.list.glob.match}` : seen.track.list.src : null, times = 0;
    for (const f of files) {
      if (!/\.html?$/i.test(f)) continue;
      const m = this.mentioned(f);
      for (const n of m.content) { lists.add(`content:${n}`); if (own === `content:${n}`) times += m.times.get(n)!; }
      if (m.any) for (const n of c.options.collections?.keys() ?? []) lists.add(`content:${n}`);
      // read by a name of its own in another file, or a file of the glob read by itself: not only the entry
      if (own && f !== c.source && seen.track.list && new RegExp(`\\sdata-sn-[\\w-]+="[^"]*(?<![\\w$])${seen.track.list.name.replace(/\$/g, '\\$')}(?![\\w$])`).test(m.text)) own = null;
      if (own?.startsWith('glob:') && m.file) own = null;
    }
    if (own?.startsWith('content:') && times !== 1) own = null;
    const e: Entry = {
      id: '', key, own, prefetch: c.options.prefetch ?? null, mark: c.options.headMark ?? '', ns: !!contentNs || !!c.options.contentNs, out: plain,
      files: files.map((f) => [f, this.file(f)]),
      lists: [...lists].sort().map((n) => [n, this.listDigest(n, c.options)]),
      images: [...seen.infos].map(([f, i]) => [f, digest(i)]),
    };
    try {
      e.id = sha(serialize([e.key, e.files, e.lists, e.images, e.mark, randomId()]));
      write(this.path(c.rel), serialize(e));
      this.now.pages.set(c.rel, e.id);
      this.now.files.set(c.rel, files);
    } catch (err) {
      const m = `what it compiled to cannot be kept (${String((err as Error)?.message ?? err).split('\n')[0]})`;
      if (!this.why.has(m)) { this.why.add(m); this.host.refused(m); }
    }
  }

  private mentioned(f: string): Mentions {
    let m = this.mentions.get(f);
    if (!m) {
      let text = '';
      try { text = this.host.readFile(f); } catch { /* gone: it names nothing */ }
      const times = new Map<string, number>();
      let any = false, file = false;
      for (const x of text.matchAll(/\b(content|file):([^"'\s>]*)/g)) {
        if (x[1] === 'file') { file ||= !/[*?{[]/.test(x[2]!); continue; }
        const n = /^[\w$-]+/.exec(x[2]!)?.[0];
        if (n) times.set(n, (times.get(n) ?? 0) + 1);
        if (!n || /[{}]/.test(x[2]!)) any = true;
      }
      this.mentions.set(f, (m = { content: [...times.keys()], times, any, file, text }));
    }
    return m;
  }

  private revive(e: Entry, c: PageCompile): CompileResult {
    const mark = c.options.headMark ?? '';
    const out = { ...e.out, ...(e.ns && c.options.contentNs ? { contentNs: c.options.contentNs } : {}) } as CompileResult;
    if (e.mark && mark !== e.mark) out.html = out.html.replaceAll(e.mark, mark);
    return out;
  }

  /** the pages whose compile read one of these files are compiled again next time (the type check says something of them) */
  forget(files: ReadonlySet<string>) {
    for (const [rel, fs] of this.now.files) if (fs.some((f) => files.has(f))) { this.now.pages.delete(rel); this.now.finished.delete(rel); }
  }

  /** a static page's finished HTML from the last build, when it was finished with the same `extra` */
  finished(rel: string, extra: string): Finished | null {
    const f = this.last().finished.get(rel);
    return f && f.extra === extra && existsSync(this.path(rel, 'html')) ? f : null;
  }
  finishedHtml(rel: string): string { return readFileSync(this.path(rel, 'html'), 'utf8'); }
  /** keeps a page's finished HTML; without `html`, the one already kept */
  finish(rel: string, f: Finished, html?: string) {
    if (!this.now.pages.has(rel)) return;
    try { if (html !== undefined) write(this.path(rel, 'html'), html); this.now.finished.set(rel, f); } catch { /* compiled by Vite next time */ }
  }

  /** the build finished: what it kept is what the next one starts from, and what no page is any more goes */
  commit() {
    const last = this.last(), whole = new Map(last.whole);
    for (const [t, k] of this.tracks) {
      if (!k.list) { whole.set(t, true); continue; }
      // (while some of its pages are kept, what the builds that compiled them found counts too)
      whole.set(t, k.read.has(k.list.name) || (this.reused.has(t) && last.whole.get(t) !== false));
    }
    const index: Index = { epoch: last.epoch, pages: this.now.pages, whole, finished: this.now.finished };
    try {
      write(join(this.host.dir, 'index'), serialize(index));
      const live = new Set(['index', ...[...index.pages.keys()].map((r) => basename(this.path(r))), ...[...index.finished.keys()].map((r) => basename(this.path(r, 'html')))]);
      for (const f of readdirSync(this.host.dir)) if (!live.has(f) && !f.endsWith('.tmp')) unlinkSync(join(this.host.dir, f));
    } catch { /* a cache: the next build compiles */ }
  }
}

interface Mentions { content: string[]; times: Map<string, number>; any: boolean; file: boolean; text: string }

let count = 0;
const randomId = () => `${process.pid}.${Date.now()}.${count++}`;
/** a file written whole or not at all (another build may write it at the same time) */
function write(to: string, data: string | Uint8Array) {
  const tmp = `${to}.${randomId()}.tmp`;
  mkdirSync(dirname(to), { recursive: true });
  try { writeFileSync(tmp, data); renameSync(tmp, to); } catch (e) { try { unlinkSync(tmp); } catch { /* not written */ } throw e; }
}

/** a map that notes the names it is asked for */
class Named<V> extends Map<string, V> {
  constructor(m: ReadonlyMap<string, V>, private readonly names: Set<string>) { super(); for (const [k, v] of m) super.set(k, v); }
  override get(k: string) { this.names?.add(k); return super.get(k); }
  override has(k: string) { this.names?.add(k); return super.has(k); }
}

const SCRIPT = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/i, STYLE = /\.(?:css|scss|sass|less|styl|stylus|pcss|postcss|sss)$/i;
const CONFIG = /^(?:package\.json|tsconfig[^/]*\.json|\.?postcssrc[^/]*|\.browserslistrc|\.swcrc|\.babelrc[^/]*|\.env[^/]*)$/;
const LOCKS = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', 'node_modules/.package-lock.json', 'node_modules/.modules.yaml', 'node_modules/.yarn-state.yml'];

export interface EpochOptions {
  root: string;
  /** folders of the project that are not its source (the output) */
  skip: string[];
  /** more folders to read as the project's (component libraries outside it), and files (what the helpers module reaches) */
  folders: string[];
  files: string[];
  /** files the content module's loaders read, whose data the collections have */
  content: ReadonlySet<string>;
  /** the content module: what it names is data of the collections too */
  contentModule: string | null;
  /** the config, sinter's options and the environment: compared as text (a function by its source) */
  values: unknown;
  /** sinter's own folder */
  self: string;
}

/**
 * The digest of what every page is compiled with. The project's scripts and stylesheets are in it whole, whatever they
 * are used for: which page a change in one reaches is not worked out. Its other files are, when a script names one.
 */
export function epochOf(o: EpochOptions): string {
  const h = createHash('sha256'), add = (name: string, text: string | Uint8Array) => { h.update(`${name.length}:${name}${text.length}:`); h.update(text); };
  add('format', `${FORMAT} ${process.version} ${process.versions.icu} ${process.versions.v8} ${process.platform} ${process.arch} ${Intl.DateTimeFormat().resolvedOptions().locale} ${Intl.DateTimeFormat().resolvedOptions().timeZone}`);
  add('env', Object.keys(process.env).filter((k) => /^(?:SN_|SINTER_|NODE_ENV$)/.test(k) && k !== 'SN_INCREMENTAL_AUDIT').sort().map((k) => `${k}=${process.env[k]}`).join('\n'));
  const seen = new WeakSet<object>();
  add('values', JSON.stringify(o.values, (_, v) => {
    if (typeof v === 'function') return `function ${String(v)}`;
    if (typeof v === 'bigint' || v instanceof RegExp) return String(v);
    if (v instanceof Map || v instanceof Set) return [...v];
    if (v && typeof v === 'object') { if (seen.has(v)) return '(again)'; seen.add(v); }
    return v;
  }) ?? '');
  // sinter itself: its version, and its text (a linked checkout changes with no version)
  for (const d of [o.self, join(o.self, 'compiler')]) for (const f of list(d)) if (f.isFile() && SCRIPT.test(f.name) && !f.name.endsWith('.d.ts')) add(f.name, readFileSync(join(d, f.name)));
  // the installed packages: the lock files of the project and of the workspaces above it
  for (let d = o.root; ; d = dirname(d)) {
    for (const l of LOCKS) { const f = join(d, l); if (existsSync(f)) add(f, readFileSync(f)); }
    if (dirname(d) === d) break;
  }
  const others: string[] = [], named = new Set<string>(), done = new Set<string>();
  const script = (f: string, text: string) => {
    if (f !== o.contentModule) for (const m of text.matchAll(/["'`]([^"'`\n]*\.[a-z0-9]+)(?:\?[^"'`\n]*)?["'`]/gi)) {
      named.add(basename(m[1]!));
      // (a native addon beside a script the config imports from outside the project: a build of it changes nothing else)
      if (/^\.\.?\/.*\.(?:node|wasm)$/.test(m[1]!) && existsSync(join(dirname(f), m[1]!))) one(join(dirname(f), m[1]!));
    }
    add(f, text);
  };
  const one = (f: string) => {
    if (done.has(f)) return;
    done.add(f);
    if (SCRIPT.test(f)) script(f, readOr(f)); else add(f, existsSync(f) ? readFileSync(f) : '');
  };
  const skip = new Set(o.skip.map((x) => resolve(x)));
  const linkedTo = new Set<string>();
  const walk = (d: string) => {
    for (const e of list(d).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const f = join(d, e.name);
      if (e.isDirectory() || (e.isSymbolicLink() && isFolder(f))) {
        if (e.name === 'node_modules' || e.name.startsWith('.') || skip.has(f)) continue;
        // (a link is followed once: one to a folder above it would never end)
        if (e.isSymbolicLink()) { const r = realpathSync(f); if (linkedTo.has(r)) continue; linkedTo.add(r); }
        walk(f);
        continue;
      }
      if (o.content.has(f)) continue;
      if (SCRIPT.test(e.name) || STYLE.test(e.name) || CONFIG.test(e.name)) one(f); else if (extname(e.name)) others.push(f);
    }
  };
  const folders = new Set([o.root, ...o.folders, ...linked(o.root)].map((x) => resolve(x)));
  for (const d of folders) if (![...folders].some((x) => x !== d && d.startsWith(x + sep) && !d.slice(x.length).includes(`${sep}node_modules${sep}`))) walk(d);
  for (const f of [...o.files].sort()) one(f);
  // (a JSON file a script imports, a text it reads by its name)
  for (const f of others) if (named.has(basename(f))) one(f);
  return h.digest('base64url');
}

const list = (d: string) => { try { return readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const isFolder = (f: string) => { try { return !!readdirSync(f); } catch { return false; } };

/** the project's packages that are links to folders outside `node_modules` (workspaces), which no lock file has the text of */
function linked(root: string): string[] {
  const out: string[] = [];
  let deps: string[] = [];
  try { const j = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')); deps = Object.keys({ ...j.dependencies, ...j.devDependencies, ...j.optionalDependencies, ...j.peerDependencies }); } catch { /* none */ }
  for (const n of deps) for (let d = root; ; d = dirname(d)) {
    const f = join(d, 'node_modules', n);
    try { if (lstatSync(f).isSymbolicLink()) { const r = realpathSync(f); if (!r.includes(`${sep}node_modules${sep}`)) out.push(r); break; } if (existsSync(f)) break; } catch { /* not here */ }
    if (dirname(d) === d) break;
  }
  return out;
}
