// @ts-nocheck -- the lean runtime, ported from bench/lean (docs/proposals/redesign-notes/lean-direct.md); typed in a later pass
import * as sys from './env.js';
// The direct runtime's typing (sinter's typing.ts): imported only by pages with a text field bound to `$url`. Typing
// commits history at its pauses (250 ms: the run's first commit pushes, later ones replace), a number field's burst
// pushes once at its pause, and a typed field's `change` commits at once.
import { listen, onEnd } from './rt.js';

const REPLACE = 1, TYPED = 2, BURST = 3, PUSH = 4, TYPING = 250;

/** `write(kind)` commits `$url` to history; `pending()` is the kind the turn's writes asked so far */
export function typing(write, pending) {
  let run = false, fin = false, timer = null;
  const typed = new WeakSet();
  const waits = () => timer != null;
  const halt = () => { sys.clearTimeout(timer); timer = null; };
  const pause = (f) => { halt(); timer = sys.setTimeout(() => { timer = null; f(); }, TYPING, 'debounce'); };
  const commit = () => { if (write(run ? REPLACE : PUSH)) run = true; };
  const finish = () => { if (waits()) { halt(); commit(); } run = false; };
  const stop = () => { halt(); run = fin = false; };
  onEnd(halt);
  listen(document, 'change', (e) => { if (typed.has(e.target)) pending() == TYPED ? (fin = true) : finish(); }, true);
  return {
    stop,
    finish,
    waits,
    typed: (t) => t && typed.add(t),
    flush(k) {
      if (k == BURST) { run = false; pause(() => write(PUSH)); }
      else if (fin) { fin = false; commit(); run = false; }
      else pause(commit);
    },
  };
}
