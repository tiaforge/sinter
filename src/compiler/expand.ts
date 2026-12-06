// Expansion: a page's layout merged in, and every component tag replaced by its markup with the tag's slots filled,
// its choices and empty states, and the checks of the expanded tree (head, ids, stray and repeated elements, a11y).
import { normalize, basename, resolvePath, dirname } from './file-paths.js';
import { COMPONENT_NAME, callerAttribute, SLOT_TYPE, typeMembers, withoutSlots, LIBRARY_LAYER, scopeCss, inlineScriptLang, type Member } from './components.js';
import { report, tag, lineColOf } from './positions.js';
import { attr, isElement, setAttr, detach, freshCopy, findHead, type P5Element, type P5Template, type P5Parent, type P5Node } from './dom.js';
import { bindsLang, reads, stateKeys } from './expr-queries.js';
import { declaration, componentFile, closeComponentName, asKind, internalUse, libOfFile, libOfTag, choicePool, rootRel, packageOf, crossesPackage } from './component-files.js';
import * as parse5 from 'parse5';
import type { DefaultTreeAdapterMap } from 'parse5';
import { didYouMean, type Code } from './diagnostics.js';
import { parseExpression } from './parse.js';
import type * as acorn from 'acorn';
import { analyze, type LetEntry, type Scope } from './expr.js';
import { isContentSource, isFileSource } from './files.js';
import { HEAD_ELEMENTS, STRUCTURAL } from './head.js';
import type { Compiler, Use, ChoiceGroup, RootShape, ComponentFile, Placement, FillChain, DefaultShape } from './compile.js';
import { RETIRED, TAG_ONLY_HINT, onceKey } from './markup-names.js';
import { parsedDocument, parsedText } from './parse-caches.js';
import { landingOf, mayBeEmpty, realNode, constantProps, exclusive, propsDecl } from './component-uses.js';
import { mergeText } from './node-marks.js';
import { fileGraph } from './instances.js';
import { foldIn } from './walk.js';
import { siteKey, cloneTree } from './second-pass.js';

/** where the app's layouts are */
export function layoutDir(cx: Compiler): string {
  return normalize(cx.opts.layouts ?? `${normalize(cx.opts.root).replace(/\/$/, '')}/src/layouts`).replace(/\/$/, '');
}

export function isLayoutFile(cx: Compiler, file: string): boolean {
  return normalize(file).startsWith(layoutDir(cx) + '/');
}

/** The layout file for a tag (null: no such layout). */
export function layoutFile(cx: Compiler, tag: string): { file: string; text: string } | null {
  if (!COMPONENT_NAME.test(tag) || tag.startsWith('sn-')) return null;
  let l = cx.layoutFiles.get(tag);
  if (l !== undefined) return l;
  const file = normalize(`${layoutDir(cx)}/${tag}.html`);
  try { l = { file, text: cx.opts.readFile(file) }; } catch { l = null; }
  cx.layoutFiles.set(tag, l);
  return l;
}

/**
 * A page that is a layout's tag: the layout's document, its slots filled with the tag's content, the
 * tag's attributes on its `<html>`. From here on it is the page. Null when the page uses no layout.
 */
export function mergeLayout(cx: Compiler, doc: DefaultTreeAdapterMap['document']): DefaultTreeAdapterMap['document'] | null {
  const html = doc.childNodes.find((c): c is P5Element => isElement(c) && c.tagName === 'html');
  const head = html?.childNodes.find((c): c is P5Element => isElement(c) && c.tagName === 'head');
  const body = html?.childNodes.find((c): c is P5Element => isElement(c) && c.tagName === 'body');
  if (!html || !head || !body) return null;
  const real = (c: P5Node) => isElement(c) || (c.nodeName === '#text' && (c as DefaultTreeAdapterMap['textNode']).value.trim() !== '');
  const top = body.childNodes.filter(real);
  const host = top.find((c): c is P5Element => isElement(c) && !componentFile(cx, c.tagName) && !!layoutFile(cx, c.tagName));
  if (!host) return null;
  const name = host.tagName;
  const lf = layoutFile(cx, name)!;
  const pageOrigin = cx.origins.get(host)!;
  // the page is the tag, and nothing else
  for (const c of [...head.childNodes.filter(real), ...top.filter((c) => c !== host)]) {
    const el = isElement(c) ? c : host;
    report(cx, el, null, 'SN318', `a page that uses the layout \`<${name}>\` is only its tag: ${isElement(c) ? `\`<${c.tagName}>\`` : 'this text'} belongs inside it`, 0,
      `put it in one of the layout's slots: \`<${name}>…</${name}>\` (a head element with \`slot="…"\` for a head slot)`);
  }
  if (html.sourceCodeLocation?.startTag && html.attrs.length) {
    report(cx, html, html.attrs[0]!.name, 'SN318', `a page that uses the layout \`<${name}>\` writes the attributes of \`<html>\` on its tag: \`<${name} ${html.attrs[0]!.name}="…">\``, 0);
  }
  const lroot = normalize(cx.opts.root).replace(/\/$/, '');
  for (const ext of ['.ts', '.js', '.mts', '.mjs']) {
    const f = lf.file.replace(/\.html$/, ext);
    try { cx.opts.readFile(f); } catch { continue; }
    cx.diagnostics.push({ severity: 'error', code: 'SN318', message: `the layout \`<${name}>\` has a script (\`${f.startsWith(lroot + '/') ? f.slice(lroot.length + 1) : f}\`); layouts have none, its components may`, file: lf.file, line: 1, col: 1 });
  }
  const ldoc = parsedDocument(lf.text);
  const at = host.sourceCodeLocation ? lineColOf(cx, pageOrigin.src, host.sourceCodeLocation.startOffset) : { line: 1, col: 1 };
  tag(cx, ldoc, { file: lf.file, src: lf.text, chain: [`${basename(cx.opts.file)}:${at.line}`] });
  cx.files.add(lf.file);
  // comments around the layout's `<html>` document the layout file, not the page
  ldoc.childNodes = ldoc.childNodes.filter((c) => c.nodeName !== '#comment');
  const lhtml = ldoc.childNodes.find((c): c is P5Element => isElement(c) && c.tagName === 'html')!;
  const lhead = lhtml.childNodes.find((c): c is P5Element => isElement(c) && c.tagName === 'head')!;
  declaration(cx, lhtml, 'data-sn-layout', ['data-sn-layout']);
  // a whole document in src/layouts/ without `data-sn-props` takes no props (agents leave it out when there are
  // none: every benchmark run that did paid a failed build for it); one whose pages pass props must declare them
  const whole = !!lhtml.sourceCodeLocation?.startTag, passes = attr(host, 'data-sn-with') != null;
  const decl = attr(lhtml, 'data-sn-layout') ?? (whole && !passes ? '{}' : undefined);
  if (decl === undefined || !whole) {
    const hint = whole
      ? 'declare the props the pages pass, e.g. `<html lang="en" data-sn-props="{ title?: string }">`'
      : '`<!doctype html><html lang="en" data-sn-props="{ title?: string }"><head>…</head><body><slot></slot></body></html>` (or `<html lang="en">` for a layout without props)';
    const message = whole
      ? `\`src/layouts/${name}.html\` declares no props, but this page passes \`data-sn-with\`: a layout declares them on its \`<html>\`, \`<html data-sn-props="{ …props }">\``
      : `\`src/layouts/${name}.html\` is not a layout: a layout is a whole document whose \`<html>\` declares its props, \`<html data-sn-props="{ …props }">\``;
    cx.diagnostics.push({ severity: 'error', code: 'SN318', message, file: lf.file, line: 1, col: 1, hint });
    detach(host);
    return null;
  }
  const props = typeMembers(decl.trim() === '' ? '{}' : decl)?.filter((m) => m.slot === undefined) ?? null;
  for (const a of lhtml.attrs) if (a.name === 'data-sn-emits') report(cx, lhtml, a.name, 'SN318', 'a layout emits no events: nothing is above it to receive them', 0);
  // the layout's own relative URLs are relative to its file
  rebaseUrls(cx, ldoc, lf.file);
  // its slots: a default slot is in the body
  const headSlots = new Set<string>();
  const inHead = (n: P5Parent) => {
    for (const c of [...n.childNodes]) {
      if (!isElement(c)) continue;
      if (c.tagName === 'slot') {
        const k = attr(c, 'name');
        if (!k) { report(cx, c, null, 'SN318', 'the default slot of a layout is in its body: content without `slot="…"` is the page\'s body', 0, 'name the head slot: `<slot name="head"></slot>`'); detach(c); continue; }
        headSlots.add(k);
      }
      inHead(c);
      if (c.tagName === 'template') inHead((c as P5Template).content);
    }
  };
  inHead(lhead);
  if (SLOT_TYPE.test(decl)) report(cx, lhtml, 'data-sn-layout', 'SN331', `\`<${name}>\` is a layout: its slots pass nothing, so \`Slot<T>\` cannot be in \`data-sn-props\``, decl.search(SLOT_TYPE), 'a plain `<slot name="…">` takes content with no declaration');
  const use: Use = { name, file: lf.file, host, root: lhtml, template: lhtml, props, propsText: decl, emits: [], emitsText: null, chain: [], layout: true };
  // a head element given to a body slot: the browser would keep it, but it belongs in a head slot
  for (const c of [...host.childNodes]) {
    if (!isElement(c) || !['title', 'meta', 'link', 'base'].includes(c.tagName) || headSlots.has(attr(c, 'slot') ?? '')) continue;
    const k = attr(c, 'slot');
    report(cx, c, k === undefined ? null : 'slot', 'SN320', `\`<${c.tagName}>\` is a head element: ${k === undefined ? 'content without `slot` goes into the layout\'s body' : `\`${k}\` is not a head slot of \`<${name}>\``}`, 0,
      headSlots.size ? `give it a head slot: ${[...headSlots].map((x) => `\`slot="${x}"\``).join(', ')}` : `add a head slot to the layout: \`<slot name="head"></slot>\` in its \`<head>\``);
    detach(c);
  }
  fillSlots(cx, use, ldoc);
  // the tag's attributes: plain ones replace the layout's on `<html>` (its defaults), `class` is joined
  for (const a of host.attrs) {
    // (a binding of the tag's on the layout's `<html>`: its `lang` is not the page's locale, `literalLang`)
    if (a.name === 'data-sn-attr' && bindsLang(a.value)) cx.tagBindsLang = true;
    if (a.name === 'data-sn-with' || a.name === 'data-sn-state') continue;
    // `data-sn-for`: the layout's lists (its axes, `tenant in tenants`) are outside the page's own
    if (a.name === 'data-sn-for') { const own = attr(lhtml, 'data-sn-for'); setAttr(lhtml, a.name, own ? `${own}; ${a.value}` : a.value); continue; }
    if (a.name === 'data-sn-path' || a.name === 'data-sn-prefetch' || a.name === 'data-sn-swap' || a.name === 'data-sn-signed-in') { setAttr(lhtml, a.name, a.value); continue; }
    if (a.name === 'data-sn-pages') { report(cx, host, a.name, 'SN101', `\`data-sn-pages\` ${RETIRED['data-sn-pages']}`, 0); continue; }
    if (a.name === 'data-sn-early') { report(cx, host, a.name, 'SN318', '`data-sn-early` cannot be on a layout\'s tag: the layout is the whole page', 0, 'leave parts out of the early script on their own tags: `<tag-cloud data-sn-early="off">`'); continue; }
    if (a.name.startsWith('data-sn-')) {
      if (RETIRED[a.name]) report(cx, host, a.name, 'SN101', `\`${a.name}\` ${RETIRED[a.name]}`, 0);
      else if (!callerAttribute(a.name) || a.name === 'data-sn-model' || a.name === 'data-sn-persist') report(cx, host, a.name, 'SN102', `\`${a.name}\` cannot be on a layout's tag`, 0, 'a layout\'s tag takes `data-sn-with`, `data-sn-state`, handlers, `data-sn-class`, `-attr` and `-style`, `data-sn-path`, `data-sn-for` (a page per entry), `data-sn-prefetch` and `data-sn-swap`, and the attributes of `<html>`');
      continue;
    }
    if (a.name === 'class') { const own = attr(lhtml, 'class'); setAttr(lhtml, 'class', own ? `${own} ${a.value}` : a.value); }
    else setAttr(lhtml, a.name, a.value);
  }
  // the tag's handlers are the page's `<body>` handlers: on the layout's `<body>`, ahead of its own
  const lbody = lhtml.childNodes.find((c): c is P5Element => isElement(c) && c.tagName === 'body');
  const handler = (n: string) => n.startsWith('data-sn-on-') || n.startsWith('data-sn-debounce-');
  if (lbody && host.attrs.some((a) => handler(a.name))) {
    const h: P5Element = { ...host, attrs: host.attrs.filter((a) => handler(a.name)) };
    cx.origins.set(h, pageOrigin);
    host.attrs = host.attrs.filter((a) => !handler(a.name));
    use.bodyHandlers = h;
    cx.layoutBody.set(lbody, use);
  }
  if (attr(host, 'data-sn-state') !== undefined && attr(lhtml, 'data-sn-state') !== undefined) {
    report(cx, host, 'data-sn-state', 'SN209', `\`data-sn-state\` is set both here and on the \`<html>\` of \`<${name}>\`; the page's state and the layout's would be one`, 0, 'keep the layout\'s state on an element inside it, such as its `<body>`');
  }
  cx.useOf.set(lhtml, use);
  cx.hostUse.set(host, use);
  cx.head = lhead;
  return ldoc;
}

