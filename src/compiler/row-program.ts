// Row programs: a row template's build-time values computed by one generated function instead of a call per binding.
import type { NodeDef, Binding } from '../ir.js';
import { FAIL, type Kind, type ConstantWrite } from './first-paint.js';
import { proc } from './proc.js';
import type { WalkMemo } from './evaluation.js';

/**
 * What the worklist found in one row (or one instance of a definition), for `rowRenderer`, by the compiled objects it
 * is about, not by key: a binding's paint (a `ConstantWrite`, null when it is not written ahead) or a text node's
 * value (`{ text }`), an `if`'s branch (a boolean; the branch's nodes in the same record), a loop's or a recursion
 * point's rows (records), a choice's case (`{ name, tid, props, rec }`, null for none), a tree placement's case
 * (`{ k, rec }`), and the row's item (`ROW_ITEM`)
 */
export type RowRec = unknown[];
/**
 * Where a template's nodes and bindings are in a `RowRec`, the same in every row: node `i` at `base[i]` (a choice's
 * case, a tree placement's, an `if`'s kept branch's record), its binding `j` at `base[i] + 1 + j` (what it paints, a
 * text's value, an `if`'s value, a loop's rows); the row's item at 0. `size`: the record's length
 */
export type RowLayout = { base: number[]; size: number; fn?: ((sc: object) => unknown[]) | null; fnOf?: object };
/** a template's row program's codes at their places (`progOf`), the names they see, and its key in `ROW_FACTORIES` */
type RowParts = { names: string; codes: Array<string | undefined>; list: Array<[number, string]>; size: number; key?: { names: string; key: string } };
export const ROW_PARTS = new WeakMap<NodeDef[], RowParts>();
export function rowLayout(memo: WalkMemo, nodes: NodeDef[]): RowLayout {
  let L = memo.layouts.get(nodes);
  if (L) return L;
  const base: number[] = [];
  let at = 1;
  for (const n of nodes) { base.push(at); at += 1 + n.b.length; }
  memo.layouts.set(nodes, L = { base, size: at });
  return L;
}
/** a text's value `undefined` in a `RowRec` (an empty place is one the walk did not record) */
export const UNDEFINED: unique symbol = Symbol('undefined');
/** a worklist's paints, flat (`Found['paints']`), spelled out: the binding, its row's prefix, what it writes */
export function* paintsOf(flat: unknown[]): Generator<[Binding, string, ConstantWrite | null]> {
  for (let i = 0; i < flat.length; i += 3) {
    const b = flat[i] as Binding, w = flat[i + 2] as [Kind, unknown] | null;
    yield [b, flat[i + 1] as string, w === null ? null : { k: w[0], n: b.n ?? null, v: w[1] }];
  }
}
/**
 * The row programs' maker for one evaluation (`rowProgram`): whether a code calls nothing but the evaluation's pure
 * names (`pure`: no app helper, no namespace member, no lazy module's `$z`), and a template's values in one function
 * (`make`), compiled from the codes' text with this evaluation's names bound. `audit`: every value checked against the
 * code's own call (`SN_ROW_FN_AUDIT=1`)
 */
export type RowFns = { names: string; pure: (code: string) => boolean; make: (L: RowParts, parts: Array<[number, string]>) => ((sc: object) => unknown[]) | null; audit: boolean };
/** the names of the evaluation's scope that are pure (string builders, stubs that throw, the formatters in the page's language) */
export const PURE_NAMES = new Set(['$k', '$href', '$hq', '$hv', 'Date', 'Intl', 'Math', 'location', 'date', 'relative', 'number', 'bytes']);
/** the factories of row programs, by the names they see and their source: the same text compiles to the same function, whichever page asks */
const ROW_FACTORIES = new Map<string, ((...v: unknown[]) => (sc: object) => unknown[]) | null>();
/** a code that is an arrow over the scope with an expression for its body (`($) => (…)`), which a row program evaluates in place */
const EXPR_BODY = /^\(\$\) => (?![\s{])/;
/** the row program's name for FAIL */
const FAIL_NAME = '$fail$$';
/** a row program's source: each code's value at its place, FAIL for one that throws (the code's own `try`) */
function rowProgramSource(size: number, parts: Array<[number, string]>): string {
  // (an expression body is evaluated in place, the code's own arrow otherwise; the parameter is the row's scope as there)
  const body = (code: string): string => (EXPR_BODY.test(code) ? '(' + code.slice(7) + ')' : '(' + code + ')($)');
  const lines = parts.map(([at, code]) => 'try { o[' + at + '] = ' + body(code) + '; } catch { o[' + at + '] = ' + FAIL_NAME + '; }');
  return '($) => {\nconst o = new Array(' + size + ');\n' + lines.join('\n') + '\nreturn o;\n}';
}
export function rowProgram(names: string[], values: unknown[], L: Pick<RowParts, 'size' | 'key'>, parts: Array<[number, string]>): ((sc: object) => unknown[]) | null {
  // (the key, by the names it is for: one string while the layout lasts, so the table hashes it once)
  const joined = names.join(',');
  let key = L.key?.names === joined ? L.key.key : undefined;
  if (key === undefined) L.key = { names: joined, key: key = `${joined}\0${rowProgramSource(L.size, parts)}` };
  let f = ROW_FACTORIES.get(key);
  if (f === undefined) {
    try {
      // eslint-disable-next-line no-new-func -- build time only: the page's own compiled expressions, the evaluation's names as parameters
      f = new Function(...names, FAIL_NAME, `"use strict"; return ${key.slice(joined.length + 1)};`) as (...v: unknown[]) => (sc: object) => unknown[];
    } catch { f = null; }
    // (bounded: a dev server compiles edited pages for as long as it runs)
    if (ROW_FACTORIES.size >= 4096) ROW_FACTORIES.clear();
    ROW_FACTORIES.set(key, f);
  }
  return f ? f(...values, FAIL) : null;
}
/** the row programs' fallbacks in this process, by reason, printed at exit with `SN_ROW_FN_LOG=1` */
export const ROW_FN_STATS = new Map<string, number>();
let rowFnLogged = false;
export function rowFnStat(why: string) {
  ROW_FN_STATS.set(why, (ROW_FN_STATS.get(why) ?? 0) + 1);
  if (!rowFnLogged && proc?.env.SN_ROW_FN_LOG === '1') {
    rowFnLogged = true;
    proc.on?.('exit', () => console.error(`sinter row programs: fallbacks ${JSON.stringify(Object.fromEntries(ROW_FN_STATS))}`));
  }
}
/** two of the evaluation's values the same: the same value, both FAIL, or plain data of one shape and contents */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  try { return JSON.stringify(a) === JSON.stringify(b) && Array.isArray(a) === Array.isArray(b); } catch { return false; }
}
export const describeValue = (v: unknown) => (v === FAIL ? 'FAIL' : (() => { try { return JSON.stringify(v) ?? String(v); } catch { return String(v); } })());
