// Where things are in the source: origins of parsed nodes, line and column of an attribute's value, and diagnostics
// reported there; and the page-level settings read off the markup that diagnostics refer to.
import { attr, isElement, findBody, type P5Template, type P5Element, type P5Parent, type P5Node } from './dom.js';
import * as parse5 from 'parse5';
import { didYouMean, severityOf, type Diagnostic, type Code } from './diagnostics.js';
import { parseExpression } from './parse.js';
import type * as acorn from 'acorn';
import type { Scope, ExprOptions } from './expr.js';
import { RESPONSE_PATH } from './apis.js';
import type { IR } from '../ir.js';
import type { Compiler, Origin, PageSpec } from './compile.js';
import { itemCursor } from './ir-pieces.js';
import { OWN_SCRIPTS } from './node-marks.js';
import { USER_EVENTS } from './markup-names.js';
import { expr, typeLast } from './walk.js';

export function tag(cx: Compiler, node: P5Node | P5Parent, origin: Origin) {
  cx.origins.set(node, origin);
  // a `<template data-sn-…>` inside `<svg>` or `<math>`: parse5 gives a foreign template its children and no
  // content; it gets a content fragment, as an HTML template has, and `anchors()` wraps its head template
  if ((node as P5Element).nodeName === 'template' && !(node as P5Template).content) {
    const el = node as P5Template, frag = parse5.defaultTreeAdapter.createDocumentFragment();
    if (el.attrs.some((a) => a.name === 'data-sn-for' || a.name === 'data-sn-if' || a.name === 'data-sn-else')) {
      for (const c of el.childNodes) { c.parentNode = frag as never; frag.childNodes.push(c as never); }
      el.childNodes = [];
    }
    el.content = frag;
  }
  if ('childNodes' in node) for (const c of node.childNodes) tag(cx, c, origin);
  if ((node as P5Element).nodeName === 'template') tag(cx, (node as P5Template).content, origin);
}

export function lineColOf(cx: Compiler, src: string, offset: number): { line: number; col: number } {
  let starts = cx.lineStarts.get(src);
  if (!starts) {
    starts = [0];
    for (let i = 0; i < src.length; i++) if (src[i] === '\n') starts.push(i + 1);
    cx.lineStarts.set(src, starts);
  }
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= offset) lo = mid; else hi = mid - 1;
  }
  return { line: lo + 1, col: offset - starts[lo]! + 1 };
}

/** Offset in the element's source file where the value of `attr` starts. */
export function valueOffset(cx: Compiler, el: P5Element, attr: string | null): number {
  const loc = el.sourceCodeLocation;
  if (!loc) return 0;
  if (!attr) return loc.startOffset;
  const a = loc.attrs?.[attr];
  if (!a) return loc.startOffset;
  const src = cx.origins.get(el)?.src ?? '';
  let i = a.startOffset + attr.length;
  while (i < a.endOffset && src[i] !== '=') i++;
  if (i >= a.endOffset) return a.startOffset;
  i++;
  while (i < a.endOffset && /\s/.test(src[i]!)) i++;
  if (src[i] === '"' || src[i] === "'") i++;
  return i;
}

/** `inExpr`: the offset points into an expression; otherwise offset 0 is about the whole attribute (or element) */
/**
 * `data-sn-call` / `call`: exactly one call of an actions module function, `name(args)` or
 * `ns.name(args)`. Compiles to two table entries: the arguments as one array expression, and a
 * runner that calls the imported function with them and the context.
 */
