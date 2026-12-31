// Finishing a page: anchors and head templates, shared templates, constants and empty states dropped, placeholders,
// late files, styles and layers, the URL checks and what the runtime needs to know.
import { renameCode } from './canon.js';
import { isElement, detach, findBody, findHead, setAttr, attr, type P5Node, type P5Element, type P5Parent, type P5Template } from './dom.js';
import { eachPath } from '../paths.js';
import { templatesOf, type IR, type NodeDef, type PathRef, type TemplateDef, type Binding, type ActionDef } from '../ir.js';
import { pagePaths } from '../page-paths.js';
import { samePage, condOf } from './expr-queries.js';
import { report } from './positions.js';
import * as parse5 from 'parse5';
import type { DefaultTreeAdapterMap } from 'parse5';
import type { EarlyParts, EmbedSlot, RuntimeReason } from './types.js';
import { touch } from './units.js';
import { fileConstant, collecting, headStart } from './prerender.js';
import { stateReaders, readsParam, URL_READ } from './code-text.js';
import { siteKey, freeze } from './second-pass.js';
import type { Code } from './diagnostics.js';
import { resourceReads, prune } from './embed-reads.js';
import { pickFields } from './plain-data.js';
import { unembedded, signedOut, preloadLinks } from './bindings.js';
import { pageParams, firstParams } from '../runtime/pages.js';
import { localSignIn, preconnects } from './url-code.js';
import { signInWire } from './apis.js';
import { inLanguage, inPoint } from '../locales.js';
import { fillStays } from './expand.js';
import { locOf } from './walk.js';
import { basename } from './file-paths.js';
import type { Compiler, Site } from './compile.js';
import { strs, keptBase, KEPT_IDS } from './ir-pieces.js';
import { LAYERS_SHEET } from './markup-names.js';
import { OWN_SCRIPTS } from './node-marks.js';
import { writtenState } from './aliases.js';
import { settleSpace } from './space.js';

/**
 * Anchors as comments (docs/proposals/component-libraries.md, section 1). Each `if`, `for`, choice and
 * recursion point's `<template>` becomes a pair of comments in place, `<!--sn 4-->` and `<!--/sn-->` (in
 * a row, `<!--sn-->`: it is found by its path), and its content a head template `<template id="sn-t-<id>">`
 * (a shared definition's is already one). An `if`'s `data-sn-else` becomes its `z`, and the else's node
 * goes. Then each template's markup is normalized as the browser will parse it, and the paths in rows
 * are counted again from it: an anchor is its start comment.
 */
export function anchors(cx: Compiler) {
  const ad = parse5.defaultTreeAdapter;
  // (a second pass's unit is anchored when it is made: its nodes, templates and head templates are left as they are)
  const done = cx.placedUnit?.finished ? cx.placedUnit.own : null;
  const listOf = new Map<NodeDef, NodeDef[]>();
  for (const l of [cx.roots, ...cx.templates.map((t) => t.nodes)]) for (const n of l) listOf.set(n, l);
  const gone = new Set<NodeDef>();
  const head = (tid: number, el: P5Template) => {
    if (cx.headTemplates.has(tid)) return;
    const tpl = ad.createElement('template', parse5.html.NS.HTML, [{ name: 'id', value: `sn-t-${tid}` }]) as P5Template;
    const frag = el.content ?? ad.createDocumentFragment(), ns = el.namespaceURI;
    // foreign content: a template's content is parsed as HTML, so a row inside `<svg>` is written inside an `<svg>`
    // and made of that element's children (`w`)
    if (ns === parse5.html.NS.SVG || ns === parse5.html.NS.MATHML) {
      const wrap = ad.createElement(ns === parse5.html.NS.SVG ? 'svg' : 'math', ns, []);
      wrap.childNodes = frag.childNodes;
      for (const c of wrap.childNodes) c.parentNode = wrap;
      frag.childNodes = [wrap as never];
      wrap.parentNode = frag as never;
      cx.templates[tid]!.w = 1;
    }
    tpl.content = frag;
    cx.headTemplates.set(tid, tpl);
  };
  for (const [node, el] of cx.anchorEls) {
    if (done?.has(node)) continue;
    const b = node.b.find((x) => x.k === 'for' || x.k === 'if' || x.k === 'ch');
    // an else goes with its if; an element that is gone (an error) needs nothing
    if (!b || !el.parentNode) continue;
    if (b.k !== 'ch') head(b.x!, el as P5Template);
    if (b.k === 'if' && b.y !== undefined) {
      const en = listOf.get(node)![b.y]!, ee = cx.anchorEls.get(en), eb = en.b.find((x) => x.k === 'else');
      if (ee && eb) { head(eb.x!, ee as P5Template); b.z = eb.x!; detach(ee); gone.add(en); }
      delete b.y;
    }
    const parent = el.parentNode as P5Parent, at = parent.childNodes.indexOf(el as never);
    const start = ad.createCommentNode(node.id !== undefined ? `sn ${node.id}` : 'sn'), end = ad.createCommentNode('/sn');
    start.parentNode = end.parentNode = parent as never;
    parent.childNodes.splice(at, 1, start as never, end as never);
    node.tag = '#';
    cx.anchorStart.set(node, start);
  }
  if (gone.size) dropNodes(cx, gone);
  // as the browser parses the markup: adjacent text is one node, empty text none
  const norm = (p: P5Parent) => {
    const out: P5Node[] = [];
    for (const c of p.childNodes as P5Node[]) {
      if (c.nodeName === '#text') {
        const t = c as DefaultTreeAdapterMap['textNode'];
        if (!t.value) continue;
        const last = out[out.length - 1];
        if (last?.nodeName === '#text') { (last as DefaultTreeAdapterMap['textNode']).value += t.value; continue; }
      }
      out.push(c);
      if (isElement(c)) norm(c.tagName === 'template' && (c as P5Template).content ? (c as P5Template).content : c);
    }
    p.childNodes = out as never;
  };
  for (const tpl of cx.headTemplates.values()) if (!done?.has(tpl)) norm(tpl.content);
  for (const t of cx.templates) {
    const tpl = cx.headTemplates.get(t.id);
    if (!tpl || done?.has(t)) continue;
    const root: P5Parent = t.w ? (tpl.content.childNodes[0] as P5Element) : tpl.content;
    for (const nd of t.nodes) {
      const target = (cx.anchorStart.get(nd) ?? cx.tplEls.get(nd) ?? cx.textAt.get(nd)) as P5Node | undefined;
      if (!target) continue;
      const path: number[] = [];
      for (let n = target as { parentNode: P5Parent | null }; n.parentNode && n !== (root as unknown); n = n.parentNode as unknown as { parentNode: P5Parent | null }) path.unshift(n.parentNode.childNodes.indexOf(n as never));
      nd.path = path;
    }
    // a wrapper: its content is one `if` or choice anchor and nothing else (a row whose only content is a branch, a
    // branch whose only content is a choice). The runtime renders it without nodes of its own: no clone, no comments,
    // its anchor's branch stands for it (docs/proposals/flat-anchors.md)
    const [nd] = t.nodes, b = nd?.b[0];
    if (!t.w && t.nodes.length === 1 && nd!.b.length === 1 && (b!.k === 'if' || b!.k === 'ch') && nd!.state === undefined && !nd!.dl && !b!.e
      && root.childNodes.length === 2 && cx.anchorStart.get(nd!) === root.childNodes[0]) t.a = 1;
    // a text run: its content is one `<template data-sn-text>` and nothing else (its mark and its place, two empty
    // comments). The runtime renders it as a text node, bound itself: no clone, no comments
    if (!t.w && t.nodes.length === 1 && nd!.tag === '#' && nd!.b.length === 1 && b!.k === 'text' && b!.n === '+' && nd!.state === undefined && !nd!.dl
      && root.childNodes.length === 2 && cx.textAt.get(nd!) === root.childNodes[0] && root.childNodes[1]!.nodeName === '#comment') t.tx = 1;
  }
}

