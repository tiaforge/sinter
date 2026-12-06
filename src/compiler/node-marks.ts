// The marks the compiler keeps on parse5 nodes, beside the tree: what rendered rows' markup stands for (`WRITTEN`,
// `SCOPED`, `MARKED`, `REWROTE`, `RENDERED_FILE`), the scripts sinter writes into a page (`OWN_SCRIPTS`), `inertFill`'s
// answers (`INERT_FILLS`), and `mergeText`, which reads them. One table of each for the process: a copy of a compile's
// state carries them over by identity (passes.ts `copyState`). A leaf: the passes import it, and it imports none of them.
import type { P5Element, P5Node, P5Parent } from './dom.js';

/**
 * `inertFill`'s answers, by fill (an entry of a compiler's `fillDefs`). Kept outside the compiler: a field of its own
 * would have to be one of `LINK_FIELDS`, and the linker refuses to record a definition while one is not.
 */
export const INERT_FILLS = new WeakMap<object, boolean>();

/**
 * Merges adjacent text nodes, as parsing the serialized HTML would. A rendered row's text that a binding wrote stays
 * apart until the minifier has run: to it, it is the `<template data-sn-text>` it was, and the white space beside it
 * the markup's (`WRITTEN`).
 */
export function mergeText(parent: P5Parent) {
  const kids = parent.childNodes as Array<P5Node & { value?: string }>;
  for (let i = kids.length - 1; i > 0; i--) {
    if (kids[i]!.nodeName === '#text' && kids[i - 1]!.nodeName === '#text' && WRITTEN.get(kids[i]!) !== 'text' && WRITTEN.get(kids[i - 1]!) !== 'text') {
      kids[i - 1]!.value += kids[i]!.value!;
      kids.splice(i, 1);
    }
  }
}

/** the scripts sinter writes into a page (its early file, its page module): not the page's own (`loadEffects`) */
export const OWN_SCRIPTS: WeakSet<P5Element> = new WeakSet();

/**
 * What rendered rows' markup stands for, for the second pass's minifier, which minifies the markup its walk compiles
 * (`minify`): a text node a binding wrote (a `<template data-sn-text>` there), an element whose content a binding
 * wrote, a component's root whose tag binds its class, style, attributes or visibility
 */
export const WRITTEN: WeakMap<P5Node, 'text' | 'content' | 'opaque'> = new WeakMap();
/** a rendered row's element from a component with scoped styles, which the minifier leaves as written */
export const SCOPED: WeakSet<P5Element> = new WeakSet();
/** the marks of scoped styles the walk writes after it */
export const MARKS = /^data-sn-[crs]$/;
/** a rendered row's element's marks, written after `prefold`'s writes (`rowRenderer`'s `fill`) */
export const MARKED: WeakMap<P5Element, P5Element['attrs']> = new WeakMap();
/** the first pass: an image in a template that the image pipeline rewrote, with its attributes before (`rowRenderer` renders the image it was) */
export const REWROTE: WeakMap<P5Element, P5Element['attrs']> = new WeakMap();
/** a rendered row's image: the file its `src` is relative to (its component's, or the page's for a `src` a binding wrote), for the second pass's image pipeline */
export const RENDERED_FILE: WeakMap<P5Element, string> = new WeakMap();