/** A layout's relative URLs (`./main.ts`, `styles/site.css`) are relative to its file: rewritten to root-relative ones. */
export function rebaseUrls(cx: Compiler, doc: P5Parent, file: string) {
  const root = normalize(cx.opts.root).replace(/\/$/, '');
  const dir = dirname(file);
  const ATTRS_OF: Record<string, string[]> = { link: ['href'], script: ['src'], img: ['src', 'srcset'], source: ['src', 'srcset'], video: ['src', 'poster'], audio: ['src'], track: ['src'], input: ['src'] };
  const relative = (u: string) => u.trim() !== '' && !/^([a-z][a-z0-9+.-]*:|\/|#|\?|\{)/i.test(u.trim());
  const rebase = (u: string) => {
    const abs = resolvePath(dir, u.trim());
    return abs.startsWith(root + '/') ? abs.slice(root.length) : u;
  };
  const walk = (n: P5Parent) => {
    for (const c of n.childNodes) {
      if (!isElement(c)) continue;
      for (const a of ATTRS_OF[c.tagName] ?? []) {
        const v = attr(c, a);
        if (v === undefined) continue;
        if (a === 'srcset') setAttr(c, a, v.split(',').map((part) => { const [u, ...d] = part.trim().split(/\s+/); return u && relative(u) ? [rebase(u), ...d].join(' ') : part.trim(); }).join(', '));
        else if (relative(v)) setAttr(c, a, rebase(v));
      }
      walk(c);
      if (c.tagName === 'template') walk((c as P5Template).content);
    }
  };
  walk(doc);
}

/**
 * Expands every component tag, at any depth, into the component's markup: the root element
 * takes the tag's place, the caller's content fills the slots. `chain`: the components this
 * markup is in, `#` marking a `data-sn-for` or `data-sn-if` template between.
 */
export function expandComponents(cx: Compiler, parent: P5Parent, chain: string[], inHead = false, encl: Use | null = null) {
  for (const child of [...parent.childNodes]) {
    if (!isElement(child)) continue;
    // slot content is the caller's: it is inside the components its caller is in
    const ch = cx.slotOf.get(child)?.chain ?? chain;
    const su = cx.slotOf.get(child);
    // the children a fill's `<slot>` places are the markup of the placement's component, in the caller's fill
    const placedBy = cx.childrenOf.get(child);
    const en = su ? cx.enclosing.get(su.host) ?? null : placedBy?.length ? placedBy[placedBy.length - 1]!.use : encl;
    // (where a recursion point or a choice is: a second pass expands one the first found constant, as a use here)
    if (child.tagName === 'sn-component') { cx.pointCtx.set(child, { ch, en }); choice(cx, child, en); continue; }
    const def0 = componentFile(cx, child.tagName);
    if (!def0 && COMPONENT_NAME.test(child.tagName) && libOfTag(cx, child.tagName)) {
      const lib = libOfTag(cx, child.tagName)!;
      const pool = libOfFile(cx, cx.origins.get(child)?.file) === lib ? [...lib.public, ...lib.internal] : lib.public;
      report(cx, child, null, 'SN339', `\`<${child.tagName}>\` is not a component of \`${lib.name}\`, which owns the prefix \`${lib.prefix}-\``, 0,
        (didYouMean(child.tagName, pool).trim() || '') + (pool.length ? `${didYouMean(child.tagName, pool) ? ' ' : ''}its ${pool === lib.public ? 'public ' : ''}components: ${pool.map((n) => `\`<${n}>\``).join(', ')}` : ''));
      detach(child);
      continue;
    }
    if (def0 && internalUse(cx, child, def0)) { detach(child); continue; }
    if (!def0 && layoutFile(cx, child.tagName)) {
      report(cx, child, null, 'SN318', `\`<${child.tagName}>\` is a layout: it is the only tag of a page, at its top level`, 0, 'a layout cannot be inside a component, another layout or other markup');
      detach(child);
      continue;
    }
    if (def0 && layoutFile(cx, child.tagName)) {
      report(cx, child, null, 'SN318', `\`<${child.tagName}>\` is both a layout (\`src/layouts/${child.tagName}.html\`) and a component (\`src/components/${child.tagName}.html\`); rename one`, 0);
      detach(child);
      continue;
    }
    if (def0) {
      // a component whose markup either may hold takes the kind of where it is used
      const def = def0.either ? asKind(cx, def0, inHead) : def0;
      const name = child.tagName;
      // a head component goes in a head, a component in a body
      if (!!def.head !== inHead) {
        report(cx, child, null, 'SN320', def.head
          ? `\`<${name}>\` is a head component (\`data-sn-props\`): it goes in a \`<head>\`, or in a layout's head slot`
          : `\`<${name}>\` is a component with one root element, which cannot be in the \`<head>\``, 0,
        def.head ? 'a component for the body has one root element in its `<template data-sn-props>`' : 'a head component is a `<template data-sn-props>` whose markup is head elements only');
        detach(child);
        continue;
      }
      if (def.head && ch.includes(name)) {
        report(cx, child, null, 'SN306', `the head component \`<${name}>\` uses itself`, 0);
        detach(child);
        continue;
      }
      const at = ch.lastIndexOf(name);
      if (at >= 0) {
        const loop = [...ch.slice(at).filter((x) => x !== '#'), name];
        if (ch.slice(at).includes('#')) {
          // data ends it: the use is an instance of the component's shared definition
          if (child.childNodes.some((c) => isElement(c) || (c.nodeName === '#text' && (c as DefaultTreeAdapterMap['textNode']).value.trim() !== ''))) {
            report(cx, child, null, 'SN314', `\`<${name}>\` used inside itself takes no slot content`, 0);
          }
          cx.points.set(child, name);
          if (cx.inDef === 0) cx.pointNames.push(name);
          cx.pointCtx.set(child, { ch, en });
          continue;
        }
        report(cx, child, null, 'SN306', `${loop.map((n) => `\`<${n}>\``).join(' → ')} uses itself with no \`data-sn-for\` or \`data-sn-if\` template between, so it would never end`, 0,
          'only data ends a recursion: put the inner use in a `<template data-sn-for>` over the children, or a `<template data-sn-if>`');
        detach(child);
        continue;
      }
      if (def.bad) { detach(child); continue; }
      if (def.head) { expandUse(cx, child, def, ch); continue; }
      cx.enclosing.set(child, en);
      const root = expandUse(cx, child, def, ch);
      const use = cx.hostUse.get(child);
      if (root && use?.shape) {
        // a root that is not one plain element: its templates, its component tag or choice, expanded in place
        expandComponents(cx, { childNodes: root.parentNode!.childNodes.filter((c) => cx.scopeStart.get(c)?.includes(use)) } as unknown as P5Parent, [...ch, name], false, use);
      } else if (root) expandComponents(cx, root, [...ch, name], false, use ?? null);
      continue;
    }
    if (!layoutFile(cx, child.tagName)) closeComponentName(cx, child);
    const head = inHead || child.tagName === 'head';
    expandComponents(cx, child, ch, head, en);
    if (child.tagName === 'template') {
      const t = attr(child, 'data-sn-for') !== undefined || attr(child, 'data-sn-if') !== undefined || attr(child, 'data-sn-else') !== undefined;
      expandComponents(cx, (child as P5Template).content, t ? [...ch, '#'] : ch, head, en);
    }
  }
}

/**
 * `<sn-component use="…" data-sn-with="…">`: a component chosen by data at runtime. `use` names it in
 * one of three forms, each of which gives the candidates:
 * - convention, ``use="`${b.type}-block`"``: the components whose names have that prefix and suffix
 *   (sinter check: the template-literal type of the data's union, which must fit `ComponentName`);
 * - map, `use="{ hero: 'hero-block', text: 'rich-text' }[b.type]"`: its values;
 * - helper, `use="blockComponent(b)"`: every component (sinter check: its return type).
 * It becomes one point per candidate (a shared definition each), of which only the one `use` names
 * renders; a `data-sn-else` template after it renders for a value outside the candidates.
 */
export function choice(cx: Compiler, el: P5Element, encl: Use | null = null) {
  const use = attr(el, 'use');
  const elseAfter = () => el.parentNode?.childNodes.slice(el.parentNode.childNodes.indexOf(el as never) + 1).find((c) => isElement(c) || (c.nodeName === '#text' && (c as DefaultTreeAdapterMap['textNode']).value.trim() !== ''));
  const fail = (message: string, hint?: string) => {
    report(cx, el, use === undefined ? null : 'use', 'SN312', message, 0, hint);
    // its else template goes with it: nothing to pair it with
    const e = elseAfter();
    if (e && isElement(e) && e.tagName === 'template' && attr(e, 'data-sn-else') !== undefined) detach(e);
    detach(el);
  };
  for (const a of el.attrs) {
    if (RETIRED[a.name]) report(cx, el, a.name, 'SN101', `\`${a.name}\` ${RETIRED[a.name]}`, 0);
    else if (a.name !== 'use' && a.name !== 'data-sn-with' && a.name !== 'data-sn-early') report(cx, el, a.name, 'SN101', `\`${a.name}\` is not an attribute of \`<sn-component>\`; it takes \`use\`, \`data-sn-with\` and \`data-sn-early\``, 0);
  }
  let ast: acorn.Expression | null = null;
  try { ast = use ? parseExpression(use) : null; } catch { ast = null; }
  if (!ast || ast.end !== use!.trimEnd().length) {
    return fail('`<sn-component>` takes `use`, an expression naming the component: ``use="`${b.type}-block`"``, `use="{ hero: \'hero-block\' }[b.type]"` or `use="blockComponent(b)"`');
  }
  // rule 7: in a library's markup, its own components; in the app's, the app's and the libraries' public ones
  const all = choicePool(cx, cx.origins.get(el)?.file);
  const lib = libOfFile(cx, cx.origins.get(el)?.file);
  // each candidate, and the value of the data that names it (convention, map), for narrowing
  // `also`: a map's other keys for the same component (one candidate per component, as the browser picks one)
  let cands: Array<{ name: string; key: string | null; at?: number; also?: string[] }>;
  let keySrc: string | null = null, map = false;
  if (ast.type === 'TemplateLiteral' && ast.expressions.length === 1) {
    const pre = ast.quasis[0]!.value.cooked ?? '', post = ast.quasis[1]!.value.cooked ?? '';
    const e = ast.expressions[0]!;
    keySrc = use!.slice(e.start, e.end);
    cands = all.filter((n) => n.startsWith(pre) && n.endsWith(post) && n.length > pre.length + post.length).map((n) => ({ name: n, key: n.slice(pre.length, n.length - post.length) }));
  } else if (ast.type === 'MemberExpression' && ast.computed && ast.object.type === 'ObjectExpression') {
    keySrc = use!.slice(ast.property.start, ast.property.end);
    map = true;
    cands = [];
    for (const p of ast.object.properties) {
      const k = p.type === 'Property' && !p.computed ? (p.key.type === 'Identifier' ? p.key.name : p.key.type === 'Literal' ? String(p.key.value) : null) : null;
      const v = p.type === 'Property' && p.value.type === 'Literal' && typeof p.value.value === 'string' ? p.value.value : null;
      if (k === null || v === null) return fail('the map in `use` has literal keys and component names as string values: `{ hero: \'hero-block\' }[b.type]`');
      if (!componentFile(cx, v)) { report(cx, el, 'use', 'SN312', `\`'${v}'\` is not a component; create \`src/components/${v}.html\``, (p as import('acorn').Property).value.start); continue; }
      if (componentFile(cx, v)!.head) { report(cx, el, 'use', 'SN312', `\`'${v}'\` is a head component; \`<sn-component>\` chooses components for the body`, (p as import('acorn').Property).value.start); continue; }
      if (!all.includes(v)) {
        const f = componentFile(cx, v)!;
        if (lib) report(cx, el, 'use', 'SN339', `\`'${v}'\` is not a component of \`${lib.name}\`: \`<sn-component use>\` in a library's markup chooses among its own components`, (p as import('acorn').Property).value.start);
        else if (f.internal) report(cx, el, 'use', 'SN339', `\`'${v}'\` is internal to \`${f.lib!.name}\` (\`components/internal/\`): only its own components use it`, (p as import('acorn').Property).value.start, `its public components: ${f.lib!.public.map((n) => `\`'${n}'\``).join(', ')}`);
        else { cands.push({ name: v, key: k, at: (p as import('acorn').Property).key.start }); continue; }
        continue;
      }
      cands.push({ name: v, key: k, at: (p as import('acorn').Property).key.start });
    }
  } else if (ast.type === 'CallExpression') {
    // rule 7: in a component that declares slots, or has a tree placement, every component would be a candidate
    const g = encl ? fileGraph(cx, encl.name) : null;
    if (encl && g && (encl.slots?.size || [...g.data].some((x) => !g.declares.has(x)))) {
      return fail(`\`<${encl.name}>\` ${encl.slots?.size ? 'declares slots' : 'has a tree placement'}, so \`<sn-component use>\` in it names its candidates: a template string or a map in \`use\`; a helper makes every component a candidate`);
    }
    cands = all.map((n) => ({ name: n, key: null }));
  } else if (ast.type === 'BinaryExpression' && ast.operator === '+') {
    return fail('`use` built with `+` is a `string` to TypeScript, so its candidates are unknown: write a template string, ``use="`${b.type}-block`"``');
  } else {
    return fail('`use` names the component by a template string (``use="`${b.type}-block`"``), a map (`use="{ hero: \'hero-block\' }[b.type]"`) or a helper (`use="blockComponent(b)"`)');
  }
  // every key of the map: what `use`'s key may be, and what the else is not
  const allKeys = cands.flatMap((c) => (c.key === null ? [] : [c.key]));
  if (map) {
    // a component named under two keys is one candidate with both: rendered once, as the browser's choice renders it
    const byName = new Map<string, { name: string; key: string | null; at?: number; also: string[] }>();
    for (const c of cands) { const f = byName.get(c.name); if (f) f.also.push(c.key!); else byName.set(c.name, { ...c, also: [] }); }
    cands = [...byName.values()];
  }
  const names = cands.map((c) => c.name);
  const parent = el.parentNode!;
  const at = parent.childNodes.indexOf(el as never);
  const clones: P5Element[] = [];
  const group: ChoiceGroup = { node: null, cases: [], pick: null, warn: '', site: null };
  // (one list for every candidate: only the first reads it, for the type of `use`)
  const pool = lib ? [...lib.public, ...lib.internal] : null;
  for (const c of cands) {
    const x: P5Element = { ...el, attrs: el.attrs.map((a) => ({ ...a })), childNodes: [], parentNode: parent };
    if (cx.passOn.has(el)) cx.passOn.set(x, cx.passOn.get(el)!);
    // a choice that is a component's root: that component's markup starts at each candidate
    if (cx.scopeStart.has(el)) cx.scopeStart.set(x, cx.scopeStart.get(el)!);
    cx.origins.set(x, cx.origins.get(el)!);
    // slot content (or a fill, or children a fill places) stays that: its writer's scope
    for (const map of [cx.slotOf, cx.fillOf, cx.defaultOf, cx.childrenOf] as Array<WeakMap<object, unknown>>) if (map.has(el)) map.set(x, map.get(el));
    cx.points.set(x, c.name);
    if (cx.inDef === 0) cx.pointNames.push(c.name);
    if (cx.pointCtx.has(el)) cx.pointCtx.set(x, cx.pointCtx.get(el)!);
    cx.choices.set(x, { name: c.name, key: c.key, keySrc, names, ...(pool ? { pool } : {}), first: !clones.length, group, ...(map ? { keys: allKeys } : {}), ...(c.also?.length ? { also: c.also } : {}), ...(c.at !== undefined ? { keyAt: c.at } : keySrc !== null ? { keyAt: use!.indexOf(keySrc) } : {}) });
    clones.push(x);
  }
  if (!clones.length) report(cx, el, 'use', 'SN312', '`use` names no component of the app', 0);
  parent.childNodes.splice(at, 1, ...(clones as never[]));
  // a value outside the candidates: the `data-sn-else` template after it
  const next = parent.childNodes.slice(at + clones.length).find((c) => isElement(c) || (c.nodeName === '#text' && (c as DefaultTreeAdapterMap['textNode']).value.trim() !== ''));
  if (next && isElement(next) && next.tagName === 'template' && attr(next, 'data-sn-else') !== undefined) {
    next.attrs = next.attrs.filter((a) => a.name !== 'data-sn-else');
    next.attrs.push({ name: 'data-sn-if', value: `!${JSON.stringify(names)}.includes(${use})` });
    // checked where the key names no candidate, so the data narrows (`n.value` of the union's other members)
    if (keySrc !== null && cands.length && cands.every((c) => c.key !== null)) cx.branchGuard.set(next, `!(${(map ? allKeys : cands.map((c) => c.key!)).map((k) => `(${keySrc}) === ${JSON.stringify(k)}`).join(' || ')})`);
    for (const c of clones) cx.choices.get(c)!.hasElse = true;
  }
}

