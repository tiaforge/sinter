// `data-sn-model` (docs/proposals/next-backend.md §1.6; main's core text fields and src/models.ts): a control shows a
// state path, and the user's changes write it. Two halves, apart so the split (task 1.12) can keep the first with the
// first render: `model()` writes the value to the control (a binding, painted and wired like any other), `read()`
// reads it back for the setter (handlers.ts calls it at `input` / `change`, the generator gives it in the model's
// handler record).
//
// Kinds (the compiler's `Binding.n`): `text` (text inputs, textareas, custom elements: `value`), `checkbox` (a boolean,
// or an array of the checked values), `radio`, `select`, `multi` (`<select multiple>`: an array), `number` (number and
// range inputs: a number, null when empty). A `<select>`'s value is set again when its options change (a list inside it
// renders after its own binding), unless the user picked another option since that sync left it (browsers fire its
// `input` a task later: a render in between must not undo the pick).
import { C, bind, type Fn } from './core.js';
import { micro } from './env.js';

declare const __SN_DRAW__: boolean | undefined;
/** core.ts `DRAW`, folded here: `read()` runs in the rest module, which would import the binding from the first one */
const DRAW = typeof __SN_DRAW__ == 'undefined' || __SN_DRAW__;

/**
 * Writes model value `v` to control `el` of kind `k`. Its callers do not write to a drawn control the visitor changed
 * before the runtime started (`snt`, set by the draw module's early listener: CONTRACT.md "Draw pass" 6): what they
 * typed stays until their queued event is replayed and `read()` takes it into the model.
 */
function write(el: any, k: string, v: any): void {
  const has = (x: string) => Array.isArray(v) && v.map(String).includes(x);
  if (k == 'checkbox') el.checked = Array.isArray(v) ? has(el.value) : !!v;
  else if (k == 'radio') el.checked = v != null && '' + v == el.value;
  else if (k == 'multi') for (const o of el.options) o.selected = has(o.value);
  // compared as numbers: '1.0' stays as typed, also where the model holds a string (`$url`)
  else if (k == 'number' ? (v == null || v === '' ? el.value !== '' : el.value === '' || +el.value != +v) : el.value != (v ?? '')) el.value = v ?? '';
}

/** The model of control `el` of kind `k`: `f` its value in the current scope, `d` its dependency nodes. */
export function model(el: Element, k: string, f: Fn, d: number[]): void {
  bind(d, ($) => (DRAW && (el as any).snt) || write(el, k, f($)));
}

/**
 * `model()` of a `<select>` (kinds `select`, `multi`; the generator picks it): synced again when its options change (a
 * list inside it renders after its own binding; an option's value or text changes), and once after the mount that
 * paints it.
 */
export function select(el: Element, k: string, f: Fn, d: number[]): void {
  const s = C.s, e = el as any;
  model(el, k, f, d);
  if (e.snq) return;
  // what the last sync wrote and the options and selection it left
  let last: string | undefined, all: HTMLOptionElement[] = [], on: boolean[] = [];
  const sync = () => {
    let v;
    try { v = f(s); } catch { return; }
    const o = [...(el as HTMLSelectElement).options], key = JSON.stringify(Array.isArray(v) ? v.map(String) : '' + (v ?? ''));
    if (last == key && o.length == all.length && o.every((x, i) => x == all[i]) && o.some((x, i) => x.selected != on[i])) return;
    (DRAW && e.snt) || write(el, k, v);
    last = key;
    all = o;
    on = o.map((x) => x.selected);
  };
  e.snq = 1;
  new MutationObserver(sync).observe(el, { childList: true, subtree: true, characterData: true, attributeFilter: ['value'] });
  micro(sync);
}

/**
 * The value of control `el` of kind `k` for its model (undefined: an unchecked radio, nothing to write); `cur` the
 * model's value now (a checkbox group: a new array with or without this box's value, as main's); `x` its value at the
 * event (undefined: now), for an event queued before the runtime (`snv`: typed, Enter, typed again reads each in turn).
 */
export function read(el: any, k: string, cur: () => unknown, x: any = el.value): unknown {
  if (DRAW) el.snt = 0;
  if (k == 'number') return x === '' ? null : +x;
  if (k == 'radio') return el.checked ? el.value : undefined;
  if (k == 'multi') return [...el.selectedOptions].map((x: HTMLOptionElement) => x.value);
  if (k != 'checkbox') return x;
  const c = cur();
  if (!Array.isArray(c)) return el.checked;
  const i = c.map(String).indexOf(el.value);
  return el.checked == i >= 0 ? c : el.checked ? [...c, el.value] : c.filter((_, j) => j != i);
}
