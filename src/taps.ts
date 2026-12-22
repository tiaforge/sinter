// Taps before the page is ready (docs/first-paint.md#taps-before-the-page-is-ready): what a visitor does between the first
// paint and the mount, kept by a head script and done by the page module as it mounts (runtime/app.ts `retake`).

/** an event that came before the mount: with the value its control had then, and whether its default was held (`h`) */
export interface Tap { e: Event; v?: string; c?: boolean; h?: boolean }
/** the head script's: the events so far, and no more of them are kept */
const TAPS = Symbol.for('sinter.taps');
/** the events kept, taken once by the page module that mounts; from then on they are the page's own */
export const kept = (): Tap[] => { const g = globalThis as any, t = g[TAPS]?.() ?? []; delete g[TAPS]; return t; };

/**
 * The event types kept. Of the keys only an Enter in a field that handles it itself is (`entered`): what others do without
 * the page (typing, a form's Enter) is seen in these, and a shortcut pressed this early is as good as none
 */
export const TYPES = ['click', 'submit', 'input', 'change'];
/**
 * A handler of its field's own Enter: `data-sn-on-keydown-enter`, which always prevents the default, or on an `<input>` one
 * of every key, which may. (What Enter does in a `<textarea>`, a new line, could not follow later: it is the browser's there)
 */
export const entered = (tag: string, b: { n?: string; q?: string; m?: number }): boolean =>
  b.n === 'keydown' && (b.q === 'Enter' && !b.m ? /^(input|textarea)$/.test(tag) : b.q == null && tag === 'input');

/**
 * In the head script. The browser goes on with an event as it would, but for what the build marked (`data-sn-held`: a form,
 * a link or a submit button with a handler; `enter`: a field with one for its Enter, which would send the form): what that
 * does is up to the handler, so it is held.
 */
export function taps(): void {
  const q: Tap[] = [], each = (f: typeof addEventListener) => { for (const t of [...TYPES, 'keydown']) f(t, on, true); f('error', failed, true); };
  const on = (e: Event) => {
    const t = e.target as HTMLInputElement, m = e as MouseEvent & KeyboardEvent, last = q.at(-1)?.e, key = e.type == 'keydown';
    // (a click with a modifier key opens a link elsewhere: the browser's; an Enter while composing ends that)
    const h = !(m.ctrlKey || m.metaKey || m.shiftKey || m.altKey) && (!key || (m.key == 'Enter' && !m.isComposing))
      && t.closest?.(e.type == 'submit' ? 'form' : key ? 'input,textarea' : 'a[href],button,input')?.getAttribute('data-sn-held') == (key ? 'enter' : '');
    if (h) e.preventDefault();
    else if (key) return;
    // one `input` for what was typed in a row: its last value
    if (e.type == 'input' && last?.type == 'input' && last.target == t) q.pop();
    q.push({ e, h, v: t.value, c: t.checked });
  };
  // the page module, or a module it needs, did not load: nothing will take them. The browser gets its events back, and
  // the last link held is followed. (Another origin's module script, analytics an extension blocks, is not the page's)
  const failed = (e: Event) => {
    const s = e.target as HTMLScriptElement;
    if (s.type != 'module' || !s.src.startsWith(location.origin + '/')) return;
    each(removeEventListener);
    const a = q.filter((x) => x.h).map((x) => (x.e.target as Element).closest('a')).filter(Boolean).at(-1);
    if (a) location.assign(a.href);
  };
  each(addEventListener);
  (globalThis as any)[TAPS] = () => { each(removeEventListener); return q; };
}