/**
 * A list's empty state: the `<template data-sn-else>` directly after a `<template data-sn-for>` becomes a
 * `data-sn-if`, whose condition the walk writes (`emptyCondition`). From here on it is a branch like a
 * hand-written one: the second pass, the reserved space, the early file and the build's constants read it as
 * one (docs/proposals/empty-state.md). Before the second pass for the page; at each level of the walk for the
 * trees compiled on their own (a shared definition), `deep` false.
 */
export function emptyStates(cx: Compiler, parent: P5Parent, deep = true) {
  let prev: P5Element | null = null;
  for (const c of parent.childNodes) {
    if (!isElement(c)) {
      if (c.nodeName === '#text' && (c as DefaultTreeAdapterMap['textNode']).value.trim() !== '') prev = null;
      continue;
    }
    if (prev && c.tagName === 'template' && attr(c, 'data-sn-else') !== undefined && !cx.emptyOf.has(c)) {
      if (attr(c, 'data-sn-else')) report(cx, c, 'data-sn-else', 'SN401', '`data-sn-else` takes no value', 0);
      if (attr(c, 'data-sn-if') !== undefined) {
        report(cx, c, 'data-sn-if', 'SN102', 'the `data-sn-else` after a `data-sn-for` is the list\'s empty state, which takes no condition', 0,
          'choose inside it: `<template data-sn-else><template data-sn-if="q">…</template><template data-sn-else>…</template></template>`');
      }
      c.attrs = c.attrs.filter((a) => a.name !== 'data-sn-else' && a.name !== 'data-sn-if');
      c.attrs.push({ name: 'data-sn-if', value: '' });
      cx.emptyOf.set(c, { list: /^\s*(?:\(\s*[A-Za-z_]\w*\s*,\s*[A-Za-z_]\w*\s*\)|[A-Za-z_]\w*)\s+in\s+([\s\S]*)$/.exec(attr(prev, 'data-sn-for')!)?.[1] ?? '', at: prev });
    }
    prev = c.tagName === 'template' && attr(c, 'data-sn-for') !== undefined ? c : null;
    if (deep) emptyStates(cx, c.tagName === 'template' ? (c as P5Template).content : c);
  }
}

/**
 * The condition of a list's empty state, as source: the list is empty and every resource it may come from (as
 * `listOf` follows it: lets, `?:`/`||`/`??`, `filter`/`slice`/`toSorted`/`toReversed`, a helper given one) has
 * loaded, is not loading and has no error. A choice is followed: `q ? results : recent` waits for the one shown.
 * A constant (`file:`, `content:`) has nothing to wait for; nor has a list that is not a resource's (state, a
 * prop of none) or a list inside an item (`a.comments`, which came with its row).
 */
export function emptyCondition(cx: Compiler, list: string, scope: Scope): string {
  const fetched = (n: string) => {
    const el = cx.resourceEls.get(n), src = el && attr(el, 'src');
    return !!el && !isFileSource(src) && !isContentSource(src);
  };
  const ld = (n: string) => (fetched(n) ? `$meta.${n}.loadedAt && !$meta.${n}.loading && !$meta.${n}.error` : null);
  const all = (xs: Array<string | null>) => { const k = [...new Set(xs.filter((x): x is string => !!x))]; return k.length ? k.map((x) => `(${x})`).join(' && ') : null; };
  // what a name is where the list is read: a let (before `upto`), a loop's or state's name, a resource
  const lets = scope.lets ?? [];
  const look = (n: string, upto: number): LetEntry | 'resource' | null => {
    if (scope.loops.some((l) => l.name === n)) return null;
    const l = lets.slice(0, upto).findLast((x) => x.name === n);
    if (l) return l;
    if (scope.states.some((s) => s.names.has(n))) return null;
    return cx.page.resources.has(n) ? 'resource' : null;
  };
  const names = (sources: string[] | null | undefined) => all((sources ?? []).filter((x) => /^[\w$]+$/.test(x)).map(ld));
  type N = acorn.Expression & { start: number; end: number };
  const parse = (text: string): N | null => { try { return parseExpression(text) as N; } catch { return null; } };
  let depth = 0;
  // `of`: the text the node's offsets are in; `upto`: the lets it may read
  const walk = (n: N, of: string, upto: number): string | null => {
    if (++depth > 64) return null;
    switch (n.type) {
      case 'ChainExpression': return walk(n.expression as N, of, upto);
      case 'Identifier': {
        const x = look(n.name, upto);
        if (x === 'resource') return ld(n.name);
        if (!x) return null;
        const i = lets.indexOf(x), v = x.text !== undefined ? parse(x.text) : null;
        return v ? walk(v, x.text!, i) : names(x.list);
      }
      // an item's list came with its row; a single resource's field waits for it (`feed.items`)
      case 'MemberExpression': {
        let o = n.object as N;
        while (o.type === 'MemberExpression' || o.type === 'ChainExpression') o = (o.type === 'ChainExpression' ? o.expression : o.object) as N;
        if (o.type !== 'Identifier') return null;
        if (o.name === '$slot') return names(analyze(of.slice(n.start, n.end), scope, cx.page, { mode: 'value', report: () => {} }).listOf?.map((s) => s.split('>')[0]!));
        const x = look(o.name, upto);
        return x === 'resource' ? ld(o.name) : x?.resource ? ld(x.resource) : null;
      }
      case 'ConditionalExpression': {
        const a = walk(n.consequent as N, of, upto), b = walk(n.alternate as N, of, upto);
        return a || b ? `(${of.slice(n.test.start, n.test.end)}) ? (${a ?? 'true'}) : (${b ?? 'true'})` : null;
      }
      case 'LogicalExpression': return n.operator === '&&' ? walk(n.right as N, of, upto) : all([walk(n.left as N, of, upto), walk(n.right as N, of, upto)]);
      case 'ArrayExpression': return all(n.elements.map((e) => (e?.type === 'SpreadElement' ? walk(e.argument as N, of, upto) : null)));
      case 'CallExpression': {
        const c = n.callee as N;
        if (c.type === 'MemberExpression' && !c.computed && c.property.type === 'Identifier' && ['filter', 'slice', 'toSorted', 'toReversed'].includes(c.property.name)) return walk(c.object as N, of, upto);
        return all(n.arguments.map((a) => (a.type === 'SpreadElement' ? null : walk(a as N, of, upto))));
      }
      default: return null;
    }
  };
  const ast = parse(list);
  // the same text twice where it is plain: a resource, or what keeps a list an array
  const array = !!ast && ((ast.type === 'Identifier' && ((x) => x === 'resource' || !!(x?.names?.length && x.names.every((n) => cx.page.resources.get(n)?.key)))(look(ast.name, lets.length)))
    || (ast.type === 'CallExpression' && ast.callee.type === 'MemberExpression' && !ast.callee.computed && ast.callee.property.type === 'Identifier' && ['filter', 'slice', 'toSorted', 'toReversed'].includes(ast.callee.property.name)));
  const empty = array ? `!(${list})?.length` : `![...((${list}) || [])].length`;
  const loaded = ast ? walk(ast, list, lets.length) : null;
  // a choice that may not compile here (its test reads a name of the let's own place): wait for every candidate
  if (loaded && !analyze(loaded, scope, cx.page, { mode: 'value', report: () => {} }).ok) {
    const r = analyze(list, scope, cx.page, { mode: 'value', report: () => {} });
    const every = names(r.listOf);
    return every ? `(${every}) && ${empty}` : empty;
  }
  return loaded ? `(${loaded}) && ${empty}` : empty;
}

