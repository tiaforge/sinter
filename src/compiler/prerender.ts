// Build-time evaluation: the page's program evaluated against what the build knows (prerender, the worklist), rows
// rendered for the second pass (rowRenderer), and the constants and folded values it writes into the page.
import { isElement, attr, detach, findBody, setAttr, KEPT_ATTRS, type P5Element, type P5Node, type P5Parent, type P5Template } from './dom.js';
import { touchEl } from './instances.js';
import { FAIL, writeFirstPaint, firstPaintValue, paintable, StyleWrites, FOLDED, styleBatchOn, type Kind, type ConstantWrite } from './first-paint.js';
import { proc } from './proc.js';
import { isSecondPass, unclean } from './hand-off.js';
import { rowProgram, PURE_NAMES, paintsOf, UNDEFINED, rowFnStat, ROW_PARTS, rowLayout, type RowFns, type RowRec, type RowLayout } from './row-program.js';
import { rowFnOn, renderOn } from './route-switches.js';
import { schemesOf, $k } from '../runtime/security.js';
import { deepFreeze, plainData, jsonKeeps, cloneArg, frozenPlain, frozenTree, pickFields, frozenCopy, DEEP_FROZEN, frozenData } from './plain-data.js';
import { failsFirst } from './expr-queries.js';
import { unitTable, unitFallback, type BuildUnit } from './units.js';
import { caseCode, NAME_START } from './code-text.js';
import { nsLocal, foldsInto } from './expr.js';
import { contentNs, pageLocale, axisEntryOf } from './declarations.js';
import { date, isCalendarDate, bytes, number } from '../runtime/helpers.js';
import { config } from '../runtime/config.js';
import { $hv, $hq, $href } from '../runtime/url.js';
import type { Binding, PathRef, TemplateDef, NodeDef } from '../ir.js';
import type { FoldArg, EarlyParts } from './types.js';
import { report } from './positions.js';
import { foldReason } from '../fold-check.js';
import { scriptJson } from './files.js';
import * as parse5 from 'parse5';
import type { DefaultTreeAdapterMap } from 'parse5';
import { resourceReads } from './embed-reads.js';
import { fillStays } from './expand.js';
import { componentFile } from './component-files.js';
import type { Compiler, RenderedRows } from './compile.js';
import { mergeText, MARKED, WRITTEN, RENDERED_FILE, SCOPED, MARKS, REWROTE } from './node-marks.js';
import { strs } from './ir-pieces.js';
import { newWalkMemo, resultKey, dataKey, FOLD_MEMO, decidedEntries, CONTROL, PAINTED, STOP, SKIP, EXPANSION_LIMIT, NoRender, renderStat, LOOP_HEAD, type FnTable, type EvalCand, type FoldMemo, type PickedCase, type BindPlan, type Decided, type WalkMemo } from './evaluation.js';
import { isContentNsModule } from './markup-names.js';
import { realNode } from './component-uses.js';
import { instKey, choiceKey, constKey, dryRun } from './second-pass.js';
import { inKept, stateSites } from './finish.js';
import { writtenState } from './aliases.js';

/** a prototype no plain object has: `plainData` refuses `Math` itself as a value, as it does a class */
const NOT_PLAIN = Object.freeze(Object.create(null) as object);
/**
 * `Math` for the build-time evaluator: its own functions and constants, but `random`, which throws however it is
 * read (`Math['random']`, `const { random } = Math`, a descriptor), as does any name `Math` does not have. Nothing
 * in a page's expression can write to the build's own `Math` through it.
 */
function buildMath(NOT: Error): object {
  const no = (): never => { throw NOT; };
  return new Proxy(Math, {
    get: (t, k) => (k !== 'random' && Object.hasOwn(t, k) ? Reflect.get(t, k) : no()),
    getPrototypeOf: () => NOT_PLAIN,
    getOwnPropertyDescriptor: no, set: no, defineProperty: no, deleteProperty: no, setPrototypeOf: no, preventExtensions: no,
  });
}

/**
 * Writes page-level bindings whose value is a build-time constant into the HTML: they read only
 * literal state fields (not persisted) and constants, and evaluate without error to a value the
 * runtime would write as is. Helpers that may not fold (`helperCalls`), `$locale`, resources but `file:` ones, the
 * clock and the URL are not constant: those bindings render in the browser (early chunk or page module).
 */
/** `decideOnly`: what it decides and would write, with nothing written into the markup (a kept template's entries, `decideFor`) */
export function prerender(cx: Compiler, decideOnly = false) {
  /** `tpl`: in a template's content, written there only when it can never change; `if`: a condition decided for a second pass; `for`: a loop unrolled in it */
  type Cand = EvalCand;
  // (a kept template's entries evaluate one program: what is read of it alone is kept for the next entry, `evalProgram`)
  const keep = decideOnly && !cx.placedUnit, kept = keep ? cx.evalProgram : null;
  const reuse = !!kept && kept.shape === programShape(cx);
  const cands: Cand[] = reuse ? kept!.cands : [];
  const written = reuse ? kept!.written : writtenState(cx);
  const fixed = (ds: PathRef[] | undefined) => strs(ds).every((d) => {
    // a `file:` resource and its status: constants nothing writes
    if (fileConstant(cx, d)) return true;
    // a namespace member's call depends on `$locale` (i18n libraries export namespaces): one that may fold reads no
    // locale, and anything else that reads it throws in the evaluator
    if (d === '$locale' && cx.opts.helperFold) return true;
    const m = /^\$s(\d+)\.([^.]+)/.exec(d);
    return !!m && m[2] !== '*' && m[2] !== '**' && !written.has(`$s${m[1]}`) && !written.has(`$s${m[1]}.${m[2]}`);
  });
  const value = (el: P5Element, b: Binding, tpl: boolean) => {
    if (b.f === undefined || b.e || !['text', 'attr', 'class', 'style', 'show', 'model'].includes(b.k)) return;
    if (b.k === 'class' && !b.n) return;
    if (b.k === 'text' && el.childNodes.some(isElement)) return;
    if (b.k === 'model' && (tpl || !['checkbox', 'radio', 'text', 'number'].includes(b.n!))) return;
    if (tpl && (b.w?.length || !fixed(b.d))) return;
    cands.push({ el, b, f: b.f, ...(tpl ? { tpl: true as const } : {}) });
  };
  const decide = (el: P5Element, b: Binding) => {
    // an if over `$build` is a candidate whatever it reads: it may be decided as the browser will see it (below)
    if (isSecondPass(cx.opts) || b.k !== 'if' || b.f === undefined || (!fixed(b.d) && !cx.fns[b.f]!.includes('$.$build')) || !instKey(cx, el)) return;
    cands.push({ el, b, f: b.f, if: true });
  };
  // a loop over a constant list whose rows need nothing at run time: each row's bindings read only the item, its
  // index, constants and state nothing writes (no handler, model, state, `$el`, component script); a template in a
  // row is decided or unrolled per row (`rowsOf`)
  const ROW = new Set(['text', 'attr', 'class', 'style', 'show']);
  const unroll = (el: P5Element, b: Binding) => {
    if (!collecting(cx) || b.k !== 'for' || b.f === undefined || b.e || !fixed(b.d) || !instKey(cx, el)) return;
    if (!cx.templates[b.x!]) return;
    cands.push({ el, b, f: b.f, for: true });
  };
  // in a kept element nothing is decided or unrolled at build time: its nodes are numbered alike on every page that
  // keeps it, whatever each page passes it, and the next page's code takes them over (swaps, §3)
  if (!reuse) {
    for (const { el, node } of cx.paints) for (const b of node.b) { value(el, b, false); if (!inKept(cx, el)) { decide(el, b); unroll(el, b); } }
    // a unit's elements come first (placed before the page's walk): its part of the candidates, read once for the build
    // (`unitCands`), each asked here only what depends on the page
    const mine = cx.placedUnit ? unitCands(cx.placedUnit, cx.tplEls, cx.fns) : null;
    if (mine) for (const x of mine.list) { if (x.k === 0) { if (fixed(x.b.d)) cands.push({ el: x.el, b: x.b, f: x.b.f!, tpl: true }); } else decide(x.el, x.b); }
    let skip = mine?.size ?? 0;
    for (const [node, el] of cx.tplEls) { if (skip) { skip--; continue; } for (const b of node.b) { value(el, b, true); decide(el, b); } }
  }
  const choosing = reuse ? kept!.choosing : collecting(cx) && [...cx.pointOf.values()].some((p) => p.pick);
  if (!cands.length && !choosing && !cx.textRoots.length) return;
  // everything the page could call is shadowed: what is not a constant throws
  const NOT = new Error('not a build-time constant');
  const stub = new Proxy(function () {}, { apply() { throw NOT; }, get() { throw NOT; } });
  const params = new Map<string, unknown>([['$k', $k], ['$href', $href], ['$hq', $hq], ['$hv', $hv]]);
  // (`location`: the browser's, as in a pattern page's `$canonical`; a test environment may have one)
  params.set('Math', buildMath(NOT));
  for (const h of ['Date', 'Intl', 'location', 'date', 'relative', 'number', 'bytes', ...cx.opts.helpers.names]) params.set(h, stub);
  // the app's helpers: a call over constants runs here when the static check lets it (`helperFold`), else its stub
  // records which helper kept the binding in the browser, for SN322
  const folding = (cx.folding = helperCalls(cx, NOT));
  for (const h of cx.opts.helpers.names) params.set(h, folding.fn(h));
  // a page in one language (`localePrefix`, `languages()`, or a literal `<html lang>`): what depends only on the
  // language is written as the browser would. A calendar date (`2026-11-11`) is the same day everywhere; a moment
  // (`…T09:00Z`) is the visitor's time zone's, unless the options name one
  const lang = pageLocale(cx);
  if (lang) {
    // the browser's own formatters, with the page's language as the locale for the call
    const inLang = <T>(f: () => T): T => {
      const was = config.locale;
      config.locale = { get: () => lang, set: () => {} };
      // (in the page's `<html lang>`: dev builds check the app's locale against it, `IR.lf`)
      try { const v = f(); if (!cx.opts.locale) cx.langFolded = true; return v; } finally { config.locale = was; }
    };
    params.set('number', (v: unknown, o?: Intl.NumberFormatOptions) => inLang(() => number(v, o)));
    params.set('bytes', (v: unknown) => inLang(() => bytes(v)));
    params.set('date', (v: unknown, style?: any, timeStyle?: any) => {
      const zoned = style?.timeZone && !timeStyle && (typeof v === 'number' || (typeof v === 'string' && /T.*(Z|[+-]\d\d:?\d\d)$/i.test(v)));
      if (!zoned && (timeStyle || !isCalendarDate(v))) throw NOT;
      return inLang(() => date(v, style));
    });
  }
  for (const [ns, { members, module }] of Object.entries(cx.opts.helpers.namespaces)) for (const m of members) params.set(nsLocal(ns, m), isContentNsModule(module) ? stub : folding.fn(`${ns}$${m}`));
  // content namespaces (the built-in messages too): an entry in the page's language, formatted as the browser would
  const cns = contentNs(cx);
  for (const [ns, spec] of Object.entries(cns)) for (const m of cx.opts.helpers.namespaces[ns]?.members ?? []) {
    params.set(nsLocal(ns, m), (p?: Record<string, unknown>) => {
      const t = spec.entries[m];
      if (spec.format === null) {
        if (typeof t !== 'string') throw NOT;
        return p ? t.replace(/\{(\w+)\}/g, (x, n) => (n in p ? String(p[n]) : x)) : t;
      }
      if (!spec.formatFn || t === undefined) throw NOT;
      const v = spec.formatFn(t, p, cx.opts.locale?.name ?? null);
      if (!plainData(v)) throw NOT;
      return v;
    });
  }
  // the worklist evaluates the rows' templates and bindings too, and which component each choice renders
  const rowCodes = reuse ? [] : collecting(cx) ? [
    ...cx.templates.flatMap((tp) => tp.nodes.flatMap((n) => n.b.filter((b) => b.f !== undefined && (ROW.has(b.k) || b.k === 'if' || b.k === 'for')).map((b) => cx.fns[b.f!]!))),
    ...[...cx.pointOf.values()].flatMap((p) => (p.pick ? [p.pick.code] : [])),
    ...[...cx.pointOf.values()].flatMap((p) => p.group?.cases.map(caseCode) ?? []),
    ...cx.runtimePlacements.flatMap((P) => (P.node.b[0]?.f !== undefined ? [cx.fns[P.node.b[0].f]!] : [])),
  ] : [];
  const texts = reuse ? kept!.texts : cx.textRoots.filter((t) => !t.b.e && t.b.f !== undefined && fixed(t.b.d) && !inKept(cx, t.parent as P5Node));
  const usedCodes = (): string[] => {
    // (each code once, where it is first named: the states' fields, the candidates, the rows', the texts')
    const set = new Set<string>();
    for (const st of cx.stateInits) for (const x of st.fields) set.add(x.code);
    for (const c of cands) set.add(cx.fns[c.f]!);
    for (const c of rowCodes) set.add(c);
    for (const t of texts) set.add(cx.fns[t.b.f!]!);
    return [...set];
  };
  const used = reuse ? kept!.used : usedCodes();
  // (kept: the program read once, its functions compiled once with the names they see as variables each entry sets)
  if (keep && !reuse) cx.evalProgram = { shape: programShape(cx), walk: newWalkMemo(), cands, written, choosing, texts, used, tables: new Map() };
  let fnOf: FnTable;
  if (keep) {
    const prog = cx.evalProgram!, names = [...params.keys()], key = names.join(',');
    let t = prog.tables.get(key);
    if (t === undefined) {
      try {
        // eslint-disable-next-line no-new-func -- build time only: the page's own compiled expressions, the evaluation's names bound per entry
        const [bind, fns] = new Function(`"use strict"; let ${names.join(', ')}; return [(v) => { [${names.join(', ')}] = v; }, [\n${used.join(',\n')}\n]];`)() as [(v: unknown[]) => void, Array<($: unknown) => unknown>];
        t = { bind, fns: new Map(used.map((code, i) => [code, fns[i]!])) };
      } catch { t = null; }
      prog.tables.set(key, t);
    }
    if (!t) return;
    t.bind([...params.values()]);
    fnOf = t.fns;
  } else {
    // the unit's functions: compiled once per build (`unitTable`), the page's what is left
    const shared = cx.placedUnit ? unitTable(cx.placedUnit, params, used) : null;
    // (a unit's table that does not compile: the page compiles all it uses, as without units)
    const mine = shared ? used.filter((c) => !shared.has(c)) : used;
    let table: Array<($: unknown) => unknown>;
    try {
      // eslint-disable-next-line no-new-func -- build time only: the page's own compiled expressions, with nothing in scope
      table = new Function(...params.keys(), `"use strict"; return [\n${mine.join(',\n')}\n];`)(...params.values());
    } catch { return; }
    // (the unit's, then the page's own: the two are apart, `mine` is what the unit's table has not)
    const own = new Map(mine.map((code, i) => [code, table[i]!]));
    fnOf = shared ? { get: (code: string) => shared.get(code) ?? own.get(code) } : own;
  }
  // a persisted model's own state path: its initial value is the fallback when storage has none
  let own: string | null = null;
  const isPersisted = (p: string) => p !== own && cx.persisted.has(p);
  const states = new Map<number, unknown>();
  let asBrowser = false;
  const known = (deps: string[]) => deps.every((d) => {
    // a message re-renders on `$locale`: its base text is what is written
    if (d === '$locale' && cx.opts.helperFold) return true;
    if (fileConstant(cx, d)) return true;
    // a waiting let's module: evaluated, so its call (`$z`) records why it does not fold
    if (d.startsWith('$lz.')) return true;
    const m = /^\$s(\d+)(?:\.([^.]+))?/.exec(d);
    if (!m || !states.has(Number(m[1]))) return false;
    return m[2] !== undefined ? !isPersisted(`$s${m[1]}.${m[2]}`) : ![...cx.persisted].some((p) => p !== own && p.startsWith(`$s${m[1]}.`));
  });
  const files = fileConstants(cx, NOT);
  const scope = new Proxy({}, {
    get: (_, k) => {
      const m = typeof k === 'string' ? /^\$s(\d+)$/.exec(k) : null;
      if (m && states.has(Number(m[1]))) {
        // as the browser will see it: a field that something writes is not its initial value there
        const st = states.get(Number(m[1])) as object, sid = m[1];
        return asBrowser ? new Proxy(st, { get: (t, f) => { if (typeof f === 'string' && (written.has(`$s${sid}`) || written.has(`$s${sid}.${f}`))) throw NOT; return Reflect.get(t, f); } }) : st;
      }
      // `file:` resources: their values and constant status; a waiting let's wrapper lets its helper decide
      if (k === '$r') return files.r;
      if (k === '$meta') return files.meta;
      if (k === '$w') return (f: () => unknown) => f();
      // `$build` (expr.ts): true where the build evaluates; undefined when it evaluates as the browser will
      if (k === '$build') return asBrowser ? undefined : true;
      // a waiting let's helper (its module reaches a lazy package): never at build time, and SN322 says so
      if (k === '$z' || k === '$q') return (_i: number, name: string) => folding.lazy(name);
      throw NOT;
    },
  });
  // (an expression whose first step reads a name off the scope that it never answers, a definition's props
  // `$.$p<n>` above all: FAIL without running it, as running it throws there before anything else happens)
  const run = (code: string): unknown => { folding.start(code); try { return failsFirst(code) ? FAIL : fnOf.get(code)!(scope); } catch { return FAIL; } finally { folding.end(); } };
  for (const st of cx.stateInits) {
    if (st.persist) continue;
    const sid = st.sid, obj: Record<string, unknown> = {};
    // each field on its own: one that reads the clock leaves the others constant
    for (const x of st.fields) {
      const v = known(x.deps) ? run(x.code) : FAIL;
      if (v !== FAIL && plainData(v)) { obj[x.key] = v; if (folding.called) cx.foldedFields.push({ sid, key: x.key, value: v }); }
      else delete obj[x.key];
    }
    states.set(sid, new Proxy(deepFreeze(obj), {
      get: (t, k) => { if (typeof k === 'string' && (!Object.hasOwn(t, k) || isPersisted(`$s${sid}.${k}`))) throw NOT; return Reflect.get(t, k); },
    }));
  }
  const schemes = schemesOf([]);
  // the rows' values, a template's in one call (`rowProgram`): with the names the table's codes see, bound to this
  // evaluation's values; a code that names an app helper, a namespace's member or a lazy module (`$z`) is a call of its own
  let rowFns: RowFns | null = null;
  if (collecting(cx) && rowFnOn()) {
    const names = [...params.keys()], values = [...params.values()];
    const impure = names.filter((n) => !PURE_NAMES.has(n) && /^[\w$]+$/.test(n));
    const re = new RegExp(`${impure.length ? `${NAME_START}(?:${impure.map((n) => n.replace(/\$/g, '\\$')).join('|')})(?![\\w$])|` : ''}\\$\\.\\$[zq](?![\\w$])`);
    // (a name that is not an identifier: every code a call of its own)
    const odd = names.some((n) => !/^[\w$]+$/.test(n));
    rowFns = { names: names.join(','), pure: (code) => !odd && !re.test(code), make: (L, parts) => rowProgram(names, values, L, parts) };
  }
  const work = worklist(cx, fnOf, known, fixed, schemes, ROW, keep ? cx.evalProgram!.walk : undefined, rowFns, written);
  for (const c of cands) {
    own = c.b.k === 'model' && c.b.p !== undefined ? (c.b.w![0] as string).split('.').slice(0, 2).join('.') : null;
    // (an if that is a candidate for its `$build` alone, over state something writes: `$build` is true only where all that
    // is read is a build-time constant, so the build does not evaluate it over the initial values; as the browser, below)
    let v = known(strs(c.b.d)) && !(c.if && !fixed(c.b.d)) ? run(cx.fns[c.f]!) : FAIL;
    // an if over `$build` the build cannot decide (it reads data only the browser has): evaluated as the browser will see
    // it, `$build` undefined and anything not a build-time constant unreadable; one that comes out without reading such
    // data is what every visitor gets, so it is decided and the page ships that branch alone (docs/static-pages.md)
    if (c.if && v === FAIL && cx.fns[c.f]!.includes('$.$build')) { asBrowser = true; try { v = run(cx.fns[c.f]!); } finally { asBrowser = false; } }
    if (c.for) {
      work.unroll(instKey(cx, c.el)!, c.b, v, scope, c.el);
      continue;
    }
    if (c.if) {
      // per instance (its uses too); one template in two instances nothing tells apart: decided only when they agree
      const key = instKey(cx, c.el)!;
      // a branch of a chain with an else-if: left to the browser (the second pass would take out the branches it
      // decides, and the ones after them would follow no branch)
      if (cx.chainEls.has(c.el)) { cx.decided.delete(key); cx.undecided.add(key); continue; }
      if (v === FAIL) { cx.decided.delete(key); cx.undecided.add(key); continue; }
      if (cx.undecided.has(key)) continue;
      if (cx.decided.has(key) && cx.decided.get(key) !== !!v) { cx.decided.delete(key); cx.undecided.add(key); continue; }
      cx.decided.set(key, !!v);
      cx.foldReads.set(key, stateSites(cx, c.b.d));
      continue;
    }
    if (c.tpl && v === FAIL) continue;
    const w = v === FAIL ? FAIL : firstPaintValue(c.el, c.b, v, schemes);
    if (w === FAIL) continue;
    // (deciding only: what would be written is recorded, for `collectConstants`, and the markup left as walked)
    if (!decideOnly) { touchEl(cx, c.el); writeFirstPaint(c.el, w[0], c.b.n ?? null, w[1]); }
    if (c.tpl) { cx.tplPainted.add(c.b); cx.paintValue.set(c.b, { k: w[0], n: c.b.n ?? null, v: w[1] }); continue; }
    // a persisted model's written value is the fallback: the early chunk still applies the stored one
    if (own === null) { cx.painted.add(c.b); cx.paintValue.set(c.b, { k: w[0], n: c.b.n ?? null, v: w[1] }); }
  }
  // (a model's own path is its own: past its candidate, a persisted field is persisted for every read, the texts' and
  // the walk's below as the candidates' before it; redesign-notes/bugs.md, 7)
  own = null;
  // a text node over constants: plain text in the HTML, its anchor pair gone, its binding and node dropped
  for (const t of texts) {
    const v = known(strs(t.b.d)) ? run(cx.fns[t.b.f!]!) : FAIL;
    if (decideOnly || v === FAIL || (v !== null && v !== undefined && typeof v === 'object')) continue;
    const text = '' + (v ?? '');
    const at = t.parent.childNodes.indexOf(t.nodes[0] as never);
    if (at < 0) continue;
    const out = text ? [{ nodeName: '#text', value: text, parentNode: t.parent } as unknown as P5Node] : [];
    touchEl(cx, t.parent as P5Element);
    t.parent.childNodes.splice(at, t.nodes.length, ...(out as never[]));
    mergeText(t.parent);
    cx.painted.add(t.b);
    cx.textFolded.add(t.node);
  }
  if (collecting(cx)) work.finish(scope);
}

