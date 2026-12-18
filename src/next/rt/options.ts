// `data-sn-options` (main's src/options.ts, the same behaviour): keys move a mark through a list of options, and Enter
// clicks the marked one. A text field with suggestions (the WAI-ARIA combobox) is one use; a menu, a selectable list or
// a command palette are others. The focus stays on the element with the attribute (the owner); the mark is
// `aria-activedescendant` on it, `data-sn-marked` on the option, and `aria-selected` on an option whose role takes it.
// The options are the shown, enabled `[role=option]` and `[role=menuitem…]` elements of the list, picked by clicking
// them, so the page's own `data-sn-on-click` decides what a pick does.
//
// The list: the element whose id the attribute names; else the owner itself when it holds options; else the nearest
// listbox or menu around it (a text field rendered in a loop).
//
// ArrowDown/ArrowUp mark the next or previous option (ArrowRight/ArrowLeft in a list with
// `aria-orientation="horizontal"`, not in a text field, whose caret they move). Home/End: the first and last (not in a
// text field). Enter clicks the marked option; Space too, outside a text field; Tab clicks the marked one, or the only
// one, in a text field. Escape fires `sn-dismiss` on the owner, and stays with the list only when it closes something.
// Typing unmarks; pressing the mouse on an option of a list outside the owner keeps the focus where it is.
//
// Imported only by pages with the attribute (the generator: the rest module's, it reacts to keys alone).
import type { Page } from './core.js';

const ITEM = '[role="option"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"]';
const LIST = '[role="listbox"],[role="menu"],[role="menubar"]';
const CONTROL = 'input,textarea,select,button,a[href],[contenteditable]:not([contenteditable="false"]),[tabindex]';
const OWNER = '[data-sn-options]';
let ids = 0;

const isText = (el: Element) => el.localName == 'textarea'
  || (el.localName == 'input' && !/^(button|submit|reset|checkbox|radio|image|file|color|range)$/.test((el as HTMLInputElement).type));

/** the owner's list: the element its value names, the owner when it holds options, else the nearest list around it */
const listOf = (owner: Element): Element | null => {
  const id = owner.getAttribute('data-sn-options');
  if (id) return owner.ownerDocument.getElementById(id);
  if (owner.querySelector(ITEM)) return owner;
  for (let p = owner.parentElement, l; p; p = p.parentElement) if ((l = p.querySelector(LIST))) return l;
  return null;
};
const optionsOf = (owner: Element): HTMLElement[] => {
  const list = listOf(owner);
  return !list || list.closest('[hidden]') ? [] : [...list.querySelectorAll<HTMLElement>(ITEM)].filter((o) => !o.closest('[hidden]') && o.getAttribute('aria-disabled') != 'true');
};
const mark = (owner: Element, all: HTMLElement[], next: HTMLElement | null) => {
  for (const o of all) {
    o.toggleAttribute('data-sn-marked', o == next);
    if (o.getAttribute('role') == 'option') o.setAttribute('aria-selected', '' + (o == next));
  }
  if (next) {
    if (!next.id) next.id = `sn-o-${++ids}`;
    owner.setAttribute('aria-activedescendant', next.id);
    next.scrollIntoView?.({ block: 'nearest' });
  } else owner.removeAttribute('aria-activedescendant');
};

/** The keys of the page's `data-sn-options` elements, once per page. */
export function options(pg: Page & { op?: 1 }): void {
  if (pg.op) return;
  pg.op = 1;
  const n = pg.n, add = (t: string, f: (e: any) => void) => { n.addEventListener(t, f); pg.o.push(() => n.removeEventListener(t, f)); };
  add('keydown', (e: KeyboardEvent) => {
    const t = e.target as Element, owner = t.closest?.(OWNER);
    if (!owner || e.isComposing) return;
    // a control of its own inside the list (a filter field, a button) keeps its keys, unless it is an option
    if (t != owner && !t.closest(ITEM) && t.matches(CONTROL)) return;
    const all = optionsOf(owner);
    if (!all.length) return;
    const text = isText(owner), at = all.findIndex((o) => o.hasAttribute('data-sn-marked')), key = e.key;
    const across = !text && (listOf(owner)?.getAttribute('aria-orientation') ?? owner.getAttribute('aria-orientation')) == 'horizontal';
    const [prev, next] = across ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    const to = (o: HTMLElement | null) => { e.preventDefault(); mark(owner, all, o); };
    if (key == next) to(all[Math.min(at + 1, all.length - 1)]!);
    // in a text field, up from the first option goes back to the field; elsewhere the mark stays
    else if (key == prev) to(at > 0 ? all[at - 1]! : text ? null : all[0]!);
    else if (!text && key == 'Home') to(all[0]!);
    else if (!text && key == 'End') to(all[all.length - 1]!);
    else if (((key == 'Enter' || (key == ' ' && !text)) && at >= 0) || (text && key == 'Tab' && (at >= 0 || all.length == 1))) {
      e.preventDefault();
      const pick = all[Math.max(at, 0)]!;
      // a text field's mark goes with the pick (its list usually closes); a menu's or a list's stays
      if (text) mark(owner, all, null);
      pick.click();
    } else if (key == 'Escape') {
      mark(owner, all, null);
      // Escape is the list's when it closes something: a text field's suggestions, a mark, or a `sn-dismiss` handler
      // that calls `$event.preventDefault()`; otherwise it goes on (a dialog closes)
      if (!owner.dispatchEvent(new CustomEvent('sn-dismiss', { bubbles: true, cancelable: true })) || text || at >= 0) e.preventDefault();
    }
  });
  add('input', (e: Event) => {
    const owner = (e.target as Element).closest?.(OWNER);
    if (owner && isText(owner)) mark(owner, optionsOf(owner), null);
  });
  add('mousedown', (e: Event) => {
    // an option of a list outside its owner (a text field's suggestions): the focus stays in the owner
    const option = (e.target as Element).closest?.(ITEM);
    if (option) for (const owner of n.querySelectorAll(OWNER)) {
      const list = listOf(owner);
      if (list && list != owner && !owner.contains(list) && list.contains(option)) return e.preventDefault();
    }
  });
}
