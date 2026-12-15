// Key filters: `data-sn-on-keydown-j`, `-shift-n`, `-mod-enter`, `-escape`, and the same on keyup.
// The compiler turns the attribute into the event (`n`), the key to match (`q`, a
// `KeyboardEvent.key`, letters in lowercase) and modifier bits (`m`); this feature decides per event.
//
// - Letters match `key` without regard to case, Shift must be held exactly when the filter names
//   it (`n` is n, `shift-n` is N, Caps Lock does not matter). When `key` is not a Latin letter (a
//   Cyrillic layout, or a dead key from Option on a Mac), the physical key (`code`, `KeyN`) counts.
// - Other characters (`?`, `1`, `slash`) match `key`, which already says whether Shift was needed,
//   so Shift is not checked unless named; with AltGr held, Ctrl and Alt are not checked either.
// - Named keys (`escape`, `enter`, `space`, `arrowdown`…) and every filter: the modifiers held are
//   exactly the ones named; `mod` is Meta on Apple platforms and Ctrl elsewhere.
// - Keys pressed in a field (text input, textarea, select, contenteditable) or Enter and Space on
//   a button, link, checkbox or the like are theirs: only a filter on that element itself matches.
// - Never during IME composition. A match calls `preventDefault()`; repeats match.
import type { App, BoundBinding, Feature } from './runtime/app.js';

const g = globalThis as { navigator?: { platform?: string; userAgentData?: { platform?: string } } };

/** the key belongs to the focused element: typing, or activating a control */
const own = (t: HTMLElement, q: string) => {
  const n = t.localName, act = q == 'Enter' || q == ' ';
  return (t.isContentEditable ?? !!t.closest?.('[contenteditable]:not([contenteditable=false])')) || n == 'textarea' || n == 'select'
    || (n == 'input' ? act || !/^(button|submit|reset|checkbox|radio|image|file|color)$/.test((t as HTMLInputElement).type) : act && /^(button|a|summary)$/.test(n));
};

/** whether the key event `e` matches filter `q` (modifier bits `m`) of a handler on `el`; a match prevents its default */
export function keyMatch(q: string, m: number, el: Element, e: KeyboardEvent, mac: boolean): boolean {
  const k = e.key ?? '', t = e.target as HTMLElement;
  if (e.isComposing || (t != el && t.localName && own(t, q))) return false;
  // (a lean build's flags, src/lean/generate.ts: `klet` no filter of the build names a letter, `kmod` none names a
  // modifier, so every one asks for no modifier at all; unset anywhere else, where both paths are there)
  if (!(globalThis as { __snNo_klet?: boolean }).__snNo_klet && /^[a-z]$/.test(q) ? k.toLowerCase() != q && (/^[a-z]$/i.test(k) || e.code != 'Key' + q.toUpperCase()) : k != q) return false;
  if ((globalThis as { __snNo_kmod?: boolean }).__snNo_kmod) {
    if (e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return false;
    e.preventDefault();
    return true;
  }
  const loose = m & 32, altGr = loose && e.getModifierState?.('AltGraph');
  const want = (m & 15) | (m & 16 ? (mac ? 8 : 1) : 0);
  const have = (altGr ? 0 : (e.ctrlKey ? 1 : 0) | (e.altKey ? 2 : 0)) | (e.shiftKey ? 4 : 0) | (e.metaKey ? 8 : 0);
  if ((want ^ have) & (loose && !(m & 4) ? 11 : 15)) return false;
  e.preventDefault();
  return true;
}

/** whether this is an Apple platform (`mod` is Meta there) */
export const isMac = (): boolean => { const nav = g.navigator; return /mac|iphone|ipad|ipod/i.test(nav?.userAgentData?.platform ?? nav?.platform ?? ''); };

const keys: Feature = {
  name: 'keys',
  install(app: App) {
    const mac = isMac();
    app.ext.keys = ({ b, el }: BoundBinding, e: KeyboardEvent) => keyMatch(b.q!, b.m ?? 0, el as Element, e, mac);
  },
};

export default keys;