/** the sizes of what `prerender` reads of the program (`evalProgram`) */
function programShape(cx: Compiler): string {
  return [cx.fns.length, cx.templates.length, cx.paints.length, cx.tplEls.size, cx.textRoots.length, cx.stateInits.length, cx.pointOf.size, cx.runtimePlacements.length, cx.fileData.size].join(',');
}

/**
 * The app's helpers as the build-time evaluator calls them (docs/spec.md, Helpers at build time): a helper the
 * static check lets fold (`helperFold`), with its module loaded in Node (`helperValues`), runs over plain-data
 * arguments and must return plain data. One that throws, returns anything else, or (every build runs it twice)
 * returns another result the second time, stays in the browser, with warning SN534 once at the call in dev builds. Any other
 * helper throws `NOT`, and the call it was in is recorded with the reason, for SN322.
 */
export function helperCalls(cx: Compiler, NOT: Error) {
  const values = cx.opts.helperValues, verdicts = cx.opts.helperFold;
  // a page's build-time calls, by helper and arguments: its passes and the worklist evaluate a let again and again
  let rec: FoldMemo | null = null;
  if (values) {
    const m = FOLD_MEMO.get(values);
    // (the editor compiles one file again at every edit: what it no longer calls is dropped now and then)
    // (a template's entries are one file and pages of their own: each entry starts again, as each page does; kept for
    // the template's 512 calls, it held every entry's arguments and results until the build's end)
    if (m?.file === cx.opts.file && m.page === cx.opts.page && m.calls.size < 512) rec = m;
    else FOLD_MEMO.set(values, (rec = { file: cx.opts.file, page: cx.opts.page, calls: new Map(), refs: new WeakMap(), n: 0 }));
  }
  const memo = rec?.calls ?? null;
  /** an argument that is a result the page handed out: that call, not its (large) value */
  const refOf = (x: unknown) => (x && typeof x === 'object' ? rec?.refs.get(x) : undefined);
  let code: string | null = null;
  const warned = new Set<string>();
  const why = (key: string) => {
    const v = verdicts?.get(key);
    const name = key.replace('$', '.') + '()';
    if (cx.page.lazy?.has(key)) return `\`${name}\` cannot run at build time: its module reaches a lazy package (\`sinter({ lazy })\`), which the dev server loads as stubs and the build does not, so dev and build would differ`;
    if (v && !v.fold) return `\`${name}\` cannot run at build time: ${foldReason(v, cx.opts.root)}`;
    if (values === null) return `\`${name}\` cannot run at build time: the helpers module could not be loaded in Node (SN533)`;
    // a compile with no helpers loaded at all (a plain `compile()`): nothing to say
    return null;
  };
  const valueOf = (key: string): unknown => {
    if (!values) return undefined;
    const i = key.indexOf('$');
    return i < 0 ? values[key] : (values[key.slice(0, i)] as Record<string, unknown> | undefined)?.[key.slice(i + 1)];
  };
  const problem = (key: string, what: string) => {
    const at = code ? cx.codeAt.get(code) : null;
    const k = `${code}\0${key}`;
    if (!cx.opts.dev || !at || warned.has(k)) return;
    warned.add(k);
    report(cx, at.el, at.attr, 'SN534', `\`${key.replace('$', '.')}()\` ${what}, so this call stays in the browser`, at.shift);
  };
  const api = {
    /** a helper ran at build time in the current evaluation */
    called: false,
    start: (c: string) => { code = c; api.called = false; },
    /** a call of a lazy module's helper (`$.$z`, a waiting let): recorded for SN322, never run */
    lazy: (name: string): never => {
      const key = [...(cx.page.lazy ?? [])].find(([, v]) => v.name === name)?.[0] ?? name;
      const w = code && !cx.foldWhy.has(code) ? why(key) : null;
      if (w) cx.foldWhy.set(code!, w);
      throw NOT;
    },
    end: () => { code = null; },
    /** a result a helper call handed out, which a call taking it as an argument names by reference (`refOf`) */
    isResult: (x: object): boolean => refOf(x) !== undefined,
    fn: (key: string) => {
      const f = valueOf(key);
      // a helper of a module that reaches a lazy package never runs here: dev stubs the package, the build does not
      const may = typeof f === 'function' && verdicts?.get(key)?.fold === true && !cx.page.lazy?.has(key);
      return (...a: unknown[]) => {
        if (!may) { const w = code && !cx.foldWhy.has(code) ? why(key) : null; if (w) cx.foldWhy.set(code!, w); throw NOT; }
        if (!a.every((x) => plainData(x))) throw NOT;
        const mk = key + '\0' + a.map((x) => { const r = refOf(x); return r === undefined ? dataKey(x) : `r${r};`; }).join('');
        const hit = memo?.get(mk);
        if (hit) {
          if ('what' in hit) { problem(key, hit.what); throw NOT; }
          api.called = true;
          return hit.v;
        }
        const refuse = (what: string): never => { memo?.set(mk, { what }); problem(key, what); throw NOT; };
        let v: unknown;
        try { v = (f as (...x: unknown[]) => unknown)(...a); } catch (e) {
          if (e === NOT) throw NOT;
          refuse(`threw at build time (${(e as Error)?.message ?? String(e)})`);
        }
        // (a frozen tree of plain data, a `memo()`'s: walked once, here, and known by its marks from then on)
        if (v && typeof v === 'object') frozenTree(v);
        if (!plainData(v)) refuse('returned something that is not plain data (JSON values)');
        // run twice here: a second result that differs (a counter, the clock through a path the static check missed)
        // keeps the call in the browser. A build also runs each call again at its end, in a fresh copy of the module
        // and another page order (`foldLog`), for what depends on the calls before, another page's included
        let again: unknown;
        try { again = (f as (...x: unknown[]) => unknown)(...a); } catch { again = FAIL; }
        // the same object both times, frozen plain data at every depth (a `memo()` helper's, whose cache hands out its
        // one tree): what a copy would be, unchanged, and the second result the first. Shared, not copied (`frozenPlain`)
        const shared = again === v && !!v && typeof v === 'object' && frozenPlain(v);
        if (!shared && (again === FAIL || JSON.stringify(again) !== JSON.stringify(v))) refuse('returned another result when called again with the same arguments: a helper must be pure');
        api.called = true;
        const out = shared ? v : v && typeof v === 'object' ? deepFreeze(structuredClone(v) as object) : v;
        memo?.set(mk, { v: out });
        if (rec && cx.opts.foldLog) {
          const id = rec.n++;
          cx.opts.foldLog(key, a.map((x): FoldArg => { const r = refOf(x); return r === undefined ? { v: cloneArg(x) } : { r }; }), resultKey(v), id);
          // (a result shared by two calls, `frozenPlain`: named by the first)
          if (out && typeof out === 'object' && !rec.refs.has(out)) rec.refs.set(out, id);
        }
        return out;
      };
    },
  };
  return api;
}

