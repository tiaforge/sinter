// What a page's first pass hands its second (passes.ts): whether a compile is that second pass, and which errors keep a
// first pass from being clean. A leaf: the modules that ask import it, and it imports none of them.
import type { CompileOptions } from './types.js';
import type { Diagnostic } from './diagnostics.js';

/**
 * Whether a compile is a second pass: handed a first pass's decisions (`compileTwice`, `fromTemplate`). Both hand-offs
 * always set `decided`, so any one of these three says it.
 */
export function isSecondPass(opts: CompileOptions): boolean {
  return !!(opts.decided || opts.unrolled || opts.constants);
}

/**
 * An error that keeps a first pass from being clean, which unrolls nothing and is reported as the page's own
 * (`withFirstReports`). SN322 does not count: what the first pass found running may be a loop the second one unrolls.
 */
export function unclean(d: Diagnostic): boolean {
  return d.severity === 'error' && d.code !== 'SN322';
}

/**
 * A diagnostic about an expression as it is written, whatever values it has (SN507): reported by the first pass alone,
 * once per place in the source, and handed on with the second pass's output (`withFirstReports`). So it is no reason to
 * compile a loop's rows one by one, as what a second pass must report again is (`reportedSince`).
 */
export function ofSource(d: Diagnostic): boolean {
  return d.code === 'SN507';
}

/** how many diagnostics were reported since there were `from` that a second pass would have to report again */
export function reportedSince(diagnostics: Diagnostic[], from: number): number {
  let n = 0;
  for (let i = from; i < diagnostics.length; i++) if (!ofSource(diagnostics[i]!)) n++;
  return n;
}