/** Nodes out of their lists (`roots`, a template's), the indexes after them renumbered: `p`, and the roots' resource and stream scopes. */
function dropNodes(cx: Compiler, gone: Set<NodeDef>) {
  const lists = [cx.roots, ...cx.templates.map((t) => t.nodes)];
  for (const list of lists) {
    if (!list.some((n) => gone.has(n))) continue;
    const at = new Map<number, number>();
    list.forEach((n, i) => { if (!gone.has(n)) at.set(i, at.size); });
    const re = (i: number | undefined) => (i === undefined || i < 0 ? i : at.get(i) ?? -1);
    const kept = list.filter((n) => !gone.has(n));
    for (const n of kept) if (n.p !== undefined) n.p = re(n.p);
    if (list === cx.roots) {
      for (const r of cx.resources) if (r.scope !== undefined) r.scope = re(r.scope);
      for (const x of cx.syncs) if (x.scope !== undefined) x.scope = re(x.scope);
    }
    list.splice(0, list.length, ...kept);
  }
}

/**
 * Where each head template goes: those the early file renders last in the `<head>` (after what the browser
 * fetches and the embedded data: the Vite plugin moves them after the tags it adds, `headTemplatesLast`),
 * the rest at the end of the `<body>`, where nothing waits for them. In id order.
 */
export function placeTemplates(cx: Compiler, doc: P5Parent, early: EarlyParts | null | undefined) {
  if (!cx.headTemplates.size) return;
  const used = new Set<number>();
  early?.ir.templates.forEach((t, i) => { if (t) used.add(i); });
  const head = cx.head ?? findHead(doc), body = findBody(doc);
  for (const [tid, tpl] of [...cx.headTemplates].sort(([a], [b]) => a - b)) {
    // a wrapper or a text run is never cloned by the page module (docs/proposals/flat-anchors.md): its template is
    // in the page only for the early file, which renders it as written
    const t = cx.templates[tid];
    if ((t?.a || t?.tx) && !used.has(tid)) continue;
    const into = used.has(tid) || !body ? head : body;
    if (!into) continue;
    tpl.parentNode = into as never;
    into.childNodes.push(tpl as never);
  }
}

/**
 * The last check of the head templates' numbers: each template the early file or the draw renders is in the page under
 * its number, and each node it binds is where its path says (what `at` in early.ts looks up). Their tables are copies
 * beside the page's: a pass that renumbers or moves templates and forgets one would show other markup in an anchor's
 * place, with nothing to see in the build. That is a fault of the compiler's, not of the page: it throws.
 */
export function checkRendered(cx: Compiler, early: EarlyParts | null | undefined) {
  for (const [what, ir] of [['early', early?.ir], ['draw', early?.draw?.ir]] as const) {
    if (!ir) continue;
    const fail = (x: number, why: string): never => {
      throw new Error(`sinter: ${cx.opts.file}: the page's ${what} script renders template ${x}, ${why}. This is a bug in sinter, not in your page: please report it at https://github.com/tiaforge/sinter/issues`
        + (what === 'draw' ? '. Until it is fixed, `sinter({ firstPaint: { draw: false } })` builds without the draw' : ''));
    };
    for (const n of [...ir.roots, ...ir.templates.flatMap((t) => t?.nodes ?? [])]) for (const b of n.b) for (const x of templatesOf(b)) if (!ir.templates[x]) fail(x, 'which it has no renderer for');
    ir.templates.forEach((t, x) => {
      if (!t) return;
      const page = cx.templates[x], tpl = cx.headTemplates.get(x);
      if (!page || !tpl || attr(tpl, 'id') !== `sn-t-${x}`) return fail(x, 'which is not in the page');
      // (a wrapper or a text run only the draw renders is left out of the page, `placeTemplates`: the page module shows it)
      if (!tpl.parentNode && !page.a && !page.tx) fail(x, 'which is not in the page');
      for (const nd of t.nodes) {
        let n: P5Node | undefined = (t.w ? tpl.content.childNodes[0] : tpl.content) as P5Node | undefined;
        for (const i of nd.path ?? []) n = (n as P5Parent | undefined)?.childNodes?.[i];
        const tag = !n ? null : n.nodeName === '#comment' ? '#' : isElement(n) ? n.tagName : null;
        if (tag !== nd.tag) fail(x, `where its \`${nd.tag === '#' ? '<!--sn-->' : `<${nd.tag}>`}\` is not in its place`);
      }
    });
  }
}

/**
 * Templates written alike in several places of a page, or in several shared definitions (a markdown library's loop over a node's children, in each
 * component that has children) are kept once. Inside a definition every name a row adds is the template's own
 * (`n$17`, `$i17`: rows chain to the caller's scope), so the same markup compiles to other names in each; two
 * subtrees (a template and the templates under it, up to the next definition) are the same when they are equal
 * with the names they bind numbered by position, and the props of the definition around each (`$p16`) read as
 * that definition's: the runtime gives every definition's row its props under one more name, `$pp`, which the kept
 * subtree's functions read instead. The page's own templates are shared the same way: a component used several times is
 * expanded at each use, and its loops and branches compile to the same code wherever they read rows, state and handlers
 * of their own. A name bound outside the subtree must be the same in both (rows chain, so each finds its own anchor's);
 * a prop inlined as another expression makes another form, and only the templates under it that do not read it are
 * shared. A state's id is numbered like a row's names, as in a loop, whose rows all have one. A subtree is not a
 * candidate when something else names it: an action, a stored value, a dialog's binding, fills of its own (their case
 * templates' ids), a dependency path through a definition's props. The others point at the one kept, and theirs are left
 * empty.
 */
export function shareTemplates(cx: Compiler) {
  const u = cx.placedUnit;
  if (!u?.finished) { shareRun(cx); return; }
  // a second pass's unit is shared within when it is made (`units.ts`). What the page adds under its definitions (a tree
  // fill's cases, `finishTreeFills`) is shared here against the unit's subtrees, by the forms they had then: the page's
  // subtrees only, as the old route would find them. A page with definitions of its own beside the unit's, or with
  // templates of its own under a unit's template that is not a definition (whose form the unit's sharing took without
  // them), is compiled again without the unit (`compileTwice`)
  const T = cx.templates, K = u.share!.count;
  if (T.some((t, i) => i >= K && t.item?.startsWith('$p'))) { cx.unitStale = 'definitions of its own beside its unit'; return; }
  let adds = false;
  for (let i = 0; i < K; i++) for (const n of T[i]!.nodes) for (const b of n.b) for (const x of templatesOf(b)) {
    if (x < K) continue;
    if (!T[i]!.item?.startsWith('$p')) { cx.unitStale = 'templates of its own inside its unit\'s rows'; return; }
    adds = true;
  }
  if (adds || T.length > K) shareRun(cx, { kept: u.share!.kept, owner: u.share!.owner, min: K });
}

/**
 * `shareTemplates` over the page, or (`base`) over its templates from `min` on, against the forms `kept` already (a
 * second pass's unit's, `units.ts`): the unit's own templates are not visited. Returns the forms kept, by form.
 */