/**
 * A folded state field that something in the browser still reads (a binding that does not fold) is read from
 * embedded data in the head (`$.$d(id)`: the runtime and the early file parse it), not computed again by the
 * helper, nor written into the page module and the early file both. After `dropConstants`, only the values a
 * function still reads are written.
 */
export function embedFolded(cx: Compiler) {
  for (const f of cx.foldedFields) {
    const st = cx.stateInits.find((x) => x.sid === f.sid), x = st?.fields.find((y) => y.key === f.key);
    const node = [...cx.roots, ...cx.templates.flatMap((t) => t.nodes)].find((n) => n.sid === f.sid && n.state !== undefined);
    // (`undefined` has no JSON: the field stays the browser's to compute, as any value the build cannot embed)
    if (!x || !node || !x.code.startsWith('($) => (') || f.value === undefined) continue;
    // (a field that uses `Math` itself, `Math.min(...sizes())` over no sizes: its infinity or `NaN` would read back as
    // `null`, so the browser computes it; a helper's own result counts as its JSON does, early-closed.test.ts)
    if (/\bMath\b/.test(x.code) && !jsonKeeps(f.value)) continue;
    const body = x.code.slice('($) => ('.length, -1), init = cx.fns[node.state!]!;
    // the field's expression, once in the state's initializer: replaced by the read of its value
    if (init.split(body).length !== 2) continue;
    const id = cx.nextId++;
    cx.foldScripts.set(id, scriptJson(f.value));
    x.code = `($) => ($.$d(${id}))`;
    cx.fnUses[node.state!]!--;
    if (cx.fnUses[node.state!] === 0) cx.fns[node.state!] = '0';
    // (at the state's own site: compiled after the walk, where the walk's last site is whatever it compiled last)
    node.state = cx.fn(init.replace(body, `$.$d(${id})`), cx.fnAt[node.state!] ?? null);
  }
}

/** the embedded values `embedFolded` made that a function left for the browser reads, in the head */
export function foldScriptsOut(cx: Compiler) {
  if (!cx.foldScripts.size || !cx.headEl) return;
  const live = cx.fns.filter((c) => c !== '0').join('\n');
  for (const [id, json] of cx.foldScripts) {
    if (!live.includes(`$.$d(${id})`)) continue;
    const el = parse5.parseFragment(`<script type="application/json" data-sn="${id}">${json}</script>`).childNodes[0] as P5Element;
    el.parentNode = cx.headEl;
    cx.headEl.childNodes.push(el as never);
  }
}

/**
 * Where the head's leading `<meta>`s end, and the values the early script reads after them (`placeFolded`). Never
 * before the head's charset declaration (`<meta charset>`, `<meta http-equiv="content-type">`), wherever it stands: a
 * browser looks for it in the page's first 1,024 bytes only, which a value before it could fill.
 */
export function headStart(cx: Compiler, head: P5Element): number {
  const charset = head.childNodes.findIndex((n) => isElement(n) && n.tagName === 'meta' && (attr(n, 'charset') !== undefined || (attr(n, 'http-equiv') ?? '').toLowerCase() === 'content-type'));
  let at = charset + 1;
  for (let i = at; i < head.childNodes.length; i++) { const n = head.childNodes[i]!; if (isElement(n) && n.tagName !== 'meta' && !cx.earlyValues.has(n)) break; if (isElement(n)) at = i + 1; }
  return at;
}

/**
 * Where a value `foldScriptsOut` wrote goes. One that an early function reads (`$.$d(id)`): after the head's leading
 * `<meta>`s, before the early script wherever it comes from (the dev server's tag, `injectScript`; a build's head
 * scripts, src/vite.ts), which makes the page's states as it starts and reads each value from the head parsed so
 * far. One that no early function reads: at the end of the `<body>`, where nothing waits for it (the page module
 * finds any by its id when it mounts).
 */
export function placeFolded(cx: Compiler, doc: P5Parent, early: EarlyParts | null | undefined) {
  const body = findBody(doc);
  if (!body || !cx.headEl) return;
  for (const el of cx.headEl.childNodes.filter(isElement)) {
    const id = el.tagName === 'script' ? Number(attr(el, 'data-sn') ?? NaN) : NaN;
    if (!cx.foldScripts.has(id)) continue;
    detach(el);
    if (early?.fns.some((c) => c.includes(`$.$d(${id})`))) {
      el.parentNode = cx.headEl;
      cx.headEl.childNodes.splice(headStart(cx, cx.headEl), 0, el as never);
      cx.earlyValues.add(el);
      continue;
    }
    el.parentNode = body as never;
    body.childNodes.push(el as never);
  }
}

/**
 * A `file:` resource that nothing left for the browser reads (every binding over it was written into the HTML):
 * out of the page, with its embedded data, so a page whose files all folded can ship no JavaScript.
 */
