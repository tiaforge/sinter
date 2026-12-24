// A build of many pages compiles them in worker threads, several at once (`compileAsync` in vite.ts): the walk of a page is
// all this thread's time otherwise. A worker (compile-worker.ts) compiles as this thread would, with its own of what a
// build's pages share (`units`, `templates`, …). What the options' functions do stays here: the worker asks, and waits for
// the answer. The options' data is copied to it, the large ones once, named by a number after that. Whatever a worker cannot
// do (a value that cannot be copied, a compile that throws, a thread that dies) is compiled here instead, so its result, or
// its error, is `compile()`'s own.
import { availableParallelism } from 'node:os';
import { MessageChannel, type MessagePort, type Worker } from 'node:worker_threads';
import type { compile as Compile, describedPrefetch, moduleWith, SourceMap } from './compiler/index.js';
import { frozenPlain, plainData } from './compiler/plain-data.js';
import type { Switches } from './compiler/proc.js';
import type { CompileOptions, CompileResult } from './compiler/types.js';
import type { HelpersCode } from './helpers-code.js';
import { threadOf } from './own-worker.js';

/** a value sent before (`id`), or now (`v` too) */
export interface Ref { id: number; v?: unknown }
type Collections = Array<[string, { key: string; value: Ref }]>;
type PerCollections = Array<[string, { key: string; per: string[]; values: Array<[string, Ref]> }]>;
type Namespaces = Record<string, Record<string, unknown> & { entries: Ref; formatFn: boolean; inlineFn: boolean }>;
/** a page to compile: its options as data */
export interface Job {
  page: number;
  /** the build's number: another one starts the worker's shared tables afresh */
  build: number;
  html: string;
  opts: Record<string, unknown>;
  /** options that are large or the same for every page, and what of `page` and `axes` is an entry of a collection */
  refs: Record<string, Ref>;
  entry: { page?: Entry; axes?: Array<Entry | null> };
  collections?: Collections;
  perCollections?: PerCollections;
  contentNs?: Namespaces;
  /** the options that are functions, the helpers there are (null: none could be loaded), and whether calls are logged */
  fns: string[];
  helpers: { id: number; names?: string[] } | null | undefined;
  log: boolean;
  /** the number of `track`, the same for each entry of a template */
  track: number | undefined;
}
/** a build that starts: its number, and the files it has read */
export interface Given { build: number; files: Array<[string, string]> }
/** an entry of a collection: the list's number and its place */
export type Entry = [list: number, at: number];
export interface Done {
  page: number;
  out: CompileResult;
  log: Array<Parameters<NonNullable<CompileOptions['foldLog']>>>;
  /** `prefetchLater`: its description, and its module with the other `prefetch` */
  later: { described: ReturnType<typeof describedPrefetch>; other: ReturnType<typeof moduleWith> } | null;
  /** files it read that this worker had read before, and with `track`, the collections it read, and the track's */
  read: string[];
  names: string[];
  track: { list?: unknown; read: string[] } | null;
}
export type Said = Done | { page: number; failed: true } | { page: number; ask: string; args: unknown[] };
/** a function's answer (`same`: a helper's, called twice as the compiler does, gave one frozen object); `odd`: no plain data */
export type Answer = { v: unknown; same?: boolean } | { odd: true } | { e: string; name: string };

/** what each build's pages share, which each worker has of its own */
const SHARED = new Set(['templates', 'definitions', 'units', 'componentCache', 'globCache']);
const FUNCTIONS = ['readFile', 'listFiles', 'lazyScript', 'lazyModule', 'componentCss', 'normalLineHeight', 'zeroWidth', 'eventSenders'] as const;
/** in a module written with the other `prefetch`: where its name goes */
export const OTHER_PREFETCH = '\0sinter-prefetch';

/** pages enough that starting the threads is worth it: each loads the compiler, and is slow until it is warm */
const MANY = 300;
/** pages few enough to compile here while no thread runs: an incremental build has the others from the last one, and a thread takes longer to load than these to compile */
const FEW = 32;
/** How many threads a build of so many pages compiles in; 0: this one. */
export function threadsFor(pages: number): number {
  const env = process.env as Switches, asked = env.SN_THREADS;
  if (asked !== undefined && asked !== '') return Math.max(0, Math.min(32, Math.trunc(Number(asked)) || 0));
  // (what the audits and the logs count is this thread's)
  if (process.env.VITEST || Object.keys(process.env).some((k) => /^SN_.*(?:AUDIT|VERIFY|STATS|LOG)$/.test(k))) return 0;
  const cores = availableParallelism();
  return pages < MANY || cores < 3 ? 0 : Math.min(8, cores - 1);
}