export function shareRun(cx: Compiler, base?: { kept: ReadonlyMap<string, number>; owner: ReadonlyMap<number, number>; min: number }): { kept: Map<string, number>; owner: Map<number, number> } {
  const T = cx.templates;
  const isDef = (t: TemplateDef | undefined) => !!t?.item?.startsWith('$p');
  const kids = (t: TemplateDef) => t.nodes.flatMap((n) => n.b.flatMap(templatesOf));
  // each template's definition: the one whose markup it is in; -1 for one reached from two
  // (`base`: the unit's templates' owners as its sharing found them, before it pointed one at another)
  const owner = new Map<number, number>(base?.owner ?? []);
  for (const d of T) {
    if (!isDef(d)) continue;
    const todo = kids(d);
    while (todo.length) {
      const id = todo.pop()!, t = T[id];
      if (!t || isDef(t) || owner.get(id) === d.id || (base && id < base.min)) continue;
      owner.set(id, owner.has(id) ? -1 : d.id);
      todo.push(...kids(t));
    }
  }
  for (const [id, o] of [...owner]) if (o === -1) { const todo = [id]; while (todo.length) { const x = todo.pop()!; if (owner.get(x) === -1 && x !== id) continue; owner.set(x, -1); for (const k of kids(T[x]!)) if (!isDef(T[k])) todo.push(k); } }
  // the page's own: what its roots reach before a definition (a component used twice is expanded twice)
  const pages = new Set<number>();
  for (const todo = cx.roots.flatMap((n) => n.b.flatMap(templatesOf)); todo.length;) {
    const id = todo.pop()!, t = T[id];
    if (!t || isDef(t) || pages.has(id) || owner.has(id) || (base && id < base.min)) continue;
    pages.add(id);
    todo.push(...kids(t));
  }
  // a subtree's templates, in order (none past a definition)
  const subtree = (root: number) => {
    const out: number[] = [], seen = new Set<number>();
    const go = (id: number) => { if (seen.has(id) || isDef(T[id])) return; seen.add(id); out.push(id); for (const k of kids(T[id]!)) go(k); };
    go(root);
    return out;
  };
  const esc = (n: string) => n.replace(/\$/g, '\\$');
  const names = (ns: Map<string, string>) => (!ns.size ? /(?!)/g : new RegExp(`(?<![\\w$])(${[...ns.keys()].map(esc).join('|')})(?![\\w$])`, 'g'));
  const KINDS = new Set(['text', 'attr', 'class', 'style', 'show', 'prop', 'for', 'if', 'ch', 'on', 'model']);
  // a head template's markup, serialized once: every subtree around it has it in its form
  const htmls = new Map<number, string | null>();
  const htmlOf = (id: number) => {
    let h = htmls.get(id);
    if (h === undefined) htmls.set(id, (h = cx.headTemplates.has(id) ? parse5.serialize(cx.headTemplates.get(id)!.content) : null));
    return h;
  };
  // the subtree's form with its names numbered, or null when it is not a candidate
  const formOf = (root: number): string | null => {
    const d = owner.get(root);
    if (d === undefined ? !pages.has(root) : d < 0) return null;
    const def = d === undefined ? null : T[d]!.item!;
    const ids = subtree(root), pos = new Map(ids.map((id, i) => [id, i]));
    const ns = new Map<string, string>(def === null ? [] : [[def, '@D']]);
    ids.forEach((id, i) => { const t = T[id]!; t.nodes.forEach((n, j) => { if (n.sid != null) ns.set(`$s${n.sid}`, `@${i}s${j}`); }); if (t.item) ns.set(t.item, `@${i}i`); if (t.index) ns.set(t.index, `@${i}x`); if (t.ii) ns.set(t.ii, `@${i}n`); });
    const re = names(ns), own = def === null ? /(?!)/ : new RegExp(`(?<![\\w$])${esc(def)}(?![\\w$])`);
    // (code by its syntax, `renameCode`: a string that spells a name is not one)
    const code = (i: number | null | undefined) => (i == null ? null : renameCode(cx.fns[i]!, ns));
    let bad = false;
    const path = (p: PathRef) => { if (typeof p === 'string' && own.test(p)) bad = true; return typeof p === 'string' ? p.replace(re, (m) => ns.get(m)!) : p; };
    const ref = (x: number) => (pos.has(x) ? `T${pos.get(x)}` : `A${x}`);
    const form = ids.map((id) => {
      const t = T[id]!;
      const { id: _i, nodes, item: _a, index: _b, ii: _c, key, find: _f, make: _m, ...rest } = t;
      return {
        ...rest, key: code(key), html: htmlOf(id), dialog: cx.dlTemplates.has(id),
        nodes: nodes.map((n) => {
          if (n.persist !== undefined || n.dl) bad = true;
          return {
            ...n, state: code(n.state), sid: n.sid != null, late: cx.lateNodes.has(n), b: n.b.map((b) => {
              // (an action, or a model kept in storage, is the element's own)
              if (!KINDS.has(b.k) || b.at || (b.k === 'on' && b.x != null) || b.p !== undefined) bad = true;
              if (b.f !== undefined && /"\$f": \{/.test(cx.fns[b.f]!)) bad = true;
              const { at: _t, ...o } = b;
              return {
                ...o, f: code(b.f), a: code(b.a), d: b.d?.map(path), w: b.w?.map(path),
                ...(b.s ? { s: { ...b.s, r: code(b.s.r), o: code(b.s.o), d: b.s.d.map(path) } } : {}),
                ...(b.k === 'for' || b.k === 'if' ? { x: ref(b.x!), ...(b.z != null ? { z: ref(b.z) } : {}) } : {}),
                ...(b.k === 'ch' ? { c: b.c!.map(ref) } : {}),
              };
            }),
          };
        }),
      };
    });
      return bad ? null : JSON.stringify(form);
  };
  // from each definition, outer subtrees first: the first of a form is kept, a later one points at it
  const kept = new Map<string, number>(base?.kept ?? []), to = new Map<number, number>(), visited = new Set<number>(), sharedBy = new Set<number>();
  const go = (id: number) => {
    if (visited.has(id) || isDef(T[id]) || (base && id < base.min)) return;
    visited.add(id);
    const f = formOf(id), k = f === null ? undefined : kept.get(f);
    if (k !== undefined && k !== id) { to.set(id, k); sharedBy.add(k); for (const x of subtree(id)) visited.add(x); return; }
    if (f !== null) kept.set(f, id);
    for (const x of kids(T[id]!)) go(x);
  };
  for (const d of T) {
    if (!isDef(d)) continue;
    for (const x of kids(d)) go(x);
  }
  // (then the page's, in their order: a definition's subtree is kept over one of the page's)
  for (const x of [...pages].sort((a, b) => a - b)) go(x);
  if (!to.size) return { kept, owner };
  const point = (n: NodeDef) => {
    for (const b of n.b) {
      if ((b.k === 'for' || b.k === 'if') && to.has(b.x!)) b.x = to.get(b.x!);
      if ((b.k === 'for' || b.k === 'if') && b.z != null && to.has(b.z)) b.z = to.get(b.z);
      if (b.k === 'ch') b.c = b.c!.map((x) => to.get(x) ?? x);
    }
  };
  // what the others held goes: their functions (unless used elsewhere), their head templates
  const drop = (i: number | null | undefined) => {
    if (i == null || --cx.fnUses[i]! > 0) return;
    cx.fnIndex.delete(cx.fns[i]!);
    cx.fns[i] = '0';
  };
  for (const from of to.keys()) {
    for (const id of subtree(from)) {
      const t = T[id]!;
      drop(t.key);
      for (const n of t.nodes) { drop(n.state); for (const b of n.b) { drop(b.f); drop(b.a); if (b.s) { drop(b.s.r); drop(b.s.o); } } }
      T[id] = { id, nodes: [] };
      cx.headTemplates.delete(id);
    }
  }
  for (const n of cx.roots) point(n);
  for (const t of T) for (const n of t.nodes) point(n);
  // the kept subtrees read their definition's props as `$pp`: they render inside other definitions too
  const fresh = (code: string, at: Site | null) => {
    const i = cx.fn(code, at);
    if (cx.fns[i] !== '0') return i;
    cx.fnUses[i]!--;
    cx.fnIndex.set(code, (cx.fns.push(code) - 1));
    const j = cx.fns.length - 1;
    cx.fnUses[j] = 1;
    cx.fnAt[j] = at;
    return j;
  };
  for (const k of sharedBy) {
    if (!owner.has(k)) continue;
    const own = new Map([[T[owner.get(k)!]!.item!, '$pp']]);
    const swap = (i: number | undefined) => {
      if (i === undefined) return i;
      const code = renameCode(cx.fns[i]!, own);
      if (code === cx.fns[i]) return i;
      const j = fresh(code, cx.fnAt[i] ?? null);
      drop(i);
      return j;
    };
    for (const id of subtree(k)) {
      const t = T[id]!;
      if (t.key != null) t.key = swap(t.key) ?? null;
      for (const n of t.nodes) { if (n.state !== undefined) n.state = swap(n.state); for (const b of n.b) { if (b.f !== undefined) b.f = swap(b.f); if (b.a !== undefined) b.a = swap(b.a); if (b.s) { b.s.r = swap(b.s.r)!; b.s.o = swap(b.s.o)!; } } }
    }
  }
  return { kept, owner };
}

/**
 * A binding `prerender()` wrote into the HTML that reads nothing (no data, URL or language) but
 * state nothing writes can never change: the page module leaves it out, with its function when
 * nothing else uses it, and its node when nothing else is bound there (`data-sn` too). The roots
 * after it are renumbered.
 */
export function dropConstants(cx: Compiler) {
  const written = writtenState(cx);
  // a state field no write reaches keeps its first value, which the HTML has
  const fixed = (d: string) => {
    // a `file:` resource's value and status never change; a helper that folded read no `$locale`
    if (fileConstant(cx, d) || (d === '$locale' && cx.opts.helperFold)) return true;
    const m = /^\$s(\d+)\.([^.]+)/.exec(d);
    return !!m && m[2] !== '*' && m[2] !== '**' && !written.has(`$s${m[1]}`) && !written.has(`$s${m[1]}.${m[2]}`);
  };
  const drop = (b: Binding) => cx.painted.has(b) && !b.w?.length && b.k !== 'model' && strs(b.d).every(fixed);
  const gone = new Set<NodeDef>();
  for (const node of cx.textFolded) {
    if (!node.b.every(drop)) continue;
    for (const b of node.b) { if (b.f !== undefined) cx.fnUses[b.f]!--; freeze(cx, b.d); cx.dropped.add(b); }
    touch(cx, node);
    node.b = [];
    gone.add(node);
  }
  for (const { el, node } of cx.paints) {
    // a kept element's bindings stay, constants too: the next page passes it other values (swaps, §3)
    if (inKept(cx, el)) continue;
    const keep = node.b.filter((b) => !drop(b));
    if (keep.length === node.b.length) continue;
    for (const b of node.b) if (drop(b)) { if (b.f !== undefined) cx.fnUses[b.f]!--; freeze(cx, b.d); cx.dropped.add(b); }
    touch(cx, node);
    node.b = keep;
    if (!keep.length && node.state === undefined && node.sid === undefined) {
      gone.add(node);
      touch(cx, el);
      el.attrs = el.attrs.filter((a) => a.name !== 'data-sn');
    }
  }
  // in templates: what was written into the template's markup, and nodes left with nothing
  for (const t of cx.templates) {
    const out = new Set<NodeDef>();
    for (const node of t.nodes) {
      if (!node.b.some((b) => cx.tplPainted.has(b))) continue;
      for (const b of node.b) if (cx.tplPainted.has(b)) { if (b.f !== undefined) cx.fnUses[b.f]!--; freeze(cx, b.d); cx.dropped.add(b); }
      touch(cx, node);
      node.b = node.b.filter((b) => !cx.tplPainted.has(b));
      if (!node.b.length && node.state === undefined && node.sid === undefined) out.add(node);
    }
    if (!out.size) continue;
    const at = new Map<number, number>();
    t.nodes.forEach((n, i) => { if (!out.has(n)) at.set(i, at.size); });
    const re = (i: number | undefined) => (i === undefined || i < 0 ? i : at.get(i)!);
    touch(cx, t);
    t.nodes = t.nodes.filter((n) => !out.has(n));
    for (const n of t.nodes) {
      touch(cx, n);
      if (n.p !== undefined) n.p = re(n.p);
      for (const b of n.b) if (b.y !== undefined) { touch(cx, b); b.y = re(b.y); }
    }
  }
  // a function nothing uses: a placeholder keeps the others' indexes
  for (let i = 0; i < cx.fns.length; i++) if (cx.fnUses[i] === 0) cx.fns[i] = '0';
  if (!gone.size) return;
  const at = new Map<number, number>();
  cx.roots.forEach((n, i) => { if (!gone.has(n)) at.set(i, at.size); });
  const re = (i: number | undefined) => (i === undefined || i < 0 ? i : at.get(i)!);
  const kept = cx.roots.filter((n) => !gone.has(n));
  for (const n of kept) {
    if (n.p !== undefined) n.p = re(n.p);
    for (const b of n.b) if (b.y !== undefined) b.y = re(b.y);
  }
  for (const r of cx.resources) if (r.scope !== undefined) r.scope = re(r.scope);
  for (const x of cx.syncs) if (x.scope !== undefined) x.scope = re(x.scope);
  cx.roots.splice(0, cx.roots.length, ...kept);
}

/**
 * A dependency on a state field nothing writes never fires: it is left out of every binding's and
 * resource's `d`/`deps`, so the runtime subscribes to nothing for it (the page module only: the early
 * chunk, made before, decides what is known by the full list).
 */
export function fixedDeps(cx: Compiler) {
  const written = writtenState(cx);
  const fixed = (d: PathRef) => {
    const m = typeof d === 'string' ? /^\$s(\d+)\.([^.]+)/.exec(d) : null;
    return !!m && m[2] !== '*' && m[2] !== '**' && !written.has(`$s${m[1]}`) && !written.has(`$s${m[1]}.${m[2]}`);
  };
  // (what is left out is frozen: `fixedState`)
  const strip = (ds: PathRef[] | undefined) => { if (!ds?.some(fixed)) return ds; freeze(cx, ds.filter(fixed)); return ds.filter((d) => !fixed(d)); };
  const nodes = [...cx.roots, ...cx.templates.flatMap((t) => t.nodes)];
  for (const n of nodes) for (const b of n.b) if (b.d) b.d = strip(b.d)!;
  for (const r of cx.resources) if (r.deps) r.deps = strip(r.deps);
  // a state field nothing writes and no function reads anymore (its readers were written into the markup): out of the state
  // which functions read each state object whole (`$s0`, not followed by `.`) or a field of it (`$s0.k`):
  // one scan of the functions, instead of a regular expression per field over every function
  const readers = stateReaders(cx.fns);
  const byOther = (key: string, own: string) => { const r = readers.get(key); return !!r && (r.size > 1 || !r.has(own)); };
  const inits = new Map(cx.stateInits.map((x) => [x.sid, x] as const).reverse());
  const emptied = new Set<NodeDef>();
  for (const n of nodes) {
    if (n.sid === undefined || n.state === undefined) continue;
    const st = inits.get(n.sid);
    if (!st || st.persist) continue;
    const sid = n.sid, own = cx.fns[n.state]!;
    // the whole object read (`$s0[k]`, passed on): every field stays
    if (byOther(`$s${sid}`, own)) continue;
    const unread = (k: string) => !written.has(`$s${sid}.${k}`) && !byOther(`$s${sid}.${k}`, own);
    const keep = st.fields.filter((x) => !unread(x.key));
    if (keep.length === st.fields.length || !keep.every((x) => x.code.startsWith('($) => ('))) continue;
    cx.fnUses[n.state]!--;
    if (cx.fnUses[n.state] === 0) cx.fns[n.state] = '0';
    if (!keep.length) { emptied.add(n); continue; }
    n.state = cx.fn(`($) => ({ ${keep.map((x) => `${JSON.stringify(x.key)}: (${x.code.slice('($) => ('.length, -1)})`).join(', ')} })`);
  }
  dropEmptyStates(cx, emptied);
}

/**
 * A page-level `data-sn-state` none of whose fields are left (nothing writes or reads them) is no
 * scope at all: its node goes when nothing else is bound there, with its `data-sn` id, and the nodes
 * inside take the scope around it. A branch's or row's state stays, with no fields.
 */
function dropEmptyStates(cx: Compiler, emptied: Set<NodeDef>) {
  const gone = new Set<NodeDef>();
  for (const n of emptied) {
    const i = cx.roots.indexOf(n);
    if (i < 0 || n.b.length) { n.state = cx.fn('($) => ({})'); continue; }
    gone.add(n);
    for (const m of cx.roots) if (m.p === i) m.p = n.p;
    const el = cx.paints.find((x) => x.node === n)?.el;
    if (el) el.attrs = el.attrs.filter((a) => a.name !== 'data-sn');
  }
  if (!gone.size) return;
  // a resource or stream declared in it: in the scope around it
  for (const r of [...cx.resources, ...cx.syncs]) {
    const s = r.scope === undefined ? undefined : cx.roots[r.scope];
    if (s && gone.has(s)) r.scope = s.p;
  }
  const at = new Map<number, number>();
  cx.roots.forEach((n, i) => { if (!gone.has(n)) at.set(i, at.size); });
  const re = (i: number | undefined) => (i === undefined || i < 0 ? i : at.get(i)!);
  const kept = cx.roots.filter((n) => !gone.has(n));
  for (const n of kept) {
    if (n.p !== undefined) n.p = re(n.p);
    for (const b of n.b) if (b.y !== undefined) b.y = re(b.y);
  }
  for (const r of cx.resources) if (r.scope !== undefined) r.scope = re(r.scope);
  for (const x of cx.syncs) if (x.scope !== undefined) x.scope = re(x.scope);
  cx.roots.splice(0, cx.roots.length, ...kept);
}

/**
 * Every state field something can write, as `$s<sid>.<field>`, or `$s<sid>` for a write that may
 * reach any of its fields (a computed key, `**`): handlers, models, actions' `then`/`catch`,
 * resources' and events' `then`, component scripts (their `cmp` bindings), and the runtime's own
 * (a form's `$error`, persisted values restored from storage).
 */
/** The state fields `deps` reads, by where their `data-sn-state` was written (`file:offset#field`): the same in both passes. */
export function stateSites(cx: Compiler, deps: PathRef[] | undefined): Set<string> {
  const out = new Set<string>();
  for (const d of strs(deps)) {
    const m = /^\$s(\d+)\.([^.]+)/.exec(d);
    const at = m && m[2] !== '*' && m[2] !== '**' ? cx.stateAt.get(Number(m[1])) : undefined;
    const key = at && siteKey(cx, at.site.el);
    if (key) out.add(`${key}#${m![2]}`);
  }
  return out;
}

/** the placeholders' root nodes, last, with the last ids */
export function placeholders(cx: Compiler) {
  settleSpace(cx);
  for (const { el, node } of cx.pendingSpace) {
    // in a kept element, from its range: the next page's code finds it there, where its own id would be another node's
    const kept = keptOf(cx, el), at = kept !== undefined ? cx.keptNext.get(kept) : undefined;
    if (kept !== undefined && at !== undefined) {
      node.id = at;
      cx.keptNext.set(kept, at + 1);
      if (at + 1 - keptBase(kept) > KEPT_IDS) report(cx, el, null, 'SN346', `a kept element binds at most ${KEPT_IDS} nodes (\`${kept}\` binds ${at + 1 - keptBase(kept)})`, 0);
      cx.keptBound.add(kept);
    } else node.id = cx.nextId++;
    setAttr(el, 'data-sn', String(node.id));
    cx.roots.push(node);
  }
}

/**
 * `embed`: a placeholder at the end of the head for each resource without one whose `src`,
 * `when` and `model` (paginate) read only `$url`, constants and helpers (what a server knows at the
 * page request; helpers make it a request only a resolver can make)
 */
/** the values of the `file:` resources, as embedded data in the head (not placeholders: nothing for a server to fill) */
export function fileScripts(cx: Compiler, doc: DefaultTreeAdapterMap['document']) {
  const html = doc.childNodes.find((n) => isElement(n) && n.tagName === 'html') as P5Element | undefined;
  const head = html?.childNodes.find((n) => isElement(n) && n.tagName === 'head') as P5Element | undefined;
  cx.headEl = head ?? null;
  if (!head || !cx.fileData.size) return;
  // the elements now, their JSON once the page is compiled and only for what is left (`fileJson`): a list that every
  // page of a `<html data-sn-for>` template declares would otherwise be written and parsed in each, and then dropped
  for (const d of cx.fileData.values()) {
    const el = parse5.defaultTreeAdapter.createElement('script', parse5.html.NS.HTML, [{ name: 'type', value: 'application/json' }, { name: 'data-sn', value: String(d.id) }]);
    parse5.defaultTreeAdapter.appendChild(head, el);
    d.el = el;
  }
}

function reportLate(cx: Compiler, el: P5Element, a: string | null, code: Code, message: string, at: number, hint?: string) {
  const n = cx.diagnostics.length;
  report(cx, el, a, code, message, at, hint);
  if (collecting(cx)) cx.lateDiags.push(...cx.diagnostics.splice(n));
}

/**
 * What the browser's code reads of each `file:` value (`resourceReads` over the page module's functions and the early
 * file's), so that only that is embedded (`prune`): a build's, where nothing can change the value or read it by a
 * route that code does not show. Whole in dev (its modules are replaced while the page stays), with `select` (read
 * below its path), and when the page writes one (aliases included), a store function names one by its name (`merge`,
 * `upsert`, `remove`), or a stream feeds it.
 */
function embedReads(cx: Compiler, early: EarlyParts | null | undefined): Map<string, string[][]> | null {
  if (cx.opts.dev) return null;
  const code = [...cx.fns, ...(early?.fns ?? [])].filter((c) => c !== '0');
  if (code.some((c) => /\$f\.(merge|upsert|remove)\(/.test(c))) return null;
  for (const n of [...cx.roots, ...cx.templates.flatMap((t) => t.nodes)]) for (const b of n.b) if (strs(b.w).some((w) => w === '$r' || w.startsWith('$r.'))) return null;
  for (const w of [...cx.actions.map((a) => a.w), ...cx.resources.map((r) => r.w), ...cx.syncs.flatMap((x) => x.events.map((e) => e.w))]) if (strs(w).some((x) => x === '$r' || x.startsWith('$r.'))) return null;
  const r = resourceReads(code);
  return r.all ? null : r.reads;
}

export function fileJson(cx: Compiler, early?: EarlyParts | null) {
  let reads: Map<string, string[][]> | null | undefined;
  for (const [name, d] of cx.fileData) if (d.el && !d.el.childNodes.length && d.el.parentNode) {
    // what the browser still reads: only the fields `fields` names, of each entry; a collection's is named, always,
    // so that what a CMS returns and no page shows does not ship (SN344)
    if (d.content && !d.fields && d.at) reportLate(cx, d.at, d.at.tagName === 'html' ? 'data-sn-for' : 'src', 'SN344', `browser code reads \`${name}\`, a collection, so it would ship to the page: name the fields it gets with \`fields="…"\`${d.at.tagName === 'html' ? ' on its list' : ''}`, 0, 'a collection holds what a loader returned, which can be more than a page shows (a CMS\'s internal fields); `fields="sku,name,price"` ships those of each entry, and nothing else');
    parse5.defaultTreeAdapter.insertText(d.el, `\u0001sn-json:${d.id}\u0001`);
    cx.opts.track?.read.add(name);
    const value = d.fields ? pickFields(d.value, d.fields) : d.value;
    // only what the code reads of it: an object's fields, at each depth the reads name them (a list is kept whole)
    if (reads === undefined) reads = embedReads(cx, early);
    const def = cx.resources.find((x) => x.name === name);
    const paths = reads && !def?.select && !cx.page.fed.has(name) ? reads.get(name) ?? [] : null;
    cx.jsonOut.set(d.id, paths ? prune(value, paths) : value);
  }
}

export function addPlaceholders(cx: Compiler, doc: DefaultTreeAdapterMap['document']) {
  const html = doc.childNodes.find((n) => isElement(n) && n.tagName === 'html') as P5Element | undefined;
  const head = html?.childNodes.find((n) => isElement(n) && n.tagName === 'head') as P5Element | undefined;
  if (!head) return;
  for (const def of cx.resources) {
    if (def.data != null || def.call || def.each || (unembedded(cx, def.name) && !signedOut(cx, def.name)) || !def.src.length) continue;
    if (!strs(def.deps).every((d) => d === '$url' || d.startsWith('$url.'))) continue;
    const codes = [...def.src.filter((x): x is number => typeof x === 'number'), ...(def.when != null ? [def.when] : []), ...(def.paginate?.start != null ? [def.paginate.start] : [])].map((i) => cx.fns[i]!);
    if (codes.some((c) => /\$\.\$(?!url\b)/.test(c))) continue;
    const id = cx.nextId++;
    def.data = id;
    if (unembedded(cx, def.name)) def.so = 1;
    cx.embedded.set(def.name, id);
    const el = parse5.parseFragment(`<script type="application/json" data-sn="${id}"></script>`).childNodes[0] as P5Element;
    el.parentNode = head;
    head.childNodes.push(el as never);
  }
}

/** The embedded-data placeholders a server can fill, with each resource's request where the URL alone decides it. */
export function embedSlots(cx: Compiler): EmbedSlot[] {
  const out: EmbedSlot[] = [], arrays = urlArrays(cx);
  for (const def of cx.resources) {
    if (def.data == null || def.fx) continue;
    const parts = def.call || def.each ? null : def.src.map((x) => {
      if (typeof x === 'string') return x;
      const m = URL_READ.exec(cx.fns[x]!);
      return m ? { url: m[1]! } : null;
    });
    const pg = def.paginate;
    const startUrl = pg?.start != null ? URL_READ.exec(cx.fns[pg.start]!)?.[1] ?? null : undefined;
    const described = parts && parts.length && parts.every((x) => x != null) && startUrl !== null;
    out.push({
      id: def.data, resource: def.name, src: described ? parts as EmbedSlot['src'] : null,
      ...(cx.apiOfResource.get(def.name)?.headers ? { headers: cx.apiOfResource.get(def.name)!.headers } : {}),
      // a `when` that reads an array parameter is the browser's to evaluate
      ...(def.when != null ? { when: (!arrays.some((n) => readsParam(cx.fns[def.when!]!, n)) && condOf(cx.fns[def.when]!)) || true as const } : {}), ...(pg ? { query: Object.entries(firstParams(pg)) } : {}),
      ...(pg && startUrl ? { start: { url: startUrl, key: pg.skipParam ?? pg.pageParam, size: pg.size, ...(pg.skipParam ? { skip: true as const } : {}), query: Object.entries(pageParams(pg, 2)) } } : {}),
    });
  }
  return out.sort((a, b) => a.id - b.id);
}

/**
 * A resource that only elements inside `<dialog>`s read (bindings, state, actions, their handlers)
 * is not needed for the first paint: its requests go out with low priority (`lo`), so the
 * visible content's requests get the bandwidth first. A read anywhere else, in another
 * resource's `src`/`when`/`then`, or in a stream's events keeps the default priority.
 */
export function markLowPriority(cx: Compiler) {
  const codes: string[] = [];
  const fn = (i: number | null | undefined) => { if (i != null) codes.push(cx.fns[i]!); };
  const action = (a: ActionDef) => { for (const x of a.url) if (typeof x === 'number') fn(x); fn(a.when); fn(a.body); fn(a.optimistic); fn(a.then); fn(a.catch); fn(a.confirm); if (a.call) { fn(a.call.args); fn(a.call.run); } };
  const node = (n: NodeDef) => { fn(n.state); for (const b of n.b) { fn(b.f); fn(b.a); if (b.k === 'on' && b.x != null) action(cx.actions[b.x]!); } };
  for (const n of cx.roots) if (!n.dl) node(n);
  for (const t of cx.templates) if (!cx.dlTemplates.has(t.id)) for (const n of t.nodes) if (!n.dl) node(n);
  for (const r of cx.resources) { for (const x of r.src) if (typeof x === 'number') fn(x); fn(r.when); fn(r.then); if (r.each) fn(r.each.list); if (r.call) { fn(r.call.args); fn(r.call.run); } fn(r.paginate?.cursor); }
  for (const y of cx.syncs) { for (const x of y.src) if (typeof x === 'number') fn(x); for (const e of y.events) { fn(e.value); fn(e.when); fn(e.then); } }
  const read = new Set<string>();
  for (const c of codes) for (const m of c.matchAll(/\$\.\$(?:r|meta)\.([A-Za-z_$][\w$]*)/g)) read.add(m[1]!);
  for (const r of cx.resources) if (!read.has(r.name) && r.data == null) r.lo = 1;
}

/**
 * Why the page needs the runtime, in document order: each element with something bound, a state or a
 * component script (by its first sinter attribute), each resource and stream. Empty: nothing runs.
 */
/** why a node's bindings (or the rows of its templates) stayed in the browser, when an app helper's call kept them there */
function whyNotFolded(cx: Compiler, n: NodeDef, seen = new Set<number>()): string | null {
  for (const b of n.b) {
    const w = b.f !== undefined ? cx.foldWhy.get(cx.fns[b.f]!) : undefined;
    if (w) return w;
    if ((b.k === 'for' || b.k === 'if' || b.k === 'else') && b.x !== undefined && !seen.has(b.x)) {
      seen.add(b.x);
      for (const m of cx.templates[b.x]?.nodes ?? []) { const r = whyNotFolded(cx, m, seen); if (r) return r; }
    }
  }
  if (n.state !== undefined) {
    const st = cx.stateInits.find((x) => x.sid === n.sid);
    for (const f of st?.fields ?? []) { const w = cx.foldWhy.get(f.code); if (w) return w; }
  }
  return null;
}

/**
 * `data-sn-signed-in`, checked (SN347): the page's API with a \`token\` (one: with several, the one the page's resources
 * use, and only one), its \`signIn\`, which must not be this page (a loop). Null without the attribute or when it is wrong.
 */
export function signedInGuard(cx: Compiler): NonNullable<IR['si']> | null {
  const g = cx.signedIn;
  if (!g) return null;
  const fail = (m: string, hint?: string) => { report(cx, g.el, 'data-sn-signed-in', 'SN347', m, 0, hint); return null; };
  const all = (cx.opts.apis?.list ?? []).filter((a) => a.token);
  if (!all.length) return fail('`data-sn-signed-in` needs an API with a `token` (`sinter({ apis: { main: { token } } })`): with none, the page cannot tell whether the visitor is signed in', 'a session cookie the browser keeps is the server\'s to check: answer the page\'s requests with a 401 and redirect there');
  const used = new Set([...cx.apiOfResource.values()].filter((a) => a.token).map((a) => a.name));
  const cands = used.size ? all.filter((a) => used.has(a.name)) : all;
  if (cands.length > 1) return fail(`\`data-sn-signed-in\`: ${cands.map((a) => `\`${a.name}\``).join(' and ')} have a \`token\`${used.size ? ' and the page reads both' : ''}: which session the page needs is not clear`, 'give the token to one API, or keep the page\'s resources on one of them');
  const a = cands[0]!, to = a.token!.signIn;
  if (!to) return fail(`\`data-sn-signed-in\`: the API \`${a.name}\` has no \`token.signIn\`, the page a signed-out visitor goes to`);
  const path = new URL(to.to, 'http://x').pathname, segs = path.split('/').filter(Boolean);
  const mine = cx.pathList.some((p) => { const w = p.split('/').filter(Boolean); return w.length === segs.length && w.every((x, i) => x[0] === ':' || x === segs[i]); });
  if (mine) return fail(`\`data-sn-signed-in\` on the sign-in page (\`${to.to}\`, the API \`${a.name}\`'s \`token.signIn\`): a signed-out visitor would be sent here again and again`, 'remove it from this page');
  const t = a.token!;
  return { a: a.name, t: { s: t.storage === 'local' ? 'l' : 's', k: t.key }, i: signInWire(localSignIn(to, cx.opts.locale)), ...(g.f != null ? { f: g.f } : {}) };
}