/** Replaces one component tag by the component's root; null when the component file is invalid. */
export function expandUse(cx: Compiler, host: P5Element, def: ComponentFile, chain: string[]): P5Element | null {
  const name = host.tagName;
  const hostOrigin = cx.origins.get(host) ?? { file: cx.opts.file, src: '', chain: [] };
  // parsed once per file: each use takes a copy (a constant tree expands a component once per node)
  const frag = freshCopy(parsedText(def.text), null) as DefaultTreeAdapterMap['documentFragment'];
  const loc = host.sourceCodeLocation ? lineColOf(cx, hostOrigin.src, host.sourceCodeLocation.startOffset) : { line: 1, col: 1 };
  // a library's file: its diagnostics say where the app uses it, the first use from the app's markup
  const usedAt = hostOrigin.usedAt ?? (def.lib && !libOfFile(cx, hostOrigin.file) ? `${rootRel(cx, hostOrigin.file)}:${loc.line}` : undefined);
  tag(cx, frag, { file: def.file, src: def.text, chain: [`${basename(hostOrigin.file)}:${loc.line}`, ...hostOrigin.chain], use: `${siteKey(cx, host) ?? ''}<${hostOrigin.use ?? ''}`, ...(usedAt ? { usedAt } : {}) });
  cx.files.add(def.file);
  if (def.cssFile) cx.files.add(def.cssFile);
  const fail = (el: P5Element | null, a: string | null, message: string, hint?: string): null => {
    if (el) report(cx, el, a, 'SN312', message, 0, hint);
    else cx.diagnostics.push({ severity: 'error', code: 'SN312', message, file: def.file, line: 1, col: 1, ...(hint ? { hint } : {}) });
    def.bad = true;
    detach(host);
    return null;
  };
  const top = frag.childNodes.filter(isElement);
  for (const t of top) if (t.tagName === 'template') declaration(cx, t, def.head ? 'data-sn-head' : 'data-sn-component', ['data-sn-component', 'data-sn-head']);
  const templates = top.filter((t) => t.tagName === 'template' && (attr(t, 'data-sn-component') !== undefined || attr(t, 'data-sn-head') !== undefined));
  const decl = def.head ? 'data-sn-head' : 'data-sn-component';
  // without `data-sn-props`, the file's only top-level `<template>` is its declaration: a component without props
  const bare = templates.length ? [] : top.filter((t) => t.tagName === 'template');
  if (bare.length > 1) {
    return fail(bare[1]!, null, `component \`<${name}>\` has ${bare.length} top-level \`<template>\`s and none has \`data-sn-props\`: a component file holds one \`<template>\` around its markup`,
      'keep one `<template>` at the top and move the others inside it; with props, mark it: `<template data-sn-props="{ article: Article }">`');
  }
  const structural = bare.length ? bare[0]!.attrs.find((a) => STRUCTURAL.includes(a.name)) : undefined;
  if (structural) {
    return fail(bare[0]!, structural.name, `the top-level \`<template>\` of \`<${name}>\`'s file is its declaration, around its markup: \`${structural.name}\` cannot be on it`,
      `put it on a template inside: \`<template><template ${structural.name}="…">…</template></template>\``);
  }
  if (bare.length) {
    bare[0]!.attrs.push({ name: decl, value: '' });
    templates.push(bare[0]!);
  }
  if (templates.length !== 1) {
    return fail(templates[1] ?? null, null, `component \`<${name}>\` needs ${templates.length ? 'exactly ' : ''}one \`<template>\` around its markup (with \`data-sn-props="{ …props }"\` when it takes props; one root element, or head elements only)`,
      '`<template data-sn-props="{ article: Article }"><article>…</article></template>`, or `<template><footer>…</footer></template>` without props');
  }
  const template = templates[0]!;
  if (attr(template, 'data-sn-component') !== undefined && attr(template, 'data-sn-head') !== undefined) {
    return fail(template, 'data-sn-head', `\`<${name}>\` declares both \`data-sn-component\` and \`data-sn-head\`, which are one \`data-sn-props\` now`, 'its markup says the kind: one root element for a body, head elements only for a head');
  }
  // its script: one top-level `<script>` (no `type`, or `type="module"`; `lang="ts"` for TypeScript), in one place
  const scripts = top.filter((t) => t.tagName === 'script' && ['', 'module'].includes((attr(t, 'type') ?? '').trim().toLowerCase()));
  if (scripts.length > 1) return fail(scripts[1]!, null, `\`<${name}>\` has ${scripts.length} top-level \`<script>\` elements: a component has one script`, 'put the code in one `<script lang="ts">`');
  if (scripts.length && def.scriptBeside) return fail(scripts[0]!, null, `\`<${name}>\` has a \`<script>\` and \`${basename(def.scriptBeside)}\` beside it: a component's script is in one place`, `move the \`<script>\`'s code into \`${basename(def.scriptBeside)}\`, or the file's into the \`<script>\``);
  if (scripts.length && inlineScriptLang(def.inline?.[0]?.lang ?? null) === null) return fail(scripts[0]!, 'lang', `\`lang="${def.inline![0]!.lang}"\` is not a script language sinter takes: \`lang="ts"\` for TypeScript, or no \`lang\` for JavaScript`);
  for (const t of top) {
    if (t !== template && t.tagName !== 'style' && !scripts.includes(t)) return fail(t, null, `a component file holds its \`<template>\`, \`<style>\` and \`<script>\`; \`<${t.tagName}${t.tagName === 'script' ? ` type="${attr(t, 'type')}"` : ''}>\` belongs inside the template`);
  }
  const style = top.find((t) => t.tagName === 'style');
  // its styles are in one place: its `<style>` or its `.css` file
  if (style && def.cssFile) return fail(style, null, `\`<${name}>\` has a \`<style>\` and \`${basename(def.cssFile)}\` beside it: a component's styles are in one place`, `move the \`<style>\` into \`${basename(def.cssFile)}\`, or the file's rules into the \`<style>\``);
  if (def.head && def.css === undefined && (style || def.cssFile)) {
    def.css = null;
    if (style) report(cx, style, null, 'SN320', `the head component \`<${name}>\` has a \`<style>\` beside its template: head elements render nothing to style`, 0, 'put the CSS in a stylesheet');
    else cx.diagnostics.push({ severity: 'error', code: 'SN320', message: `the head component \`<${name}>\` has styles (\`${basename(def.cssFile!)}\`): head elements render nothing to style`, file: def.cssFile!, line: 1, col: 1, hint: 'put the CSS in a stylesheet' });
  }
  if (def.head && def.script) return fail(template, null, `the head component \`<${name}>\` has a script (\`${def.script}\`); head components have none`);
  // its `<style>`, scoped to the component (read once per file)
  if (def.css === undefined) {
    const css = def.cssText ?? top.filter((t) => t.tagName === 'style').map((t) => t.childNodes.map((c) => (c as DefaultTreeAdapterMap['textNode']).value ?? '').join('')).join('\n');
    def.rawCss = css;
    try { def.css = css.trim() ? scopeCss(css, name, def.lib ? LIBRARY_LAYER : undefined) : null; } catch (e) {
      def.css = null;
      if (def.cssFile) cx.diagnostics.push({ severity: 'error', code: 'SN401', message: `\`${basename(def.cssFile)}\` does not parse: ${(e as Error).message}`, file: def.cssFile, line: 1, col: 1 });
      else report(cx, style!, null, 'SN401', `the component's \`<style>\` does not parse: ${(e as Error).message}`, 0);
    }
  }
  for (const a of template.attrs) {
    if (a.name === 'data-sn-early') report(cx, template, a.name, 'SN102', '`data-sn-early` goes on a use of the component, its tag: `<' + name + ' data-sn-early="off">`', 0);
    else if (a.name !== decl && a.name !== 'data-sn-emits') report(cx, template, a.name, 'SN101', `\`${a.name}\` is not an attribute of \`<template data-sn-props>\`; it takes \`data-sn-props\` and \`data-sn-emits\``, 0);
  }
  if (def.head) return expandHead(cx, host, def, template, chain);
  const content = (template as P5Template).content;
  const declText = attr(template, 'data-sn-component')!;
  const members = typeMembers(declText.trim() === '' ? '{}' : declText);
  const slots = declaredSlots(cx, template, members, declText);
  // `Slot<T>` members are filled with markup: they are not props
  const props = members?.filter((m) => m.slot === undefined) ?? null;
  const propsText = withoutSlots(declText);
  const emitsText = attr(template, 'data-sn-emits') ?? null;
  const emits = emitsText === null ? [] : typeMembers(emitsText);
  if (emitsText !== null && !emits) report(cx, template, 'data-sn-emits', 'SN401', '`data-sn-emits` takes a type literal of the events and their detail types: `{ select: Article; close: null }`', 0);
  // sinter's events are `sn-…` (`sn-navigate`, the guard of every navigation): a component's are named otherwise
  const snEvent = emits?.find((m) => m.name.startsWith('sn-'));
  if (snEvent) report(cx, template, 'data-sn-emits', 'SN209', `\`${snEvent.name}\`: names starting with \`sn-\` are sinter's events (\`sn-navigate\`, \`sn-dismiss\`, \`sn-error\`, \`sn-page\`); name the component's event otherwise`, 0);
  // a root is known once its slots are filled: a `<slot>` at the top is its fill, or its default
  const first = content.childNodes.find(isElement) ?? template;
  const use: Use = { name, file: def.file, host, root: first, template, props, propsText, emits, emitsText, chain, ...(slots.size ? { slots } : {}), ...(lateTag(cx, host) ? { late: true } : {}) };

  // the table rule: a tag the parser moved out of its table
  const next = host.parentNode?.childNodes.slice(host.parentNode.childNodes.indexOf(host as never) + 1).find(isElement);
  if (next?.tagName === 'table' && next.sourceCodeLocation && host.sourceCodeLocation && next.sourceCodeLocation.startOffset < host.sourceCodeLocation.startOffset) {
    report(cx, host, null, 'SN102', `\`<${name}>\` is written in a table, where the HTML parser moves it out before the table`, 0,
      `write it in the row's template, where it stays in place: \`<template data-sn-for="…"><${name} …></${name}></template>\``);
  }

  fillSlots(cx, use, content);
  // a root that is not one plain element: decided now where a constant prop decides its condition
  const plainTop = () => { const r = content.childNodes.filter(realNode); return r.length === 1 && isElement(r[0]!) && plainRoot(r[0], cx) ? r[0] : null; };
  const folds = !plainTop();
  if (folds) foldIn(cx, content, constantProps(attr(host, 'data-sn-with'), props), use);
  // decided to render nothing for this use: the tag goes, with nothing in its place
  if (folds && !content.childNodes.some(realNode)) {
    for (const u of [use, ...(cx.passOn.get(host) ?? [])]) emptyRootAttrs(cx, u, name);
    detach(host);
    cx.hostUse.set(host, use);
    return null;
  }
  const shape = rootShape(cx, content.childNodes, name);
  if (typeof shape === 'string') {
    const els = content.childNodes.filter(isElement);
    const headEls = els.length > 1 && els.every((e) => HEAD_ELEMENTS.has(e.tagName) || e.tagName === 'slot');
    return fail(els[1] ?? els[0] ?? template, null, shape, headEls ? 'a head component holds head elements only, any number of them: move what is not one out of it'
      : 'a root renders at most one element: one element, a `data-sn-if`/`data-sn-else` chain of them, a component, `<sn-component use>` or a `<slot>` whose default and fills are roots; wrap the markup in one element');
  }
  const own = (e: P5Element) => !cx.slotOf.has(e);
  const lands = landingOf(shape);
  // one plain element of the component's own: the root as before (a fill that is the root is the caller's markup)
  const root = shape.kind === 'el' && own(shape.el) ? shape.el : null;
  // a script runs on its root, and root state would reset with it: both keep one plain element
  if (!root) {
    const why = def.script ? `a script (\`${def.script}\`)` : lands.some((e) => own(e) && attr(e, 'data-sn-state') !== undefined) ? '`data-sn-state` on its root' : null;
    if (why) return fail(template, null, `\`<${name}>\` has ${why}, so its root is one plain element: a root that is replaced (an if/else chain, a component, \`<sn-component>\`, a slot) would restart it`, 'keep one element around the markup, or give defaults with `??` in the expressions');
  }
  // a script reads and writes the root's own state: there is one
  if (def.script && root && attr(root, 'data-sn-state') === undefined) root.attrs.push({ name: 'data-sn-state', value: '{}' });
  if (root) use.root = root;
  else if (lands[0]) use.root = lands[0];
  if (!root) use.shape = shape;

  // the outer components whose root this tag is: their tag's attributes land here too
  const outer = cx.passOn.get(host) ?? [];
  const all = [use, ...outer];
  // a root that may render nothing takes no attribute that points at, or depends on, its element
  if (mayBeEmpty(shape)) for (const u of all) emptyRootAttrs(cx, u, name);
  // a text root has no element: an attribute of the tag (or of an outer one passing on to it) has nowhere to land
  if (shape.kind === 'text') for (const u of all) for (const a of u.host.attrs) {
    if (a.name === 'slot' || a.name === 'data-sn-with' || a.name === 'data-sn-early') continue;
    report(cx, u.host, a.name, 'SN334', `\`<${u.name}>\`'s root is a text here (a text fill of the \`<slot>\` at the root${u.name !== name ? ` of \`<${name}>\`` : ''}), so \`${a.name}\` on its tag has no element to land on`, 0,
      'wrap the tag in an element that carries it, or give a fill that is an element');
  }
  // the tag's attributes: plain ones move onto the root (onto each branch, onto a component tag that is
  // the root, onto a fill), sinter's are compiled on it in the caller's scope
  for (const a of host.attrs) {
    if (RETIRED[a.name]) report(cx, host, a.name, 'SN101', `\`${a.name}\` ${RETIRED[a.name]}`, 0);
    else if (a.name.startsWith('data-sn-') && !callerAttribute(a.name)) report(cx, host, a.name, 'SN102', `\`${a.name}\` cannot be on a component's tag`, 0, TAG_ONLY_HINT);
  }
  const plain = host.attrs.filter((a) => !a.name.startsWith('data-sn-') && a.name !== 'slot');
  // a component tag that is a branch of an if/else root takes them as a root component tag does
  const tagsOf = (sh: RootShape): P5Element[] => (sh.kind === 'tag' ? [sh.el] : sh.kind === 'chain' ? sh.branches.flatMap(tagsOf) : []);
  const branchTags = shape.kind === 'chain' ? tagsOf(shape) : [];
  for (const el of shape.kind === 'tag' ? [shape.el] : shape.kind === 'choice' ? [] : [...lands, ...branchTags]) {
    for (const a of plain) {
      if (a.name === 'class') {
        const cls = attr(el, 'class');
        if (cls === undefined) el.attrs.push({ name: 'class', value: a.value });
        else setAttr(el, 'class', `${cls} ${a.value}`.trim());
      } else if (attr(el, a.name) !== undefined) {
        const fill = cx.slotOf.has(el) && !own(el);
        report(cx, host, a.name, 'SN209', fill
          ? `\`${a.name}\` is set both here and on \`<${el.tagName}>\`, the fill of \`<${name}>\`'s \`<slot>\` that is its root; one of them would be lost`
          : `\`${a.name}\` is set both here and on the root of \`<${name}>\`; one of them would be lost`, 0);
      } else {
        el.attrs.push({ name: a.name, value: a.value });
        // the caller's, on this use only: not an id of the component's markup (`componentIds`)
        if (a.name === 'id') cx.tagIds.set(el, host);
      }
    }
  }
  // a component tag (or a choice) as root: the outer uses pass on to it
  if (shape.kind === 'tag' || shape.kind === 'choice') cx.passOn.set(shape.el, all);
  else for (const el of (branchTags.forEach((t) => cx.passOn.set(t, all)), lands)) {
    if (el === root && !outer.length) continue;
    const list = cx.landing.get(el) ?? [];
    list.push(...(el === root ? outer : all));
    cx.landing.set(el, list);
  }

  // the root takes the tag's place; whitespace around and between a chain's templates is dropped
  const tops = root ? [root] : content.childNodes.filter((c) => isElement(c));
  const parent = host.parentNode!;
  const i = parent.childNodes.indexOf(host as never);
  for (const t of tops) (t as { parentNode: P5Parent }).parentNode = parent;
  parent.childNodes.splice(i, 1, ...(tops as never[]));
  host.parentNode = null;
  const slotUse = cx.slotOf.get(host);
  if (root) {
    if (slotUse && !cx.slotOf.has(root)) cx.slotOf.set(root, slotUse);
    cx.useOf.set(root, use);
    // the outer components' markup starts here, before this one's (outer first: `passOn` lists the nearest first)
    if (outer.length) cx.scopeStart.set(root, [...outer].reverse());
  } else {
    use.hostSlot = slotUse;
    for (const t of tops) cx.scopeStart.set(t, [...[...outer].reverse(), use]);
  }
  cx.hostUse.set(host, use);
  for (const el of use.shape ? landingOf(use.shape) : root ? [root] : []) cx.rootEls.add(el);
  if (!cx.uses.has(name)) cx.uses.set(name, []);
  cx.uses.get(name)!.push(use);
  return root ?? (tops[0] as P5Element | undefined) ?? null;
}

