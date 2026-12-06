// B1 (redesign-notes/stage5-b1.md): the second pass taken from the first pass's walk where it can be, its records of
// the walk's fields, and the state frozen for it.
import { attr, isElement, detach, setAttr, type P5Template, type P5Parent, type P5Element, type P5Node } from './dom.js';
import { instKey, prefoldsOutside, imagesInRows, prefoldRows, reminifyRows, respaceRows, inheritSlot, expandConstants, layoutAround, renderedHere, choiceKey, siteKey } from './second-pass.js';
import type { CompileOptions } from './types.js';
import { markLowPriority } from './finish.js';
import { touch, holdWhole } from './units.js';
import { templatesOf, type NodeDef, type PathRef } from '../ir.js';
import { finishChoices, defRootBindings } from './instances.js';
import { walkChildren } from './walk.js';
import type { ConstantWrite } from './first-paint.js';
import { componentFile } from './component-files.js';
import { proc } from './proc.js';
import type { DefaultTreeAdapterMap } from 'parse5';
import { renderOn } from './passes.js';
import { FW_IGNORED, fwReader, FW_READERS, snapTree, foldedNames, FW_OWN, FW_TAIL, FW_SPAN, FW_BASE, mergeText, outerFirst, collectApplied, applied, restoreTree, RENDER_STATS, LOOP_HEAD, FW_REFUSED, FW_CHANGES, KEPT_FROM, strs, type Compiler, type FwField, type FwAnchor, type Ctx, type FwSnap, type FromWalk, type RenderedRows, type ChoiceGroup } from './compile.js';

/** `fn()`'s calls while a recorded template is walked (`fwStart`), by function */
let FW_COUNTING: Map<number, number> | null = null;
/** the page's walk that records for B1 (`walkExpanded`), and the route's (`fromWalk`): `fn()` notes the page's sites */
let FW_WALKING: FromWalk | null = null;
/**
 * (read by `fn()` through these, not as imported bindings: a loader that turns the modules into CommonJS, jiti's, may
 * not keep an import of a `let` that its module assigns live across their import cycle; `test/compiler/module-state.test.ts`)
 */
export const fwCounting = () => FW_COUNTING;
export const fwWalking = () => FW_WALKING;
/** `f` with `fw` the walk that records (`walkExpanded`), as it was after */
export function whileWalking<T>(fw: FromWalk | null, f: () => T): T {
  const was = FW_WALKING;
  FW_WALKING = fw;
  try { return f(); } finally { FW_WALKING = was; }
}

/**
 * The tables of the compiler and of its page info, and its plain fields, as `fwMarks` reads them: their names, and
 * the objects (each walk's marks are a list of numbers and values in this order)
 */
export function fwFields(cx: Compiler): FwField[] {
  const fw = cx.fw!;
  if (fw.fields) return fw.fields;
  const out: FwField[] = [];
  // (the objects are not kept in it: a copy of the compiler, `copyState`, copies this list too)
  const take = (pre: string, o: Record<string, unknown>) => {
    const page = !!pre;
    for (const f of Object.keys(o)) {
      if (!pre && FW_IGNORED.has(f)) continue;
      const v = o[f];
      // (a field that is a table is one for good; a plain one, read as it is)
      if (Array.isArray(v)) out.push({ k: pre + f, page, f, t: 0 });
      else if (v instanceof Map || v instanceof Set) out.push({ k: pre + f, page, f, t: 1 });
      else if (v === null || (typeof v !== 'object' && typeof v !== 'function')) out.push({ k: pre + f, page, f, t: 2 });
    }
  };
  take('', cx as unknown as Record<string, unknown>);
  take('page.', cx.page as unknown as Record<string, unknown>);
  return (fw.fields = out);
}

/** each of `fwFields`: a table's size, a plain field's value (read by a function made once per list of fields) */
export function fwMarks(cx: Compiler): unknown[] {
  const fs = fwFields(cx);
  const fw = cx.fw!;
  if (!fw.read) { const key = fs.map((x) => `${x.t}${x.k}`).join(','); fw.read = FW_READERS.get(key) ?? fwReader(key, fs); }
  return fw.read(cx, cx.page);
}

/** the walk is at a page-level `<template>` (`walkChildren`): a branch or a loop is recorded, its markup as it is before its walk */
export function fwStart(cx: Compiler, el: P5Element, ctx: Ctx): FwAnchor | null {
  const kind: FwAnchor['kind'] | null = cx.choices.has(el) ? 'choice' : attr(el, 'data-sn-for') !== undefined ? 'for' : attr(el, 'data-sn-if') !== undefined ? 'if' : attr(el, 'data-sn-else') !== undefined ? 'else' : null;
  if (!kind) return null;
  const unused: string[] = [];
  for (const r of cx.page.resources.values()) if (!r.used) unused.push(r.name);
  const a: FwAnchor = {
    el, kind, elseIf: kind === 'if' && attr(el, 'data-sn-else') !== undefined, ctx, node: null, attrs: el.attrs.map((x) => ({ ...x })),
    snap: kind === 'for' ? null : snapTree(kind === 'choice' ? { nodeName: '#document-fragment', childNodes: [el] } as unknown as P5Parent : (el as P5Template).content), marks: fwMarks(cx),
    d0: cx.diagnostics.length, d1: 0, f0: cx.fns.length, uses: new Map(), added: new Map(), changed: [], used: unused, p0: cx.paints.length,
    al: [cx.page.aliases?.length ?? 0, 0], of: [], of0: cx.page.objectFields?.size ?? 0,
    ...(kind === 'choice' ? { tag: el.tagName } : {}),
  };
  FW_COUNTING = a.uses;
  return a;
}

/** `fwStart`'s template walked: what its walk added to each table (a list's range, a map's or a set's sizes), and what else it changed */
export function fwEnd(cx: Compiler, a: FwAnchor) {
  FW_COUNTING = null;
  a.d1 = cx.diagnostics.length;
  for (let i = a.p0; i < cx.paints.length; i++) if (cx.paints[i]!.el === a.el) { a.node = cx.paints[i]!.node; break; }
  const d = fwDelta(cx, a.marks);
  a.added = d.added;
  a.changed = d.changed;
  a.used = a.used.filter((n) => cx.page.resources.get(n)?.used);
  a.al[1] = cx.page.aliases?.length ?? 0;
  a.of = [...(cx.page.objectFields ?? [])].slice(a.of0);
  cx.fw!.anchors.push(a);
  cx.fw!.byEl.set(a.el, a);
}

/** what was added to each table since `m` (`fwMarks`): a list's range, a map's or a set's sizes; the plain fields changed */
export function fwDelta(cx: Compiler, m: unknown[]): { marks: unknown[]; added: Map<string, [number, number]>; changed: string[] } {
  const fs = fwFields(cx), added = new Map<string, [number, number]>(), changed: string[] = [];
  const me = cx as unknown as Record<string, unknown>, page = cx.page as unknown as Record<string, unknown>;
  for (let i = 0; i < fs.length; i++) {
    const x = fs[i]!, v = (x.page ? page : me)[x.f], v0 = m[i];
    const v1 = x.t === 0 ? (v as unknown[]).length : x.t === 1 ? (v as Set<unknown>).size : v;
    if (v1 === v0) continue;
    if (x.t < 2 && (v1 as number) > (v0 as number)) added.set(x.k, [v0 as number, v1 as number]);
    else changed.push(x.k);
  }
  return { marks: m, added, changed };
}

