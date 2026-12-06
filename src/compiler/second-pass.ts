// The second pass: what the first decided applied to the markup (expandConstants, prefold), and the minifier, the
// layout and the image pipeline over the page it then is.
import { minifyMarkup, type MinifyHooks } from './minify.js';
import { Layout } from './layout.js';
import { attr, isElement, setAttr, type P5Template, type P5Parent, type P5Node, type P5Element } from './dom.js';
import { report } from './positions.js';
import { scaledWidth } from './bindings.js';
import { rewriteImages, sourceFile } from './images.js';
import { FOLDED, writeFirstPaint, type ConstantWrite } from './first-paint.js';
import type { DefaultTreeAdapterMap } from 'parse5';
import { expansionWarning } from './prerender.js';
import { componentFile } from './component-files.js';
import { emptyStates, expandComponents, expandUse } from './expand.js';
import { renderOn } from './route-switches.js';
import type { Compiler, RenderedRows, RowInfo, FillChain } from './compile.js';
import { REWROTE, RENDERED_FILE, WRITTEN, SCOPED, mergeText } from './node-marks.js';
import { outerFirst } from './component-uses.js';
import { RENDER_STATS, renderStat } from './evaluation.js';
import { strs } from './ir-pieces.js';
import type { PathRef } from '../ir.js';
import { styledRoots, planSpace } from './space.js';

/**
 * The HTML minifier (minify.ts) over the page as expanded. White space only with the page's stylesheets
 * (`styles`, all of them: none from another origin but Google Fonts' `@font-face` rules); markup a
 * component's scoped styles reach is left as written, as the layout does not read them.
 */
