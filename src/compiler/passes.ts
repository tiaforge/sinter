// The passes of a compile: one page compiled once or twice (the second with what the first decided), a page per
// entry from a kept first pass, and the audits that compare two routes.
import { proc } from './proc.js';
import type { CompiledParts, CompileOptions, PageHead } from './types.js';
import { mapFns, type IR } from '../ir.js';
import { canonicalText } from './canon.js';
import { scriptJson } from './files.js';
import { DEEP_FROZEN, jsLiteral } from './plain-data.js';
import type { DefaultTreeAdapterMap } from 'parse5';
import { restoreUnit, units2On, unitFallback, forceUnits2 } from './units.js';
import { resourceReads } from './embed-reads.js';
import type { ConstantWrite } from './first-paint.js';
import { foldsInto } from './expr.js';
import type { P5Parent } from './dom.js';
import type { Diagnostic } from './diagnostics.js';
import { RENDER_STATS, Compiler, INERT_FILLS, SHARED, OWN_SCRIPTS, RENDERED_FILE, REWROTE, MARKED, SCOPED, WRITTEN, restoreTree, snapTree, appliedLog } from './compile.js';
import { hasDefinitions } from './instances.js';
import { foldValues, foldGain } from './prerender.js';
import { fromWalk, foldedState } from './from-walk.js';
import { firstPrefetch } from './early-parts.js';