/** a URL's literal start in the page's language when it names one of the site's pages (`inLanguage`); else as written */
export function inPageLanguage(cx: Compiler, start: string): string {
  const l = cx.opts.locale;
  if (cx.opts.points) {
    for (const x of cx.opts.points) { const r = inPoint(start, x.prefix, cx.opts.base ?? l?.base, x.pages); if (r !== start) return r; }
    return start;
  }
  return l?.list && l.pages ? inLanguage(start, l.name, { base: l.list[0]!, list: l.list, ...(l.paths ? { paths: l.paths } : {}) }, l.base, l.pages) : start;
}

export function runtimeReasons(cx: Compiler): RuntimeReason[] {
  const out: Array<RuntimeReason & { at: number }> = [];
  const self = cx.canonicalLink;
  const at = (el: P5Element, attrName: string | null) => ({ ...locOf(cx, el, attrName), at: el.sourceCodeLocation?.startOffset ?? 0 });
  const BY_KIND: Record<string, string> = { text: 'data-sn-text', attr: 'data-sn-attr', class: 'data-sn-class', style: 'data-sn-style', show: 'data-sn-show', model: 'data-sn-model', if: 'data-sn-if', for: 'data-sn-for' };
  const written = (el: P5Element) => Object.keys(el.sourceCodeLocation?.attrs ?? {});
  const nameOf = (el: P5Element, b: Binding | undefined): string | null => {
    const names = written(el);
    const want = b ? (b.k === 'on' && b.n ? `data-sn-on-${b.n}` : b.k === 'attr' && b.n === 'data-sn-vt' ? 'data-sn-transition' : BY_KIND[b.k]) : 'data-sn-state';
    if (want && names.includes(want)) return want;
    return names.find((n) => n.startsWith('data-sn-') && !['data-sn-with', 'data-sn-component', 'data-sn-key', 'data-sn-early'].includes(n)) ?? null;
  };
  const elOf = new Map(cx.paints.map((x) => [x.node, x.el]));
  for (const n of cx.roots) {
    if (!n.b.length && n.state === undefined) continue;
    // an anchor (a loop, branch, choice or recursion point left to the browser) paints nothing: its element
    // is the template or tag it took the place of, so that it is never left out
    const el = elOf.get(n) ?? cx.tplEls.get(n) ?? cx.pointOf.get(n)?.el ?? cx.anchorEls.get(n);
    if (el === self) continue;
    // (no element to point at: still a reason, at the page, so that a page never ships code without one)
    if (!el) { const k = n.b[0] && BY_KIND[n.b[0].k]; out.push({ what: `${k ? `\`${k}\`` : 'a binding'} (where it was written is not known)`, file: cx.opts.file, line: 1, col: 1, at: 0 }); continue; }
    const b = n.b.find((x) => x.k === 'cmp') ?? n.b[0];
    if (b?.k === 'cmp') { out.push({ what: `the script of \`<${cx.useOf.get(el)?.name ?? el.tagName}>\``, ...at(el, null) }); continue; }
    const name = nameOf(el, b);
    const why = whyNotFolded(cx, n);
    out.push({ what: `${name ? `\`${name}\`` : `\`<${cx.points.get(el) ?? el.tagName}>\``}${why ? ` (${why})` : ''}`, ...at(el, name) });
  }
  // a fill of a tree placement that renders in the browser whatever its data (`fillStays`): named, with why
  for (const F of new Set(cx.caseFill.values())) {
    const why = fillStays(cx, F);
    const el = F.nodes.find(isElement);
    if (!why || !el) continue;
    const tag = cx.useOf.get(el)?.host ?? el;
    out.push({ what: `the fill \`<${tag.tagName} slot="${F.k}">\` (${why}, so it renders in the browser)`, ...at(tag, null) });
  }
  for (const r of cx.resources) {
    const el = cx.declAt.get(r);
    out.push({ what: `resource \`${r.name}\``, ...(el ? at(el, 'name') : { file: cx.opts.file, line: 1, col: 1, at: 0 }) });
  }
  for (const x of cx.syncs) {
    const el = cx.declAt.get(x);
    out.push({ what: '`<sn-sync>`', ...(el ? at(el, null) : { file: cx.opts.file, line: 1, col: 1, at: 0 }) });
  }
  // the page needs a session: the early script and the page module send a signed-out visitor to sign in
  if (cx.signedIn) out.push({ what: '`data-sn-signed-in` (it sends a signed-out visitor to sign in)', ...at(cx.signedIn.el, 'data-sn-signed-in') });
  // a kept element needs the swap's code to be kept (with swaps on)
  if (cx.opts.swap) for (const el of cx.permanentEls) out.push({ what: '`data-sn-permanent` (links swap the next page in around it)', ...at(el, 'data-sn-permanent') });
  const page = (r: RuntimeReason) => (r.file === cx.opts.file ? 0 : 1);
  return out.sort((a, b) => page(a) - page(b) || (a.file === b.file ? a.at - b.at : 0)).map(({ at: _, ...r }) => r);
}

