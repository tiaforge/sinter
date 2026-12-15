// Generated rows against the table path (black box): the same page is rendered with row generation off
// (`SN_ROWGEN=0` while it compiles) and on, both are driven with the same steps, and after every step the two are
// compared: the DOM under the root (nodes in order, their identity from step to step, attributes, text, the
// properties bindings write), the handler calls the page logged through `rec()` (which handler, its row, its `$el`,
// the event), where the focus is, and what the console and the runtime's warning sink got. Each page runs in a
// production build (`dev: false`) and in a dev build (the default of render()), so a test never depends on which of
// the two the generator covers. Used by rowgen-differential.test.ts and rowgen-fuzz.test.ts.
import { appendFileSync } from 'node:fs';
import { expect, vi } from 'vitest';
import { render, type RenderOptions, type Rendered } from '../../src/testing/index.js';
// @ts-ignore (a JS-typed module)
import { leave } from '../../src/lean/swap-run.js';

/** one call of the page's `rec(...)` helper, with elements as their place under the root */
export type Call = unknown[];

export interface Ctx extends Rendered {
  /** the handler calls so far (rec() of the page) */
  calls: Call[];
  /** the n-th element matching `sel` under the root (throws when there is none: a step that finds nothing is a wrong test) */
  $(sel: string, n?: number): HTMLElement;
  /** every element matching `sel` */
  $$(sel: string): HTMLElement[];
  /** `textContent` of every element matching `sel` */
  texts(sel: string): string[];
  /** which build this is */
  mode: { gen: boolean; dev: boolean };
  /**
   * a swap to `html` (built the same way): the elements matching `keep` stay, with what this page rendered in them, and
   * the next page takes them over; from then on this context is the next page's
   */
  swap(html: string, keep?: string): Promise<void>;
}

export interface Step {
  name: string;
  run: (c: Ctx) => unknown;
  /** plain expectations, checked on both ways (a bug both ways share is still caught) */
  check?: (c: Ctx) => unknown;
}

export interface Case {
  /** the page; a function is called once per build (e.g. a custom element's name that must be new each time) */
  html: string | (() => string);
  /** each serialized DOM line through this (to drop what differs between builds by design, e.g. such a name) */
  normalize?: (line: string) => string;
  options?: RenderOptions;
  /** checked right after the first render, on both ways */
  first?: (c: Ctx) => unknown;
  steps?: Step[];
  /** properties to read from elements besides attributes (`data-sn-props` targets): [selector, prop][] */
  props?: Array<[string, string]>;
  /** environment variables while each page of the case compiles and mounts (e.g. LEAN_KEEP=swap) */
  env?: Record<string, string>;
  /** run only these builds (default both) */
  devs?: boolean[];
}

/** one build's record: a snapshot after the first render and after each step */
export interface Snap { step: string; dom: string[]; calls: Call[]; active: string; console: string[]; threw?: string }


/** an element's place: its tag and the indices of element children from the root down (stable against text-node edits) */
export function place(el: unknown, root: Node = document.body): unknown {
  if (!el || typeof el !== 'object' || !(el instanceof Node)) return el;
  if (el === root) return '<root>';
  const p: string[] = [];
  for (let n: Node | null = el; n && n !== root; n = n.parentNode) {
    if (!n.parentNode) return `<detached ${(el as Element).localName ?? el.nodeName}>`;
    const i = n.nodeType === 1 ? [...(n.parentNode as Element).children].indexOf(n as Element) : [...n.parentNode.childNodes].indexOf(n as ChildNode);
    p.unshift(`${n.nodeType === 1 ? (n as Element).localName : n.nodeName}${i}`);
  }
  return p.join('/');
}

/** node identities of one run: the same number as long as it is the same node object, numbered in document order at first sight */
export const identities = () => { const m = new WeakMap<Node, number>(); let k = 0; return (n: Node) => { let v = m.get(n); if (v == null) m.set(n, (v = ++k)); return v; }; };

const FORM = ['value', 'checked', 'selected', 'indeterminate', 'disabled'];