export function compileParts(html: string, options: CompileOptions): CompiledParts {
  // `SN_UNITS_SHIFT_AUDIT=1` (redesign-notes/stage4-units.md): the page compiled again with every top-level definition of
  // its first pass numbered otherwise (`unitShift`), unlinked; whether the output is the same is logged, not thrown
  if (proc?.env.SN_UNITS_SHIFT_AUDIT === '1' && unitShift === 0 && !shifting) {
    shifting = true;
    try { return shiftAudit(html, options); } finally { shifting = false; }
  }
  // `SN_ROW_FN_AUDIT=1` (redesign-notes/stage6-eval.md): every compile again with each row value its own call through the
  // table (`SN_ROW_FN=0`), and the two the same, field by field (each value is compared with its own call as well, in the walk)
  if (proc?.env.SN_ROW_FN_AUDIT === '1' && rowFnForced === null && rowFnOn()) {
    const on = compilePartsOnce(html, options);
    rowFnForced = false;
    let off: CompiledParts;
    try { off = compilePartsOnce(html, options); } finally { rowFnForced = null; }
    const text = (r: CompiledParts) => JSON.stringify(options.templates ? { ...r, check: undefined } : r, (_, v) => (typeof v === 'function' ? '[fn]' : v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
    const a = text(on), b = text(off);
    if (a !== b) {
      let i = 0;
      while (a[i] === b[i]) i++;
      const field = Object.keys(on).find((k) => text({ [k]: (on as unknown as Record<string, unknown>)[k] } as unknown as CompiledParts) !== text({ [k]: (off as unknown as Record<string, unknown>)[k] } as unknown as CompiledParts));
      throw new Error(`sinter row program audit: ${options.file}: the rows' values in one call per template differ from one call per value in \`${field}\`, at ${i}:\n  one per template ${a.slice(Math.max(0, i - 160), i + 160)}\n  one per value    ${b.slice(Math.max(0, i - 160), i + 160)}`);
    }
    const log = proc?.env.SN_ROW_FN_AUDIT_LOG;
    if (log) (proc?.getBuiltinModule?.('node:fs') as { appendFileSync(f: string, s: string): void } | undefined)?.appendFileSync(log, `${options.file}\n`);
    return on;
  }
  // `SN_RENDER_AUDIT=1`: a compile that spliced rendered rows in is compiled again without rendering, and must be the same
  // (B1 off under the audit, rendering or not: a page compiled with `SN_RENDER=0` beside it is the old route too)
  if (proc?.env.SN_RENDER_AUDIT === '1' && renderForced === null && fromWalkForced === null) return withoutFromWalk(() => compileParts(html, options));
  if (proc?.env.SN_RENDER_AUDIT === '1' && renderForced === null && renderOn()) {
    const n = RENDER_STATS.spliced, on = compilePartsOnce(html, options);
    if (RENDER_STATS.spliced === n) return on;
    renderForced = false;
    let off: CompiledParts;
    try { off = compilePartsOnce(html, options); } finally { renderForced = null; }
    // (a kept template's type check goes with its first entry's compile only: the one before; a dev build's tables
    // without their empty slots, which the old route leaves for what it compiled in the rows: `withoutEmptySlots`)
    const text = (r: CompiledParts) => JSON.stringify(options.templates ? { ...r, check: undefined } : r, (_, v) => (typeof v === 'function' ? '[fn]' : v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
    const [A, B] = options.dev ? [withoutEmptySlots(on), withoutEmptySlots(off)] : [on, off], a = text(A), b = text(B);
    if (a !== b) {
      let i = 0;
      while (a[i] === b[i]) i++;
      const field = Object.keys(A).find((k) => text({ [k]: (A as unknown as Record<string, unknown>)[k] } as unknown as CompiledParts) !== text({ [k]: (B as unknown as Record<string, unknown>)[k] } as unknown as CompiledParts));
      throw new Error(`sinter render audit: ${options.file}: rendered rows differ from compiled ones in \`${field}\`, at ${i}:\n  rendered ${a.slice(Math.max(0, i - 160), i + 160)}\n  compiled ${b.slice(Math.max(0, i - 160), i + 160)}`);
    }
    // (`SN_RENDER_AUDIT_LOG=<file>`: one line per page checked, so a run can say how many it checked)
    const log = proc?.env.SN_RENDER_AUDIT_LOG;
    if (log) (proc?.getBuiltinModule?.('node:fs') as { appendFileSync(f: string, s: string): void } | undefined)?.appendFileSync(log, `${options.file}\n`);
    return on;
  }
  return compilePartsOnce(html, options);
}

/**
 * A dev build's result as the render audit compares it: its function table without the empty slots (`'0'`), the rest
 * numbered again in their order, with what holds their numbers (the IR's fields, `mapFns`; the dev `at` maps' keys, on
 * resources, stream events, bindings and actions; the source map's sites). Dev does not compact its tables
 * (`compactTables`), so the old route leaves a `'0'` for each function it compiled in the rows and dropped, and rendered
 * rows leave none: the two are the same once both are without them. A copy: `r` is not changed.
 */
export function withoutEmptySlots(r: CompiledParts): CompiledParts {
  const map: number[] = [];
  let n = 0;
  r.fns.forEach((c, i) => { map[i] = c === '0' ? -1 : n++; });
  if (n === r.fns.length) return r;
  const ir = JSON.parse(JSON.stringify(r.ir)) as IR;
  mapFns(ir, (i) => map[i] ?? i);
  const keys = (o: { at?: Record<number, string> } | null | undefined) => { if (o?.at) o.at = Object.fromEntries(Object.entries(o.at).map(([k, v]) => [map[+k] ?? +k, v])); };
  for (const x of ir.resources) keys(x);
  for (const s of ir.syncs ?? []) for (const e of s.events) keys(e);
  for (const t of [{ nodes: ir.roots }, ...ir.templates]) for (const nd of t?.nodes ?? []) for (const b of nd.b) keys(b);
  for (const x of ir.actions) keys(x);
  const keep = <T>(xs: T[]) => xs.filter((_, i) => map[i] !== -1);
  return { ...r, ir, fns: keep(r.fns), ...(r.sources ? { sources: { ...r.sources, fns: keep(r.sources.fns) } } : {}) };
}

/**
 * The shift audit (`SN_UNITS_SHIFT_AUDIT=1`): does a first-pass definition's numbering reach the output? The page is
 * compiled as usual, then with `unitShift` templates, functions, state ids and use ids handed out before each top-level
 * definition of its first pass (none in the second), with linking off, and the two are compared. One line per page that
 * compiled a definition in its first pass goes to `SN_UNITS_SHIFT_LOG`: `same` or `differs`, and whether the output was
 * the first pass's own (no second pass followed).
 */
function shiftAudit(html: string, options: CompileOptions): CompiledParts {
  const before = SHIFT_STATS.defs, a = compileParts(html, options);
  const at = proc?.env.SN_UNITS_SHIFT_AT;
  if (SHIFT_STATS.defs === before && !SHIFT_STATS.first && at !== 'walk' && at !== 'p2') return a;
  const plain = SHIFT_STATS.first;
  SHIFT_STATS.first = false;
  unitShift = 3;
  let b: CompiledParts;
  try { b = compileParts(html, { ...options, definitions: undefined }); } finally { unitShift = 0; }
  const shifted = SHIFT_STATS.first;
  SHIFT_STATS.first = false;
  const text = (r: CompiledParts) => JSON.stringify(r, (_, v) => (typeof v === 'function' ? '[fn]' : v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
  const same = text(a) === text(b);
  // (and up to numbering: the canonical forms, which must be the same whatever was shifted)
  const canon = same || canonicalText(a) === canonicalText(b);
  const log = proc?.env.SN_UNITS_SHIFT_LOG;
  if (log) (proc?.getBuiltinModule?.('node:fs') as { appendFileSync(f: string, s: string): void } | undefined)?.appendFileSync(log, `${same ? 'same' : 'differs'}\t${canon ? 'canonical-same' : 'canonical-differs'}\t${plain || shifted ? 'first-pass-output' : 'second-pass-output'}\t${options.check ? 'check' : '-'}\t${options.file}\n`);
  if (!canon && proc?.env.SN_UNITS_SHIFT_DUMP) (proc?.getBuiltinModule?.('node:fs') as { writeFileSync(f: string, s: string): void } | undefined)?.writeFileSync(`${proc.env.SN_UNITS_SHIFT_DUMP}.${(proc as { pid?: number }).pid ?? 0}.${SHIFT_STATS.dumps++}.json`, JSON.stringify({ file: options.file, a: JSON.parse(canonicalText(a)), b: JSON.parse(canonicalText(b)) }));
  return a;
}

/** the shift audit's state: definitions compiled in a first pass so far, and whether a compile's output was its first pass */
export const SHIFT_STATS = { defs: 0, first: false, dumps: 0 };
/** (`shiftAudit`) how many of each number a first pass hands out before each top-level definition: 0, as compiled */
let unitShift = 0;
/** (`unitShift` for the other modules: a function, as `fwWalking` in from-walk.ts) */
export const unitShiftBy = () => unitShift;
let shifting = false;

function compilePartsOnce(html: string, options: CompileOptions): CompiledParts {
  let out = compilePasses(html, options);
  // a page whose path is a pattern gets its canonical link from the early script: only when it runs something anyway
  if (out.canonicalOnly) out = compilePasses(html, { ...options, canonicalLink: false });
  // the embedded values' JSON, into the page that is kept
  if (out.json && !options.describeOnly) { const json = out.json; out = { ...out, html: out.html.replace(/\u0001sn-json:(\d+)\u0001/g, (_, id: string) => scriptJson(json.get(+id))) }; delete out.json; }
  return out;
}

/** what a field of the compiler holds: a container's type, a class's name, or a value's type (`compilerFields`) */
export function fieldKind(v: unknown): string {
  if (v === null || v === undefined) return 'empty';
  if (typeof v !== 'object') return typeof v;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null ? 'object' : (v as object).constructor?.name ?? 'object';
}

/** the compiler's fields after compiling `html`, each with what it holds, for the linker's list of them (`LINK_FIELDS`) */
export function compilerFields(html: string, options: CompileOptions): Array<[string, string]> {
  const c = new Compiler(options);
  c.run(html);
  return Object.keys(c).map((k) => [k, fieldKind((c as unknown as Record<string, unknown>)[k])]);
}

/** what a unit shares of its page as it is (`unitChild`); its numbering (`UNIT_NUMBERING`) it copies */
export const UNIT_SHARED = new Set(['page', 'componentFiles']);

/**
 * A deep copy of a compiler's state, given other options (`keptExpansion`): every object its fields reach is copied
 * once, keeping what shares what (a node in the tree and in a side table is one node in the copy), and every side
 * table keyed by objects (its `WeakMap`s and `WeakSet`s, and the module's own that mark nodes) is copied for the
 * objects the copy has. Shared: the options, the parsed component files (`SHARED`), functions, and objects frozen at
 * every depth (build-time data). A value of a class the copy does not know refuses it: the reason, for the log.
 */
function copyState(from: Compiler, opts: CompileOptions, roots: object[] = [], listed?: WeakEntries, fresh?: ReadonlySet<string>): { c: Compiler; roots: object[]; entries: WeakEntries; sources: WeakEntries } | { refused: string } {
  const memo = new Map<object, object>(), order: object[] = [];
  let refused: string | null = null, field = '';
  optionsReach(from.opts);
  const keep = (v: object) => v === from.opts || SHARED.has(v) || OPTS_REACH.has(v) || DEEP_FROZEN.has(v) || (Object.isFrozen(v) && !Array.isArray(v) && !(v instanceof Map) && !(v instanceof Set));
  const copy = <T>(v: T): T => {
    if (v === null || typeof v !== 'object') return v;
    const o = v as unknown as object;
    const got = memo.get(o);
    if (got) return got as T;
    // (shared, and in the side tables as it is: a component's parsed markup kinded, a frozen value marked)
    if (keep(o)) { memo.set(o, o); order.push(o); return v; }
    const proto = Object.getPrototypeOf(o);
    let out: object;
    if (Array.isArray(o)) {
      const a: unknown[] = new Array(o.length);
      memo.set(o, a); order.push(o);
      for (let i = 0; i < o.length; i++) a[i] = copy(o[i]);
      out = a;
    } else if (o instanceof Map) {
      const m = new Map();
      memo.set(o, m); order.push(o);
      for (const [k, x] of o) m.set(copy(k), copy(x));
      out = m;
    } else if (o instanceof Set) {
      const m = new Set();
      memo.set(o, m); order.push(o);
      for (const x of o) m.add(copy(x));
      out = m;
    } else if (o instanceof RegExp) {
      out = new RegExp(o.source, o.flags);
      memo.set(o, out);
    } else if (proto === Object.prototype || proto === null) {
      const x: Record<string, unknown> = Object.create(proto);
      memo.set(o, x); order.push(o);
      for (const k of Object.keys(o)) x[k] = copy((o as Record<string, unknown>)[k]);
      out = x;
    } else {
      refused ??= `a ${(o as { constructor?: { name?: string } }).constructor?.name ?? 'value'} in the state${proc?.env.SN_COPY_FIELD ? ` (\`${field}\`)` : ''}`;
      return v;
    }
    return out as T;
  };
  const to = Object.create(Compiler.prototype) as Record<string, unknown>;
  const src = from as unknown as Record<string, unknown>;
  type Weak = WeakMap<object, unknown> | WeakSet<object>;
  const weak: Array<{ field: string | null; a: Weak; b: Weak }> = [];
  for (const k of Object.keys(src)) {
    const v = src[k];
    if (k === 'opts') { to[k] = opts; continue; }
    // (`fresh`: tables the copy starts empty, whatever the original holds: `entryFromWalk`'s evaluation's)
    if (fresh?.has(k)) { to[k] = v instanceof Map ? new Map() : v instanceof Set ? new Set() : Array.isArray(v) ? [] : v; continue; }
    field = k;
    if (v instanceof WeakMap) { const w = new WeakMap(); weak.push({ field: k, a: v, b: w }); to[k] = w; continue; }
    if (v instanceof WeakSet) { const w = new WeakSet(); weak.push({ field: k, a: v, b: w }); to[k] = w; continue; }
    to[k] = copy(v);
  }
  const outRoots = roots.map((r) => copy(r));
  // the module's marks of nodes (rendered rows', scripts the compiler wrote): the copy's nodes carry them too
  const marks = nodeMarks();
  for (const m of [...marks, INERT_FILLS] as Weak[]) weak.push({ field: null, a: m, b: m });
  const put = (b: Weak, k: object, v: unknown) => { if (b instanceof WeakMap) b.set(k, v); else b.add(k); };
  const entries: WeakEntries = [], sources: WeakEntries = [];
  if (listed) {
    // a copy of a copy that listed its side tables' entries: those, copied (no lookups of every object in every table)
    for (const e of listed) {
      const b = e.field === null ? e.mod! : to[e.field] as Weak, mine: Array<[object, unknown]> = [];
      for (const [k, v] of e.pairs) { const x = copy(k), y = copy(v); put(b, x, y); mine.push([x, y]); }
      entries.push({ field: e.field, ...(e.mod ? { mod: e.mod } : {}), pairs: mine });
    }
  } else {
    const lists = weak.map((w) => ({ field: w.field, ...(w.field === null ? { mod: w.b } : {}), pairs: [] as Array<[object, unknown]> }));
    // (and the original's, for copies of the same original: `entryFromWalk`)
    const froms = weak.map((w) => ({ field: w.field, ...(w.field === null ? { mod: w.a } : {}), pairs: [] as Array<[object, unknown]> }));
    const entry = (j: number, o: object) => {
      const w = weak[j]!, x = memo.get(o)!;
      const y = w.a instanceof WeakMap ? copy(w.a.get(o)) : true;
      put(w.b, x, y);
      lists[j]!.pairs.push([x, y]);
      froms[j]!.pairs.push([o, w.a instanceof WeakMap ? w.a.get(o) : true]);
    };
    // the side tables, for every object copied so far and every one their values reach (the module's marks of nodes,
    // for nodes only)
    const looked = weak.flatMap((w, j) => (!(w.field === null && marks.includes(w.a)) ? [j] : []));
    const ofNodes = weak.flatMap((w, j) => (w.field === null && marks.includes(w.a) ? [j] : []));
    for (let i = 0; i < order.length; i++) {
      const o = order[i]!;
      for (const j of looked) if (weak[j]!.a.has(o)) entry(j, o);
      if ('nodeName' in o) for (const j of ofNodes) if (weak[j]!.a.has(o)) entry(j, o);
    }
    entries.push(...lists.filter((l) => l.pairs.length));
    sources.push(...froms.filter((l) => l.pairs.length));
  }
  if (refused) return { refused };
  return { c: to as unknown as Compiler, roots: outRoots, entries, sources };
}

/** the module's marks of nodes a copy of a compiler's state carries over (`copyState`), each keyed by parse5 nodes (and `INERT_FILLS`) */
const nodeMarks = () => [WRITTEN, SCOPED, MARKED, REWROTE, RENDERED_FILE, OWN_SCRIPTS] as Array<WeakMap<object, unknown> | WeakSet<object>>;

/**
 * What a compile's options reach (`optionsReach`), which a copy of its state shares (`copyState`): both passes of a
 * page are handed the same objects (a library, a stylesheet, an API), and the compiler compares them by identity (a
 * component's `lib` with `libOfFile`'s). Down to three levels below the options, not into the build's caches, whose
 * entries a compile takes copies of.
 */
const OPTS_REACH = new WeakSet<object>();
const OPTS_SEEN = new WeakSet<object>();
const OPTS_CACHES = new Set(['componentCache', 'globCache', 'templates', 'definitions', 'units', 'decided', 'unrolled', 'rendered', 'unrendered', 'constants', 'overLimit', 'frozen']);
function optionsReach(opts: CompileOptions) {
  if (OPTS_SEEN.has(opts)) return;
  OPTS_SEEN.add(opts);
  const mark = (v: unknown, depth: number) => {
    if (v === null || typeof v !== 'object' || OPTS_REACH.has(v)) return;
    OPTS_REACH.add(v);
    if (depth >= 3) return;
    if (Array.isArray(v) || v instanceof Set) for (const x of v) mark(x, depth + 1);
    else if (v instanceof Map) for (const x of v.values()) mark(x, depth + 1);
    else if (!(v instanceof WeakMap) && !(v instanceof WeakSet)) for (const k of Object.keys(v)) mark((v as Record<string, unknown>)[k], depth + 1);
  };
  for (const [k, v] of Object.entries(opts)) if (!OPTS_CACHES.has(k)) mark(v, 1);
}

/** a copy's side tables, entry by entry (`copyState`): each a field of the compiler, or one of the module's (`mod`) */
type WeakEntries = Array<{ field: string | null; mod?: WeakMap<object, unknown> | WeakSet<object>; pairs: Array<[object, unknown]> }>;

/** a `<html data-sn-for>` template walked once (`fromTemplate`): its first pass, kept for each entry's evaluation */
type KeptTemplate = { c: Compiler; path: string; checked: boolean; hits: number; misses: number; typed?: boolean; expanded?: KeptExpansion; walked?: WeakEntries };

/**
 * A kept template's tree as expanded (`expandPage`), before its walk: a copy of the compiler's state there, which each
 * entry's second pass copies again and goes on from (`walkExpanded`), instead of parsing and expanding the page again.
 * Or why it is not kept: the reason each entry's second pass is counted under (`SN_PASS_LOG`).
 */
type KeptExpansion = { c: Compiler; doc: DefaultTreeAdapterMap['document']; entries: WeakEntries } | { refused: string };

/**
 * A page's paths and its `off` attributes without a walk (redesign-notes/page-walked-once.md): what a build's other
 * pages read of it before it compiles (its links, the Speculation Rules), with the options of its description
 * (`describeOnly`), whose `path`, `prefetchOff` and `swapOff` these are. Throws where reading the page or its layout
 * does.
 */
export function pageHead(html: string, options: CompileOptions): PageHead {
  return new Compiler(options).readHead(html);
}

/** the second pass of a template's entries starts from the kept expansion unless `SN_ONE_PASS=0` */
export function onePassOn(): boolean { return proc?.env.SN_ONE_PASS !== '0'; }

/**
 * The routes the second passes took in this process: `kept` (from a kept expansion) or the reason it parsed and
 * expanded the page again, with counts; printed at exit with `SN_PASS_LOG=1`.
 */
export const PASS_STATS = { kept: 0, again: new Map<string, number>() };
let passLogged = false;
/** (the audit's old-route compile: not counted) */
let passAuditing = false;
export const auditing = () => passAuditing;
function passStat(why: string | null) {
  if (passAuditing) return;
  // (`SN_PASS_STATS=<file>`: one line per second pass, its route; under vitest the test, as `SN_RENDER_STATS` writes)
  const file = proc?.env.SN_PASS_STATS;
  const w = (globalThis as { __vitest_worker__?: { filepath?: string; current?: { name?: string } } }).__vitest_worker__;
  if (file) (proc?.getBuiltinModule?.('node:fs') as { appendFileSync(f: string, s: string): void } | undefined)?.appendFileSync(file, `${why ?? 'kept'}${w?.filepath ? `\t${w.filepath.replace(/^.*\/test\//, 'test/')} > ${w.current?.name ?? ''}` : ''}\n`);
  if (why === null) PASS_STATS.kept++;
  else PASS_STATS.again.set(why, (PASS_STATS.again.get(why) ?? 0) + 1);
  if (!passLogged && proc?.env.SN_PASS_LOG === '1') {
    passLogged = true;
    proc.on?.('exit', () => console.error(`sinter passes: ${PASS_STATS.kept} second passes from a kept expansion; parsed and expanded again: ${JSON.stringify(Object.fromEntries(PASS_STATS.again))}`));
  }
}

/** B1: the second pass taken from the first pass's walk where it can be (`fromWalk`) unless `SN_FROM_WALK=0` */
export function fromWalkOn(): boolean { return fromWalkForced ?? proc?.env.SN_FROM_WALK !== '0'; }
/** (the audit's old-route compile; the other stages' audits: `withoutFromWalk`) */
let fromWalkForced: boolean | null = null;
/**
 * `f` with B1 off: the audits of the other stages (`SN_RENDER_AUDIT`, `SN_UNITS_AUDIT`, `SN_LINK_AUDIT`) compare two
 * routes of theirs byte for byte, and B1 would take one of them and not the other (its numbers are another's there);
 * B1 has its own audit (`SN_FROM_WALK_AUDIT`), against the old route, up to numbering
 */
export function withoutFromWalk<T>(f: () => T): T {
  const was = fromWalkForced;
  fromWalkForced = false;
  try { return f(); } finally { fromWalkForced = was; }
}
/**
 * B1 for a template's entries (`entryFromWalk`) only with `SN_FROM_WALK_ENTRIES=1`: a copy of the kept walk costs more
 * than the second pass it saves where the walk compiled a library's definitions (the blog: 7 ms a copy against 3 ms of
 * second pass, stage5-b1.md, section 8)
 */
export function entriesFromWalk(): boolean { return proc?.env.SN_FROM_WALK_ENTRIES === '1'; }
/** the second passes `fromWalk` took, and why the others did not; printed at exit with `SN_FROM_WALK_LOG=1` */
export const FROM_WALK_STATS = { taken: 0, fallback: new Map<string, number>() };
let fromWalkLogged = false;
function fromWalkStat(why: string | null) {
  if (fromWalkForced !== null || passAuditing) return;
  const file = proc?.env.SN_FROM_WALK_STATS;
  const w = (globalThis as { __vitest_worker__?: { filepath?: string; current?: { name?: string } } }).__vitest_worker__;
  if (file) (proc?.getBuiltinModule?.('node:fs') as { appendFileSync(f: string, s: string): void } | undefined)?.appendFileSync(file, `${why ?? 'taken'}${w?.filepath ? `\t${w.filepath.replace(/^.*\/test\//, 'test/')} > ${w.current?.name ?? ''}` : ''}\n`);
  if (why === null) FROM_WALK_STATS.taken++;
  else FROM_WALK_STATS.fallback.set(why, (FROM_WALK_STATS.fallback.get(why) ?? 0) + 1);
  if (!fromWalkLogged && proc?.env.SN_FROM_WALK_LOG === '1') {
    fromWalkLogged = true;
    proc.on?.('exit', () => console.error(`sinter from walk: ${FROM_WALK_STATS.taken} second passes from the first pass's walk; compiled again: ${JSON.stringify(Object.fromEntries(FROM_WALK_STATS.fallback))}`));
  }
}

/**
 * `SN_FROM_WALK_AUDIT=1`: a page whose second pass came from its first pass's walk compiled the old way beside it; the
 * two must be the same up to numbering (`canonicalText`), the first difference thrown
 */
function fromWalkAudit(html: string, options: CompileOptions, out: CompiledParts, routed: boolean) {
  const spliced = RENDER_STATS.spliced;
  fromWalkForced = false;
  passAuditing = true;
  let was: CompiledParts;
  const pass = { first: null as Compiler | null };
  try { was = compileTwice(html, options, pass); } finally { if (pass.first) restoreUnit(pass.first); fromWalkForced = null; passAuditing = false; RENDER_STATS.spliced = spliced; }
  // (a page the route was not taken for: byte for byte)
  const raw = (r: CompiledParts) => JSON.stringify(r, (_, v) => (typeof v === 'function' ? '[fn]' : v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
  const a = routed ? canonicalText(out) : raw(out), b = routed ? canonicalText(was) : raw(was);
  if (a === b) return;
  let i = 0;
  while (a[i] === b[i]) i++;
  throw new Error(`sinter from-walk audit: ${options.file}: ${routed ? 'the second pass from the first pass\'s walk differs from the second pass, up to numbering' : 'a second pass with the walk not taken differs from the old route'}, at ${i}:\n  from the walk ${a.slice(Math.max(0, i - 200), i + 200)}\n  second pass   ${b.slice(Math.max(0, i - 200), i + 200)}`);
}

/** `keepTemplate`: the expansion copied before the kept walk goes on */
function keptExpansion(c: Compiler, doc: DefaultTreeAdapterMap['document']): KeptExpansion {
  const r = copyState(c, c.opts, [doc]);
  return 'refused' in r ? r : { c: r.c, doc: r.roots[0] as DefaultTreeAdapterMap['document'], entries: r.entries };
}

/**
 * A second pass given `folds` (`Compiler.foldValues`): whether a component script left in the page may be given one of
 * the page's objects (a resource's, or anything a prop can hold: state, a row, a shared definition's prop), which the
 * script could change, so that a value written into the code would no longer be the one the page holds. The page is
 * then compiled again without them. What its `cmp` bindings' code reads, as the page ships them.
 */
function foldsEscape(out: CompiledParts, folds: Map<string, unknown>): boolean {
  const cmp = [...out.ir.roots, ...out.ir.templates.flatMap((t) => t.nodes)].flatMap((n) => n.b.filter((b) => b.k === 'cmp' && b.f !== undefined).map((b) => out.fns[b.f!]!));
  if (!cmp.length) return false;
  const r = resourceReads(cmp);
  if (r.all || [...r.reads.keys()].some((n) => folds.has(n))) return true;
  return cmp.some((c) => /\$\.(?!\$(?:r|meta|url|now|locale)\b)[\w$]/.test(c));
}

/** prefold constants that are an image's own attributes only (the image pipeline reads them; the layout reads none) */
export function imageConstants(consts: Map<string, ConstantWrite[]>): boolean {
  return [...consts.values()].every((ws) => ws.every((w) => w.k === 'attr' && (w.n === 'src' || w.n === 'srcset' || w.n === 'alt')));
}

/**
 * B1 (`fromWalk`, whose walk compiled every read of a build-time constant as a read): whether code the finished page
 * ships reads one of `folds` down to a value the second pass writes into the code (`foldOf`, as `foldGain` reads it),
 * or reads them in a way the reads cannot be told (`$r` whole). Where none does, the second pass's folds change
 * nothing that ships: they act on an expression's reads at fold sites only (its code and its dependencies, a constant
 * either way, so the same bindings are dropped), and a binding that ships here has none.
 */
function shipsFold(out: CompiledParts, folds: Map<string, unknown>): boolean {
  const r = resourceReads([...out.fns, ...(out.early?.fns ?? [])]);
  if (r.all) return true;
  for (const [name, paths] of r.reads) {
    if (!folds.has(name)) continue;
    for (const p of paths) {
      let v = folds.get(name);
      for (const k of p) {
        if (!v || typeof v !== 'object' || Array.isArray(v) || !Object.prototype.hasOwnProperty.call(v, k)) break;
        v = (v as Record<string, unknown>)[k];
        if (v !== null && typeof v === 'object') continue;
        if (foldsInto(v)) return true;
        break;
      }
    }
  }
  return false;
}

/**
 * An entry's second pass (`fromTemplate`): from a copy of the kept expansion when there is one, else compiled from the
 * page as before. `SN_ONE_PASS_AUDIT=1`: one from the kept expansion is compiled the old way beside it and must be the
 * same, every field.
 */
function secondPass(html: string, opts: CompileOptions, kept: KeptExpansion | undefined, again: () => CompiledParts): CompiledParts & { canonicalOnly?: boolean } {
  // (either way a second pass, which may place a unit of its own: `unitPass`)
  const old = () => { const c2 = new Compiler(opts); return unitPass(c2, () => c2.run(html), () => new Compiler(opts).run(html)); };
  if (!kept) { passStat(onePassOn() ? 'no kept expansion' : 'off'); return old(); }
  if ('refused' in kept) { passStat(kept.refused); return old(); }
  const r = copyState(kept.c, opts, [kept.doc], kept.entries);
  if ('refused' in r) { passStat(r.refused); return old(); }
  const c = r.c;
  // (a copy is no new compiler: what its constructor takes from the options, the folds, is set here)
  if (opts.folds?.size) c.page.folds = { values: opts.folds, literal: jsLiteral };
  c.forEntry();
  const out = unitPass(c, () => c.finishPage(c.walkExpanded(r.roots[0] as DefaultTreeAdapterMap['document'])), () => new Compiler(opts).run(html));
  passStat(null);
  if (proc?.env.SN_ONE_PASS_AUDIT === '1') {
    const spliced = RENDER_STATS.spliced;
    passAuditing = true;
    let was: CompiledParts;
    try { was = again(); } finally { passAuditing = false; RENDER_STATS.spliced = spliced; }
    const text = (x: CompiledParts) => JSON.stringify(x, (_, v) => (typeof v === 'function' ? '[fn]' : v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));
    const a = text(out), b = text(was);
    if (a !== b) {
      let i = 0;
      while (a[i] === b[i]) i++;
      const field = Object.keys(out).find((k) => text({ [k]: (out as unknown as Record<string, unknown>)[k] } as unknown as CompiledParts) !== text({ [k]: (was as unknown as Record<string, unknown>)[k] } as unknown as CompiledParts));
      throw new Error(`sinter one-pass audit: ${opts.file} (${opts.page?.path}): the second pass from the kept expansion differs in \`${field}\`, at ${i}:\n  kept ${a.slice(Math.max(0, i - 160), i + 160)}\n  again ${b.slice(Math.max(0, i - 160), i + 160)}`);
    }
  }
  return out;
}

/** an entry's evaluation, which a copy of the kept walk for the route from the walk starts with empty (`fromWalk` clears it) */
const FW_FRESH = new Set(['decided', 'undecided', 'unrolls', 'foldReads', 'overLimit', 'constants', 'constantSites', 'rowPaint', 'foldWhy', 'painted', 'tplPainted', 'paintValue', 'textFolded', 'rendered', 'unrendered', 'foldedFields']);

/**
 * B1: an entry of a kept template whose evaluation decided only page-level branches and rendered rows: its page from
 * a copy of the kept walk (`copyState`, the walk's side tables listed once per template), made into the second pass's
 * there (`fromWalk`), instead of walking the kept expansion again. Null: the usual second pass (`secondPass`), counted
 * with why. `SN_FROM_WALK_AUDIT=1`: the old route beside it, the same up to numbering.
 */
function entryFromWalk(t: KeptTemplate, next: CompileOptions, again: () => CompiledParts): CompiledParts | null {
  const c = t.c;
  if (!c.fw || !fromWalkOn() || !entriesFromWalk()) return null;
  const dry = fromWalk(c, next, true);
  if (dry) { fromWalkStat(dry.why); return null; }
  const r = copyState(c, next, [], t.walked, FW_FRESH);
  if ('refused' in r) { fromWalkStat(r.refused); return null; }
  t.walked ??= r.sources;
  // (not `forEntry`: the walk took the page's path off `<html>` as it walked it)
  const d = r.c;
  if (!d.entryUrls()) { fromWalkStat('an entry\'s canonical link of another kind'); return null; }
  const res = fromWalk(d, next);
  fromWalkStat(res?.why ?? null);
  if (res) return null;
  const out = d.finishWalked();
  if (proc?.env.SN_FROM_WALK_AUDIT === '1') {
    const spliced = RENDER_STATS.spliced;
    passAuditing = true;
    let was: CompiledParts;
    try { was = again(); } finally { passAuditing = false; RENDER_STATS.spliced = spliced; }
    const a = canonicalText(out), b = canonicalText(was);
    if (a !== b) {
      let i = 0;
      while (a[i] === b[i]) i++;
      throw new Error(`sinter from-walk audit: ${next.file} (${next.page?.path}): an entry from a copy of the kept walk differs from its second pass, up to numbering, at ${i}:\n  from the walk ${a.slice(Math.max(0, i - 200), i + 200)}\n  second pass   ${b.slice(Math.max(0, i - 200), i + 200)}`);
    }
  }
  return out;
}

/** the template walked as one entry's first pass, up to its evaluation; null when its entries cannot share it */
function keepTemplate(html: string, options: CompileOptions): KeptTemplate | null {
  // (not linked: the walk is kept for every entry already, and the one that checks it would only record what none replays)
  const c = new Compiler({ ...options, definitions: undefined, units: undefined });
  // (B1: its page-level branches recorded, for each entry's second pass from a copy of this walk: `entryFromWalk`)
  if (fromWalkOn() && entriesFromWalk() && !options.dev) c.fw = { anchors: [], byEl: new Map() };
  const doc = c.expandPage(html);
  // (the expansion is the same in both passes: each entry's second pass goes on from a copy of it)
  const expanded = onePassOn() ? keptExpansion(c, doc) : undefined;
  c.walkExpanded(doc);
  // an entry's own URL compiled into the program (`$canonical`, `localeUrl()`): each entry has a program of its own
  if (!c.entryProgram()) return null;
  return { c, path: options.page!.path, checked: false, hits: 0, misses: 0, ...(expanded ? { expanded } : {}) };
}

/**
 * `<html data-sn-for>` in a build (`templates`): an entry's page from its template's first pass, kept for every entry.
 * Each entry's first pass is the same program: the entry is a constant resource only the evaluation reads
 * (`prerender`, through `fileConstants`), and what it decides is keyed by place (`instKey`). So the template is
 * walked once, each entry is only evaluated again (`decideFor`) and compiled with what it decided: one walk per
 * entry, not two. Null: the entry is compiled the usual way, when there is nothing to decide (the first pass is the
 * page), a constant the layout or the images read is one the first pass writes into its own markup, or the page has
 * errors.
 */
function fromTemplate(html: string, options: CompileOptions): CompiledParts | null {
  const cache = options.templates as Map<string, KeptTemplate | null> | undefined;
  if (!cache || !options.page || !options.prerender || options.describeOnly || options.canonicalLink === false
    || options.decided || options.unrolled || options.constants) return null;
  const key = [options.file, options.locale?.name ?? '', html].join('\0');
  let t = cache.get(key);
  if (t === undefined) cache.set(key, (t = keepTemplate(html, options)));
  if (!t) return null;
  // the first other entry: walked as well, once. Its program must be the kept one, or nothing is shared
  if (!t.checked && options.page.path !== t.path) {
    const other = keepTemplate(html, options);
    if (!other || !t.c.sameProgram(other.c)) { cache.set(key, null); return null; }
    t.checked = true;
  }
  const c = t.c;
  c.decideFor(options);
  const clean = !c.diagnostics.some((d) => d.severity === 'error' && d.code !== 'SN322');
  if (!clean || c.needsMarkup || !(c.decided.size || c.unrolls.size)) {
    // a template none of whose entries gains: no longer evaluated for the next ones
    if (++t.misses >= 2 && !t.hits) cache.set(key, null);
    return null;
  }
  // (as `compilePasses` hands the first pass's decisions to the second)
  const passOptions = (folds?: Map<string, unknown>): CompileOptions => {
    const frozen = foldedState(c);
    if (c.constants.size) for (const x of c.constantSites) frozen.add(x);
    return {
      ...options, decided: new Map(c.decided), ...(folds ? { folds } : {}), ...(c.unrolls.size ? { unrolled: new Map(c.unrolls) } : {}),
      ...(c.constants.size ? { constants: new Map(c.constants) as Map<string, ConstantWrite[]> } : {}),
      ...(c.overLimit.size ? { overLimit: new Map(c.overLimit) } : {}), ...(c.rendered.size ? { rendered: new Map(c.rendered) } : {}), ...(c.unrendered.size ? { unrendered: new Map(c.unrendered) } : {}), frozen,
    };
  };
  const pass = (folds?: Map<string, unknown>) => {
    // (the audit's old route: evaluated again, since a second pass splices the rendered blocks it is handed and changes them)
    const again = () => { c.decideFor({ ...options, foldLog: undefined }); const o2 = passOptions(folds), c2 = new Compiler(o2); return unitPass(c2, () => c2.run(html), () => new Compiler(o2).run(html)); };
    // (B1: from a copy of the kept walk, when what it decided for this entry is only page-level branches and rendered
    // rows, and no value is folded into code)
    if (folds && c.fw && fromWalkOn() && entriesFromWalk()) fromWalkStat('values folded into the code');
    return (folds ? null : entryFromWalk(t, passOptions(), again)) ?? secondPass(html, passOptions(folds), t.expanded, again);
  };
  const folds = foldValues(c);
  let out = pass(folds);
  // a component script that may change what was written into the code: the reads stay reads (`foldsEscape`)
  if (folds && foldsEscape(out, folds)) out = pass(undefined);
  // a page with errors: the usual way, which reports them as it always does
  if (out.diagnostics.some((d) => d.severity === 'error')) return null;
  // (not the render audit's compile again, which counts what the first counted)
  if (renderForced === null) t.hits++;
  // the type check reads the page as written, as `compilePasses` hands it on: the kept first pass's, once per template
  // (every entry's is the same page; checking it again per entry only repeats it)
  if (options.check && !t.typed && c.check) { t.typed = true; return { ...out, check: c.check }; }
  const { check: _, ...rest } = out;
  return rest;
}

function compilePasses(html: string, options: CompileOptions): CompiledParts & { canonicalOnly?: boolean } {
  const kept = fromTemplate(html, options);
  if (kept) return kept;
  const pass = { first: null as Compiler | null, described: undefined as CompiledParts['firstPrefetch'] };
  // (what the first pass changed of the build's unit, put back once its decisions are taken: `units.ts`)
  try {
    const out = compileTwice(html, options, pass);
    return pass.described ? { ...out, firstPrefetch: pass.described } : out;
  } finally { if (pass.first) restoreUnit(pass.first); }
}

function compileTwice(html: string, options: CompileOptions, pass: { first: Compiler | null; described?: CompiledParts['firstPrefetch'] }): CompiledParts & { canonicalOnly?: boolean } {
  let first = pass.first = new Compiler(options);
  const twice = !!options.prerender && !options.decided && !options.unrolled;
  // B1: the page-level branches recorded as the walk meets them, for a second pass from this walk (`fromWalk`)
  const recording = twice && fromWalkOn() && !options.dev && !options.describeOnly && !options.constants;
  if (recording) first.fw = { anchors: [], byEl: new Map() };
  let walk = first.walkPage(html);
  if (options.prefetchLater) pass.described = firstPrefetch(first);
  // (evaluated without writing into its markup, which the second pass from this walk compiles as it was walked: when
  // that may be its output; else as before)
  // (a unit placed: the route finishes this pass, which shares the unit's objects: each it changes is held, `touch`, and
  // its output copied off them before they are given back, `restoreUnit`)
  const notFromWalk = !recording ? null : !first.fwPlausible() ? 'no branch the build may decide' : null;
  const tryFromWalk = recording && !notFromWalk;
  if (tryFromWalk) first.decideOnly();
  else first.settle();
  // loops over constants: unrolled only when the first pass is clean (the second one compiles the rows with their item)
  // (SN322 does not count: what the first pass found running may be a loop the second one unrolls)
  const isClean = () => !first.diagnostics.some((d) => d.severity === 'error' && d.code !== 'SN322');
  // constant bindings the layout or the images read (an image's attributes, a class or a style): written before
  // them, in a second pass; it needs a clean first pass too. What the second pass applies at every depth comes
  // from the first pass's worklist (`worklist()`), so a page is compiled at most twice: what writes state, which
  // decides what is constant, is known only after a walk
  // (B1: why the second pass is not taken from the walk, counted once one is compiled; a page with none, `noSecond`)
  let pending: string | null = null;
  const noSecond = () => { if (pending) fromWalkStat(`no second pass (${pending})`); pending = null; };
  const second = (clean: boolean) => {
    const unrolled = first.unrolls.size && clean ? first.unrolls : null;
    const constants = first.constants.size && clean ? first.constants as Map<string, ConstantWrite[]> : null;
    // (not in a description: the build gives one entry's to every entry of a template, `entryDescription`, so what it
    // requests ahead must not hold the entry's values)
    const folds = options.describeOnly ? undefined : foldValues(first);
    // reads of build-time constants that the code can hold as literals are reason enough for a second pass (`foldGain`)
    if (!first.decided.size && !unrolled && !constants && !(clean && folds && foldGain(first, folds))) return null;
    const frozen = foldedState(first);
    if (constants) for (const s of first.constantSites) frozen.add(s);
    // (counted: a page of its own, or a template's entry its kept walk does not serve, parses and expands again)
    passStat(!options.page ? 'a page of its own' : options.templates ? 'an entry compiled alone' : 'an entry, no kept templates');
    // (counted too: why the walk was not kept for it, or why the second pass was not taken from it)
    // (a page that recorded no branch the build may decide, which the route does not try: counted apart from its
    // refusals, by what its second pass applies; a branch it decided all the same is one the walk does not record, a
    // component's own)
    if (notFromWalk) fromWalkStat(`not tried, ${notFromWalk}: ${constants ? 'constants the layout or the images read' : [...first.decided.keys()].some((k) => k.includes('|use:')) ? 'a choice decided' : unrolled ? 'a loop unrolled' : first.decided.size ? 'a branch the walk does not record decided' : 'values folded into the code'}`);
    else if (pending) fromWalkStat(pending);
    pending = null;
    const pass = (f: Map<string, unknown> | undefined) => {
      const o2: CompileOptions = { ...options, decided: first.decided, ...(f ? { folds: f } : {}), ...(unrolled ? { unrolled } : {}), ...(first.rendered.size ? { rendered: first.rendered } : {}), ...(first.unrendered.size ? { unrendered: first.unrendered } : {}), ...(constants ? { constants } : {}), ...(first.overLimit.size ? { overLimit: first.overLimit } : {}), frozen };
      const c2 = new Compiler(o2);
      return unitPass(c2, () => appliedLog(first, options, !!constants, () => c2.run(html)), () => new Compiler(o2).run(html));
    };
    const out = pass(folds);
    // a component script that may change what was written into the code: the reads stay reads (`foldsEscape`)
    if (!folds || !foldsEscape(out, folds)) return out;
    return first.decided.size || unrolled || constants ? pass(undefined) : null;
  };
  // B1: the second pass from this walk (`fromWalk`), when the first decided only page-level branches and rendered rows,
  // and folds no value into code; else, as before with the decisions it took (the evaluation that writes into its markup
  // again where its output or its constants need it)
  if (twice && tryFromWalk) {
    const quiet = first.quietFinish() && (!first.placedUnit || first.checkOrder);
    const loops = first.unrolls.size > 0, consts = first.constants.size > 0;
    // (values folded into code: the walk compiled none, so the page is finished from it and then checked: where code it
    // ships reads one (`shipsFold`), it is compiled again; the second pass is given them as before)
    const values = foldValues(first);
    // (a loop unrolled only in a clean first pass, which a first pass that is not quiet knows once it is finished)
    const clean = isClean(), unrolled = loops && clean;
    // (with a unit placed, only where the type check took the unit's check data in its walk's order: `units.ts`)
    // (a page that is not quiet: its loops unroll where the finished first pass is clean, `settles`; the route finishes
    // this one, and where that reports an error, the page is compiled the old way, below)
    const settles = loops && !quiet && first.fwFinishAlike();
    // (constants the images read: an image's own attributes, which the route writes into rows it splices; on a clean
    // first pass only, as the old route writes them, `second`)
    const imageConsts = consts && clean && imageConstants(first.constants as Map<string, ConstantWrite[]>);
    const frozen = foldedState(first);
    if (imageConsts) for (const x of first.constantSites) frozen.add(x);
    const next: CompileOptions | null = (!consts || imageConsts) && !first.needsMarkup && (!loops || quiet || settles) && (first.decided.size || unrolled) && (!first.placedUnit || first.checkOrder) ? {
      ...options, decided: new Map(first.decided), ...(unrolled ? { unrolled: new Map(first.unrolls) } : {}), ...(first.rendered.size ? { rendered: new Map(first.rendered) } : {}),
      ...(first.unrendered.size ? { unrendered: new Map(first.unrendered) } : {}), ...(first.overLimit.size ? { overLimit: new Map(first.overLimit) } : {}), frozen,
      ...(imageConsts ? { constants: new Map(first.constants) as Map<string, ConstantWrite[]> } : {}),
    } : null;
    if (next) {
      // (the type check reads the first pass's unit as its walk made it: its lists' lengths before the walk is taken on,
      // which only adds to them; and the first pass's errors, as the second pass's output is given them)
      const check = first.check, lens = check && [check.frames.length, check.exprs.length, check.resources.length];
      const errors = { diagnostics: first.diagnostics.slice() } as unknown as Compiler;
      // (the rendered rows as they are: the route splices and spaces them; where it then gives up, the second pass
      // splices them as they were)
      const rowsWere = next.rendered?.size ? [...next.rendered.values()].map((x) => snapTree({ nodeName: '#document-fragment', childNodes: x.nodes } as unknown as P5Parent)) : [];
      const r = fromWalk(first, next);
      if (r?.spent) for (const x of rowsWere) restoreTree(x.slice(1));
      if (check && r?.spent !== false) { check.frames.length = lens![0]!; check.exprs.length = lens![1]!; check.resources.length = lens![2]!; }
      if (!r || r.spent || quiet) {
        let got: (CompiledParts & { canonicalOnly?: boolean }) | null = null, why = r?.why ?? null;
        if (!r) {
          got = first.finishPage(walk);
          // (the output off the unit's objects, which are given back before anything else places the unit: the audit's)
          if (first.placedUnit) { got = detachOutput(got); restoreUnit(first); }
          // code it ships reads a value the second pass writes into the code (the walk compiled every read as one)
          if (values && shipsFold(got, values)) { why = 'values folded into the code that ships'; got = null; }
          // a page that is not quiet, which its finish found not clean: the old route did not unroll its loops; compiled so
          else if (settles && got.diagnostics.some((d) => d.severity === 'error' && d.code !== 'SN322')) {
            fromWalkStat('a loop unrolled on a page that is not quiet, not clean');
            const p2 = { first: null as Compiler | null };
            try { return withoutFromWalk(() => compileTwice(html, options, p2)); } finally { if (p2.first) restoreUnit(p2.first); }
          }
        }
        fromWalkStat(why);
        if (!got) {
          passStat(!options.page ? 'a page of its own' : options.templates ? 'an entry compiled alone' : 'an entry, no kept templates');
          // (as `second` compiles it: the values folded, unless a component script left in the page may change one)
          const run = (f: Map<string, unknown> | undefined) => { const o2: CompileOptions = { ...next, ...(f ? { folds: f } : {}) }, c2 = new Compiler(o2); return unitPass(c2, () => c2.run(html), () => new Compiler(o2).run(html)); };
          got = run(values);
          if (values && foldsEscape(got, values)) got = run(undefined);
        }
        const out = withFirstErrors(errors, check ? { ...got, check } : got);
        if (proc?.env.SN_FROM_WALK_AUDIT === '1') { restoreUnit(first); fromWalkAudit(html, options, out, why === null); }
        return out;
      }
      pending = r.why;
    } else pending = first.needsMarkup ? 'constants written into the first pass\'s own markup (prefold)' : consts && !clean ? 'constants on a page that is not clean (prefold)'
      : consts && !imageConsts ? 'a class or a style the layout reads (prefold)' : loops && !quiet ? 'a loop unrolled on a page that is not quiet' : first.placedUnit && !first.checkOrder ? 'a unit placed, its check data out of order' : values && foldGain(first, values) ? 'values folded into the code' : 'nothing decided';
    // (the old route from here, with these decisions where they are all it reads)
    if (!quiet || first.needsMarkup || !(first.decided.size || unrolled || consts)) first.settleAgain();
  }
  // a second pass whatever the rest of the first one does: nothing of that rest is read (its markup, its tables, its
  // diagnostics), so the first stops at its decisions. Known only when the rest cannot report an error (`quietFinish`)
  // (the type check reads the first pass's unit, below: the walk made all of it, `finishPage` adds nothing to it; with a
  // unit placed, only where the walk took the unit's check data in its order: `units.ts`)
  if (twice && first.quietFinish() && (!first.placedUnit || first.checkOrder)) {
    const got = second(isClean()), out = got && withFirstErrors(first, first.check ? { ...got, check: first.check } : got);
    // (the first pass's unit given back first: the audit's compile places it again)
    if (out && tryFromWalk && proc?.env.SN_FROM_WALK_AUDIT === '1') { restoreUnit(first); fromWalkAudit(html, options, out, false); }
    if (out) return out;
  }
  // a first pass that is finished (its output, or its diagnostics read): compiled again without the build's units, whose
  // objects it shares and whose numbers would then reach the output (`units.ts`)
  // (A2, stage5-a1.md: compiled again with a finished unit of its own, as a second pass places one, its output copied
  // off it; not under the type check, whose unit this pass's output carries and a finished unit has no part of)
  let finished: CompiledParts & { canonicalOnly?: boolean } | null = null;
  if (first.placedUnit || first.earlyDefs) {
    unitFallback('a first pass that is finished');
    restoreUnit(first);
    const again = (units: boolean) => {
      first = pass.first = new Compiler(units ? options : { ...options, units: undefined });
      if (units) first.finishedFirst = true;
      walk = first.walkPage(html);
      if (options.prefetchLater) pass.described = firstPrefetch(first);
      first.settle();
    };
    if (options.units && units2On() && !options.check && !options.dev) {
      const c = new Compiler(options);
      finished = unitPass(c, () => { first = pass.first = c; c.finishedFirst = true; walk = c.walkPage(html); if (options.prefetchLater) pass.described = firstPrefetch(c); c.settle(); return c.finishPage(walk, true); },
        () => { again(false); return first.finishPage(walk, true); });
    } else again(false);
  }
  const out = finished ?? first.finishPage(walk, true);
  // `data-sn-if` templates over state nothing writes: decided now, the page compiled again with their branches in place
  const withLate = (o: typeof out) => (o.lateDiagnostics ? { ...o, diagnostics: [...o.diagnostics, ...o.lateDiagnostics] } : o);
  if (!twice) { SHIFT_STATS.first ||= hasDefinitions(first) || proc?.env.SN_UNITS_SHIFT_AT === 'walk'; return withLate(out); }
  const next = second(isClean());
  if (!next) { noSecond(); SHIFT_STATS.first ||= hasDefinitions(first) || proc?.env.SN_UNITS_SHIFT_AT === 'walk'; return withLate(out); }
  // the type check reads the page as written: in the second pass an unrolled loop's rows have no loop variable, so a
  // component prop in one (`{ post: p }`) was SN208 "Cannot find name 'p'" in `sinter check` of a `static` page
  return withFirstErrors(first, out.check ? { ...next, check: out.check } : next);
}

/**
 * The second pass's output with the errors the first pass found and it did not: those in markup it does not compile
 * (a branch decided away, `data-sn-if="false"`). They kept the page from unrolling (`isClean`), so they are reported,
 * each at its place, as the page's own (redesign-notes/bugs.md, bug 6).
 */
function withFirstErrors<T extends { diagnostics: Diagnostic[] }>(first: Compiler, out: T): T {
  const key = (d: Diagnostic) => `${d.code} ${d.file}:${d.line}:${d.col} ${d.message}`;
  const lost = first.diagnostics.filter((d) => d.severity === 'error' && d.code !== 'SN322');
  if (!lost.length) return out;
  const has = new Set(out.diagnostics.map(key));
  const add = lost.filter((d) => !has.has(key(d)));
  return add.length ? { ...out, diagnostics: [...out.diagnostics, ...add] } : out;
}

/**
 * A second pass `run` on `c`, which may place a unit of its own (`units.ts`): its output copied off the unit's objects,
 * which are then given back; where the unit does not hold for the page (`unitStale`: refused, or what the walk added
 * beside it), the pass is compiled again without the second pass's units (`again`), counted.
 */
function unitPass(c: Compiler, run: () => CompiledParts, again: () => CompiledParts): CompiledParts {
  c.unitHeld = true;
  let o: CompiledParts;
  try { o = run(); if (c.placedUnit && !c.unitStale) o = detachOutput(o); } finally { restoreUnit(c); }
  if (!c.unitStale) return o;
  unitFallback(`pass 2: ${c.unitStale}`);
  const was = forceUnits2(false);
  try { return again(); } finally { forceUnits2(was); }
}

/**
 * A second pass's output, off the objects of the unit it placed (`units.ts`, `holdUnit`), which are given back as they
 * were after it: its IR and the early file's, copied (what else it returns is the page's own, or text).
 */
function detachOutput<T extends CompiledParts>(o: T): T {
  return { ...o, ir: structuredClone(o.ir), fns: o.fns.slice(), ...(o.early ? { early: structuredClone(o.early) } : {}), ...(o.sources ? { sources: structuredClone(o.sources) } : {}) };
}
/** row programs are on unless `SN_ROW_FN=0` (every value its own call through the table, as before) */
export function rowFnOn(): boolean { return rowFnForced ?? proc?.env.SN_ROW_FN !== '0'; }
let rowFnForced: boolean | null = null;

/** rows are rendered at build time unless `SN_RENDER=0` (the second pass then compiles every row, as before) */
export function renderOn(): boolean { return renderForced ?? proc?.env.SN_RENDER !== '0'; }
/** the render audit's compile without rendering (`compileParts`) */
let renderForced: boolean | null = null;