export function dropFiles(cx: Compiler) {
  if (!cx.fileData.size) return;
  const code = cx.fns.filter((c) => c !== '0');
  // a resource chosen by a computed name (`$r[name]`, `$meta[name]`) may be any of them
  if (code.some((c) => /\$\.\$(r|meta)\[/.test(c))) return;
  for (const [name, d] of cx.fileData) {
    const re = new RegExp(`\\$\\.\\$(r|meta)\\.${name}(?![\\w$])`);
    if (code.some((c) => re.test(c))) continue;
    const i = cx.resources.findIndex((r) => r.name === name);
    if (i >= 0) cx.resources.splice(i, 1);
    if (d.el) detach(d.el);
    cx.embedded.delete(name);
    cx.fileData.delete(name);
  }
}

/** whether a dependency path is a `file:` resource's value or status: a constant nothing writes */
export function fileConstant(cx: Compiler, d: string): boolean {
  const m = /^\$(r|meta)\.([^.]+)/.exec(d);
  return !!m && cx.fileData.has(m[2]!);
}

/**
 * The `file:`, `content:` and entry resources whose value the browser can only read, never change, with that value as
 * it reads it (`fields`, then `select`): for the second pass, which writes its small primitive reads into the code
 * (`PageInfo.folds`). None when anything could change one: a write the page's code makes (aliases included,
 * `applyAliases`), a store function (`merge`, `upsert`, `remove`: they name their resource), or a stream that feeds
 * it. A component script, which may change an object a prop gave it, is checked once the page is compiled, where
 * it is known which of them run in the browser (`foldsEscape`). Not in dev (its pages are not built per entry).
 */
export function foldValues(cx: Compiler): Map<string, unknown> | undefined {
  if (!cx.opts.prerender || cx.opts.dev || !cx.fileData.size) return undefined;
  if (cx.fns.some((c) => c !== '0' && /\$f\.(merge|upsert|remove)\(/.test(c))) return undefined;
  const written = new Set<string>();
  const add = (ws: PathRef[] | undefined) => {
    for (const w of strs(ws)) {
      const s = w.split('.');
      if (s[0] === '$r') written.add(s[1] === undefined || s[1] === '*' || s[1] === '**' ? '*' : s[1]!);
    }
  };
  for (const n of [...cx.roots, ...cx.templates.flatMap((t) => t.nodes)]) for (const b of n.b) add(b.w);
  for (const a of cx.actions) add(a.w);
  for (const r of cx.resources) add(r.w);
  for (const x of cx.syncs) for (const e of x.events) add(e.w);
  if (written.has('*')) return undefined;
  const out = new Map<string, unknown>();
  for (const [name, d] of cx.fileData) {
    if (written.has(name) || cx.page.fed.has(name)) continue;
    const def = cx.resources.find((x) => x.name === name);
    let v = d.fields ? pickFields(d.value, d.fields) : d.value;
    for (const k of def?.select ? def.select.split('.') : []) v = (v as Record<string, unknown> | null)?.[k];
    out.set(name, v);
  }
  return out.size ? out : undefined;
}

/** whether a function left for the browser reads one of `folds` down to a value the second pass writes into the code (`foldOf`) */
export function foldGain(cx: Compiler, folds: Map<string, unknown>): boolean {
  const r = resourceReads(cx.fns);
  if (r.all) return false;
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

/** `$r` and `$meta` for the build-time evaluator: the `file:` resources' values (frozen) and constant status; any other resource throws */
export function fileConstants(cx: Compiler, NOT: Error): { r: object; meta: object } {
  const values = new Map<string, unknown>(), status = new Map<string, unknown>();
  for (const [name, d] of cx.fileData) {
    const def = cx.resources.find((x) => x.name === name);
    let v = d.value;
    for (const k of def?.select ? def.select.split('.') : []) v = (v as Record<string, unknown> | null)?.[k];
    // a list a build keeps for every page that reads it is frozen once (`globCache`): shared, not copied per page; a
    // file's value is copied once for every page and pass that reads it (`frozenCopy`)
    values.set(name, v && typeof v === 'object' ? (DEEP_FROZEN.has(v) ? v : frozenCopy(v)) : v);
    status.set(name, Object.freeze({ loading: false, error: null, loadedAt: null, total: null, live: null }));
  }
  const read = cx.opts.track?.read;
  const of = (m: Map<string, unknown>) => new Proxy({}, { get: (_, k) => { if (typeof k === 'string' && m.has(k)) { read?.add(k); return m.get(k); } throw NOT; } });
  return { r: of(values), meta: of(status) };
}

/** `SN536` at a constant tree left to the browser, as it would take the page past the expansion limit. */
export function expansionWarning(cx: Compiler, el: P5Element, limit: number, list: boolean) {
  const what = list ? 'this list\'s rows' : 'this component\'s tree';
  const n = cx.diagnostics.length;
  report(cx, el, null, 'SN536', `${what} would take the page past ${limit.toLocaleString('en')} rows and components expanded at build time, so it is rendered in the browser${cx.pagesDecl ? ': on a page per entry, where every entry\'s page would ship its content and the runtime, that is an error' : ''}`, 0,
    'a page that long builds and lays out slowly: split the content over pages, keep a long list of it a list the browser renders, or raise `sinter({ expansionLimit })` if the page is measured fast enough');
  // a page per entry: one long entry would quietly ship its body and the runtime, on that page only
  if (cx.pagesDecl) for (const d of cx.diagnostics.slice(n)) d.severity = 'error';
}

/** The first pass of a prerendered page, which may compile it again: it records what folds (`collectConstants`). */
export function collecting(cx: Compiler): boolean {
  return !!cx.opts.prerender && !isSecondPass(cx.opts);
}

/**
 * The worklist of the first pass (`prerender()`): what becomes decidable once a loop is unrolled or a
 * `data-sn-if` decided, at any depth, found by evaluating the compiled templates with each level's item in
 * scope, so the page is compiled again once, whatever the depth. Rows are static markup, at every level: a row
 * is unrolled only when each of its nodes is (bindings of kind `text`, `attr`, `class`, `style` or `show` over
 * the rows and fixed state, no state of its own), each `data-sn-if` in it decided and its branch the same, each
 * loop in it unrolled the same, and each `<sn-component use>` in it rendering none of its candidates (one it
 * renders comes from its shared definition at run time). What a row decides is kept only when the whole loop
 * is unrolled. Keys are instance paths: `<loop>#<k>/` per level before the template's own key (`instKey`).
 * Two instances with one key (no way to tell them apart) leave it. At most `EXPANSION_LIMIT` rows and component
 * instances per page, any list's rows counted (`SN536` past it, at the loop or the tree that crosses it).
 */
/** `memo`: what the walk reads of the program, kept with a kept template's program (`evalProgram`) for its next entry */
export function worklist(cx: Compiler, fnOf: FnTable, known: (deps: string[]) => boolean, fixed: (ds: PathRef[] | undefined) => boolean, schemes: Set<string>, ROW: Set<string>, memo: WalkMemo = newWalkMemo(), rowFns: RowFns | null = null, writtenNow?: Set<string>) {
  // (`recs`: the top rows of a loop as `rowRenderer` reads them, `RowRec`; recorded only when rows are rendered)
  // (`decided`: a key and what it is decided, or the candidates a choice in a row does not render, as one entry: each of
  // `keys` but `picked` decided false at `prefix` + its key, in the order of `keys`; `decidedEntries` spells it out)
  // (`paints`: what each row binding paints, flat, three entries each: the binding, its row's prefix, what it writes
  // (`firstPaintValue`'s pair) or null; `paintsOf` spells them out)
  // (a key as its prefix and the template's key, joined where it is committed: a rendered loop commits none, `Decided`)
  type Found = { unrolls: Array<[string, string, unknown[], PathRef[] | undefined]>; decided: Decided[]; paints: unknown[]; recs?: RowRec[]; rows: number; over?: true };
  const rendering = renderOn();
  /** `pick`: a choice's case expanded (decided true), else a loop unrolled (`tid`, its rows' template) */
  const pending = new Map<string, { items: unknown[]; d: PathRef[] | undefined; found: Found; pick?: true; el: P5Element; tid?: number; picked?: PickedCase } | null>();
  const placementOf = new Map(cx.runtimePlacements.map((P) => [P.node, P] as const));
  // (the state written: the evaluation's, `prerender`'s)
  const written = writtenNow ?? writtenState(cx);
  /**
   * Item 6: a handler a static tree keeps, which the page module adopts: it writes nothing and reads only
   * constants and its own `$el` (no data, URL, clock or state something writes)
   */
  // (by binding, for this evaluation: what it asks is the program's, the same in every row)
  const handlers = memo.handlers;
  const handlerOnly = (b: Binding) => {
    if (b.k !== 'on' || b.w?.length || b.f === undefined) return false;
    let h = handlers.get(b);
    if (h !== undefined) return h;
    const code = cx.fns[b.f]!;
    h = !/\$\.\$(r|meta|url|now|locale|slot|error)\b|\$\.\$p\d/.test(code)
      && [...code.matchAll(/\$\.\$s(\d+)(?:\.([A-Za-z_$][\w$]*))?/g)].every((m) => m[2] !== undefined && !written.has(`$s${m[1]}`) && !written.has(`$s${m[1]}.${m[2]}`));
    handlers.set(b, h);
    return h;
  };
  const chosen = new Set<string>();
  /** the bindings whose paints in rows the layout and the images read (`constantSources`), for this evaluation: the program's, which the walk does not change */
  let constB: Set<Binding> | null = null;
  // (`constantSources`, once for the walk and its renderer: neither changes what it reads)
  let constList: ReturnType<typeof constantSources> | null = null;
  const constSources = () => (constList ??= constantSources(cx));
  // (a plan's binding in `constB`, asked once per evaluation: `cstOf` is the evaluation it was asked for)
  const asked = {};
  const constOf = (p: BindPlan): boolean => {
    if (p.cstOf !== asked) { p.cst = (constB ??= new Set(constSources().flatMap((x) => x.s.bindings))).has(p.b); p.cstOf = asked; }
    return p.cst!;
  };
  const limit = cx.opts.expansionLimit ?? EXPANSION_LIMIT;
  let left = limit;
  const run = (sc: object, code: string): unknown => {
    const f = fnOf.get(code);
    if (!f) return FAIL;
    cx.folding?.start(code);
    try { return f(sc); } catch { return FAIL; } finally { cx.folding?.end(); }
  };
  /** the record's places of a template's nodes (`RowRec`), the program's: by node, and its bindings after it */
  const layoutOf = (nodes: NodeDef[]) => rowLayout(memo, nodes);
  /**
   * A template's values for a row in one call (`rowProgram`): each binding the walk paints or decides there whose code
   * calls no helper (`rowFns.pure`), at its place in the record, FAIL for one that throws. Made once per evaluation
   * (its names bound to this evaluation's values), from the same code text the table compiled; null: none
   */
  // (this evaluation's, on the layout: `L.fnOf` is the evaluation it was made for)
  const evaluation = {};
  const progOf = (nodes: NodeDef[], L: RowLayout): ((sc: object) => unknown[]) | null => {
    if (L.fnOf === evaluation) return L.fn!;
    let f: ((sc: object) => unknown[]) | null = null;
    // its codes: every binding's the walk may paint or decide there (a kind a row paints, an `if`, a `for`), whether it
    // does in this row or not (one it does not is evaluated for nothing: a code has no effect but its value), whose
    // code names nothing but the evaluation's pure names. Every one is in the table: the rows' codes are (`rowCodes`)
    const codes: Array<string | undefined> = [];
    for (const n of nodes) for (const b of n.b) codes.push(b.f !== undefined && (ROW.has(b.k) || b.k === 'if' || b.k === 'for') && !cx.pointOf.has(n) && !placementOf.has(n) ? cx.fns[b.f] : undefined);
    // (the program's, whichever page or entry asks: by the template's nodes, while their codes and the names are the same)
    let kept = ROW_PARTS.get(nodes);
    if (!kept || kept.names !== rowFns!.names || kept.codes.length !== codes.length || kept.codes.some((c, i) => c !== codes[i])) {
      const list: Array<[number, string]> = [];
      let k = 0;
      for (let i = 0; i < nodes.length; i++) for (let j = 0; j < nodes[i]!.b.length; j++, k++) {
        const code = codes[k];
        if (code === undefined) continue;
        if (!rowFns!.pure(code)) { rowFnStat('a code that calls a helper (its own call)'); continue; }
        list.push([L.base[i]! + 1 + j, code]);
      }
      ROW_PARTS.set(nodes, kept = { names: rowFns!.names, codes, list, size: L.size });
    }
    // (one value is its own call: a function and an array for it would cost more than they save)
    if (kept.list.length > 1) {
      f = rowFns!.make(kept, kept.list);
      if (!f) rowFnStat('a template whose values do not compile together');
    }
    L.fn = f;
    L.fnOf = evaluation;
    return f;
  };
  const valueAt = (vals: unknown[] | undefined, at: number, sc: object, code: string): unknown => (!vals || !(at in vals) ? run(sc, code) : vals[at]);
  // (a row's item is shared with the data it is a part of, frozen once; a helper's result is copied, as a call takes it by value)
  const isResult = (x: object) => cx.folding?.isResult(x) ?? false;
  // (the heights of the frozen data `plainData` measured, for this evaluation, of what was frozen without them; the
  // rest's are where it was frozen, `DEEP_FROZEN`)
  const heights = new Map<object, number>();
  const listOf = (v: unknown): unknown[] | null => (Array.isArray(v) && v.every((x) => plainData(x, heights)) ? v : null);
  // (a placement's element is its `<slot>`; an anchor's, its template)
  const elOf = (n: NodeDef) => cx.tplEls.get(n) ?? cx.pointOf.get(n)?.el ?? (memo.paintEls ??= new Map([...cx.paints].reverse().map((x) => [x.node, x.el] as const))).get(n) ?? cx.textMarks.get(n) ?? placementOf.get(n)?.el ?? cx.anchorEls.get(n);
  // (a row's scope: a proxy in front of the scope it is in. Tried and dropped: a plain object holding every enclosing
  // row's names, whose prototype is the evaluation's scope, and a chain of objects, one per row: evaluation.md, 1)
  const rowScope = (sc: object, t: TemplateDef, item: unknown, k: number) => new Proxy({}, {
    get: (_, p) => (p === t.item ? item : p === t.index || p === t.ii ? k : (sc as Record<string | symbol, unknown>)[p]),
  });
  // (a choice's candidates' keys, by its node: the program's)
  const caseKeys = memo.caseKeys;
  /** which case a choice renders here: the candidates' keys, and the one it renders (null: none), or null when that is not known */
  const caseOf = (n: NodeDef, el: P5Element, sc: object): { keys: Map<string, string>; picked: string | null } | null => {
    const point = cx.pointOf.get(n)!;
    if (!point.group || !point.pick || !fixed(point.pick.deps) || !known(strs(point.pick.deps))) return null;
    let keys = caseKeys.get(n);
    if (keys === undefined) {
      keys = new Map<string, string>();
      for (const c of point.group.cases) {
        const ck = choiceKey(cx, el, c.name);
        if (!ck) { keys = null; break; }
        keys.set(c.name, ck);
      }
      caseKeys.set(n, keys);
    }
    if (!keys) return null;
    const u = run(sc, point.pick.code);
    return u === FAIL ? null : { keys, picked: typeof u === 'string' && keys.has(u) ? u : null };
  };
  // what a row's node and its bindings are, which every row of its template asks again: by node, for this evaluation
  const els = memo.els;
  const nodeEl = (n: NodeDef) => { let el = els.get(n); if (el === undefined && !els.has(n)) els.set(n, el = elOf(n)); return el; };
  const plans = memo.plans;
  /**
   * A node's bindings as `nodesOf` reads them in a row, in their order: skipped (a handler that stays, `else`, a value
   * neither painted nor a text), a stop (the row is not static markup), painted or a text node's value, or an `if`/`for`
   * with its key. What depends on the evaluation's state (`known` of a state field's dependency) is asked per row (`kn`
   * left out)
   */
  const bindPlan = (n: NodeDef, el: P5Element): BindPlan[] => {
    let plan = plans.get(n);
    if (plan) return plan;
    plan = [];
    for (let j = 0; j < n.b.length; j++) {
      const b = n.b[j]!, ds = strs(b.d) as string[];
      // (`known` reads the evaluation's states only for a state field)
      const kn = ds.some((d) => /^\$s\d/.test(d)) ? undefined : known(ds);
      const p: BindPlan = { b, j, k: SKIP, ds, ...(kn === undefined ? {} : { kn }), ...(b.f !== undefined ? { code: cx.fns[b.f]! } : {}) };
      plan.push(p);
      if (handlerOnly(b)) continue;
      if (ROW.has(b.k)) {
        if (b.e || b.w?.length || !fixed(b.d)) { p.k = STOP; break; }
        p.k = PAINTED;
        p.paint = paintable(el, b);
        p.text = b.k === 'text' && b.n === '+' && b.f !== undefined;
        continue;
      }
      if (b.k === 'else') continue;
      if ((b.k !== 'if' && b.k !== 'for') || b.e || b.f === undefined || !fixed(b.d)) { p.k = STOP; break; }
      p.k = CONTROL;
      p.key = instKey(cx, el);
    }
    plans.set(n, plan);
    return plan;
  };
  /** a choice's case, at `key`: its definition over its props (one row), when that is static markup (and its record in `rec` at `at`) */
  const expandCase = (point: NonNullable<ReturnType<typeof cx.pointOf.get>>, name: string, key: string, sc: object, prefix: string, out: Found, rec?: RowRec, at = 0): boolean => {
    const c = point.group!.cases.find((x) => x.name === name), t = c && cx.templates[c.tid];
    // its props are decided expressions like any other: fixed (nothing writes what they read) and known
    const props = c && fixed(c.deps) && known(c.deps) ? run(sc, caseCode(c)) : FAIL;
    if (!t?.item || props === FAIL || !plainData(props, heights)) return false;
    out.decided.push([prefix, key, true, point.pick!.deps]);
    const recs: RowRec[] | undefined = rec ? [] : undefined;
    if (rec) rec[at] = { name, tid: c!.tid, props, rec: recs } satisfies PickedCase;
    return rowsOf(t, [props], prefix + key, sc, out, recs);
  };
  const rowsOf = (t: TemplateDef, items: unknown[], key: string, sc: object, out: Found, recs?: RowRec[]): boolean => {
    if ((out.rows += items.length) > left) { out.over = true; return false; }
    const size = recs ? layoutOf(t.nodes).size : 0;
    for (let k = 0; k < items.length; k++) {
      const item = frozenData(items[k], isResult);
      let rec: RowRec | undefined;
      if (recs) { rec = new Array(size); rec[0] = item; recs.push(rec); }
      if (!nodesOf(t.nodes, rowScope(sc, t, item, k), `${key}#${k}/`, out, rec)) return false;
    }
    return true;
  };
  /** the nodes of a row, or of a branch decided in it: static markup in every copy, what each decides in `out` (and in `rec`, for `rowRenderer`) */
  const nodesOf = (nodes: NodeDef[], sc: object, prefix: string, out: Found, rec?: RowRec): boolean => {
    const L = layoutOf(nodes);
    // (the template's values for this row, in one call: `rowProgram`)
    const vals = rowFns ? progOf(nodes, L)?.(sc) : undefined;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]!, at = L.base[i]!;
      if (n.state !== undefined || n.sid !== undefined) return false;
      const el = nodeEl(n);
      if (!el) return false;
      const point = cx.pointOf.get(n);
      if (point?.group) {
        // the candidates it does not render go; the case it renders is an instance of its definition, expanded
        // like a row of one item, its props (item 5)
        const ch = caseOf(n, el, sc);
        if (!ch) return false;
        if (ch.keys.size > (ch.picked === null ? 0 : 1)) out.decided.push({ prefix, keys: ch.keys, picked: ch.picked, d: point.pick!.deps });
        if (ch.picked === null) { if (rec) rec[at] = null; continue; }
        if (!expandCase(point, ch.picked, ch.keys.get(ch.picked)!, sc, prefix, out, rec, at)) return false;
        continue;
      }
      // a tree placement in a definition: the case its fill map chooses (a fill, or its default), as the instance's markup
      const P = placementOf.get(n);
      if (P) {
        // (its data is decided like any other expression: fixed and known)
        if (!fixed(P.deps) || !known(strs(P.deps))) return false;
        const v = run(sc, cx.fns[P.node.b[0]!.f!]!);
        const pick = Array.isArray(v) && typeof v[0] === 'number' ? v as [number, unknown] : null;
        const tc = pick ? cx.templates[P.cases[pick[0]]!] : undefined;
        if (!pick || !tc?.item || !plainData(pick[1], heights)) return false;
        // (a fill, or the default: any markup, with the rest of the row's conditions; the second pass expands it inline)
        // two shapes of fill stay the browser's (`fillStays`, for SN322): one that forwards to an inner component's
        // slot, and one that holds a tree root of its own
        const stays = pick[0] > 0 ? cx.caseFill.get(P.cases[pick[0]]!) : undefined;
        if (stays && fillStays(cx, stays)) return false;
        let inner: RowRec | undefined;
        if (rec) { inner = new Array(layoutOf(tc.nodes).size); rec[at] = { k: pick[0], rec: inner }; }
        if (!nodesOf(tc.nodes, rowScope(sc, tc, frozenData(pick[1], isResult), 0), prefix, out, inner)) return false;
        continue;
      }
      for (const p of bindPlan(n, el)) {
        if (p.k === SKIP) continue;
        if (p.k === STOP) return false;
        const b = p.b, kn = p.kn ?? known(p.ds), slot = at + 1 + p.j;
        if (p.k === PAINTED) {
          if (p.paint && kn) {
            const v = valueAt(vals, slot, sc, p.code!);
            const w = v === FAIL ? null : firstPaintValue(el, b, v, schemes);
            const pw = w === FAIL ? null : w;
            // (rendering, the record holds it: collected only when the layout or the images read it, `constB`, and read
            // back from the records for a loop the second pass compiles, `replayPaints`)
            if (!rec || constOf(p)) out.paints.push(b, prefix, pw);
            if (rec) rec[slot] = pw;
          } else if (rec && p.text && kn) { const v = valueAt(vals, slot, sc, p.code!); rec[slot] = v === undefined ? UNDEFINED : v; }
          continue;
        }
        if (!kn) return false;
        const key = p.key;
        const v = key ? valueAt(vals, slot, sc, p.code!) : FAIL;
        if (v === FAIL) return false;
        if (b.k === 'if') {
          out.decided.push([prefix, key!, !!v, b.d]);
          if (rec) rec[slot] = !!v;
          const other = b.y !== undefined ? nodes[b.y]?.b.find((x) => x.k === 'else')?.x : undefined;
          const kept = v ? cx.templates[b.x!] : other !== undefined ? cx.templates[other] : undefined;
          // (the branch's record, at the node's own place)
          let inner: RowRec | undefined;
          if (rec && kept) rec[at] = inner = new Array(layoutOf(kept.nodes).size);
          if (kept && !nodesOf(kept.nodes, sc, prefix, out, inner)) return false;
          continue;
        }
        const items = listOf(v), t = cx.templates[b.x!];
        if (!items || !t?.item) return false;
        out.unrolls.push([prefix, key!, items, b.d]);
        const recs: RowRec[] | undefined = rec ? [] : undefined;
        if (rec) rec[slot] = recs;
        if (!rowsOf(t, items, prefix + key, sc, out, recs)) return false;
      }
    }
    return true;
  };
  /** a loop outside any row: unrolled when every row is static markup (above) */
  const unroll = (key: string, b: Binding, v: unknown, sc: object, el: P5Element) => {
    const items = v === FAIL ? null : listOf(v), t = cx.templates[b.x!];
    const found: Found = { unrolls: [], decided: [], paints: [], ...(rendering ? { recs: [] } : {}), rows: 0 };
    const ok = !!items && !!t?.item && rowsOf(t, items, key, sc, found, found.recs);
    // the same template in two instances that nothing tells apart: left alone; one over the limit: reported
    pending.set(key, pending.has(key) || (!ok && !found.over) ? null : { items: items!, d: b.d, found, el, tid: b.x! });
  };
  /** outside rows: each candidate of a choice that this instance does not render goes (one another instance with this key renders stays) */
  const choose = (n: NodeDef, el: P5Element, sc: object) => {
    const point = cx.pointOf.get(n)!, ch = caseOf(n, el, sc);
    const keys = point.group?.cases.map((c) => choiceKey(cx, el, c.name)) ?? [];
    for (const [i, ck] of keys.entries()) {
      if (!ck) continue;
      if (!ch || ch.picked === point.group!.cases[i]!.name || chosen.has(ck)) {
        chosen.add(ck);
        cx.decided.delete(ck);
        // the case it renders: expanded when its definition over its props is static markup (one instance per key)
        if (ch?.picked === point.group!.cases[i]!.name) {
          const found: Found = { unrolls: [], decided: [], paints: [], rows: 0 };
          // (rendered like a row's case: its record, for `rowRenderer`)
          const top: RowRec | undefined = rendering ? [] : undefined;
          const ok = expandCase(point, ch.picked!, ck, sc, '', found, top, 0);
          // (a choice in its rows whose candidates' keys could be this one: spelled out, to leave that one out)
          found.decided = found.decided.flatMap((e): Found['decided'] => (Array.isArray(e) ? (e[0] + e[1] !== ck ? [e] : [])
            : [...e.keys.values()].some((k) => e.prefix + k === ck) ? [...decidedEntries([e])].filter(([k]) => k !== ck) : [e]));
          const picked = top?.[0] as PickedCase | undefined;
          pending.set(ck, pending.has(ck) || (!ok && !found.over) ? null : { items: [], d: point.pick!.deps, found, pick: true, el, ...(picked ? { picked } : {}) });
        }
        continue;
      }
      cx.decided.set(ck, false);
      cx.foldReads.set(ck, stateSites(cx, point.pick!.deps));
    }
  };
  /** outside rows, in a branch decided at build time: its loops, choices and the branches decided in it, as page markup */
  const pageOf = (nodes: NodeDef[], sc: object) => {
    for (const n of nodes) {
      const el = elOf(n);
      if (!el) continue;
      if (cx.pointOf.has(n)) { choose(n, el, sc); continue; }
      for (const b of n.b) {
        const key = instKey(cx, el);
        if (!key || b.f === undefined || b.e || !fixed(b.d) || !known(strs(b.d))) continue;
        if (b.k === 'for' && !pending.has(key)) unroll(key, b, run(sc, cx.fns[b.f]!), sc, el);
        if (b.k !== 'if' || !cx.decided.has(key)) continue;
        const other = b.y !== undefined ? nodes[b.y]?.b.find((x) => x.k === 'else')?.x : undefined;
        const kept = cx.decided.get(key) ? cx.templates[b.x!] : other !== undefined ? cx.templates[other] : undefined;
        if (kept) pageOf(kept.nodes, sc);
      }
    }
  };
  /**
   * The paints of a loop's rows, or of a choice's case, read back from the records (`RowRec`) in the order the walk made
   * them, with each row's prefix (`[binding, prefix, pair or null]`, flat as `Found['paints']`): rendering, the walk
   * records every paint at its place and collects none, as most of them are never read (a rendered loop's are read only
   * for the bindings the layout and the images read, `constB`). The records hold what the walk did, so the read is the
   * walk again over them: each node's bindings in their order, an `if`'s kept branch at its place, a loop's rows, a
   * choice's case, a placement's. `only`: the bindings wanted, and a template none of them is reachable from is not read
   */
  const replayPaints = (p: { tid?: number; pick?: true; picked?: PickedCase; found: Found }, key: string): unknown[] => {
    const out: unknown[] = [];
    const list = (nodes: NodeDef[], rec: RowRec, prefix: string) => {
      const L = layoutOf(nodes);
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i]!, at = L.base[i]!;
        const point = cx.pointOf.get(n);
        if (point?.group) {
          const c = rec[at] as PickedCase | null | undefined;
          if (c) rows(cx.templates[c.tid]!, c.rec!, prefix + caseKeys.get(n)!.get(c.name)!);
          continue;
        }
        const P = placementOf.get(n);
        if (P) {
          const c = rec[at] as { k: number; rec: RowRec } | undefined;
          if (c) list(cx.templates[P.cases[c.k]!]!.nodes, c.rec, prefix);
          continue;
        }
        const el = nodeEl(n);
        if (!el) continue;
        for (const q of bindPlan(n, el)) {
          const slot = at + 1 + q.j;
          if (q.k === PAINTED) {
            if (q.paint && slot in rec) out.push(q.b, prefix, rec[slot]);
            continue;
          }
          if (q.k !== CONTROL || !(slot in rec)) continue;
          const b = q.b;
          if (b.k === 'if') {
            const inner = rec[at] as RowRec | undefined;
            const other = b.y !== undefined ? nodes[b.y]?.b.find((x) => x.k === 'else')?.x : undefined;
            const kept = rec[slot] ? cx.templates[b.x!] : other !== undefined ? cx.templates[other] : undefined;
            if (kept && inner) list(kept.nodes, inner, prefix);
            continue;
          }
          rows(cx.templates[b.x!]!, rec[slot] as RowRec[], prefix + q.key);
        }
      }
    };
    const rows = (t: TemplateDef, recs: RowRec[], key: string) => { for (let k = 0; k < recs.length; k++) list(t.nodes, recs[k]!, `${key}#${k}/`); };
    if (p.pick) { if (p.picked) rows(cx.templates[p.picked.tid]!, p.picked.rec!, key); }
    else rows(cx.templates[p.tid!]!, p.found.recs!, key);
    return out;
  };
  /**
   * a pending tree's paints: as the walk collected them (not rendering), those of `constB` it collected (a rendered
   * loop, `only`), or read back from its records (a loop the second pass compiles, `replayPaints`)
   */
  const paintsFor = (p: Parameters<typeof replayPaints>[0], key: string, only?: Set<Binding>): unknown[] => {
    if (!rendering) return p.found.paints;
    return only ? p.found.paints : replayPaints(p, key);
  };
  return {
    unroll,
    /** after `prerender()`'s own candidates: the page's choices and decided branches, then every loop found, committed */
    finish: (sc: object) => {
      // (the page's loops are `prerender()`'s candidates; its decided branches hold more)
      for (const n of cx.roots) {
        const el = elOf(n);
        if (!el) continue;
        if (cx.pointOf.has(n)) { choose(n, el, sc); continue; }
        for (const b of n.b) {
          const key = b.k === 'if' ? instKey(cx, el) : null;
          if (!key || !cx.decided.has(key)) continue;
          const other = b.y !== undefined ? cx.roots[b.y]?.b.find((x) => x.k === 'else')?.x : undefined;
          const kept = cx.decided.get(key) ? cx.templates[b.x!] : other !== undefined ? cx.templates[other] : undefined;
          if (kept) pageOf(kept.nodes, sc);
        }
      }
      let render: ReturnType<typeof rowRenderer> | null = null;
      const sitesOf = new Map<PathRef[] | undefined, Set<string>>();
      for (const [key, p] of pending) {
        if (!p) continue;
        // over the page's limit (this tree alone, or with those before it): left to the browser, with a warning
        if (p.found.over || p.found.rows > left) { cx.overLimit.set(key, limit); expansionWarning(cx, p.el, limit, !p.pick); continue; }
        left -= p.found.rows;
        if (p.pick) cx.decided.set(key, true); else cx.unrolls.set(key, p.items);
        cx.foldReads.set(key, stateSites(cx, p.d));
        // rows rendered here (`rowRenderer`): the second pass splices them in, and reads nothing decided in them by
        // key; the state they read is the loop's, for `foldedState`
        const done = rendering && (render ??= rowRenderer(cx, handlerOnly, ROW, placementOf, memo, constSources))(key, p);
        if (done) {
          cx.rendered.set(key, done);
          const reads = cx.foldReads.get(key)!;
          // (the same dependencies again, a binding's in every row, add nothing: each list once, in order)
          const seen = new Set<PathRef[] | undefined>();
          const add = (d: PathRef[] | undefined) => {
            if (seen.has(d)) return;
            seen.add(d);
            let s = sitesOf.get(d);
            if (!s) sitesOf.set(d, s = stateSites(cx, d));
            for (const x of s) reads.add(x);
          };
          for (const [, , , d] of p.found.unrolls) add(d);
          for (const e of p.found.decided) add(Array.isArray(e) ? e[e.length - 1] as PathRef[] | undefined : e.d);
          for (const x of done.state) reads.add(x);
          // what the layout and the images read of the rows (an image's attributes, a class or a style): collected as
          // the old route collects it (`collectConstants`), which decides what the second pass is handed
          constB ??= new Set(constSources().flatMap((x) => x.s.bindings));
          if (constB.size) for (const [b, prefix, w] of paintsOf(paintsFor(p, key, constB))) {
            if (!constB.has(b)) continue;
            let m = cx.rowPaint.get(b);
            if (!m) cx.rowPaint.set(b, m = new Map());
            m.set(prefix, w);
          }
          continue;
        }
        for (const [pre, k, items, d] of p.found.unrolls) { cx.unrolls.set(pre + k, items); cx.foldReads.set(pre + k, stateSites(cx, d)); }
        for (const [k, v, d] of decidedEntries(p.found.decided)) { cx.decided.set(k, v); cx.foldReads.set(k, stateSites(cx, d)); }
        for (const [b, prefix, w] of paintsOf(paintsFor(p, key))) {
          let m = cx.rowPaint.get(b);
          if (!m) cx.rowPaint.set(b, m = new Map());
          m.set(prefix, w);
        }
      }
    },
  };
}