/**
 * B1: the entries by name that placing the unit added to the page's tables (a component's `uses`, `files`, `scripts`, a
 * namespace, ...), watched until the route takes them out (`fromWalk`): one the page reads after placing it, outside the
 * walks the route drops, is one it may need, which it did not add because the unit had (the route then keeps the page
 * from the walk). The tables' own methods, on the page's objects only.
 */
/**
 * B1 (§21): whether the page keeps some of the unit's definitions (`fromWalk`): a point of one, or a use of one, left
 * where the route keeps the page (not in rendered rows, not in a branch a decision drops). Then the unit is kept whole
 * as the page's own; else what placing it added is taken out (the second pass places none)
 */
export function fwKeepsUnit(cx: Compiler, ds: Array<{ a: FwAnchor; v: boolean; other: FwAnchor | null; rows?: RenderedRows }>, unit: NonNullable<FromWalk['unit']>, next: CompileOptions): boolean {
  const names = new Set((unit.items.get('defs') ?? []).filter((x): x is string => typeof x === 'string'));
  if (!names.size) return false;
  // (what the route takes out: rendered rows, the branch a decision drops)
  const skip = new Set<P5Element>();
  for (const d of ds) { const x = d.rows || !d.v ? d.a.el : d.other?.el; if (x) skip.add(x); }
  // (a branch's markup as it was before the walk compiled it, which the route walks again: its snapshot's)
  const was = new Map<P5Node, FwSnap[number]>();
  for (const d of ds) for (const x of d.other ? [d.a, d.other] : [d.a]) for (const e of x.snap ?? []) was.set(e.n, e);
  const todo: P5Node[] = [...cx.walk!.doc.childNodes as P5Node[]];
  while (todo.length) {
    const n = todo.pop()!;
    if (!isElement(n) || skip.has(n) || cx.renderedAt.has(n)) continue;
    // (and what the second pass's expansion takes out in what the page keeps: a loop it renders, a branch it drops)
    if (n.tagName === 'template') {
      const k = instKey(cx, n);
      const as = was.get(n)?.attrs ?? n.attrs, has = (a: string) => as.some((x) => x.name === a);
      if (k && ((has('data-sn-for') && next.rendered?.has(k)) || (has('data-sn-if') && next.decided?.get(k) === false))) continue;
    }
    const p = cx.points.get(n);
    if ((p !== undefined && names.has(p)) || names.has(n.tagName)) return true;
    todo.push(...(was.get(n)?.kids ?? n.childNodes as P5Node[]));
    const t = (n as P5Template).content;
    if (t) todo.push(...(was.get(n)?.content ?? was.get(t as unknown as P5Node)?.kids ?? t.childNodes as P5Node[]));
  }
  return false;
}

export function fwWatchUnit(cx: Compiler) {
  const fw = cx.fw!, u = fw.unit!, own = cx.placedUnit?.own;
  for (const [k] of u.added) {
    const o = fwField(cx, k) as Map<unknown, unknown> | Set<unknown>;
    if (!(o instanceof Map || o instanceof Set) || own?.has(o)) continue;
    const names = new Set(u.items.get(k)!.filter((x) => typeof x === 'string'));
    if (!names.size) continue;
    const watch = (m: string) => {
      const f = (o as unknown as Record<string, (...a: unknown[]) => unknown>)[m]!;
      Object.defineProperty(o, m, { configurable: true, writable: true, value(this: unknown, ...a: unknown[]) { if (!FW_COUNTING && names.has(a[0] as string)) (fw.unitRead ??= new Set()).add(`${k} ${String(a[0])}`); return f.apply(this, a); } });
    };
    for (const m of o instanceof Map ? ['get', 'has', 'set', 'delete'] : ['has', 'add', 'delete']) watch(m);
    (fw.watched ??= []).push(o);
  }
}

/** `fwFields`' sizes and values now, by name, its list made afresh (before the walk: placing a unit makes fields of the page info) */
export function fwSizes(cx: Compiler): Map<string, unknown> {
  const out = new Map<string, unknown>();
  const take = (pre: string, o: Record<string, unknown>) => {
    for (const f of Object.keys(o)) {
      if (!pre && FW_IGNORED.has(f)) continue;
      const v = o[f];
      if (Array.isArray(v)) out.set(pre + f, v.length);
      else if (v instanceof Map || v instanceof Set) out.set(pre + f, v.size);
      else if (v === null || (typeof v !== 'object' && typeof v !== 'function')) out.set(pre + f, v);
    }
  };
  take('', cx as unknown as Record<string, unknown>);
  take('page.', cx.page as unknown as Record<string, unknown>);
  return out;
}

/** what was added to each table since `fwSizes` gave `m` (a table made since: all of it), and the plain fields changed */
export function fwSince(cx: Compiler, m: Map<string, unknown>): { added: Map<string, [number, number]>; items: Map<string, unknown[]>; changed: string[] } {
  const added = new Map<string, [number, number]>(), items = new Map<string, unknown[]>(), changed: string[] = [];
  for (const [k, v1] of fwSizes(cx)) {
    const o = fwField(cx, k), table = Array.isArray(o) || o instanceof Map || o instanceof Set;
    const v0 = m.has(k) ? m.get(k) : table ? 0 : undefined;
    if (v1 === v0) continue;
    if (table && typeof v0 === 'number' && (v1 as number) > v0) {
      added.set(k, [v0, v1 as number]);
      items.set(k, Array.isArray(o) ? o.slice(v0) : [...(o as Map<unknown, unknown> | Set<unknown>).keys()].slice(v0));
    } else changed.push(k);
  }
  return { added, items, changed };
}

/** a table of the compiler (`k`), or of its page info (`page.k`) */
export function fwField(cx: Compiler, k: string): unknown {
  return k.startsWith('page.') ? (cx.page as unknown as Record<string, unknown>)[k.slice(5)] : (cx as unknown as Record<string, unknown>)[k];
}

/**
 * B1: this first pass, walked and evaluated without writing (`decideOnly`), made into what the second pass would
 * have walked (`next`: its options): each decided page-level branch replaced by the markup of the branch it keeps,
 * restored to what it was before this walk compiled it as a template and walked again as the page's, in the place
 * and the scope it was in; what the walks of the templates it drops added to the compiler's tables taken out; the
 * page's ids numbered again in document order. Then `finishPage` goes on as the second pass's would. Null when it is
 * done; else why not, and whether the compiler is spent (it changed already: the second pass is compiled after all).
 */
export function fromWalk(cx: Compiler, next: CompileOptions, dry = false): { why: string; spent: boolean } | null {
  const was = FW_WALKING, spliced = RENDER_STATS.spliced;
  try {
    const r = fromWalkIn(cx, next, dry);
    // (rows it spliced before it gave up: the second pass splices them, and counts them, again)
    if (r?.spent) RENDER_STATS.spliced = spliced;
    return r;
  } finally { FW_WALKING = was; }
}

/** whether the constants hold a class or a style of the rows of the loop or choice keyed `rk` (theirs start `<rk>#`) */
function restyles(consts: CompileOptions['constants'], rk: string): boolean {
  for (const k of consts?.keys() ?? []) if (k.startsWith(`${rk}#`) && (k.endsWith('|data-sn-class') || k.endsWith('|data-sn-style'))) return true;
  return false;
}

