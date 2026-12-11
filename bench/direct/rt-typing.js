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
  const halt = () => { clearTimeout(timer); timer = null; };
  const pause = (f) => { halt(); timer = setTimeout(() => { timer = null; f(); }, TYPING); };
  const commit = () => { if (write(run ? REPLACE : PUSH)) run = true; };
  const finish = () => { if (waits()) { halt(); commit(); } run = false; };
  const stop = () => { halt(); run = fin = false; };
  onEnd(halt);
  listen(document, 'change', (e) => { if (typed.has(e.target)) pending() == TYPED ? (fin = true) : finish(); }, true);
  return {
    stop,
    waits,
    typed: (t) => t && typed.add(t),
    flush(k) {
      if (k == BURST) { run = false; pause(() => write(PUSH)); }
      else if (fin) { fin = false; commit(); run = false; }
      else pause(commit);
    },
  };
}
