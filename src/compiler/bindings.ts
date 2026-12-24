// Bindings: attributes, links, images, models, actions and loops as the walk compiles them, and the API settings
// (early requests, sign-in, preloads) they depend on.
import { report, callExpr } from './positions.js';
import { attr, setAttr, type P5Element } from './dom.js';
import { devBinding, typeLast, expr, devAt, guarded, checkNames, locOf, newTemplate, recordExpr, checkExpr } from './walk.js';
import { entryValue, hrefPrefixes, localImages, literalPrefix, mentions } from './expr-queries.js';
import { analyze, elementPieces, type Scope, type ExprResult, type ExprOptions, type Read, type LoopEntry } from './expr.js';
import type { NodeDef, Binding, ActionDef, ApplyDef, UrlTemplate, EarlyIR, ResourceDef } from '../ir.js';
import { hrefCode, fixedRequest, preloads } from './url-code.js';
import { componentFile } from './component-files.js';
import { boxSizesCss, type Affine, type Layout } from './layout.js';
import { FLUID_WIDTHS, AUTO_FIT_HINT, AUTO_FIT_ROWS } from './images.js';
import { deref, properties, matchOperation, propertyNames, wrapperKey, responseEntities, namedAt, namedSchema, queryNames, type Method, type OpenApiMatch } from './openapi.js';
import type * as acorn from 'acorn';
import type { Node } from 'acorn';
import type { CheckFrame } from './check-unit.js';
import { apiOf, shapeTemplate, type ApiDef, type OperationShape } from './apis.js';
import { isFileSource } from './files.js';
import { didYouMean } from './diagnostics.js';
import type { Compiler, Use } from './compile.js';
import { usesEl, nestedSchema } from './ir-pieces.js';
import { SECRET_AUTOCOMPLETE, FORM_CONTROLS, DURATION, duration, type METHODS } from './markup-names.js';
import { useDepth } from './component-uses.js';
import { inPageLanguage } from './finish.js';
import { earlyOrigin } from './early-parts.js';
import { entered } from '../taps.js';
import { expand } from '../runtime/url.js';
import { touch } from './units.js';

/**
 * Whether a `<meta>`'s sinter attributes may stay: only `data-sn-attr`, on a meta with a literal
 * `name`, `property` or `itemprop` and no `http-equiv` or `charset` (its keys, `content` only, are
 * checked with the binding). False after reporting why not.
 */
export function metaBindable(cx: Compiler, el: P5Element, sn: Array<{ name: string }>): boolean {
  const other = sn.find((a) => a.name !== 'data-sn-attr');
  if (other) { report(cx, el, other.name, 'SN207', `\`<meta>\` takes only \`data-sn-attr="{ content: … }"\`; \`${other.name}\` cannot be on it`, 0); return false; }
  const risky = ['http-equiv', 'charset'].find((n) => attr(el, n) !== undefined);
  if (risky) { report(cx, el, 'data-sn-attr', 'SN207', `a \`<meta ${risky}>\` cannot carry bindings: a value from data could redirect the page or change its policy`, 0); return false; }
  if (!['name', 'property', 'itemprop'].some((n) => attr(el, n) !== undefined)) {
    report(cx, el, 'data-sn-attr', 'SN207', 'a bound `<meta>` names what it is with a literal `name`, `property` or `itemprop`: `<meta name="description" data-sn-attr="{ content: … }">`', 0);
    return false;
  }
  return true;
}

export function attrBinding(cx: Compiler, el: P5Element, node: NodeDef, scope: Scope) {
  const r = expr(cx, el, 'data-sn-attr', scope, { mode: 'value', object: 'literal-keys' });
  if (cx.checking) typeLast(cx, { returns: { kind: 'decl', name: 'Attrs' } });
  if (!r.entries) return;
  for (const e of r.entries) {
    const key = e.key.toLowerCase();
    if (el.tagName === 'meta' && key !== 'content') {
      report(cx, el, 'data-sn-attr', 'SN207', `a \`<meta>\` binds only \`content\`; \`${e.key}\` stays as written`, e.offset);
      continue;
    }
    if (key.startsWith('on')) {
      report(cx, el, 'data-sn-attr', 'SN207', `\`${e.key}\` cannot be bound with \`data-sn-attr\`; use \`data-sn-on-${key.slice(2)}\``, e.offset);
      continue;
    }
    if (key === 'style') { report(cx, el, 'data-sn-attr', 'SN207', '`style` cannot be bound with `data-sn-attr`; use `data-sn-style`', e.offset); continue; }
    if (key === 'srcdoc') { report(cx, el, 'data-sn-attr', 'SN207', '`srcdoc` cannot be bound', e.offset); continue; }
    if (key.startsWith('data-sn')) { report(cx, el, 'data-sn-attr', 'SN207', `\`${e.key}\` cannot be bound`, e.offset); continue; }
    // both would write the control's live state; the model's state is the one source
    if (attr(el, 'data-sn-model') != null && key === (/^(checkbox|radio)$/i.test(attr(el, 'type') ?? '') ? 'checked' : 'value')) {
      report(cx, el, 'data-sn-attr', 'SN102', `\`${key}\` is the control state \`data-sn-model\` writes; set it through the model's state, not \`data-sn-attr\``, e.offset);
      continue;
    }
    if ((key === 'id' || key === 'name') && !e.literal && !literalPrefix(entryValue(r, e))) {
      report(cx, el, 'data-sn-attr', 'SN503', `\`${key}\` bound from data can shadow globals other scripts read (DOM clobbering)`, e.offset);
    }
    if (!r.ok) continue;
    if (key === 'src' && el.tagName === 'img') {
      const files = localImages(entryValue(r, e));
      if (files) report(cx, el, 'data-sn-attr', 'SN513', `\`src\` is bound to ${files.length > 1 ? 'local images' : 'a local image'} (${files.map((f) => `\`${f}\``).join(', ')}), which ${files.length > 1 ? 'are' : 'is'} not optimized`, e.offset,
        `write each image as a static \`<img src>\` (optimized at build time) and choose with \`data-sn-if\` or \`data-sn-show\`: \`<img src="${files[0]}" data-sn-show="…">\``);
    }
    if (key === 'href' && attr(el, 'data-sn-href') !== undefined) {
      report(cx, el, 'data-sn-attr', 'SN102', '`href` is bound by `data-sn-href` on this element: bind it once', e.offset);
      continue;
    }
    if (key === 'href' && (el.tagName === 'a' || el.tagName === 'area')) { cx.hrefs.push({ el, prefixes: hrefPrefixes(entryValue(r, e)), literal: false }); cx.boundHrefs.add(el); }
    const remote = key === 'src' ? remoteImage(cx, el, e, r.entries.some((x) => x.key.toLowerCase() === 'srcset'), scope) : null;
    node.b.push(devBinding(cx, { k: 'attr', n: e.key, f: cx.fn(remote ? remote.src : e.code), d: e.deps, ...usesEl(r), s: selection(cx, scope, attr(el, 'data-sn-attr') ?? '', entryValue(r, e), r) }));
    if (remote) node.b.push(devBinding(cx, { k: 'attr', n: 'srcset', f: cx.fn(remote.srcset), d: e.deps, ...usesEl(r) }));
  }
}

/**
 * `data-sn-href`: a link's URL template, the grammar of an action's (`/profile/{a.author.username}`, each value
 * encoded, a query value that is null or `[]` leaves its parameter out), which may also start with `?` or `#`.
 * It is a bound `href` in every way (`data-sn-attr="{ href }"`): one binding, whose function fills the template
 * with `$href` (runtime/url.ts) from its interpolations' values, so a constant one is written into the HTML.
 */