interface Thread { worker: Worker; port: MessagePort; lock: Int32Array; sent: Set<number>; page: number }
interface Page { options: CompileOptions; html: string; done: (m: Done) => void; here: () => void; few: () => void }
type Later = { described: ReturnType<typeof describedPrefetch>; given: string | null; other: ReturnType<typeof moduleWith> };

/** the member of the helpers that code names `fmt` or `ns$fmt` */
export function helperOf(values: Record<string, unknown>, key: string): unknown {
  const i = key.indexOf('$');
  return i <= 0 ? values[key] : (values[key.slice(0, i)] as Record<string, unknown> | undefined)?.[key.slice(i + 1)];
}

export class CompilePool {
  private readonly threads: Thread[] = [];
  private readonly idle: Thread[] = [];
  private readonly queue: number[] = [];
  private readonly pages = new Map<number, Page>();
  private readonly ids = new WeakMap<object, number>();
  private readonly entryOf = new WeakMap<object, Entry>();
  private readonly later = new WeakMap<CompileResult, Later>();
  /** pages compiled on this thread after all */
  here = 0;
  private last = 0;
  private build = 0;
  /** no thread runs yet, and pages wait: how many is seen once this turn has asked for all it does */
  private soon: NodeJS.Immediate | null = null;

  /** `few`: so many pages or fewer are compiled here while no thread runs (`SN_THREADS` given: none, it asks for threads) */
  constructor(private readonly size: number, private readonly own: typeof Compile, private readonly few = (process.env as Switches).SN_THREADS ? 0 : FEW) {}

  /** what the threads run their own helpers from; null: they ask for each call */
  private helpers: HelpersCode | null = null;

  /** the files the build has read, for the threads (`begin`) */
  private files: Array<[string, string]> = [];

  /**
   * A build that will ask for so many pages: what its pages share is made anew, and the threads start now, not at its
   * first page, so that they load the compiler while this thread still reads the project. `files`: those the build has
   * read, which a thread then need not ask for one by one (a folder of posts, read by every thread).
   */
  begin(pages: number, files: Array<[string, string]>): void {
    this.build++;
    this.files = files;
    for (const t of this.threads) t.worker.postMessage(this.given());
    if (pages > this.few) while (this.threads.length < Math.min(this.size, pages)) this.start();
  }
  private given(): Given { return { build: this.build, files: this.files }; }
  /** the helpers of the pages from now on (`HelpersCode`): each thread runs an instance of its own */
  ownHelpers(helpers: HelpersCode | null): void {
    this.helpers = helpers;
    for (const t of this.threads) t.worker.postMessage({ load: helpers });
  }

  /** `compile(html, options)`, in a worker; `read`: told each file the page read that was not asked for again */
  compile(html: string, options: CompileOptions, read?: (file: string) => void): Promise<CompileResult> {
    return new Promise((resolve, reject) => {
      const page = ++this.last, few = () => { try { resolve(this.own(html, options)); } catch (e) { reject(e); } };
      this.pages.set(page, {
        html, options,
        done: (m) => resolve(this.taken(m, options, read)),
        here: () => { this.here++; few(); },
        few,
      });
      this.queue.push(page);
      if (!this.threads.length) { this.soon ??= setImmediate(() => this.first()); return; }
      if (this.threads.length < this.size) this.start();
      this.next();
    });
  }
  /** the pages asked for before any thread runs: a few are compiled here, more start the threads */
  private first(): void {
    this.soon = null;
    if (this.queue.length <= this.few) {
      for (const page of this.queue.splice(0)) { const p = this.pages.get(page); this.pages.delete(page); p?.few(); }
      return;
    }
    while (this.threads.length < this.size) this.start();
    this.next();
  }
  describedPrefetch(out: CompileResult) { return this.later.get(out)?.described ?? null; }
  /** (none: compiled on this thread, or with two that both name a module) */
  moduleWith(out: CompileResult, prefetch: string | null): { module: string; map?: SourceMap } | null {
    const l = this.later.get(out);
    if (!l) return null;
    if (prefetch === l.given) return { module: out.module, ...(out.map ? { map: out.map } : {}) };
    if (!l.other || (prefetch && l.given)) return null;
    return prefetch ? { ...l.other, module: l.other.module.replace(JSON.stringify(OTHER_PREFETCH), () => JSON.stringify(prefetch)) } : l.other;
  }
  stop(): void {
    for (const t of this.threads.splice(0)) { t.port.close(); void t.worker.terminate(); }
    this.idle.length = 0;
    if (this.soon) { clearImmediate(this.soon); this.soon = null; }
    for (const p of [...this.pages.values()]) p.here();
    this.pages.clear();
    this.queue.length = 0;
  }

