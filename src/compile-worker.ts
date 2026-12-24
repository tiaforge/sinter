// A build's page compiled in a worker thread (compile-pool.ts, which says what crosses): `compile()` over the options as
// this thread has them. The functions among them ask the build's thread, and this one waits for each answer.
import { parentPort, receiveMessageOnPort, workerData, type MessagePort } from 'node:worker_threads';
import { helperOf, OTHER_PREFETCH, type Answer, type Done, type Entry, type Given, type Job, type Ref, type Said } from './compile-pool.js';
import { compile, describedPrefetch, moduleWith } from './compiler/index.js';
import { deepFreeze } from './compiler/plain-data.js';
import type { CompileOptions } from './compiler/types.js';
import { hashOf } from './fold-cross.js';
import { runHelpers, type HelpersCode } from './helpers-code.js';

const { port, lock } = workerData as { port: MessagePort; lock: Int32Array };
/** what a helper gives here that is no plain data there: no plain data either */
class NotPlain {}

/** what the pages of a build share, on this thread */
const tables = () => ({ templates: new Map(), definitions: new Map(), units: new Map(), componentCache: new Map(), globCache: new Map() }) as Pick<CompileOptions, 'templates' | 'definitions' | 'units' | 'componentCache' | 'globCache'>;
let build = -1, shared = tables();
/** the files read, those there are not (with the error reading one gave), and the components' stylesheets */
const files = new Map<string, string>(), missing = new Map<string, unknown>(), sheets = new Map<string, string>();
const tracks = new Map<number, NonNullable<CompileOptions['track']>>();
/** the values given by their number, and the helpers */
const kept = new Map<number, unknown>();

const say = (m: Said) => parentPort!.postMessage(m);
let page = 0;
function reply(what: string, args: unknown[]): Answer {
  Atomics.store(lock, 0, 0);
  say({ page, ask: what, args });
  // (the notice of the answer before this one can come late, and end this wait: the answer is there once the lock says so)
  while (Atomics.load(lock, 0) === 0) Atomics.wait(lock, 0, 0);
  return (receiveMessageOnPort(port) as { message: Answer }).message;
}
function given(a: Answer): unknown {
  if ('e' in a) { const e = new Error(a.e); e.name = a.name; throw e; }
  return 'odd' in a ? new NotPlain() : a.v;
}
const ask = (what: string) => (...args: unknown[]) => given(reply(what, args));

/**
 * A helper. The compiler calls each twice, to see that it gives the same (prerender.ts `helperCalls`): one that gave the one
 * frozen object both times there (a `memo()`'s) is asked once, and gives one frozen object here.
 */
function helper(key: string) {
  let last: { args: unknown[]; v: unknown } | null = null;
  return (...args: unknown[]) => {
    const l = last;
    last = null;
    if (l && l.args.length === args.length && l.args.every((a, i) => Object.is(a, args[i]))) return l.v;
    const a = reply(`helper:${key}`, args), v = given(a);
    if ('same' in a && a.same) last = { args, v: deepFreeze(v as object) };
    return v;
  };
}
function helpers(names: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of names) {
    const i = k.indexOf('$');
    if (i <= 0) out[k] = helper(k); else ((out[k.slice(0, i)] ??= {}) as Record<string, unknown>)[k.slice(i + 1)] = helper(k);
  }
  return out;
}

/**
 * This thread's own instance of the helpers module, run from the code the build's instance was: a helper's result is then
 * used where it is made, not copied here. Null: there is none (yet), and the helpers are asked for. What an instance
 * keeps between calls cannot show: a helper whose results depend on it fails the build's cross-check (fold-cross.ts).
 */
let own: Promise<Record<string, unknown> | null> | null = null, ownHelpers: Record<string, unknown> | null = null;

const valueOf = (r: Ref) => { if ('v' in r) kept.set(r.id, r.v); return kept.get(r.id); };
const entryAt = ([list, at]: Entry) => (kept.get(list) as unknown[])[at];

/** collections that note which are read */
class Noted<V> extends Map<string, V> {
  constructor(m: Array<[string, V]>, private readonly names: Set<string>) { super(); for (const [k, v] of m) super.set(k, v); }
  override get(k: string) { this.names?.add(k); return super.get(k); }
  override has(k: string) { this.names?.add(k); return super.has(k); }
}

