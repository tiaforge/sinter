// The walk: declarations first, then each element of the expanded page in order, its bindings, functions and
// templates, the names it derives (lets, lazy imports), the run() targets, and what it records for the type check.
import { attr, isElement, hasSnDeep, stripSn, setAttr, readsFormError, type P5Template, type P5Parent, type P5Element, type P5Node } from './dom.js';
import { STORE_FNS, analyze, applyEdits, aliasNote, wild, throughField, refNames, HELPER_MARK, type ResourceInfo, type Scope, type LetEntry, type ExprOptions, type ExprResult } from './expr.js';
import { pageSpec, report, valueOffset, lineColOf, reporter } from './positions.js';
import { prefixPaths } from '../locales.js';
import type { DefaultTreeAdapterMap } from 'parse5';
import type { Binding, NodeDef, UrlTemplate, ApplyDef } from '../ir.js';
import { emptyStates, emptyCondition } from './expand.js';
import { instOf, fillScope, stateOf, componentScope, headMarkup, runtimePlacement, textNode, recursionPoint, markupOf, fillAt } from './instances.js';
import { inElseIfChain } from './first-paint.js';
import { stateKeys } from './expr-queries.js';
import { touch } from './units.js';
import { didYouMean } from './diagnostics.js';
import { jsLiteral } from './plain-data.js';
import { DOM_EVENTS } from './components.js';
import { LOOSE_SHIFT, NAMED_KEYS, CHAR_KEYS, MODIFIERS, KEY_ALIASES } from './vocabulary.js';
import { isSecondPass, ofSource, reportedSince } from './hand-off.js';
import { measure, COMPLEXITY_LIMITS, COMPLEXITY_DEFAULTS } from './complexity.js';
import type * as acorn from 'acorn';
import type { Node } from 'acorn';
import { urlCode } from './url-code.js';
import type { FnSource, SourcePos, FnSources } from './types.js';
import { namedAt, namedSchema } from './openapi.js';
import { parseExpression, freeRefs } from './parse.js';
import { checkRaw, checkExprAt, type CheckExpr, type TypeRef, type CheckLoc } from './check-unit.js';
import type { Compiler, Ctx, RowInfo, Use, Site } from './compile.js';
import { METHODS, IDENT, TRIGGER_TIME, BAD_PARAM, ANCHOR_COMMENT, UNSAFE_ELEMENTS, RETIRED, KNOWN_SN, SET_BY_SINTER, snName, ACTION_ONLY, duration, SINTER_EVENTS, UNPREFIXED, DURATION, FALSY_PROP, CONST_PROP, FORM_CONTROLS } from './markup-names.js';
import { keptBase, KEPT_IDS, usesEl, hashText, binding, nestedSchema } from './ir-pieces.js';
import { pascalName, useDepth, callerEmit } from './component-uses.js';
import { mergeText } from './node-marks.js';
import { apiTarget, metaBindable, forTemplate, selection, attrBinding, hrefBinding, objectBinding, model, action, prevents, taken, waits } from './bindings.js';
import { markAxisLink, resource, sync, fileUses } from './declarations.js';
import { collecting } from './prerender.js';
import { aliasSites } from './aliases.js';
import { spaceFor } from './space.js';

export function declare(cx: Compiler, parent: P5Parent, inTemplate = false, inRow = false) {
  for (const child of parent.childNodes) {
    if (isElement(child) && cx.renderedAt.has(child)) {
      // rows the first pass rendered: the ids their markup writes (no action: they are static), at the first
      for (const { id, dialog, popover } of cx.renderedAt.get(child)?.rows.idAttrs ?? []) {
        if (dialog) cx.page.dialogs.add(id);
        if (popover) cx.page.popovers.add(id);
        const t = cx.page.ids!.get(id) ?? { action: false, row: false, n: 0 };
        t.n++;
        cx.page.ids!.set(id, t);
      }
      continue;
    }
    if (!isElement(child)) continue;
    if (child.tagName === 'sn-resource') {
      if (inTemplate) { report(cx, child, null, 'SN102', '`<sn-resource>` cannot be inside a `<template>`', 0); continue; }
      const name = attr(child, 'name');
      if (!name || !IDENT.test(name) || name.startsWith('$')) {
        report(cx, child, 'name', 'SN401', 'resource `name` must be a valid JavaScript identifier', 0);
        continue;
      }
      if (cx.page.resources.has(name)) {
        report(cx, child, 'name', 'SN209', `resource \`${name}\` is declared twice`, 0);
        continue;
      }
      if (STORE_FNS.includes(name)) {
        report(cx, child, 'name', 'SN209', `\`${name}\` is a store function (\`${name}()\`); a resource cannot take its name`, 0);
        continue;
      }
      const key = attr(child, 'key') ?? (attr(child, 'call') == null ? apiTarget(cx, child, 'src', attr(child, 'method')?.trim() === 'POST' ? 'post' : 'get')?.shape?.key : undefined);
      const paginate = attr(child, 'paginate') != null ? pageSpec(cx, child) : null;
      const info: ResourceInfo = { name, key: key ? key.split(',').map((s) => s.trim()).filter(Boolean) : null, paginate: paginate?.mode ?? null, used: false };
      if (paginate?.jump) info.jumps = true;
      const rsrc = attr(child, 'src')?.trim();
      if (rsrc && cx.opts.axisUrls?.[rsrc]) info.src = rsrc;
      cx.page.resources.set(name, info);
      cx.resourceEls.set(name, child);
      continue;
    }
    if (child.tagName === 'sn-event') { const fed = attr(child, 'resource'); if (fed) cx.page.fed.add(fed); }
    const id = attr(child, 'id');
    if (id && child.tagName === 'dialog') cx.page.dialogs.add(id);
    if (id && attr(child, 'popover') != null) cx.page.popovers.add(id);
    if (id) {
      const t = cx.page.ids!.get(id) ?? { action: false, row: false, n: 0 };
      const action = attr(child, 'data-sn-call') != null || METHODS.some((m) => attr(child, `data-sn-${m}`) != null);
      t.n++;
      if (action) { t.action = true; t.row ||= inRow; }
      cx.page.ids!.set(id, t);
      if (action) cx.idEls.set(id, child);
    }
    declare(cx, child, inTemplate, inRow);
    if (child.tagName === 'template') declare(cx, (child as P5Template).content, true, inRow || attr(child, 'data-sn-for') != null);
  }
}

/**
 * A non-form action `run()` starts gets no event: its trigger-time expressions (URL, body, call
 * arguments, confirm) type `$event` as `RunEvent<…>`, so `sinter check` reports unguarded reads.
 * A form is submitted (`requestSubmit()`), so its `$event` is a real `SubmitEvent`.
 */
export function runTargets(cx: Compiler) {
  if (!cx.checking) return;
  const ids = new Set(cx.flows.flatMap((f) => f.runs.map((r) => r.id)));
  for (const id of ids) {
    const el = cx.idEls.get(id);
    if (!el || el.tagName === 'form') continue;
    for (const { attr: a, i } of cx.exprsOf.get(el) ?? []) {
      if (TRIGGER_TIME.has(a) && checkExpr(cx, i).event !== null) checkExpr(cx, i).run = true;
    }
  }
}

/**
 * SN509: `then`/`catch` handlers that start each other again. Nodes are
 * action elements (by id) and resources; an edge is a `run('id')` in an action's `then`/`catch`
 * or a resource's `then`, or a `refresh(name)` there (a load runs the resource's `then`).
 * Each elementary cycle with at least one `run()` is reported once, at its first step.
 */