  private start(): void {
    const { port1, port2 } = new MessageChannel(), lock = new Int32Array(new SharedArrayBuffer(4));
    const worker = threadOf('compile-worker', { port: port2, lock }, [port2]);
    const t: Thread = { worker, port: port1, lock, sent: new Set(), page: 0 };
    worker.on('message', (m: Said) => {
      if ('ask' in m) { this.answer(t, m); return; }
      const p = this.pages.get(m.page);
      this.pages.delete(m.page);
      t.page = 0;
      this.idle.push(t);
      this.next();
      if ('failed' in m) p?.here(); else p?.done(m);
    });
    // it cannot start, or it died: its page is compiled here, and the others' by the threads there are, or here
    const gone = () => {
      const at = this.threads.indexOf(t);
      if (at < 0) return;
      this.threads.splice(at, 1);
      const free = this.idle.indexOf(t);
      if (free >= 0) this.idle.splice(free, 1);
      if (!this.threads.length) { this.stop(); return; }
      const p = this.pages.get(t.page);
      this.pages.delete(t.page);
      p?.here();
    };
    worker.on('error', gone);
    worker.on('exit', gone);
    worker.unref();
    worker.postMessage(this.given());
    if (this.helpers) worker.postMessage({ load: this.helpers });
    this.threads.push(t);
    this.idle.push(t);
  }

  private next(): void {
    while (this.idle.length && this.queue.length) {
      const page = this.queue.shift()!, p = this.pages.get(page);
      if (!p) continue;
      const t = this.idle.pop()!;
      t.page = page;
      t.worker.ref();
      const had = new Set(t.sent);
      try { t.worker.postMessage(this.job(t, page, p)); } catch {
        // (an option that cannot be copied)
        t.sent.clear();
        for (const id of had) t.sent.add(id);
        this.pages.delete(page);
        this.idle.push(t);
        p.here();
      }
    }
    for (const t of this.idle) t.worker.unref();
  }