/** `fromWalk` itself (its walks note the page's sites, `FW_WALKING`) */
export function fromWalkIn(cx: Compiler, next: CompileOptions, dry: boolean): { why: string; spent: boolean } | null {
  const fw = cx.fw;
  const no = (why: string, spent = false) => ({ why, spent });
  if (!fw) return no('not recorded');
  // (the unit's entries, no longer watched: the page's walk is over)
  if (!dry) for (const o of fw.watched?.splice(0) ?? []) for (const m of ['get', 'has', 'set', 'delete', 'add']) delete (o as unknown as Record<string, unknown>)[m];
  // (constants the second pass writes before the layout and the images read the page: those of rendered rows, which
  // the route takes where it splices them, `prefoldRows`, `reminifyRows`; one elsewhere refuses it, `prefoldsOutside`)
  const prefolded = new Set<string>(), splicedRows = new Set<P5Node>();
  if (next.overLimit?.size) return no('over the expansion limit');
  // a loop unrolled outside rows is one the first pass rendered (one in a row goes with its row)
  for (const k of next.unrolled?.keys() ?? []) if (!k.includes('#') && !next.rendered?.has(k)) return no(renderOn() ? 'a loop unrolled, not rendered' : 'a loop unrolled, rendering off (SN_RENDER=0)');
  // the minifier and the image pipeline go over rendered rows in the second pass, before its walk; the layout reads them
  const sheets = (typeof cx.opts.minify === 'object' ? cx.opts.minify.styles : undefined) ?? cx.opts.styles;
  const minLayout = !!cx.opts.minify && !!sheets;
  const decided = next.decided ?? new Map<string, boolean>();
  // the branches decided at the page's level, and the `data-sn-else` after each
  type D = { a: FwAnchor; v: boolean; other: FwAnchor | null; at: number; stay?: boolean; rows?: RenderedRows; rk?: string; group?: FwAnchor[]; pick?: P5Element; left?: P5Element[] };
  const ds: D[] = [];
  const index = new Map(cx.roots.map((n, i) => [n, i]));
  const real = (c: P5Node) => isElement(c) || (c.nodeName === '#text' && (c as DefaultTreeAdapterMap['textNode']).value.trim() !== '');
  const IMG = /^(img|picture|source|video)$/;
  // (an `if` the build did not decide whose template holds one it decided, at any depth: the second pass decides that
  // one in the template, which stays, §25)
  const holds = (x: FwAnchor | null): boolean => {
    if (!x?.node) return false;
    const seen = new Set<number>(), todo = x.node.b.flatMap(templatesOf);
    while (todo.length) {
      const t = todo.pop()!;
      if (seen.has(t) || !cx.templates[t]) continue;
      seen.add(t);
      for (const n of cx.templates[t]!.nodes) {
        if (n.b.some((y) => y.k === 'if')) { const el = cx.tplEls.get(n), k = el && instKey(cx, el); if (k && decided.has(k)) return true; }
        for (const y of n.b) todo.push(...templatesOf(y));
      }
    }
    return false;
  };
  /** the `data-sn-else` recorded right after `a`'s template, or null */
  const elseOf = (a: FwAnchor): FwAnchor | null => {
    const kids = (a.el.parentNode as P5Parent | null)?.childNodes ?? [];
    let j = kids.indexOf(a.el as never) + 1;
    if (j <= 0) return null;
    while (j < kids.length && !real(kids[j]!)) j++;
    const o = j < kids.length && isElement(kids[j]!) ? fw.byEl.get(kids[j] as P5Element) ?? null : null;
    return o && o.kind === 'else' ? o : null;
  };
  /** the parents of the `if`s decided in the templates among `ns`, at any depth (a template's content: the content) */
  const decidedParents = (ns: P5Node[]): P5Node[] => {
    const out: P5Node[] = [];
    const visit = (p: P5Parent) => {
      for (const c of p.childNodes as P5Node[]) {
        if (!isElement(c)) continue;
        if (c.tagName === 'template') {
          const k = attr(c, 'data-sn-if') !== undefined ? instKey(cx, c) : null;
          if (k && decided.has(k)) out.push(c.parentNode as P5Node);
          visit((c as P5Template).content);
        } else visit(c);
      }
    };
    visit({ nodeName: '#document-fragment', childNodes: ns } as unknown as P5Parent);
    return out;
  };
  /** an element the walk took a class, a style or a display off (as `respaceRows` asks it) */
  const rootIds = new Map(cx.roots.flatMap((n) => (n.id !== undefined ? [[n.id, n] as const] : [])));
  const boundEl = (e: P5Element) => { const a = attr(e, 'data-sn'); return a !== undefined && (!/^\d+$/.test(a) || !!rootIds.get(+a)?.b.some((b) => b.k !== 'on' && b.k !== 'model' && b.k !== 'text')); };
  /** why the `if`s decided in a template that stays may change what the layout, the minifier or the images read there */
  const stayLayout = (snap: FwSnap): string | null => {
    for (const e of snap) {
      const t = e.n as P5Element;
      if (!isElement(t) || t.tagName !== 'template' || !e.attrs?.some((a) => a.name === 'data-sn-if')) continue;
      const k = instKey(cx, t);
      if (!k || !decided.has(k)) continue;
      const kept = e.content ?? [];
      if (cx.opts.images && imgs(kept)) return 'an image in a branch decided in a template';
      // (the minifier's: its parent minified again once the branch is in place, below; one at the template's top is
      // judged by the box the template is in, which is not walked again)
      if (minLayout && fw.minified && !isElement(t.parentNode as P5Node)) return 'a layout: white space beside a branch decided at a template\'s top';
      if (cx.layout) { const why = layoutAround(cx, t, { nodes: kept }); if (why) return `a layout: a branch decided in a template, ${why}`; }
    }
    return null;
  };
  const imgs = (ns: P5Node[]): boolean => ns.some((n) => isElement(n) && (IMG.test(n.tagName) || imgs(n.childNodes as P5Node[]) || (n.tagName === 'template' && imgs((n as P5Template).content.childNodes as P5Node[]))));
  for (const a of fw.anchors) {
    // a page-level `<sn-component use>` the evaluation decided (§22): its candidates, each walked as a recursion point,
    // the first's node among the roots; the case it renders, rendered rows spliced in their place (as the second pass's
    // expansion splices them), or nothing
    if (a.kind === 'choice') {
      const ch = cx.choices.get(a.el)!;
      if (!ch.first) continue;
      const group = fw.anchors.filter((x) => x.kind === 'choice' && cx.choices.get(x.el)?.group === ch.group);
      const keys = group.map((x) => choiceKey(cx, x.el, cx.choices.get(x.el)!.name));
      const vs = keys.map((k) => (k ? decided.get(k) : undefined));
      if (vs.every((v) => v === undefined)) continue;
      // (some decided away, the others left to the browser: those walked again as a choice of their own, §22)
      const left = group.filter((_, n) => vs[n] === undefined).map((x) => x.el);
      if (left.length && vs.includes(true)) return no('a choice partly decided');
      const node = a.node ?? ch.group.node, at = node ? index.get(node) : undefined, r = a.added.get('roots');
      if (at === undefined || !r || r[0] !== at || r[1] !== at + 1 || group.slice(1).some((x) => x.added.has('roots'))) return no('a choice not among the roots');
      const k = vs.indexOf(true), pick = k >= 0 ? group[k]!.el : undefined, rows = k >= 0 ? next.rendered?.get(keys[k]!) : undefined;
      if (pick && rows) {
        const here = renderedHere(cx, pick, rows);
        if (here) return no(`a choice's case rendered ${here}`);
        if (rows.idAttrs.length) return no('ids in rendered rows');
        if (cx.layout) { const why = layoutAround(cx, a.el, rows); if (why) return no(`rendered rows and a layout: ${why}`); }
      }
      ds.push({ a, v: !!pick || left.length > 0, other: null, at, ...(rows ? { rows, rk: keys[k]! } : {}), group, ...(pick ? { pick } : {}), ...(left.length ? { left } : {}) });
      continue;
    }
    if (a.kind === 'for' && a.node) {
      // a loop the first pass rendered: its rows in its place, as the second pass splices them
      const key = instKey(cx, a.el), rows = key && next.unrolled?.has(key) ? next.rendered?.get(key) : undefined;
      if (!rows) continue;
      const at = index.get(a.node), r = a.added.get('roots');
      if (at === undefined || !r || r[0] !== at) return no('a loop not among the roots');
      if (renderedHere(cx, a.el, rows)) return no(`rendered rows ${renderedHere(cx, a.el, rows)}`);
      if (rows.idAttrs.length) return no('ids in rendered rows');
      // (the minifier's layout: the white space beside them as the minifier leaves it beside rows, `respaceRows`; the
      // page's own layout, which the images, the space of late rows and the dry run of constants read: not yet)
      if (cx.layout) { const why = layoutAround(cx, a.el, rows); if (why) return no(`rendered rows and a layout: ${why}`); }
      // (an image in them: through the image pipeline where they are spliced, `imagesInRows`)
      ds.push({ a, v: true, other: null, at, rows, rk: key! });
      continue;
    }
    if (a.kind !== 'if' || !a.node) continue;
    const key = instKey(cx, a.el), dv = key ? decided.get(key) : undefined;
    // (one the build did not decide, an `if` it decided in its template or its else's: the two walked again in place,
    // templates still, as the second pass's expansion decides that one in them, §25)
    const stay = dv === undefined && !a.elseIf && (holds(a) || holds(elseOf(a)));
    if (dv === undefined && !stay) continue;
    const v = dv ?? true;
    if (a.elseIf) return no('an else-if decided');
    const kids = (a.el.parentNode as P5Parent | null)?.childNodes ?? [];
    const i = kids.indexOf(a.el as never);
    if (i < 0) return no('a branch moved');
    let j = i + 1;
    while (j < kids.length && !real(kids[j]!)) j++;
    const o = j < kids.length && isElement(kids[j]!) ? fw.byEl.get(kids[j] as P5Element) ?? null : null;
    const other = o && o.kind === 'else' ? o : null;
    if (other?.elseIf) return no('an else-if after a decided branch');
    const at = index.get(a.node);
    if (at === undefined) return no('a branch not among the roots');
    // (the roots its walk added: its own node first, and what a fill walked as the page's there added; its else's after)
    const r = a.added.get('roots'), ro = other?.added.get('roots');
    if (!r || r[0] !== at) return no('a branch not among the roots');
    if (other && (!other.node || !ro || ro[0] !== r[1] || index.get(other.node) !== r[1])) return no('an else not after its branch');
    ds.push({ a, v, other, at, ...(stay ? { stay } : {}) });
  }
  if (!ds.length) return no('nothing decided at the page\'s level');
  const all = ds.flatMap((d) => d.group ?? (d.other ? [d.a, d.other] : [d.a]));
  // what the walk of a decided branch did that the second pass would not have done, and cannot be taken out
  for (const x of all) {
    // (its diagnostics: taken out with its walk, the new walk's put where they were, below; a rendered loop's, which the
    // rows' splice does not report again, refused)
    if (x.d1 > x.d0 && x.kind === 'for') return no('diagnostics in a rendered loop');
    if (x.d1 > x.d0 && proc?.env.SN_FROM_WALK_DIAGS === '0') return no('diagnostics in a decided branch');
    for (const k of x.changed) if (!FW_CHANGES.has(k)) return no(`a decided branch changes \`${k}\``);
    // (actions: numbered by position, walked again in their range where the block adds as many again, below)
    for (const k of x.added.keys()) if (FW_REFUSED.has(k) && k !== 'actions') return no(`a decided branch adds to \`${k}\``);
    // (a choice's candidate: its markup walked again only where its case is expanded in place)
    if (!x.snap || (x.kind === 'choice' && !ds.some((d) => (d.pick === x.el && !d.rows) || d.left?.includes(x.el)))) continue;
    // (a template that stays, walked again: only the `if`s decided in it change its markup, each its branch's in place
    // of its template, which the layout, the minifier and the images read as they read rows spliced there, §25)
    if (ds.some((d) => d.stay && (d.a === x || d.other === x))) { const why = stayLayout(x.snap); if (why) return no(why); continue; }
    if (cx.layout && x.snap.some((e) => isElement(e.n))) return no('a layout');
    if (cx.opts.images && x.snap.some((e) => isElement(e.n) && IMG.test((e.n as P5Element).tagName))) return no('an image in a decided branch');
  }
  // a unit placed before the walk: what placing it added, taken out as a dropped walk's (the second pass places none,
  // its points rendered), where it is still there as it was added and is no table numbered by position
  const unit = fw.unit;
  // (§21: where the page keeps some of the unit's definitions, a point or a use of one left where the page stays: the
  // unit kept whole, as the page's own, every object of it held to be given back, `holdWhole`; its definitions each
  // one the page still reaches, below. A unit that does not list its objects: as before)
  const keepUnit = !!unit && !!cx.placedUnit && fwKeepsUnit(cx, ds, unit, next);
  if (keepUnit && !cx.placedUnit!.objects) return no('a unit\'s definition the page keeps');
  if (unit && !keepUnit && fw.unitRead?.size) return no(`the page reads the unit's \`${[...fw.unitRead][0]!.replace(' ', '` entry `')}\``);
  if (unit && !keepUnit) {
    for (const k of unit.changed) if (k !== 'earlyDefs') return no(`placing a unit changes \`${k}\``);
    for (const [k, [a]] of unit.added) {
      if (FW_REFUSED.has(k) || FW_OWN.has(k)) return no(`placing a unit adds to \`${k}\``);
      const o = fwField(cx, k), was = unit.items.get(k)!;
      if (Array.isArray(o) ? was.some((x, i) => o[a + i] !== x) : !was.every((x) => (o as Map<unknown, unknown> | Set<unknown>).has(x))) return no(`a unit's entries of \`${k}\` changed`);
    }
  }
  // the functions the walks of the decided branches compiled: theirs no longer; one they made first and something else
  // calls too would keep the site of the branch's call (the unit's likewise: the second pass compiles none of them)
  const uses = cx.fnUses.slice();
  for (const x of all) for (const [i, n] of x.uses) uses[i]! -= n;
  // (a choice's own function, which the walk's last steps made for its group, `finishChoices`: its node goes too)
  for (const d of ds) { const f = d.group ? cx.choices.get(d.a.el)?.group.node?.b[0]?.f : undefined; if (f !== undefined) uses[f]! -= 1; }
  if (unit && !keepUnit) for (let i = 0; i < unit.f1; i++) uses[i]! -= unit.fnUses[i] ?? 0;
  // (where the page calls it too: the function the page's, at the page's site, below; known after the route's walks)
  const shared = new Set<number>();
  for (const x of all) for (const i of x.uses.keys()) if (i >= x.f0 && uses[i]! > 0) shared.add(i);
  if (unit && !keepUnit) for (let i = 0; i < unit.f1; i++) if (uses[i]! > 0) shared.add(i);
  // (one the page called outside its walk, after it: where is not recorded)
  for (const i of shared) if (!fw.pageAt?.has(i)) return no('code a decided branch compiled first is compiled elsewhere too');
  // (`dry`: whether it may be taken, nothing changed: a kept template's entry asks before it copies the kept walk)
  if (dry) return null;

  // ---- from here on the compiler is the second pass's
  fw.routing = true;
  // (the templates the first walk made: the route's walks make the second pass's, which it keeps as it makes them)
  const t0 = cx.templates.length;
  FW_WALKING = fw;
  // (a unit placed: what of it the steps below and `finishPage` write into outside its templates, held to be given
  // back, `touch`: the resources', syncs' and actions' records, the page's resource infos; its templates are refused below
  // where the page keeps one, and emptied, held, where it does not)
  if (keepUnit) holdWhole(cx);
  if (cx.placedUnit) {
    for (const x of [...cx.resources, ...cx.syncs, ...cx.actions, ...cx.page.resources.values()]) touch(cx, x);
    for (const n of cx.roots) { touch(cx, n); touch(cx, n.b); for (const b of n.b) touch(cx, b); }
  }
  (cx as { opts: CompileOptions }).opts = next;
  cx.keepsAttrs = false;
  cx.dry = null;
  for (const m of [cx.decided, cx.undecided, cx.unrolls, cx.foldReads, cx.overLimit, cx.constants, cx.constantSites, cx.rowPaint, cx.foldWhy, cx.painted, cx.tplPainted, cx.paintValue, cx.textFolded, cx.rendered, cx.unrendered]) m.clear();
  cx.foldedFields.length = 0;
  cx.attrSources.length = 0;
  cx.diagnostics.length = cx.walked;
  // (`twin`, which a dropped walk may have set: as the walks kept set it; the route's walks set it again)
  if (all.some((x) => x.changed.includes('twin'))) cx.twin = (fw.twins ?? []).some((u) => u === null || !all.some((x) => x.uses === u));
  for (let i = 0; i < uses.length; i++) {
    if (uses[i] === cx.fnUses[i]) continue;
    cx.fnUses[i] = uses[i]!;
    if (uses[i] === 0) { const code = cx.fns[i]!; if (cx.fnIndex.get(code) === i) cx.fnIndex.delete(code); cx.fns[i] = '0'; }
  }
  const checks = [cx.checkFrames.length, cx.checkExprs.length, cx.checkResources.length];
  const fs = fwFields(cx);
  // the maps and sets the decided walks added to: the keys they added, by position (one pass over each)
  const keysOf = new Map<string, Map<FwAnchor, unknown[]>>();
  for (const x of all) for (const [k] of x.added) {
    const o = fwField(cx, k);
    if (!(o instanceof Map || o instanceof Set) || keysOf.has(k)) continue;
    const ranges = all.flatMap((y) => { const r = y.added.get(k); return r ? [{ y, r }] : []; }).sort((p, q) => p.r[0] - q.r[0]);
    const got = new Map<FwAnchor, unknown[]>();
    let n = 0, at = 0;
    for (const key of o.keys()) {
      while (at < ranges.length && n >= ranges[at]!.r[1]) at++;
      if (at >= ranges.length) break;
      const { y, r } = ranges[at]!;
      if (n >= r[0]) { let l = got.get(y); if (!l) got.set(y, (l = [])); l.push(key); }
      n++;
    }
    keysOf.set(k, got);
  }
  // (the unit's keys out of the maps and sets now, before the walks below add what they compile and render)
  if (unit && !keepUnit) for (const [k] of unit.added) {
    const o = fwField(cx, k);
    if (o instanceof Map || o instanceof Set) { touch(cx, o); for (const x of unit.items.get(k)!) o.delete(x); }
  }
  const resources = new Set<string>();
  // (the definitions the dropped walks compiled: their templates are nothing's once the walks below do not use them)
  const dropped = new Map<string, number | undefined>();
  // each block: the roots it replaces (at `at`, `n` of them), and the nodes its walk made, numbered in a range of their
  // own (from `base`): all are put in place at the end, and every index of a root renumbered once
  const blocks: Array<{ at: number; n: number; nodes: NodeDef[]; base: number }> = [];
  // (the choices and the definitions' roots the walks below add, which the walk's last steps finish: `walkPage`)
  const newGroups: ChoiceGroup[] = [], newRoots: Array<[P5Element, { rt: string; node?: NodeDef }]> = [];
  // the last first: the positions the earlier ones recorded in the lists stay as they were
  ds.sort((x, y) => y.at - x.at);
  // (the resources a dropped walk read first: unread, before any block is walked again, which reads them again)
  for (const x of all) for (const n of x.used) { const r = cx.page.resources.get(n); if (r) { touch(cx, r); r.used = false; resources.add(n); } }
  // what the dropped walks added to the maps and sets: their keys out, before any block is walked again or spliced, which
  // may add one of them again (a component's file that a dropped candidate's walk added first, and rows a later block
  // renders add too)
  // (the helpers and namespace members the page's code calls: kept, the page's output lists those its live code calls,
  // and a walk again may take a prop's code its first walk compiled, without compiling it again)
  for (const x of all) for (const [k] of x.added) {
    if (FW_OWN.has(k) || k === 'page.usedNs' || k === 'page.usedHelpers') continue;
    const o = fwField(cx, k);
    if (o instanceof Map || o instanceof Set) for (const key of keysOf.get(k)?.get(x) ?? []) { if (k === 'defs') dropped.set(key as string, cx.defs.get(key as string)?.tid); o.delete(key); }
  }
  for (const [bi, d] of ds.entries()) {
    const xs = d.group ?? (d.other ? [d.a, d.other] : [d.a]);
    // what the walks of the branch and its else added to the tables: taken out (the walk below adds what it compiles)
    // (its walks' diagnostics, out: the second pass reports what its walk of the block reports, there, in document order)
    const dAt = Math.min(...xs.map((x) => x.d0));
    for (const x of [...xs].sort((p, q) => q.d0 - p.d0)) if (x.d1 > x.d0) { cx.diagnostics.splice(x.d0, x.d1 - x.d0); cx.walked -= x.d1 - x.d0; }
    const dLen = cx.diagnostics.length;
    // (the actions its walks added, one range: it and those after it set aside, the walk below adding the block's in
    // its place, numbered as they were, the others put back after them; the blocks go last first, so those before stay)
    const acts = xs.flatMap((x) => { const r = x.added.get('actions'); return r ? [r] : []; });
    const A0 = acts.length ? Math.min(...acts.map((r) => r[0])) : 0, want = acts.reduce((n, r) => n + r[1] - r[0], 0);
    if (acts.length && Math.max(...acts.map((r) => r[1])) - A0 !== want) return no('a block\'s actions apart', true);
    if (acts.length && cx.placedUnit) touch(cx, cx.actions);
    const held = acts.length ? cx.actions.splice(A0) : null;
    // (the page info's aliases and object fields its walks added: out; what the walk below adds goes where they were)
    const al = cx.page.aliases, alAt = Math.min(...xs.map((x) => x.al[0]));
    if (al) { touch(cx, al); for (const x of [...xs].sort((p, q) => q.al[0] - p.al[0])) al.splice(x.al[0], x.al[1] - x.al[0]); }
    if (cx.page.objectFields) { touch(cx, cx.page.objectFields); for (const x of xs) for (const k of x.of) cx.page.objectFields.delete(k); }
    // (a list's range; a map's or a set's keys went before the first block, above)
    for (const x of [...xs].reverse()) for (const [k, add] of x.added) {
      if (FW_OWN.has(k) || k === 'actions') continue;
      const o = fwField(cx, k);
      if (Array.isArray(o)) { const [s0, s1] = add as [number, number]; o.splice(s0, s1 - s0); }
    }
    let placed: P5Node[];
    // (a choice's: the candidate it renders, where its rows go, as the second pass's expansion has it)
    const c = d.pick ?? d.a.el;
    // (where it goes: a choice's first candidate is in place, the others out of the page)
    const P = d.a.el.parentNode as P5Parent;
    if (d.rows) {
      // the rows, with what compiling them would have done that the page keeps (`expandConstants`' splice)
      const done = d.rows;
      cx.foldedText.push(...done.folded);
      for (const f of done.files) cx.files.add(f);
      for (const n of done.reads) cx.renderedReads.add(n);
      cx.renderedEmpty.push(...done.empty);
      cx.renderedShown.push(...done.shown);
      cx.renderedLate.push(...done.late);
      for (const n of done.rootStyled) cx.rootStyled.add(n);
      for (const x of done.uses) {
        if (cx.uses.has(x.name)) continue;
        const f = componentFile(cx, x.name);
        if (f && f.css === undefined && x.css !== undefined) { f.css = x.css; f.rawCss = x.rawCss; }
        cx.uses.set(x.name, []);
      }
      const value = cx.snSource.get(c) ?? '', m = LOOP_HEAD.exec(value), off = m ? m[0].length : 0;
      const first = done.nodes.find(isElement);
      for (const n of done.nodes) if (isElement(n)) cx.renderedAt.set(n, n === first ? { tpl: c, list: value.slice(off), offset: off, rows: done } : null);
      RENDER_STATS.spliced++;
      placed = done.nodes;
    } else {
      for (const x of xs) if (x.snap) restoreTree(x.snap);
      // (templates that stay: as they were before their walk, which took their attributes off)
      if (d.stay) for (const x of xs) x.el.attrs = x.attrs.map((y) => ({ ...y }));
      // (a choice's: the case it renders, the candidate as it was, expanded in place by the second pass's expansion below)
      for (const x of d.group ?? []) if (x.tag) x.el.tagName = x.el.nodeName = x.tag;
      const kept = d.group || d.stay ? null : d.v ? d.a : d.other;
      // (templates that stay: themselves, and what is between them, in their place)
      const sib = P.childNodes as P5Node[];
      const nodes = d.stay ? sib.slice(sib.indexOf(d.a.el), sib.indexOf(d.other?.el ?? d.a.el) + 1)
        : kept ? [...(kept.el as P5Template).content.childNodes] as P5Node[] : d.pick ? [d.pick] : d.left ? [...d.left] : [];
      // (the candidates left: a choice of their own, as the second pass's walk meets them)
      if (d.left) { const g: ChoiceGroup = { node: null, cases: [], pick: null, warn: '', site: null }; for (const el of d.left) cx.choices.set(el, { ...cx.choices.get(el)!, group: g }); }
      if (kept) (kept.el as P5Template).content.childNodes = [];
      // the branches decided in it, as the second pass's expansion decides them
      const box = { nodeName: '#document-fragment', childNodes: nodes } as unknown as P5Parent;
      // (a template that stays: the parents of the `if`s decided in it, whose white space the minifier judges again)
      const around = d.stay && minLayout && fw.minified ? decidedParents(nodes) : [];
      if (around.some((e) => !isElement(e))) return no('a layout: white space beside a branch decided at a template\'s top', true);
      if (around.length) for (let e: P5Node | null = P as P5Node; e && isElement(e); e = (e as P5Element).parentNode as P5Node | null) if (boundEl(e as P5Element)) return no('a layout: white space beside a branch decided in a template, a bound element around it', true);
      for (const n of nodes) (n as { parentNode: P5Parent }).parentNode = box;
      const got = collectApplied(() => expandConstants(cx, box, '', false));
      if (around.length) reminifyRows(cx, [...new Set(around)]);
      // (a choice's case expanded in place: as an instance, whose own decisions the expansion applies with its key)
      // (an `if` decided in a template that stays, which the second pass decides there too)
      for (const k of got) { applied(k); if (k !== 'if:page' && k !== 'if:template' && k !== 'loop rendered' && !(d.pick && (k === 'choice inlined:page' || k.endsWith(':instance')))) return no(`${k} in a decided branch`, true); }
      placed = box.childNodes as P5Node[];
      // (a choice's case expanded in place: the image pipeline goes over its markup in the second pass, before its walk)
      if (d.pick && cx.opts.images && imgs(placed)) return no('an image in a choice\'s case expanded in place', true);
      if (d.pick && cx.layout && placed.some(isElement)) return no('a layout', true);
    }
    const kids = P.childNodes as P5Node[];
    // (a choice's candidates: side by side, from the first)
    const at = d.group ? d.group.map((x) => kids.indexOf(x.el as never)) : null;
    // (the first walked as a recursion point, in place; the others out of the page, `remove`)
    if (at && (at[0]! < 0 || at.some((x, n) => x >= 0 && x !== at[0]! + n))) return no('a choice\'s candidates moved', true);
    const i = at ? at[0]! : kids.indexOf(c), j = at ? Math.max(...at) : d.other ? kids.indexOf(d.other.el) : i;
    for (const n of placed) {
      (n as { parentNode: P5Parent }).parentNode = P;
      for (const map of [cx.fillOf, cx.defaultOf, cx.childrenOf]) if (isElement(n) && map.has(c) && !map.has(n)) map.set(n, map.get(c)!);
    }
    inheritSlot(cx, c, placed);
    const start = cx.scopeStart.get(c);
    if (start) for (const n of placed) if (isElement(n)) cx.scopeStart.set(n, outerFirst(start, cx.scopeStart.get(n)));
    const after = kids[j + 1] ?? null;
    kids.splice(i, j - i + 1, ...(placed as never[]));
    if (!d.rows && !d.group && !d.stay) cx.foldedText.push(cx.snSource.get(c) ?? '', cx.emptyOf.get(c)?.list ?? '');
    // (constant classes or styles in the rows, which the renderer painted: their insides as the second pass's minifier,
    // which runs after its `prefold`, leaves them)
    if (d.rows && minLayout && fw.minified && d.rk && restyles(next.constants, d.rk)) reminifyRows(cx, placed, d.rows.shown);
    if (d.rows && minLayout && fw.minified && !respaceRows(cx, P, placed, d.rows.shown)) return no('rendered rows and a layout: a bound element around them', true);
    mergeText(P);
    // the second pass's steps over the rows before its walk: the constants written into them, then the images
    if (d.rows) for (const n of placed) splicedRows.add(n);
    if (d.rows && next.constants?.size) prefoldRows(cx, placed, next.constants as Map<string, ConstantWrite[]>, prefolded);
    if (d.rows && cx.opts.images && imgs(placed)) { const why = imagesInRows(cx, placed, d.rows); if (why) return no(`an image in rendered rows: ${why}`, true); }
    // (an image the branch's expansion made, which its markup as recorded did not hold: a choice or a loop over constants
    // in it, a markdown document's; the second pass's image pipeline reads it, and the route runs that only over rows)
    if (!d.rows && !d.stay && cx.opts.images && imgs(placed)) return no('an image in a decided branch', true);
    // the range the branch's markup is in now (a text that met another is in that one; the parent's other texts may
    // meet too, where what the first walk took out stood)
    // (an embedded resource's element that stood right before the template: before what took its place)
    for (const g of fw.gone ?? []) if (g.parent === P && (g.next === c || g.next === d.other?.el || d.group?.some((x) => x.el === g.next))) g.next = placed.find((n) => kids.includes(n as never)) ?? (after && kids.includes(after) ? after : null);
    const here = new Set(placed);
    let from = -1, to = -1;
    for (let k = 0; k < kids.length; k++) if (here.has(kids[k]!)) { if (from < 0) from = k; to = k + 1; }
    if (from < 0) from = to = 0;
    const lens = fwMarks(cx), al0 = cx.page.aliases?.length ?? 0;
    // (a list whose length starts at the block's base: what the walk reads of it is its length, and it pushes)
    const base = FW_BASE + bi * FW_SPAN, made: NodeDef[] = [];
    const list = { push: (...n: NodeDef[]) => made.push(...n), get length() { return base + made.length; } } as unknown as NodeDef[];
    if (to > from) walkChildren(cx, P, { ...d.a.ctx, list }, { from, to });
    // what the walk's last steps (`walkPage`) finish of what this walk added: its choices, its definitions' root
    // bindings, below; what else they finish (sources, write-through targets, tree fills, aliases), refused
    const tail = fwDelta(cx, lens).added;
    for (const k of FW_TAIL) if (tail.has(k)) return no(`a block walked again adds to \`${k}\` (the walk's last steps)`, true);
    // (the page info's aliases, made when first needed: where its first walks added theirs)
    if ((cx.page.aliases?.length ?? 0) > al0 && alAt < al0) { const tail = cx.page.aliases!.splice(al0); cx.page.aliases!.splice(alAt, 0, ...tail); }
    const cg = tail.get('choiceGroups'), dr = tail.get('defRoots');
    if (cg) newGroups.push(...cx.choiceGroups.slice(cg[0], cg[1]));
    if (dr) newRoots.push(...[...cx.defRoots].slice(dr[0], dr[1]));
    blocks.push({ at: d.at, n: xs.reduce((n, x) => { const r = x.added.get('roots'); return n + (r ? r[1] - r[0] : 0); }, 0), nodes: made, base });
    // what this walk added to the other lists: where the branch's walk had added it (document order)
    for (let f = 0; f < fs.length; f++) {
      if (fs[f]!.t !== 0) continue;
      const k = fs[f]!.k, o = fwField(cx, k) as unknown[], n1 = lens[f] as number;
      if (o.length <= n1 || FW_OWN.has(k) || k === 'actions') continue;
      const at = d.a.marks[f] as number;
      if (at >= n1) continue;
      const tail = o.splice(n1);
      o.splice(at, 0, ...tail);
    }
    // (its actions: as many as its first walks added, where they were; else they would be numbered otherwise)
    if (held) {
      if (cx.actions.length - A0 !== want) return no('a block walked again adds other actions', true);
      cx.actions.push(...held.slice(want));
    }
    // (what its expansion and its walk reported: where the dropped walks' diagnostics were)
    if (cx.diagnostics.length > dLen) { const got = cx.diagnostics.splice(dLen); cx.diagnostics.splice(dAt, 0, ...got); cx.walked += got.length; }
  }
  // the walk's last steps for what the walks above added, in their order (`walkPage`)
  if (newRoots.length) defRootBindings(cx, newRoots);
  if (newGroups.length) finishChoices(cx, newGroups);
  // (a constant the second pass writes outside the rows spliced: not the route's)
  if (next.constants?.size && prefoldsOutside(cx, next.constants, prefolded, splicedRows)) return no('constants the layout or the images read (prefold)', true);
  // (a definition the dropped walk compiled first and the new one uses: compiled again here, at the first use the
  // second pass compiles it at, in its scope; numbered otherwise. Its first copy goes where nothing reaches it, below)
  // (a unit placed, whose definitions were taken out: one the walks above compiled again is one the second pass places
  // from a unit of its own, whose writes are not these)
  if (unit && !keepUnit && cx.defs.size) return no('a definition the page compiles, a unit placed', true);
  // (the unit's items out of the lists, which come before what every walk added: the positions above hold till here)
  if (unit && !keepUnit) for (const [k, [a, b]] of unit.added) { const o = fwField(cx, k); if (Array.isArray(o)) { touch(cx, o); o.splice(a, b - a); } }
  // rendered rows' empty texts (elements to the minifier, nothing in the page), and their marks after the image pipeline
  for (const t of cx.renderedEmpty) { const k = (t as { parentNode?: P5Parent }).parentNode?.childNodes as P5Node[] | undefined; const i = k?.indexOf(t) ?? -1; if (i >= 0) k!.splice(i, 1); }
  for (const [e, marks] of cx.renderedLate) for (const m of marks) setAttr(e, m.name, m.value);
  // the roots: each block in place of what it replaces, and every index of a root (a node's scope `p`, an `if`'s
  // `data-sn-else` `y`, a resource's or a sync's scope) to where its root is now
  blocks.sort((x, y) => x.at - y.at);
  const roots: NodeDef[] = [], to = new Map<number, number>();
  let b = 0;
  for (let i = 0; i < cx.roots.length; i++) {
    if (b < blocks.length && blocks[b]!.at === i) {
      const k = blocks[b]!;
      k.nodes.forEach((n, j) => { to.set(k.base + j, roots.length); roots.push(n); });
      i += k.n - 1;
      b++;
      continue;
    }
    to.set(i, roots.length);
    roots.push(cx.roots[i]!);
  }
  const re = (x: number) => to.get(x) ?? x;
  for (const n of roots) { if (n.p !== undefined && n.p >= 0) n.p = re(n.p); for (const x of n.b) if (x.y !== undefined) x.y = re(x.y); }
  for (const r of cx.resources) if (typeof r.scope === 'number' && r.scope >= 0) r.scope = re(r.scope);
  for (const y of cx.syncs) if (y.scope !== undefined && y.scope >= 0) y.scope = re(y.scope);
  cx.roots.splice(0, cx.roots.length, ...roots);
  // the type check reads the page as written: its frames and expressions are the first pass's
  cx.checkFrames.length = checks[0]!; cx.checkExprs.length = checks[1]!; cx.checkResources.length = checks[2]!;
  // (what the rows spliced above read: read, as the second pass's walk has it, `walkExpanded`)
  for (const n of cx.renderedReads) { const info = cx.page.resources.get(n); if (info && !info.used) { touch(cx, info); info.used = true; } }
  // a resource read only in a dropped branch, which the second pass reports (SN501): not known here, where a read of it
  // by the page after the branch's walk left no trace (the branch's walk read it first)
  let foldedIn: Set<string> | undefined;
  for (const n of resources) if (!cx.page.resources.get(n)!.used && !(foldedIn ??= foldedNames(cx.foldedText)).has(n)) return no('a resource read only in a decided branch (SN501)', true);
  for (const n of resources) cx.page.resources.get(n)!.used = true;
  // the walk's last steps, again for what it walked: scoped styles' marks, what it removes
  cx.markScoped();
  for (const el of cx.remove) if (el.parentNode?.childNodes.includes(el as never)) { touch(cx, el); touch(cx, el.parentNode.childNodes); detach(el); }
  // the templates nothing reaches now: empty (`compactTables` drops them), and a decided `if` in one that stays is
  // one the second pass decides in it
  const live = new Set<number>(), todo = cx.roots.flatMap((n) => n.b.flatMap(templatesOf));
  while (todo.length) {
    const x = todo.pop()!;
    if (live.has(x) || !cx.templates[x]) continue;
    live.add(x);
    for (const n of cx.templates[x]!.nodes) for (const y of n.b) todo.push(...templatesOf(y));
  }
  // (a unit's definition the page keeps, the unit taken out: refused; kept whole (`keepUnit`), every object of it held
  // and given back, its templates as they are. A unit's template nothing reaches, the unit taken out: emptied, held,
  // like any other. The templates the route's walks made: kept as they made them, the second pass's)
  const own = cx.placedUnit?.own;
  for (const t of cx.templates) {
    const mine = !!own && (own.has(t) || t.nodes.some((n) => own.has(n)));
    if (live.has(t.id) || t.id >= t0 || (mine && keepUnit)) {
      if (mine && !keepUnit) return no('a unit\'s definition the page keeps', true);
      for (const n of t.nodes) if (n.b.some((y) => y.k === 'if')) { const el = cx.tplEls.get(n), key = el && instKey(cx, el); if (key && decided.has(key)) return no('a decided if in a template that stays', true); }
      continue;
    }
    // (and out of the tables keyed by its nodes that \`finishPage\` goes over: an anchor's, a text's)
    for (const n of t.nodes) { cx.tplEls.delete(n); cx.anchorEls.delete(n); cx.textAt.delete(n); cx.textMarks.delete(n); }
    // (its head template, which a definition's walk made: `compactTables` would take it out; a unit's markup, not walked again)
    cx.headTemplates.delete(t.id);
    touch(cx, t);
    t.nodes = [];
  }
  // (a definition compiled again by the walks above: its first copy is one nothing reaches, or the page has it twice)
  for (const [n, tid] of dropped) if (tid !== undefined && live.has(tid) && cx.defs.has(n) && cx.defs.get(n)?.tid !== tid) return no('a definition compiled first in a decided branch, used by the page', true);
  // (the unit kept whole: each of its definitions one the second pass compiles, a point left in the page, which its unit
  // holds, or one the page reaches; one it does not is one whose other entries the second pass would not have. Its
  // templates as they are: the second pass's, reached or not)
  if (keepUnit) {
    const points = cx.livePoints(cx.walk!.doc);
    for (const n of cx.placedUnit!.names) { const e = cx.defs.get(n); if (e && !points.has(n) && !live.has(e.tid)) return no('a unit\'s definition the page does not keep, beside one it keeps', true); }
  }
  // (which resources load late, by what still reads them)
  for (const r of cx.resources) delete r.lo;
  markLowPriority(cx);
  // the page's ids, in document order (a kept element's keep theirs)
  // a function a dropped walk or the unit made first that the page calls too: at the site the second pass gives it, the
  // page's first call (a definition's own code, `codeAt`, keeps its); the page's walk and the route's both calling it:
  // which comes first in the page is not known here
  for (const i of shared) {
    const a = fw.pageAt?.get(i), b = fw.rewalkAt?.get(i), code = cx.fns[i]!;
    if (a !== undefined && b !== undefined) return no('code a decided branch compiled first is compiled elsewhere too', true);
    cx.fnAt[i] = cx.codeAt.get(code) ?? (a !== undefined ? a : b)!;
  }
  if (!renumberIds(cx, cx.walk!.doc)) return no('an embedded resource\'s place', true);
  return null;
}