export function callExpr(cx: Compiler, el: P5Element, attrName: string, scope: Scope, deps?: Set<string>, magic?: string[]): { args: number; run: number; name: string } | null {
  const text = attr(el, attrName) ?? '';
  const shape = `\`${attrName}\` is one call of an action, e.g. \`pgp.decrypt(msg)\``;
  let ast: acorn.Expression;
  try {
    ast = parseExpression(text);
  } catch (e) {
    report(cx, el, attrName, 'SN401', `\`${attrName}\`: ${(e as Error).message.replace(/ \(\d+:\d+\)$/, '')}`, (e as { pos?: number }).pos ?? 0);
    return null;
  }
  if (ast.type !== 'CallExpression' || ast.optional || ast.end !== text.trimEnd().length) {
    report(cx, el, attrName, 'SN401', shape, 0);
    return null;
  }
  const acts = cx.opts.actions ?? { module: null, names: [], namespaces: {} };
  const callee = ast.callee;
  const all = [...acts.names, ...Object.entries(acts.namespaces).flatMap(([ns, m]) => m.members.map((x) => `${ns}.${x}`))];
  let name: string, local: string;
  if (callee.type === 'Identifier') {
    name = callee.name;
    local = `$a$${name}`;
    if (!acts.names.includes(name)) {
      report(cx, el, attrName, 'SN310', `\`${name}\` is not exported by the actions module.${didYouMean(name, all)}`, callee.start);
      return null;
    }
  } else if (callee.type === 'MemberExpression' && !callee.computed && callee.object.type === 'Identifier' && callee.property.type === 'Identifier') {
    name = `${callee.object.name}.${callee.property.name}`;
    local = `$a$${callee.object.name}$${callee.property.name}`;
    if (!acts.namespaces[callee.object.name]?.members.includes(callee.property.name)) {
      report(cx, el, attrName, 'SN310', `\`${name}\` is not exported by the actions module.${didYouMean(name, all)}`, callee.start);
      return null;
    }
  } else {
    report(cx, el, attrName, 'SN401', shape, callee.start);
    return null;
  }
  const open = text.indexOf('(', callee.end);
  const r = expr(cx, el, attrName, scope, { mode: 'value', ...(magic ? { magic } : {}) }, `[${text.slice(open + 1, ast.end - 1)}]`, open);
  if (cx.checking) typeLast(cx, { returns: { kind: 'call', name, args: true } });
  if (deps) for (const d of r.deps) deps.add(d);
  if (!r.ok) return null;
  cx.calls.add(name);
  // the runtime's part of action functions (call.ts)
  cx.features.add('call');
  return { args: cx.fn(r.code), run: cx.fn(`($a, $c) => ${local}(...$a, $c)`), name };
}

/**
 * `paginate="{ keyset: { before: $item.id }, size: 20 }"` (docs/pagination.md): how a list pages, as one object literal.
 * The mode is the key (`keyset` or `append` with the cursor, `numbered: true`); `size`; `model: $url.page` (numbered);
 * `jump: true` (keyset, by `params.offset`); `params`, `directions` and `more`, the server's names, over the API's
 * (`sinter({ apis: { main: { paginate } } })`). Parsed once per element; null after reporting what is wrong.
 */
export function pageSpec(cx: Compiler, el: P5Element): PageSpec | null {
  if (cx.pageSpecs.has(el)) return cx.pageSpecs.get(el)!;
  const spec = readPageSpec(cx, el);
  cx.pageSpecs.set(el, spec);
  return spec;
}

