// `$now` (main's page scope field, src/runtime/app.ts): the time the page was mounted, then a new `Date` every minute
// (env `timeout`, kind `clock`), marking `$now` so the bindings over it (and `relative()` calls, which the compiler
// makes depend on it) run again. The generator calls `clock(pg)` first in the mount of a page whose code reads `$now`
// (`IR.now`); the mount's second pass finds it set.
import { mark, type Page } from './core.js';
import { clear, now, timeout } from './env.js';

/** `$.$now` on page `pg`, ticking every minute until the page ends. */
export function clock(pg: Page): void {
  if (pg.$.$now) return;
  pg.$.$now = new Date(now());
  let t: unknown;
  const tick = () => {
    t = timeout(() => {
      pg.$.$now = new Date(now());
      const n = pg.ps.x.$now;
      n != null && mark(pg, n);
      tick();
    }, 60_000, 'clock');
  };
  tick();
  pg.o.push(() => clear(t));
}