/**
 * `fromWalk`: the ids of the page's bound nodes and anchors, handed out again in the order the markup has them, with
 * the gap a rendered block leaves (the ids its rows' bindings would have taken: today's numbering, where it is free)
 */
export function renumberIds(cx: Compiler, doc: P5Parent): boolean {
  const map = new Map<number, number>();
  let next = 0;
  const id = (old: number) => { if (old >= KEPT_FROM) return old; let n = map.get(old); if (n === undefined) map.set(old, (n = next++)); return n; };
  // (an embedded resource's id, where its element stood: the walk numbered it there)
  const gone = cx.fw?.gone ?? [], before = new Map<P5Node, number[]>(), last = new Map<P5Parent, number[]>();
  for (const g of gone) {
    if (g.next && !g.parent.childNodes.includes(g.next as never)) return false;
    const m = g.next ? before : last, k = (g.next ?? g.parent) as never;
    let l = m.get(k);
    if (!l) m.set(k, (l = []));
    l.push(g.id);
  }
  let seen = 0;
  const visit = (p: P5Parent) => {
    for (const c of p.childNodes as P5Node[]) {
      const b = before.get(c);
      if (b) for (const x of b) { id(x); seen++; }
      if (isElement(c)) {
        // (rendered rows: the ids their bindings would have taken, as the walk leaves them, `walkChildren`)
        const r = cx.renderedAt.get(c);
        if (r) next += r.rows.ids;
        const a = c.attrs.find((x) => x.name === 'data-sn');
        if (a && /^\d+$/.test(a.value)) a.value = String(id(+a.value));
        if (c.tagName !== 'template') visit(c);
      } else if (c.nodeName === '#comment') {
        const m = /^sn (\d+)$/.exec((c as DefaultTreeAdapterMap['commentNode']).data);
        if (m) (c as DefaultTreeAdapterMap['commentNode']).data = `sn ${id(+m[1]!)}`;
      }
    }
    const e = last.get(p);
    if (e) for (const x of e) { id(x); seen++; }
  };
  visit(doc);
  if (seen < gone.length) return false;
  for (const n of cx.roots) if (n.id !== undefined) n.id = id(n.id);
  // (the embedded data's ids, where the resources hold them)
  for (const [k, v] of cx.embedded) if (v < KEPT_FROM) cx.embedded.set(k, id(v));
  for (const r of cx.resources) if (typeof r.data === 'number' && r.data < KEPT_FROM) { touch(cx, r); r.data = id(r.data); }
  cx.nextId = next;
  return true;
}