/**
 * Rows rendered at build time (docs/proposals/redesign-notes/stage1-render.md): each loop the worklist unrolled whose
 * rows are static markup through and through is rendered here, as the runtime renders a row, from what the walk
 * compiled: its template's markup (stripped of what it compiled), each binding's value the worklist computed
 * (`rowPaint`, a text node's value) written as first paint, each branch it decided kept or dropped, each loop it
 * unrolled, each choice's case and each recursion point an instance of its definition, each tree placement its
 * default, at every depth. The second pass splices the markup in where the loop was (`expandConstants`) and compiles
 * nothing there. A row with anything left for the browser (a handler, a value that is not written ahead, a fill, a
 * component's tag attributes, diagnostics in its templates), and a page whose layout, images or scoped styles read
 * the rows, is left to the second pass as before: the reason is counted (`SN_RENDER_LOG=1`).
 */
function rowRenderer(cx: Compiler, handlerOnly: (b: Binding) => boolean, ROW: Set<string>, placementOf: Map<NodeDef, Compiler['runtimePlacements'][number]>, memo: WalkMemo = newWalkMemo(), constSources: () => ReturnType<typeof constantSources> = () => constantSources(cx)): (key: string, p: { items: unknown[]; found: { recs?: RowRec[]; rows: number }; pick?: true; tid?: number; el: P5Element; picked?: PickedCase }) => RenderedRows | null {
  // scoped styles: the minifier leaves their components' markup as written (`SCOPED`), and the walk marks the roots of
  // the uses it sees (`data-sn-c`/`-r`/`-s`, after the walk); in dev builds every root's `data-sn-c`, for devtools
  const scoped = new Set([...cx.componentFiles.values()].filter((f) => f?.css).map((f) => f!.file));
  const marking = scoped.size > 0 || !!cx.opts.dev;
  let elNodes: Map<P5Element, NodeDef> | null = null;
  const nodeOfEl = () => (elNodes ??= new Map([...cx.tplEls].map(([n, e]) => [e, n] as const)));
  const tplOf = new Map<number, P5Template>();
  for (const [node, el] of cx.anchorEls) {
    if (cx.pointOf.has(node) || placementOf.has(node)) continue;
    for (const b of node.b) if ((b.k === 'for' || b.k === 'if' || b.k === 'else') && b.x !== undefined) tplOf.set(b.x, el as P5Template);
  }
  const contentOf = (tid: number) => (cx.headTemplates.get(tid) ?? tplOf.get(tid))?.content;
  const anchors = new Set<P5Node>(cx.anchorEls.values());
  const defAttr = new Set<Binding>([...cx.defAttrs.values()].flatMap((m) => [...m.values()]));
  let folds: Map<NodeDef, Compiler['attrSources'] | null> | null = null;
  /**
   * the value attributes of each node that the second pass writes before the layout and the images (`prefold`: the
   * constants `collectConstants` collects, an image's own and a class or style the layout reads); null: one whose key
   * two attributes share (the first pass keeps neither)
   */
  const foldsOf = () => {
    if (folds) return folds;
    folds = new Map();
    const keys = new Map<string, number>();
    const list = constSources().filter((x) => FOLDED.includes(x.s.attr));
    for (const { key } of list) keys.set(key, (keys.get(key) ?? 0) + 1);
    for (const { s, key } of list) {
      let l = folds.get(s.node);
      if (l === null) continue;
      if (keys.get(key)! > 1) { folds.set(s.node, null); continue; }
      if (!l) folds.set(s.node, l = []);
      l.push(s);
    }
    return folds;
  };
  // links: what the build sees of them (same-page links, a pager's query) is read where the page reads its URL
  const links = !!cx.opts.axisLists?.length || cx.fns.some((c) => c.includes('$url'));
  // (the entries the first pass's walk pushed for each link of the templates: a bound `href`'s prefixes are read from
  // its expression as written, so a row's copy has the same)
  let hrefOf: Map<P5Element, Compiler['hrefs']> | null = null;
  const hrefsOf = (el: P5Element) => {
    if (!hrefOf) {
      hrefOf = new Map();
      for (const h of cx.hrefs) { let l = hrefOf.get(h.el); if (!l) hrefOf.set(h.el, l = []); l.push(h); }
    }
    return hrefOf.get(el) ?? [];
  };
  const cssOf = new Map<string, string>();
  for (const f of cx.componentFiles.values()) if (f?.cssFile) cssOf.set(f.file, f.cssFile);
  const filesOf = new Map<number, string[] | null>();
  /**
   * the component files a definition's markup was expanded from (a use's files, which its expansion reads); null when
   * its markup writes an id anywhere, a branch it drops too (`componentIds` counts the uses its expansion makes)
   */
  const defFiles = (tid: number, name: string): string[] | null => {
    let out = filesOf.get(tid);
    if (out !== undefined) return out;
    const set = new Set<string>();
    let id = false;
    const def = componentFile(cx, name);
    if (def) { set.add(def.file); if (def.cssFile) set.add(def.cssFile); }
    const walk = (p: P5Parent) => {
      for (const c of p.childNodes) {
        if (!isElement(c)) continue;
        const f = cx.origins.get(c)?.file;
        if (f && f !== cx.opts.file) { set.add(f); const css = cssOf.get(f); if (css) set.add(css); }
        if (attr(c, 'id') !== undefined) id = true;
        walk(c);
        if (c.tagName === 'template') walk((c as P5Template).content);
      }
    };
    const tpl = cx.headTemplates.get(tid);
    if (tpl) walk(tpl.content);
    filesOf.set(tid, out = id ? null : [...set]);
    return out;
  };
  // the templates whose content each content is, up to the page: a loop in a branch decided at build time is in its place
  // in the second pass, with what the branch was (slot content, where a component's markup starts) and where (the head)
  const hostOf = new Map<P5Parent, P5Element>();
  for (const el of cx.anchorEls.values()) if (el.tagName === 'template') hostOf.set((el as P5Template).content, el);
  const where = (el: P5Element): string | null => {
    // (a branch's place in the second pass hands what it was to its top nodes only: `expandConstants`' `place`)
    for (let x: P5Element | undefined = el, top = true; x; ) {
      if (top) for (const map of [cx.slotOf, cx.fillOf, cx.defaultOf, cx.childrenOf, cx.scopeStart, cx.landing, cx.useOf] as Array<WeakMap<object, unknown>>) if (map.has(x)) return 'where it is';
      let up: P5Node | undefined = x.parentNode as P5Node | undefined;
      if (up && isElement(up)) top = false;
      for (; up && isElement(up); up = up.parentNode as P5Node | undefined) if (up.tagName === 'head') return 'in the head';
      x = up ? hostOf.get(up as P5Parent) : undefined;
    }
    return null;
  };
  /**
   * what cloning an element of a template's content reads of it, the same in every row (`clone`): a `data-sn-*` that
   * keeps it from rendering, its attributes before paint and the copy's own, its id, its use, the marks of scoped
   * styles it has (and those without `data-sn-s`), whether its component's styles are scoped, whether its tag binds what it shows
   */
  type ClonePlan = { sinter: boolean; pre: P5Element['attrs'] | undefined; base: P5Element['attrs']; id: string | undefined; use: ReturnType<Compiler['useOf']['get']>; marks: P5Element['attrs']; marksOut: P5Element['attrs']; scoped: boolean; opaque: boolean };
  const clonePlans = new Map<P5Element, ClonePlan>();
  /**
   * A template's content as `render` copies it, the same in every row: its nodes in the order a walk of it meets them
   * (an element, then its children, then a template's content, unless it is an anchor's, whose content is not
   * copied), each with where its copy goes (`up`: the node whose copy holds it, -1 the row's own fragment; `content`:
   * in that template's content), and each node's place in the list (`at`), by which `fill` finds a node's copy. An
   * image the first pass rewrote in the template (its `<picture>`) is the image it was, at the picture's place too
   */
  type CloneList = { ops: Array<{ n: P5Node; up: number; content: boolean }>; at: Map<P5Node, number> };
  const cloneLists = new Map<number, CloneList>();
  /** what each node of a template is for `fill`, the same in every row: a choice or recursion point, a tree placement, a text, an element */
  type NodeInfo = { point: ReturnType<Compiler['pointOf']['get']>; P: ReturnType<typeof placementOf.get>; text: boolean; el: P5Element | undefined };
  const nodeInfos = new Map<NodeDef[], NodeInfo[]>();
  const nodeInfo = (nodes: NodeDef[]): NodeInfo[] => {
    let l = nodeInfos.get(nodes);
    if (!l) nodeInfos.set(nodes, l = nodes.map((n) => ({ point: cx.pointOf.get(n), P: placementOf.get(n), text: cx.textMarks.has(n), el: cx.tplEls.get(n) })));
    return l;
  };
  /** an `if`'s `else` and what it folds (`fill`), by binding; a loop's list as written (null: no loop head), by binding */
  const ifInfo = new Map<Binding, { other: NodeDef | undefined; otherTid: number | undefined; otherEl: P5Element | undefined; src: string; empty: string }>();
  const forInfo = new Map<Binding, string | null>();
  /** the component files of a case's markup, in the order a walk of it meets them (its elements' files and their CSS): the same in every row */
  const caseFileLists = new Map<number, string[]>();
  const caseFilesOf = (tid: number): string[] => {
    let l = caseFileLists.get(tid);
    if (l) return l;
    l = [];
    const walk = (p: P5Parent | undefined) => {
      for (const x of p?.childNodes ?? []) {
        if (!isElement(x)) continue;
        const f = cx.origins.get(x)?.file;
        if (f && f !== cx.opts.file) { l!.push(f); const css = cssOf.get(f); if (css) l!.push(css); }
        walk(x);
        if (x.tagName === 'template') walk((x as P5Template).content);
      }
    };
    walk(contentOf(tid));
    caseFileLists.set(tid, l);
    return l;
  };
  const cloneList = (tid: number, src: P5Parent): CloneList => {
    let l = cloneLists.get(tid);
    if (l) return l;
    const ops: CloneList['ops'] = [], at = new Map<P5Node, number>();
    const visit = (n: P5Node, up: number, content: boolean) => {
      if (isElement(n) && n.tagName === 'picture' && !cx.origins.has(n) && REWROTE.has(n.childNodes.at(-1) as P5Element)) {
        const img = n.childNodes.at(-1)!;
        visit(img, up, content);
        at.set(n, at.get(img)!);
        return;
      }
      const i = ops.length;
      ops.push({ n, up, content });
      at.set(n, i);
      if (!isElement(n)) return;
      for (const c of n.childNodes) visit(c, i, false);
      if (n.tagName === 'template' && !anchors.has(n)) for (const c of (n as P5Template).content.childNodes) visit(c, i, true);
    };
    for (const c of src.childNodes) visit(c, -1, false);
    cloneLists.set(tid, l = { ops, at });
    return l;
  };
  const foldPlans = new Map<NodeDef, { fold: Compiler['attrSources']; folded: Set<Binding> } | null>();
  const clonePlan = (n: P5Element): ClonePlan => {
    let cp = clonePlans.get(n);
    if (cp) return cp;
    const pre = cx.snAttrs.get(n);
    const base = REWROTE.get(n) ?? (pre ? pre.filter((a) => !a.name.startsWith('data-sn-') || KEPT_ATTRS.has(a.name)) : n.attrs.filter((a) => !MARKS.test(a.name)));
    const use = cx.useOf.get(n), marks = n.attrs.filter((a) => MARKS.test(a.name));
    cp = {
      sinter: n.attrs.some((a) => a.name.startsWith('data-sn-') && !MARKS.test(a.name)), pre, base, id: base.find((a) => a.name === 'id')?.value, use,
      marks, marksOut: marks.filter((a) => a.name !== 'data-sn-s'), scoped: scoped.has(cx.origins.get(n)?.file ?? ''),
      opaque: !!use?.host.attrs.some((a) => /^data-sn-(class|style|show|attr)$/.test(a.name)),
    };
    clonePlans.set(n, cp);
    return cp;
  };
  // what a binding's dependencies add to the rows' reads (`read`): the resources it reads and the state's sites, by list
  const readsOf = new Map<PathRef[] | undefined, { res: string[]; sites: string[] }>();
  /**
   * what filling a row's element reads of its node, the same in every row (`fill`): the bindings it writes, in their
   * order (not a definition root's `$a`, not an `else`, not what `prefold` writes first), each with why the rows are
   * not rendered if it is one they cannot be (a handler that stays, a kind no row paints), and whether the element's
   * style is written by its style bindings alone (no `data-sn-attr` of `style`), so that they can be written at once
   */
  const fillPlans = new Map<NodeDef, { acts: Array<{ b: Binding; j: number; rd: boolean; why: string | null }>; styles: boolean }>();
  const fillPlan = (n: NodeDef, folded: Set<Binding>) => {
    let f = fillPlans.get(n);
    if (f) return f;
    // (`rd`: whether its dependencies add anything to the rows' reads, a resource or a state's site; most of a
    // definition's read only its props, which have none)
    const acts = n.b.flatMap((b, j) => (defAttr.has(b) || b.k === 'else' || folded.has(b) ? [] : [{ b, j, rd: strs(b.d).some((d) => /^\$(?:r|meta)\.[A-Za-z_$]/.test(d)) || stateSites(cx, b.d).size > 0, why: b.k === 'if' || b.k === 'for' ? null : handlerOnly(b) ? 'handler' : !ROW.has(b.k) ? `a binding of kind ${b.k}` : null }]));
    fillPlans.set(n, f = { acts, styles: styleBatchOn() && acts.some(({ b }) => b.k === 'style') && !acts.some(({ b }) => b.k === 'attr' && b.n?.toLowerCase() === 'style') });
    return f;
  };
  return (key, p) => {
    const at = where(p.el);
    if (at) { cx.unrendered.set(key, { why: at, rows: p.found.rows }); return null; }
    const st = { ids: 0, folded: [] as string[], files: new Set<string>(), reads: new Set<string>(), rootStyled: new Set<string>(), uses: new Set<string>(), state: new Set<string>(), marked: false };
    const no = (why: string): never => { throw new NoRender(why); };
    // (and the state fields they read: the old route's second pass freezes those of the bindings it drops, `fixedState`)
    // (a dependency list read once in these rows adds nothing the second time: each list's names once, in order)
    const seenReads = new Set<PathRef[] | undefined>();
    const read = (ds: PathRef[] | undefined) => {
      if (seenReads.has(ds)) return;
      seenReads.add(ds);
      let r = readsOf.get(ds);
      if (!r) {
        const res: string[] = [];
        for (const d of strs(ds)) { const m = /^\$(?:r|meta)\.([A-Za-z_$][\w$]*)/.exec(d); if (m) res.push(m[1]!); }
        readsOf.set(ds, r = { res, sites: [...stateSites(cx, ds)] });
      }
      for (const x of r.res) st.reads.add(x);
      for (const x of r.sites) st.state.add(x);
    };
    const texted = new Set<P5Node>(), empty: P5Node[] = [];
    /** what the second pass's minifier reads on each element that had bindings: its attributes before paint */
    const shownOf = new Map<P5Element, P5Element['attrs']>();
    /**
     * links, with a page that reads them (`links`): the entries the second pass's walk pushes for each (`hrefs`, read by
     * same-page links and SN519), in walk order, with where each was written; and the rows being rendered, innermost
     * last, whose items an axis list's link names (`markAxisLink`: each row's list as written and its item)
     */
    const hrefs: RenderedRows['hrefs'] = [];
    /** the ids its markup writes, in its order, which the second pass declares (`page.ids`, `dialogs`, `popovers`) */
    const idList: RenderedRows['idAttrs'] = [];
    const loops: Array<{ list: string; value: unknown }> = [];
    /** a link's `data-sinter-pt`, written after `prefold`'s writes (in `fill`, for an element with bindings) */
    const axisMark = new Map<P5Element, P5Element['attrs'][number]>();
    const link = (n: P5Element, e: P5Element) => {
      const pre = cx.snAttrs.get(n) ?? n.attrs, own = hrefsOf(n);
      // (the first pass's walk met it as the second's would: its static `href` and its bound one, as written)
      const href = pre.find((a) => a.name === 'href');
      if ((href !== undefined) !== own.some((h) => h.literal) || pre.some((a) => (a.name === 'data-sn-href' || a.name === 'data-sn-attr') && !cx.boundHrefs.has(n) && (a.name === 'data-sn-href' || /\bhref\b/.test(a.value)))) no('links');
      // (SN519 reports on a pager link: where it was written, which an instance's expansion words with its chain)
      if (live && own.some((h) => h.query || (h.literal && h.prefixes[0]?.s[0] === '?'))) no('links');
      for (const h of own) hrefs.push({ el: e, prefixes: h.prefixes, literal: h.literal, ...(h.query ? { query: h.query, src: h.src } : {}), bound: cx.boundHrefs.has(n), origin: cx.origins.get(n), loc: n.sourceCodeLocation });
      if (cx.opts.axisLists?.length) {
        const at = new Map<string, string>();
        for (let i = loops.length - 1; i >= 0; i--) {
          const hit = axisEntryOf(cx, loops[i]!.list.trim(), loops[i]!.value);
          if (hit && !at.has(hit.src)) at.set(hit.src, hit.key);
        }
        if (at.size && !pre.some((a) => a.name === 'data-sinter-pt')) {
          const a = { name: 'data-sinter-pt', value: [...at].map(([s, k]) => `${encodeURIComponent(s)} ${encodeURIComponent(k)}`).join(' ') };
          if (nodeOfEl().has(n)) axisMark.set(e, a); else e.attrs.push(a);
        }
      }
    };
    /** marks the second pass writes after its image pipeline (an image's: the old route marks it after the walk) */
    const late: Array<[P5Element, P5Element['attrs']]> = [];
    /** marks a fill's top elements take where it is placed (`data-sn-s`) */
    const fillMarks = new Map<P5Node, P5Element['attrs']>();
    /** the placements that are components' roots, by element: the component's name */
    let rootSlots: Map<P5Element, string> | undefined;
    /**
     * whether the old route's pass 2 marks what is rendered now as its own: what an instance's expansion
     * (`inlineInstance` → `expandUse`) makes is in the page, its uses' roots and slot content marked after the walk;
     * what a loop's rows copy (`cloneTree`) keeps the template's `Use`: a root's copy takes its original's marks
     * (`rootCopies`), slot content's copy none
     */
    let live = false;
    /** a copy of one node of a template's content, its children not yet (`render` copies them in `cloneList`'s order) */
    const clone = (n: P5Node, parent: P5Parent): P5Node => {
      let c: P5Node;
      if (n.nodeName === '#text') c = { nodeName: '#text', value: (n as DefaultTreeAdapterMap['textNode']).value, parentNode: parent } as unknown as P5Node;
      else if (n.nodeName === '#comment') c = { nodeName: '#comment', data: (n as DefaultTreeAdapterMap['commentNode']).data, parentNode: parent } as unknown as P5Node;
      else if (isElement(n)) {
        const cp = clonePlan(n);
        // (one the walk keeps for the runtime, `data-sn-options`, `-navigate`, …: the walk adds what it needs)
        // (the first pass's marks of scoped styles aside: below)
        if (cp.sinter) no('a sinter attribute');
        // its attributes before anything was painted: the first pass writes a binding constant in every row into the
        // template, where the old route paints it with the row's others, in their order (`fill` paints it again)
        const pre = cp.pre;
        const e = { nodeName: n.nodeName, tagName: n.tagName, attrs: cp.base.map((a) => ({ ...a })), namespaceURI: n.namespaceURI, childNodes: [], parentNode: parent } as unknown as P5Element;
        // (an id the markup writes: the page's ids are declared before the second pass compiles the rows, `declare`;
        // one a binding writes is not there yet)
        const id = cp.id;
        if (id) idList.push({ id, dialog: e.tagName === 'dialog', popover: e.attrs.some((a) => a.name === 'popover') });
        // (a component's root: its use, which the old route's expansion registers, `uses`)
        const u = cp.use;
        if (u && !u.head) st.uses.add(u.name);
        if (links && (n.tagName === 'a' || n.tagName === 'area')) link(n, e);
        if (marking) {
          // the marks of scoped styles (`data-sn-c`/`-r`/`-s`), which the first pass's walk wrote on the template's
          // markup as the second's writes them on the instance's (one `Use` per instance, `rootMarked`, `landing`,
          // `slotEls`), after the walk: before the paints after it (`fill`). In rows a loop copies (`cloneTree`), a
          // root's copy takes its original's `data-sn-c` and `-r` (`rootCopies`), and slot content no `-s` (`live`)
          const marks = (live ? cp.marks : cp.marksOut).map((a) => ({ ...a }));
          const more = fillMarks.get(n);
          if (more && !marks.some((m) => m.name === 'data-sn-c')) marks.push(...more);
          if (marks.length) {
            for (const m of marks) if (m.name === 'data-sn-r') for (const x of m.value.split(' ')) st.rootStyled.add(x);
            // (a root marked is its component's use, one whose root is a chain too: its styles go with the page)
            for (const m of marks) if (m.name === 'data-sn-c' && m.value) st.uses.add(m.value);
            // (an image with nothing left to paint: after the image pipeline's writes, in the second pass, `late`)
            if (nodeOfEl().has(n)) MARKED.set(e, marks); else { st.marked = true; if (n.tagName === 'img') late.push([e, marks]); else e.attrs.push(...marks); }
          }
          if (cp.scoped) SCOPED.add(e);
        }
        // (an image: the file its `src` is relative to, which the second pass's image pipeline reads)
        if (n.tagName === 'img') RENDERED_FILE.set(e, cx.origins.get(n)?.file ?? cx.opts.file);
        // what the second pass's minifier reads on it in an unrolled row: its bindings' attributes, not their paint
        if (pre) shownOf.set(e, pre);
        // a component's root whose tag binds what it shows: the minifier leaves it as written (`minify`'s `opaque`)
        if (cp.opaque) WRITTEN.set(e, 'opaque');
        if (n.tagName === 'template') (e as P5Template).content = { nodeName: '#document-fragment', childNodes: [] } as unknown as P5Template['content'];
        c = e;
      } else c = { ...n, parentNode: parent } as P5Node;
      return c;
    };
    /** `from` through `to` (siblings) replaced by `nodes` */
    const replace = (from: P5Node | undefined, to: P5Node | undefined, nodes: P5Node[]) => {
      const parent = (from as { parentNode?: P5Parent } | undefined)?.parentNode;
      const kids = parent?.childNodes as P5Node[] | undefined;
      const i = kids && from ? kids.indexOf(from) : -1, j = kids && to ? kids.indexOf(to) : -1;
      if (i < 0 || j < i) no('markup');
      for (const x of nodes) (x as { parentNode: P5Parent }).parentNode = parent!;
      kids!.splice(i, j - i + 1, ...nodes);
    };
    /** an instance of a definition (a choice's case, a recursion point): one row of it, as the second pass expands it as a use */
    const instance = (host: P5Element, name: string | undefined, tid: number, rec: RowRec | undefined, item: unknown): P5Node[] => {
      // the tag's attributes land on the root (`$a`): the second pass copies them there
      if (item && typeof item === 'object' && '$a' in item) no('tag attributes');
      const def = name ? componentFile(cx, name) : null;
      if (!def || def.bad || def.head || !cx.pointCtx.has(host)) no('not inlined');
      const files = defFiles(tid, name!);
      if (!files) no('an id');
      for (const f of files!) st.files.add(f);
      st.uses.add(name!);
      const was = live;
      live = true;
      try { return render(tid, rec); } finally { live = was; }
    };
    const render = (tid: number, rec: RowRec | undefined): P5Node[] => {
      if (cx.tplDiags.has(tid)) no('diagnostics');
      const t = cx.templates[tid], src = contentOf(tid);
      if (!t || !src || !rec) no('no template');
      const frag = { nodeName: '#document-fragment', childNodes: [] } as unknown as P5Parent;
      // (the content copied node by node in the order a walk of it meets them, each into its place: `cloneList`)
      const list = cloneList(tid, src!), ops = list.ops, out = new Array<P5Node>(ops.length);
      for (let i = 0; i < ops.length; i++) {
        const op = ops[i]!, up = op.up < 0 ? frag : op.content ? (out[op.up] as P5Template).content as unknown as P5Parent : out[op.up] as P5Parent;
        const c = clone(op.n, up);
        out[i] = c;
        (up.childNodes as P5Node[]).push(c);
      }
      fill(t!.nodes, { get: (x: P5Node) => { const i = list.at.get(x); return i === undefined ? undefined : out[i]; } }, rec!);
      return frag.childNodes as P5Node[];
    };
    /** the attributes `prefold` writes on the element, in its order (its own attributes', then its tag's, each in `FOLDED` order) */
    // (and the bindings they are: the same for the node in every row)
    const foldOf = (el: P5Element, n: NodeDef): { fold: Compiler['attrSources']; folded: Set<Binding> } => {
      let f = foldPlans.get(n);
      if (f === undefined) {
        const list = foldsOf().get(n);
        const own = (s: NonNullable<typeof list>[number]) => (s.src === el ? 0 : 1);
        const fold = list ? [...list].sort((a, b) => own(a) - own(b) || FOLDED.indexOf(a.attr) - FOLDED.indexOf(b.attr)) : [];
        foldPlans.set(n, f = list === null ? null : { fold, folded: new Set(fold.flatMap((x) => x.bindings)) });
      }
      if (f === null) no('constants');
      return f!;
    };
    const fill = (nodes: NodeDef[], map: { get(x: P5Node): P5Node | undefined }, rec: RowRec) => {
      // (the record's places: by node, its bindings after it, `rowLayout`; what each node is: `nodeInfo`)
      const L = rowLayout(memo, nodes), info = nodeInfo(nodes);
      // (one binding of element `cl` (node `n`, its record's places from `pos`) written as its row decided: a function
      // of the fill, not a closure made for each element, redesign-notes/alloc.md)
      const paint = (cl: P5Element, n: NodeDef, pos: number, styles: StyleWrites | null, b: Binding, why?: string | null, j = n.b.indexOf(b), rd = true) => {
        if (why === undefined) {
          if (handlerOnly(b)) no('handler');
          if (!ROW.has(b.k)) no(`a binding of kind ${b.k}`);
        } else if (why) no(why);
        // (what it writes, `firstPaintValue`'s pair; null: not written ahead)
        const w = j < 0 ? undefined : rec[pos + 1 + j] as [Kind, unknown] | null | undefined;
        if (w === undefined) no('not painted');
        if (w === null) no('not written ahead');
        if (w![0] === 'text') WRITTEN.set(cl, 'content');
        if (styles && w![0] === 'style') styles.write(b.n!, w![1] as string | null);
        else writeFirstPaint(cl, w![0], b.n ?? null, w![1], true);
        if (rd) read(b.d);
      };
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i]!, pos = L.base[i]!, ni = info[i]!;
        const point = ni.point;
        if (point) {
          const cl = map.get(cx.anchorEls.get(n)!);
          if (!cl) no('markup');
          if (point.group) {
            if (rec[pos] === undefined) no('choice');
            const c = rec[pos] as PickedCase | null;
            read(point.pick?.deps);
            replace(cl, cl, c ? instance(point.el, c.name, c.tid, c.rec?.[0], c.props) : []);
            continue;
          }
          const b = n.b[0], rows = b && rec[pos + 1] as RowRec[] | undefined;
          if (!b || b.k !== 'for' || b.x === undefined || rows?.length !== 1) no('recursion point');
          read(b!.d);
          replace(cl, cl, instance(point.el, cx.points.get(point.el), b!.x!, rows![0], rows![0]![0]));
          continue;
        }
        const P = ni.P;
        if (P) {
          const c = rec[pos] as { k: number; rec?: RowRec } | undefined;
          if (!c) no('placement');
          read(P.node.b[0]?.d);
          const cl = map.get(P.el);
          // its default, or a fill (the caller's markup, in the caller's scope with the slot's data as `$slot`: the
          // first pass compiled it as the placement's case, `caseFill`)
          // (a fill placed in an instance: its top elements slot content of its caller, `data-sn-s`, as the old route's
          // placement copies the fill's entries of `slotEls`; a chain's branch is not followed here; on pages with scoped styles only, as there)
          const F = c!.k > 0 && scoped.size > 0 && live ? cx.caseFill.get(P.cases[c!.k]!) : undefined;
          const tops = F ? (contentOf(P.cases[c!.k]!)?.childNodes ?? []) : [];
          if (F) F.nodes.forEach((f, i) => {
            const x = isElement(f) ? cx.slotEls.find((y) => y.el === f) : undefined;
            if (!x) return;
            if ((f as P5Element).tagName === 'template') no('styled');
            if (tops[i] && isElement(tops[i]!)) fillMarks.set(tops[i]!, [{ name: 'data-sn-s', value: x.caller }]);
          });
          // a placement that is a component's root (its root `<slot>`, `rootShape`'s `choice`): the old route's
          // expansion decides it, and the default it renders is the root, marked with the component's name (`data-sn-c`,
          // dev builds and scoped styles; a fill is the caller's markup, not marked). A default that is not plain
          // elements is left to it
          const root = marking && c!.k === 0 ? (rootSlots ??= new Map([...cx.uses.values()].flat().flatMap((u) => (u.shape?.kind === 'choice' ? [[u.shape.el, u.name] as const] : [])))).get(P.el) : undefined;
          if (root !== undefined) {
            const top = (contentOf(P.cases[0]!)?.childNodes ?? []).filter(realNode);
            if (top.some((t) => !isElement(t) || t.tagName === 'template')) no('a root slot');
            for (const t of top) fillMarks.set(t, [{ name: 'data-sn-c', value: root }]);
          }
          // (the files of the markup it renders: a default's components are a template of their own, and so are the
          // default's children a fill's `<slot>` places, which the old route's expansion reads where they render)
          for (const f of caseFilesOf(P.cases[c!.k]!)) st.files.add(f);
          try { replace(cl, cl, render(P.cases[c!.k]!, c!.rec)); } finally { for (const t of tops) fillMarks.delete(t); if (root !== undefined) for (const t of contentOf(P.cases[0]!)?.childNodes ?? []) fillMarks.delete(t); }
          continue;
        }
        if (ni.text) {
          // (a text's value as it was, `UNDEFINED` for undefined; none: not recorded)
          const b = n.b[0], m = b && n.b.length === 1 ? rec[pos + 1] : undefined;
          if (m === undefined) no('text');
          const v = m === UNDEFINED ? undefined : m;
          if (v === FAIL || (v !== null && v !== undefined && typeof v === 'object')) no('text');
          const at = cx.textAt.get(n), mark = at && map.get(at);
          const kids = (mark as { parentNode?: P5Parent } | undefined)?.parentNode?.childNodes as P5Node[] | undefined;
          const slot = kids?.[kids.indexOf(mark!) + 1];
          if (!slot || slot.nodeName !== '#comment') no('markup');
          const t = { nodeName: '#text', value: '' + (v ?? ''), parentNode: null } as unknown as P5Node;
          replace(isElement(at!) ? slot : mark, slot, [t]);
          texted.add(t);
          WRITTEN.set(t, 'text');
          if (!(t as DefaultTreeAdapterMap['textNode']).value) empty.push(t);
          read(b!.d);
          st.ids++;
          continue;
        }
        const el = ni.el, cl = el && map.get(el) as P5Element | undefined;
        if (!el || !cl) no('markup');
        let bound = false;
        // (the element's style, when its style bindings alone write it: their declarations at once, `StyleWrites`)
        let styles: StyleWrites | null = null;
        // what the second pass writes before the layout and the images (`prefold`: an image's attributes, a class or
        // style the layout reads): first, in its order; the element then has only the others' bindings (and an id only
        // for them), and the layout, the images and the minifier read those as bindings (`shownOf`)
        const { fold, folded } = foldOf(el!, n);
        for (const x of fold) for (const b of x.bindings) {
          paint(cl!, n, pos, styles, b);
          // (a `src` written there is the page's: `foldedUrl`)
          if (cl!.tagName === 'img' && x.attr === 'data-sn-attr' && (b.n === 'src' || b.n === 'srcset')) RENDERED_FILE.set(cl!, cx.opts.file);
        }
        if (fold.length) {
          const pre = cx.snAttrs.get(el!) ?? [], gone = new Set(fold.filter((x) => x.src === el).map((x) => x.attr));
          const left = pre.filter((a) => a.name.startsWith('data-sn-') && !KEPT_ATTRS.has(a.name) && !gone.has(a.name));
          if (!left.length) shownOf.delete(cl!); else if (shownOf.has(cl!)) shownOf.set(cl!, [...cl!.attrs.map((a) => ({ ...a })), ...left]);
          // a component's root whose tag's bindings are all written there: the minifier reads it as it is
          const host = cx.useOf.get(el!)?.host, hostGone = new Set(fold.filter((x) => x.src !== el).map((x) => x.attr));
          if (WRITTEN.get(cl!) === 'opaque' && host && !host.attrs.some((a) => /^data-sn-(class|style|show|attr)$/.test(a.name) && !hostGone.has(a.name))) WRITTEN.delete(cl!);
        }
        // (an axis list's link: marked as the walk meets it, after `prefold`'s writes)
        const pt = axisMark.size ? axisMark.get(cl!) : undefined;
        if (pt) cl!.attrs.push(pt);
        // (the marks of scoped styles, after `prefold`'s writes and before the paints)
        const marks = marking ? MARKED.get(cl!) : undefined;
        if (marks) st.marked = true;
        if (marks && cl!.tagName === 'img' && !n.b.some((b) => !defAttr.has(b) && b.k !== 'else' && !folded.has(b))) late.push([cl!, marks]);
        else if (marks) for (const m of marks) setAttr(cl!, m.name, m.value);
        const plan = fillPlan(n, folded);
        if (plan.styles) styles = new StyleWrites(cl!);
        for (const { b, why, j, rd } of plan.acts) {
          if (b.k === 'if') {
            const v = rec[pos + 1 + j] as boolean | undefined;
            if (v === undefined || b.x === undefined) no('if');
            // (its `else`, and what it folds: the node's, `ifInfo`)
            let fi = ifInfo.get(b);
            if (!fi) {
              const other = b.y !== undefined ? nodes[b.y] : undefined;
              ifInfo.set(b, fi = { other, otherTid: other?.b.find((x) => x.k === 'else')?.x, otherEl: other && (cx.tplEls.get(other) ?? cx.anchorEls.get(other)), src: cx.snSource.get(el!) ?? '', empty: cx.emptyOf.get(el!)?.list ?? '' });
            }
            const { other, otherTid, otherEl } = fi;
            if (other && (otherTid === undefined || !otherEl || !map.get(otherEl))) no('else');
            st.folded.push(fi.src, fi.empty);
            const kept = v ? b.x : otherTid;
            read(b.d);
            replace(cl, otherEl ? map.get(otherEl) : cl, kept !== undefined ? render(kept, rec[pos] as RowRec | undefined) : []);
            continue;
          }
          if (b.k === 'for') {
            const rows = rec[pos + 1 + j] as RowRec[] | undefined;
            // (its list as written: the node's, `forInfo`)
            let fo = forInfo.get(b);
            if (fo === undefined) {
              const src = cx.snSource.get(el!) ?? '', head = LOOP_HEAD.exec(src);
              forInfo.set(b, fo = head ? src.slice(head[0].length) : null);
            }
            if (!rows || b.x === undefined || fo === null) no('for');
            if (!rows!.length) st.folded.push(fo!);
            read(b.d);
            const out: P5Node[] = [], was = live;
            live = false;
            const list = fo!;
            try {
              for (const r of rows!) { loops.push({ list, value: r[0] }); try { out.push(...render(b.x!, r)); } finally { loops.pop(); } }
            } finally { live = was; }
            replace(cl, cl, out);
            continue;
          }
          paint(cl!, n, pos, styles, b, why, j, rd);
          bound = true;
        }
        styles?.done();
        if (bound) st.ids++;
      }
    };
    try {
      const nodes: P5Node[] = [];
      let list = false;
      const recs = p.found.recs ?? [];
      if (p.pick) {
        // a choice outside any loop: the case it renders, an instance of its definition where the choice is (the old
        // route's `inlineInstance`), whose tag passes nothing on to its root here
        const c = p.picked, point = [...cx.pointOf.values()].find((x) => x.el === p.el);
        if (!c || !point || cx.passOn.has(p.el)) no('choice');
        if (cx.choiceDiags.get(p.el)?.has(c!.name)) no('diagnostics');
        read(point!.pick?.deps);
        nodes.push(...instance(p.el, c!.name, c!.tid, c!.rec?.[0], c!.props));
      } else if (recs.length !== p.items.length) no('no record');
      // (the loop as written: its list, which an axis list's link reads with each row's item)
      const src = cx.snSource.get(p.el) ?? '', list0 = src.slice(LOOP_HEAD.exec(src)?.[0].length ?? 0);
      if (!p.pick) for (const r of recs) {
        loops.push({ list: list0, value: r[0] });
        let row: P5Node[];
        try { row = render(p.tid!, r); } finally { loops.pop(); }
        // the list is compiled once, at the first row element the walk would meet (`rowLets`); a text node is one there
        if (row.some((x) => isElement(x) || texted.has(x))) list = true;
        else if (row.some((x) => x.nodeName === '#text' && (x as DefaultTreeAdapterMap['textNode']).value.trim())) no('text at the top of a row');
        nodes.push(...row);
      }
      if ((st.ids || list) && !nodes.some(isElement)) no('no element');
      renderStat(null, p.found.rows);
      // (an empty text stays until the second pass has minified the rows: it was an element there, `WRITTEN`)
      return { nodes, empty, shown: [...shownOf], ids: st.ids, list, folded: st.folded, files: [...st.files], reads: [...st.reads], rootStyled: [...st.rootStyled], late, marked: st.marked, state: [...st.state], hrefs, idAttrs: idList, uses: [...st.uses].map((n) => { const f = cx.componentFiles.get(n); return { name: n, css: f?.css, rawCss: f?.rawCss }; }), rows: p.found.rows };
    } catch (e) {
      if (!(e instanceof NoRender)) throw e;
      cx.unrendered.set(key, { why: e.why, rows: p.found.rows });
      return null;
    }
  };
}

