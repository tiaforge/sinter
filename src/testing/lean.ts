// The testing module's lean back end (docs/proposals/redesign-notes/lean-direct.md, gate 1): `render()` mounts the page
// as a build of the lean back end runs it, from code the generator writes, against the lean runtime, in the testing
// module's environment. `render(html, { backend: 'lean' })`, or every render with SINTER_BACKEND=lean.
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
import * as app from '../lean/rt-app.js';
import * as ql from '../lean/rt-ql.js';
import * as nav from '../lean/rt-nav.js';
import * as vt from '../lean/rt-vt.js';
import { setEnv } from '../lean/env.js';
import { compactIR } from '../ir.js';
import { config, type Middleware } from '../runtime/config.js';
import type { Env } from '../runtime/env.js';
import type { CompiledParts } from '../compiler/types.js';

const PKG = '@tiaforge-ui/sinter';
/** where the generated module imports from: these names, resolved here */
const MODULES: Record<string, unknown> = {
  'sn:rt': rt, 'sn:rt-pager.js': pager, 'sn:rt-nested.js': nested, 'sn:rt-form.js': form,
  'sn:rt-typing.js': typing, 'sn:rt-versions.js': versions, 'sn:rt-sse.js': sse, 'sn:rt-computed.js': computed,
  'sn:rt-app.js': app, 'sn:rt-ql.js': ql, 'sn:rt-nav.js': nav, 'sn:rt-vt.js': vt,
};

/** a page that failed to mount leaves nothing behind */
export const resetLean = (): void => { (rt as any).$test.reset(); setEnv(null); };

/** whether this render uses the lean back end */
export const leanOn = (backend: string | undefined): boolean => (backend ?? process.env.SINTER_BACKEND) === 'lean';

/** what render() asks of a mounted page: the interpreter's `App`, as far as the lean runtime has it */
export interface LeanApp {
  readonly isDirty: boolean;
  flush(): void;
  readonly req: { readonly inflight: number; readonly waiting: number };
  readonly busy: number;
  mark(path: string): void;
  destroy(): void;
  /** the state an element holds (`data-sn-state`), or the nearest one above it */
  stateOf(el: Element): [number, any] | null;
  /** a resource's handle: what the lean store has of the interpreter's `Resource` */
  resource(name: string): any;
  /** the page's scope (`$meta`, `$r`, ...) */
  readonly page: any;
  /** what the page was generated from: its IR and expression functions (sources) */
  readonly ir: unknown;
  readonly fns: readonly unknown[];
  readonly backend: 'lean';
  readonly env: Env;
  readonly root: Document;
  readonly ext: Record<string, unknown>;
  addCleanup(f: () => void): void;
  warn(code: number | string, ...args: unknown[]): unknown;
}

/**
 * Mounts the compiled page (already written into the document) with the lean back end. `names`/`values`: what the
 * expression functions call (helpers, actions, ...), as render() puts them in scope for the interpreter's `fns`.
 */
export function mountLean(o: { parts: CompiledParts; names: string[]; values: unknown[]; env: Env; request: Middleware[]; transport: (url: string) => unknown }): LeanApp {
  const t = (rt as any).$test;
  t.reset();
  setEnv(o.env);
  // the app's configuration, as the page's script sees it: configure()'s, the APIs and origins the page module sets
  Object.assign(net.config, {
    request: o.request, onError: config.onError, confirm: config.confirm, fieldErrors: config.fieldErrors,
    origins: [...config.origins], apis: config.apis, transport: o.transport, sessionProbe: config.sessionProbe, urlSchemes: config.urlSchemes,
  });
  if (config.apis.some((a) => (a as { t?: unknown }).t)) (rt as any).$tokens();
  const { parts } = o;
  const ir = compactIR(parts.ir, { names: false });
  const out = (generatePage as any)({ ir, fns: parts.fns, dropped: parts.features.filter((f) => f != 'dev').map((f) => `${PKG}/runtime/${f}`) }, null, { rt: 'sn:rt', opt: (f: string) => `sn:${f}` });
  if (out.unsupported.length) throw new Error(`sinter lean back end: this page uses what it does not support yet: ${out.unsupported.join(', ')}`);
  // the module's imports, as bindings of what MODULES holds; a name render() puts in scope itself (`$k`, helpers) is its
  const taken = new Set(o.names);
  const code = (out.code as string)
    .replace(/^import\s*\{([^}]*)\}\s*from\s*"([^"]+)";$/gm, (_, list: string, from: string) => {
      const specs = list.split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const [a, b] = s.split(/\s+as\s+/) as [string, string?]; return [a, b ?? a] as const; }).filter(([, l]) => !taken.has(l));
      return specs.length ? `const { ${specs.map(([a, l]) => (a === l ? a : `${a}: ${l}`)).join(', ')} } = __m[${JSON.stringify(from)}];` : '';
    })
    .replace(/^import\s*"[^"]+";$/gm, '');
  // eslint-disable-next-line no-new-func -- tests only; a build bundles the generated module
  new Function('__m', ...o.names, `"use strict";\n${code}`)(MODULES, ...o.values);
  const stateOf = (rt as any).stateOf as WeakMap<object, [number, any]>;
  // what sinter's feature modules read of an app (a test's `chain(app)`): the page's own, where it installed some (rt-app.js)
  const base = (app as any).appOf({}), own = {
    backend: 'lean',
    // the environment the page runs in (a test may change it), and the warnings the runtime has for a test
    env: o.env,
    warn: () => {},
    get isDirty() { return t.dirty(); },
    flush: () => t.flush(),
    req: { get inflight() { return t.busy(); }, waiting: 0 },
    busy: 0,
    // (the store is a proxy: a write through `state(el)` notifies on its own)
    mark: () => {},
    destroy: () => { for (const f of base.cl.splice(0)) f(); t.destroy(); setEnv(null); },
    resource: (name: string) => rt.instance().resource(name),
    get page() { return t.page(); },
    ir, fns: parts.fns,
    stateOf: (el) => {
      for (let n: Node | null = el; n; n = n.parentNode) { const s = stateOf.get(n); if (s) return s; }
      return null;
    },
  } satisfies Omit<LeanApp, 'root' | 'ext' | 'addCleanup'>;
  // (one object: a test's navigation chain on it is the one the page's `navigate()` and Back ask)
  return (t.app = Object.defineProperties(base, Object.getOwnPropertyDescriptors(own)) as LeanApp);
}