/**
 * What a component's root is, from the nodes at the top of its template (its slots filled): an
 * error message when it can render more than one element, or text.
 */
export function rootShape(cx: Compiler, nodes: P5Node[], name: string): RootShape | string {
  const real = nodes.filter(realNode);
  const text = real.find((c) => !isElement(c));
  if (text) return `a component's root renders at most one element; \`<${name}>\` has text at the top of its template${cx.slotOf.has(text) ? ' (from a fill of its root `<slot>`)' : ''}`;
  const els = real as P5Element[];
  if (!els.length) return `\`<${name}>\` renders nothing: its template has no root element`;
  const [a, b] = els;
  if (els.length === 2 && a!.tagName === 'template' && attr(a!, 'data-sn-if') !== undefined && b!.tagName === 'template' && attr(b!, 'data-sn-else') !== undefined) {
    const x = branchShape(cx, a!, name), y = branchShape(cx, b!, name);
    if (typeof x === 'string') return x;
    if (typeof y === 'string') return y;
    return { kind: 'chain', templates: [a!, b!], branches: [x, y], empty: false };
  }
  if (els.length === 2 && a!.tagName === 'template' && attr(a!, 'data-sn-for') !== undefined && b!.tagName === 'template' && attr(b!, 'data-sn-else') !== undefined) {
    return `a component's root renders at most one element: a \`<template data-sn-for>\` and its \`data-sn-else\` cannot be the root of \`<${name}>\``;
  }
  if (els.length !== 1) {
    return `a component's root renders at most one element; \`<${name}>\` has ${els.length} elements at the top of its template`;
  }
  if (a!.tagName === 'template') {
    if (attr(a!, 'data-sn-if') !== undefined) {
      const x = branchShape(cx, a!, name);
      return typeof x === 'string' ? x : { kind: 'chain', templates: [a!], branches: [x], empty: true };
    }
    // a caller's text fill of the root `<slot>`: the root renders one text node
    if (attr(a!, 'data-sn-text') !== undefined && cx.slotOf.has(a!)) return { kind: 'text', el: a!, empty: false };
    return `a component's root renders at most one element: a \`<template${attr(a!, 'data-sn-for') !== undefined ? ' data-sn-for' : attr(a!, 'data-sn-text') !== undefined ? ' data-sn-text' : ''}>\` cannot be the root of \`<${name}>\``;
  }
  if (a!.tagName === 'sn-component') return { kind: 'choice', el: a!, empty: true };
  if (componentFile(cx, a!.tagName)) return { kind: 'tag', el: a!, empty: false };
  // a tree placement in a shared definition: a choice, at run time, between its default and the fills passed down
  if (a!.tagName === 'slot' && cx.runtimeSlots.has(a!)) return { kind: 'choice', el: a!, empty: false };
  if (a!.tagName === 'slot') return `the \`<slot>\` at the root of \`<${name}>\` was not filled`;
  return { kind: 'el', el: a!, empty: false };
}

/** A branch of a root chain: its content is a root itself. */
export function branchShape(cx: Compiler, t: P5Element, name: string): RootShape | string {
  return rootShape(cx, (t as P5Template).content.childNodes, name);
}

/** `id`, `data-sn-model`, an action or `data-sn-transition` on the tag of a component whose root may render nothing: SN334. */
export function emptyRootAttrs(cx: Compiler, u: Use, name: string) {
  for (const a of u.host.attrs) {
    const bad = a.name === 'id' || a.name === 'data-sn-model' || a.name === 'data-sn-transition' || /^data-sn-(get|post|put|patch|delete|call)$/.test(a.name);
    if (bad) report(cx, u.host, a.name, 'SN334', `\`<${u.name}>\`'s root may render nothing${u.name !== name ? ` (through \`<${name}>\`)` : ''}, so \`${a.name}\` on its tag would point at an element that may not exist`, 0,
      'put it inside the component, on an element that is always there, or wrap the tag in an element that carries it');
  }
}

/**
 * SN320: after expansion, the head holds head elements only (and sinter's own, which the build
 * removes). The browser would move anything else, and what follows it, into the body.
 */
export function checkHead(cx: Compiler) {
  const head = cx.head;
  if (!head) return;
  const walk = (n: P5Parent, owner: P5Element) => {
    for (const c of [...n.childNodes]) {
      if (c.nodeName === '#text') {
        const t = (c as DefaultTreeAdapterMap['textNode']).value.trim();
        if (t) report(cx, owner, null, 'SN320', `text cannot be in the \`<head>\`: \`${t.slice(0, 40)}\``, 0, 'move it into the body');
        continue;
      }
      if (!isElement(c)) continue;
      // a resource or a stream: page-wide wherever it is written, so it goes in the body (it stays declared, for the rest of the page)
      if (c.tagName === 'sn-resource' || c.tagName === 'sn-sync') {
        report(cx, c, null, 'SN320', `\`<${c.tagName}>\` goes in the body, not the \`<head>\``, 0,
          `${c.tagName === 'sn-resource' ? 'a resource is page-wide: the head reads it from the body too' : 'a stream is page-wide: put it in the body'}, and its requests still start in the head`);
        continue;
      }
      if (!HEAD_ELEMENTS.has(c.tagName)) {
        report(cx, c, null, 'SN320', `\`<${c.tagName}>\` cannot be in the \`<head>\`: the browser would move it, and everything after it, into the body`, 0,
          'only head elements go in the head: `<title>`, `<meta>`, `<link>`, `<script>`, `<style>`, `<noscript>`, `<base>`, `<template>` and head components');
        detach(c);
        continue;
      }
      if (c.tagName === 'template') walk((c as P5Template).content, c);
    }
  };
  walk(head, head);
  // SN321: what a page has once, also inside templates; the branches of one if/else are one
  type Once = { id: string; label: string; el: P5Element };
  const real = (n: P5Node) => isElement(n) || (n.nodeName === '#text' && (n as DefaultTreeAdapterMap['textNode']).value.trim() !== '');
  const unique = (list: Once[]): Once[] => {
    const seen = new Set<string>(), out: Once[] = [];
    for (const x of list) {
      if (seen.has(x.id)) {
        report(cx, x.el, null, 'SN321', `a second ${x.label} in the head: the page would have two`, 0,
          'keep one: pass the value to the one that is there (a prop of the layout or head component), or put this one in place of a slot\'s fallback');
        continue;
      }
      seen.add(x.id);
      out.push(x);
    }
    return out;
  };
  const collect = (nodes: P5Node[]): Once[] => {
    const out: Once[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const c = nodes[i]!;
      if (!isElement(c)) continue;
      if (c.tagName === 'template') {
        const inner = (t: P5Element) => collect((t as P5Template).content.childNodes);
        if (attr(c, 'data-sn-for') !== undefined) {
          for (const x of inner(c)) report(cx, x.el, null, 'SN321', `${x.label} in a \`data-sn-for\` template: the head would have one per row`, 0, 'move it out of the loop');
        } else if (attr(c, 'data-sn-if') !== undefined) {
          let j = i + 1;
          while (j < nodes.length && !real(nodes[j]!)) j++;
          const next = nodes[j];
          const other = next && isElement(next) && next.tagName === 'template' && attr(next, 'data-sn-else') !== undefined ? next : null;
          const a = unique(inner(c)), b = other ? unique(inner(other)) : [];
          if (other) i = j;
          // one of the two branches renders: an element in both is one
          out.push(...a, ...b.filter((x) => !a.some((y) => y.id === x.id)));
        }
        continue;
      }
      const key = onceKey(c);
      if (key) out.push({ ...key, el: c });
    }
    return out;
  };
  unique(collect(head.childNodes));
}

/**
 * A head component's use (`<template data-sn-props>`): its elements, any number of them, take the
 * tag's place with no wrapper. Its tag takes only `data-sn-with` and slot content.
 */
export function expandHead(cx: Compiler, host: P5Element, def: ComponentFile, template: P5Element, chain: string[]): null {
  const name = host.tagName;
  const fragment = (template as P5Template).content;
  for (const c of fragment.childNodes) {
    if (c.nodeName === '#text' && (c as DefaultTreeAdapterMap['textNode']).value.trim() !== '') {
      report(cx, template, null, 'SN320', `a head component holds head elements; \`<${name}>\` has text at the top of its template`, 0);
      def.bad = true; detach(host); return null;
    }
    if (!isElement(c)) continue;
    const ok = HEAD_ELEMENTS.has(c.tagName) || c.tagName === 'slot' || componentFile(cx, c.tagName)?.head || componentFile(cx, c.tagName)?.either;
    if (!ok) {
      report(cx, c, null, 'SN320', `a head component holds head elements: \`<${c.tagName}>\` cannot be in \`<${name}>\``, 0,
        'head elements are `<title>`, `<meta>`, `<link>`, `<script>`, `<style>`, `<noscript>`, `<base>`, `<template>` and head components; a component for the body is a `<template data-sn-props>` with one root');
      def.bad = true; detach(host); return null;
    }
  }
  const propsText = attr(template, 'data-sn-head')!;
  const props = typeMembers(propsText.trim() === '' ? '{}' : propsText)?.filter((m) => m.slot === undefined) ?? null;
  if (SLOT_TYPE.test(propsText)) once(cx, template, 'data-sn-head', 'SN331', `\`<${name}>\` is a head component: its slots pass nothing, so \`Slot<T>\` cannot be in \`data-sn-props\``, propsText.search(SLOT_TYPE), 'a plain `<slot name="…">` takes content with no declaration');
  const emitsText = attr(template, 'data-sn-emits') ?? null;
  const emits = emitsText === null ? [] : typeMembers(emitsText);
  if (emitsText !== null && !emits) report(cx, template, 'data-sn-emits', 'SN401', '`data-sn-emits` takes a type literal of the events and their detail types: `{ select: Article; close: null }`', 0);
  // sinter's events are `sn-…` (`sn-navigate`, the guard of every navigation): a component's are named otherwise
  const snEvent = emits?.find((m) => m.name.startsWith('sn-'));
  if (snEvent) report(cx, template, 'data-sn-emits', 'SN209', `\`${snEvent.name}\`: names starting with \`sn-\` are sinter's events (\`sn-navigate\`, \`sn-dismiss\`, \`sn-error\`, \`sn-page\`); name the component's event otherwise`, 0);
  const first = fragment.childNodes.find(isElement) ?? template;
  const use: Use = { name, file: def.file, host, root: first, template, props, propsText, emits, emitsText, chain, head: { roots: [], parent: null } };
  for (const a of host.attrs) {
    if (RETIRED[a.name]) report(cx, host, a.name, 'SN101', `\`${a.name}\` ${RETIRED[a.name]}`, 0);
    else if (a.name !== 'data-sn-with' && a.name !== 'slot') report(cx, host, a.name, 'SN102', `\`${a.name}\` cannot be on the tag of a head component; it takes \`data-sn-with\` and slot content`, 0, 'a head component has no root element for other attributes to land on');
  }
  fillSlots(cx, use, fragment);
  // a prop the use gives as a constant decides a `data-sn-if` on it now, before its elements join the head
  foldIn(cx, fragment, constantProps(attr(host, 'data-sn-with'), props), use);
  expandComponents(cx, fragment, [...chain, name], true);
  const nodes = [...fragment.childNodes];
  for (const n of nodes) {
    if (!isElement(n) || cx.slotOf.has(n)) continue;
    const inner = cx.useOf.get(n);
    if (inner) { if (inner.head && !inner.head.parent) inner.head.parent = use; continue; }
    use.head!.roots.push(n);
    cx.useOf.set(n, use);
  }
  // slot content of an inner head component sits among these elements too: its caller is this one
  const parent = host.parentNode!;
  const i = parent.childNodes.indexOf(host as never);
  for (const n of nodes) (n as { parentNode: P5Parent }).parentNode = parent;
  parent.childNodes.splice(i, 1, ...(nodes as never[]));
  host.parentNode = null;
  mergeText(parent);
  const slotUse = cx.slotOf.get(host);
  if (slotUse) for (const n of nodes) if (!cx.slotOf.has(n)) cx.slotOf.set(n, slotUse);
  cx.hostUse.set(host, use);
  if (!cx.uses.has(name)) cx.uses.set(name, []);
  cx.uses.get(name)!.push(use);
  return null;
}