/**
 * Whether some selector of these stylesheets names the class (as a stylesheet writes it: `.md\:w-1\/2` for
 * `md:w-1/2`): one none names changes nothing. Kept for the last stylesheets asked about: a build's pages mostly have the same.
 */
let lastSheets: { css: string[]; selectors: string[]; named: Map<string, boolean> } | null = null;
function classNamed(css: string[], name: string): boolean {
  if (lastSheets?.css.length !== css.length || !css.every((x, i) => x === lastSheets!.css[i])) {
    // (the rules' selectors; at-rules' preludes too, which name no class)
    const selectors = [...css.join('\n').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]*)\{/g)].flatMap((m) => m[1]!.split(',').map((x) => x.trim()));
    lastSheets = { css, selectors, named: new Map() };
  }
  let is = lastSheets!.named.get(name);
  if (is === undefined) {
    const token = new RegExp(`\\.${name.replace(/[^\w-]/g, (c) => `\\\\?\\${c}`)}(?![\\w-])`);
    lastSheets!.named.set(name, (is = lastSheets!.selectors.some((x) => token.test(x))));
  }
  return is;
}

/**
 * The first pass, after `dropConstants`: each value attribute whose every binding is a constant for good, by
 * where it was written, with what it writes, when the layout or the images read it: any of an `<img>`'s
 * (`data-sn-text`, `-show`, `-attr`, `-class`, `-style`), so it is a static image, and `data-sn-class` and
 * `-style` anywhere when the page has stylesheets. The rest is written after the walk, as before. Uses that
 * disagree (a component's markup on one line, used twice) leave it. An attribute reported on (`SN513` aside,
 * which a written image no longer has) stays, so the second pass reports it again.
 */