/**
 * A page that uses a library's scoped styles: `@layer sinter-lib;` in a stylesheet linked before
 * anything else in its head, so the libraries' layer comes first and the app's own layers and its
 * unlayered CSS win. An app that declares the layer itself (`@layer reset, sinter-lib, app;`) in a
 * stylesheet before it places it among its layers.
 */
export function declareLayers(cx: Compiler, doc: DefaultTreeAdapterMap['document']) {
  if (!cx.opts.componentCss || ![...cx.uses.keys()].some((n) => cx.componentFiles.get(n)?.lib && cx.componentFiles.get(n)?.css)) return;
  const head = findHead(doc);
  if (!head) return;
  const link = parse5.parseFragment(`<link rel="stylesheet" href="${cx.opts.componentCss(LAYERS_SHEET).replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`)}">`).childNodes[0] as P5Element;
  link.parentNode = head;
  const first = head.childNodes.findIndex((c) => isElement(c) && (c.tagName === 'link' || c.tagName === 'style'));
  head.childNodes.splice(first < 0 ? head.childNodes.length : first, 0, link as never);
}

/**
 * A page with nothing to run: the stylesheets its module would have imported (the components' scoped
 * styles, the images' rules) are linked in its head instead, for the bundler to build.
 */
export function linkStyles(cx: Compiler, doc: DefaultTreeAdapterMap['document'], images: string | null) {
  const head = findHead(doc);
  if (!head) return;
  const hrefs = [
    ...(images ? [images] : []),
    ...(cx.opts.componentCss ? [...cx.uses.keys()].sort().filter((n) => cx.componentFiles.get(n)?.css).map((n) => cx.opts.componentCss!(n)) : []),
  ];
  const esc = (v: string) => v.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);
  for (const href of hrefs) {
    const link = parse5.parseFragment(`<link rel="stylesheet" href="${esc(href)}">`).childNodes[0] as P5Element;
    link.parentNode = head;
    head.childNodes.push(link as never);
  }
}