/** Fills a use's slots, in `container` (its root, or a head component's elements), with the content of its tag, by `slot` name. */
export function fillSlots(cx: Compiler, use: Use, container: P5Parent) {
  const { host, name, chain } = use;
  const real = (c: P5Node) => isElement(c) || (c.nodeName === '#text' && (c as DefaultTreeAdapterMap['textNode']).value.trim() !== '');
  const realIn = (nodes: P5Node[] | undefined) => !!nodes?.some(real);
  // the tag's content by slot name; the `data-sn-else` template after a `<template slot="…" data-sn-if>` (or `data-sn-for`,
  // its empty state) is part of its fill
  const groups = new Map<string, P5Node[]>();
  let ifSlot: string | null = null;
  for (const c of [...host.childNodes]) {
    let slot = isElement(c) ? attr(c, 'slot') : cx.forwarded.get(c);
    if (slot === undefined && ifSlot !== null && isElement(c) && c.tagName === 'template' && attr(c, 'data-sn-else') !== undefined) slot = ifSlot;
    if (real(c)) ifSlot = isElement(c) && c.tagName === 'template' && (attr(c, 'data-sn-if') !== undefined || attr(c, 'data-sn-for') !== undefined) && attr(c, 'slot') !== undefined ? attr(c, 'slot')! : null;
    const k = slot ?? '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(c);
  }
  const slots = placements(cx, container);
  const data = use.slots ?? new Map<string, Member>();
  const byName = new Map<string, Array<{ el: P5Element; path: string[] }>>();
  const tree: P5Element[] = [];
  // a root's fills for the slots it declares: kept (a copy) for tree placements inside it
  for (const k of data.keys()) {
    const given = groups.get(k);
    if (!realIn(given)) continue;
    const caller = chain.filter((x) => x !== '#').at(-1) ?? '';
    const holder = { nodeName: '#document-fragment', childNodes: [] as P5Node[] } as unknown as P5Parent;
    const kept = given!.map((c) => cloneTree(cx, c, holder));
    holder.childNodes = kept as never[];
    for (const c of kept) {
      if (isElement(c)) c.attrs = c.attrs.filter((a) => a.name !== 'slot');
      if (!cx.slotOf.has(c)) cx.slotOf.set(c, use);
      if (isElement(c)) cx.slotEls.push({ el: c, caller, host: name });
    }
    // the components in it expand as the caller's markup (the copy placed at a tree placement is used as is)
    expandComponents(cx, holder, chain, false, cx.enclosing.get(host) ?? null);
    kept.splice(0, kept.length, ...(holder.childNodes as P5Node[]));
    const id = cx.fillDefs.length;
    cx.fillDefs.push({ id, use, k, nodes: kept });
    (use.treeFills ??= new Map()).set(k, { nodes: kept, id });
  }
  for (const s of slots) {
    const k = attr(s.el, 'name') ?? '';
    for (const a of s.el.attrs) if (RETIRED[a.name]) once(cx, s.el, a.name, 'SN101', `\`${a.name}\` ${RETIRED[a.name]}`, 0);
    // a named slot that passes data and that the component does not declare: a tree placement (section 4)
    if (attr(s.el, 'data-sn-with') !== undefined && k && !data.has(k)) { tree.push(s.el); continue; }
    // a placement that passes data: of a slot declared `Slot<T>`
    if (attr(s.el, 'data-sn-with') !== undefined && !data.has(k)) {
      once(cx, s.el, 'data-sn-with', 'SN331', k ? `\`data-sn-with\` on \`<slot name="${k}">\` passes data, and \`<${name}>\` does not declare \`${k}\` as \`Slot<T>\`` : '`data-sn-with` on the default `<slot>`: a slot that passes data is named, and declared `Slot<T>`', 0,
        `declare it in the props type: \`data-sn-props="{ …; ${k || 'cell'}: Slot<{ row: Row }> }"\`${k ? '' : ', and name the slot'}`);
    } else if (data.has(k) && attr(s.el, 'data-sn-with') === undefined) {
      once(cx, s.el, null, 'SN331', `\`${k}\` is declared \`Slot<${data.get(k)!.slot}>\`: its placement passes the values with \`data-sn-with\``, 0, `\`<slot name="${k}" data-sn-with="{ … }">\``);
    }
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k)!.push(s);
  }
  const placedNames = new Set<string>();
  for (const [k, list] of byName) {
    // SN312 counts placements that can render together: one in each branch of one if/else chain is allowed, and a slot that passes data may be placed anywhere
    const accepted: Array<{ el: P5Element; path: string[] }> = [];
    for (const s of list) {
      if (!data.has(k) && accepted.some((a) => !exclusive(a.path, s.path))) {
        report(cx, s.el, null, 'SN312', `\`<${name}>\` has two ${k ? `slots named \`${k}\`` : 'default slots'} that can render together; slot content is placed once`, 0,
          'one placement per branch of one `data-sn-if`/`data-sn-else` chain is allowed; elsewhere, place it once');
        detach(s.el);
        continue;
      }
      accepted.push(s);
    }
    placedNames.add(k);
    const given = groups.get(k);
    const filled = realIn(given);
    if (filled) {
      const caller = chain.filter((x) => x !== '#').at(-1) ?? '';
      for (const c of given!) {
        if (isElement(c)) c.attrs = c.attrs.filter((a) => a.name !== 'slot');
        // content forwarded from further out stays its first caller's: its scope and its styles
        if (cx.slotOf.has(c)) continue;
        if (isElement(c)) cx.slotEls.push({ el: c, caller, host: name });
        cx.slotOf.set(c, use);
      }
      if (data.has(k)) checkFill(cx, given!, k, name);
    }
    const member = data.get(k);
    // the first placement takes the content, every other one a copy (made before any is placed)
    const contents = accepted.map((s, i) => (!filled ? s.el.childNodes : i === 0 ? given! : given!.map((c) => cloneTree(cx, c, s.el.parentNode!))));
    accepted.forEach((s, i) => {
      const nodes = contents[i]!;
      if (filled && i > 0) for (const c of nodes) {
        const from = given![nodes.indexOf(c)]!;
        const x = cx.slotEls.find((y) => y.el === from);
        if (x && isElement(c)) cx.slotEls.push({ ...x, el: c });
      }
      if (filled && member && accepted.length > 1) for (const c of nodes) cx.repeatedFills.add(c);
      // a slot that is itself slot content (`<slot name="seo" slot="extra">` in a component's tag): what fills it goes on into that slot
      const onward = attr(s.el, 'slot');
      const into = s.el.parentNode && isElement(s.el.parentNode as P5Node) ? (s.el.parentNode as P5Element).tagName : '';
      const forwards = onward !== undefined && !!componentFile(cx, into);
      if (member) place(cx, { el: s.el, use, name: k, member }, nodes, filled, forwards && dataSlotsOf(cx, into).has(onward!));
      if (forwards) {
        for (const c of nodes) {
          if (isElement(c)) setAttr(c, 'slot', onward!);
          else cx.forwarded.set(c, onward!);
        }
      }
      const parent = s.el.parentNode!;
      const at = parent.childNodes.indexOf(s.el as never);
      for (const c of nodes) (c as { parentNode: P5Parent }).parentNode = parent;
      parent.childNodes.splice(at, 1, ...(nodes as never[]));
      mergeText(parent);
    });
  }
  for (const el of tree) treePlacement(cx, use, el);
  const slotNames = [...new Set([...placedNames, ...data.keys()])].filter((x) => x);
  for (const [k, nodes] of groups) {
    // a declared slot placed deeper in the tree takes its fill from `treeFills`
    if (placedNames.has(k) || data.has(k) || !realIn(nodes)) continue;
    const el = nodes.find(isElement);
    if (k) report(cx, el!, 'slot', 'SN314', `\`<${name}>\` has no slot \`${k}\`.${slotNames.length ? ` Its slots are ${slotNames.map((x) => `\`${x}\``).join(', ')}.` : ''}${didYouMean(k, slotNames)}`, 0);
    else report(cx, el ?? host, null, 'SN314', `\`<${name}>\` has no default \`<slot>\`, so this content would be dropped`, 0,
      slotNames.length ? `put it in a named slot: ${slotNames.map((x) => `\`slot="${x}"\``).join(', ')}` : `add a \`<slot></slot>\` to \`<${name}>\` where the content goes`);
  }
}

/**
 * A tree placement (section 4, rule 1): a `<slot>` that passes data and whose name its component `x`
 * does not declare. It is filled by the nearest enclosing root that declares the name (rule 2):
 * here, at build time, when that root's markup expands it; in a shared definition, which is compiled
 * once for every root, at run time (`runtimePlacement`). A root in caller markup starts a new contract
 * (rule 3): `enclosing` skips from slot content and fills to the caller's side. With no root at all,
 * it is an error at the outermost use.
 */
export function treePlacement(cx: Compiler, x: Use, el: P5Element) {
  const k = attr(el, 'name')!;
  const near = didYouMean(k, [...(x.slots?.keys() ?? [])]);
  if (near) once(cx, el, 'name', 'SN535', `\`<slot name="${k}">\` in \`<${x.name}>\` is a tree placement, filled by the nearest root that declares \`${k}\`; \`<${x.name}>\` declares a slot of a close name.${near}`, 0);
  // within the placement's package (rule 2): a use written in another package's markup is where its package's roots end
  const pkg = packageOf(cx, x);
  const up1 = (c: Use) => (crossesPackage(cx, c) ? null : cx.enclosing.get(c.host) ?? null);
  let u = up1(x), last: Use = x;
  while (u && !(u.slots?.has(k) && packageOf(cx, u) === pkg)) { last = u; u = up1(u); }
  // the fill: the declaring root's own, or (rule 4) an outer root's, while the roots are in their package's markup
  let from: Use | null = u;
  while (from && !from.treeFills?.has(k) && !cx.slotOf.has(from.host) && !crossesPackage(cx, from)) {
    let up = cx.enclosing.get(from.host) ?? null;
    while (up && !(up.slots?.has(k) && packageOf(cx, up) === pkg)) up = up1(up);
    if (!up) break;
    from = up;
  }
  const parent = el.parentNode!;
  const put = (nodes: P5Node[]) => {
    const at = parent.childNodes.indexOf(el as never);
    for (const c of nodes) (c as { parentNode: P5Parent }).parentNode = parent;
    parent.childNodes.splice(at, 1, ...(nodes as never[]));
    mergeText(parent);
  };
  if (!u) {
    // in a shared definition: the root that uses it passes its fill at run time
    if (cx.inDef > 0) { cx.runtimeSlots.add(el); return; }
    report(cx, last.host, null, 'SN331', `\`<${x.name}>\` places the slot \`${k}\` (\`<slot name="${k}" data-sn-with>\`), and no component around it declares \`${k}\`: nothing can fill it here`, 0,
      `use it inside a component that declares \`${k}: Slot<…>\`, or declare it in \`<${x.name}>\` to fill it from its tag`);
    put([...el.childNodes]);
    return;
  }
  const member = u.slots!.get(k)!;
  const fill = from?.treeFills?.get(k);
  const p: Placement = { el, use: fill ? from! : u, name: k, member: fill ? from!.slots!.get(k)! : member };
  const nodes = fill ? fill.nodes.map((c) => cloneTree(cx, c, parent)) : [...el.childNodes];
  if (fill) for (const c of nodes) {
    const x0 = cx.slotEls.find((y) => y.el === fill.nodes[nodes.indexOf(c)]);
    if (x0 && isElement(c)) cx.slotEls.push({ ...x0, el: c });
  }
  place(cx, p, nodes, !!fill, false);
  put(nodes);
}

/**
 * The `<slot>`s a component's markup places, each with the if/else branches it is in (`chain:branch`,
 * outer first), a slot inside another slot's default before it. An unnamed `<slot>` inside a fill of a
 * slot that passes data (content of an inner component's tag) is not the component's: it places the
 * children its placement gives the fill.
 */
export function placements(cx: Compiler, container: P5Parent): Array<{ el: P5Element; path: string[] }> {
  const out: Array<{ el: P5Element; path: string[] }> = [];
  let chains = 0;
  const walk = (n: P5Parent, path: string[], inFill: boolean, data: Set<string> | null) => {
    let ifSlot: string | null = null, prevIf: string | null = null;
    for (const c of n.childNodes) {
      if (!isElement(c)) { if (real(c)) prevIf = null; continue; }
      let here = path;
      // the branches of a chain: an if template and the else template right after it
      if (c.tagName === 'template' && attr(c, 'data-sn-if') !== undefined) { prevIf = `${chains++}`; here = [...path, `${prevIf}:0`]; }
      else if (c.tagName === 'template' && attr(c, 'data-sn-else') !== undefined && prevIf !== null) { here = [...path, `${prevIf}:1`]; prevIf = null; }
      else prevIf = null;
      let fill = inFill;
      if (data) {
        let k = attr(c, 'slot');
        if (k === undefined && ifSlot !== null && c.tagName === 'template' && attr(c, 'data-sn-else') !== undefined) k = ifSlot;
        ifSlot = c.tagName === 'template' && attr(c, 'data-sn-if') !== undefined && attr(c, 'slot') !== undefined ? attr(c, 'slot')! : null;
        if (k !== undefined && data.has(k)) fill = true;
      }
      const inner = componentFile(cx, c.tagName) ? dataSlotsOf(cx, c.tagName) : null;
      const kids = inner?.size ? inner : null;
      if (c.tagName === 'slot') {
        walk(c, here, fill, null);
        if (!fill || attr(c, 'name')) out.push({ el: c, path: here });
        continue;
      }
      walk(c, here, fill, kids);
      if (c.tagName === 'template') walk((c as P5Template).content, here, fill, null);
    }
  };
  const real = (c: P5Node) => c.nodeName === '#text' && (c as DefaultTreeAdapterMap['textNode']).value.trim() !== '';
  walk(container, [], false, null);
  return out;
}