/**
 * The attributes `collectConstants` may write for the second pass, before the layout and the images read them: an
 * image's own (with `images`), a class some selector names or a style (with a layout). Which they are is the walk's:
 * a page with none collects no constants, whatever its values.
 */
export function constantSources(cx: Compiler): Array<{ s: Compiler['attrSources'][number]; key: string; layoutFold: boolean }> {
  if (!cx.attrSources.length) return [];
  const els = new Map<NodeDef, P5Element>([...cx.paints.map((x) => [x.node, x.el] as const), ...cx.tplEls]);
  const css = (cx.opts.styles ?? cx.opts.images?.styles ?? []).map((x) => x.css);
  const out: ReturnType<typeof constantSources> = [];
  for (const s of cx.attrSources) {
    const key = s.bindings.length && !s.noted ? constKey(cx, s.src, s.attr) : null;
    const target = els.get(s.node);
    // an image's own attributes: always; a class some selector names, or a style: when the dry run finds that the
    // layout's answers change (`collectConstants`)
    const img = target?.tagName === 'img' && !!cx.opts.images;
    const layoutFold = !img && !!cx.layout && !!target && (s.attr === 'data-sn-style' || (s.attr === 'data-sn-class' && s.bindings.some((b) => !!b.n && classNamed(css, b.n))));
    if (key && (img || layoutFold)) out.push({ s, key, layoutFold });
  }
  return out;
}

