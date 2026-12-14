// How the testing module mounts a page (docs/proposals/redesign-notes/lean-direct.md): `render()` runs it as a build
// does, from code the generator writes, against the runtime (src/lean), in the testing module's environment.
import { generatePage } from '../lean/generate.js';
import * as rt from '../lean/rt.js';
import * as net from '../lean/net.js';
import * as pager from '../lean/rt-pager.js';
import * as nested from '../lean/rt-nested.js';
import * as form from '../lean/rt-form.js';
import * as typing from '../lean/rt-typing.js';
import * as versions from '../lean/rt-versions.js';
import * as sse from '../lean/rt-sse.js';
import * as computed from '../lean/rt-computed.js';
import * as layers from '../lean/rt-layers.js';
import * as cache from '../lean/rt-cache.js';
import * as fields from '../lean/rt-fields.js';
import * as options from '../lean/rt-options.js';
import * as app from '../lean/rt-app.js';
import * as ql from '../lean/rt-ql.js';
import * as nav from '../lean/rt-nav.js';
import * as vt from '../lean/rt-vt.js';
import * as morph from '../lean/rt-morph.js';
import * as reveal from '../lean/rt-reveal.js';
import * as navsMod from '../lean/rt-navs.js';
import * as qlink from '../lean/rt-qlink.js';
import * as each from '../lean/rt-each.js';
import * as acts from '../lean/rt-act.js';
import * as devm from '../lean/rt-dev.js';
import { setEnv } from '../lean/env.js';
import { ffDiff } from '../lean/ff-check.js';
import { compactIR } from '../ir.js';
import { config, type Middleware } from '../runtime/config.js';
import { leanApp } from '../runtime/app.js';
import type { Env } from '../runtime/env.js';
import type { CompiledParts } from '../compiler/types.js';
import type { IR } from '../ir.js';

const PKG = '@tiaforge-ui/sinter';
/** where the generated module imports from: these names, resolved here */
/** the flags the mounted page has on (`globalThis.__snNo_<flag>`) */
const FLAGS = new Set<string>();
const MODULES: Record<string, unknown> = {
  'sn:rt': rt, 'sn:rt-pager.js': pager, 'sn:rt-nested.js': nested, 'sn:rt-form.js': form,
  'sn:rt-typing.js': typing, 'sn:rt-versions.js': versions, 'sn:rt-sse.js': sse, 'sn:rt-computed.js': computed, 'sn:rt-each.js': each,
  'sn:rt-layers.js': layers, 'sn:rt-cache.js': cache, 'sn:rt-fields.js': fields, 'sn:rt-options.js': options,
  'sn:rt-app.js': app, 'sn:rt-ql.js': ql, 'sn:rt-nav.js': nav, 'sn:rt-vt.js': vt, 'sn:rt-morph.js': morph, 'sn:rt-reveal.js': reveal, 'sn:rt-navs.js': navsMod, 'sn:rt-qlink.js': qlink, 'sn:rt-dev.js': devm,
};

/** the hooks the optional modules put on the runtime when they were imported (rt-nested.js's): a reset clears them */
const HOOKS = { ...(rt as any).X };

/** a page that failed to mount leaves nothing behind */
export const resetLean = (): void => { (rt as any).$test.reset(); setEnv(null); };

/** what render() asks of a mounted page: sinter's `App`, as far as the runtime has it */
export interface LeanApp {
  readonly isDirty: boolean;
  flush(): void;
  /** (a request waiting between retries: what runs now waits for the clock, for settle()) */
  readonly req: { readonly inflight: number; readonly waiting: number };
  readonly busy: number;
  /** what runs after each flush (sinter's `app.afterFlush`: the swap's reveal waits on it) */
  readonly afterFlush: (() => void)[];
  mark(path: string): void;
  destroy(): void;
  /** the state an element holds (`data-sn-state`), or the nearest one above it */
  stateOf(el: Element): [number, any] | null;
  /** a resource's handle: what the store has of sinter's `Resource` */
  resource(name: string): any;
  request(url: string, init?: object): Promise<unknown>;
  on(name: string, fn: (p: unknown) => void): () => void;
  optimistic<T>(change: () => void, run: () => Promise<T>): Promise<T>;
  /** the page's scope (`$meta`, `$r`, ...) */
  readonly page: any;
  /** what the page was generated from: its IR and expression functions (sources) */
  readonly ir: IR;
  readonly fns: readonly unknown[];
  readonly env: Env;
  readonly root: Document;
  readonly ext: Record<string, unknown>;
  addCleanup(f: () => void): void;
  warn(code: number | string, ...args: unknown[]): unknown;
}