/** the DOM under `root`, one line per node: depth, identity (renumbered per snapshot by first sight), what it is */
export function serialize(root: Node, props: Array<[string, string]> = [], id = identities()): string[] {
  const out: string[] = [];
  const extra = new Map<Element, string[]>();
  if (root.nodeType === 1 || root.nodeType === 9) for (const [sel, p] of props) for (const e of (root as Element).querySelectorAll(sel)) (extra.get(e) ?? extra.set(e, []).get(e)!).push(p);
  const walk = (n: Node, d: number) => {
    const pad = ' '.repeat(d);
    if (n.nodeType === 3) { out.push(`${pad}#${id(n)} text ${JSON.stringify((n as Text).data)}`); return; }
    if (n.nodeType === 8) { out.push(`${pad}#${id(n)} comment ${JSON.stringify((n as Comment).data)}`); return; }
    if (n.nodeType === 11) { out.push(`${pad}#${id(n)} fragment`); }
    else if (n.nodeType === 1) {
      const e = n as Element;
      const attrs = [...e.attributes].map((a) => `${a.name}=${JSON.stringify(a.value)}`).sort();
      const ps: string[] = [];
      if (/^(input|select|textarea|option)$/.test(e.localName)) for (const p of FORM) if (p in e) ps.push(`.${p}=${JSON.stringify((e as any)[p])}`);
      for (const p of extra.get(e) ?? []) ps.push(`.${p}=${safeJson((e as any)[p])}`);
      out.push(`${pad}#${id(n)} <${e.namespaceURI === 'http://www.w3.org/1999/xhtml' ? '' : nsName(e.namespaceURI) + ':'}${e.localName}> ${attrs.join(' ')}${ps.length ? ' ' + ps.join(' ') : ''}`);
      if (e.localName === 'template') { walk((e as HTMLTemplateElement).content, d + 1); }
    } else return;
    for (const c of n.childNodes) walk(c, d + 1);
  };
  for (const c of root.childNodes) walk(c, 0);
  return out;
}
const nsName = (ns: string | null) => (ns === 'http://www.w3.org/2000/svg' ? 'svg' : ns === 'http://www.w3.org/1998/Math/MathML' ? 'math' : String(ns));
const safeJson = (v: unknown) => { try { return JSON.stringify(v) ?? String(v); } catch { return String(v); } };

/** a console argument as text that does not depend on the build (an Error: its name and message, not its stack) */
const text = (a: unknown): string => (a instanceof Error ? `${a.name}: ${a.message}` : a instanceof Node ? String(place(a)) : typeof a === 'string' ? a : safeJson(a));

/**
 * One build of the case, driven through its steps; `gen` false compiles with `SN_ROWGEN=0`. Returns its snapshots
 * and the generated code (LEAN_DUMP's output: to tell whether the switch changed anything for this page).
 */
export async function drive(c: Case, gen: boolean, dev: boolean): Promise<{ snaps: Snap[]; code: string }> {
  const calls: Call[] = [];
  const consoleOut: string[] = [];
  const rec = (...a: unknown[]) => { calls.push(a.map((x) => place(x))); return true; };
  const code: string[] = [];
  const spies = (['warn', 'error'] as const).map((k) => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => { consoleOut.push(`${k}: ${a.map(text).join(' ')}`); }));
  const log = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { if (process.env.LEAN_DUMP) code.push(a.map(String).join(' ')); else consoleOut.push(`log: ${a.map(text).join(' ')}`); });
  const snaps: Snap[] = [];
  /** a render in this build's mode: the switch, the case's env, LEAN_DUMP (to see the generated code) */
  const build = async (html: string, more: RenderOptions = {}) => {
    // (SN_ROWGEN_WIRE=1: both sides generated, the left one's table not wired (`SN_WIRE=0`): the wired way against the general one)
    const env: Record<string, string | undefined> = { ...c.env, ...(process.env.SN_ROWGEN_WIRE ? { SN_ROWGEN: 'all', SN_WIRE: gen ? undefined : '0' } : { SN_ROWGEN: gen ? 'all' : '0' }), LEAN_DUMP: '1' };
    const was = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
    for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    try {
      return await render(html, { strict: false, ...c.options, ...more, dev, helpers: { rec, ...c.options?.helpers } });
    } finally {
      for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
  };
  try {
    let r = await build(typeof c.html == 'function' ? c.html() : c.html);
    // (the body: a render writes a new one, so a swap moves the context to it)
    let root = r.root;
    let seen = 0;
    const ctx: Ctx = Object.assign(Object.create(null), r, {
      calls, mode: { gen, dev },
      $(sel: string, n = 0) { const e = root.querySelectorAll(sel)[n]; if (!e) throw new Error(`no element ${sel} [${n}]`); return e as HTMLElement; },
      $$: (sel: string) => [...root.querySelectorAll(sel)] as HTMLElement[],
      texts: (sel: string) => [...root.querySelectorAll(sel)].map((e) => e.textContent ?? ''),
      async swap(html: string, keep = '[data-sn-permanent]') {
        // as swap-run.ts does: the old page goes, what it rendered in the kept elements stays; the next page's module
        // registers (`sinter.swapping`), the kept elements take the place of its own, and it mounts with them
        const old = [...root.querySelectorAll(keep)];
        if (!old.length) throw new Error(`swap: nothing kept (${keep})`);
        // (rows-prod, on the swap-kept-handlers fix: swap-run.ts' own `leave`, which unmounts the old page and clears what
        // it set on the elements that stay: its symbols, `$h`, `$a`, `$t`)
        leave(old);
        const g = globalThis as any, SW = Symbol.for('sinter.swapping'), PG = Symbol.for('sinter.pages');
        g[PG] = {};
        g[SW] = true;
        let next: Rendered;
        // (a page registers under its script's URL, which a built page's script has: the harness's has none, so one is lent)
        const cs = Object.getOwnPropertyDescriptor(document, 'currentScript');
        Object.defineProperty(document, 'currentScript', { configurable: true, get: () => ({ src: 'http://x/next.js' }) });
        try { next = await build(html, { firstFrame: false }); } finally { delete g[SW]; if (cs) Object.defineProperty(document, 'currentScript', cs); else delete (document as any).currentScript; }
        const page = Object.values(g[PG] ?? {})[0] as { boot: (keep: Element[]) => unknown } | undefined;
        delete g[PG];
        if (!page) throw new Error('swap: the next page did not register (is the swap flag folded away? LEAN_KEEP=swap)');
        const mine = [...next.root.querySelectorAll(keep)];
        old.forEach((o, i) => mine[i]?.replaceWith(o));
        page.boot(old);
        r = next;
        root = next.root;
        seen = 0;
        Object.assign(ctx, next);
        await ctx.flush();
      },
    });
    const ids = identities();
    const snap = (step: string, threw?: string) => {
      const all = r.warnings();
      const w = all.slice(seen).map((x) => `warning ${x.code ?? '-'}${x.error ? ' (error)' : ''}: ${x.message}`);
      seen = all.length;
      snaps.push({ step, dom: serialize(root, c.props, ids).map(c.normalize ?? ((x) => x)), calls: calls.splice(0), active: String(place(document.activeElement, root)), console: [...consoleOut.splice(0), ...w], ...(threw ? { threw } : {}) });
    };
    if (c.first) await checked(c.first, ctx, '(first render)');
    snap('(first render)');
    for (const s of c.steps ?? []) {
      let threw: string | undefined;
      try { await s.run(ctx); } catch (e) { threw = text(e); }
      if (s.check && !threw) await checked(s.check, ctx, s.name);
      snap(s.name, threw);
    }
  } finally {
    for (const s of spies) s.mockRestore();
    log.mockRestore();
  }
  return { snaps, code: code.join('\n') };
}