export function readPageSpec(cx: Compiler, el: P5Element): PageSpec | null {
  const text = attr(el, 'paginate');
  if (text == null) return null;
  const EXAMPLE = '`paginate="{ keyset: { before: $item.id }, size: 20 }"`, `{ numbered: true, size: 10 }` or `{ append: { before: $item.id }, size: 20 }`';
  const fail = (message: string, offset = 0) => { report(cx, el, 'paginate', 'SN401', message, offset); return null; };
  if (/^\s*(keyset|offset|append)\s*$/.test(text)) return fail(`\`paginate\` is one object literal now: ${legacyPaginate(cx, el) ?? EXAMPLE}`);
  let ast: acorn.Expression;
  try { ast = parseExpression(text); } catch (e) { return fail(`\`paginate\`: ${(e as Error).message.replace(/ \(\d+:\d+\)$/, '')}`, (e as { pos?: number }).pos ?? 0); }
  if (ast.type !== 'ObjectExpression' || ast.end !== text.trimEnd().length) return fail(`\`paginate\` is an object literal: ${EXAMPLE}`);
  const lead = text.length - text.trimStart().length;
  const spec: PageSpec = { mode: 'keyset', size: 0, cursor: null, model: null, jump: false, skip: false, params: {}, directions: null, more: null };
  let modes = 0;
  const seen = new Set<string>();
  const strings = (v: acorn.Node, keys: readonly string[], what: string): Record<string, string> | null => {
    const o = v as acorn.Expression;
    if (o.type !== 'ObjectExpression') return fail(`\`${what}\` is an object literal of strings`, o.start);
    const out: Record<string, string> = {};
    for (const q of o.properties) {
      if (q.type !== 'Property' || q.computed || q.kind !== 'init' || q.method || q.shorthand) return fail(`\`${what}\` is an object literal of strings`, q.start);
      const k = q.key.type === 'Identifier' ? q.key.name : q.key.type === 'Literal' ? String(q.key.value) : '';
      if (!keys.includes(k)) return fail(`\`${k}\` is not a key of \`${what}\`; it takes ${keys.map((x) => `\`${x}\``).join(', ')}.${didYouMean(k, keys)}`, q.key.start);
      if (q.value.type !== 'Literal' || typeof q.value.value !== 'string' || !q.value.value) return fail(`\`${what}.${k}\` is a non-empty string literal`, q.value.start);
      if (what === 'params' && !/^[\w.\-[\]]+$/.test(q.value.value)) return fail(`\`params.${k}\` is a query parameter name`, q.value.start);
      out[k] = q.value.value;
    }
    return out;
  };
  for (const p of ast.properties) {
    if (p.type !== 'Property' || p.computed || p.kind !== 'init' || p.method || p.shorthand) return fail(`\`paginate\` takes \`key: value\` entries: ${EXAMPLE}`, p.start);
    const key = p.key.type === 'Identifier' ? p.key.name : p.key.type === 'Literal' ? String(p.key.value) : '';
    if (seen.has(key)) return fail(`\`${key}\` is given twice in \`paginate\``, p.key.start);
    seen.add(key);
    const v = p.value as acorn.Expression;
    if (key === 'keyset' || key === 'append') {
      modes++;
      spec.mode = key;
      if (v.type !== 'ObjectExpression') return fail(`\`${key}\` is the cursor, an object literal read on the boundary item, \`$item\`: \`${key}: { before: $item.id }\``, v.start);
      spec.cursor = { text: text.slice(v.start, v.end), at: v.start };
    } else if (key === 'offset') {
      return fail('`offset: true` is renamed to `numbered: true` (pages by number; `numbered: \'offset\'` sends the items to skip): `{ numbered: true, size: 10 }`', p.key.start);
    } else if (key === 'numbered') {
      modes++;
      spec.mode = 'numbered';
      // `true`: the page number; `'offset'`: the items to skip (a server that skips by offset)
      if (v.type !== 'Literal' || (v.value !== true && v.value !== 'offset')) return fail('`numbered` takes `true` (sends the page number) or `\'offset\'` (sends the items to skip): `{ numbered: true, size: 10 }`', v.start);
      spec.skip = v.value === 'offset';
    } else if (key === 'size') {
      if (v.type !== 'Literal' || typeof v.value !== 'number' || !Number.isInteger(v.value) || v.value <= 0) return fail('`size` is the number of items per page, a positive whole number', v.start);
      spec.size = v.value;
    } else if (key === 'model') {
      const name = v.type === 'MemberExpression' && !v.computed && v.object.type === 'Identifier' && v.object.name === '$url' && v.property.type === 'Identifier' ? v.property.name : null;
      spec.model = { name, at: v.start };
    } else if (key === 'jump') {
      if (v.type !== 'Literal' || v.value !== true) return fail('`jump` takes `true`: page numbers on a keyset list, sent as `params.offset`', v.start);
      spec.jump = true;
    } else if (key === 'params') {
      const o = strings(v, ['size', 'page', 'offset', 'direction'], 'params');
      if (!o) return null;
      spec.params = o;
    } else if (key === 'directions') {
      const o = strings(v, ['first', 'prev', 'next', 'last'], 'directions');
      if (!o) return null;
      spec.directions = o;
    } else if (key === 'more') {
      if (v.type !== 'Literal' || typeof v.value !== 'string' || !RESPONSE_PATH.test(v.value)) return fail('`more` is the path in the response that says whether there are more items, a string literal: `more: \'has_more\'`', v.start);
      spec.more = v.value;
    } else {
      const KEYS = ['keyset', 'append', 'numbered', 'size', 'model', 'jump', 'params', 'directions', 'more'];
      return fail(`\`${key}\` is not a key of \`paginate\`; it takes ${KEYS.map((x) => `\`${x}\``).join(', ')}.${didYouMean(key, KEYS)}`, p.key.start);
    }
  }
  if (modes !== 1) return fail(`\`paginate\` names one mode, \`keyset\`, \`append\` (each with its cursor) or \`numbered: true\`: ${EXAMPLE}`, lead);
  if (!spec.size) return fail('`paginate` needs `size`, the number of items per page', lead);
  if (spec.model && spec.mode !== 'numbered') return fail(`\`model\` is for numbered lists, where every move has a page number when it is made; ${spec.mode === 'append' ? 'append lists load more by cursor' : 'keyset lists move by cursor, and their page number is often unknown'}`, spec.model.at);
  if (spec.jump && spec.mode !== 'keyset') return fail(`\`jump\` is for \`keyset\` lists; ${spec.mode === 'numbered' ? 'a numbered list jumps already' : 'append lists only load more'}`, lead);
  if (spec.directions && spec.mode === 'numbered') return fail('`directions` is for `keyset` and `append` lists; a numbered list sends page numbers', lead);
  // names this list never sends (an API's `params` may name them for its other lists)
  if (spec.params.page && spec.mode !== 'numbered') return fail('`params.page` is for numbered lists; a keyset or append list moves by its cursor', lead);
  if (spec.params.offset && !spec.skip && !spec.jump) return fail(`\`params.offset\` names a parameter this list does not send: only \`numbered: 'offset'\` and \`jump: true\` send the items to skip${spec.mode === 'numbered' ? `; write \`numbered: 'offset'\` to send them instead of the page number` : spec.mode === 'keyset' ? '; add `jump: true` for page numbers' : ''}`, lead);
  if (spec.params.direction && spec.mode === 'numbered') return fail('`params.direction` is for `keyset` and `append` lists; a numbered list sends page numbers', lead);
  return spec;
}

/** the old attributes (`paginate="keyset" size="20" cursor="{…}" …`) as the object that replaces them, or null */
export function legacyPaginate(cx: Compiler, el: P5Element): string | null {
  const mode = attr(el, 'paginate')?.trim();
  if (mode !== 'keyset' && mode !== 'offset' && mode !== 'append') return null;
  const parts: string[] = [];
  const cursor = attr(el, 'cursor')?.trim(), offset = attr(el, 'offset-param')?.trim();
  parts.push(mode === 'offset' ? (offset ? "numbered: 'offset'" : 'numbered: true') : `${mode}: ${cursor ? itemCursor(cursor) : '{ … }'}`);
  parts.push(`size: ${attr(el, 'page-size')?.trim() || '…'}`);
  const pm = attr(el, 'page-model')?.trim();
  if (pm) parts.push(`model: ${pm}`);
  if (mode === 'keyset' && offset) parts.push('jump: true');
  const params = [['size', 'size-param'], ['page', 'page-param'], ['offset', 'offset-param'], ['direction', 'direction-param']]
    .map(([k, a]) => [k, attr(el, a!)?.trim()] as const).filter(([k, v]) => v && !(k === 'offset' && v === 'offset')).map(([k, v]) => `${k}: '${v}'`);
  if (params.length) parts.push(`params: { ${params.join(', ')} }`);
  const dirs = attr(el, 'direction-values')?.trim();
  if (dirs) parts.push(`directions: ${dirs}`);
  return `\`paginate="{ ${parts.join(', ')} }"\``;
}