/** A fill of a slot that passes data: elements with `slot="…"`, a `<template slot>` only for an if/else chain or a text. */
export function checkFill(cx: Compiler, nodes: P5Node[], k: string, _name: string) {
  for (const c of nodes) {
    if (!isElement(c) || c.tagName !== 'template' || ['data-sn-else', 'data-sn-if', 'data-sn-text'].some((a) => attr(c, a) !== undefined)) continue;
    report(cx, c, null, 'SN331', `a fill of \`${k}\` is elements with \`slot="${k}"\`; a \`<template slot>\` is for an if/else chain (\`<template slot="${k}" data-sn-if="…">\`) or a text (\`<template slot="${k}" data-sn-text="…">\`)`, 0,
      `put the content in an element: \`<div slot="${k}">…</div>\``);
  }
}

/**
 * One placement of a slot that passes data, with what renders there: a fill (`filled`), or its
 * default. A fill's top-level nodes get the placement, so the walk compiles its `data-sn-with` and
 * gives the fill `$slot`; an unnamed `<slot>` in the fill places the children of the element the
 * default renders. A forwarding placement (`forwards`: itself a fill of an inner component's slot
 * that passes data) leaves those for the inner placement, which gives the children.
 */
export function place(cx: Compiler, p: Placement, nodes: P5Node[], filled: boolean, forwards: boolean) {
  const def = defaultShape(cx, p);
  if (!filled) {
    if (forwards) return;
    const chain: FillChain = [p];
    const els = nodes.filter(isElement);
    for (const c of els) cx.defaultOf.set(c, chain);
    // nothing to hang it on: the node the placement is in, whose children the walk sees in the placement's scope
    if (!els.length && p.el.parentNode) {
      const list = cx.emptyDefaults.get(p.el.parentNode) ?? [];
      list.push(chain);
      cx.emptyDefaults.set(p.el.parentNode, list);
    }
    return;
  }
  // one chain per prior chain: the content of one forwarding fill shares it
  const next = new Map<FillChain | undefined, FillChain>();
  for (const c of nodes) {
    if (!isElement(c)) continue;
    const prior = cx.fillOf.get(c);
    if (!next.has(prior)) next.set(prior, [...(prior ?? []), p]);
    cx.fillOf.set(c, next.get(prior)!);
  }
  if (forwards) return;
  // the fill's own `<slot>`s: the children
  const chain = next.values().next().value ?? [p];
  const found = placements(cx, { childNodes: nodes } as unknown as P5Parent).filter((x) => attr(x.el, 'name') === undefined);
  const accepted: typeof found = [];
  for (const s of found) {
    if (accepted.some((a) => !exclusive(a.path, s.path))) {
      report(cx, s.el, null, 'SN312', `this fill of \`${p.name}\` places the children twice: two \`<slot>\`s in it can render together`, 0, 'one `<slot>` per branch of one `data-sn-if`/`data-sn-else` chain');
      detach(s.el);
      continue;
    }
    accepted.push(s);
  }
  accepted.forEach((s, i) => {
    if (!def) {
      report(cx, s.el, null, 'SN331', `the placement of \`${p.name}\` in \`<${p.use.name}>\` renders no element, so it gives its fill no children for this \`<slot>\``, 0,
        'leave the `<slot>` out of the fill, or give the placement a default element whose children it places');
      detach(s.el);
      return;
    }
    const kids = shapeChildren(cx, def, i > 0);
    if (!kids) {
      report(cx, s.el, null, 'SN331', `the default of \`${p.name}\` in \`<${p.use.name}>\` renders a component (\`<${def.what}>\`), whose children are that component's markup: this \`<slot>\` has none to place`, 0,
        'leave the `<slot>` out of the fill, or give the placement a default element of its own');
      detach(s.el);
      return;
    }
    for (const k of kids) if (isElement(k)) cx.childrenOf.set(k, chain);
    // the component's markup inside the caller's fill: a scope root of the component's own styles
    const styled = (k: P5Node): P5Node[] => (isElement(k) && k.tagName === 'template' ? (k as P5Template).content.childNodes : [k]);
    for (const k of kids.flatMap(styled)) if (isElement(k) && !cx.slotOf.has(k)) cx.slotEls.push({ el: k, caller: p.use.name, host: p.use.name });
    // the `<slot>` is a top-level node of the fill itself: the children take its place in the fill
    const j = nodes.indexOf(s.el);
    if (j >= 0) { nodes.splice(j, 1, ...kids); return; }
    const parent = s.el.parentNode!;
    const at = parent.childNodes.indexOf(s.el as never);
    for (const k of kids) (k as { parentNode: P5Parent }).parentNode = parent;
    parent.childNodes.splice(at, 1, ...(kids as never[]));
    mergeText(parent);
  });
}

/**
 * What a placement's default renders, for the `<slot>`s of its fills: one plain element, whose
 * children they place, or an if/else chain of plain elements (the children per branch, as a chain);
 * null when it renders no element (text, nothing). Anything broader follows the component root's
 * rules (rootShape).
 */
export function defaultShape(cx: Compiler, p: Placement): DefaultShape | null {
  const top = p.el.childNodes.filter(realNode);
  // text or nothing: no element
  if (!top.some(isElement)) return null;
  const shape = rootShape(cx, p.el.childNodes, p.use.name);
  if (typeof shape === 'string') {
    once(cx, p.el, null, 'SN331', `the default of \`<slot name="${p.name}">\` is a root: it renders at most one element (one element, a \`data-sn-if\`/\`data-sn-else\` chain of them, a component or \`<sn-component use>\`), or text`, 0,
      `wrap the default in one element: \`<slot name="${p.name}" data-sn-with="…"><span>…</span></slot>\``);
    return null;
  }
  // the children move into the fill: names an element declares would be lost to them
  const leaves = landingOf(shape);
  for (const e of leaves) {
    const names = [...stateKeys(attr(e, 'data-sn-state')), ...stateKeys(attr(e, 'data-sn-let'))];
    const read = names.find((n) => reads(e.childNodes, n));
    if (read) once(cx, e, attr(e, 'data-sn-state') !== undefined ? 'data-sn-state' : 'data-sn-let', 'SN331', `the default of \`<slot name="${p.name}">\` declares \`${read}\` on its element, and its children read it: a fill's \`<slot>\` takes the children without that element`, 0,
      `pass it with \`data-sn-with\` on the \`<slot>\`, or declare it inside the element`);
  }
  // a component (or a choice) somewhere in the default: its element's children are that component's markup, not given to a fill
  const opaque = (sh: RootShape): string | null => sh.kind === 'tag' || sh.kind === 'choice' ? sh.el.tagName : sh.kind === 'chain' ? sh.branches.map(opaque).find((x) => x) ?? null : null;
  const what = opaque(shape) ?? undefined;
  return { shape, el: p.el, ...(what ? { what } : {}) };
}

/** A placement's default's children, for a fill's `<slot>` (copies, with `copy`); null when the default is a component. */
export function shapeChildren(cx: Compiler, d: DefaultShape, copy: boolean): P5Node[] | null {
  const kids = (sh: RootShape, copy: boolean): P5Node[] => {
    if (sh.kind === 'el') return copy ? sh.el.childNodes.map((c) => cloneTree(cx, c, sh.el)) : [...sh.el.childNodes];
    if (sh.kind !== 'chain') return [];
    // a chain: the same conditions, each branch its root's children
    return sh.templates.map((t, i) => {
      const x = cloneTree(cx, t, t.parentNode ?? d.el) as P5Template;
      const inner = kids(sh.branches[i]!, copy);
      for (const k of inner) (k as { parentNode: P5Parent }).parentNode = x.content;
      x.content.childNodes = inner as never[];
      return x;
    });
  };
  return d.what ? null : kids(d.shape, copy);
}

/** A library error: reported at the first use of a component only, not once per use. */
export function once(cx: Compiler, el: P5Element, a: string | null, code: Code, message: string, offset: number, hint?: string) {
  const key = `${siteKey(cx, el) ?? ''}#${code}#${message}`;
  if (cx.reportedOnce.has(key)) return;
  cx.reportedOnce.add(key);
  report(cx, el, a, code, message, offset, hint);
}

/**
 * The slots a component's props type declares with `Slot<T>`, by name. Such a member is written in a
 * type literal, without `?` (every slot may be left unfilled); in a type the compiler cannot list, it
 * is an error.
 */
export function declaredSlots(cx: Compiler, template: P5Element, members: Member[] | null, text: string): Map<string, Member> {
  const out = new Map<string, Member>();
  if (!members) {
    if (SLOT_TYPE.test(text)) once(cx, template, 'data-sn-component', 'SN331', '`Slot<T>` is written in the props type literal, where the compiler sees the slot; here the props are a type it cannot list', text.search(SLOT_TYPE),
      'write the props as a type literal: `data-sn-props="{ rows: Row[]; cell: Slot<{ row: Row }> }"`');
    return out;
  }
  for (const m of members) {
    if (m.slot === undefined) {
      if (m.type && SLOT_TYPE.test(m.type)) once(cx, template, 'data-sn-component', 'SN331', `\`${m.name}\`: a slot is a member of type \`Slot<T>\` itself, not a type that contains one`, m.offset);
      continue;
    }
    if (m.optional) once(cx, template, 'data-sn-component', 'SN331', `the slot \`${m.name}\` is written with \`?\`; every slot may be left unfilled, and its placement shows its default`, m.offset, `\`${m.name}: Slot<…>\``);
    out.set(m.name, m);
  }
  return out;
}

/** The slots that pass data of the component a tag names (`Slot<T>` members), read from its file once; empty for anything else. */
/**
 * Why a fill of a tree placement is not expanded at build time with a constant tree around it, or null: it
 * forwards to a slot of an inner component (`<slot name="…" slot="…">`), or holds a component that declares
 * slots of its own (a new tree root in the fill). Those render in the browser.
 */
export function fillStays(cx: Compiler, F: { nodes: P5Node[]; use: Use; k: string }): string | null {
  // given to a component that passed it on to this root (a wrapper's `<slot name="k" slot="k">`): it was written
  // further out than the root's tag, and keeps its first caller's file
  const at = cx.origins.get(F.use.host)?.file;
  const from = F.nodes.find(isElement);
  // (a component's root, as the fill: where its tag was written)
  const written = from && (cx.useOf.get(from)?.host ?? from);
  if (at && written && cx.origins.get(written)?.file !== at) return `it is passed on to \`<${F.use.name}>\` by a component's \`<slot name="${F.k}" slot="${F.k}">\``;
  const walk = (ns: readonly P5Node[]): string | null => {
    for (const n of ns) {
      if (!isElement(n)) continue;
      if (n.tagName === 'slot' && attr(n, 'name') !== undefined) return `it passes the slot \`${attr(n, 'name')}\` on to an inner component`;
      const u = cx.useOf.get(n) ?? cx.hostUse.get(n);
      if (u && dataSlotsOf(cx, u.name).size) return `it holds \`<${u.name}>\`, a component with slots of its own`;
      const w = walk(n.childNodes) ?? (n.tagName === 'template' ? walk((n as P5Template).content.childNodes) : null);
      if (w) return w;
    }
    return null;
  };
  return walk(F.nodes);
}

export function dataSlotsOf(cx: Compiler, tag: string): Set<string> {
  const def = componentFile(cx, tag);
  if (!def || def.head) return new Set();
  if (!def.dataSlots) {
    def.dataSlots = new Set();
    try {
      const frag = parsedText(def.text);
      const t = frag.childNodes.find((c): c is P5Element => isElement(c) && c.tagName === 'template' && propsDecl(c) !== undefined);
      const text = t ? propsDecl(t)! : '';
      for (const m of typeMembers(text.trim() === '' ? '{}' : text) ?? []) if (m.slot !== undefined) def.dataSlots.add(m.name);
    } catch { /* reported where the component is expanded */ }
  }
  return def.dataSlots;
}

/** `data-sn-early="off"` on a component's tag: this use renders when the page module runs, not in the early script */
export function lateTag(cx: Compiler, host: P5Element): boolean {
  const v = attr(host, 'data-sn-early');
  if (v === undefined) return false;
  if (v.trim() !== 'off') { report(cx, host, 'data-sn-early', 'SN401', '`data-sn-early` takes `off`: this use renders when the page module runs, not in the early script', 0); return false; }
  return true;
}

/**
 * `sinter({ site })`: the page's canonical URL. A `<link rel="canonical">` the page writes (in the head
 * after its layout and head components) is `$canonical`, and must be absolute (SN323); without one, a page
 * whose URL is known gets one with `$canonical`, last in its head.
 */
export function canonical(cx: Compiler, doc: DefaultTreeAdapterMap['document']) {
  const u = cx.opts.urls!;
  const head = findHead(doc);
  const own = head?.childNodes.find((n): n is P5Element => isElement(n) && n.tagName === 'link' && (attr(n, 'rel') ?? '').toLowerCase().split(/\s+/).includes('canonical'));
  cx.page.urls = { ...u };
  if (own) {
    const href = attr(own, 'href') ?? '';
    if (/^https?:\/\//i.test(href)) cx.page.urls.canonical = href;
    else report(cx, own, 'href', 'SN323', `a canonical link is an absolute URL, and \`${href}\` is not: \`$canonical\` is what it names`, 0, `write \`${u.canonical ?? u.site + '/…'}\`, or leave the link out and the build writes it`);
    return;
  }
  if (!head) return;
  const esc = (v: string) => v.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);
  // a page whose path is a pattern: one file for every URL, so the early script writes it from the address
  if (u.canonical === null && cx.opts.canonicalLink === false) return;
  const link = parse5.parseFragment(u.canonical === null ? '<link rel="canonical" data-sn-attr="{ href: $canonical }">' : `<link rel="canonical" href="${esc(u.canonical)}">`).childNodes[0] as P5Element;
  if (u.canonical === null) cx.canonicalLink = link;
  link.parentNode = head;
  head.childNodes.push(link as never);
}