/** a case's own expectation, its failure naming the build and the way */
async function checked(f: (c: Ctx) => unknown, c: Ctx, step: string) {
  try { await f(c); } catch (e) {
    if (e instanceof Error) e.message = `[${c.mode.gen ? 'GENERATED rows' : 'table path (SN_ROWGEN=0)'}, ${c.mode.dev ? 'dev' : 'production'} build, step "${step}"] ${e.message}`;
    throw e;
  }
}

/** what a comparison found: whether the switch changed the code of this page (generated) per build */
export interface Compared { generated: { prod: boolean; dev: boolean } }

/**
 * per case and build: whether the switch changed the generated code (if not, the case passed without comparing two
 * ways on this tree), with the first changed line of the code with generation on
 */
export const REPORT: string[] = [];
/** the same, for the cases the switch did not change */
export const NOT_GENERATED: string[] = [];

/** REPORT, written to the file SN_ROWGEN_REPORT names (call from afterAll) */
export function writeReport(file = process.env.SN_ROWGEN_REPORT) {
  if (file) appendFileSync(file, REPORT.map((n) => `${n}\n`).join(''));
}

/**
 * The case on both ways, in each build; fails at the first step where the two differ, naming it. `name` is for the
 * report of which cases the switch changed (`REPORT`).
 */
export async function compare(name: string, c: Case): Promise<Compared> {
  const generated = { prod: false, dev: false };
  for (const dev of c.devs ?? [false, true]) {
    const off = await drive(c, false, dev);
    const on = await drive(c, true, dev);
    // (import lines left out: a generator may name a helper it then does not use)
    const norm = (s: string) => s.split('\n').filter((l) => !l.startsWith('import ')).map(c.normalize ?? ((x) => x));
    const a = norm(off.code), b = norm(on.code);
    const at = b.findIndex((l, i) => l !== a[i]);
    const changed = at >= 0 || a.length !== b.length;
    generated[dev ? 'dev' : 'prod'] = changed;
    const label = `${name} (${dev ? 'dev' : 'prod'})`;
    if (!changed) NOT_GENERATED.push(label);
    REPORT.push(`${changed ? 'changed  ' : 'SAME     '} ${label}${changed ? `   ${(b[at] ?? '').trim().slice(0, 160)}` : ''}`);
    for (let i = 0; i < Math.max(off.snaps.length, on.snaps.length); i++) {
      const a = off.snaps[i], b = on.snaps[i];
      expect(b, `${name}, ${dev ? 'dev' : 'production'} build, after step ${i} "${a?.step ?? b?.step}": generated rows (right) against the table path (left)`).toEqual(a);
    }
  }
  return { generated };
}

/** a click as a user's: a bubbling, cancelable MouseEvent */
export const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
/** a key event on `el` */
export const key = (el: Element, k: string, type = 'keydown', more: KeyboardEventInit = {}) => el.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...more }));