export function injectScript(cx: Compiler, doc: DefaultTreeAdapterMap['document'], early: string | null) {
  const html = doc.childNodes.find((n) => isElement(n) && n.tagName === 'html') as P5Element | undefined;
  const head = html?.childNodes.find((n) => isElement(n) && n.tagName === 'head') as P5Element | undefined;
  if (!head) return;
  const esc = (v: string) => v.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);
  // first paint: the requests fixed at build time start while the head is parsed, before any script;
  // the runtime's fetch() takes the preloaded response (same URL and credentials mode)
  if (cx.opts.early) {
    // another origin named in a `src`: its connection (DNS, TCP, TLS) is made while the page bundle downloads,
    // instead of when the first request leaves the runtime; anonymous, as the request layer and EventSource connect
    const links = [...preconnects(cx.resources, cx.syncs).map((o) => `<link rel="preconnect" href="${esc(o)}" crossorigin>`), ...preloadLinks(cx)]
      .map((t) => parse5.parseFragment(t).childNodes[0] as P5Element);
    for (const l of links) l.parentNode = head;
    // after the leading <meta>s (charset first) and the values the early script reads, before stylesheets and scripts
    head.childNodes.splice(headStart(cx, head), 0, ...(links as never[]));
  }
  if (early) {
    // with `observe`, a classic script (the dev server bundles it) after the leading <meta>s and the values it reads
    // (`placeFolded`), before stylesheets (a classic script waits for those before it) and scripts: it renders as the
    // parser goes; else a render-blocking module, before the page module
    const observe = !!cx.opts.observe;
    const tag = parse5.parseFragment(observe ? `<script src="${esc(early)}"></script>` : `<script type="module" src="${esc(early)}" blocking="render"></script>`).childNodes[0] as P5Element;
    tag.parentNode = head;
    OWN_SCRIPTS.add(tag);
    if (observe) head.childNodes.splice(headStart(cx, head), 0, tag as never);
    else head.childNodes.push(tag as never);
  }
  const src = cx.opts.moduleSrc ?? `./${basename(cx.opts.file).replace(/\.html?$/, '')}.sinter.js`;
  const frag = parse5.parseFragment(`<script type="module" src="${esc(src)}"></script>`);
  const script = frag.childNodes[0] as P5Element;
  script.parentNode = head;
  OWN_SCRIPTS.add(script);
  head.childNodes.push(script as never);
  // builds: where the Vite plugin writes the head scripts (`headMark`), before the first of the head's own elements
  // that is a stylesheet, a module preload or a script (a classic script waits for the stylesheets before it, and the
  // page module waits for the early script); the values the early script reads are no such script (`placeFolded`).
  // Not before the charset declaration (`headStart`), even where a stylesheet or script of the page's own is
  if (cx.opts.headMark) {
    const start = headStart(cx, head);
    const first = head.childNodes.findIndex((n, i) => i >= start && isElement(n) && (n.tagName === 'script' ? !cx.earlyValues.has(n) : n.tagName === 'link' && /^(stylesheet|modulepreload)/i.test(attr(n, 'rel') ?? '')));
    const mark = parse5.parseFragment(`<!--${cx.opts.headMark}-->`).childNodes[0]!;
    mark.parentNode = head;
    head.childNodes.splice(first, 0, mark as never);
  }
}

