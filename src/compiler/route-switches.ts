// Which route a compile takes, as the audits in passes.ts switch it: rendering rows at build time (`renderOn`), the
// rows' programs (`rowFnOn`), the shift audit's numbering (`unitShiftBy`) and its counts, and whether a compile is an
// audit's old route (`auditing`). passes.ts sets each around a compile (`forceRender`, `forceRowFn`, `setUnitShift`,
// `setAuditing`, with try/finally); the passes read them. A leaf: the modules that read it import it, and it imports
// none of them. Each switch is a `let` read through a function (test/compiler/module-state.test.ts); the environment
// is read on every call, never kept.
import { proc } from './proc.js';

/** the shift audit's state: definitions compiled in a first pass so far, and whether a compile's output was its first pass */
export const SHIFT_STATS = { defs: 0, first: false, dumps: 0 };
/** (`shiftAudit`) how many of each number a first pass hands out before each top-level definition: 0, as compiled */
let unitShift = 0;
/** (`unitShift` for the other modules: a function, not the `let`, test/compiler/module-state.test.ts) */
export const unitShiftBy = () => unitShift;
/** (`unitShift`, set by the shift audit around its compile) */
export const setUnitShift = (n: number) => { unitShift = n; };

/** (the audit's old-route compile: not counted) */
let passAuditing = false;
export const auditing = () => passAuditing;
/** (`passAuditing`, set by the one-pass audit around its old route's compile) */
export const setAuditing = (on: boolean) => { passAuditing = on; };

/** row programs are on unless `SN_ROW_FN=0` (every value its own call through the table, as before) */
export function rowFnOn(): boolean { return rowFnForced ?? proc?.env.SN_ROW_FN !== '0'; }
let rowFnForced: boolean | null = null;
/** (`rowFnForced`, read and set by the row program audit around its compile) */
export const rowFnForcedNow = () => rowFnForced;
export const forceRowFn = (on: boolean | null) => { rowFnForced = on; };

/** rows are rendered at build time unless `SN_RENDER=0` (the second pass then compiles every row, as before) */
export function renderOn(): boolean { return renderForced ?? proc?.env.SN_RENDER !== '0'; }
/** the render audit's compile without rendering (`compileParts`) */
let renderForced: boolean | null = null;
/** (`renderForced`, read and set by the render audit around its compile) */
export const renderForcedNow = () => renderForced;
export const forceRender = (on: boolean | null) => { renderForced = on; };
