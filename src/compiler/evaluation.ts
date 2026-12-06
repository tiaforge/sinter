// What the build-time evaluation (prerender.ts) shares with the compiler and the second pass: a page's build-time
// calls (`FOLD_MEMO`) and their results as keys, the worklist's plans, decisions, memo and function table, a loop's
// head, why `rowRenderer` leaves rows to the second pass and what it did in this process (`RENDER_STATS`,
// `renderStat`), and the most a page expands. A leaf: the passes import it, and it imports none of them.
import type { Binding, NodeDef, PathRef } from '../ir.js';
import type { P5Element } from './dom.js';
import type { RowLayout, RowRec } from './row-program.js';
import { proc, nodeFs } from './proc.js';
import { auditing } from './route-switches.js';

/**
 * Build-time helper calls of the page being compiled, by the helpers module's values: a page's passes share them
 * (a let over `parse()` is evaluated in each pass and by the worklist), the next page starts again.
 */
export const FOLD_MEMO = new WeakMap<object, FoldMemo>();
/** one page's build-time calls: by helper and arguments; the results it handed out, by object, with their call ids */
export interface FoldMemo { file: string; page: unknown; calls: Map<string, { v: unknown } | { what: string }>; refs: WeakMap<object, number>; n: number }
/** a result as `foldLog` reports it: tagged, so `undefined` is a result like any other */
export const resultKey = (v: unknown): string => (v === undefined ? 'u' : 'j' + JSON.stringify(v));
/**
 * Plain data as a key, one to one: every value tagged by its kind and strings by their length, so `undefined`,
 * `NaN`, `-0` and the infinities stay apart and no string can pass for another value
 */
export function dataKey(v: unknown): string {
  if (v === undefined) return 'u';
  if (v === null) return 'z';
  if (typeof v === 'boolean') return v ? 't' : 'f';
  if (typeof v === 'number') return `n${Object.is(v, -0) ? '-0' : String(v)};`;
  if (typeof v === 'string') return `s${v.length}:${v}`;
  if (Array.isArray(v)) return `[${v.map(dataKey).join('')}]`;
  return `{${Object.entries(v as object).map(([k, x]) => `${k.length}:${k}${dataKey(x)}`).join('')}}`;
}

/** a loop's head, `item in` or `(item, index) in`, as the second pass reads it to unroll the loop (`expandConstants`) */
export const LOOP_HEAD = /^\s*(?:\(\s*([A-Za-z_][\w]*)\s*,\s*([A-Za-z_][\w]*)\s*\)|([A-Za-z_][\w]*))\s+in\s+/;

/** a choice's case in a `RowRec`: the candidate it renders, its definition's template, its props, the instance's record */
export type PickedCase = { name: string; tid: number; props: unknown; rec?: RowRec[] };

/** a binding `prerender` evaluates: `tpl`, in a template's content, written there only when it can never change; `if`, a condition decided for a second pass; `for`, a loop unrolled in it */
export type EvalCand = { el: P5Element; b: Binding; f: number; tpl?: true; if?: true; for?: true };

/** what the worklist reads of the program, by node, binding and case (`worklist`): asked once per evaluation, or per kept template */
export type WalkMemo = { handlers: Map<Binding, boolean>; paintEls?: Map<NodeDef, P5Element>; caseKeys: Map<NodeDef, Map<string, string> | null>; els: Map<NodeDef, P5Element | undefined>; plans: Map<NodeDef, BindPlan[]>; layouts: Map<NodeDef[], RowLayout> };
export const newWalkMemo = (): WalkMemo => ({ handlers: new Map(), caseKeys: new Map(), els: new Map(), plans: new Map(), layouts: new Map() });

/** the evaluation's compiled functions, by their code */
export type FnTable = { get(code: string): (($: unknown) => unknown) | undefined };

/** the worklist's reading of a binding in a row (`bindPlan`) */
export const SKIP = 0, STOP = 1, PAINTED = 2, CONTROL = 3;
export type BindPlan = { b: Binding; j: number; k: typeof SKIP | typeof STOP | typeof PAINTED | typeof CONTROL; ds: string[]; kn?: boolean; code?: string; paint?: boolean; text?: boolean; key?: string | null; cst?: boolean; cstOf?: object };
/** the candidates of a choice in a row that it does not render: each of `keys` but `picked`, decided false at `prefix` + its key */
type NotRendered = { prefix: string; keys: Map<string, string>; picked: string | null; d: PathRef[] | undefined };
/** a worklist's decision: its key (or its prefix and the template's key, joined where it is committed), its value, its dependencies; or a choice's candidates it does not render */
export type Decided = [string, boolean, PathRef[] | undefined] | [string, string, boolean, PathRef[] | undefined] | NotRendered;
/** a worklist's decisions, a choice's candidates spelled out one by one, in order */
export function* decidedEntries(list: Decided[]): Generator<[string, boolean, PathRef[] | undefined]> {
  for (const e of list) {
    if (Array.isArray(e)) { yield e.length === 4 ? [e[0] + e[1], e[2], e[3]] : e; continue; }
    for (const [name, ck] of e.keys) if (name !== e.picked) yield [e.prefix + ck, false, e.d];
  }
}

/** why `rowRenderer` leaves rows to the second pass (thrown inside it) */
export class NoRender { constructor(readonly why: string) {} }

/** what `rowRenderer` did in this process, by reason, printed at exit with `SN_RENDER_LOG=1` */
export const RENDER_STATS = { rendered: 0, rows: 0, spliced: 0, fallback: new Map<string, { loops: number; rows: number }>() };
let renderLogged = false;
export function renderStat(why: string | null, rows: number) {
  // (the one-pass audit's compile of the old route counts nothing: `secondPass`)
  if (auditing()) return;
  // (`SN_RENDER_STATS=<file>`: one line per loop, `<reason or rendered>\t<rows>`, so a run of many processes, the suite's, can be summed)
  const file = proc?.env.SN_RENDER_STATS;
  // (under vitest, a third column: the test file and test, so a reason can be traced to its cases)
  const w = (globalThis as { __vitest_worker__?: { filepath?: string; current?: { name?: string } } }).__vitest_worker__;
  if (file) nodeFs()?.appendFileSync(file, `${why ?? 'rendered'}\t${rows}${w?.filepath ? `\t${w.filepath.replace(/^.*\/test\//, 'test/')} > ${w.current?.name ?? ''}` : ''}\n`);
  if (why === null) { RENDER_STATS.rendered++; RENDER_STATS.rows += rows; } else {
    const f = RENDER_STATS.fallback.get(why) ?? { loops: 0, rows: 0 };
    f.loops++;
    f.rows += rows;
    RENDER_STATS.fallback.set(why, f);
  }
  if (!renderLogged && proc?.env.SN_RENDER_LOG === '1') {
    renderLogged = true;
    proc.on?.('exit', () => console.error(`sinter render: ${RENDER_STATS.rendered} loops rendered (${RENDER_STATS.rows} rows and instances), ${RENDER_STATS.spliced} spliced; left to the second pass: ${JSON.stringify(Object.fromEntries(RENDER_STATS.fallback))}`));
  }
}

/**
 * the most rows and component instances a page expands at build time, at every depth: compiling the expanded page
 * takes about 0.2 ms each (measured on a generic tree of paragraphs, links and images, in the build and the LSP alike,
 * which compile it on every edit), so the limit keeps a page near 1 s. A tree that would cross it stays a template,
 * with `SN536` at its use
 */
export const EXPANSION_LIMIT = 10_000;
