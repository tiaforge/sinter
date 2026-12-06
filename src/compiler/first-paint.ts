// First paint: what a binding's build-time value writes into the static HTML, as the runtime would write it into the DOM.
import { isElement, attr, setAttr, type P5Element, type P5Node, type P5Parent } from './dom.js';
import type { Binding } from '../ir.js';
import { isPrimitive } from './plain-data.js';
import { STYLE_BAD, urlAllowed } from '../runtime/security.js';
import { proc } from './proc.js';

/** a binding that cannot be written ahead */
export const FAIL: unique symbol = Symbol('first paint: runtime-only');
/** `firstPaintValue`'s pairs that are the same whatever the binding (sinter-mail's components write 55 styles an element, most of them `null`): one each, frozen */
const STYLE_NONE = Object.freeze(['style', null]) as unknown as [Kind, unknown], ATTR_NONE = Object.freeze(['attr', null]) as unknown as [Kind, unknown];
const SHOWN = Object.freeze(['show', true]) as unknown as [Kind, unknown], HIDDEN = Object.freeze(['show', false]) as unknown as [Kind, unknown];
const CLASS_ON = Object.freeze(['class', true]) as unknown as [Kind, unknown], CLASS_OFF = Object.freeze(['class', false]) as unknown as [Kind, unknown];

/** what a binding the build found constant writes into the markup (`writeFirstPaint`) */
export type ConstantWrite = { k: Kind; n: string | null; v: unknown };
/** the attributes whose bindings the second pass writes before the layout (`prefold`) */
export const FOLDED = ['data-sn-text', 'data-sn-show', 'data-sn-attr', 'data-sn-class', 'data-sn-style'];

/** A binding of a kind `prerender()` writes on `el`, outside templates or in them (no model, a class by name, a text without elements). */
export function paintable(el: P5Element, b: Binding): boolean {
  // a text node: written by its binding, never into the HTML
  if (b.k === 'text' && b.n === '+') return false;
  if (b.f === undefined || b.e || b.w?.length || !['text', 'attr', 'class', 'style', 'show'].includes(b.k)) return false;
  if (b.k === 'class' && !b.n) return false;
  return !(b.k === 'text' && el.childNodes.some(isElement));
}

export type Kind = 'text' | 'attr' | 'class' | 'style' | 'show' | 'checked' | 'value';

/**
 * What the runtime would write for value `v` of binding `b` on `el`, as `[kind, value]`, or FAIL
 * when it cannot be written ahead (an object, a refused URL or style, a select).
 */
export function firstPaintValue(el: P5Element, b: Binding, v: unknown, schemes: Set<string>): [Kind, unknown] | typeof FAIL {
  switch (b.k) {
    case 'text': return isPrimitive(v) ? ['text', '' + (v ?? '')] : FAIL;
    case 'show': return v ? SHOWN : HIDDEN;
    case 'class': return v ? CLASS_ON : CLASS_OFF;
    case 'attr': {
      if (!isPrimitive(v)) return FAIL;
      if (v == null || v === false) return ATTR_NONE;
      // a property the attribute does not set: no `indeterminate` attribute, a select's and a textarea's
      // value is not one either. The binding stays: the runtime sets the property
      if (b.n === 'indeterminate' || (b.n === 'value' && (el.tagName === 'select' || el.tagName === 'textarea'))) return FAIL;
      const s = v === true ? '' : '' + v;
      return urlAllowed({ localName: el.tagName } as Element, b.n!, s, 'https://sinter.invalid/', schemes) ? ['attr', s] : FAIL;
    }
    case 'style': {
      if (!isPrimitive(v)) return FAIL;
      if (v == null || v === false) return STYLE_NONE;
      return STYLE_BAD.test('' + v) ? FAIL : ['style', '' + v];
    }
    case 'model': {
      const value = attr(el, 'value') ?? 'on';
      if (b.n === 'checkbox') return ['checked', Array.isArray(v) ? v.map(String).includes(value) : !!v];
      if (b.n === 'radio') return ['checked', v != null && '' + v == value];
      return isPrimitive(v) ? ['value', '' + (v ?? '')] : FAIL;
    }
  }
  return FAIL;
}

/**
 * Writes one first-paint value into the static HTML, as the runtime's write would into the DOM. `fresh`: an element
 * a rendered row made, whose attribute list nothing else holds: an attribute that is not there is not filtered out
 * of a copy of it, and a style written where there is none is written without reading one
 */