/**
 * After expansion: a `<slot>` left in the page is one that no component or fill encloses (SN331), and a
 * literal `id` in markup that renders more than once (a `data-sn-for` row, a fill of a slot placed more
 * than once) would be on the page more than once (SN532). A `<template>` that is not sinter's
 * (declarative shadow DOM, an island's own) is the browser's, and not looked into.
 */
export function strayAndRepeated(cx: Compiler, doc: P5Parent) {
  const walk = (n: P5Parent, repeated: string | null) => {
    for (const c of [...n.childNodes]) {
      if (!isElement(c)) continue;
      const rep = repeated ?? (cx.repeatedFills.has(c) ? 'a fill of a slot placed more than once' : null);
      if (c.tagName === 'slot') {
        report(cx, c, null, 'SN331', `this \`<slot>\` is not in a component or a fill, so nothing fills it`, 0,
          'a `<slot>` belongs in a component (`src/components/<name>.html`), or in a fill of a slot that passes data, where it places the children; remove it from the page');
        continue;
      }
      if (rep && attr(c, 'id') !== undefined) cx.repeatedIds.push({ el: c, why: rep });
      walk(c, rep);
      if (c.tagName === 'template') {
        if (!c.attrs.some((a) => a.name.startsWith('data-sn-'))) continue;
        walk((c as P5Template).content, rep ?? (attr(c, 'data-sn-for') !== undefined ? 'a `data-sn-for` row' : null));
      }
    }
  };
  walk(doc, null);
}

/**
 * After expansion, checks a keyboard or screen reader user would notice, each written place once (a component's
 * markup is reported where it is written, not per use): SN544, a click with no keyboard way to it (an element that
 * takes no focus, with no role or `tabindex`, holds no control a click inside could come from, is not `hidden` and is
 * not an element `run('id')` starts); SN545, a live
 * region that is the top of an `if`, `else` or `for` template, which appears with its text and so is not announced
 * (`role="alert"` is, and is left alone); SN546, an `<img>` with no `alt` (nor an `aria-label`, a role that hides it,
 * or `aria-hidden`). Warnings: the page works for a mouse.
 */
export function accessible(cx: Compiler, doc: P5Parent) {
  const seen = new Set<string>();
  const once = (el: P5Element, code: Code) => {
    const k = `${code}:${siteKey(cx, el) ?? ''}`;
    if (!siteKey(cx, el) || !seen.has(k)) { seen.add(k); return true; }
    return false;
  };
  const bound = (el: P5Element, name: string) => attr(el, name) !== undefined || new RegExp(`(?:^|[{,\\s'"])${name}['"]?\\s*:`).test(attr(el, 'data-sn-attr') ?? '');
  // takes the focus by itself, or is a control a click inside comes from
  const control = (el: P5Element) => {
    const t = el.tagName;
    if (t === 'a' || t === 'area') return bound(el, 'href') || attr(el, 'data-sn-href') !== undefined;
    return ['button', 'input', 'select', 'textarea', 'summary', 'label', 'option', 'details', 'iframe', 'audio', 'video'].includes(t)
      || bound(el, 'tabindex') || bound(el, 'contenteditable') || t.includes('-');
  };
  const holdsControl = (n: P5Parent): boolean => n.childNodes.some((c) => isElement(c)
    && (control(c) || holdsControl(c) || (c.tagName === 'template' && holdsControl((c as P5Template).content))));
  const ACTIONS = ['data-sn-get', 'data-sn-post', 'data-sn-put', 'data-sn-patch', 'data-sn-delete', 'data-sn-call'];
  const clicked = (el: P5Element) => attr(el, 'data-sn-on-click') !== undefined || (ACTIONS.some((a) => attr(el, a) !== undefined)
    && (attr(el, 'data-sn-trigger')?.trim() ?? (['form', 'input', 'select', 'textarea'].includes(el.tagName) ? 'submit' : 'click')) === 'click');
  const LIVE_ROLES = ['status', 'log', 'timer', 'marquee'];
  // an action a handler starts with `run('id')` (a key shortcut, a step after a load) need not be clicked
  const ran = new Set<string>();
  const scan = (n: P5Parent) => {
    for (const c of n.childNodes) if (isElement(c)) {
      for (const a of c.attrs) if (a.name.startsWith('data-sn-') || a.name === 'then' || a.name === 'catch') for (const m of a.value.matchAll(/\brun\(\s*['"`]([^'"`]+)['"`]/g)) ran.add(m[1]!);
      scan(c);
      if (c.tagName === 'template') scan((c as P5Template).content);
    }
  };
  scan(doc);
  const walk = (n: P5Parent, top: string | null) => {
    for (const c of n.childNodes) {
      if (!isElement(c)) continue;
      const t = c.tagName;
      if (t === 'head') continue;
      if (clicked(c) && attr(c, 'hidden') === undefined && !ran.has(attr(c, 'id') ?? '') && !control(c) && !['html', 'body', 'dialog', 'form'].includes(t) && !bound(c, 'role') && !holdsControl(c) && once(c, 'SN544')) {
        const what = attr(c, 'data-sn-on-click') !== undefined ? 'a `data-sn-on-click` handler' : 'an action started by a click';
        report(cx, c, null, 'SN544', `\`<${t}>\` has ${what}, but takes no focus: a keyboard or screen reader user cannot reach it`, 0,
          t === 'a' ? 'give the link an `href` (`data-sn-href`), or make it a `<button>`' : 'use a `<button>` (or a link, if it goes somewhere); else add `role="button"`, `tabindex="0"` and a key handler (`data-sn-on-keydown-enter`)');
      }
      const live = attr(c, 'aria-live')?.trim(), role = attr(c, 'role')?.trim();
      if (top && ((live && live !== 'off') || (role && LIVE_ROLES.includes(role))) && once(c, 'SN545')) {
        report(cx, c, null, 'SN545', `this live region (${live && live !== 'off' ? `\`aria-live="${live}"\`` : `\`role="${role}"\``}) is the top of a \`${top}\` template: it appears with its text, and screen readers announce only what changes in a region already on the page`, 0,
          `put the region around the template, always on the page: \`<div role="status"><template ${top}="…">…</template></div>\`; or use \`role="alert"\` for an error, which is announced as it appears`);
      }
      if (t === 'img' && !bound(c, 'alt') && !bound(c, 'aria-label') && !bound(c, 'aria-labelledby') && !['presentation', 'none'].includes(role ?? '') && attr(c, 'aria-hidden')?.trim() !== 'true' && once(c, 'SN546')) {
        report(cx, c, null, 'SN546', '`<img>` has no `alt`: a screen reader reads its file name instead', 0,
          'describe what it shows, `alt="…"` or `data-sn-attr="{ alt: item.caption }"`; an image that only decorates takes `alt=""`');
      }
      walk(c, null);
      if (t === 'template' && c.attrs.some((a) => a.name.startsWith('data-sn-'))) {
        const kind = ['data-sn-if', 'data-sn-else', 'data-sn-for'].find((a) => attr(c, a) !== undefined) ?? null;
        walk((c as P5Template).content, kind);
      }
    }
  };
  walk(doc, null);
}

/** The elements of a use's own markup that render as its root: the root, each branch's element; not a fill. */
export function rootMarked(cx: Compiler, u: Use): P5Element[] {
  if (u.head) return [];
  return (u.shape ? landingOf(u.shape) : [u.root]).filter((e) => !cx.slotOf.has(e) || cx.useOf.get(e) === u);
}

/** where an element's `id` was written: on the component tag that gave it (the outermost, when one passed it on), or on the element */
export function idSite(cx: Compiler, el: P5Element): P5Element {
  for (let t = cx.tagIds.get(el); t; t = cx.tagIds.get(t)) el = t;
  return el;
}

/**
 * The literal ids of the expanded page, each with the elements that can have it at the same time: the branches of
 * an if chain, a choice's candidates and a list's empty state beside its rows are alternatives (the most any one
 * of them has), everything else adds up. A `data-sn-for` row counts once (its rows are SN532's). A `<template>`
 * that is not sinter's is not looked into.
 */
export function coexistingIds(cx: Compiler, n: P5Parent): Map<string, P5Element[]> {
  const out = new Map<string, P5Element[]>();
  const add = (to: Map<string, P5Element[]>, from: Map<string, P5Element[]>) => { for (const [k, v] of from) to.set(k, [...(to.get(k) ?? []), ...v]); };
  const most = (alts: Array<Map<string, P5Element[]>>) => {
    const m = new Map<string, P5Element[]>();
    for (const a of alts) for (const [k, v] of a) if (v.length > (m.get(k)?.length ?? 0)) m.set(k, v);
    return m;
  };
  const one = (el: P5Element) => {
    const m = new Map<string, P5Element[]>();
    const id = attr(el, 'id');
    if (id !== undefined && id !== '') m.set(id, [el]);
    add(m, coexistingIds(cx, el));
    if (el.tagName === 'template' && el.attrs.some((a) => a.name.startsWith('data-sn-'))) add(m, coexistingIds(cx, (el as P5Template).content));
    return m;
  };
  const els = n.childNodes.filter(isElement);
  const isElse = (e: P5Element | undefined) => !!e && e.tagName === 'template' && attr(e, 'data-sn-else') !== undefined;
  for (let i = 0; i < els.length; i++) {
    const el = els[i]!;
    const group = cx.choices.get(el)?.group;
    const alts = [one(el)];
    // a choice's candidates (the clones of one `<sn-component use>`), then its else
    if (group) while (i + 1 < els.length && cx.choices.get(els[i + 1]!)?.group === group) alts.push(one(els[++i]!));
    // an if's else-ifs and else, a list's empty state, a choice's else
    if (group || (el.tagName === 'template' && (attr(el, 'data-sn-if') !== undefined || attr(el, 'data-sn-for') !== undefined))) {
      while (isElse(els[i + 1])) {
        alts.push(one(els[++i]!));
        if (attr(els[i]!, 'data-sn-if') === undefined) break;
      }
    }
    add(out, alts.length > 1 ? most(alts) : alts[0]!);
  }
  return out;
}

/**
 * A literal `id` on more than one element the page can show at once (SN209): from two places in the markup (two
 * components, a component and the page, two fills). One place rendered more than once is `componentIds`' or SN532's.
 */
export function duplicateIds(cx: Compiler, co: Map<string, P5Element[]>, reported: Set<string>) {
  const repeated = new Set(cx.repeatedIds.map(({ el }) => siteKey(cx, el)));
  const where = (e: P5Element) => {
    const line = e.sourceCodeLocation?.startLine;
    return `\`<${e.tagName}>\` at ${basename(cx.origins.get(e)?.file ?? cx.opts.file)}${line ? `:${line}` : ''}`;
  };
  for (const [id, all] of co) {
    const els = all.map((e) => idSite(cx, e));
    const sites = [...new Set(els.map((e) => siteKey(cx, e)))];
    if (sites.length < 2 || sites.some((s) => s === null || reported.has(s) || repeated.has(s))) continue;
    const first = els[0]!, el = els.find((e) => siteKey(cx, e) !== siteKey(cx, first))!;
    report(cx, el, 'id', 'SN209', `\`id="${id}"\` is also the id of ${where(first)}: the page would have that id ${els.length} times`, 0,
      'give each element its own id (and update the `for`, `aria-*` and `run()` references to it)');
    reported.add(siteKey(cx, el)!);
  }
}

/** A literal `id` in the markup of a component used more than once would be on the page more than once. */
export function componentIds(cx: Compiler, co: Map<string, P5Element[]>): Set<string> {
  const out = new Set<string>();
  for (const [name, list] of cx.uses) {
    if (list.length < 2 || list[0]!.head) continue;
    const u = list[0]!;
    const find = (n: P5Parent): P5Element | null => {
      for (const c of n.childNodes) {
        if (!isElement(c) || cx.slotOf.get(c)) continue;
        // (an id on the tag of an inner component, written in this markup, is this markup's too)
        if (attr(c, 'id') !== undefined && cx.origins.get(idSite(cx, c))?.file === u.file && idSite(cx, c) !== u.host) return c;
        const x = find(c) ?? (c.tagName === 'template' ? find((c as P5Template).content) : null);
        if (x) return x;
      }
      return null;
    };
    const found = attr(u.root, 'id') !== undefined && cx.origins.get(u.root)?.file === u.file && !cx.tagIds.has(u.root) ? u.root : find(u.root);
    // (uses in an if's branches, or a choice's candidates, are never on the page together)
    const site = found && siteKey(cx, idSite(cx, found));
    const times = found ? (co.get(attr(found, 'id')!) ?? []).filter((e) => e === found || (site !== null && siteKey(cx, idSite(cx, e)) === site)).length : 0;
    const el = times > 1 ? found : null;
    if (el) report(cx, el, 'id', 'SN209', `\`<${name}>\` is used ${list.length} times on this page, and its markup has \`id="${attr(el, 'id')}"\`: the page would have that id ${times} times`, 0,
      'compute the id from a prop: `data-sn-attr="{ id: \'edit-\' + item.id }"`, or use the component once');
    if (el && siteKey(cx, el)) out.add(siteKey(cx, el)!);
  }
  return out;
}

/** A plain element as a component root: not a template, a slot, sinter's own element or a component. */
export function plainRoot(e: P5Node | undefined, c: Compiler): boolean {
  return !!e && isElement(e) && e.tagName !== 'template' && e.tagName !== 'slot' && !e.tagName.startsWith('sn-') && !componentFile(c, e.tagName);
}
