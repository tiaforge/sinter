// Typing into a field bound to `$url`, and a number field's steps (main's src/typing.ts): they wait for a pause.
// Typing commits at each pause, the first commit of a run pushing a history entry and later ones replacing it;
// `change` on the field (Enter, or leaving it) commits at once and ends the run. A number or range field's burst of
// steps (spinner clicks, arrow keys) pushes once, at its pause. A push takes what typing waits to commit with it and
// ends the run; a replace while typing waits folds into its commit; Back drops it. Imported only by pages with a
// text, number or range model on `$url` (the compiler's `typing` feature); the writes themselves are url.ts's.
import { clear, timeout } from './env.js';
import { B } from './fns.js';
import { TYPING } from './res.js';
import { PUSH, REPLACE, type Loc } from './url.js';
import type { Page } from './core.js';

const TYPED = 2, BURST = 3;

/** The typing module of page `pg` (after `url(pg)`): url.ts's `ul.t`. Once per page. */
export function typing(pg: Page & { ul?: Loc; H?: Array<Array<{ u?: 1 }>> }): void {
  const l = pg.ul;
  if (!l || l.t) return;
  /** the pause's timer; whether a typing run pushed its entry; whether `change` ended it before its pass */
  let t: unknown = 0, run = false, fin = false;
  const stop = () => { if (t) { clear(t); t = 0; B.n--; } };
  const start = (f: () => void) => { stop(); B.n++; t = timeout(() => { t = 0; B.n--; f(); }, TYPING, 'debounce'); };
  const commit = () => { if (l.w(run ? REPLACE : PUSH)) run = true; };
  // (k 0: Back or Forward)
  l.t = (k) => {
    if (!k || k >= PUSH) { stop(); run = fin = false; return !k; }
    if (k == BURST) { run = false; start(() => l.w(PUSH)); }
    else if (k == TYPED) fin ? ((fin = false), commit(), (run = false)) : start(commit);
    else return !!t;
    return true;
  };
  l.f = () => { if (t) { stop(); commit(); } run = false; };
  // `change` on a text field bound to the URL (the generator's `u` in its model record): what typing waits to commit
  // is committed, the run ends; before its own pass, the pass commits at once
  const n = pg.n, f = (e: Event) => {
    const el = e.target as any;
    if (el?.snh == null || !pg.H?.[el.snh]?.some((r) => r.u)) return;
    if (l.k == TYPED) return void (fin = true);
    l.f!();
  };
  n.addEventListener('change', f, true);
  pg.o.push(() => { n.removeEventListener('change', f, true); stop(); });
}