/**
 * What the page does as it loads besides reading data and rendering it, the first found, or null: what makes a page unsafe
 * to prerender (`prefetch: { html: { prerender: 'auto' } }`), since a prerendered page runs for a visitor who may never see
 * it. Reads are its GET resources (and `for` ones); streams wait until it is shown. Anything else counts: a resource that
 * loads with `call` or a POST or runs `then`, a handler of an event no user caused (`load`, `toggle`, `sn-error`, a
 * component's own events), a component script or another custom element, a lazy package loaded as it renders, a script
 * that is not data. The app's modules (config, early, helpers, actions) are the build's to check (`prerender-build.ts`).
 */
export function loadEffects(cx: Compiler, ir: IR, doc: P5Parent): string | null {
  // a page that needs a session sends a signed-out visitor on: prefetched, not prerendered (it would only redirect once shown)
  if (cx.signedIn) return '`data-sn-signed-in` (a signed-out visitor is sent to sign in)';
  for (const r of cx.resources) {
    if (r.call) return `resource \`${r.name}\` loads with \`call\``;
    if (r.body != null) return `resource \`${r.name}\` loads with \`method="POST"\``;
    if (r.then != null) return `resource \`${r.name}\` runs \`then\``;
  }
  for (const n of [...ir.roots, ...ir.templates.flatMap((t) => t.nodes)]) for (const b of n.b) {
    if (b.k === 'cmp') return 'a component with a script';
    if (b.k === 'imp') return 'lazy packages loaded as it renders (`data-sn-import`)';
    if (b.k === 'on' && !USER_EVENTS.has(b.n!)) return `a handler of \`${b.n}\`, which the page may fire as it loads`;
  }
  if (ir.lm?.length) return 'a helper that loads lazy packages';
  const DATA = /^(application\/(ld\+)?json|speculationrules|importmap)$/i;
  const known = (tag: string) => tag.startsWith('sn-') || !!cx.componentFiles.get(tag) || cx.uses.has(tag);
  let found: string | null = null;
  const visit = (p: P5Parent) => {
    for (const c of p.childNodes) {
      if (found || !isElement(c)) continue;
      if (c.tagName === 'script' && !OWN_SCRIPTS.has(c) && !DATA.test((attr(c, 'type') ?? '').trim())) found = attr(c, 'src') ? `a script (\`${attr(c, 'src')}\`)` : 'an inline script';
      else if (c.tagName.includes('-') && !known(c.tagName)) found = `a custom element (\`<${c.tagName}>\`)`;
      visit(c);
      const t = (c as P5Element & { content?: P5Parent }).content;
      if (t) visit(t);
    }
  };
  visit(doc);
  for (const tpl of cx.headTemplates.values()) visit(tpl.content);
  return found;
}

