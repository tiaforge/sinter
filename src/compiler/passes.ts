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
import type { Diagnostic } from './diagnostics.js';
import { RENDER_STATS, Compiler, INERT_FILLS, SHARED, OWN_SCRIPTS, RENDERED_FILE, REWROTE, MARKED, SCOPED, WRITTEN } from './compile.js';
import { hasDefinitions } from './instances.js';
import { foldValues, foldGain } from './prerender.js';
import { firstPrefetch } from './early-parts.js';
import { foldedState } from './second-pass.js';
import { isSecondPass, unclean } from './hand-off.js';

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
/** (`unitShift` for the other modules: a function, not the `let`, test/compiler/module-state.test.ts) */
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
function copyState(from: Compiler, opts: CompileOptions, roots: object[], listed?: WeakEntries): { c: Compiler; roots: object[]; entries: WeakEntries } | { refused: string } {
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
  const entries: WeakEntries = [];
  if (listed) {
    // a copy of a copy that listed its side tables' entries: those, copied (no lookups of every object in every table)
    for (const e of listed) {
      const b = e.field === null ? e.mod! : to[e.field] as Weak, mine: Array<[object, unknown]> = [];
      for (const [k, v] of e.pairs) { const x = copy(k), y = copy(v); put(b, x, y); mine.push([x, y]); }
      entries.push({ field: e.field, ...(e.mod ? { mod: e.mod } : {}), pairs: mine });
    }
  } else {
    const lists = weak.map((w) => ({ field: w.field, ...(w.field === null ? { mod: w.b } : {}), pairs: [] as Array<[object, unknown]> }));
    const entry = (j: number, o: object) => {
      const w = weak[j]!, x = memo.get(o)!;
      const y = w.a instanceof WeakMap ? copy(w.a.get(o)) : true;
      put(w.b, x, y);
      lists[j]!.pairs.push([x, y]);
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
  }
  if (refused) return { refused };
  return { c: to as unknown as Compiler, roots: outRoots, entries };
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
type KeptTemplate = { c: Compiler; path: string; checked: boolean; hits: number; misses: number; typed?: boolean; expanded?: KeptExpansion };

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

/**
 * An entry's second pass (`fromTemplate`): from a copy of the kept expansion when there is one, else compiled from the
 * page as before. `SN_ONE_PASS_AUDIT=1`: one from the kept expansion is compiled the old way beside it and must be the
 * same, every field.
 */
function secondPass(html: string, opts: CompileOptions, kept: KeptExpansion | undefined, again: () => CompiledParts): CompiledParts & { canonicalOnly?: boolean } {
  // (either way a second pass, which may place a unit of its own: `unitPass`)
  const old = () => secondRun(html, opts);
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

/** the template walked as one entry's first pass, up to its evaluation; null when its entries cannot share it */
function keepTemplate(html: string, options: CompileOptions): KeptTemplate | null {
  // (not linked: the walk is kept for every entry already, and the one that checks it would only record what none replays)
  const c = new Compiler({ ...options, definitions: undefined, units: undefined });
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
    || isSecondPass(options)) return null;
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
  const clean = !c.diagnostics.some(unclean);
  if (!clean || c.needsMarkup || !(c.decided.size || c.unrolls.size)) {
    // a template none of whose entries gains: no longer evaluated for the next ones
    if (++t.misses >= 2 && !t.hits) cache.set(key, null);
    return null;
  }
  // (as `compilePasses` hands the first pass's decisions to the second; copies, since `c` is decided again for the next entry)
  const passOptions = (folds: Map<string, unknown> | undefined): CompileOptions => {
    const d = decisions(c, true, true);
    return handOff(options, d, frozenBy(c, d), folds);
  };
  const pass = (folds: Map<string, unknown> | undefined) => {
    // (the audit's old route: evaluated again, since a second pass splices the rendered blocks it is handed and changes them)
    const again = () => { c.decideFor({ ...options, foldLog: undefined }); return secondRun(html, passOptions(folds)); };
    return secondPass(html, passOptions(folds), t.expanded, again);
  };
  const out = withFolds(pass, foldValues(c));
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
  // a first pass on `c`: walked up to its decisions, its prefetch described as the walk left it (`prefetchLater`), settled
  const walkFirst = (c: Compiler, finished: boolean) => {
    pass.first = c;
    if (finished) c.finishedFirst = true;
    const w = c.walkPage(html);
    if (options.prefetchLater) pass.described = firstPrefetch(c);
    c.settle();
    return w;
  };
  const twice = !!options.prerender && !isSecondPass(options);
  let first = new Compiler(options), walk = walkFirst(first, false);
  // loops over constants: unrolled only when the first pass is clean (the second one compiles the rows with their item)
  // (SN322 does not count: `unclean`)
  const isClean = () => !first.diagnostics.some(unclean);
  // constant bindings the layout or the images read (an image's attributes, a class or a style): written before
  // them, in a second pass; it needs a clean first pass too. What the second pass applies at every depth comes
  // from the first pass's worklist (`worklist()`), so a page is compiled at most twice: what writes state, which
  // decides what is constant, is known only after a walk
  const second = (clean: boolean) => {
    // (the first pass's own tables: nothing decides it again)
    const d = decisions(first, false, clean);
    // (not in a description: the build gives one entry's to every entry of a template, `entryDescription`, so what it
    // requests ahead must not hold the entry's values)
    const folds = options.describeOnly ? undefined : foldValues(first);
    // reads of build-time constants that the code can hold as literals are reason enough for a second pass (`foldGain`)
    if (!first.decided.size && !d.unrolled && !d.constants && !(clean && folds && foldGain(first, folds))) return null;
    const frozen = frozenBy(first, d);
    // (counted: a page of its own, or a template's entry its kept walk does not serve, parses and expands again)
    passStat(!options.page ? 'a page of its own' : options.templates ? 'an entry compiled alone' : 'an entry, no kept templates');
    // (again without the folds only when something else was decided, read after the pass: else the first pass is the page)
    return withFolds((f) => secondRun(html, handOff(options, d, frozen, f)), folds, () => !!(first.decided.size || d.unrolled || d.constants));
  };
  // a second pass whatever the rest of the first one does: nothing of that rest is read (its markup, its tables, its
  // diagnostics), so the first stops at its decisions. Known only when the rest cannot report an error (`quietFinish`)
  // (the type check reads the first pass's unit, below: the walk made all of it, `finishPage` adds nothing to it; with a
  // unit placed, only where the walk took the unit's check data in its order: `units.ts`)
  if (twice && first.quietFinish() && (!first.placedUnit || first.checkOrder)) {
    const got = second(isClean()), out = got && withFirstErrors(first, first.check ? { ...got, check: first.check } : got);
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
    const again = (units: boolean) => { first = new Compiler(units ? options : { ...options, units: undefined }); walk = walkFirst(first, units); };
    if (options.units && units2On() && !options.check && !options.dev) {
      const c = new Compiler(options);
      finished = unitPass(c, () => { first = c; walk = walkFirst(c, true); return c.finishPage(walk, true); },
        () => { again(false); return first.finishPage(walk, true); });
    } else again(false);
  }
  const out = finished ?? first.finishPage(walk, true);
  // `data-sn-if` templates over state nothing writes: decided now, the page compiled again with their branches in place
  const withLate = (o: typeof out) => (o.lateDiagnostics ? { ...o, diagnostics: [...o.diagnostics, ...o.lateDiagnostics] } : o);
  if (!twice) { SHIFT_STATS.first ||= hasDefinitions(first) || proc?.env.SN_UNITS_SHIFT_AT === 'walk'; return withLate(out); }
  const next = second(isClean());
  if (!next) { SHIFT_STATS.first ||= hasDefinitions(first) || proc?.env.SN_UNITS_SHIFT_AT === 'walk'; return withLate(out); }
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
  const lost = first.diagnostics.filter(unclean);
  if (!lost.length) return out;
  const has = new Set(out.diagnostics.map(key));
  const add = lost.filter((d) => !has.has(key(d)));
  return add.length ? { ...out, diagnostics: [...out.diagnostics, ...add] } : out;
}

/** what a first pass decided, as its second pass is handed it (`handOff`) */
type Decisions = Pick<CompileOptions, 'unrolled' | 'constants' | 'overLimit' | 'rendered' | 'unrendered'> & { decided: Map<string, boolean> };

/**
 * A first pass's decisions for its second pass: `decided` always (which says it is one, `isSecondPass`), the rest where
 * it has any; its unrolled loops and constants only when it is `clean`. `copy`: copies of its tables, for a first pass
 * decided again for the next entry (`fromTemplate`, `decideFor`); else its own, shared with the second pass.
 */
function decisions(c: Compiler, copy: boolean, clean: boolean): Decisions {
  const own = <T>(m: Map<string, T>) => (copy ? new Map(m) : m);
  return {
    decided: own(c.decided), ...(c.unrolls.size && clean ? { unrolled: own(c.unrolls) } : {}),
    ...(c.constants.size && clean ? { constants: own(c.constants) as Map<string, ConstantWrite[]> } : {}),
    ...(c.overLimit.size ? { overLimit: own(c.overLimit) } : {}), ...(c.rendered.size ? { rendered: own(c.rendered) } : {}), ...(c.unrendered.size ? { unrendered: own(c.unrendered) } : {}),
  };
}

/** the state fields the second pass holds fixed (`fixedState`): what the decisions read (`foldedState`), and the constants' sites when it writes them */
function frozenBy(c: Compiler, d: Decisions): Set<string> {
  const frozen = foldedState(c);
  if (d.constants) for (const s of c.constantSites) frozen.add(s);
  return frozen;
}

/** a second pass's options: the page's, with the first pass's decisions, the state they hold fixed, and the folds if any */
function handOff(options: CompileOptions, d: Decisions, frozen: Set<string>, folds: Map<string, unknown> | undefined): CompileOptions {
  return { ...options, ...d, ...(folds ? { folds } : {}), frozen };
}

/** a second pass, given the folds or none (`withFolds`) */
type FoldPass<T> = (folds: Map<string, unknown> | undefined) => T;

/**
 * A second pass with `folds`, compiled again without them where a component script may change what was written into
 * the code: the reads stay reads (`foldsEscape`). Not again when `without` says that pass gains nothing: null.
 */
function withFolds<T extends CompiledParts>(pass: FoldPass<T>, folds: Map<string, unknown> | undefined): T;
function withFolds<T extends CompiledParts>(pass: FoldPass<T>, folds: Map<string, unknown> | undefined, without: () => boolean): T | null;
function withFolds<T extends CompiledParts>(pass: FoldPass<T>, folds: Map<string, unknown> | undefined, without = () => true): T | null {
  const out = pass(folds);
  if (!folds || !foldsEscape(out, folds)) return out;
  return without() ? pass(undefined) : null;
}

/** a second pass compiled from the page with `opts`, through `unitPass` (it may place a unit of its own) */
function secondRun(html: string, opts: CompileOptions): CompiledParts {
  const c2 = new Compiler(opts);
  return unitPass(c2, () => c2.run(html), () => new Compiler(opts).run(html));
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