export function writeFirstPaint(el: P5Element, kind: Kind, name: string | null, v: unknown, fresh = false) {
  const text = (s: string) => {
    for (const c of el.childNodes) (c as { parentNode: unknown }).parentNode = null;
    el.childNodes = s ? [{ nodeName: '#text', value: s, parentNode: el } as unknown as P5Node] as never : [];
  };
  const set = (n: string, value: string | null) => {
    if (value === null) { if (!fresh || el.attrs.some((a) => a.name === n)) el.attrs = el.attrs.filter((a) => a.name !== n); }
    else setAttr(el, n, value);
  };
  switch (kind) {
    case 'text': text(v as string); break;
    case 'show': set('hidden', v ? null : ''); break;
    case 'attr': set(name!.toLowerCase(), v as string | null); break;
    case 'class': {
      const list = (attr(el, 'class') ?? '').split(/\s+/).filter((c) => c && c !== name);
      if (v) list.push(name!);
      set('class', list.length ? list.join(' ') : attr(el, 'class') != null ? '' : null);
      break;
    }
    case 'style': {
      const cur = attr(el, 'style') ?? '';
      // (none yet: the one declaration, or none)
      if (fresh && !cur) { set('style', v !== null ? `${name}: ${v as string}` : null); break; }
      const rest = cur.split(';').map((d) => d.trim()).filter((d) => d && d.slice(0, d.indexOf(':')).trim().toLowerCase() !== name);
      if (v !== null) rest.push(`${name}: ${v as string}`);
      set('style', rest.length ? rest.join('; ') : cur ? '' : null);
      break;
    }
    case 'checked': set('checked', v ? '' : null); break;
    case 'value': if (el.tagName === 'textarea') text(v as string); else set('value', v as string); break;
  }
}

/**
 * a `<template>` of an if chain with an else-if in it: the else-if itself, the branch before it, or the `data-sn-else`
 * after one (each is a branch of its own, over the conditions before it: not decided at build time, `prerender`)
 */
export function inElseIfChain(el: P5Element): boolean {
  const elseIf = (e: P5Element | undefined) => !!e && e.tagName === 'template' && attr(e, 'data-sn-else') !== undefined && attr(e, 'data-sn-if') !== undefined;
  if (elseIf(el)) return true;
  const sibs = ((el.parentNode as P5Parent | null)?.childNodes ?? []).filter(isElement) as P5Element[];
  const i = sibs.indexOf(el);
  if (i < 0) return false;
  return (attr(el, 'data-sn-if') !== undefined && elseIf(sibs[i + 1])) || (attr(el, 'data-sn-else') !== undefined && elseIf(sibs[i - 1]));
}

/**
 * The style bindings of one element a rendered row made (`fresh`, its attribute list its own), written one after another
 * as `writeFirstPaint(el, 'style', name, v, true)` writes each, without the element's whole style split and joined again
 * at every one: sinter-mail's components write 55 an element, most of them `null`. The declarations are kept as a list
 * with each one's property, which the next write filters as `writeFirstPaint` filters the split value: the split of a
 * join of declarations that have no `;` and no space at either end is the list itself, so only a declaration that has is
 * split again. The attribute is added and removed where `writeFirstPaint` adds and removes it (its place among the
 * element's attributes), and its value written at the end (`done`): nothing reads it in between, as nothing else writes
 * it (an element with a `data-sn-attr` of `style` is written one write at a time). `SN_STYLE_BATCH=0`: one at a time.
 */
export class StyleWrites {
  private a: P5Element['attrs'][number] | null;
  /** the value as written (an attribute's at the start), or null: as `list` */
  private text: string | null;
  private list: string[] | null = null;
  private keys: string[] = [];
  /** a declaration in `list` that the next write must split as `writeFirstPaint` would (a `;` in it, a space at an end) */
  private dirty = false;
  constructor(private readonly el: P5Element) {
    this.a = el.attrs.find((x) => x.name === 'style') ?? null;
    this.text = this.a ? this.a.value : null;
  }
  private static key(d: string): string { return d.slice(0, d.indexOf(':')).trim().toLowerCase(); }
  /** `cur.split(';').map(trim).filter(Boolean)` of the current value, with each declaration's property */
  private split(cur: string) {
    this.list = cur.split(';').map((d) => d.trim()).filter((d) => d);
    this.keys = this.list.map(StyleWrites.key);
    this.text = null;
    this.dirty = false;
  }
  write(name: string, v: string | null) {
    const has = this.list ? this.list.length > 0 : !!this.text;
    if (!has) {
      // (none yet, or an empty one: the one declaration, or none)
      if (v === null) {
        if (this.a) { const a = this.a; this.el.attrs = this.el.attrs.filter((x) => x !== a && x.name !== 'style'); this.a = null; }
        this.list = null;
        this.text = null;
        return;
      }
      if (!this.a) this.el.attrs.push(this.a = { name: 'style', value: '' });
      const d = `${name}: ${v}`;
      this.list = [d];
      this.keys = [StyleWrites.key(d)];
      this.text = null;
      this.dirty = d.includes(';') || d !== d.trim();
      return;
    }
    if (this.list === null) this.split(this.text!);
    else if (this.dirty) this.split(this.list.join('; '));
    const list = this.list!, keys = this.keys;
    for (let i = keys.length - 1; i >= 0; i--) if (keys[i] === name) { list.splice(i, 1); keys.splice(i, 1); }
    if (v !== null) {
      const d = `${name}: ${v}`;
      list.push(d);
      keys.push(StyleWrites.key(d));
      if (d.includes(';') || d !== d.trim()) this.dirty = true;
    }
    // (a value that had declarations and has none left is the empty style, `style=""`)
    if (!list.length) { this.list = null; this.text = ''; }
  }
  /** the value written into the attribute */
  done() {
    if (this.a) this.a.value = this.list ? this.list.join('; ') : this.text ?? '';
  }
}
/** a rendered element's style bindings written at once (`StyleWrites`) unless `SN_STYLE_BATCH=0` */
export function styleBatchOn(): boolean { return proc?.env.SN_STYLE_BATCH !== '0'; }