function optionsOf(j: Job, seen: { log: Done['log']; read: Set<string>; names: Set<string> }): CompileOptions {
  const o = { ...j.opts, ...shared } as unknown as CompileOptions, set = o as unknown as Record<string, unknown>;
  for (const [k, r] of Object.entries(j.refs)) if (k !== 'minifyStyles') set[k] = valueOf(r);
  if (j.refs.minifyStyles) o.minify = { styles: valueOf(j.refs.minifyStyles) as NonNullable<CompileOptions['styles']> };
  if (j.collections) o.collections = new Noted(j.collections.map(([n, c]) => [n, { key: c.key, value: valueOf(c.value) as unknown[] }]), seen.names);
  if (j.perCollections) o.perCollections = new Map(j.perCollections.map(([n, c]) => [n, { key: c.key, per: c.per, values: new Map(c.values.map(([k, r]) => [k, valueOf(r) as unknown[]])) }]));
  if (j.contentNs) set.contentNs = Object.fromEntries(Object.entries(j.contentNs).map(([n, x]) => [n, { ...x, entries: valueOf(x.entries), formatFn: x.formatFn ? ask(`formatFn:${n}`) : undefined, inlineFn: x.inlineFn ? ask(`inlineFn:${n}`) : undefined }]));
  if (j.entry.page) o.page = { ...o.page!, value: entryAt(j.entry.page) };
  if (j.entry.axes) o.axes = o.axes!.map((a, i) => { const at = j.entry.axes![i]; return at ? { ...a, value: entryAt(at) } : a; });
  for (const f of j.fns) set[f] = ask(f);
  // (files do not change during a build: read once here, and the build told of each a page reads)
  const once = (m: Map<string, string>, f: (k: string) => string) => (k: string) => { let v = m.get(k); if (v === undefined) m.set(k, (v = f(k))); return v; };
  const readFile = o.readFile;
  o.readFile = (f) => {
    const v = files.get(f);
    if (v !== undefined) { seen.read.add(f); return v; }
    // (one that is not there is looked for by every page too: a component's folder, each extension of its script)
    if (missing.has(f)) { seen.read.add(f); throw missing.get(f); }
    try { const text = readFile(f); files.set(f, text); return text; } catch (e) { missing.set(f, e); throw e; }
  };
  if (o.componentCss) o.componentCss = once(sheets, o.componentCss);
  if (o.images) o.images = { ...o.images, info: ask('images:info') as never, url: ask('images:url') as never };
  if (j.helpers === null) o.helperValues = null;
  else if (j.helpers) {
    if (j.helpers.names) {
      const mine = ownHelpers;
      kept.set(j.helpers.id, mine && j.helpers.names.every((k) => typeof helperOf(mine, k) === 'function') ? mine : helpers(j.helpers.names));
    }
    o.helperValues = kept.get(j.helpers.id) as Record<string, unknown>;
  }
  if (j.track !== undefined) {
    let t = tracks.get(j.track);
    if (!t) tracks.set(j.track, (t = { read: new Set() }));
    o.track = t;
  }
  // (the build keeps a hash of each result: made here, so the result itself does not cross)
  if (j.log) o.foldLog = (key, args, result, id) => seen.log.push([key, args, `#${hashOf(result)}`, id]);
  return o;
}

/** what a build's pages share is made anew with each build */
function begin(n: number): void {
  if (n === build) return;
  build = n; shared = tables(); files.clear(); missing.clear(); sheets.clear(); tracks.clear();
}

parentPort!.on('message', async (j: Job | Given | { load: HelpersCode | null }) => {
  if ('files' in j) { begin(j.build); for (const [f, text] of j.files) files.set(f, text); return; }
  if ('load' in j) { own = j.load && runHelpers(j.load).catch(() => null); ownHelpers = null; return; }
  if (own) { ownHelpers = await own; own = null; }
  page = j.page;
  begin(j.build);
  try {
    const seen = { log: [] as Done['log'], read: new Set<string>(), names: new Set<string>() }, o = optionsOf(j, seen), out = compile(j.html, o);
    const later = o.prefetchLater ? { described: describedPrefetch(out), other: moduleWith(out, o.prefetch ? null : OTHER_PREFETCH) } : null;
    // (functions do not cross: the build's thread has them, and is told the entries that are not those given)
    if (out.contentNs) {
      const now = out.contentNs === o.contentNs ? [] : Object.entries(out.contentNs).filter(([n, x]) => x.entries !== o.contentNs![n]?.entries);
      if (now.length) out.contentNs = Object.fromEntries(now.map(([n, x]) => [n, { entries: x.entries, format: x.format }])); else delete out.contentNs;
    }
    say({ page, out, later, log: seen.log, read: [...seen.read], names: [...seen.names], track: o.track ? { list: o.track.list, read: [...o.track.read] } : null });
  } catch {
    // its error, or the reason it cannot cross, is found again where the page is compiled instead
    say({ page, failed: true });
  }
});