/**
 * SN540: with swaps on, a script in the body that a swap would not run (inline or classic: the module
 * of the next page is the only script a swap runs), on a page that does not opt out
 */
export function swapScripts(cx: Compiler, doc: P5Parent) {
  // what the browser runs: no type, a JavaScript MIME type (HTML's list) or `module`; any other is data (JSON, an
  // import map, Speculation Rules, `text/plain`, a template's text)
  const JS = /^((text|application)\/(x-)?(java|ecma)script|text\/(javascript1\.[0-5]|jscript|livescript)|module)?$/i;
  const visit = (n: P5Parent) => {
    for (const c of n.childNodes) {
      if (!isElement(c)) continue;
      if (c.tagName === 'script') {
        const type = (attr(c, 'type') ?? '').trim(), src = attr(c, 'src');
        if (!JS.test(type)) continue;
        if (src === undefined || !/^module$/i.test(type)) {
          report(cx, c, null, 'SN540', `${src === undefined ? 'an inline' : 'a classic'} script${src === undefined ? '' : ` (\`${src}\`)`} in the body does not run when a link swaps this page in (\`sinter({ swap: true })\`), only on a page load`, 0,
            'move what it does into the page\'s code (a component script or the actions module), load it as `<script type="module" src>` in the head, or take the page out with `<html data-sn-swap="off">`');
        }
        continue;
      }
      visit(c);
      const t = (c as P5Element & { content?: P5Parent }).content;
      if (t) visit(t);
    }
  };
  const body = findBody(doc);
  if (body) visit(body);
}

export function report(cx: Compiler, el: P5Element | null, attr: string | null, code: Code, message: string, offset: number, hint?: string, inExpr = false) {
  const origin = (el && cx.origins.get(el)) || { file: cx.opts.file, src: '', chain: [] };
  const base = el ? valueOffset(cx, el, attr) : 0;
  const { line, col } = el?.sourceCodeLocation ? lineColOf(cx, origin.src, base + offset) : { line: 1, col: 1 };
  let msg = message;
  if (origin.usedAt) msg += ` … used at ${origin.usedAt}`;
  else if (origin.chain.length) msg += ` (included from ${origin.chain.join(' ← ')})`;
  const d: Diagnostic = { severity: severityOf(code), code, message: msg, file: origin.file, line, col };
  if (hint) d.hint = hint;
  const loc = el?.sourceCodeLocation;
  if (loc && !inExpr && offset === 0) {
    const a = attr ? loc.attrs?.[attr] : null;
    // an element's tag name; a comment (SN105), the whole comment
    const [from, to] = a ? [a.startOffset, a.endOffset] : el!.tagName ? [loc.startOffset + 1, loc.startOffset + 1 + el!.tagName.length] : [loc.startOffset, loc.endOffset];
    const start = lineColOf(cx, origin.src, from);
    const end = lineColOf(cx, origin.src, to);
    d.span = { line: start.line, col: start.col, endLine: end.line, endCol: end.col };
  }
  cx.diagnostics.push(d);
}

export function reporter(cx: Compiler, el: P5Element, attr: string, shift = 0): ExprOptions['report'] {
  return (code, message, offset, hint) => report(cx, el, attr, code, message, offset + shift, hint, true);
}