export function hrefBinding(cx: Compiler, el: P5Element, node: NodeDef, scope: Scope, use?: Use) {
  const tag = use?.root.tagName ?? el.tagName;
  // (the tag of a component used inside itself or chosen by `<sn-component>`: its root is a shared definition's, read when it renders)
  if (tag !== 'a' && tag !== 'area' && !(!use && componentFile(cx, tag))) {
    report(cx, el, 'data-sn-href', 'SN102', `\`data-sn-href\` is a link's URL, on \`<a>\` or \`<area>\`; \`<${tag}>\` binds its URLs with \`data-sn-attr\``, 0);
    return;
  }
  const vals: ExprResult[] = [], deps = new Set<string>();
  const d0 = cx.diagnostics.length;
  const tpl = urlTemplate(cx, el, 'data-sn-href', scope, {}, deps, undefined, vals);
  if (cx.diagnostics.slice(d0).some((d) => d.severity === 'error') || vals.some((v) => !v.ok)) return;
  const lits = tpl.filter((p): p is string => typeof p === 'string');
  // what the build sees of where it goes: the literal start, the whole URL without values; the literal query names of a
  // query-only one, which replaces the whole query (SN519)
  // a page in a language: a start that names one of the site's pages is that page in the language (its values are
  // filled in the browser, after the build's links are rewritten)
  if (vals.length && typeof tpl[0] === 'string') tpl[0] = inPageLanguage(cx, tpl[0]);
  const first = typeof tpl[0] === 'string' ? tpl[0] : '';
  const query = first[0] === '?' ? [...lits.join('').split('#')[0]!.matchAll(/[?&]([^?&=#]+)=/g)].map((m) => m[1]!) : undefined;
  cx.hrefs.push({ el, prefixes: [{ s: first, whole: !vals.length }], literal: false, ...(query ? { query, src: attr(el, 'data-sn-href') } : {}) });
  cx.boundHrefs.add(el);
  const code = `($) => (${hrefCode(tpl, vals.map((v) => `(${v.inner})`))})`;
  const flags = usesEl({ usesEl: vals.some((v) => v.usesEl), usesIndex: vals.some((v) => v.usesIndex) } as ExprResult);
  node.b.push(devBinding(cx, { k: 'attr', n: 'href', f: cx.fn(code), d: [...deps].sort(), ...flags }));
}

/**
 * An `<img>` whose `src` is bound to data (not to constants or state alone), with a resizing
 * service configured: `src` and a `srcset` through it, with widths from the box the stylesheets
 * give the image, and its `sizes`, dimensions and loading attributes (docs/images.md, step 2).
 */
function remoteImage(cx: Compiler, el: P5Element, e: { code: string; deps: string[] }, srcset: boolean, scope: Scope): { src: string; srcset: string } | null {
  if (!cx.opts.remoteImages || el.tagName !== 'img' || srcset || attr(el, 'srcset') !== undefined || (el.parentNode as P5Element | null)?.tagName === 'picture') return null;
  // data: a resource (or what reads one), or a row of a list (rows never render early, so `$ri` is in scope)
  const data = scope.loops.length > 0 || e.deps.some((d) => !/^\$(s\d+|locale|now|url)(\.|$)/.test(d));
  if (!data || !e.code.startsWith('($) => (')) return null;
  const box = cx.layout?.box(el) ?? null;
  let widths: number[], at: number, r = 0, sizes: string;
  if (box && box !== 'fluid') {
    const w = Math.round(box.width);
    const small = w * (box.height ?? w) <= 300 * 300;
    widths = [w, 2 * w, ...(small ? [3 * w] : [])];
    at = w;
    if (box.height !== null && box.fit === 'cover' && cx.opts.remoteImages.cover) r = Math.round(box.height) / w;
    const scaled = scaledWidth(cx, cx.layout!, el, 'box');
    if (scaled && Math.abs(scaled.b) > 1e-6) {
      // a box in rem or em grows with the default font size: its 2x at a 24 px default too, and `sizes` in em
      const w24 = Math.round(2 * (scaled.a + 24 * scaled.b));
      if (!widths.includes(w24)) widths = [...widths, w24].sort((a, b) => a - b);
      sizes = boxSizesCss(scaled);
    } else sizes = `(max-width: ${w}px) 100vw, ${w}px`;
    if (attr(el, 'width') === undefined) setAttr(el, 'width', String(w));
    if (box.height !== null && attr(el, 'height') === undefined) setAttr(el, 'height', String(Math.round(box.height)));
  } else {
    // its width at every viewport width (layout.ts), else no wider than its containers allow: at most 3x of that
    const fluid = cx.layout?.fluidSizes(el) ?? null;
    if (!fluid && attr(el, 'sizes') === undefined && cx.layout?.autoFitRows) report(cx, el, 'data-sn-attr', 'SN514', AUTO_FIT_ROWS, 0, AUTO_FIT_HINT);
    const bound = fluid ? fluid.max : cx.layout?.maxWidth(el) ?? null;
    const ladder = cx.opts.images?.widths ?? FLUID_WIDTHS;
    widths = fluid?.constant ? [...new Set(fluid.constant.flatMap((w) => [w, 2 * w, 3 * w]))].sort((a, b) => a - b)
      : bound === null ? [...ladder] : [...ladder.filter((w) => w < 3 * bound * 0.9), 3 * bound];
    at = fluid?.constant ? Math.max(...fluid.constant) : bound === null ? 1280 : Math.min(1280, bound);
    const scaled = !fluid && bound !== null ? scaledWidth(cx, cx.layout!, el, 'bound') : null;
    sizes = `auto, ${fluid ? fluid.sizes : bound === null ? '100vw' : scaled && Math.abs(scaled.b) > 1e-6 ? boxSizesCss(scaled) : `(max-width: ${bound}px) 100vw, ${bound}px`}`;
  }
  if (attr(el, 'sizes') === undefined) setAttr(el, 'sizes', sizes);
  // rows load as they scroll in; an image outside a template may be the page's largest, so it is not deferred
  if (attr(el, 'loading') === undefined && (scope.loops.length || sizes.startsWith('auto'))) setAttr(el, 'loading', 'lazy');
  if (attr(el, 'decoding') === undefined) setAttr(el, 'decoding', 'async');
  cx.remoteUsed = true;
  for (const w of widths) cx.remoteWidths.add(w);
  const value = e.code.slice('($) => '.length);
  return { src: `($) => $ri.src(${value}, ${at}, ${r})`, srcset: `($) => $ri.set(${value}, ${JSON.stringify(widths)}, ${r})` };
}

/**
 * The fix SN530 suggests for an image without a height in a list's rows, the most specific the build can give: its
 * size from the API (fields next to the URL its `src` is bound to, in the resource's OpenAPI schema), the
 * attribute it lacks, or an `aspect-ratio` rule for it. Nothing at runtime: attributes and CSS.
 */
export function unsizedFix(cx: Compiler, u: { el: P5Element; src: string | null; v: string | null }, list: string): string {
  const el = u.el;
  const w = attr(el, 'width') !== undefined, h = attr(el, 'height') !== undefined;
  if (w !== h) return `give it \`${w ? 'height' : 'width'}\` too: with both, the browser keeps their ratio before the file loads (\`height: auto\` in its CSS keeps it fluid)`;
  // the API's own width and height, next to the URL
  const path = u.src?.split('.') ?? [];
  const info = u.v && path[0] === u.v && path.length >= 2 && /^[A-Za-z_$][\w$]*$/.test(list) ? cx.itemSchema.get(list) : undefined;
  if (info) {
    const doc = cx.opts.openapi![info.spec]!.doc;
    // a list's schema (an inline array response) stands for its items
    const items = (x: unknown) => { const d = deref(doc, x) as { type?: unknown; items?: unknown } | null; return d?.type === 'array' ? d.items : x; };
    let schema: unknown = items(info.schema);
    for (const seg of path.slice(1, -1)) schema = schema === undefined ? undefined : properties(doc, schema).get(seg);
    const props = schema === undefined ? new Map<string, unknown>() : properties(doc, schema);
    const num = (k: string) => { const t = (deref(doc, props.get(k)) as { type?: unknown } | null)?.type; return t === 'integer' || t === 'number' || (Array.isArray(t) && t.some((x) => x === 'integer' || x === 'number')); };
    const last = path[path.length - 1]!, cap = last.charAt(0).toUpperCase() + last.slice(1);
    const pair = [['width', 'height'], ['w', 'h'], [`${last}Width`, `${last}Height`], [`${last}_width`, `${last}_height`], ['imageWidth', 'imageHeight'], ['image_width', 'image_height'], [`width${cap}`, `height${cap}`]].find(([a, b]) => num(a!) && num(b!));
    if (pair) {
      const at = path.slice(0, -1).join('.');
      return `the API gives its size next to the URL: add \`width: ${at}.${pair[0]}, height: ${at}.${pair[1]}\` to its \`data-sn-attr\`, so the browser has its ratio before the file loads (\`height: auto\` in its CSS keeps it fluid)`;
    }
  }
  // an aspect-ratio rule, with a selector for it: its classes, or the closest class in its row
  const cls = (x: P5Element) => (attr(x, 'class') ?? '').trim().split(/\s+/).filter((c) => c && !/[{}$]/.test(c));
  let sel = cls(el).length ? `${el.tagName}.${cls(el)[0]}` : null;
  for (let up = el.parentNode as P5Element | null; !sel && up && 'attrs' in up && up.tagName !== 'template'; up = up.parentNode as P5Element | null) if (cls(up).length) sel = `.${cls(up)[0]} ${el.tagName}`;
  const video = el.tagName !== 'img';
  return `give it its images' ratio in the stylesheets: \`${sel ?? el.tagName} { width: 100%; aspect-ratio: ${video ? '16 / 9' : '4 / 3'};${video ? '' : ' object-fit: cover;'} }\` (with your ratio${video ? '' : '; `object-fit: cover` crops any image to it'}), or \`width\` and \`height\` attributes${u.src ? ', or bind both from the data in its `data-sn-attr`' : ''}`;
}

/** an image's box width (`box`) or fluid bound (`bound`) from the stylesheets at every default font size */
export function scaledWidth(cx: Compiler, layout: Layout, el: P5Element, what: 'box' | 'bound'): Affine | null {
  return layout.scalable((l) => {
    if (what === 'bound') return l.maxWidth(el);
    const b = l.box(el);
    return b && b !== 'fluid' ? b.width : null;
  });
}

export function objectBinding(cx: Compiler, el: P5Element, node: NodeDef, scope: Scope, k: 'class' | 'style' | 'prop') {
  const name = k === 'prop' ? 'data-sn-with' : `data-sn-${k}`;
  const r = expr(cx, el, name, scope, { mode: 'value', object: k === 'class' ? 'any-keys' : 'literal-keys' });
  // a custom element's properties, from the app's HTMLElementTagNameMap: each one given, with its type (so `undefined`
  // fits only one typed with it, under strictNullChecks)
  if (cx.checking && k === 'prop') {
    const given = [...new Set((r.entries ?? []).map((e) => JSON.stringify(e.key)))];
    typeLast(cx, { returns: { kind: 'decl', name: `Props<${JSON.stringify(el.tagName)}, ${given.join(' | ') || 'never'}>` } });
  }
  if (!r.entries) return;
  for (const e of r.entries) {
    let key = e.key;
    if (k === 'prop' && ['innerhtml', 'outerhtml', 'srcdoc', 'innertext', 'outertext'].includes(key.toLowerCase())) {
      report(cx, el, name, 'SN207', `\`${key}\` cannot be set with \`data-sn-with\``, e.offset);
      continue;
    }
    if (k === 'style' && !key.startsWith('--')) key = key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
    if (k === 'class' && attr(el, 'class') != null) node.cl = 1;
    if (r.ok) node.b.push(devBinding(cx, { k, n: key, f: cx.fn(e.code), d: e.deps, ...usesEl(r), s: selection(cx, scope, attr(el, name) ?? '', entryValue(r, e), r) }));
  }
}

/**
 * A value binding in a row whose value is `row side === outer side` (or `!==`): one side reads the
 * row (the innermost loop's item or index), the other does not and depends on something. The row
 * side is where the row's data is read; such bindings are re-evaluated on the rows concerned when
 * only the outer side changes (the selection pattern: `{active: row.id === selectedId}`).
 */
export function selection(cx: Compiler, scope: Scope, src: string, v: Node | null | undefined, whole: ExprResult): Binding['s'] {
  const n = scope.loops.length;
  if (!n || !v || whole.usesEl || v.type !== 'BinaryExpression') return undefined;
  const bin = v as import('acorn').BinaryExpression & Node;
  if (bin.operator !== '===' && bin.operator !== '!==') return undefined;
  // the innermost loop's names: its item and, after it, its index
  const names = new Set<string>();
  let k = n;
  while (k > 0 && scope.loops[k - 1]!.kind === 'index') names.add(scope.loops[--k]!.name);
  if (k > 0) names.add(scope.loops[k - 1]!.name);
  const [l, rt] = [bin.left as Node, bin.right as Node];
  const lm = mentions(l, names), rm = mentions(rt, names);
  if (lm === rm) return undefined;
  const [row, outer] = lm ? [l, rt] : [rt, l];
  const quiet: ExprOptions = { mode: 'value', report: () => {} };
  const ro = analyze(src.slice(row.start, row.end), scope, cx.page, quiet), oo = analyze(src.slice(outer.start, outer.end), scope, cx.page, quiet);
  if (!ro.ok || !oo.ok || oo.usesIndex || oo.usesEl || ro.usesEl) return undefined;
  const d = oo.deps.filter((x) => !ro.deps.includes(x));
  if (!d.length) return undefined;
  // the runtime's selection index (select.ts)
  cx.features.add('select');
  return { r: cx.fn(ro.code), o: cx.fn(oo.code), d, ...(bin.operator === '!==' ? { x: 1 as const } : {}) };
}

export function model(cx: Compiler, el: P5Element, node: NodeDef, scope: Scope, persist: string | undefined, debounced = false) {
  const tag = el.tagName;
  const type = (attr(el, 'type') ?? 'text').toLowerCase();
  let kind: string;
  if (tag === 'select') kind = attr(el, 'multiple') != null ? 'multi' : 'select';
  else if (tag === 'textarea') kind = 'text';
  else if (tag === 'input') {
    if (type === 'file') { report(cx, el, 'data-sn-model', 'SN104', '`data-sn-model` does not support `type="file"`; submit the form instead', 0); return; }
    kind = type === 'number' || type === 'range' ? 'number' : type === 'checkbox' ? 'checkbox' : type === 'radio' ? 'radio' : 'text';
  } else if (tag.includes('-')) kind = 'text';
  else { report(cx, el, 'data-sn-model', 'SN102', '`data-sn-model` must be on `<input>`, `<select>` or `<textarea>`', 0); return; }
  // controls other than text fields: the models module
  if (kind != 'text') cx.features.add('models');
  const url = attr(el, 'data-sn-model')!.trim().startsWith('$url');
  if (persist !== undefined && url) {
    report(cx, el, 'data-sn-persist', 'SN102', '`data-sn-persist` on a `$url` model: the URL already keeps this value', 0);
    persist = undefined;
  }
  if (persist !== undefined) {
    const ac = (attr(el, 'autocomplete') ?? '').toLowerCase().trim();
    if (type === 'password' || SECRET_AUTOCOMPLETE.test(ac)) {
      report(cx, el, 'data-sn-persist', 'SN207', '`data-sn-persist` is refused on password, one-time-code and payment fields', 0);
      persist = undefined;
    } else cx.features.add('persist');
  }
  const r = expr(cx, el, 'data-sn-model', scope, { mode: 'value' });
  if (!r.ok) return;
  if (r.resource) {
    report(cx, el, 'data-sn-model', 'SN205', `\`data-sn-model\` cannot write to resource \`${r.resource}\`; copy the item into state with structuredClone()`, 0);
    return;
  }
  if (!r.path || !((r.path[0]!.startsWith('$s') || r.path[0] === '$url') && r.path.length >= 2)) {
    report(cx, el, 'data-sn-model', 'SN203', '`data-sn-model` takes a state path or a URL parameter such as `q` or `$url.q`', 0);
    return;
  }
  let setter: number;
  if (r.path[0] === '$url') {
    // a `<select multiple>` or a checkbox with a `value` binds a list: decided here, at build time
    cx.urlBinds.push({ name: r.path[1]!, array: kind == 'multi' || (kind == 'checkbox' && attr(el, 'value') != null), report: (m) => report(cx, el, 'data-sn-model', 'SN210', m, 0) });
    // through the handler analysis: a path parameter or `$url.a.b` is refused as in a handler; typing
    // in a text field commits at each pause, a number field's burst of steps pushes once at its pause,
    // any other control pushes a history entry (location.ts: 2 typing, 3 burst, 4 push); a debounced model writes
    // after its own pause, so its write pushes, with no second pause
    const urlKind = debounced ? 4 : kind == 'text' ? 2 : kind == 'number' ? 3 : 4;
    const h = expr(cx, el, 'data-sn-model', scope, { mode: 'handler', magic: ['$event'], urlKind }, `${attr(el, 'data-sn-model')!} = $event`);
    // typing and a number field's steps wait for a pause: the typing module, only on pages with such a model
    if (urlKind == 2 || urlKind == 3) cx.features.add('typing');
    if (!h.ok) return;
    setter = cx.fn(`($, v) => (${h.code})(Object.assign(Object.create($), { $event: v }))`);
  } else setter = cx.fn(`($, v) => { ${r.code.slice('($) => ('.length, -1)} = v; }`);
  const b = devBinding(cx, { k: 'model', n: kind, f: cx.fn(r.code), a: setter, d: r.deps, w: [r.path.join('.')], ...usesEl(r) });
  // a model that binds a list writes one (a fresh array): its field holds an object
  if (kind === 'multi' || (kind === 'checkbox' && attr(el, 'value') !== undefined) || r.path.length > 2) (cx.page.objectFields ??= new Set()).add(r.path.slice(0, 2).join('.'));
  if (persist !== undefined) {
    b.p = persist;
    cx.persisted.add(r.path.slice(0, 2).join('.'));
  }
  node.b.push(b);
}

export function action(cx: Compiler, el: P5Element, node: NodeDef, scope: Scope, method: typeof METHODS[number] | 'call', get: (n: string) => string | undefined, inForm = false) {
  // `data-sn-when`: the action starts only where it holds, so what is evaluated as it starts (the call's arguments,
  // the URL, the body, the question, the optimistic change) is checked where it holds (`then` and `catch` run
  // later, over state that may have changed: not narrowed)
  const whenText = get('when');
  const when = whenText !== undefined ? expr(cx, el, 'data-sn-when', scope, { mode: 'value', cond: true, magic: ['$event'] }) : null;
  const outer = scope;
  if (whenText?.trim()) scope = guarded(cx, scope, `(${whenText})`);
  // arguments and body are taken when the trigger fires, so they see its event
  const call = method === 'call' ? callExpr(cx, el, 'data-sn-call', scope, undefined, ['$event']) : null;
  if (method === 'call' && get('body') !== undefined) report(cx, el, 'data-sn-body', 'SN102', '`data-sn-body` belongs to a method attribute; a call takes its arguments in `data-sn-call`', 0);
  const reads: Read[] = [];
  const url = method === 'call' ? [] : urlTemplate(cx, el, `data-sn-${method}`, scope, {}, undefined, reads);
  const urlPath = cx.lastPath;
  const tag = cx.hostUse.get(el)?.root.tagName ?? el.tagName;
  const isForm = tag === 'form';
  const trigger = get('trigger') ?? (isForm ? 'submit' : FORM_CONTROLS.has(tag) ? 'change' : 'click');
  if (!/^[a-z][a-z0-9-]*$/.test(trigger)) report(cx, el, 'data-sn-trigger', 'SN401', '`data-sn-trigger` takes a DOM event name', 0);
  const debounce = get('debounce') !== undefined ? duration(get('debounce')!, 'ms') ?? -1 : 0;
  if (debounce < 0) report(cx, el, 'data-sn-debounce', 'SN401', `\`data-sn-debounce\` takes ${DURATION}, or milliseconds (\`300\`)`, 0);
  let concurrency = (get('concurrency') ?? (isForm ? 'block' : 'queue')) as ActionDef['concurrency'];
  if (!['block', 'queue', 'latest'].includes(concurrency)) {
    report(cx, el, 'data-sn-concurrency', 'SN401', '`data-sn-concurrency` is `block`, `queue` or `latest`', 0);
    concurrency = 'queue';
  }
  const fnOf = (n: string, o: Omit<ExprOptions, 'report'>, type?: Parameters<typeof typeLast>[1], sc = scope) => {
    if (get(n) === undefined) return { f: null, w: [] as string[], r: null };
    const r = expr(cx, el, `data-sn-${n}`, sc, o);
    if (type) typeLast(cx, type);
    return { f: r.ok ? cx.fn(r.code) : null, w: r.writes, r };
  };
  // with OpenAPI specs: the body must fit the request schema, `$result` gets the response's type, and write-through knows the response's entities
  // `sinter({ apis })`: the operation of the API the path calls (SN326, SN327); else matched by URL against the specs
  const target = method !== 'call' && cx.opts.apis ? apiCheck(cx, el, `data-sn-${method}`, method as Method, urlPath) : null;
  const op = target ? target.match : method !== 'call' && !cx.opts.apis && cx.opts.openapi?.length ? matchOperation(cx.opts.openapi, url, method) : null;
  const typed = op && 'spec' in op ? op : null;
  const body = fnOf('body', { mode: 'value', magic: ['$event'] }, typed?.request != null ? { returns: { kind: 'openapi', spec: typed.spec, schema: typed.request } } : undefined);
  reads.push(...(body.r?.reads ?? []));
  if (body.r) encodedBody(cx, el, 'data-sn-body', body.r.ast);
  const optimistic = fnOf('optimistic', { mode: 'optimistic', magic: ['$event'] });
  if (optimistic.f !== null) cx.features.add('optimistic');
  // `then` and `catch` on a component's tag are the caller's handlers: their `emit()` is the caller's (`emitAt`)
  const tagUse = cx.hostUse.get(el);
  const onTag = tagUse && !tagUse.layout ? { onTag: useDepth(tagUse) } : {};
  const then = fnOf('then', { mode: 'handler', magic: ['$event', '$result'], ...onTag },
    typed?.body != null ? { resultType: { kind: 'openapi', spec: typed.spec, schema: typed.body } }
      : call ? { resultType: { kind: 'call', name: call.name } } : undefined, outer);
  const catch_ = fnOf('catch', { mode: 'handler', magic: ['$event', '$error'], ...onTag }, undefined, outer);
  const confirm = fnOf('confirm', { mode: 'value', magic: ['$event'] });
  const encoding = get('encoding');
  if (encoding !== undefined && encoding !== 'form') report(cx, el, 'data-sn-encoding', 'SN401', '`data-sn-encoding` takes `form`; a body is sent as JSON without the attribute', 0);
  if (encoding !== undefined && method === 'call') report(cx, el, 'data-sn-encoding', 'SN102', '`data-sn-encoding` belongs to a method attribute; a call sends its own requests', 0);
  const applyAttr = get('write-through');
  if (applyAttr !== undefined && applyAttr.trim() !== 'off') report(cx, el, 'data-sn-write-through', 'SN401', '`data-sn-write-through` takes `off`; write-through is on without the attribute', 0);
  if (applyAttr !== undefined && method === 'call') report(cx, el, 'data-sn-write-through', 'SN102', '`data-sn-write-through` belongs to a method attribute (`data-sn-post`, `-put`, `-patch`, `-delete`): a call has no write-through', 0);
  const retryAttr = get('retry')?.trim();
  if (retryAttr === '') report(cx, el, 'data-sn-retry', 'SN401', '`data-sn-retry` takes the name of a retry policy from `configure({ retry })`, e.g. `data-sn-retry="drafts"`', 0);
  const ap = method !== 'call' && applyAttr === undefined ? applyDef(cx, reads, typed) : null;
  if (ap) {
    cx.features.add('write-through');
    if (then.r?.ast) redundantWrites(cx, el, then.r, ap, url, method, typed?.path ?? null);
  }
  // server validation errors shown on the fields (fields.ts): forms that send a mutation and leave errors to sinter
  // (a form's own action, or a control's inside one, as the editor's Publish button in RealWorld)
  if ((isForm || (inForm && (tag === 'button' || FORM_CONTROLS.has(tag)))) && method !== 'call' && get('catch') === undefined) cx.features.add('fields');
  // a form's own fields as the body, or form encoding: the form module (form.ts)
  if ((isForm && body.f === null && method !== 'call' && method !== 'delete') || (encoding === 'form' && method !== 'call')) cx.features.add('form');
  // only what differs from the defaults: an attribute the page does not write costs no bytes
  // (the event is the `on` binding's; the runtime reads absent fields as null, 0, false, [])
  const w = [...new Set([...then.w, ...catch_.w])].sort();
  const def: ActionDef = {
    method: method.toUpperCase() as ActionDef['method'], url, concurrency,
    ...(body.f !== null ? { body: body.f } : {}),
    ...(debounce ? (cx.features.add('debounce'), { debounce }) : {}),
    ...(optimistic.f !== null ? { optimistic: optimistic.f } : {}),
    ...(then.f !== null ? { then: then.f } : {}),
    ...(catch_.f !== null ? { catch: catch_.f } : {}),
    ...(w.length ? { w } : {}),
    ...(isForm ? { form: true } : {}),
    ...(call ? { call: { args: call.args, run: call.run } } : {}),
    ...(confirm.f !== null ? (cx.features.add('confirm'), { confirm: confirm.f }) : {}),
    ...(encoding === 'form' ? { enc: 'form' as const } : {}),
    ...(ap ? { ap } : {}),
    ...(retryAttr ? { retry: retryAttr } : {}),
    ...(when?.ok ? { when: cx.fn(when.code) } : {}),
  };
  devAt(cx, def, [def.then, def.catch]);
  // an element with an id, or bound attributes (an id among them): the core keeps the same-id hand-over (TWIN)
  if (attr(el, 'id') != null || attr(el, 'data-sn-attr') != null) cx.twin = true;
  cx.actions.push(def);
  node.b.push(devBinding(cx, { k: 'on', n: trigger, x: cx.actions.length - 1 }));
  waits(cx, el, trigger);
  taken(cx, el, trigger);
}

const isSubmit = (el: P5Element) => (el.tagName === 'button' ? !/^(button|reset)$/i.test(attr(el, 'type') ?? '') : el.tagName === 'input' && /^(submit|image)$/i.test(attr(el, 'type') ?? ''));
/**
 * builds with a head script (src/taps.ts): `data-sn-held` on what must not happen before its handler ran, which may prevent
 * it: a form sent, a link followed, a submit button's click. (A link the browser opens elsewhere or downloads does not wait.)
 * And a field's Enter, which would send its form, where its own handler takes it. Its value is the event that waits.
 */
export function waits(cx: Compiler, el: P5Element, event: string, filter?: { q: string; m?: number }) {
  if (!cx.opts.observe || cx.opts.dev) return;
  const root = cx.hostUse.get(el)?.root ?? el, has = (n: string) => [el, root].some((e) => attr(e, n) !== undefined);
  const link = root.tagName === 'a' && !has('download') && !has('target') && (has('href') || has('data-sn-href') || has('data-sn-attr'));
  // a button in no form sends none (in a template or a component's file, which may be used in one, it is marked)
  let top: P5Element | null | undefined = el;
  while (top?.parentNode && top.tagName !== 'form') top = top.parentNode as P5Element;
  const sends = isSubmit(root) && (has('form') || (top as { nodeName?: string } | undefined)?.nodeName !== '#document');
  if (event === 'submit' ? root.tagName === 'form' : event === 'click' && (link || sends)) setAttr(root, 'data-sn-held', event);
  // (Enter on a button of an `<input>` is a click)
  else if (entered(root.tagName, { n: event, ...filter }) && !/^(button|submit|reset|image|file|color)$/i.test(attr(root, 'type') ?? '')) setAttr(root, 'data-sn-held', event);
}
/** a handler that prevents its event's default whatever happens before it: `$event.preventDefault()` as a statement of its own */
export const prevents = (r: ExprResult) => ((r.ast as unknown as acorn.Program | null)?.body ?? []).some((st) => {
  const c = st.type === 'ExpressionStatement' && st.expression.type === 'CallExpression' ? st.expression.callee : null;
  return c?.type === 'MemberExpression' && c.object.type === 'Identifier' && c.object.name === '$event' && c.property.type === 'Identifier' && c.property.name === 'preventDefault';
});
/**
 * The page sends what this event would have the browser send: a form (`submit`), or a submit button in one (`click`).
 * Until the page's script runs, or where it never does, the browser submits the form itself: by default as a GET, with
 * its fields, a password too, in the URL. `method="post"` (`formmethod` on a button) is written into the HTML, so they
 * are in the request's body there. Left as written: a form or button that says where or how it is sent.
 */
export function taken(cx: Compiler, el: P5Element, event: string) {
  const root = cx.hostUse.get(el)?.root ?? el, own = (e: P5Element, names: string[]) => names.some((n) => attr(e, n) !== undefined || new RegExp(`\\b${n}\\b`, 'i').test(attr(e, 'data-sn-attr') ?? ''));
  if (event === 'submit' && root.tagName === 'form') {
    if (![el, root].some((e) => own(e, ['method', 'action']))) setAttr(root, 'method', 'post');
  } else if (event === 'click' && isSubmit(root) && ![el, root].some((e) => own(e, ['formmethod', 'formaction', 'form']))) {
    let f = el.parentNode as P5Element | null | undefined;
    while (f && f.tagName !== 'form') f = f.parentNode as P5Element | null;
    if (f && !own(f, ['method', 'action'])) setAttr(root, 'formmethod', 'post');
  }
}

/**
 * Write-through: what a mutation is about (the resources, rows and nested entities its URL and body
 * read) and what its response holds (objects of named schemas). Null when there is nothing to apply.
 */
function applyDef(cx: Compiler, reads: Read[], typed: { spec: number; body: unknown; request: unknown } | null): ApplyDef | null {
  const tg: ApplyDef['tg'] = [];
  const apBox: { ap: ApplyDef | null } = { ap: null };
  const apRef = () => apBox.ap!;
  const ap0 = apRef;
  const seen = new Set<string>();
  const add = (t: ApplyDef['tg'][number]) => { const k = `${t.r}\0${t.v ?? ''}\0${(t.p ?? []).join('.')}`; if (!seen.has(k)) { seen.add(k); tg.push(t); } };
  // rows with a source of their own: nested (`comments>replies`) at once, references once the page is compiled
  const direct: Read[] = [];
  for (const rd of reads) {
    if (!rd.src) { direct.push(rd); continue; }
    for (const x of rd.src) {
      if (x.startsWith('@')) { cx.pendingTargets.push({ ap: ap0, rd, ref: x }); continue; }
      direct.push({ ...rd, resource: x });
    }
  }
  for (const rd0 of direct) {
    const [base, fields] = rd0.resource.split('>') as [string, string | undefined];
    const rd = { ...rd0, resource: base };
    const n = fields ? fields.split(',') : null;
    const info0 = cx.itemSchema.get(base), doc = info0 ? cx.opts.openapi![info0.spec]!.doc : null;
    // a nested item's schema: the item schema of its list, under the row's
    const info = info0 && n ? (() => { const s = nestedSchema(doc, info0.schema, n); return s ? { ...info0, schema: s } : null; })() : info0;
    if (n) {
      const root = info ? namedSchema(doc, info.schema) : null;
      add({ r: base, ...(rd.row ? { v: rd.row } : {}), n, ...(root ? { s: root.name } : {}) });
      for (let i = 1; info && i < rd.path.length; i++) {
        const s = namedAt(doc, info.schema, rd.path.slice(0, i));
        if (s) add({ r: base, ...(rd.row ? { v: rd.row } : {}), n, p: rd.path.slice(0, i), s });
      }
      cx.features.add('nested');
      continue;
    }
    const root = info ? namedSchema(doc, info.schema) : null;
    add({ r: rd.resource, ...(rd.row ? { v: rd.row } : {}), ...(root ? { s: root.name } : {}) });
    // the named entities along the path: `article.author.username` is also about `article.author`, a Profile
    for (let i = 1; info && i < rd.path.length; i++) {
      const s = namedAt(doc, info.schema, rd.path.slice(0, i));
      if (s) add({ r: rd.resource, ...(rd.row ? { v: rd.row } : {}), p: rd.path.slice(0, i), s });
    }
  }
  if (!tg.length && !typed && !cx.pendingTargets.some((x) => x.ap === ap0)) return null;
  const ap: ApplyDef = { tg };
  apBox.ap = ap;
  if (typed) {
    const doc = cx.opts.openapi![typed.spec]!.doc;
    ap.t = 1;
    const rs = responseEntities(doc, typed.body);
    if (rs.length) ap.rs = rs;
    const rq = typed.request != null ? wrapperKey(doc, typed.request) : null;
    if (rq) ap.rq = rq;
    // the entity the body describes: the most specific target whose schema has every field the body may carry
    if (typed.request != null) {
      const fields = propertyNames(doc, rq ? properties(doc, typed.request).get(rq) : typed.request);
      const u = tg.map((t, i) => [t, i] as const).filter(([t]) => t.s && fields.length && fields.every((f) => propertyNames(doc, schemaNamed(cx, doc, t.s!)).includes(f)))
        .sort((a, b) => (b[0].p?.length ?? 0) - (a[0].p?.length ?? 0))[0];
      if (u) ap.u = u[1];
    }
  }
  return ap;
}

/** The component schema with that name. */
function schemaNamed(cx: Compiler, doc: unknown, name: string): unknown {
  return { $ref: `#/components/schemas/${name.replace(/~/g, '~0').replace(/\//g, '~1')}` };
}

/**
 * `SN510`: a `then` write that write-through makes: `merge(item, $result.p)` (an item of `x`)/`upsert(x, $result.p)`
 * where the response's `p` is an object of `x`'s schema (an upsert also needs the action's URL to be the
 * list's URL, judged by the literal parts), and `remove(row)` on a DELETE of that row's URL.
 */
function redundantWrites(cx: Compiler, el: P5Element, then: ExprResult, ap: ApplyDef, url: UrlTemplate, method: string, opPath: string | null) {
  const lits = (t: UrlTemplate) => t.filter((x): x is string => typeof x === 'string');
  const src = (name: string) => cx.resources.find((r) => r.name === name)?.src ?? null;
  const sameUrl = (name: string) => { const s = src(name); return !!s && lits(s).join('\0') === lits(url).join('\0'); };
  const rowUrl = (name: string) => { const s = src(name); if (!s) return false; const a = lits(url), b = lits(s); return a.length === b.length && a.slice(0, -1).join('\0') === b.slice(0, -1).join('\0') && a[a.length - 1] === b[b.length - 1] + '/'; };
  const fix = 'remove this write, or add `data-sn-write-through="off"` to keep it';
  const op = opPath ? `the response of \`${method.toUpperCase()} ${opPath}\`` : 'the response';
  const visit = (n: acorn.AnyNode) => {
    const fn = n.type === 'CallExpression' && n.callee.type === 'Identifier' ? n.callee.name : null;
    // upsert names its resource; patch and remove take the item, whose one source is the resource
    const item = fn === 'merge' || fn === 'remove' ? then.itemCalls?.find((c) => c.start === n.start)?.src : null;
    const name = fn === 'upsert' && n.type === 'CallExpression' && n.arguments[0]?.type === 'Identifier' && cx.page.resources.has(n.arguments[0].name) ? n.arguments[0].name
      : item?.length === 1 && !item[0]!.startsWith('@') ? item[0]! : null;
    if (n.type === 'CallExpression' && fn && name) {
      const r = cx.resources.find((x) => x.name === name);
      const first = n.arguments[0]!, value = n.arguments[fn === 'remove' ? 0 : 1];
      const itemText = (then.ast && 'start' in first) ? (attr(el, 'data-sn-then') ?? '').slice((first as acorn.Node).start, (first as acorn.Node).end) : '…';
      const resultPath = value && value.type === 'MemberExpression' && !value.computed && value.object.type === 'Identifier' && value.object.name === '$result' && value.property.type === 'Identifier' ? value.property.name
        : value && value.type === 'Identifier' && value.name === '$result' ? '' : null;
      const entry = resultPath != null ? ap.rs?.find((e) => e.p === resultPath && !e.a) : undefined;
      if (r && entry && r.sch === entry.s && fn === 'merge' && (r.key || ap.tg.some((t) => t.r === name && t.s === entry.s))) {
        report(cx, el, 'data-sn-then', 'SN510', `\`merge(${itemText}, $result${resultPath ? '.' + resultPath : ''})\` is what write-through does: ${op} is \`${entry.s}\`, which \`${name}\` holds; ${fix}`, n.start);
      } else if (r && entry && r.sch === entry.s && fn === 'upsert' && r.key && sameUrl(name)) {
        report(cx, el, 'data-sn-then', 'SN510', `\`upsert(${name}, $result${resultPath ? '.' + resultPath : ''})\` is what write-through does: a POST to \`${name}\`'s URL inserts ${op}'s \`${entry.s}\`; ${fix}`, n.start);
      } else if (r && fn === 'remove' && method === 'delete' && value?.type === 'Identifier' && ap.tg.some((t) => t.r === name && t.v === (value as acorn.Identifier).name && !t.p) && rowUrl(name)) {
        report(cx, el, 'data-sn-then', 'SN510', `\`remove(${(value as acorn.Identifier).name})\` is what write-through does: a DELETE of a row's URL removes the row; ${fix}`, n.start);
      }
    }
    for (const k of Object.keys(n)) {
      const v = (n as unknown as Record<string, unknown>)[k];
      if (Array.isArray(v)) { for (const c of v) if (c && typeof c === 'object' && 'type' in c) visit(c as acorn.AnyNode); }
      else if (v && typeof v === 'object' && 'type' in v && k !== 'loc') visit(v as acorn.AnyNode);
    }
  };
  visit(then.ast as acorn.AnyNode);
}

export function forTemplate(cx: Compiler, el: P5Element, node: NodeDef, scope: Scope, value: string, keySrc: string | undefined): { tid: number; scope: Scope } | null {
  const m = /^\s*(?:\(\s*([A-Za-z_][\w]*)\s*,\s*([A-Za-z_][\w]*)\s*\)|([A-Za-z_][\w]*))\s+in\s+/.exec(value);
  if (!m) {
    report(cx, el, 'data-sn-for', 'SN401', '`data-sn-for` takes `item in list` or `(item, i) in list`', 0);
    // for editor completion: an empty list at the value's end, in the template's scope (the lists it could repeat over)
    if (cx.checking) checkExpr(cx, recordExpr(cx, el, 'data-sn-for', scope, { mode: 'value' }, '', value.length)).broken = true;
    return null;
  }
  const item = (m[1] ?? m[3])!;
  const index = m[2] ?? null;
  const list = expr(cx, el, 'data-sn-for', scope, { mode: 'value' }, value.slice(m[0].length), m[0].length);
  const listExpr = cx.lastExpr;
  const tid = newTemplate(cx);
  cx.templateAt.set(tid, { el, attr: 'data-sn-for', shift: 0 });
  const t = cx.templates[tid]!;
  const ii = `$i${tid}`;
  t.item = item;
  t.index = index;
  t.ii = ii;
  // a list computed from others (`xs.slice()`, `visible(tasks, q)`): its rows' reads of the item have no path, so a
  // change to an item in place reaches the list only, and the rows it keeps render again
  if (!list.path) t.dv = 1;
  const resInfo = list.resource ? cx.page.resources.get(list.resource) : undefined;
  const alias = list.path && list.path[0]!.startsWith('$s') ? [...list.path, `{${ii}}`] : null;
  // in a component, the runtime names are the template's own, so a prop read in a row cannot resolve to a row of the component's
  // (only where a loop around it has the name: a row's functions stay the same across uses and pages)
  const taken = scope.component?.runtime, clash = (n: string) => taken === 'all' || !!taken?.has(n) || scope.loops.some((l) => (l.rt ?? l.name) === n);
  const rt = (n: string) => (scope.component && clash(n) ? { rt: `${n}$${tid}` } : {});
  // (an item of a list that is no state path: what an element of the list's value may hold)
  const loops: LoopEntry[] = [...scope.loops, { name: item, kind: 'item', alias, resource: list.resource, ...(list.resources ? { resources: list.resources } : {}), ...rt(item), src: list.listOf ?? null, ...(!alias && list.pieces ? { pieces: elementPieces(list.pieces) } : {}) }];
  if (index) loops.push({ name: index, kind: 'index', alias: null, resource: null, of: alias, ...rt(index) });
  if (scope.component && clash(item)) t.item = `${item}$${tid}`;
  if (scope.component && index && clash(index)) t.index = `${index}$${tid}`;
  if (cx.checking) {
    for (const l of loops.slice(scope.loops.length)) cx.frameOf.set(l, cx.checkFrames.length);
    const itemAt = value.indexOf(item, value.indexOf('(') >= 0 && value.indexOf('(') < m[0].length ? value.indexOf('(') : 0);
    const frame: CheckFrame = { kind: 'loop', item, index, init: listExpr, loc: locOf(cx, el, 'data-sn-for', itemAt) };
    if (index) frame.indexLoc = locOf(cx, el, 'data-sn-for', value.indexOf(index, itemAt + item.length));
    cx.checkFrames.push(frame);
  }
  checkNames(cx, el, 'data-sn-for', scope, index ? [item, index] : [item]);
  const inner: Scope = { ...scope, loops };
  t.key = null;
  t.keyFields = null;
  if (keySrc !== undefined) {
    const k = expr(cx, el, 'data-sn-key', inner, { mode: 'value' });
    if (k.ok) t.key = cx.fn(k.code);
  } else if (resInfo?.key) {
    t.keyFields = resInfo.key;
  } else {
    // a choice between resources (`f ? feed : articles`, through lets, `filter`/`toSorted` and a helper given
    // one): their key, when every candidate has the same. Primitives key by value at run time (`keysOf`)
    const names = list.listOf;
    const keys = names?.length && names.every((n) => /^[\w$]+$/.test(n)) ? names.map((n) => cx.page.resources.get(n)?.key) : null;
    if (keys?.every((k) => k && k.join('\0') === keys[0]!.join('\0'))) t.keyFields = keys[0]!;
  }
  // a plain list path changes the rows only through its structure or replaced elements (`#`), not element fields
  const deps = alias && list.deps.length == 1 && list.deps[0] == list.path!.join('.') ? [list.deps[0] + '.#'] : list.deps;
  if (list.usesEl) report(cx, el, 'data-sn-for', 'SN213', '`$el` in a `data-sn-for`: the list is marked by comments in the page, so there is no element to read', 0, 'read the element in a binding inside a row');
  node.b.push(devBinding(cx, { k: 'for', f: cx.fn(list.code), d: deps, x: tid, ...usesEl(list) }));
  return { tid, scope: inner };
}

/**
 * `link`: the template is a link's (`data-sn-href`): no API's, it may also start with `?` or `#` (this page's URL), and its
 * numbers index `link`, where each interpolation's result is put (no function is made for it).
 */
export function urlTemplate(cx: Compiler, el: P5Element, attrName: string, scope: Scope, exprOpts: Partial<ExprOptions> = {}, deps?: Set<string>, reads?: Read[], link?: ExprResult[]): UrlTemplate {
  const value = attr(el, attrName) ?? '';
  const parts: UrlTemplate = [];
  // `file:` reads a file at build time: a resource's source, never a request
  if (!link && isFileSource(value)) {
    report(cx, el, attrName, 'SN332', `\`file:\` is a source for \`<sn-resource src>\`: a file of the project, read at build time. ${el.tagName === 'sn-sync' ? 'A stream' : 'An action'} sends a request; give it a URL`, value.indexOf('file:'));
    return [''];
  }
  // `sinter({ apis })`: `[api:]/path`, relative to the API's base
  const apis = link ? undefined : cx.opts.apis;
  let api: ApiDef | null = null, i = 0;
  if (apis) {
    if (/^https?:\/\//i.test(value)) {
      const own = apis.list.filter((a) => a.base && value.toLowerCase().startsWith(a.base.toLowerCase()) && /^([/?#]|$)/.test(value.slice(a.base.length)))
        .sort((a, b) => b.base.length - a.base.length)[0];
      const rel = own ? `${own.name === apis.defaultApi ? '' : own.name + ':'}${value.slice(own.base.length) || '/'}` : null;
      report(cx, el, attrName, 'SN328', `\`${value.replace(/\{[\s\S]*$/, '…')}\` names ${own ? `the origin of the API \`${own.name}\`` : 'an origin'}: ${rel ? `write \`${rel}\`` : 'with `sinter({ apis })`, a page writes paths relative to an API'}`, 0,
        rel ? 'the origin and path prefix are the API\'s `base`' : 'add an API with this origin as its `base` to `sinter({ apis })`');
    } else {
      const r = apiOf(apis, value);
      if ('error' in r) report(cx, el, attrName, 'SN326', r.error, 0);
      else api = r.api;
      i = r.prefix;
    }
  }
  let lit = '';
  while (i < value.length) {
    const c = value[i]!;
    if (c !== '{') { lit += c; i++; continue; }
    // find the matching brace, skipping strings
    let depth = 0, j = i, q: string | null = null;
    for (; j < value.length; j++) {
      const d = value[j]!;
      if (q) { if (d === '\\') j++; else if (d === q) q = null; continue; }
      if (d === '"' || d === "'" || d === '`') q = d;
      else if (d === '{') depth++;
      else if (d === '}' && --depth === 0) break;
    }
    if (j >= value.length) {
      report(cx, el, attrName, 'SN401', 'unclosed `{` in URL template', i);
      return parts;
    }
    if (lit) parts.push(lit);
    lit = '';
    const r = expr(cx, el, attrName, scope, { mode: 'value', ...exprOpts }, value.slice(i + 1, j), i + 1);
    // an array is a repeated key as a whole query value, and refused in the path
    if (!/[?#]/.test(value.slice(0, i))) typeLast(cx, { returns: { kind: 'decl', name: 'PathValue' } });
    parts.push(link ? link.push(r) - 1 : cx.fn(r.code));
    if (deps) for (const d of r.deps) deps.add(d);
    reads?.push(...(r.reads ?? []));
    i = j + 1;
  }
  if (lit) parts.push(lit);
  const first = parts[0];
  // a literal origin followed by a value needs its `/`: `https://api.example.com{x}` lets `x` extend the host
  const origin = parts.length > 1 ? /^https?:\/\/[^/{}]+\//i : /^https?:\/\/[^/{}]+(\/|$)/i;
  if (typeof first !== 'string' || !(/^\/[^/\\]/.test(first) || first === '/' || (!api && origin.test(first)) || (link && /^[?#]/.test(first)))) {
    report(cx, el, attrName, 'SN207', api ? 'a path to an API must start with a literal `/` (`/contacts/{c.id}`)'
      : link ? 'a link\'s URL template must start with a literal same-origin path (`/profile/…`), `?` or `#` (this page\'s URL), or a literal `https://` origin (with a `/` after the host when a value follows)'
        : 'a URL template must start with a literal same-origin path (`/api/…`) or a literal `https://` origin (with a `/` after the host when a value follows)', 0,
      link && typeof first !== 'string' ? 'a leading interpolation lets a value choose the scheme and host: a URL that comes whole from data goes in `data-sn-attr="{ href: … }"`, whose URL is checked' : 'a leading interpolation or `//` lets a value choose the host');
  }
  cx.lastPath = parts.slice();
  if (api && api.base && typeof parts[0] === 'string') parts[0] = api.base + parts[0];
  return parts;
}

/** a resource's API's credentials, static headers and token (where it is stored, how it is sent), as the early file sends them; null for the defaults */
export function settingsOf(cx: Compiler, name: string): NonNullable<EarlyIR['as']>[number] | null {
  const a = cx.apiOfResource.get(name), t = a?.token;
  return a && (a.credentials || a.headers || t) ? {
    ...(a.credentials ? { c: a.credentials } : {}), ...(a.headers ? { h: a.headers } : {}),
    ...(t ? { t: { s: t.storage === 'local' ? 'l' as const : 's' as const, k: t.key, h: t.header, p: t.scheme ? t.scheme + ' ' : '' } } : {}),
  } : null;
}

/**
 * SN531: a body that is already JSON text (\`JSON.stringify(…)\`). sinter encodes the body itself, so the server
 * gets a JSON string, which a JSON body parser reads as a string, not an object: its fields are missing.
 */
export function encodedBody(cx: Compiler, el: P5Element, attrName: string, ast: unknown) {
  const n = ast as { type?: string; callee?: { type?: string; object?: { name?: string }; property?: { name?: string } } } | null;
  if (n?.type !== 'CallExpression' || n.callee?.type !== 'MemberExpression' || n.callee.object?.name !== 'JSON' || n.callee.property?.name !== 'stringify') return;
  report(cx, el, attrName, 'SN531', `\`${attrName}\` is already JSON text (\`JSON.stringify(…)\`): sinter encodes the body, so the server would get a JSON string, not the object`, 0,
    'pass the object itself: remove `JSON.stringify(…)`');
}

/**
 * A resource the HTML preloads: its URL is fixed at build time, it is requested early (\`late\`), and its
 * request needs nothing a link cannot say (no static headers, no \`credentials: 'omit'\`, no token: a link
 * cannot send one, and the browser gives its answer to the page's request, token or not).
 */
export function preloaded(cx: Compiler, r: ResourceDef): boolean {
  const a = cx.apiOfResource.get(r.name);
  return !loadsLate(cx, r.name) && fixedRequest(r) && !!earlyOrigin(cx, r.src) && !a?.headers && a?.credentials !== 'omit' && (!a?.token || anonymous(cx, r.name));
}

/**
 * A second pass's resources whose URL takes only values the build wrote into the code (`PageInfo.folds`: a page per entry's
 * `/api/comments?post={post.slug}`): the URL itself, as the runtime would fill the template. Its request is then fixed at
 * build time (`fixedRequest`), so the HTML preloads it and the page needs no head script to send it. One the runtime
 * refuses (a dot segment as a path value) stays a template, which fails in the browser as before.
 */
export function foldUrls(cx: Compiler) {
  if (!cx.page.folds) return;
  for (const r of cx.resources) {
    const at = r.src.filter((p): p is number => typeof p === 'number');
    const values = at.map((f) => literalOf(cx.fns[f]!));
    if (!at.length || !values.every((v) => v !== null)) continue;
    let url: string;
    try { url = expand(r.src.map((p) => (typeof p === 'number' ? at.indexOf(p) : p)), null, values.map((v) => () => v!.value)); } catch { continue; }
    touch(cx, r);
    r.src = [url];
    for (const f of at) if (--cx.fnUses[f]! === 0) cx.fns[f] = '0';
  }
}

/** the value of a function that is a literal alone, as the build writes a constant (`jsLiteral`), or null */
function literalOf(code: string): { value: unknown } | null {
  const m = /^\(\$\) => \(\(*("(?:[^"\\]|\\.)*"|-?[\d.]+(?:e[+-]?\d+)?|true|false|null)\)*\)$/.exec(code);
  try { return m ? { value: JSON.parse(m[1]!) } : null; } catch { return null; }
}

/** The spec says the answer does not depend on a token: public, or answered with cookies. */
function anonymous(cx: Compiler, name: string): boolean {
  const auth = cx.authOf.get(name);
  return auth === 'public' || auth === 'browser';
}

/**
 * Not requested before the page module, by preload or the early file: \`early="off"\`; or, on an API without a
 * \`token\`, the spec says the request needs a token the app adds, or the config may change requests (middleware,
 * \`header()\`) and the spec does not say the operation is public or answered with cookies. A request sent before the
 * middleware runs would only be refused (a 401, a console error) and sent again with what the middleware adds. An API's
 * own \`token\` is sent by the early file too.
 */
export function loadsLate(cx: Compiler, name: string): boolean {
  if (cx.apiOfResource.get(name)?.token) return cx.noEarly.has(name);
  return unembedded(cx, name) || (!!cx.opts.changesRequests && !anonymous(cx, name));
}

/**
 * Not embedded by the server layers (they have no visitor's token): \`early="off"\`; the spec says the request
 * needs a token; it may send one (\`optional\`) and a middleware may add it; or its API has a \`token\` and the spec
 * does not say the answer is the same without one.
 */
export function unembedded(cx: Compiler, name: string): boolean {
  const auth = cx.authOf.get(name);
  return cx.noEarly.has(name) || auth === 'token' || (auth === 'optional' && !!cx.opts.changesRequests)
    || (!!cx.apiOfResource.get(name)?.token && !anonymous(cx, name));
}

/**
 * Embedded by the server layers as the signed-out answer: its API has a `token`, the spec says one is optional (an alternative
 * `{}` beside one with the token), and not `early="off"`. With a token stored the page requests it instead (`so`), early, with
 * the token. Middleware does not matter: the token is the API's own, as for its early requests (`late`).
 */
export function signedOut(cx: Compiler, name: string): boolean {
  return !!cx.apiOfResource.get(name)?.token && cx.authOf.get(name) === 'optional' && !cx.noEarly.has(name);
}

/**
 * The browsers that preload data: Chromium (both of its features, neither of which WebKit has) and Firefox. WebKit
 * (26.6, and WebKitGTK 2.52) must not:
 * - a response its preload brought stays in its memory cache, whatever `Cache-Control` says, and is the answer to every
 *   later request for the URL in that tab: after a reload, and to `refresh()`. So an API of another origin showed old data.
 * - to a URL of the page's own origin the link's request has an `Origin` header and `fetch()`'s has none: not the same
 *   request for WebKit, so the page asked twice.
 * There the page's own request is the only one, as it was the one used. A browser that knows none of these (an older
 * Chromium) loads the data with the page's own request too. test/vite/preload-once.test.ts checks all three engines.
 */
export const PRELOAD_MEDIA = '(prefers-reduced-transparency:no-preference) and (device-posture:continuous),(-moz-device-pixel-ratio)';

/**
 * `<link rel="preload" as="fetch">` for the resources whose URL is fixed at build time. A link cannot
 * carry headers, so a resource of an API with static headers (or `credentials: 'omit'`) has none, and
 * the early file's request is its first; `credentials: 'include'` is `crossorigin="use-credentials"`.
 */
export function preloadLinks(cx: Compiler): string[] {
  const ok = cx.resources.filter((r) => preloaded(cx, r));
  const include = (r: ResourceDef) => cx.apiOfResource.get(r.name)?.credentials === 'include';
  const esc = (v: string) => v.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);
  const link = (cross: string) => ({ url, lo }: { url: string; lo: boolean }) => `<link rel="preload" as="fetch" ${cross} href="${esc(url)}"${lo ? ' fetchpriority="low"' : ''} media="${PRELOAD_MEDIA}">`;
  return [...preloads(ok.filter((r) => !include(r))).map(link('crossorigin')), ...preloads(ok.filter(include)).map(link('crossorigin="use-credentials"'))];
}

/** The operation of an API a path calls with this method, and its configured shape; null without `apis`. */
export function apiTarget(cx: Compiler, el: P5Element, attrName: string, method: Method): { api: ApiDef; match: OpenApiMatch | { closest: string | null }; shape: OperationShape | null } | null {
  const apis = cx.opts.apis;
  const value = attr(el, attrName);
  if (!apis || value == null || /^https?:\/\//i.test(value)) return null;
  const r = apiOf(apis, value);
  if ('error' in r) return null;
  const match = matchOperation(cx.opts.openapi ?? [], shapeTemplate(r.path), method, r.api.specs);
  const shape = 'path' in match ? r.api.shapes[`${method.toUpperCase()} ${match.path}`] ?? null : null;
  return { api: r.api, match, shape };
}

/**
 * A path to a configured API: the operation it calls (SN326), and its query parameters (SN327).
 * `extra`: the query parameters sinter adds itself (`paginate`'s), which count as given and must be declared too.
 */
export function apiCheck(cx: Compiler, el: P5Element, attrName: string, method: Method, path: UrlTemplate, extra: string[] = []): { api: ApiDef; match: OpenApiMatch; shape: OperationShape | null } | null {
  const t = apiTarget(cx, el, attrName, method);
  if (!t) return null;
  const raw = attr(el, attrName) ?? '';
  const label = (p: string) => `\`${method.toUpperCase()} ${p}\``;
  if (!('path' in t.match)) {
    const shown = shapeTemplate(raw.slice(raw.indexOf('/'))).map((p) => (typeof p === 'string' ? p : '{…}')).join('').split('?')[0]!;
    report(cx, el, attrName, 'SN326', `${label(shown)} is no operation of the API \`${t.api.name}\`.${t.match.closest ? ` Did you mean \`${t.match.closest}\`?` : ''}`, 0,
      t.api.specs.length ? 'declare an endpoint the spec does not have in the API\'s `operations`' : `the API \`${t.api.name}\` declares its endpoints in \`operations\``);
    return null;
  }
  const m = t.match;
  const declared = [...m.query, ...(t.shape?.query ?? [])];
  const given = new Set<string>();
  const at = raw.indexOf('?');
  const fromPath = queryNames(path);
  for (const q of [...fromPath, ...extra.filter((x) => !fromPath.includes(x))]) {
    const deep = /^([^[]+)\[/.exec(q)?.[1];
    const name = deep && m.deep.includes(deep) ? deep : q;
    given.add(name);
    if (declared.includes(name)) continue;
    const mine = !fromPath.includes(q);
    report(cx, el, mine ? 'paginate' : attrName, 'SN327', `${label(m.path)} of the API \`${t.api.name}\` declares no query parameter \`${q}\`${mine ? ' (sent by `paginate`)' : ''}.${didYouMean(q, declared)}`, mine ? 0 : Math.max(raw.indexOf(q + '=', at), 0),
      declared.length ? `it declares ${declared.map((d) => `\`${d}\``).join(', ')}` : 'it declares no query parameters');
  }
  const missing = m.required.filter((r) => !given.has(r));
  if (missing.length) report(cx, el, attrName, 'SN327', `${label(m.path)} of the API \`${t.api.name}\` needs the query parameter${missing.length > 1 ? 's' : ''} ${missing.map((x) => `\`${x}\``).join(', ')}`, 0);
  return { api: t.api, match: m, shape: t.shape };
}