export function runCycles(cx: Compiler) {
  type Edge = { to: string; run: boolean; flow: Compiler['flows'][number]; offset: number };
  const nodeOf = (el: P5Element, a: string): string | null => {
    if (el.tagName === 'sn-resource') return a === 'then' ? `r:${attr(el, 'name')}` : null;
    const id = attr(el, 'id');
    return id && (a === 'data-sn-then' || a === 'data-sn-catch') && cx.idEls.get(id) === el ? `#${id}` : null;
  };
  const edges = new Map<string, Edge[]>();
  for (const f of cx.flows) {
    const from = nodeOf(f.el, f.attr);
    if (!from) continue;
    const list = edges.get(from) ?? [];
    for (const r of f.runs) list.push({ to: `#${r.id}`, run: true, flow: f, offset: r.offset });
    for (const r of f.refreshes) list.push({ to: `r:${r.name}`, run: false, flow: f, offset: r.offset });
    edges.set(from, list);
  }
  const order = [...edges.keys()];
  const rank = new Map(order.map((k, i) => [k, i]));
  const where = (e: Edge) => {
    const o = cx.origins.get(e.flow.el) ?? { file: cx.opts.file, src: '', chain: [] };
    const { line } = e.flow.el.sourceCodeLocation ? lineColOf(cx, o.src, valueOffset(cx, e.flow.el, e.flow.attr) + e.flow.shift + e.offset) : { line: 1 };
    const rel = o.file.startsWith(cx.opts.root) ? o.file.slice(cx.opts.root.length).replace(/^\//, '') : o.file;
    return `${rel}:${line}`;
  };
  const label = (n: string) => (n.startsWith('#') ? `\`${n}\`` : `\`<sn-resource name="${n.slice(2)}">\``);
  let reported = 0;
  for (const start of order) {
    const s = rank.get(start)!;
    const path: Edge[] = [];
    const onPath = new Set<string>([start]);
    const dfs = (n: string) => {
      for (const e of edges.get(n) ?? []) {
        if (reported >= 20) return;
        const r = rank.get(e.to);
        if (r === undefined || r < s) continue;
        path.push(e);
        if (e.to === start) {
          if (path.some((p) => p.run)) {
            let from = start;
            const steps = path.map((p) => {
              const step = `${label(from)} \`${p.flow.attr}\` (${where(p)}) ${p.run ? 'runs' : 'refreshes'} ${p.run ? label(p.to) : `\`${p.to.slice(2)}\``}`;
              from = p.to;
              return step;
            });
            const first = path[0]!;
            report(cx, first.flow.el, first.flow.attr, 'SN509', `\`run()\` cycle: ${steps.join(', then ')}, which starts the first step again`, first.flow.shift + first.offset,
              'each step starts the next, so the requests never stop; a step that should end needs a condition that becomes false, or one step goes. A deliberate cycle, a guarded retry, stays a warning with `strict: { allow: { SN509: \'why\' } }`', true);
            reported++;
          }
        } else if (!onPath.has(e.to)) {
          onPath.add(e.to);
          dfs(e.to);
          onPath.delete(e.to);
        }
        path.pop();
      }
    };
    dfs(start);
  }
}

/** `<html data-sn-path="/a /b/:id">`: the URL shapes this page is served for. */
export function pathPatterns(cx: Compiler, doc: DefaultTreeAdapterMap['document']): string[] {
  const html = doc.childNodes.find((n) => isElement(n) && n.tagName === 'html') as P5Element | undefined;
  const value = html && attr(html, 'data-sn-path');
  if (value == null) return [];
  const patterns = value.trim().split(/\s+/).filter(Boolean);
  for (const p of patterns) {
    const segs = p.split('/').slice(1);
    const bad = !p.startsWith('/') || p.startsWith('//') || segs.some((s, i) =>
      s[0] === ':' ? !IDENT.test(s.slice(1)) || BAD_PARAM.test(s.slice(1)) : (s === '' && i < segs.length - 1) || /[?#:]/.test(s));
    if (bad) report(cx, html!, 'data-sn-path', 'SN401', `\`${p}\` is not a path pattern; use literal segments and \`:name\`, e.g. \`/article/:slug\``, value.indexOf(p));
    for (const s of segs) if (s[0] === ':') cx.page.pathParams.add(s.slice(1));
  }
  // a page in one language: its paths under that language's prefix, after the base (`/de/article/:slug`)
  const lp = cx.opts.locale;
  // a point's folder: its language's (`localePrefix`), then each axis's segment
  const segs = [...(lp && lp.prefix !== false && (lp.paths?.[lp.name] ?? lp.name) ? [lp.paths?.[lp.name] ?? lp.name] : []), ...(cx.opts.axes ?? []).flatMap((a) => (a.segment ? [a.segment] : []))];
  const prefixed = segs.length ? prefixPaths(patterns, segs.join('/'), cx.opts.locale?.base ?? cx.opts.base) : patterns;
  // only the URL the page has anyway: it is a directory's index without data-sn-path (docs/static-pages.md#page-urls)
  const root = cx.opts.root.replace(/[\\/]+$/, '').replace(/\\/g, '/') + '/', file = cx.opts.file.replace(/\\/g, '/');
  const rel = file.startsWith(root) ? file.slice(root.length) : null;
  const b = (cx.opts.base ?? '/').startsWith('/') ? (cx.opts.base ?? '/').replace(/\/?$/, '/') : '/';
  if (rel && /\.html?$/.test(rel) && !/(^|\/)(index|404|200)\.html?$/.test(rel) && patterns.length === 1 && patterns[0] === b + rel.replace(/\.html?$/, '/')) {
    report(cx, html!, 'data-sn-path', 'SN515', `\`data-sn-path="${patterns[0]}"\` is the URL this page has anyway, as a directory's index`, 0, 'remove it: `data-sn-path` lists the paths a page answers at besides that, such as `/article/:slug` or `/login`');
  }
  return prefixed;
}

/**
 * `<html data-sn-remember="folder account">`: the query parameters the page opens with again (src/remember.ts), and
 * the name of the cookie that holds them: the page's, whatever its language, under the app's `base` and its axes'
 * segments, as those of a tenant say nothing at another. Null without the attribute.
 */
export function remembered(cx: Compiler, doc: DefaultTreeAdapterMap['document'], paths: string[]): { cookie: string; names: string[]; value: string } | null {
  const html = doc.childNodes.find((n) => isElement(n) && n.tagName === 'html') as P5Element | undefined;
  const value = html && attr(html, 'data-sn-remember');
  if (value == null) return null;
  const names = [...new Set(value.trim().split(/\s+/).filter(Boolean))], inPath = new Set(paths.flatMap((p) => p.split('/')));
  if (!names.length) report(cx, html!, 'data-sn-remember', 'SN401', '`data-sn-remember` names the `$url` parameters the page remembers, e.g. `data-sn-remember="folder account"`', 0);
  for (const n of names) {
    if (!IDENT.test(n) || BAD_PARAM.test(n)) report(cx, html!, 'data-sn-remember', 'SN401', `\`${n}\` is not a \`$url\` parameter's name; separate several with spaces, e.g. \`data-sn-remember="folder account"\``, value.indexOf(n));
    else if (inPath.has(`:${n}`)) report(cx, html!, 'data-sn-remember', 'SN401', `\`${n}\` is part of the page's path (\`data-sn-path\`), which every URL of the page has; only query parameters are remembered`, value.indexOf(n));
  }
  const root = cx.opts.root.replace(/[\\/]+$/, '').replace(/\\/g, '/') + '/', file = cx.opts.file.replace(/\\/g, '/'), base = cx.opts.base ?? '/';
  const rel = (file.startsWith(root) ? file.slice(root.length) : file).replace(/\.html?$/, '').replace(/(^|\/)index$/, '');
  const at = [base.startsWith('/') ? base : '', ...(cx.opts.axes ?? []).map((a) => a.segment ?? ''), rel].join('/').split('/').filter(Boolean);
  return { cookie: `sn-url-${at.join('.').replace(/[^\w.-]/g, '_') || 'index'}`, names, value };
}

export function walkChildren(cx: Compiler, parent: P5Parent, ctx: Ctx) {
  for (const chain of cx.emptyDefaults.get(parent) ?? []) fillScope(cx, chain, ctx.scope, null, instOf(cx, parent as P5Node));
  emptyStates(cx, parent, false);
  let lastIf: { node: NodeDef; binding: Binding } | null = null;
  const kids = parent.childNodes;
  for (let i = 0; i < kids.length; i++) {
    const child = kids[i]!;
    if (!isElement(child)) {
      if (child.nodeName === '#text' && (child as DefaultTreeAdapterMap['textNode']).value.trim() === '') continue;
      if (child.nodeName === '#comment') {
        // the anchors of lists and branches are comments of exactly these forms: `<!--sn-->` (in a row), `<!--sn 4-->`,
        // `<!--/sn-->`, and an empty one (a text separator); any other comment is the author's (`<!--snippet-->` too)
        // (the compiler's own, a text node's, have no place in the source)
        if (ANCHOR_COMMENT.test((child as DefaultTreeAdapterMap['commentNode']).data) && (child as DefaultTreeAdapterMap['commentNode']).sourceCodeLocation) {
          report(cx, child as unknown as P5Element, null, 'SN105', 'this comment is one of the forms sinter marks lists and branches with (`<!--sn-->`, `<!--sn 4-->`, `<!--/sn-->`, `<!---->`): the page would take it for one', 0, 'add a word to the comment, or remove it');
        }
        continue;
      }
      lastIf = null;
      continue;
    }
    // rows the first pass rendered (`rowRenderer`): compiled there; what their walk would do is done at the first (the
    // loop's list compiled for its diagnostics, at the first row element; the ids their bindings would have taken)
    if (cx.renderedAt.has(child)) {
      const r = cx.renderedAt.get(child);
      if (r) {
        if (r.rows.list && !cx.listCompiled.has(r.tpl)) { cx.listCompiled.add(r.tpl); expr(cx, r.tpl, 'data-sn-for', ctx.scope, { mode: 'value' }, r.list, r.offset); }
        // (what is compiled next with no site of its own is at the loop's template, where the rows were written: the
        // old route leaves it at the last row element it compiled; without this it would stay at the element before the block)
        cx.at = { el: r.tpl, attr: null, shift: 0 };
        cx.nextId += r.rows.ids;
        // (its links, as the walk of the rows meets them: what the build sees of where they go, where each was written)
        for (const h of r.rows.hrefs) {
          if (h.origin) cx.origins.set(h.el, h.origin);
          if (h.loc) h.el.sourceCodeLocation = h.loc;
          cx.hrefs.push({ el: h.el, prefixes: h.prefixes, literal: h.literal, ...(h.query ? { query: h.query, src: h.src } : {}) });
          if (h.bound) cx.boundHrefs.add(h.el);
        }
      }
      lastIf = null;
      continue;
    }
    const before = kids.length;
    // a kept element's nodes are numbered in a range of their own, from its name: the same ids on every page
    // that keeps it, so the next page's code finds them in the element the swap keeps
    const kept = ctx.tid < 0 ? attr(child, 'data-sn-permanent')?.trim() : undefined;
    const saved = cx.nextId;
    if (kept && /^[A-Za-z][\w-]*$/.test(kept)) cx.nextId = keptBase(kept);
    if (kept) cx.keptDepth++;
    const res = element(cx, child, ctx, i, lastIf);
    if (kept) cx.keptDepth--;
    if (kept && cx.nextId !== saved) {
      cx.keptNext.set(kept, cx.nextId);
      if (cx.nextId - keptBase(kept) > KEPT_IDS) report(cx, child, 'data-sn-permanent', 'SN346', `a kept element binds at most ${KEPT_IDS} nodes (\`${kept}\` binds ${cx.nextId - keptBase(kept)})`, 0);
      if (cx.nextId > keptBase(kept)) {
        cx.keptBound.add(kept);
        if (cx.keptSlot.has(kept)) report(cx, child, 'data-sn-permanent', 'SN346', `a kept element that binds holds a \`<slot>\` (\`${kept}\`): each page fills it with its own content, so the next page's code would not find its nodes`, 0, 'move the slot out of the kept element, or keep only what has no bindings');
      }
      cx.nextId = saved;
    }
    lastIf = res;
    // a literal text folded into the text before it (`mergeText`): the node that followed is at `i` now
    if (kids.length < before && kids[i] !== child) i -= before - kids.length;
  }
}

function element(cx: Compiler, el: P5Element, ctx: Ctx, index: number, prevIf: { node: NodeDef; binding: Binding } | null): { node: NodeDef; binding: Binding } | null {
  cx.at = { el, attr: null, shift: 0 };
  if (cx.keepsAttrs && ctx.tid >= 0 && el.attrs.some((a) => a.name.startsWith('data-sn-'))) cx.snAttrs.set(el, el.attrs.map((a) => ({ ...a })));
  // a link the build can see: same-page links (query-links.ts) are decided once the page is read
  if ((el.tagName === 'a' || el.tagName === 'area') && attr(el, 'href') != null) cx.hrefs.push({ el, prefixes: [{ s: attr(el, 'href')!.trim(), whole: true }], literal: true });
  if ((el.tagName === 'a' || el.tagName === 'area') && cx.opts.axisLists?.length) markAxisLink(cx, el);
  // a row of an unrolled loop: its item and index, as derived names over the constant list, on the
  // scope of the loop's writer (before a component's root takes its props from this scope). The
  // component's own loop: before its slot content or fill switches to its caller's scope (which
  // does not see the row), so a fill's placement sees it; a loop that is itself slot content: after.
  const row = cx.rowOf.get(el);
  const rowLets = (c: Ctx): Ctx => {
    // a loop that is the top of an outer row: the outer rows' items first, which its list reads
    const levels: RowInfo[] = [];
    for (let x: RowInfo | undefined = row; x; x = x.up) levels.unshift(x);
    for (const x of levels) {
      // the list once per loop, for its diagnostics and types; each row's item is its value, which the first
      // pass computed (inlining the list into every row would make the page module grow with rows × list)
      if (!cx.listCompiled.has(x.tpl)) {
        cx.listCompiled.add(x.tpl);
        if (!expr(cx, x.tpl, 'data-sn-for', c.scope, { mode: 'value' }, x.list, x.offset).ok) return c;
      }
      const fixed = { usesEl: false, usesIndex: false, resource: null, src: null };
      const lets: LetEntry[] = [{ name: x.item, code: `(${jsLiteral(x.value)})`, deps: [], ...fixed }];
      if (x.index) lets.push({ name: x.index, code: String(x.k), deps: [], ...fixed });
      c = { ...c, scope: { ...c.scope, lets: [...(c.scope.lets ?? []), ...lets] } };
    }
    return c;
  };
  // (a loop among the children a fill's `<slot>` places: after their scope too, the component's at the placement)
  const ownLoop = !!row && !cx.slotOf.has(row.tpl) && !cx.childrenOf.has(row.tpl);
  if (row && ownLoop) ctx = rowLets(ctx);
  // the children a fill's `<slot>` places: the component's markup, in its scope at the placement (before the
  // components whose markup starts here take their props from it), and a row of their own loop in it
  const placed = cx.childrenOf.get(el);
  if (placed) ctx = { ...ctx, scope: fillAt(cx, placed, instOf(cx, el))?.at ?? ctx.scope };
  const placedRow = !!row && cx.childrenOf.has(row.tpl);
  if (placedRow) ctx = rowLets(ctx);
  // a component whose root is not one plain element: its markup starts here (a chain's template, a
  // fill), or an outer component's whose root this is: their scopes, outer first, each in its caller's
  // (its instance: the nearest row or expanded instance it is in, for a chain's branch below a row's top too)
  // slot content (a row or a branch of it) where another component's markup starts: its writer's scope and
  // rows first, which that component's tag was written in, as for a plain root (not a fill that is a root:
  // the slot's owner starts there, in the scope of its own tag)
  const slot = cx.slotOf.get(el);
  const starts = cx.scopeStart.get(el) ?? [];
  const inSlot = !!slot && starts.length > 0 && !starts.includes(slot) && !cx.fillOf.has(el);
  if (inSlot && slot.caller) ctx = { ...ctx, scope: slot.caller };
  // the same for a fill that is the root of a component whose tag was itself written in slot content (a slot
  // root with a named fill, in a row or a branch of another component's slot content): that writer's scope and rows
  // (not a component tag that is itself a fill: its caller is its placement's, `tagFill`)
  const outerSlot = !inSlot && starts.length > 0 && !!slot && starts.includes(slot) && !cx.fillOf.has(starts[0]!.host) ? starts[0]!.hostSlot ?? cx.writtenIn.get(el) : undefined;
  if (outerSlot?.caller) ctx = { ...ctx, scope: outerSlot.caller };
  const early = inSlot || !!outerSlot?.caller;
  if (early && row && !ownLoop && !placedRow) ctx = rowLets(ctx);
  // (switched to the writer's scope here: each component's caller is the scope the walk has, not its tag's slot)
  for (const u of starts) ctx = { ...ctx, scope: markupOf(cx, u, ctx.scope, instOf(cx, el), early) };
  // slot content sees the scope of the caller that wrote it
  if (slot?.head && !slot.caller) headMarkup(cx, slot, ctx.scope);
  // an unfilled placement: its `data-sn-with`, compiled for its diagnostics and types
  const dflt = cx.defaultOf.get(el);
  // a default that is a component's root, placed in that component's own markup: in its scope, below
  const own = dflt && cx.useOf.get(el) && cx.origins.get(dflt[0]!.el)?.file === cx.origins.get(cx.useOf.get(el)!.template)?.file;
  if (dflt && !own) fillScope(cx, dflt, ctx.scope, null, instOf(cx, el));
  // a fill of a slot that passes data: its writer's scope and `$slot`, the values its placement passes here
  // (a component tag that is the fill: its root, whose props and the tag's attributes read `$slot`)
  const fill = cx.fillOf.get(el) ?? (cx.useOf.has(el) ? cx.fillOf.get(cx.useOf.get(el)!.host) : undefined);
  if (fill) ctx = { ...ctx, scope: fillScope(cx, fill, ctx.scope, slot ?? null, instOf(cx, el)) };
  else if (slot?.caller && !inSlot) ctx = { ...ctx, scope: slot.caller };
  if (row && !ownLoop && !placedRow && !early) ctx = rowLets(ctx);
  // a fill's case template, or the children it places (tree slots): the scope they are compiled in
  const caseScope = cx.caseScopes.get(el);
  if (caseScope) ctx = { ...ctx, scope: caseScope };
  const base = ctx.scope;
  // a component used inside itself: an instance of its shared definition
  const point = cx.points.get(el);
  if (point) return recursionPoint(cx, el, point, ctx, index);
  // text without an element
  if (el.tagName === 'template' && attr(el, 'data-sn-text') !== undefined) return textNode(cx, el, ctx, index);
  // a tree placement in a shared definition: a choice between its default and the fills passed down
  if (el.tagName === 'slot' && cx.runtimeSlots.has(el)) return runtimePlacement(cx, el, ctx, index);

  // a component's root: its markup sees the props only
  const use = cx.useOf.get(el);
  const callerCtx = use ? ctx : null;
  if (use && !use.layout) ctx = { ...ctx, scope: use.head ? headMarkup(cx, use, base) : componentScope(cx, use, ctx.scope) };
  if (dflt && own) fillScope(cx, dflt, ctx.scope, null, instOf(cx, el));
  switch (el.tagName) {
    case 'sn-resource': resource(cx, el, ctx); return null;
    case 'sn-sync': sync(cx, el, ctx); return null;
    case 'sn-event': report(cx, el, null, 'SN102', '`<sn-event>` must be a child of `<sn-sync>`', 0); cx.remove.push(el); return null;
  }
  if (el.tagName.startsWith('sn-')) {
    report(cx, el, null, 'SN101', `\`<${el.tagName}>\` is not a sinter element.${didYouMean(el.tagName, ['sn-resource', 'sn-sync', 'sn-event', 'sn-component'])}`, 0);
  }

  const sn = el.attrs.filter((a) => a.name.startsWith('data-sn-'));
  const get = (n: string) => { const name = snName(n); for (const a of sn) if (a.name === name) return a.value; return undefined; };
  const has = (n: string) => { const name = snName(n); for (const a of sn) if (a.name === name) return true; return false; };

  // unknown attributes
  // with the names `declaration()` gives `data-sn-props` for the compiler (the old names are reported there)
  for (const a of sn) {
    if (KNOWN_SN.has(a.name) || a.name.startsWith('data-sn-on-') || a.name.startsWith('data-sn-debounce-')) continue;
    const retired = RETIRED[a.name];
    if (retired) { report(cx, el, a.name, 'SN101', `\`${a.name}\` ${retired}`, 0); continue; }
    const by = SET_BY_SINTER[a.name];
    if (by) { report(cx, el, a.name, 'SN101', `\`${a.name}\` is set by sinter (${by}): style it with \`[${a.name}]\`, do not write it`, 0); continue; }
    report(cx, el, a.name, 'SN101', `\`${a.name}\` is not a sinter attribute.${didYouMean(a.name, [...KNOWN_SN, 'data-sn-on-click'])}`, 0);
  }

  if (has('layout') && !use?.layout) report(cx, el, 'data-sn-layout', 'SN101', `\`data-sn-layout\` ${RETIRED['data-sn-layout']}`, 0);
  if (has('props') && el.tagName === 'html') report(cx, el, 'data-sn-props', 'SN318', '`data-sn-props` on `<html>` belongs to a layout file (`src/layouts/<name>.html`); a page takes no props', 0);
  for (const n of ['props', 'component', 'head', 'emits']) {
    // the old names, written outside a component file: renamed, whatever the place
    if ((n === 'component' || n === 'head') && has(n)) { report(cx, el, `data-sn-${n}`, 'SN101', `\`data-sn-${n}\` ${RETIRED[`data-sn-${n}`]}`, 0); continue; }
    if (has(n) && !(n === 'props' && el.tagName === 'html')) report(cx, el, `data-sn-${n}`, 'SN102', `\`data-sn-${n === 'emits' ? n : 'props'}\` belongs on the \`<template>\` of a component file (\`src/components/<name>.html\`)${n === 'props' ? ', or on the `<html>` of a layout file' : ''}`, 0);
  }
  if (has('early') && !cx.useOf.get(el)) report(cx, el, 'data-sn-early', 'SN102', '`data-sn-early` goes on a component\'s tag, `<tag-cloud data-sn-early="off">`', 0);
  if (has('path') && el.tagName !== 'html') report(cx, el, 'data-sn-path', 'SN102', '`data-sn-path` belongs on `<html>`', 0);
  if (has('remember') && el.tagName !== 'html') report(cx, el, 'data-sn-remember', 'SN102', '`data-sn-remember` belongs on `<html>`', 0);
  // the page needs a session (src/signed-in.ts): checked against the page's APIs once they are known (`signedInGuard`)
  if (has('signed-in')) {
    const v = get('signed-in')!.trim();
    if (el.tagName !== 'html') report(cx, el, 'data-sn-signed-in', 'SN102', '`data-sn-signed-in` belongs on `<html>` (or a layout\'s tag on a page): it guards the whole page', 0);
    else if (!v) cx.signedIn = { el, f: null };
    else {
      const r = expr(cx, el, 'data-sn-signed-in', ctx.scope, { mode: 'value' });
      const other = r.deps.find((d) => d !== '$url' && !d.startsWith('$url.'));
      if (other) report(cx, el, 'data-sn-signed-in', 'SN347', `\`data-sn-signed-in\` reads only \`$url\` (the early script decides it before anything paints), not \`${other.replace(/^\$s\d+\./, '')}\``, 0);
      else if (r.ok) cx.signedIn = { el, f: cx.fn(r.code) };
    }
  }
  if (has('prefetch')) {
    if (el.tagName !== 'html') report(cx, el, 'data-sn-prefetch', 'SN102', '`data-sn-prefetch` belongs on `<html>`: it keeps other pages from prefetching or prerendering this one', 0);
    else if (get('prefetch')!.trim() !== 'off') report(cx, el, 'data-sn-prefetch', 'SN401', '`data-sn-prefetch` takes `off`; prefetching is on without the attribute', 0);
    else cx.prefetchOff = true;
  }
  // kept across a swap (docs/proposals/swap-navigation.md §3): one element of the page; its nodes are numbered
  // from its name (the children loop), and the next page's code takes them over; the marker stays in the HTML
  if (has('permanent')) {
    const name = get('permanent')!.trim(), clash = cx.permanentNames.find((n) => n !== name && keptBase(n) === keptBase(name));
    if (!/^[A-Za-z][\w-]*$/.test(name)) report(cx, el, 'data-sn-permanent', 'SN346', '`data-sn-permanent` takes a name (letters, digits, `-` and `_`), the same on each page that keeps the element', 0);
    else if (ctx.tid >= 0) report(cx, el, 'data-sn-permanent', 'SN346', '`data-sn-permanent` cannot be inside a `<template>`: a kept element is one element of the page', 0);
    else if (['html', 'head', 'body'].includes(el.tagName) || (() => { for (let p: P5Node | null = el; p; p = (p as P5Element).parentNode as P5Node | null) if (isElement(p) && p.tagName === 'head') return true; return false; })()) report(cx, el, 'data-sn-permanent', 'SN346', `\`data-sn-permanent\` belongs on an element of the body: \`<${el.tagName}>\` is the page's own`, 0);
    else if (cx.keptDepth > 1) report(cx, el, 'data-sn-permanent', 'SN346', '`data-sn-permanent` cannot be inside another kept element: the outer one is kept with everything in it', 0);
    else if (cx.permanentNames.includes(name)) report(cx, el, 'data-sn-permanent', 'SN346', `\`data-sn-permanent="${name}"\` is on two elements of this page`, 0);
    else if (clash) report(cx, el, 'data-sn-permanent', 'SN346', `\`${name}\` and \`${clash}\` get the same range of ids: rename one`, 0);
    else {
      cx.permanentNames.push(name);
      cx.permanentEls.push(el);
      // SN541: media inside whose playback is bound: the next page's code writes it again (a jump, a pause)
      const media = (n: P5Element) => {
        for (const c of [...n.childNodes, ...((n as P5Element & { content?: P5Element }).content?.childNodes ?? [])]) {
          if (!isElement(c)) continue;
          if (c.tagName === 'audio' || c.tagName === 'video') {
            for (const a of c.attrs) {
              const m = a.name === 'data-sn-attr' && /\b(currentTime|paused|volume|muted|playbackRate)\s*:/.exec(a.value);
              if (m) report(cx, c, a.name, 'SN541', `\`${m[1]}\` of a \`<${c.tagName}>\` in a kept element is bound: the next page's code sets it again when a link swaps it in, which interrupts playback`, 0, 'leave playback to the element (its controls, or a handler that calls play() and pause()); bind its src, which changes only for another track');
            }
          }
          media(c);
        }
      };
      media(el);
      // its source, where it was written: one markup on every page that keeps it (checked across the pages by the build)
      const o = cx.origins.get(el), loc = el.sourceCodeLocation, text = (o?.src ?? '').slice(loc?.startOffset ?? 0, loc?.endOffset ?? 0);
      cx.keptSource.set(name, `${o?.file ?? cx.opts.file}:${loc?.startOffset ?? 0}:${hashText(text)}`);
      // a slot in it: each page fills it, so its numbering would follow the page (reported if it binds)
      if (/<slot\b/i.test(text)) cx.keptSlot.add(name);
    }
  }
  if (has('wait') && get('wait')!.trim() !== 'off') report(cx, el, 'data-sn-wait', 'SN401', '`data-sn-wait` takes `off`: what follows the box shows at once instead of waiting for the list\'s first rows', 0);
  // a page or a link the swap leaves to the browser: on `<html>` the build records it, on a link it stays
  if (has('swap')) {
    if (el.tagName !== 'html' && el.tagName !== 'a' && el.tagName !== 'area') report(cx, el, 'data-sn-swap', 'SN102', '`data-sn-swap` belongs on `<html>` (links to the page load it) or on a link (it loads its page)', 0);
    else if (get('swap')!.trim() !== 'off') report(cx, el, 'data-sn-swap', 'SN401', '`data-sn-swap` takes `off`; with `sinter({ swap: true })` links swap without the attribute', 0);
    else if (el.tagName === 'html') cx.swapOff = true;
  }

  // embedded data
  if (has('resource')) {
    if (el.tagName !== 'script' || attr(el, 'type') !== 'application/json') {
      report(cx, el, 'data-sn-resource', 'SN102', '`data-sn-resource` must be on a `<script type="application/json">`', 0);
    } else {
      const name = get('resource')!;
      if (!cx.page.resources.has(name)) {
        report(cx, el, 'data-sn-resource', 'SN301', `resource \`${name}\` is not declared on this page.${didYouMean(name, cx.page.resources.keys())}`, 0);
      } else if (ctx.tid >= 0) {
        report(cx, el, 'data-sn-resource', 'SN102', 'embedded data cannot be inside a `<template>`', 0);
      } else {
        const id = cx.nextId++;
        cx.embedded.set(name, id);
        setAttr(el, 'data-sn', String(id));
        // its `<` as `<`, which JSON reads back the same (it stands only inside strings there): no text inside
        // the data looks like a tag, `</head>` or `<script` (a text search of the page, Vite's or a server's, would take it for one)
        for (const c of el.childNodes) if (c.nodeName === '#text') (c as { value: string }).value = (c as { value: string }).value.replace(/</g, '\\u003c');
      }
    }
    stripSn(el);
    return null;
  }

  // a `<meta name|property|itemprop>`: its `content` binds (a per-page description, `og:title`); nothing else of a meta does
  const meta = el.tagName === 'meta' && sn.length ? metaBindable(cx, el, sn) : null;
  if (meta === false) { stripSn(el); return null; }
  // the canonical link of a page whose path is a pattern, which the compiler adds (`canonical()`): its `href` is `$canonical`
  if (sn.length && !meta && el !== cx.canonicalLink && UNSAFE_ELEMENTS.has(el.tagName.toLowerCase())) {
    report(cx, el, sn[0]!.name, 'SN207', `\`<${el.tagName}>\` cannot carry sinter bindings`, 0);
    stripSn(el);
    return null;
  }

  const node: NodeDef = { tag: el.tagName, p: ctx.stateIdx, b: [] };
  if (ctx.scope.component?.late) cx.lateNodes.add(node);
  const inDialog = ctx.dialog || el.tagName === 'dialog';
  if (inDialog) node.dl = 1;
  const inForm = ctx.form || el.tagName === 'form';
  const nodeIdx = ctx.list.length;
  // a layout's `<html>`: the page's state (on the tag) is the caller's, which its props and slot content see
  if (use?.layout) {
    const caller = attr(use.host, 'data-sn-state') !== undefined ? stateOf(cx, use.host, node, ctx.scope) : ctx.scope;
    ctx = { ...ctx, scope: componentScope(cx, use, caller) };
  }
  let scope = ctx.scope;
  let result: { node: NodeDef; binding: Binding } | null = null;

  // state
  if (has('state')) scope = stateOf(cx, el, node, scope);

  // a form whose markup reads `$error`: the form's last failed send, as a state field of the form
  // (merged into its own `data-sn-state`); the runtime sets it when the send fails, null when sent again
  if (el.tagName === 'form' && readsFormError(el, (e) => cx.useOf.get(e)?.host)) {
    cx.features.add('fields');
    let entry = node.state !== undefined ? scope.states.at(-1)! : null;
    if (entry) {
      const init = cx.fns[node.state!]!;
      node.state = cx.fn(`($) => Object.assign((${init})($), { $error: null })`, { el, attr: 'data-sn-state', shift: 0, parts: [{ code: init, site: cx.fnAt[node.state!] ?? null }] });
      entry.names.add('$error');
      cx.stateInits.find((x) => x.sid === entry!.sid)!.fields.push({ key: '$error', code: '($) => (null)', deps: [] });
    } else {
      const sid = cx.nextSid++;
      node.state = cx.fn('($) => ({ $error: null })', { el, attr: null, shift: 0 });
      node.sid = sid;
      cx.stateAt.set(sid, { site: { el, attr: null, shift: 0 }, fields: new Map() });
      entry = { sid, names: new Set(['$error']) };
      scope = { ...scope, states: [...scope.states, entry] };
      cx.stateInits.push({ sid, fields: [{ key: '$error', code: '($) => (null)', deps: [] }], persist: null });
    }
    if (cx.checking) {
      // its own frame, inside the state's: typed as the error or null
      const e2 = { sid: entry.sid, names: new Set(['$error']) };
      cx.frameOf.set(e2, cx.checkFrames.length);
      cx.checkFrames.push({ kind: 'formError' });
      scope = { ...scope, states: [...scope.states, e2] };
    }
  }

  // a component's root: its state, where its script's refs find the instance
  if (use && node.sid !== undefined) { touch(cx, use); use.sid = node.sid; }
  // derived names: the element and its subtree read them like state
  if (has('let')) scope = lets(cx, el, scope);

  // keys move a mark through a list of options (see src/options.ts): the attribute stays, for the runtime
  if (has('options')) {
    const list = get('options')!.trim();
    const type = attr(el, 'type')?.trim().toLowerCase() ?? 'text';
    const text = el.tagName === 'textarea' || (el.tagName === 'input' && !/^(button|submit|reset|checkbox|radio|image|file|color|range|hidden)$/.test(type));
    if (el.tagName === 'select' || (el.tagName === 'input' && !text) || el.tagName === 'template') report(cx, el, 'data-sn-options', 'SN102', '`data-sn-options` belongs on a text field with suggestions, or on the element that holds the options (a menu, a list)', 0);
    else if (list && !/^[A-Za-z][\w-]*$/.test(list)) report(cx, el, 'data-sn-options', 'SN401', '`data-sn-options` takes the literal `id` of the list, or nothing: the options inside the element, else the nearest list around it', 0);
    else {
      if (text) {
        setAttr(el, 'role', 'combobox');
        setAttr(el, 'aria-autocomplete', 'list');
      } else if (attr(el, 'tabindex') == null) setAttr(el, 'tabindex', '0');
      if (list) setAttr(el, 'aria-controls', list);
      cx.features.add('options');
    }
  }

  const isTemplate = el.tagName === 'template';
  // raw text: the parser reads no elements or comments in `<textarea>` and `<title>`, so no anchor can mark a list there
  if (el.tagName === 'textarea' || el.tagName === 'title') {
    const text = el.childNodes.map((c) => (c as DefaultTreeAdapterMap['textNode']).value ?? '').join('');
    const m = /<template\b[^>]*\bdata-sn-(for|if|else|text)\b|<sn-component\b/.exec(text);
    if (m) report(cx, el, null, 'SN106', `${m[1] ? `a \`<template data-sn-${m[1]}>\`` : '`<sn-component>`'} inside \`<${el.tagName}>\` is text to the HTML parser: it renders nothing`, 0, el.tagName === 'title' ? 'bind the whole title: `data-sn-text` on the `<title>`' : 'bind the whole value: `data-sn-model` or `data-sn-attr="{ value: … }"` on the `<textarea>`');
  }

  for (const n of ['for', 'if', 'else'] as const) {
    if (has(n) && !isTemplate) report(cx, el, `data-sn-${n}`, 'SN102', `\`data-sn-${n}\` must be on a \`<template>\`${n === 'for' ? ' (or on `<html>`: the page once per entry)' : ''}`, 0);
  }
  if (has('key') && !(isTemplate && has('for'))) report(cx, el, 'data-sn-key', 'SN102', '`data-sn-key` belongs on a `<template data-sn-for>`', 0);

  // a layout's `<body>`: first the handlers of the page's tag, in the page's scope
  const page = cx.layoutBody.get(el);
  if (page?.bodyHandlers && page.caller) bindings(cx, page.bodyHandlers, node, page.caller, { ...ctx, scope: page.caller }, page);
  bindings(cx, el, node, scope, ctx);
  // a component's root: the caller's attributes on its tag, in the caller's scope
  if (use && !use.head) bindings(cx, use.host, node, use.caller!, { ...callerCtx!, scope: use.caller! }, use);
  // a branch of a chain root, a fill that is a root, the root of a component tag that is a root: the tags' attributes too
  for (const u of cx.landing.get(el) ?? []) if (u.caller) bindings(cx, u.host, node, u.caller, { ...ctx, scope: u.caller }, u);
  // a component with a script: its object, created per instance with the live props
  const script = use ? cx.componentFiles.get(use.name)?.script : null;
  if (use && script) {
    const local = `$cm$${use.name.replace(/-/g, '_')}`;
    const exported = cx.componentFiles.get(use.name)!.exported;
    if (exported === null) report(cx, use.template, null, 'SN312', `the script of \`<${use.name}>\` (\`${script}\`) exports no class \`${pascalName(use.name)}\` and no default export`, 0, `\`export class ${pascalName(use.name)} extends ${pascalName(use.name)}Component { … }\``);
    const lz = cx.opts.lazyScript?.(script) ?? null;
    cx.scripts.set(use.name, { module: script, local, name: exported ?? 'default', ...(lz ? { lazy: lz.lazy } : {}), ...(lz?.of ? { of: lz.of } : {}) });
    cx.features.add('components');
    const props = (scope.lets ?? []).filter((l) => l.prop);

    // what the script can write: each field of the root's state (`this.state.n = …` marks that one), its names in the order of `w`
    const keys = node.sid !== undefined ? [...stateKeys(attr(use.root, 'data-sn-state') ?? '{}')] : [];
    const writes = keys.map((k) => `$s${node.sid}.${k}`);
    const code = `($) => [${local}, { ${props.map((l) => `${JSON.stringify(l.name)}: (${l.code})`).join(', ')} }, ${JSON.stringify(keys)}]`;
    const cmp = devBinding(cx, { k: 'cmp', f: cx.fn(code, { el, attr: null, shift: 0 }), d: [...new Set(props.flatMap((l) => l.deps))].sort(), ...(writes.length ? { w: writes } : {}) });
    node.b.push(cmp);
    const file = cx.componentFiles.get(use.name)!;
    if (file.early && !file.earlyDefault) report(cx, use.template, null, 'SN312', `the early renderer of \`<${use.name}>\` (\`${file.early}\`) has no default export`, 0, '`export default function (root: Element, props) { … }`: it fills the component\'s root before the page module loads');
  }
  // `data-sn-ref="name"`: an element of a component's markup, for its script (`this.refs.name`)
  if (has('ref')) ref(cx, el, scope, node);
  // lazy packages: loaded when the element is rendered, fetched with the page
  if (has('import')) lazyImport(cx, el, node);
  if (has('preload')) for (const spec of lazyNames(cx, el, 'data-sn-preload')) cx.preloads.add(spec);

  // templates
  let content: { tid: number; scope: Scope } | null = null;
  if (isTemplate && (has('for') || has('if'))) cx.snSource.set(el, get(has('for') ? 'for' : 'if')!);
  if (isTemplate && (has('if') || has('else')) && inElseIfChain(el)) cx.chainEls.add(el);
  if (isTemplate && has('for')) content = forTemplate(cx, el, node, scope, get('for')!, get('key'));
  else if (isTemplate && has('if')) {
    // a list's empty state: its condition is the compiler's, over what the list already reads (compiled quietly: the
    // list reported its own problems), and no `data-sn-else` follows it
    const empty = cx.emptyOf.get(el);
    // an else-if (`<template data-sn-else data-sn-if="q">`): a branch of its own, shown where no branch before it
    // holds and `q` does, so a chain shows one branch at most; `q` is checked where none before it holds
    const elseIf = !empty && has('else');
    if (elseIf && get('else')) report(cx, el, 'data-sn-else', 'SN401', '`data-sn-else` takes no value; an else-if is `<template data-sn-else data-sn-if="…">`', 0);
    if (elseIf && !prevIf) report(cx, el, 'data-sn-else', 'SN102', '`data-sn-else` must be on a `<template>` directly after a `data-sn-if` template, or after a `data-sn-for` (the list\'s empty state)', 0);
    const prior = elseIf && prevIf ? cx.chainOf.get(prevIf.binding) : undefined;
    const r = empty ? emptyExpr(cx, el, empty.list, scope) : expr(cx, el, 'data-sn-if', prior ? guarded(cx, scope, `!(${prior.src})`) : scope, { mode: 'value', cond: true });
    const tid = newTemplate(cx);
    const own = prior ? { code: `($) => !(${prior.inner}) && (${r.inner})`, deps: [...new Set([...prior.deps, ...r.deps])].sort() } : r;
    const b = devBinding(cx, { k: 'if', f: cx.fn(own.code), d: own.deps, x: tid, ...usesEl(r) });
    if (!empty) cx.chainOf.set(b, prior
      ? { inner: `(${prior.inner}) || (${r.inner})`, deps: own.deps, src: `(${prior.src}) || (${get('if')})`, elseIf: true }
      : { inner: r.inner, deps: r.deps, src: `(${get('if')})`, elseIf: false });
    if (r.usesEl) report(cx, el, 'data-sn-if', 'SN213', '`$el` in a `data-sn-if`: the condition is marked by comments in the page, so there is no element to read', 0, 'read the element in a binding inside the template, or move the condition onto an element with `data-sn-show`');
    node.b.push(b);
    if (empty) content = { tid, scope };
    else {
      result = { node, binding: b };
      const cond = prior ? `!(${prior.src}) && (${get('if')})` : cx.branchGuard.get(el) ?? `(${get('if')})`;
      // (what a `data-sn-else` after it is checked under the negation of: every branch of the chain so far)
      if (cx.checking) cx.branchGuard.set(b, prior ? `(${prior.src} || (${get('if')}))` : cond);
      content = { tid, scope: guarded(cx, scope, cond) };
    }
  } else if (isTemplate && has('else')) {
    if (get('else')) report(cx, el, 'data-sn-else', 'SN401', '`data-sn-else` takes no value; an else-if is `<template data-sn-else data-sn-if="…">`', 0);
    if (!prevIf) report(cx, el, 'data-sn-else', 'SN102', '`data-sn-else` must be on a `<template>` directly after a `data-sn-if` template, or after a `data-sn-for` (the list\'s empty state)', 0);
    const tid = newTemplate(cx);
    // after an else-if: shown where no branch of the chain holds (the binding before it is the else-if's own)
    const chain = prevIf ? cx.chainOf.get(prevIf.binding) : undefined;
    if (chain?.elseIf) node.b.push(devBinding(cx, { k: 'if', f: cx.fn(`($) => !(${chain.inner})`), d: chain.deps, x: tid }));
    else {
      node.b.push(devBinding(cx, { k: 'else', x: tid }));
      if (prevIf) prevIf.binding.y = nodeIdx;
    }
    const before = prevIf && cx.branchGuard.get(prevIf.binding);
    content = { tid, scope: before ? guarded(cx, scope, `!${before}`) : scope };
  }

  const defRoot = cx.defRoots.get(el);
  if (defRoot) defRoot.node = node;
  const hasDirectives = node.b.length > 0 || node.state !== undefined || !!defRoot;
  if (hasDirectives) {
    if (ctx.tid < 0) {
      node.id = cx.nextId++;
      setAttr(el, 'data-sn', String(node.id));
      cx.paints.push({ el, node });
    } else {
      node.path = [...ctx.path, index];
      cx.tplEls.set(node, el);
    }
    if (cx.opts.dev) (node as NodeDef & { src?: string }).src = position(cx, el);
    ctx.list.push(node);
    if (content) cx.anchorEls.set(node, el);
    if (content && isTemplate && has('for')) spaceFor(cx, el, node, ctx);
  }
  stripSn(el);

  if (content) {
    if (inDialog || cx.dlTemplates.has(ctx.tid)) cx.dlTemplates.add(content.tid);
    const t = cx.templates[content.tid]!, d0 = cx.diagnostics.length;
    walkChildren(cx, (el as P5Template).content, { scope: content.scope, list: t.nodes, tid: content.tid, path: [], stateIdx: -1, form: inForm });
    const said = reportedSince(cx.diagnostics, d0);
    if (said) cx.tplDiags.set(content.tid, said);
  } else if (isTemplate) {
    if (hasSnDeep((el as P5Template).content)) {
      report(cx, el, null, 'SN102', 'directives inside a `<template>` need `data-sn-for` or `data-sn-if` on it', 0);
    }
  } else {
    walkChildren(cx, el, {
      ...ctx, scope, dialog: inDialog, form: inForm,
      stateIdx: node.state !== undefined && hasDirectives ? nodeIdx : ctx.stateIdx,
      path: ctx.tid >= 0 ? [...ctx.path, index] : ctx.path,
    });
  }
  return result;
}

/**
 * The bindings, handlers and action of an element's attributes. For a component's root, it runs
 * twice: for the root's own attributes in the component's scope, and for the tag's (`use`) in
 * the caller's, onto the same node.
 */
export function bindings(cx: Compiler, el: P5Element, node: NodeDef, scope: Scope, ctx: Ctx, use?: Use) {
  const sn = el.attrs.filter((a) => a.name.startsWith('data-sn-'));
  const get = (n: string) => { const name = snName(n); for (const a of sn) if (a.name === name) return a.value; return undefined; };
  const has = (n: string) => { const name = snName(n); for (const a of sn) if (a.name === name) return true; return false; };
  const valueB = (k: 'text' | 'show', name: string) => {
    const r = expr(cx, el, name, scope, { mode: 'value', ...(k == 'show' ? { cond: true } : {}) });
    if (r.ok) node.b.push(devBinding(cx, { k, f: cx.fn(r.code), d: r.deps, ...usesEl(r), s: selection(cx, scope, attr(el, name) ?? '', r.ast, r) }));
  };
  // the first pass of a prerendered page: which bindings each value attribute made, for `collectConstants`
  const source = (name: string, f: () => void) => {
    if (!collecting(cx)) { f(); return; }
    const b0 = node.b.length, d0 = cx.diagnostics.length;
    f();
    cx.attrSources.push({ src: el, node, attr: name, bindings: node.b.slice(b0), noted: cx.diagnostics.slice(d0).some((d) => d.code !== 'SN513' && !ofSource(d)) });
  };
  if (has('text')) source('data-sn-text', () => valueB('text', 'data-sn-text'));
  if (has('show')) source('data-sn-show', () => valueB('show', 'data-sn-show'));
  // the morph across a navigation: the name is kept on the element, the transition feature uses it
  if (has('transition')) {
    const r = expr(cx, el, 'data-sn-transition', scope, { mode: 'value' });
    if (r.ok) { node.b.push(devBinding(cx, { k: 'attr', n: 'data-sn-vt', f: cx.fn(r.code), d: r.deps, ...usesEl(r) })); cx.features.add('transition'); }
  }
  if (has('attr')) source('data-sn-attr', () => attrBinding(cx, el, node, scope));
  if (has('href')) source('data-sn-href', () => hrefBinding(cx, el, node, scope, use));
  if (has('class')) source('data-sn-class', () => objectBinding(cx, el, node, scope, 'class'));
  if (has('style')) source('data-sn-style', () => objectBinding(cx, el, node, scope, 'style'));
  if (has('with') && !use) {
    if (!el.tagName.includes('-')) report(cx, el, 'data-sn-with', 'SN102', '`data-sn-with` is for custom elements only; use `data-sn-attr`', 0);
    else objectBinding(cx, el, node, scope, 'prop');
  }
  if (has('model') && use) componentModel(cx, use, node, scope);
  // with `data-sn-debounce` and no action, the model writes once the field pauses (below)
  else if (has('model')) model(cx, el, node, scope, get('persist'), (duration(get('model-debounce') ?? '', 'ms') ?? 0) > 0);
  else if (has('persist') && !has('state')) report(cx, el, 'data-sn-persist', 'SN102', '`data-sn-persist` needs `data-sn-model` or `data-sn-state` on the same element', 0);
  // a component that emits `change`, used without a model: its root marks a `change` from inside it as its own
  // (`snOwned`), so the model of a component around it does not take it as it bubbles on. Not one a handler on
  // this tag emits, nor the caller's slot content (`emitAt`): that is the caller's (docs/components.md, Custom inputs)
  if (!has('model') && use && !use.layout && use.emits?.some((m) => m.name === 'change')) {
    node.b.push(devBinding(cx, { k: 'on', n: 'change', f: cx.fn(`($) => { const e = $.$event; if (e instanceof CustomEvent && !(${callerEmit(useDepth(use))})) e.snOwned ??= $.$el; }`) }));
  }

  const methods = METHODS.filter((m) => has(m));
  const isCall = has('call');
  // `data-sn-debounce` delays an action's trigger; `data-sn-model-debounce` a model's write (the pause in place of
  // the typing pause: the write is not typing, so a resource over it loads at once and a model on `$url` is one
  // history entry); a handler waits by `data-sn-debounce-<event>`
  if (has('model-debounce')) {
    const ms = duration(get('model-debounce')!, 'ms'), modelB = !use ? node.b.find((b) => b.k === 'model') : undefined;
    if (ms === null) report(cx, el, 'data-sn-model-debounce', 'SN401', `\`data-sn-model-debounce\` takes ${DURATION}, or milliseconds (\`300\`)`, 0);
    else if (use) { /* a component's tag: reported with its other attributes, `cannot be on a component's tag` */ }
    else if (!modelB) report(cx, el, 'data-sn-model-debounce', 'SN102', '`data-sn-model-debounce` needs `data-sn-model` on the same element', 0);
    else if (ms > 0) { modelB.ms = ms; cx.features.add('debounce'); }
  }
  if (!methods.length && !isCall && has('debounce')) {
    const events = [...new Set(sn.filter((a) => a.name.startsWith('data-sn-on-')).map((a) => a.name.slice('data-sn-on-'.length)))];
    const ms = get('debounce')!.trim();
    // what each part of the element takes instead, the model's only where it has none yet
    const parts = [
      ...(has('model') && !has('model-debounce') ? [`the model with \`data-sn-model-debounce="${ms}"\``] : []),
      ...(events.length ? [`${events.length > 1 ? 'the handlers' : 'the handler'} with ${events.map((e) => `\`data-sn-debounce-${e}="${ms}"\``).join(', ')}`] : []),
    ];
    report(cx, el, 'data-sn-debounce', 'SN102', parts.length
      ? `\`data-sn-debounce\` delays an action's trigger, and this element has none; delay ${parts.join(', and ')}`
      : '`data-sn-debounce` needs an action on the same element: a method attribute (`data-sn-post`, `-put`, …) or `data-sn-call`; a model waits with `data-sn-model-debounce`, a handler with `data-sn-debounce-<event>`', 0);
  }
  // `data-sn-debounce-<event>`: only that event's handler waits
  for (const a of sn) {
    if (!a.name.startsWith('data-sn-debounce-')) continue;
    const event = a.name.slice('data-sn-debounce-'.length);
    if (duration(a.value, 'ms') === null) report(cx, el, a.name, 'SN401', `\`${a.name}\` takes ${DURATION}, or milliseconds (\`300\`)`, 0);
    if (!has(`on-${event}`)) report(cx, el, a.name, 'SN102', `\`${a.name}\` needs a \`data-sn-on-${event}\` handler on the same element`, 0);
  }
  for (const a of sn) {
    if (!a.name.startsWith('data-sn-on-')) continue;
    const event = a.name.slice('data-sn-on-'.length);
    // `keydown-<modifiers->key`: a key filter on keydown or keyup
    const kf = /^(key(?:down|up))-(.*)$/s.exec(event);
    const filter = kf ? keyFilter(cx, el, a.name, kf[2]!) : undefined;
    if (filter === null) continue;
    if (filter) cx.features.add('keys');
    // sinter's events before the `sn-` prefix: a component that emits one of these names keeps it
    if (UNPREFIXED[event] && !use?.emits?.some((m) => m.name === event)) {
      report(cx, el, a.name, 'SN101', `\`${a.name}\` is renamed to \`data-sn-on-${UNPREFIXED[event]}\`, as sinter's events are all \`sn-…\``, 0);
      continue;
    }
    // `sn-navigate`: sinter's, for every navigation while the element is on the page (navigate.ts finds the
    // element by this mark, which stays in the HTML)
    if (event === 'sn-navigate') { cx.features.add('navigate'); setAttr(el, 'data-sn-navigate', ''); }
    if (!kf && !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(event)) {
      report(cx, el, a.name, 'SN101', `event names are lowercase kebab-case: \`${a.name}\``, 0);
      continue;
    }
    // a layout's tag: the page's `<body>` handlers, for DOM events and sinter's own
    if (use?.layout && !kf && !DOM_EVENTS.has(event) && !SINTER_EVENTS.includes(event)) {
      report(cx, el, a.name, 'SN315', `\`${event}\` is not an event the page's \`<body>\` hears: a layout's tag takes handlers for DOM events and sinter's \`sn-error\` and \`sn-dismiss\`.${didYouMean(event, [...SINTER_EVENTS, ...DOM_EVENTS])}`, 0,
        'a component tells the page with an event it declares: `data-sn-emits="{ \'delete-start\': Item }"` on its template, `emit(\'delete-start\', item)` in it, and the page handles it on the component\'s tag (`<item-row data-sn-on-delete-start="…">`) or an element around it, in the page\'s content');
    } else if (use && !use.layout && !kf && use.emits && !DOM_EVENTS.has(event) && !use.emits.some((m) => m.name === event)) {
      const names = use.emits.map((m) => m.name);
      report(cx, el, a.name, 'SN315', `\`<${use.name}>\` does not emit \`${event}\`; ${names.length ? `it declares ${names.map((x) => `\`${x}\``).join(', ')}` : 'it declares no events'}.${didYouMean(event, names)}`, 0);
    }
    // `$url` writes on `input` or `change`: a keystroke replaces (location.ts), but on a checkbox, radio or select it
    // is a choice, a new history entry (4), decided here, so it holds for untrusted events too (Playwright's
    // selectOption() dispatches them). A handler higher up hears both: there `input` replaces.
    const choice = (event === 'input' || event === 'change') && (el.tagName === 'select' || (el.tagName === 'input' && /^(checkbox|radio)$/i.test(attr(el, 'type') ?? '')));
    // sinter's own events (`sn-error`) carry a detail it made: none of the page's objects
    // a DOM event's `$event` is the browser's (unless the page emits one of that name: `applyAliases`)
    const base = kf ? kf[1]! : event;
    const r = expr(cx, el, a.name, scope, { mode: 'handler', magic: ['$event'], ...(use && !use.layout ? { onTag: useDepth(use) } : {}), ...(choice ? { urlKind: 4 } : {}), ...(SINTER_EVENTS.includes(event) ? { freshDetail: true } : {}), ...(DOM_EVENTS.has(base) ? { domEvent: base } : SINTER_EVENTS.includes(event) ? {} : { eventName: base }) });
    const ms = duration(get(`debounce-${event}`) ?? '', 'ms') ?? 0;
    if (ms > 0) cx.features.add('debounce');
    if (r.ok) node.b.push(devBinding(cx, { k: 'on', n: kf ? kf[1]! : event, f: cx.fn(r.code), w: r.writes, ...filter, ...(ms > 0 ? { ms } : {}) }));
    if (r.ok) waits(cx, el, event);
    if (r.ok && !(ms > 0) && prevents(r)) taken(cx, el, event);
  }

  if (methods.length > 1) report(cx, el, `data-sn-${methods[1]}`, 'SN102', 'an element can have only one method attribute', 0);
  if (methods.length && isCall) report(cx, el, 'data-sn-call', 'SN102', 'an element has one action: a method attribute or `data-sn-call`, not both', 0);
  if (methods.length) action(cx, el, node, scope, methods[0]!, get, !!ctx.form || el.attrs.some((x) => x.name === 'form'));
  else if (isCall) action(cx, el, node, scope, 'call', get);
  // a retired action (`data-sn-get`) has its own SN101: its options asking for an action would contradict it
  else if (!has('get')) for (const n of ACTION_ONLY) if (has(n) && n !== 'debounce') report(cx, el, `data-sn-${n}`, 'SN102', `\`data-sn-${n}\` needs an action on the same element: a method attribute (\`data-sn-post\`, \`-put\`, …) or \`data-sn-call\``, 0);
}

/**
 * `data-sn-model` on a component: the `value` prop (see `componentScope`) and a handler for its
 * `change` event that writes the detail back. Only the component's own event writes: a native
 * `change` bubbling from a control inside it is not a `CustomEvent`, and a component's `change` from inside it
 * is marked by that component's root first (`snOwned`); one a handler on that inner tag, or the slot content,
 * emits is the caller's (`emitAt`).
 */
function componentModel(cx: Compiler, use: Use, node: NodeDef, scope: Scope) {
  const host = use.host;
  const src = attr(host, 'data-sn-model')!;
  const r = analyze(src, scope, cx.page, { mode: 'value', report: reporter(cx, host, 'data-sn-model') });
  if (!r.ok) return;
  if (r.resource) { report(cx, host, 'data-sn-model', 'SN205', `\`data-sn-model\` cannot write to resource \`${r.resource}\`; copy the item into state with structuredClone()`, 0); return; }
  const url = r.path?.[0] === '$url';
  if (!r.path || !((r.path[0]!.startsWith('$s') || url) && r.path.length >= 2)) { report(cx, host, 'data-sn-model', 'SN203', '`data-sn-model` takes a state path or a URL parameter such as `q` or `$url.q`', 0); return; }
  if (url && attr(host, 'data-sn-persist') !== undefined) report(cx, host, 'data-sn-persist', 'SN102', '`data-sn-persist` on a `$url` model: the URL already keeps this value', 0);
  else if (attr(host, 'data-sn-persist') !== undefined) {
    report(cx, host, 'data-sn-persist', 'SN102', '`data-sn-persist` on a component: persist the state the model writes instead (`data-sn-persist` on its `data-sn-state`)', 0);
  }
  // a component's change pushes a history entry, as a select's does
  const h = expr(cx, host, 'data-sn-model', scope, { mode: 'handler', magic: ['$event'], urlKind: 4 }, `${src} = $event.detail`);
  if (!h.ok) return;
  // the first component root the event reaches marks it (`snOwned`): one marked by a component inside is not this
  // one's, nor one a handler on this tag or the caller's slot content emitted (`emitAt`: the caller's). A root that
  // is also an inner component's tag (a thin wrapper) takes the inner's, as the mark names this element, and what a
  // handler on that inner tag emits, as the handler's use is deeper than this one.
  const f = cx.fn(`($) => { const e = $.$event; if (e instanceof CustomEvent && !(${callerEmit(useDepth(use))}) && (!e.snOwned || e.snOwned === $.$el)) { e.snOwned = $.$el; (${h.code})($); } }`, { el: host, attr: 'data-sn-model', shift: 0 });
  node.b.push(devBinding(cx, { k: 'on', n: 'change', f, w: h.writes }));
}

/**
 * A use whose prop is a constant (`label: true`, or left out): a `data-sn-if` on that prop in the
 * component's markup is decided at build time. True: its content takes the template's place; false,
 * `undefined` and other falsy constants: it is dropped (a `data-sn-else` after it, the other way
 * round). Slot content and other components' markup are not the component's, and stay.
 */
export function foldConstants(cx: Compiler, use: Use, lets: LetEntry[]) {
  const value = new Map(lets.filter((l) => l.prop && CONST_PROP.test(l.code)).map((l) => [l.name, !FALSY_PROP.includes(l.code)]));
  foldIn(cx, use.root, value, use);
}

/** `foldConstants` in `parent`: each `data-sn-if` on a constant prop, decided. */
export function foldIn(cx: Compiler, parent: P5Parent, value: Map<string, boolean>, use: Use) {
  // a shared definition (a component used inside itself, a candidate of `<sn-component use>`): its props are each
  // instance's, given at run time; its tag gives none, which must not read as "left out"
  if (!value.size || cx.defHosts.has(use.host)) return;
  // with swaps on, a kept element is numbered alike on every page that keeps it, whatever each passes it (§3): a
  // component used in one, or one whose root is one, is not shaped by its constant props
  if (cx.opts.swap && [use.host, parent as P5Node].some((n) => { for (let p: P5Node | null = n; p; p = (p as P5Element).parentNode as P5Node | null) if (isElement(p) && attr(p, 'data-sn-permanent') !== undefined) return true; return false; })) return;
  const real = (c: P5Node) => isElement(c) || (c.nodeName === '#text' && (c as DefaultTreeAdapterMap['textNode']).value.trim() !== '');
  const contentOf = (t: P5Element) => (t as P5Template).content.childNodes;
  const place = (parent: P5Parent, at: number, count: number, nodes: P5Node[]) => {
    for (const n of nodes) (n as { parentNode: P5Parent }).parentNode = parent;
    parent.childNodes.splice(at, count, ...(nodes as never[]));
  };
  const fold = (parent: P5Parent) => {
    for (let i = 0; i < parent.childNodes.length; i++) {
      const c = parent.childNodes[i]!;
      // (another component's markup: its root, or where a root that is not one plain element starts)
      if (!isElement(c) || cx.slotOf.has(c) || (cx.useOf.has(c) && c !== use.root) || cx.points.has(c) || cx.scopeStart.get(c)?.some((u) => u !== use)) continue;
      // with swaps on, a kept element is numbered alike on every page that keeps it, whatever each passes it (§3)
      if (cx.opts.swap && attr(c, 'data-sn-permanent') !== undefined) continue;
      const cond = c.tagName === 'template' ? attr(c, 'data-sn-if')?.trim() : undefined;
      if (cond !== undefined && value.has(cond)) {
        const j = parent.childNodes.findIndex((x, k) => k > i && real(x));
        const other = j >= 0 && isElement(parent.childNodes[j]!) && (parent.childNodes[j] as P5Element).tagName === 'template' && attr(parent.childNodes[j] as P5Element, 'data-sn-else') !== undefined ? parent.childNodes[j] as P5Element : null;
        const keep = value.get(cond) ? contentOf(c) : other ? contentOf(other) : [];
        place(parent, i, (other ? j : i) - i + 1, [...keep]);
        mergeText(parent);
        i--;
        continue;
      }
      fold(c);
      if (c.tagName === 'template') fold((c as P5Template).content);
    }
  };
  fold(parent);
}

/**
 * `data-sn-on-keydown-ctrl-shift-k`: the part after the event, modifiers first and the key last.
 * Returns the binding's `q` (the `KeyboardEvent.key` to match) and `m` (modifier bits), or null
 * after reporting what is wrong.
 */
function keyFilter(cx: Compiler, el: P5Element, attrName: string, spec: string): { q: string; m?: number } | null {
  const fail = (message: string) => { report(cx, el, attrName, 'SN101', message, 0); return null; };
  const tokens = spec.split('-'), key = tokens.pop()!;
  const keyNames = [...Object.keys(NAMED_KEYS), ...Object.keys(CHAR_KEYS)];
  const hint = (t: string, names: string[]) => (KEY_ALIASES[t] ? ` Did you mean \`${KEY_ALIASES[t]}\`?` : didYouMean(t, names));
  const isKey = (t: string) => /^[a-z0-9]$/.test(t) || t in NAMED_KEYS || t in CHAR_KEYS;
  if (!key || tokens.includes('')) return fail(`\`${attrName}\` is a key filter: modifiers and one key, separated by single \`-\`, e.g. \`data-sn-on-keydown-shift-n\``);
  if (key in MODIFIERS) return fail(`\`${key}\` is a modifier: a key filter ends with the key, e.g. \`data-sn-on-keydown-${key}-k\``);
  // HTML lowercases attribute names: `-N` arrives as `-n`, so the source spelling is checked
  const loc = el.sourceCodeLocation?.attrs?.[attrName], src = cx.origins.get(el)?.src;
  const raw = loc && src ? src.slice(loc.startOffset, loc.startOffset + attrName.length) : attrName;
  if (raw.toLowerCase() === attrName && raw !== attrName) {
    const rawKey = raw.slice(raw.lastIndexOf('-') + 1);
    return fail(/^[A-Z]$/.test(rawKey) && !tokens.includes('shift')
      ? `HTML lowercases attribute names, so \`${raw}\` would be \`${attrName}\`: write ${rawKey} as \`${[...tokens, 'shift', key].join('-')}\``
      : `HTML lowercases attribute names: write \`${raw}\` as \`${attrName}\``);
  }
  if (!isKey(key)) return fail(`\`${key}\` in \`${attrName}\` is not a key name.${hint(key, keyNames)}`);
  let m = 0;
  for (const t of tokens) {
    const bit = MODIFIERS[t];
    if (bit === undefined) {
      if (isKey(t)) return fail(`a key filter names one key, last: \`${t}\` in \`${attrName}\` is a key, not a modifier (modifiers are \`ctrl\`, \`alt\`, \`shift\`, \`meta\`, \`mod\`)`);
      return fail(`\`${t}\` in \`${attrName}\` is not a modifier.${hint(t, Object.keys(MODIFIERS))}`);
    }
    if (m & bit) return fail(`\`${t}\` appears twice in \`${attrName}\``);
    m |= bit;
  }
  if (m & MODIFIERS.mod! && m & (MODIFIERS.ctrl! | MODIFIERS.meta!)) return fail(`\`mod\` is Ctrl, or Cmd on Apple platforms: \`${attrName}\` cannot also name \`ctrl\` or \`meta\``);
  // letters: Shift is part of the filter (`n` vs `shift-n`); other characters: the character says it (`?`, `1`)
  const q = NAMED_KEYS[key] ?? CHAR_KEYS[key] ?? key;
  if (!(key in NAMED_KEYS) && !/^[a-z]$/.test(key)) m |= LOOSE_SHIFT;
  return m ? { q, m } : { q };
}

/** SN507: an expression too complex for markup; object attributes are measured per property value */
function complexity(cx: Compiler, el: P5Element, attrName: string, o: Omit<ExprOptions, 'report'>, ast: Node) {
  const c = cx.opts.complexity ?? {};
  // (a second pass's page was measured by its first, `withFirstReports`)
  if (c.level === 'off' || isSecondPass(cx.opts)) return;
  const seen = cx.measured.get(el) ?? new Set<string>();
  cx.measured.set(el, seen);
  if (seen.has(attrName)) return;
  seen.add(attrName);
  const limits = { ...COMPLEXITY_DEFAULTS };
  for (const k of COMPLEXITY_LIMITS) if (typeof c[k] === 'number') limits[k] = c[k]!;
  const a = ast as Node & { type: string; properties?: any[]; body?: any[] };
  const found: Array<[string, ReturnType<typeof measure>]> = [];
  if (o.object && a.type === 'ObjectExpression') {
    for (const p of a.properties!) if (p.type === 'Property') found.push([p.key.name ?? p.key.value ?? '', measure([p.value], false, limits)]);
  } else if (a.type === 'Program') found.push(['', measure(a.body!.filter((st) => st.type === 'ExpressionStatement').map((st) => st.expression), true, limits)]);
  else found.push(['', measure([a], false, limits)]);
  for (const [key, x] of found) {
    if (!x) continue;
    const where = key ? `\`${key}\` in \`${attrName}\`` : `\`${attrName}\``;
    report(cx, el, attrName, 'SN507', `${where} is too complex for markup: ${x.message}. Move the logic into a helper (pure, \`x = fn(…)\`) or an action`, 0,
      'markup holds filters, conditions, single assignments and short calls; limits: sinter({ complexity: { … } })');
    if (c.level === 'error') cx.diagnostics[cx.diagnostics.length - 1]!.severity = 'error';
  }
}

export function position(cx: Compiler, el: P5Element): string {
  const o = cx.origins.get(el);
  if (!o || !el.sourceCodeLocation) return cx.opts.file;
  const { line, col } = lineColOf(cx, o.src, el.sourceCodeLocation.startOffset);
  return `${o.file}:${line}:${col}`;
}

export function newTemplate(cx: Compiler): number {
  const tid = cx.templates.length;
  cx.templates.push({ id: tid, nodes: [] });
  return tid;
}

/**
 * A URL template's code over the page's scope `$` (`urlCode`), each value the body of its function inlined
 * (`($) => (x)`, the shape every value has; another shape is called); `$href` (`expand`) for a template of another shape.
 */
export function urlFn(cx: Compiler, t: UrlTemplate): string {
  const vals: string[] = [];
  for (const p of t) if (typeof p === 'number') vals[p] = inline(cx, p);
  const nums = t.filter((p): p is number => typeof p === 'number');
  return urlCode(t, vals) ?? `$href(${JSON.stringify(t.map((p) => (typeof p === 'number' ? nums.indexOf(p) : p)))}, [${nums.map((p) => vals[p]).join(', ')}])`;
}

/** function `i` called over the scope `$`, as an expression: its body where it is `($) => (x)`, the shape every value has */
export function inline(cx: Compiler, i: number): string {
  const c = cx.fns[i]!, m = /^\(\$\) => (\(.*\))$/s.exec(c);
  return m ? m[1]! : `(${c})($)`;
}

/** `binding()`; in dev builds with where its functions were written (`at`) */
export function devBinding(cx: Compiler, b: Binding): Binding {
  const out = binding(b);
  if (cx.opts.dev) devAt(cx, out, [out.f, out.a]);
  return out;
}

/**
 * Dev builds: `o.at`, the place in the markup of each of the functions `fs` this object uses
 * (`"file:line:col"` by function index), so the dev runtime can say which attribute threw although
 * identical code shares one function. Read right after the functions are made: their latest use is this one.
 */
export function devAtOf(cx: Compiler, fs: Array<number | null | undefined>): { at?: Record<number, string> } {
  const o: { at?: Record<number, string> } = {};
  devAt(cx, o, fs);
  return o;
}

/** `file:line:col` of a place in the markup, as the dev build's messages give it */
function placeOf(cx: Compiler, site: Site | null | undefined): string | null {
  const o = site && cx.origins.get(site.el);
  if (!site || !o || !site.el.sourceCodeLocation) return null;
  const { line, col } = lineColOf(cx, o.src, valueOffset(cx, site.el, site.attr) + site.shift);
  return `${o.file}:${line}:${col}`;
}

/**
 * A dev build: each marked helper call of the page module's functions (`HELPER_MARK`, expr.ts) goes through the dev
 * module's count of repeated calls, `$.$hv(helper, name, where)(…)` (dev.ts, warning 38); `where` is the let it is
 * read through, else the place of the expression. A mark that is no longer before a call (the call was folded) is
 * left as the comment it is.
 */
export function repeatCalls(cx: Compiler) {
  cx.fns.forEach((code, i) => {
    if (!code.includes('/*h')) return;
    const next = code.replace(/\/\*h(?::([^*]*))?\*\/([A-Za-z_$][\w$]*)(?=\()/g, (_, where: string | undefined, f: string) =>
      `$.$hv(${f}, ${JSON.stringify(f.replace(/\${1,2}(?=.)/g, '.'))}, ${JSON.stringify(where ?? placeOf(cx, cx.fnAt[i]) ?? '')})`);
    // (a function is found by its code, `sourcesOf`: by the code it has now)
    if (cx.fnIndex.get(code) === i) { cx.fnIndex.delete(code); cx.fnIndex.set(next, i); }
    cx.fns[i] = next;
  });
}

export function devAt(cx: Compiler, o: { at?: Record<number, string> }, fs: Array<number | null | undefined>) {
  if (!cx.opts.dev) return;
  const at: Record<number, string> = {};
  for (const i of fs) {
    const site = i == null ? null : cx.callAt.get(i), o2 = site && cx.origins.get(site.el);
    if (!site || !o2 || !site.el.sourceCodeLocation || i! in at) continue;
    const { line, col } = lineColOf(cx, o2.src, valueOffset(cx, site.el, site.attr) + site.shift);
    at[i!] = `${o2.file}:${line}:${col}`;
  }
  if (Object.keys(at).length) o.at = at;
}

/**
 * Where each function of a table (the page's, or one copied from it) was written, and the files' text.
 * `sites`: the sites of functions written for that table alone (the early module's state functions).
 */
export function sourcesOf(cx: Compiler, fns: string[], sites?: Map<string, Site>): FnSources {
  const content: Record<string, string> = {};
  const pos = (site: Site | null | undefined): SourcePos | null => {
    const o = site && cx.origins.get(site.el);
    if (!site || !o || !site.el.sourceCodeLocation) return null;
    content[o.file] ??= o.src;
    return { file: o.file, ...lineColOf(cx, o.src, valueOffset(cx, site.el, site.attr) + site.shift) };
  };
  const at = (code: string): FnSource | null => {
    const i = cx.fnIndex.get(code), site = sites?.get(code) ?? (i === undefined ? null : cx.fnAt[i]);
    const p = pos(site);
    if (!p || !site?.parts) return p;
    // each inlined expression where it is in the code, in order
    const parts: NonNullable<FnSource['parts']> = [];
    let from = 0;
    for (const part of site.parts) {
      const k = code.indexOf(part.code, from), q = k < 0 ? null : pos(part.site);
      if (k < 0) continue;
      from = k + part.code.length;
      if (q) parts.push({ ...q, at: k, len: part.code.length });
    }
    return parts.length ? { ...p, parts } : p;
  };
  return { fns: fns.map(at), content };
}

/** `kept: false`: the check keeps the expression only when it is broken (a choice's `use`, whose key it checks instead) */
export function expr(cx: Compiler, el: P5Element, attrName: string, scope: Scope, o: Omit<ExprOptions, 'report'>, value?: string, shift = 0, kept = true): ExprResult {
  const src = value ?? attr(el, attrName) ?? '';
  // a handler on a component's tag: its event's detail has the source of what the component emits
  const host = cx.hostUse.get(el)?.scope;
  if (host?.id !== undefined) {
    const ev = attrName.startsWith('data-sn-on-') ? attrName.slice('data-sn-on-'.length) : TRIGGER_TIME.has(attrName) || attrName === 'data-sn-optimistic' || attrName === 'data-sn-then' || attrName === 'data-sn-catch' ? attr(el, 'data-sn-trigger') ?? 'click' : null;
    if (ev) o = { ...o, detailSource: `@ev:${host.id}:${ev}` };
  }
  const a0 = cx.page.aliases?.length ?? 0, m0 = cx.page.mutated;
  cx.page.mutated = new Set();
  const r = analyze(src, scope, cx.page, { ...o, report: reporter(cx, el, attrName, shift) });
  // what this expression changes as a whole (a method, `Object.assign`), for SN205 through state (`resourceWrites`)
  const mine = cx.page.mutated;
  if (mine.size) { if (!cx.mutatedAt.has(el)) cx.mutatedAt.set(el, new Map()); cx.mutatedAt.get(el)!.set(attrName, mine); }
  if (m0) { for (const w of mine) m0.add(w); cx.page.mutated = m0; }
  aliasSites(cx, a0, el, attrName, src, shift);
  for (const a of r.assigns ?? []) addSources(cx, `@${a.path}`, a.src);
  for (const e of r.emits ?? []) cx.page.emitted.add(e);
  // what an `emit()` passes is the detail its event's handlers read (`@evn:<event>`), wherever on the page they are
  const a1 = cx.page.aliases?.length ?? 0;
  for (const e of r.emitPieces ?? []) for (const p of e.pieces) (cx.page.aliases ??= []).push({ t: wild([`@evn:${e.event}`, ...p.sub]), s: p.src && wild(p.src), ...aliasNote(p) });
  aliasSites(cx, a1, el, attrName, src, shift, true);
  if (scope.component?.id !== undefined) for (const e of r.emitted ?? []) addSources(cx, `@ev:${scope.component.id}:${e.event}`, e.src);
  for (const c of r.srcRefs ?? []) cx.srcCalls.push({ el, attr: attrName, shift, ...c });
  cx.at = { el, attr: attrName, shift };
  if (r.ok && !cx.codeAt.has(r.code)) cx.codeAt.set(r.code, cx.at);
  if (r.ok && r.ast) complexity(cx, el, attrName, o, r.ast);
  if (r.runs || r.refreshes) cx.flows.push({ el, attr: attrName, shift, runs: r.runs ?? [], refreshes: r.refreshes ?? [] });
  cx.lastExpr = null;
  if (cx.checking && (kept || !r.ok)) {
    // resources named by value (`refresh(people)`) are checked as their names, which the store's types take
    const i = recordExpr(cx, el, attrName, scope, o, r.nameEdits ? applyEdits(src, r.nameEdits) : src, shift);
    // a broken expression is there for editor completion only; nothing refers to it
    if (r.ok) cx.lastExpr = i;
    else checkExpr(cx, i).broken = true;
  }
  return r;
}

/** a list's empty state (`emptyCondition`), compiled quietly where the list is: what is wrong with it, the list says */
function emptyExpr(cx: Compiler, el: P5Element, list: string, scope: Scope): ExprResult {
  const r = analyze(emptyCondition(cx, list, scope), scope, cx.page, { mode: 'value', cond: true, report: () => {} });
  cx.at = { el, attr: null, shift: 0 };
  if (r.ok) { if (!cx.codeAt.has(r.code)) cx.codeAt.set(r.code, cx.at); return r; }
  // a list that reads names of its own template (its `data-sn-let`), which its empty state does not have
  if (analyze(list, scope, cx.page, { mode: 'value', report: () => {} }).ok === false && cx.diagnostics.every((d) => d.severity !== 'error')) {
    report(cx, el, null, 'SN102', 'this list\'s empty state cannot read the list here: it reads a name of its own `<template data-sn-for>` (a `data-sn-let` on it)', 0, 'move the `data-sn-let` onto an element around the list and its `data-sn-else`');
  }
  return analyze('false', scope, cx.page, { mode: 'value', report: () => {} });
}

/**
 * `data-sn-ref="name"` in a component's markup: a `cmp` binding on the element that gives it to its
 * instance's `this.refs`, found through the root's state (`[state, name]`); nothing for a component
 * without a script, which has no `this.refs`
 */
function ref(cx: Compiler, el: P5Element, scope: Scope, node: NodeDef) {
  const name = attr(el, 'data-sn-ref') ?? '';
  const use = scope.component?.id !== undefined ? cx.useById.get(scope.component.id) : undefined;
  if (!use || cx.useOf.get(el) === use) {
    report(cx, el, 'data-sn-ref', 'SN102', use ? '`data-sn-ref` on a component\'s root: the script has it as `this.root`' : '`data-sn-ref` names an element of a component\'s markup for its script', 0);
    return;
  }
  if (!IDENT.test(name)) { report(cx, el, 'data-sn-ref', 'SN401', '`data-sn-ref` takes a name, as the script reads it: `this.refs.canvas`', 0); return; }
  if (use.sid === undefined || !cx.componentFiles.get(use.name)?.script) return;
  // `r`: set at mount, also inside a closed dialog (the element is there already)
  node.b.push(devBinding(cx, { k: 'cmp', f: cx.fn(`($) => [$.$s${use.sid}, ${JSON.stringify(name)}]`, { el, attr: 'data-sn-ref', shift: 0 }), r: 1 }));
}

/** the lazy packages an attribute names (`openpgp, marked`), each one of `sinter({ lazy })` (SN324) */
function lazyNames(cx: Compiler, el: P5Element, name: 'data-sn-import' | 'data-sn-preload'): string[] {
  const text = attr(el, name) ?? '', list = cx.opts.lazy ?? [];
  const out: string[] = [];
  let at = 0;
  for (const part of text.split(',')) {
    const spec = part.trim(), offset = at + part.indexOf(spec);
    at += part.length + 1;
    if (!spec) { report(cx, el, name, 'SN401', `\`${name}\` takes the lazy packages to load, separated by commas: \`${name}="openpgp"\``, 0); continue; }
    if (list !== true && !list.some((p) => spec === p || spec.startsWith(p + '/'))) {
      report(cx, el, name, 'SN324', `\`${spec}\` is not a lazy package: \`${name}\` names packages of \`sinter({ lazy })\`${list.length ? ` (${list.map((p) => `\`${p}\``).join(', ')})` : ', which lists none'}${didYouMean(spec, [...list]) ? '.' + didYouMean(spec, [...list]) : ''}`, offset);
      continue;
    }
    out.push(spec);
  }
  return out;
}

/**
 * `data-sn-import="openpgp"`: the page module loads the package when it renders the element (at
 * mount for an element outside templates, so never before the page has taken over). A binding whose
 * function starts the load; a failed load is reported by the call that needs the package.
 */
function lazyImport(cx: Compiler, el: P5Element, node: NodeDef) {
  const specs = lazyNames(cx, el, 'data-sn-import');
  if (!specs.length) return;
  const locals = specs.map((spec) => {
    let local = cx.lazyLoads.get(spec);
    if (!local) cx.lazyLoads.set(spec, (local = `$l$${cx.lazyLoads.size}`));
    return local;
  });
  node.b.push(devBinding(cx, { k: 'imp', f: cx.fn(`() => { ${locals.map((l) => `${l}().catch(() => {});`).join(' ')} }`, { el, attr: 'data-sn-import', shift: 0 }) }));
}

export function addSources(cx: Compiler, ref: string, src: string[]) {
  let set = cx.srcOf.get(ref);
  if (!set) cx.srcOf.set(ref, (set = new Set()));
  touch(cx, set);
  for (const x of src) set.add(x);
}

/**
 * The sources of `merge()`/`remove()` items that are state (`sel`) or a component's event detail:
 * the resources assigned to them anywhere on the page, followed through other references. A
 * reference no assignment gives a resource is SN317.
 */
export function resolveSources(cx: Compiler) {
  const resolve = (ref: string, seen: Set<string>): string[] => {
    // `@def:x:comment>replies`: what the reference resolves to, through `replies`
    const at = ref.indexOf('>');
    if (at > 0) return resolve(ref.slice(0, at), seen).map((n) => ref.slice(at + 1).split('>').reduce(throughField, n));
    if (seen.has(ref)) return [];
    seen.add(ref);
    const out: string[] = [];
    for (const [k, set] of cx.srcOf) {
      if (k !== ref) continue;
      for (const x of set) out.push(...(x.startsWith('@') ? resolve(x, new Set(seen)) : [x]));
    }
    return out;
  };
  // write-through targets about a prop of a shared definition, or state that holds a row
  for (const t of cx.pendingTargets) {
    const ap = t.ap();
    if (!ap) continue;
    for (const name of resolve(t.ref, new Set())) {
      if (name.startsWith('!')) continue;
      const [base, fields] = name.split('>') as [string, string | undefined];
      const k = (x: ApplyDef['tg'][number]) => `${x.r}\0${x.v ?? ''}\0${(x.p ?? []).join('.')}\0${(x.n ?? []).join(',')}`;
      const add = (x: ApplyDef['tg'][number]) => { if (!ap.tg.some((y) => k(y) === k(x))) ap.tg.push(x); };
      const info0 = cx.itemSchema.get(base), doc = info0 ? cx.opts.openapi![info0.spec]!.doc : null;
      const n = fields ? fields.split(',') : null;
      const sch = info0 ? (n ? nestedSchema(doc, info0.schema, n) : info0.schema) : null;
      const root = sch ? namedSchema(doc, sch) : null;
      add({ r: base, ...(t.rd.row ? { v: t.rd.row } : {}), ...(n ? { n } : {}), ...(root ? { s: root.name } : {}) });
      for (let i = 1; sch && i < t.rd.path.length; i++) {
        const sn = namedAt(doc, sch, t.rd.path.slice(0, i));
        if (sn) add({ r: base, ...(t.rd.row ? { v: t.rd.row } : {}), ...(n ? { n } : {}), p: t.rd.path.slice(0, i), s: sn });
      }
      if (n) cx.features.add('nested');
      cx.features.add('write-through');
    }
  }
  const resolved = new Map<string, string[]>();
  for (const c of cx.srcCalls) {
    const names = [...new Set(c.src.flatMap((x) => (x.startsWith('@') ? resolve(x, new Set()) : [x])))];
    const bad = names.find((x) => x.startsWith('!'));
    if (!names.length || bad) {
      const item = c.text;
      report(cx, c.el, c.attr, 'SN317', bad ? `\`${item}\` holds rows of \`${bad.slice(1)}()\`, which takes more than one resource, so they have no single source`
        : `\`${item}\` has no source: no handler on this page assigns it an item of a resource, so \`${c.fn}()\` cannot know which resource to change`, c.shift + c.offset,
        'assign it from a row (`sel = m` with `m in messages`), or keep the key in state and derive the row with `data-sn-let`', true);
      resolved.set(JSON.stringify(c.src), []);
      continue;
    }
    for (const n of names) { const info = cx.page.resources.get(n); if (info) info.used = true; }
    fileUses(cx, { el: c.el, attr: c.attr, at: c.shift + c.offset, fn: c.fn, names });
    resolved.set(JSON.stringify(c.src), names);
  }
  // write-through: nested targets in a list of their own (`nt`), which the nested module applies
  for (const a of cx.actions) {
    const ap = a.ap;
    if (!ap?.tg.some((t) => t.n)) continue;
    const u = ap.u !== undefined ? ap.tg[ap.u] : undefined;
    ap.nt = ap.tg.filter((t) => t.n);
    ap.tg = ap.tg.filter((t) => !t.n);
    delete ap.u;
    if (u?.n) ap.nu = ap.nt.indexOf(u);
    else if (u) ap.u = ap.tg.indexOf(u);
  }
  // a change under a row (`comments>replies`): the nested module
  const nested = () => { if (cx.fns.some((f) => /\$\.\$f\.(?:patch|remove|upsert)\(\[[^\]]*>/.test(f))) cx.features.add('nested'); };
  if (!cx.srcCalls.length) return nested();
  for (let i = 0; i < cx.fns.length; i++) {
    if (!cx.fns[i]!.includes('/*src*/')) continue;
    cx.fns[i] = cx.fns[i]!.replace(/\/\*src\*\/(\[.*?\])\/\*end\*\//g, (_, j: string) => JSON.stringify(resolved.get(j) ?? JSON.parse(j).filter((x: string) => !x.startsWith('@'))));
  }
  nested();
}

/**
 * `data-sn-let="{ s: suggestions(q), n: s.length }"`: each name is a value expression, inlined
 * where it is read; later names may use earlier ones.
 */
function lets(cx: Compiler, el: P5Element, scope: Scope): Scope {
  const src = attr(el, 'data-sn-let') ?? '';
  let obj: import('acorn').Node & { type: string; properties?: Array<import('acorn').Property | import('acorn').SpreadElement> };
  try {
    obj = parseExpression(src) as typeof obj;
  } catch (e) {
    report(cx, el, 'data-sn-let', 'SN401', (e as Error).message.replace(/ \(\d+:\d+\)$/, ''), (e as { pos?: number }).pos ?? 0);
    return scope;
  }
  if (obj.type !== 'ObjectExpression') {
    report(cx, el, 'data-sn-let', 'SN401', '`data-sn-let` takes an object literal: `{ name: expression, … }`', 0);
    return scope;
  }
  for (const p of obj.properties!) {
    if (p.type !== 'Property' || p.computed || p.shorthand || p.key.type !== 'Identifier' || p.kind !== 'init' || p.method) {
      report(cx, el, 'data-sn-let', 'SN401', '`data-sn-let` entries are `name: expression`', p.start);
      continue;
    }
    const name = p.key.name;
    if (name.startsWith('$')) { report(cx, el, 'data-sn-let', 'SN401', 'names starting with `$` are reserved', p.key.start); continue; }
    if (!checkNames(cx, el, 'data-sn-let', scope, [name], p.key.start)) continue;
    const v = p.value as import('acorn').Expression & { start: number; end: number };
    const r = expr(cx, el, 'data-sn-let', scope, { mode: 'value', waits: true }, src.slice(v.start, v.end), v.start);
    const waiting = r.ok ? lazyLet(cx, r.inner, r.deps) : null;
    // (a dev build: the helper calls in it say which let they are read through, warning 38)
    if (r.ok && r.inner.includes(HELPER_MARK)) r.inner = r.inner.split(HELPER_MARK).join(`/*h:\`${name}\` (\`data-sn-let\`, ${placeOf(cx, { el, attr: 'data-sn-let', shift: p.key.start }) ?? ''})*/`);
    const entry: LetEntry = { name, code: waiting?.code ?? r.inner, deps: waiting?.deps ?? r.deps, usesEl: r.usesEl, usesIndex: r.usesIndex, resource: r.resource, src: r.itemOf ?? null, list: r.listOf ?? null, text: src.slice(v.start, v.end), ...(r.pieces ? { pieces: r.pieces } : {}) };
    // the resources it can be, for store calls and `$meta[…]` that take it as one: its value as their names
    // (also when the value has an undeclared name: the use reports it as a resource, with the suggestion)
    {
      const lets = scope.lets ?? [], from: LetEntry[] = [];
      const look = (n: string): 'resource' | LetEntry | null => lets.findLast((l) => l.name === n)
        ?? (scope.loops.some((x) => x.name === n) || scope.states.some((x) => x.names.has(n)) ? null : 'resource');
      const leaves = refNames(v, look, from);
      if (Array.isArray(leaves)) {
        const text = src.slice(v.start, v.end), seen = new Set<object>();
        const nameSrc = applyEdits(text, leaves.filter((l) => !seen.has(l.node) && seen.add(l.node)).map((l) => ({ start: l.node.start - v.start, end: l.node.end - v.start, text: l.let ? `(${l.let.nameSrc})` : `'${l.name}'` })));
        // compiled quietly: the value itself was checked above
        const n = analyze(nameSrc, scope, cx.page, { mode: 'value', report: () => {} });
        if (n.ok) Object.assign(entry, { names: [...new Set(leaves.map((c) => c.name))], from, nameSrc, nameCode: n.inner, nameDeps: n.deps });
      }
    }
    if (cx.checking) {
      cx.frameOf.set(entry, cx.checkFrames.length);
      cx.checkFrames.push({ kind: 'let', name, init: r.ok ? cx.lastExpr : null, loc: locOf(cx, el, 'data-sn-let', p.key.start), ...(waiting?.waits ? { waits: true as const } : {}) });
    }
    scope = { ...scope, lets: [...(scope.lets ?? []), entry] };
  }
  return scope;
}

/**
 * A let (or a prop) that calls a helper of a module reaching a lazy package (anywhere in it): its code wrapped
 * to wait for the module, or null for a let that stays as it is (inlined at every read, docs/spec.md, Derived
 * names). Each such helper reads `$.$z(i, name)`, which throws while the module loads; `$.$w` makes the value
 * `undefined` until then, and the module's arrival (`$lz.<i>`) is one more dependency. lets.ts.
 */
export function lazyLet(cx: Compiler, code: string, deps: string[]): { code: string; deps: string[]; waits: boolean } | null {
  const lazy = cx.page.lazy;
  if (!lazy?.size) return null;
  let ast: acorn.Node;
  try { ast = parseExpression(code); } catch { return null; }
  // references to a lazy helper only: not a member's name (`post.title`), an object key (`{ title: s }`; a
  // shorthand `{ title }` is a reference, written out), nor a name a function in the let binds (`(title) => …`)
  const waits: Array<{ n: acorn.Identifier; key?: true }> = [];
  freeRefs(ast, (n, shorthand) => { if (lazy.has(n.name)) waits.push(shorthand ? { n, key: true } : { n }); });
  if (!waits.length) return null;
  const mods = new Set<number>();
  let out = code;
  for (const { n: w, key } of waits.sort((x, y) => y.n.start - x.n.start)) {
    const z = lazy.get(w.name)!;
    mods.add(z.i);
    out = out.slice(0, w.start) + (key ? `${w.name}: ` : '') + `$.$z(${z.i}, ${JSON.stringify(z.name)})` + out.slice(w.end);
  }
  return { code: `$.$w(() => (${out}))`, deps: [...new Set([...deps, ...[...mods].map((i) => `$lz.${i}`)])].sort(), waits: true };
}

/** A name declared here must not hide a let, or be hidden by one (SN209); false on a conflict. */
export function checkNames(cx: Compiler, el: P5Element, attrName: string, scope: Scope, names: string[], offset = 0): boolean {
  let ok = true;
  for (const n of names) {
    // a component's state gives an optional prop its default
    const isLet = (scope.lets ?? []).some((l) => l.name === n && !(l.prop && attrName === 'data-sn-state'));
    const other = attrName === 'data-sn-let' && (scope.loops.some((l) => l.name === n) || scope.states.some((s) => s.names.has(n)));
    if (isLet || other) {
      report(cx, el, attrName, 'SN209', `\`${n}\` is already defined here${isLet ? ' by `data-sn-let`' : ''}; use another name`, offset);
      ok = false;
    }
  }
  return ok;
}

/** expression `i` of the check unit, a part's made the page's first (`checkParts`) */
export function checkExpr(cx: Compiler, i: number): CheckExpr {
  // (made in the page's list, then read from it: in a definition the linker records, through its log)
  if (cx.checkParts?.length && cx.checkExprs[i] === undefined) checkExprAt(checkRaw(cx.check!)!, i);
  return cx.checkExprs[i]!;
}

/** Adds type information to the expression `expr()` recorded last. */
export function typeLast(cx: Compiler, info: Partial<Pick<CheckExpr, 'resultType' | 'returns'>> & { payload?: TypeRef | null }) {
  if (!cx.checking || cx.lastExpr === null) return;
  const e = checkExpr(cx, cx.lastExpr);
  if (info.resultType) e.resultType = info.resultType;
  if (info.returns) e.returns = info.returns;
  if (info.payload && e.payload) e.payload.type = info.payload;
}

export function locOf(cx: Compiler, el: P5Element, attrName: string | null, shift = 0): CheckLoc {
  const origin = cx.origins.get(el) ?? { file: cx.opts.file, src: '', chain: [] };
  const { line, col } = el.sourceCodeLocation ? lineColOf(cx, origin.src, valueOffset(cx, el, attrName) + shift) : { line: 1, col: 1 };
  return { file: origin.file, line, col, chain: origin.chain };
}

/** The caller's scope of a component tag that is a fill of a slot that passes data: with its `$slot` (its props read it). */
export function tagFill(cx: Compiler, u: Use, scope: Scope, inst = ''): Scope {
  const f = cx.fillOf.get(u.host);
  return f ? fillScope(cx, f, scope, cx.slotOf.get(u.host) ?? null, inst) : scope;
}

/** `sinter check`: the scope of a branch, whose expressions are checked where `cond` holds */
export function guarded(cx: Compiler, scope: Scope, cond: string): Scope {
  if (!cx.checking) return scope;
  const g = { cond };
  cx.frameOf.set(g, cx.checkFrames.length);
  cx.checkFrames.push({ kind: 'guard', cond });
  return { ...scope, guards: [...(scope.guards ?? []), g] };
}

export function recordExpr(cx: Compiler, el: P5Element, attrName: string, scope: Scope, o: Omit<ExprOptions, 'report'>, src: string, shift: number): number {
  const frames: number[] = [];
  for (const f of [...(scope.component ? [scope.component] : []), ...scope.states, ...scope.loops, ...(scope.lets ?? []), ...(scope.slot ? [scope.slot] : []), ...(scope.guards ?? [])]) {
    const i = cx.frameOf.get(f);
    if (i !== undefined && !frames.includes(i)) frames.push(i);
  }
  // a component's tag: the element is its root; its events have the detail `data-sn-emits` declares
  const use = cx.hostUse.get(el);
  let event: string | null = null;
  // a key filter's handler runs for its keydown or keyup
  if (attrName.startsWith('data-sn-on-')) event = attrName.slice('data-sn-on-'.length).replace(/^(key(?:down|up))-.*/s, '$1');
  // a component's model writes on its own `change`, whatever its root element
  else if (use && attrName === 'data-sn-model') event = 'change';
  // an element-less handler (<sn-event>, <sn-resource then>) runs for no DOM event
  else if ((o.mode !== 'value' || o.magic?.includes('$event')) && !o.noElement) {
    const tag = use?.root.tagName ?? el.tagName;
    event = attr(el, 'data-sn-trigger') ?? (tag === 'form' ? 'submit' : FORM_CONTROLS.has(tag) ? 'change' : 'click');
  }
  const e: CheckExpr = {
    src, mode: o.mode === 'value' ? 'value' : 'handler', loc: locOf(cx, el, attrName, shift), frames, tag: use?.root.tagName ?? el.tagName, event,
    result: attrName === 'data-sn-then' || !!o.magic?.includes('$result'), error: attrName === 'data-sn-catch',
    ...(cx.defWalk ? { def: true as const } : {}),
  };
  if (use && event && use.emitsText && use.emits?.some((m) => m.name === event)) {
    e.detail = { kind: 'ts', text: `(${use.emitsText})[${JSON.stringify(event)}]`, loc: locOf(cx, use.template, 'data-sn-emits') };
  }
  if (o.payload) e.payload = { as: o.payloadAs ?? '$event', type: null };
  cx.checkExprs.push(e);
  const list = cx.exprsOf.get(el) ?? [];
  list.push({ attr: attrName, i: cx.checkExprs.length - 1 });
  cx.exprsOf.set(el, list);
  return cx.checkExprs.length - 1;
}