/**
 * Mounts the compiled page (already written into the document) with the lean back end. `names`/`values`: what the
 * expression functions call (helpers, actions, ...), as render() puts them in scope.
 */
export function mountLean(o: { parts: CompiledParts; names: string[]; values: unknown[]; env: Env; request: Middleware[]; transport: (url: string) => unknown; ff?: FirstFrameMode }): LeanApp {
  const t = (rt as any).$test;
  t.reset();
  // (rt-act.js: loaded after the first render in a browser, here at once; LEAN_LATE=1: as a browser has it)
  t.acts(process.env.LEAN_LATE ? null : acts);
  setEnv(o.env);
  // the app's configuration, as the page's script sees it: configure()'s, the APIs and origins the page module sets
  Object.assign(net.config, { request: o.request, origins: [...config.origins], apis: config.apis, transport: o.transport });
  // what a test may configure() after the mount: read from sinter's configuration as it is then
  for (const k of ['onError', 'confirm', 'fieldErrors', 'sessionProbe', 'urlSchemes', 'retry'] as const) {
    Object.defineProperty(net.config, k, { configurable: true, enumerable: true, get: () => (config as any)[k], set: (v) => { (config as any)[k] = v; } });
  }
  if (config.apis.some((a) => (a as { t?: unknown }).t)) (rt as any).$tokens();
  const { parts } = o;
  // (a dev build: the path table keeps its names, for the dev module's write check)
  const dev = parts.features.includes('dev');
  const ir = compactIR(parts.ir, { names: dev });
  // (the navigation modules as a build has them: one script, loaded after the first render, rt.js `navs`)
  const out = (generatePage as any)({ ir, dev, fns: parts.fns, dropped: parts.features.filter((f) => f != 'dev').map((f) => `${PKG}/runtime/${f}`) }, null, { rt: 'sn:rt', opt: (f: string) => `sn:${f}`, nav: true, marks: true, ...(o.ff && { ff: 'sn:ff', lang: o.ff.lang, ffCheck: true }) });
  // (the first frame's module, where the page has one: run before the page mounts, its hand-over on, as a build has it)
  const ffCode: string | null = o.ff && out.ff?.code ? out.ff.code : null;
  // (the script holds clicks from when it loads, until a page's hand-over: here a test's clicks are its own at once)
  if (o.ff && !ffQuiet) { ffQuiet = true; o.ff.mod.ff([], [], [], [], [], [], [], 0, null); const sn = (globalThis as any)[Symbol.for('sinter')]; sn?.ff?.(); if (sn) sn.ff = null; }
  if (process.env.LEAN_DUMP && ffCode) console.log(ffCode);
  // (LEAN_DUMP=1: the generated module, to read what the generator made of a test's page)
  if (process.env.LEAN_DUMP) console.log(out.code);
  if (out.unsupported.length) throw new Error(`sinter lean back end: this page uses what it does not support yet: ${out.unsupported.join(', ')}`);
  // the runtime paths a built page of this one leaves out (generate.ts `no`): off here too, while it is mounted
  // (LEAN_FLAGS=0: all on, as before the build's flags were checked)
  for (const k of FLAGS) delete (globalThis as any)['__snNo_' + k];
  FLAGS.clear();
  // (LEAN_KEEP=a,b: those stay on, to find a flag a page needs)
  const keep = (process.env.LEAN_KEEP ?? '').split(',');
  if (process.env.LEAN_FLAGS !== '0') for (const k of out.no as string[]) { if (keep.includes(k) || (ffCode && (k == 'ff' || k == 'early' || k == 'eclick'))) continue; FLAGS.add(k); (globalThis as any)['__snNo_' + k] = true; }
  // a module imported for its hooks: they are there again, for this page
  if ((out.code as string).includes('"sn:rt-nested.js"')) Object.assign((rt as any).X, HOOKS);
  // the module's imports, as bindings of what MODULES holds; a name render() puts in scope itself (`$k`, helpers) is its
  const taken = new Set(o.names);
  // (the first frame's own names, its formatters that throw (`$x as date`), are its, over render()'s)
  const imports = (src: string) => src
    .replace(/^import\s*\{([^}]*)\}\s*from\s*"([^"]+)";$/gm, (_, list: string, from: string) => {
      const specs = list.split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const [a, b] = s.split(/\s+as\s+/) as [string, string?]; return [a, b ?? a] as const; }).filter(([, l]) => from == 'sn:ff' || !taken.has(l));
      return specs.length ? `const { ${specs.map(([a, l]) => (a === l ? a : `${a}: ${l}`)).join(', ')} } = __m[${JSON.stringify(from)}];` : '';
    })
    .replace(/^import\s*"[^"]+";$/gm, '');
  const check = ffCode ? firstFrame(o.ff!, imports(ffCode), o) : null;
  const code = imports(out.code as string)
    // (what the page loads after its first render: here at once; LEAN_LATE=1: the navigation script a task later, as a
    // browser has it after the first render)
    .replace(/\bimport\(("sn:[^"]+")\)/g, '__i($1)');
  // (at once: a thenable that calls back now, for the generated code's `.then`)
  const late = (k: string) => (process.env.LEAN_LATE && k == 'sn:rt-navs.js' ? new Promise((ok) => setTimeout(() => ok(MODULES[k]), 0))
    : k == 'sn:rt-navs.js' ? { then: (f: (m: unknown) => unknown) => f(MODULES[k]) } : MODULES[k]);
  // eslint-disable-next-line no-new-func -- tests only; a build bundles the generated module
  new Function("__m", "__i", ...o.names, `"use strict";\n${code}`)(MODULES, late, ...o.values);
  check?.();
  const stateOf = (rt as any).stateOf as WeakMap<object, [number, any]>;
  // what sinter's feature modules read of an app (a test's `chain(app)`): the page's own, where it installed some (rt-app.js)
  // (the package's `navigate()` and `signOut()`, which a lean build resolves to this runtime's)
  leanApp.navigate = (rt as any).navigate; leanApp.signOut = (rt as any).signOut;
  const base = (app as any).appOf({}), own = {
    // the environment the page runs in (a test may change it), and the warnings the runtime has for a test
    env: o.env,
    warn: () => {},
    get isDirty() { return t.dirty(); },
    flush: () => t.flush(),
    req: { get inflight() { return t.busy(); }, get waiting() { return net.layer.waiting ? t.busy() : 0; } },
    busy: 0,
    // (the flushes' hook: sinter's `app.afterFlush`, what the swap's reveal waits on)
    // (a page without swaps leaves out the hook's call: a test that asks for it has it)
    get afterFlush() { if (FLAGS.delete('swap')) delete (globalThis as any).__snNo_swap; return (rt as any).AF; },
    // a path by name (`state(el).update`: `$s<sid>.**`)
    mark: (p: string) => t.mark(p),
    // (the environment stays: what the old page's code still does, a navigation, reaches the test's record)
    destroy: () => { delete leanApp.navigate; delete leanApp.signOut; for (const f of base.cl.splice(0)) f(); t.destroy(); (rt as any).AF.length = 0; for (const k of FLAGS) delete (globalThis as any)['__snNo_' + k]; FLAGS.clear(); },
    resource: (name: string) => rt.instance().resource(name),
    // what an island calls (sinter's `App`): a request through the app's middleware, server events, optimistic layers
    request: (url: string, init?: object) => net.send(url, init),
    on: (name: string, fn: (p: unknown) => void) => (rt as any).instance().on(name, fn),
    async optimistic<T>(change: () => void, run: () => Promise<T>): Promise<T> {
      const X = (rt as any).X;
      // (no part of the page used layers: its build would leave them out; here an island asks for them)
      if (FLAGS.delete('layers')) delete (globalThis as any).__snNo_layers;
      if (!X.rec) layers.layers();
      const settle = X.rec(change);
      let ok = false;
      try { const v = await run(); ok = true; return v; } finally { settle(ok); }
    },
    get page() { return t.page(); },
    ir, fns: parts.fns,
    stateOf: (el) => {
      // a root's state is made before the parser reaches its element (resources read it): found by the root's `data-sn` id
      const roots = new Map<string, number>((ir as any).roots.filter((nd: any) => nd.state != null).map((nd: any) => [String(nd.id), nd.sid]));
      for (let n: Node | null = el; n && n !== el.ownerDocument; n = n.parentNode) {
        const s = stateOf.get(n);
        if (s) return s;
        const sid = n.nodeType === 1 ? roots.get((n as Element).getAttribute('data-sn') ?? '') : undefined;
        if (sid != null) return [sid, t.page()['$s' + sid]];
      }
      return null;
    },
  } satisfies Omit<LeanApp, 'root' | 'ext' | 'addCleanup'>;
  // (one object: a test's navigation chain on it is the one the page's `navigate()` and Back ask)
  return (t.app = Object.defineProperties(base, Object.getOwnPropertyDescriptors(own)) as LeanApp);
}

/** render()'s first-frame mode (`firstFrame`, `SINTER_FF`): the first-frame script's module (src/lean/ff.ts), the locale its tables get, the file it notes pages in */
export interface FirstFrameMode { mod: any; lang: string | 1 | null; log: string | null }
let ffQuiet = false;
/**
 * The page's first-frame module run now, as the browser runs it before the page's script (in the page's environment:
 * its URL, storage and clock); what it returns, called once the page has mounted, compares the body it drew with the
 * body of the page's first render (rt.ts `boot` calls the hand-over, `ff` on share.ts `handed()`, around it)
 */
function firstFrame(m: FirstFrameMode, code: string, o: { names: string[]; values: unknown[]; env: Env }): () => void {
  const g = globalThis as any, doc = document, sn = (g[Symbol.for('sinter')] ??= {});
  sn.held = [];
  const href = o.env.href();
  if (location.href != href) (g.happyDOM ?? (window as any).happyDOM)?.setURL?.(href);
  const keep = ['localStorage', 'sessionStorage', 'Date'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const), D = Date, now = o.env.now();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => o.env.storage() });
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get: () => o.env.session() });
  g.Date = class extends D { constructor(...a: unknown[]) { super(...((a.length ? a : [now]) as [])); } static override now() { return now; } };
  let first: string | null = null, then: string | null = null;
  const dbg = g.__snFFDebug;
  g.__snFFDebug = g.__snFFCheck = true;
  try {
    // eslint-disable-next-line no-new-func -- tests only
    new Function('__m', ...o.names, `"use strict";\n{\n${code}\n}`)({ ...MODULES, 'sn:ff': m.mod }, ...o.values);
  } finally {
    for (const [k, d] of keep) d ? Object.defineProperty(globalThis, k, d) : delete g[k];
    g.__snFFDebug = dbg;
    g.__snFFCheck = false;
  }
  const drew = sn.drew;
  sn.drew = null;
  const v = sn.ff;
  if (typeof v == 'function') {
    first = doc.body.innerHTML;
    sn.ff = () => { const k = v(); return () => { k(); then = doc.body.innerHTML; }; };
  }
  return () => {
    sn.ff = null;
    if (first == null) return;
    const why = then == null ? 'the page did not hand over' : ffDiff(first, then, drew), ok = !why;
    if (m.log) {
      const test = new Error().stack?.split('\n').find((l) => /\.test\.ts:/.test(l))?.trim() ?? '';
      (process as any).getBuiltinModule('node:fs').appendFileSync(m.log, JSON.stringify({ test, ok, drawn: !!drew && !drew.no.includes(-1), ...(!ok && { why }) }) + '\n');
      return;
    }
    if (!ok) throw new Error(`sinter testing: the first frame differs from the page's first render (docs/spec.md, "The first frame"):\n${why}`);
  };
}