/** with swaps on, whether `n` is a kept element or inside one */
export function inKept(cx: Compiler, n: P5Node): boolean {
  return keptOf(cx, n) !== undefined;
}

/** with swaps on, the name of the kept element `n` is or is in */
export function keptOf(cx: Compiler, n: P5Node): string | undefined {
  if (!cx.opts.swap) return;
  for (let p: P5Node | null = n; p; p = (p as P5Element).parentNode as P5Node | null) if (cx.permanentEls.includes(p as P5Element)) return cx.permanentNames[cx.permanentEls.indexOf(p as P5Element)];
}

/**
 * Same-page links (query-links.ts): the query parameters the page reads, from the IR's dependencies
 * (`$url.<name>`); null when it reads `$url` whole or by a computed name, or has none.
 */
export function urlReads(cx: Compiler, ir: IR, patterns: string[]): string[] | null {
  const fromPath = new Set(patterns.flatMap((p) => p.split('/').filter((x) => x[0] === ':').map((x) => x.slice(1))));
  const names = new Set<string>();
  let whole = false;
  eachPath(ir, (p) => {
    if (typeof p !== 'string' || (p !== '$url' && !p.startsWith('$url.'))) return;
    const n = p.slice(5).split('.')[0] ?? '';
    // `$url`, `$url[k]` (`*`) and the like: every parameter may be read
    if (p === '$url' || /^[*#~{]/.test(n)) whole = true;
    else names.add(n);
  }, () => {});
  const query = [...names].filter((n) => !fromPath.has(n));
  return whole || !query.length ? null : [...names].sort();
}

/**
 * The URLs the page is served at, and the forms of them the source may link to: `pagePaths`
 * (`/about/`, `/about`, `/`, `/index.html`, `data-sn-path` patterns) and the page's file (`/about.html`).
 */
export function ownPaths(cx: Compiler, patterns: string[]): string[] {
  const rel = cx.opts.file.slice(cx.opts.root.length).replace(/^\/+/, ''), base = cx.opts.base ?? '/';
  return [...new Set([...pagePaths(rel, base, patterns), ...(patterns.length ? [] : [(base.replace(/\/*$/, '/')) + rel])])];
}

/** Whether a link the build can see goes to the page itself: a static `href` resolved against the page's file, or a bound one by its start. */
export function seesSameLink(cx: Compiler, paths: string[]): boolean {
  const rel = cx.opts.file.slice(cx.opts.root.length).replace(/^\/+/, ''), here = 'http://x' + (cx.opts.base ?? '/').replace(/\/*$/, '/') + rel;
  return cx.hrefs.some((h) => h.prefixes.some((p) => {
    // a static relative `href` (`about.html?q=1`, `./?q=1`): resolved as the browser would, from the page's file
    if (h.literal && p.s && !/^([a-z][a-z0-9+.-]*:|\/|\?|#)/i.test(p.s)) {
      try { const u = new URL(p.s, here); return samePage({ s: u.pathname + (u.search || '?'), whole: true }, paths); } catch { return false; }
    }
    return samePage(p, paths);
  }));
}

/**
 * SN519: a pager link (a query-only `href` that sets a `model` (paginate) parameter: static, or a `data-sn-href`
 * template, whose parameter names are literal) that drops query parameters the page reads. A filter or tab
 * link that drops the page is how a list starts at page 1; a static `href` beside a bound one is its fallback.
 */
export function checkDroppedQuery(cx: Compiler, reads: string[], patterns: string[]): void {
  const models = new Set(cx.pageModels.map((m) => m.name));
  const fromPath = new Set(patterns.flatMap((p) => p.split('/').filter((x) => x[0] === ':').map((x) => x.slice(1))));
  const query = reads.filter((n) => !fromPath.has(n) && !models.has(n));
  for (const h of cx.hrefs) {
    const v = h.prefixes[0]?.s;
    if (!h.query && (!h.literal || v?.[0] !== '?' || cx.boundHrefs.has(h.el))) continue;
    const has = new Set(h.query ?? new URLSearchParams(v!.slice(1).split('#')[0]).keys());
    const model = [...has].find((n) => models.has(n));
    if (model === undefined) continue;
    const dropped = query.filter((n) => !has.has(n));
    const name = h.query ? 'data-sn-href' : 'href', shown = h.src ?? v;
    if (dropped.length) report(cx, h.el, name, 'SN519', `\`${shown}\` keeps only its own query: ${dropped.map((n) => `\`${n}\``).join(', ')}, which this page reads, ${dropped.length > 1 ? 'are' : 'is'} dropped when it is followed`, 0,
      `keep ${dropped.length > 1 ? 'them' : 'it'} in the link's template (\`data-sn-href="?${dropped.map((n) => `${n}={$url.${n}}&`).join('')}${model}={n}"\`: a parameter that is not set is left out), or leave ${dropped.length > 1 ? 'them' : 'it'} out on purpose`);
  }
}

/**
 * The checks that need every array parameter: one bound as a list and as one value (SN210), a list
 * written to a parameter that is not one (SN210), a list tested as a condition (SN211).
 */
export function checkUrlArrays(cx: Compiler, arrays: Set<string>) {
  // a write to an array parameter goes through `$l` (location.ts), decided here: the runtime keeps no
  // list of them for writes. Same length as `$u`, so source maps still line up.
  if (arrays.size) cx.fns.forEach((f, i) => {
    if (f.includes('$.$u(')) for (const n of arrays) f = f.split(`$.$u(${JSON.stringify(n)}, `).join(`$.$l(${JSON.stringify(n)}, `);
    cx.fns[i] = f;
  });
  for (const p of cx.pageModels) if (arrays.has(p.name)) p.report(`\`model\` (paginate) takes a URL parameter that is one value; \`$url.${p.name}\` is a list (a \`<select multiple>\` or a checkbox with a \`value\` binds it)`);
  for (const b of cx.urlBinds) if (!b.array && arrays.has(b.name)) b.report(`\`$url.${b.name}\` is a list elsewhere on the page (a \`<select multiple>\` or a checkbox with a \`value\`), and one value here; bind it as a list everywhere`);
  for (const w of cx.page.urlWrites ?? []) {
    if (w.list && !arrays.has(w.name)) w.report('SN210', `\`$url.${w.name}\` is one value (no \`<select multiple>\` or checkbox with a \`value\` binds it), and a list is written to it; write one value`);
    if (w.test && arrays.has(w.name)) w.report('SN211', `\`$url.${w.name}\` is a list and always truthy; use \`$url.${w.name}.length\``);
  }
}

/** SN542: `upsert`, `patch` or `remove` of a resource without `key` that holds a list changes the whole list */
export function checkListWrites(cx: Compiler) {
  const what: Record<string, string> = { upsert: 'replaces the whole list with the item', merge: 'merges the fields into the list', remove: 'sets the whole list to `null`' };
  for (const w of cx.page.listWrites ?? []) {
    const why = cx.listTyped.get(w.name);
    if (why) w.report('SN542', `\`${w.fn}\` on \`${w.name}\` ${what[w.fn] ?? 'changes the whole list'}: resource \`${w.name}\` has no \`key\`, and ${why}`,
      'add `key` with the field that identifies an item, such as `key="id"`; to replace the list, reload it with `refresh()`');
  }
}

/** the page's array parameters (`IR.urlArrays`), sorted */
export function urlArrays(cx: Compiler): string[] { return [...new Set(cx.urlBinds.filter((b) => b.array).map((b) => b.name))].sort(); }
