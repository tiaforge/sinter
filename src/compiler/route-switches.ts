// Which route a compile takes: rendering rows at build time (`renderOn`), the rows' programs (`rowFnOn`), and whether a
// compile is the one-pass audit's old route (`auditing`, which passes.ts sets around it with try/finally). A leaf: the
// modules that read it import it, and it imports none of them. `passAuditing` is a `let` read through a function
// (test/compiler/module-state.test.ts); the environment is read on every call, never kept.
import { proc } from './proc.js';

/** (the audit's old-route compile: not counted) */
let passAuditing = false;
export const auditing = () => passAuditing;
/** (`passAuditing`, set by the one-pass audit around its old route's compile) */
export const setAuditing = (on: boolean) => { passAuditing = on; };

/** row programs are on unless `SN_ROW_FN=0` (every value its own call through the table, as before) */
export const rowFnOn = (): boolean => proc?.env.SN_ROW_FN !== '0';

/** rows are rendered at build time unless `SN_RENDER=0` (the second pass then compiles every row, as before) */
export const renderOn = (): boolean => proc?.env.SN_RENDER !== '0';