/** For the second pass: the state fields the decided `data-sn-if`s and unrolled loops read. */
export function foldedState(cx: Compiler): Set<string> {
  return new Set([...cx.decided.keys(), ...cx.unrolls.keys()].flatMap((k) => [...cx.foldReads.get(k) ?? []]));
}

/** State fields the build used as constants: read by a binding `dropConstants` left out, or left out of a binding's dependencies. */
export function freeze(cx: Compiler, deps: PathRef[] | undefined) {
  for (const d of strs(deps)) {
    const m = /^\$s(\d+)\.([^.]+)/.exec(d);
    if (m && m[2] !== '*' && m[2] !== '**') cx.frozen.add(`$s${m[1]}.${m[2]}`);
  }
}

/**
 * `fixedState`: the fields the build used as constants. Those the first pass's folds read are named by where
 * their state was written (each use of a component agreed on the fold), in this pass's state ids.
 */
export function fixedState(cx: Compiler): string[] {
  const out = new Set(cx.frozen);
  const sites = cx.opts.frozen;
  if (sites?.size) for (const [sid, at] of cx.stateAt) {
    const key = siteKey(cx, at.site.el);
    if (key) for (const f of at.fields.keys()) if (sites.has(`${key}#${f}`)) out.add(`$s${sid}.${f}`);
  }
  return [...out].sort();
}
