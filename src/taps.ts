// Taps before the page is ready (docs/first-paint.md#taps-before-the-page-is-ready): what a visitor does between the first
// paint and the mount, kept by a head script and done by the page module as it mounts (runtime/app.ts `retake`).

/** an event that came before the mount: with the value its control had then, and whether its default was held (`h`) */
export interface Tap { e: Event; v?: string; c?: boolean; h?: boolean }
/** the head script's: the events so far, and no more of them are kept */
const TAPS = Symbol.for('sinter.taps');
/** the events kept, taken once by the page module that mounts; from then on they are the page's own */
export const kept = (): Tap[] => { const g = globalThis as any, t = g[TAPS]?.() ?? []; delete g[TAPS]; return t; };

/**
 * The event types kept. A key is not: what it does without the page (typing, a form's Enter) is seen in the others, and
 * a shortcut pressed this early is as good as none
 */
export const TYPES = ['click', 'submit', 'input', 'change'];

/**
 * In the head script. The browser goes on with an event as it would, but for what the build marked (`data-sn-held`: a form,
 * a link or a submit button with a handler): what that does is up to the handler, so it is held.
 */
export function taps(): void {
  const q: Tap[] = [], each = (f: typeof addEventListener) => { for (const t of TYPES) f(t, on, true); f('error', failed, true); };
  const on = (e: Event) => {
    const t = e.target as HTMLInputElement, m = e as MouseEvent, last = q.at(-1)?.e;
    // (a click with a modifier key opens a link elsewhere: the browser's)
    const h = !(m.ctrlKey || m.metaKey || m.shiftKey || m.altKey) && !!t.closest?.(e.type == 'submit' ? 'form' : 'a[href],button,input')?.hasAttribute('data-sn-held');
    if (h) e.preventDefault();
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