  private idOf(v: object): number {
    let id = this.ids.get(v);
    if (id === undefined) this.ids.set(v, (id = ++this.last));
    return id;
  }
  private job(t: Thread, page: number, { html, options: o }: Page): Job {
    const ref = (v: object): Ref => {
      const id = this.idOf(v);
      if (t.sent.has(id)) return { id };
      t.sent.add(id);
      return { id, v };
    };
    const list = (v: readonly unknown[]): Ref => {
      const id = this.idOf(v);
      if (!t.sent.has(id)) v.forEach((x, i) => { if (x && typeof x === 'object') this.entryOf.set(x, [id, i]); });
      return ref(v);
    };
    const job: Job = { page, build: this.build, html, opts: {}, refs: {}, entry: {}, fns: FUNCTIONS.filter((k) => o[k]), helpers: undefined, log: !!o.foldLog, track: o.track && this.idOf(o.track) };
    if (o.collections) job.collections = [...o.collections].map(([n, c]) => [n, { key: c.key, value: list(c.value) }]);
    if (o.perCollections) job.perCollections = [...o.perCollections].map(([n, c]) => [n, { key: c.key, per: c.per, values: [...c.values].map(([k, v]) => [k, list(v)]) }]);
    if (o.contentNs) job.contentNs = Object.fromEntries(Object.entries(o.contentNs).map(([n, x]) => [n, { ...x, entries: ref(x.entries), formatFn: !!x.formatFn, inlineFn: !!x.inlineFn }]));
    if (o.helperValues === null) job.helpers = null;
    else if (o.helperValues) {
      const values = o.helperValues, id = this.idOf(values), all = [...o.helpers.names, ...Object.entries(o.helpers.namespaces ?? {}).flatMap(([ns, x]) => x.members.map((m) => `${ns}$${m}`))];
      job.helpers = { id, ...(t.sent.has(id) ? {} : { names: all.filter((k) => typeof helperOf(values, k) === 'function') }) };
      t.sent.add(id);
    }
    for (const [k, v] of Object.entries(o)) {
      if (v === undefined || typeof v === 'function' || SHARED.has(k) || ['collections', 'perCollections', 'contentNs', 'helperValues', 'track'].includes(k)) continue;
      if (k === 'images') { const { info: _i, url: _u, ...rest } = o.images!; job.opts.images = rest; }
      else if (k === 'minify' && typeof o.minify === 'object' && o.minify.styles) job.refs.minifyStyles = ref(o.minify.styles);
      else if (k === 'page') {
        // (an entry of a list the page may read is that list's own there too)
        const at = this.entryOf.get(o.page!.value as object);
        if (at && t.sent.has(at[0])) { job.entry.page = at; job.opts.page = { ...o.page!, value: undefined }; } else job.opts.page = v;
      } else if (k === 'axes') {
        const at = o.axes!.map((a) => { const e = this.entryOf.get(a.value as object); return e && t.sent.has(e[0]) ? e : null; });
        job.entry.axes = at;
        job.opts.axes = o.axes!.map((a, i) => (at[i] ? { ...a, value: undefined } : a));
      }
      else if (this.ids.has(v as object)) job.refs[k] = ref(v as object);
      else {
        // (sent by its number from the second page that has it on)
        if (v && typeof v === 'object') this.idOf(v);
        job.opts[k] = v;
      }
    }
    return job;
  }

  private answer(t: Thread, m: { page: number; ask: string; args: unknown[] }): void {
    const o = this.pages.get(m.page)!.options, [what, name] = m.ask.split(':') as [string, string | undefined];
    let a: Answer;
    try {
      const f = what === 'helper' ? (helperOf(o.helperValues!, name!) as (...a: unknown[]) => unknown) : null;
      const v = f ? f(...m.args) : what === 'formatFn' ? o.contentNs![name!]!.formatFn!(m.args[0], m.args[1], m.args[2] as string | null)
        : what === 'inlineFn' ? o.contentNs![name!]!.inlineFn!(m.args[0])
        : what === 'images' ? (o.images as unknown as Record<string, (x: unknown) => unknown>)[name!]!(m.args[0])
        : (o as unknown as Record<string, (...a: unknown[]) => unknown>)[what]!(...m.args);
      a = (what === 'helper' || what === 'formatFn') && !plainData(v) ? { odd: true } : { v };
      if (f && 'v' in a && v && typeof v === 'object' && frozenPlain(v) && f(...m.args) === v) a.same = true;
    } catch (e) { a = { e: String((e as Error)?.message ?? e), name: String((e as Error)?.name ?? 'Error') }; }
    try { t.port.postMessage(a); } catch { t.port.postMessage({ odd: true } satisfies Answer); }
    Atomics.store(t.lock, 0, 1);
    Atomics.notify(t.lock, 0);
  }

  private taken(m: Done, o: CompileOptions, read?: (file: string) => void): CompileResult {
    const { out } = m;
    for (const c of m.log) o.foldLog!(...c);
    for (const f of m.read) read?.(f);
    if (o.track) {
      for (const n of m.names) o.collections?.get(n);
      if (m.track?.list !== undefined) o.track.list ??= m.track.list as NonNullable<typeof o.track.list>;
      for (const n of m.track?.read ?? []) o.track.read.add(n);
    }
    // (the functions are these)
    if (o.contentNs && out.contentNs) out.contentNs = Object.fromEntries(Object.entries(o.contentNs).map(([n, x]) => { const e = out.contentNs![n]?.entries; return [n, e ? { ...x, entries: e } : x]; }));
    else if (o.contentNs) out.contentNs = o.contentNs;
    if (m.later) this.later.set(out, { ...m.later, given: o.prefetch ?? null });
    return out;
  }
}
