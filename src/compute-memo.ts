// memo() as the compute module's build has it (src/vite.ts, `computeModule`), for a server that keeps the results of its
// jobs itself (`compute(fn, data, kept)`): a job's first memoized call is then not looked up, frozen or kept a second time.
// Only that one: a function that calls itself, or is called in a loop, still finds its results.
import { memo as keep, type MemoOptions, type Memoized } from './memo.js';

export * from './memo.js';

export const once = { next: false };

export function memo<F extends (...args: any[]) => any>(fn: F, options?: MemoOptions): Memoized<F> {
  const kept = keep(fn, options);
  const m = function (this: unknown, ...args: unknown[]) {
    if (!once.next) return kept.apply(this, args as Parameters<F>);
    once.next = false;
    return fn.apply(this, args);
  } as Memoized<F>;
  m.clear = kept.clear;
  return m;
}