/** `kept`: on a kept template's walk (`decideFor`), which the dry run must not change: the entry is compiled the usual way instead */
export function collectConstants(cx: Compiler, kept = false) {
  /** the keys of constant classes and styles, which the dry run decides */
  const layoutKeys = new Set<string>();
  const put = (key: string, writes: ConstantWrite[], sites: PathRef[]) => {
    const was = cx.constants.get(key);
    if (was === null) return;
    if (was !== undefined && JSON.stringify(was) !== JSON.stringify(writes)) { cx.constants.set(key, null); return; }
    cx.constants.set(key, writes);
    for (const s of stateSites(cx, sites)) cx.constantSites.add(s);
  };
  for (const { s, key, layoutFold } of constantSources(cx)) {
    const before = new Set(cx.constants.keys());
    const deps = s.bindings.flatMap((b) => b.d ?? []);
    const rows = s.bindings.map((b) => cx.rowPaint.get(b));
    if (rows.every((r) => r !== undefined)) {
      for (const prefix of rows[0]!.keys()) {
        const writes = rows.map((r) => r!.get(prefix));
        if (writes.every((w) => w)) put(prefix + key, writes as ConstantWrite[], deps);
      }
    } else if (s.bindings.every((b) => cx.dropped.has(b) && cx.paintValue.has(b))) put(key, s.bindings.map((b) => cx.paintValue.get(b)!), deps);
    if (layoutFold) for (const k of cx.constants.keys()) if (!before.has(k)) layoutKeys.add(k);
  }
  for (const [k, v] of cx.constants) if (v === null) cx.constants.delete(k);
  const folds = [...layoutKeys].filter((k) => cx.constants.has(k));
  if (!folds.length) return;
  // the page is compiled again anyway (an image's attributes, a decided template, an unrolled loop): they go with it
  const clean = !cx.diagnostics.some(unclean);
  if (cx.constants.size > folds.length || cx.decided.size || (cx.unrolls.size && clean)) return;
  // else only when the dry run finds a difference (no copy: the page has no image or list for them to change)
  if (kept) { cx.needsMarkup = true; return; }
  if (cx.dry && dryRun(cx, new Map(folds.map((k) => [k, cx.constants.get(k)!])))) return;
  for (const k of folds) cx.constants.delete(k);
}

/**
 * A unit's part of `prerender`'s candidates, the same on every page that places it (`BuildUnit.evalCands`): the unit's
 * elements are the first of a page's `tplEls` (placed before its walk, in the unit's order), and of their bindings, in
 * their order, each a value candidate could be but for `fixed` (`k` 0: what `value` asks of a binding in a template,
 * but `fixed`, which reads the page's writes and resources) and each `if` (`k` 1: `decide`'s questions read the page).
 * Left out: a value candidate whose code fails at its first step (`failsFirst`: a definition's props, `$.$p<n>`, read
 * first: 2,229 of a sinter-mail page's 2,250), whose evaluation is FAIL without running it, and a value in a template
 * that is FAIL does nothing. Checked on each page against its `tplEls` (the same elements, the same order) and its codes;
 * null when it does not hold, and the page asks every binding as before (counted)
 */
type UnitCands = { size: number; nodes: NodeDef[]; els: P5Element[]; codes: Array<string | undefined>; list: Array<{ el: P5Element; b: Binding; k: 0 | 1 }> };
function unitCands(u: BuildUnit, tplEls: Map<NodeDef, P5Element>, fns: string[]): UnitCands | null {
  if (proc?.env.SN_UNIT_CANDS === '0') return null;
  const size = u.placedEls ?? 0;
  if (!size || tplEls.size < size) return null;
  let c = u.evalCands as UnitCands | undefined;
  if (c) {
    // (the page's first elements the unit's, its codes the unit's)
    let i = 0, k = 0, ok = c.size === size;
    for (const [node, el] of tplEls) {
      if (!ok || i === size) break;
      if (node !== c.nodes[i] || el !== c.els[i]) ok = false;
      else for (const b of node.b) if ((b.f === undefined ? undefined : fns[b.f]) !== c.codes[k++]) { ok = false; break; }
      i++;
    }
    if (ok) return c;
    unitFallback('a page whose unit\'s elements or codes are not the unit\'s (the evaluation\'s candidates asked again)');
    return null;
  }
  c = { size, nodes: [], els: [], codes: [], list: [] };
  let i = 0;
  for (const [node, el] of tplEls) {
    if (i++ === size) break;
    c.nodes.push(node);
    c.els.push(el);
    for (const b of node.b) {
      const code = b.f === undefined ? undefined : fns[b.f];
      c.codes.push(code);
      if (code === undefined) continue;
      if (b.k === 'if') { c.list.push({ el, b, k: 1 }); continue; }
      if (b.e) continue;
      // (`value`'s questions of a binding in a template, but `fixed`)
      if (!['text', 'attr', 'class', 'style', 'show'].includes(b.k) || (b.k === 'class' && !b.n) || (b.k === 'text' && el.childNodes.some(isElement)) || b.w?.length) continue;
      if (failsFirst(code)) continue;
      c.list.push({ el, b, k: 0 });
    }
  }
  u.evalCands = c;
  return c;
}