export function minify(cx: Compiler, doc: P5Parent) {
  const styles = (typeof cx.opts.minify === 'object' ? cx.opts.minify.styles : undefined) ?? cx.opts.styles;
  let remote = false;
  const scan = (p: P5Parent) => {
    for (const c of p.childNodes) {
      if (!isElement(c)) continue;
      if (c.tagName === 'link' && /(^|\s)stylesheet(\s|$)/i.test(attr(c, 'rel') ?? '') && /^([a-z][a-z\d+.-]*:)?\/\//i.test(attr(c, 'href') ?? '') && !/^(https?:)?\/\/fonts\.googleapis\.com\//i.test(attr(c, 'href') ?? '')) remote = true;
      scan(c.tagName === 'template' ? (c as P5Template).content : c);
    }
  };
  scan(doc);
  const layout = styles && !remote ? new Layout(styles, doc, layoutOptions(cx)) : null;
  minifyMarkup(doc, { layout, ...minifyHooks(cx) });
}

/** the image pipeline's questions about the page (`walkExpanded`) */
export function imageContext(cx: Compiler, layout: Layout | null): Parameters<typeof rewriteImages>[1] {
  return {
    host: cx.opts.images!, root: cx.opts.root,
    ...(layout ? { layout: (el: P5Element) => layout.box(el), maxWidth: (el: P5Element) => layout.maxWidth(el), fluidSizes: (el: P5Element, w?: number) => layout.fluidSizes(el, w), autoFitRows: () => layout.autoFitRows, scaled: (el: P5Element, what: 'box' | 'bound') => scaledWidth(cx, layout, el, what) } : {}),
    // a folded `src` is the URL the browser would have loaded, relative to the page
    fileOf: (el) => RENDERED_FILE.get(el) ?? (cx.foldedUrl.has(el) ? cx.opts.file : cx.origins.get(el)?.file ?? cx.opts.file),
    warn: (el, a, code, message, hint) => report(cx, el, a, code, message, 0, hint),
    // the first pass, rows rendered: a template's image as it was, which the rows it renders stand for (`rowRenderer`)
    ...(cx.keepsAttrs ? { rewrote: (el: P5Element, before: P5Element['attrs']) => REWROTE.set(el, before) } : {}),
  };
}

/** the minifier's questions about the page's elements (`minify`) */
export function minifyHooks(cx: Compiler): Omit<MinifyHooks, 'layout'> {
  const scoped = new Set([...cx.componentFiles.values()].filter((f) => f?.css).map((f) => f!.file));
  return {
    opaque: (el) => {
      const o = cx.origins.get(el);
      if ((o && scoped.has(o.file)) || SCOPED.has(el)) return true;
      // a component's root takes its tag's bindings in the walk: a class or style set there is not on it yet
      const host = cx.useOf.get(el)?.host;
      return WRITTEN.get(el) === 'opaque' || (!!host && host.attrs.some((a) => a.name === 'data-sn-class' || a.name === 'data-sn-style' || a.name === 'data-sn-show' || a.name === 'data-sn-attr'));
    },
    removed: (el) => el.tagName === 'sn-resource' || el.tagName === 'sn-sync',
    written: (n) => { const w = WRITTEN.get(n); return w === 'opaque' ? undefined : w; },
  };
}

export function layoutOptions(cx: Compiler) {
  return { ...(cx.opts.normalLineHeight ? { normalLineHeight: cx.opts.normalLineHeight } : {}), ...(cx.opts.zeroWidth ? { zeroWidth: cx.opts.zeroWidth } : {}) };
}

/**
 * The first pass, before the layout: a copy of the markup, when a constant class or style could change what the
 * layout feeds (a `data-sn-class` or `-style` on the page, and an image or a list in it), with the styled roots
 * mapped into it (the two trees have one shape).
 */
export function snapshot(cx: Compiler, doc: DefaultTreeAdapterMap['document']) {
  let bound = false, feeds = false;
  const scan = (p: P5Parent) => {
    for (const c of p.childNodes) {
      if (!isElement(c)) continue;
      const host = cx.useOf.get(c)?.host;
      if ([c, ...(host ? [host] : [])].some((e) => e.attrs.some((a) => a.name === 'data-sn-class' || a.name === 'data-sn-style'))) bound = true;
      if (c.tagName === 'img' || (c.tagName === 'template' && attr(c, 'data-sn-for') !== undefined)) feeds = true;
      scan(c.tagName === 'template' ? (c as P5Template).content : c);
    }
  };
  scan(doc);
  if (!bound || !feeds) return;
  const copy = cloneTree(cx, doc as unknown as P5Node, null as unknown as P5Parent) as unknown as DefaultTreeAdapterMap['document'];
  // each element's twin in the copy: the styled roots, and what a traced `reserve()` read (`planSpace`)
  const styled = styledRoots(cx), mapped = new Set<P5Element>(), twin = new Map<P5Element, P5Element>();
  const pair = (a: P5Parent, b: P5Parent) => a.childNodes.forEach((x, i) => {
    const y = b.childNodes[i]!;
    if (!isElement(x)) return;
    twin.set(x, y as P5Element);
    if (styled.has(x)) mapped.add(y as P5Element);
    pair(x, y as P5Parent);
    if (x.tagName === 'template') pair((x as P5Template).content, (y as P5Template).content);
  });
  pair(doc, copy);
  cx.dry = { doc: copy, styled: mapped, imgs: '', space: '', twin, traces: new Map() };
}

/**
 * What the layout tells the images in `doc`, in document order (templates included): what `rewriteImages` and
 * `remoteImage` ask, the box and its scaled width, or the rendered width at every viewport width (with the file's
 * own width when it is a local image), whether an `auto-fit` grid was why that failed, and the bound.
 */
export function layoutAnswers(cx: Compiler, doc: P5Parent, layout: Layout): string {
  const out: unknown[] = [];
  const host = cx.opts.images, ctx = { root: cx.opts.root, fileOf: (el: P5Element) => cx.origins.get(el)?.file ?? cx.opts.file };
  const visit = (p: P5Parent) => {
    for (const c of p.childNodes) {
      if (!isElement(c)) continue;
      if (c.tagName === 'img') {
        // what the image pipeline and `remoteImage` go on to ask, given the answers before: a fixed box needs only its
        // scaled width; else the width at every viewport width (with the file's own width for a local image), and
        // the bound when that fails
        const box = layout.box(c);
        if (box && box !== 'fluid') { out.push([box, scaledWidth(cx, layout, c, 'box')]); continue; }
        const file = host ? sourceFile(c, ctx) : null;
        const fluid = layout.fluidSizes(c, (file && host!.info(file)?.width) || undefined), auto = !!layout.autoFitRows;
        const bound = fluid ? null : layout.maxWidth(c);
        out.push([box, fluid, auto, bound, bound !== null ? scaledWidth(cx, layout, c, 'bound') : null]);
      }
      visit(c.tagName === 'template' ? (c as P5Template).content : c);
    }
  };
  visit(doc);
  return JSON.stringify(out);
}

/** The reserved space `planSpace` planned, list by list in document order: the placeholder, the content-sized box, the unsized images. */
export function spaceAnswers(cx: Compiler): string {
  return JSON.stringify([...cx.spacePlan.values()].map((p) => [p.space, p.sized && [p.sized.widths, p.sized.siblings, p.sized.ranges], p.unsized.length, p.why, p.form, p.waitForm]));
}

/**
 * The dry run (the first pass): the constant classes and styles written into the copy of the markup, and the
 * layout computed again on it, without a walk: whether any image's or list's answer differs from the first
 * pass's. Only then is the page compiled again for them.
 */
export function dryRun(cx: Compiler, consts: Map<string, ConstantWrite[]>): boolean {
  const dry = cx.dry!, sheets = cx.opts.styles ?? cx.opts.images?.styles ?? [];
  prefold(cx, dry.doc, consts);
  const layout = new Layout(sheets, dry.doc, layoutOptions(cx));
  // `planSpace` writes the plan by template: the first pass's, kept aside
  const plan = new Map(cx.spacePlan);
  cx.spacePlan.clear();
  try {
    planSpace(cx, dry.doc, layout, dry.styled);
    return spaceAnswers(cx) !== dry.space || layoutAnswers(cx, dry.doc, layout) !== dry.imgs;
  } finally {
    cx.spacePlan.clear();
    for (const [k, v] of plan) cx.spacePlan.set(k, v);
  }
}

/** An attribute where it was written, the same in both passes: its element's file, offset and component uses. */
export function constKey(cx: Compiler, el: P5Element, name: string): string | null {
  const at = siteKey(cx, el);
  return at && `${at}|${cx.origins.get(el)?.use ?? ''}|${name}`;
}

/**
 * The second pass, before the layout and the images: each value attribute the first pass found constant for
 * good is written into the markup and removed, so the layout sees the class and the image pipeline a static
 * `<img>`. A component's tag passes its attributes to its root: written there, and removed from the tag only
 * when every root it gave them to (one per row of an unrolled loop) has them.
 */
export function prefold(cx: Compiler, doc: P5Parent, consts: Map<string, ConstantWrite[]> = cx.opts.constants!) {
  const found = new Map<P5Element, Map<string, Array<{ el: P5Element; writes: ConstantWrite[] | undefined }>>>();
  const look = (src: P5Element, el: P5Element, prefix: string) => {
    for (const name of FOLDED) {
      if (attr(src, name) === undefined) continue;
      const key = constKey(cx, src, name);
      const writes = key ? (prefix ? consts.get(prefix + key) : undefined) ?? consts.get(key) : undefined;
      let bySrc = found.get(src);
      if (!bySrc) found.set(src, bySrc = new Map());
      let list = bySrc.get(name);
      if (!list) bySrc.set(name, list = []);
      list.push({ el, writes });
    }
  };
  const visit = (parent: P5Parent, prefix: string) => {
    for (const c of parent.childNodes) {
      if (!isElement(c)) continue;
      const row = cx.instAt.get(c) ?? cx.rowOf.get(c)?.inst ?? prefix;
      look(c, c, row);
      const use = cx.useOf.get(c);
      if (use && !use.head && !use.layout) look(use.host, c, row);
      visit(c, row);
      if (c.tagName === 'template') visit((c as P5Template).content, row);
    }
  };
  visit(doc, '');
  for (const [src, names] of found) for (const [name, list] of names) {
    if (!list.every((x) => x.writes)) continue;
    for (const x of list) for (const w of x.writes!) {
      writeFirstPaint(x.el, w.k, w.n, w.v);
      if (w.k === 'attr' && (w.n === 'src' || w.n === 'srcset')) cx.foldedUrl.add(x.el);
    }
    src.attrs = src.attrs.filter((a) => a.name !== name);
  }
}

/**
 * Where a template or an attribute was written, the same in both passes: its element's file and offset and the
 * uses of the components it is in (`Origin.use`: two uses on one line differ), or null for one the compiler made.
 * Inside an unrolled row, the row's instance path goes before it (`expandConstants`).
 */
export function instKey(cx: Compiler, el: P5Element): string | null {
  const at = siteKey(cx, el);
  return at && `${at}|${cx.origins.get(el)?.use ?? ''}`;
}

/** The key of a candidate of `<sn-component use>`: the element's, and the component it renders. */
export function choiceKey(cx: Compiler, el: P5Element, name: string): string | null {
  const at = instKey(cx, el);
  return at && `${at}|use:${name}`;
}

/**
 * The second pass, top down: each decided `data-sn-if` template becomes its branch (or the `data-sn-else` after
 * it), or nothing; a candidate of `<sn-component use>` the first pass did not choose goes; each unrolled
 * `data-sn-for` becomes its rows, one copy of its content per item, whose top elements get the item and index
 * as derived names (`rowOf`), so their bindings are constants. Inside a row, keys start with the row's instance
 * path (`<loop>#<k>/`), at every level. Loops are unrolled outside templates only; in a template that stays (a
 * row that renders at run time) only `data-sn-if`s over fixed state are decided, as before.
 */
export function expandConstants(cx: Compiler, parent: P5Parent, prefix: string, inTemplate: boolean) {
  const decided = cx.opts.decided, unrolled = cx.opts.unrolled;
  const real = (c: P5Node) => isElement(c) || (c.nodeName === '#text' && (c as DefaultTreeAdapterMap['textNode']).value.trim() !== '');
  // a tree the page-wide pass did not reach (a shared definition): its empty states, before a list unrolls away
  emptyStates(cx, parent, false);
  let changed = false;
  for (let i = 0; i < parent.childNodes.length; i++) {
    const c = parent.childNodes[i]!;
    if (!isElement(c) || cx.renderedAt.has(c)) continue;
    const row = cx.rowOf.get(c);
    const pre = cx.instAt.get(c) ?? row?.inst ?? prefix;
    // a node that takes `c`'s place at the top of a row is the top of that row too, and at the top of an
    // instance expanded at build time (a root chain's branch), in that instance
    const at = cx.instAt.get(c);
    const place = (nodes: P5Node[], count: number) => {
      for (const n of nodes) {
        (n as { parentNode: P5Parent }).parentNode = parent;
        if (row && isElement(n) && !cx.rowOf.has(n)) cx.rowOf.set(n, row);
        if (at !== undefined && isElement(n) && !cx.instAt.has(n)) cx.instAt.set(n, at);
        // a fill that was a chain (`<template slot data-sn-if>`): its kept branch is that fill, and reads its `$slot`
        for (const map of [cx.fillOf, cx.defaultOf, cx.childrenOf]) if (isElement(n) && map.has(c) && !map.has(n)) map.set(n, map.get(c)!);
      }
      inheritSlot(cx, c, nodes);
      // a component's root chain, decided: its markup starts at what is left
      const start = cx.scopeStart.get(c);
      if (start) for (const n of nodes) if (isElement(n)) cx.scopeStart.set(n, outerFirst(start, cx.scopeStart.get(n)));
      parent.childNodes.splice(i, count, ...(nodes as never[]));
      changed = true;
      i--;
    };
    /**
     * what the first pass rendered at `key` (a loop's rows, a choice's case), outside rows and instances: spliced in
     * here, with what compiling it would have done that the page keeps (the loop's list, `list`, compiled at its first
     * element in the walk)
     */
    const splice = (key: string, list: string, offset: number): boolean => {
      const done = !pre && !row && at === undefined ? cx.opts.rendered?.get(key) : undefined;
      if (!done) return false;
      // (the first pass checked where it is: one it rendered has nothing decided in it to compile its rows with)
      const why = renderedHere(cx, c, done);
      if (why) renderStat(`second pass: ${why}`, done.rows);
      cx.foldedText.push(...done.folded);
      for (const f of done.files) cx.files.add(f);
      for (const n of done.reads) cx.renderedReads.add(n);
      cx.renderedEmpty.push(...done.empty);
      cx.renderedShown.push(...done.shown);
      cx.renderedLate.push(...done.late);
      // (the outer components whose root rules an instance's root takes, `data-sn-r`: shipped)
      for (const n of done.rootStyled) cx.rootStyled.add(n);
      // (the components its instances use, which the old route expands here: their styles shipped, the page's marks)
      // (and their scoped styles, as the first pass's expansion scoped them: the old route's `expandUse` does it here)
      for (const x of done.uses) {
        if (cx.uses.has(x.name)) continue;
        const f = componentFile(cx, x.name);
        if (f && f.css === undefined && x.css !== undefined) { f.css = x.css; f.rawCss = x.rawCss; }
        cx.uses.set(x.name, []);
      }
      const first = done.nodes.find(isElement);
      for (const n of done.nodes) if (isElement(n)) cx.renderedAt.set(n, n === first ? { tpl: c, list, offset, rows: done } : null);
      RENDER_STATS.spliced++;
      place(done.nodes, 1);
      return true;
    };
    const key = c.tagName === 'template' && attr(c, 'data-sn-if') !== undefined ? instKey(cx, c) : null;
    const v = key ? decided?.get(pre + key) : undefined;
    if (v !== undefined) {
      cx.foldedText.push(attr(c, 'data-sn-if')!, cx.emptyOf.get(c)?.list ?? '');
      const j = parent.childNodes.findIndex((x, k) => k > i && real(x));
      const other = j >= 0 && isElement(parent.childNodes[j]!) && (parent.childNodes[j] as P5Element).tagName === 'template' && attr(parent.childNodes[j] as P5Element, 'data-sn-else') !== undefined ? parent.childNodes[j] as P5Element : null;
      place([...(v ? (c as P5Template).content.childNodes : other ? (other as P5Template).content.childNodes : [])], (other ? j : i) - i + 1);
      continue;
    }
    const choice = cx.choices.get(c);
    const ck = choice ? choiceKey(cx, c, choice.name) : null;
    // a tree over the expansion limit, which the first pass reported: reported here too, since this pass's warnings are the build's
    const over = cx.opts.overLimit?.get(pre + (ck ?? (c.tagName === 'template' && attr(c, 'data-sn-for') !== undefined ? instKey(cx, c) ?? '' : '')));
    if (over !== undefined) expansionWarning(cx, c, over, !ck);
    if (ck && decided?.get(pre + ck) === false) { place([], 1); continue; }
    // a choice's case, or a recursion point, that the first pass expanded: the component's markup here, as a use,
    // whose own templates are decided and unrolled as the loop goes on over them (item 5)
    const point = cx.points.get(c);
    const pk = point && !choice ? instKey(cx, c) : null;
    if (ck && decided?.get(pre + ck) === true && splice(ck, '', 0)) continue;
    if ((ck && decided?.get(pre + ck) === true) || (pk && unrolled?.has(pre + pk))) {
      const before = parent.childNodes.length, start = cx.scopeStart.get(c);
      if (!pre && !row && at === undefined) oldRoute(cx, (ck ?? pk)!, 1);
      if (inlineInstance(cx, c, point!)) {
        const inst = `${pre}${ck ?? pk}#0/`, nodes = parent.childNodes.slice(i, i + parent.childNodes.length - before + 1);
        inheritSlot(cx, c, nodes);
        for (const x of nodes) {
          cx.instAt.set(x, inst);
          if (row && isElement(x) && !cx.rowOf.has(x)) cx.rowOf.set(x, row);
          // the outer components whose markup started at the candidate (a choice as their root) start here
          if (start && isElement(x)) cx.scopeStart.set(x, outerFirst(start, cx.scopeStart.get(x)));
          // a candidate that was a fill, or among the children a fill's `<slot>` places: so is what it renders
          for (const map of [cx.fillOf, cx.defaultOf, cx.childrenOf]) if (isElement(x) && map.has(c) && !map.has(x)) map.set(x, map.get(c)!);
        }
        changed = true;
        i--;
        continue;
      }
    }
    const value = !inTemplate && c.tagName === 'template' ? attr(c, 'data-sn-for') : undefined;
    const tkey = value !== undefined ? instKey(cx, c) : null;
    const items = tkey ? unrolled?.get(pre + tkey) : undefined;
    const m = items !== undefined ? /^\s*(?:\(\s*([A-Za-z_][\w]*)\s*,\s*([A-Za-z_][\w]*)\s*\)|([A-Za-z_][\w]*))\s+in\s+/.exec(value!) : null;
    if (m) {
      if (!items!.length) cx.foldedText.push(value!.slice(m[0].length));
      // rows the first pass rendered: their markup, and what compiling them would have done that the page keeps
      if (splice(tkey!, value!.slice(m[0].length), m[0].length)) continue;
      // (the old route, outside rows: counted, with the first pass's reason)
      if (!pre && !row && at === undefined) oldRoute(cx, tkey!, items!.length);
      const rows: P5Node[] = [];
      for (let k = 0; k < items!.length; k++) {
        const info: RowInfo = { tpl: c, item: (m[1] ?? m[3])!, index: m[2] ?? null, list: value!.slice(m[0].length), offset: m[0].length, k, value: items![k], inst: `${pre}${tkey}#${k}/`, ...(row ? { up: row } : {}) };
        for (const x of (c as P5Template).content.childNodes) {
          const copy = cloneTree(cx, x, parent);
          if (isElement(copy)) cx.rowOf.set(copy, info);
          rows.push(copy);
        }
      }
      // (the rows' own templates are decided and unrolled as the loop goes on over them)
      place(rows, 1);
      continue;
    }
    expandConstants(cx, c, pre, inTemplate);
    if (c.tagName === 'template') expandConstants(cx, (c as P5Template).content, pre, true);
  }
  if (changed) mergeText(parent);
}

/**
 * The second pass: why rows the first pass rendered are compiled after all (null: they are spliced in), from where
 * the loop is: slot content or a fill (its caller's scope, its marks), where a component's markup starts, in the
 * `<head>`; or rows with nothing to hold what their walk does (no element).
 */
export function oldRoute(cx: Compiler, key: string, rows: number) {
  const u = cx.opts.unrendered?.get(key);
  // (with rendering off, `SN_RENDER=0` or the audit's compile, every loop takes it: not counted)
  if (renderOn()) renderStat(u?.why ?? 'not rendered', u?.rows ?? rows);
}

function renderedHere(cx: Compiler, c: P5Element, r: RenderedRows): string | null {
  for (const map of [cx.slotOf, cx.fillOf, cx.defaultOf, cx.childrenOf, cx.scopeStart, cx.landing, cx.useOf] as Array<WeakMap<object, unknown>>) if (map.has(c)) return 'where it is';
  for (let p: P5Node | null = c; p; p = (p as P5Element).parentNode as P5Node | null) if (isElement(p) && p.tagName === 'head') return 'in the head';
  if ((r.ids || r.list) && !r.nodes.some(isElement)) return 'no element';
  return null;
}

/**
 * The second pass: a recursion point or a choice's case that the first pass found constant, expanded as a use of
 * its component where it is (instead of an instance of its shared definition): its markup's uses keyed as the
 * definition's (`Origin.use`), so the first pass's decisions inside it apply.
 */
export function inlineInstance(cx: Compiler, host: P5Element, name: string): boolean {
  const at = cx.pointCtx.get(host), def = componentFile(cx, name);
  if (!at || !def || def.bad || def.head) return false;
  if (cx.choices.has(host)) {
    host.tagName = host.nodeName = name;
    host.attrs = host.attrs.filter((a) => a.name !== 'use');
    // the plain attributes of the tags whose root the choice is: onto the tag, which moves them to the root
    for (const u of cx.passOn.get(host) ?? []) for (const a of u.host.attrs) {
      if (a.name.startsWith('data-sn-') || a.name === 'slot') continue;
      if (a.name === 'class') setAttr(host, 'class', `${attr(host, 'class') ?? ''} ${a.value}`.trim());
      else if (attr(host, a.name) === undefined) host.attrs.push({ ...a });
    }
  }
  cx.points.delete(host);
  cx.choices.delete(host);
  cx.enclosing.set(host, at.en);
  const root = expandUse(cx, host, def, at.ch);
  if (!root) return false;
  // the component's own markup, keyed as in its definition, whose host is synthetic: one origin for all of it
  // (a slot root's default and the children a fill places too), not a fill that took the root's place, which
  // is its caller's markup and keyed as written
  const use = cx.hostUse.get(host);
  const o = cx.origins.get(use?.template ?? root);
  if (o && o.file === def.file) o.use = '<';
  if (use?.shape) expandComponents(cx, { childNodes: root.parentNode!.childNodes.filter((c) => cx.scopeStart.get(c)?.includes(use)) } as unknown as P5Parent, [name], false, use);
  else expandComponents(cx, root, [name], false, use ?? null);
  return true;
}

/**
 * Nodes that take the place of `from` (a decided `data-sn-if`'s branch, an unrolled loop's rows): when
 * `from` was slot content, so are they, in the scope of the caller that wrote them and outside the
 * component's scoped styles.
 */
function inheritSlot(cx: Compiler, from: P5Element, nodes: P5Node[]) {
  const use = cx.slotOf.get(from);
  if (!use) return;
  const w = cx.writtenIn.get(from);
  if (w) for (const n of nodes) if (!cx.writtenIn.has(n)) cx.writtenIn.set(n, w);
  const el = cx.slotEls.find((x) => x.el === from);
  for (const n of nodes) {
    // a fill of a component written in this slot content: its own slot's, and written in this one (`writtenIn`)
    if (cx.slotOf.has(n)) { if (cx.slotOf.get(n) !== use && !cx.writtenIn.has(n)) cx.writtenIn.set(n, use); continue; }
    cx.slotOf.set(n, use);
    if (el && isElement(n)) cx.slotEls.push({ ...el, el: n });
  }
}

/** A copy of markup that compiles as the original: its source locations, origins, slot content and component uses. */
export function cloneTree(cx: Compiler, node: P5Node, parent: P5Parent, chains = new Map<FillChain, FillChain>()): P5Node {
  const copy = { ...node, parentNode: parent } as P5Node;
  // (a candidate of `<sn-component use>` in an unrolled row: still one)
  for (const map of [cx.origins, cx.slotOf, cx.useOf, cx.forwarded, cx.points, cx.choices, cx.scopeStart, cx.landing, cx.passOn, cx.pointCtx] as Array<WeakMap<object, unknown>>) if (map.has(node)) map.set(copy, map.get(node));
  if (cx.defRoots.has(node as P5Element)) cx.defRoots.set(copy as P5Element, { rt: cx.defRoots.get(node as P5Element)!.rt });
  if (cx.repeatedFills.has(node)) cx.repeatedFills.add(copy);
  if (cx.rootEls.has(node)) { cx.rootEls.add(copy); cx.rootCopies.push([node as P5Element, copy as P5Element]); }
  const empty = cx.emptyDefaults.get(node);
  if (empty) cx.emptyDefaults.set(copy, empty.map((c) => { if (!chains.has(c)) chains.set(c, [...c]); return chains.get(c)!; }));
  // a fill copied with it renders in its own place: its own chain, so its `$slot` is compiled there
  for (const map of [cx.fillOf, cx.defaultOf, cx.childrenOf]) {
    const c = map.get(node);
    if (!c) continue;
    if (!chains.has(c)) { const copy = [...c]; chains.set(c, copy); cx.chainCopyOf.set(copy, c); }
    map.set(copy, chains.get(c)!);
  }
  if (!('childNodes' in node)) return copy;
  const el = copy as P5Element;
  if ('attrs' in node) el.attrs = (node as P5Element).attrs.map((a) => ({ ...a }));
  el.childNodes = (node as P5Element).childNodes.map((x) => cloneTree(cx, x, el, chains)) as never[];
  if ((node as P5Element).nodeName === 'template') {
    const content = { ...(node as P5Template).content } as P5Template['content'];
    content.childNodes = (node as P5Template).content.childNodes.map((x) => cloneTree(cx, x, content, chains)) as never[];
    const empty = cx.emptyDefaults.get((node as P5Template).content);
    if (empty) cx.emptyDefaults.set(content, empty.map((c) => { if (!chains.has(c)) chains.set(c, [...c]); return chains.get(c)!; }));
    (el as P5Template).content = content;
  }
  return copy;
}

/** Where an element was written, the same in both passes: its file and offset, or null for one the compiler made. */
export function siteKey(cx: Compiler, el: P5Element): string | null {
  const at = el.sourceCodeLocation?.startOffset;
  return at === undefined ? null : `${cx.origins.get(el)?.file ?? cx.opts.file}:${at}`;
}

/** For the second pass: the state fields the decided `data-sn-if`s and unrolled loops read. */
export function foldedState(cx: Compiler): Set<string> {
  return new Set([...cx.decided.keys(), ...cx.unrolls.keys()].flatMap((k) => [...cx.foldReads.get(k) ?? []]));
}

/** State fields the build used as constants: read by a binding `dropConstants` left out, or left out of a binding's dependencies. */
export function freeze(cx: Compiler, deps: PathRef[] | undefined) {
  for (const d of strs(deps)) {
    const m = /^\$s(\d+)\.([^.]+)/.exec(d);
    if (m && m[2] !== '*' && m[2] !== '**') cx.frozen.add(`$s${m[1]}.${m[2]}`);
  }
}

/**
 * `fixedState`: the fields the build used as constants. Those the first pass's folds read are named by where
 * their state was written (each use of a component agreed on the fold), in this pass's state ids.
 */
export function fixedState(cx: Compiler): string[] {
  const out = new Set(cx.frozen);
  const sites = cx.opts.frozen;
  if (sites?.size) for (const [sid, at] of cx.stateAt) {
    const key = siteKey(cx, at.site.el);
    if (key) for (const f of at.fields.keys()) if (sites.has(`${key}#${f}`)) out.add(`$s${sid}.${f}`);
  }
  return [...out].sort();
}
