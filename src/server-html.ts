// `sinter({ embed: { html } })`, experimental (docs/server.md#finished-html-for-chosen-pages): a page's template for a server
// that writes the page's content into its HTML, not only its data. Made from the page as built and its early parts (what
// the early script draws from the embedded data), as JSON that a small program in any language can fill:
//   a node: text to write as it is, or
//     ['t', expr, html]                  escaped text (`html` when the browser alone knows it)
//     ['a', name, expr, url, fixed]      an attribute (`url` 1: its scheme is checked; `fixed`: its value when unknown)
//     ['c', fixed, [[name, expr], …]]    `class`; ['s', fixed, [[name, expr], …]] `style`
//     ['if', expr, nodes, nodes]         ['for', expr, item, index, nodes]
//     ['ch', expr, [[item, nodes], …]]   a component by `[its number, its props]`, the props as `item` and as `$pp`
//     ['state', name, expr, nodes, 1]    (`1`: the browser may have stored another)   ['json', id]: a placeholder's content
//     ['x', expr, more]                  a text without an element (`more` 1: a text follows it)
//     ['empty', expr]                    nothing: a value there is the browser's to write
//     ['root', id, left, nodes]          a place of the page (`left` 1: some of it is the browser's); ['told'] in `<html>`
//     ['part', name]                     nodes of `parts` (a component used inside itself)
//     ['cmp', expr, nodes]               what a component's script renders from its props, which are `$r` there
//   an expression: `['#', value]`, `['$', name]`, `['.', expr, key]`, `['()', method, expr, …args]`, … (`ex` below)
// The browser keeps what the server wrote and does not draw it again: the page module finds the rows, branches and texts in
// it as the early script would have left them (runtime/served.ts), by comments the server writes: `<!--,-->` before a row that is
// not the first, `<!--2-->` before a branch that is not the first, `<!--.-->` after a text a text follows. `<html data-sn-left>`
// lists the places the early script takes out and draws, as without a server: those with something only the browser knows.
import { parse, serialize, serializeOuter } from 'parse5';
import { dateTable, type DateStyle } from './compiler/date-tables.js';
import { numberTable, timeTable, type NumberTable, type TimeTable } from './compiler/server-formats.js';
import { parseModule } from './compiler/helper-manifest.js';
import { parseExpression } from './compiler/parse.js';
import type { EarlyParts } from './compiler/types.js';
import type { Binding, NodeDef } from './ir.js';
import { URL_ATTR } from './runtime/security.js';

type N = any;
export type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
/** `html` of a page in `sinter-embed.json` */
export interface HtmlTemplate {
  /** the resources its expressions read: the path to their value in the answer; a list without one is empty */
  resources: Record<string, { select?: string; list?: true }>;
  /** the placeholders whose data the page only shows, and the places that show it: with all of them written, the data stays out of the page (`-`) */
  shown?: { ids: number[]; roots: number[] };
  /** the page's date tables, by style (`date-tables.ts`) */
  dates: Record<string, string[]>;
  /** the page's tables of dates with a time and of numbers, by style and options (`server-formats.ts`) */
  times: Record<string, TimeTable>;
  numbers: Record<string, NumberTable>;
  helpers: Json[];
  /** nodes that are written from several places, some of them their own */
  parts: Record<string, Json[]>;
  body: Json[];
}
/**
 * `<name>.server.json` beside a component's early renderer: the same content for a server to write, over the component's props
 * (`$r`). A library makes it from a page that renders the same through components (packages/sinter-markdown/test/server.test.ts)
 */
export type ServerPart = Pick<HtmlTemplate, 'parts' | 'body'> & { /** the component's script does nothing until its props change */ idle?: true };
export interface Made { template: HtmlTemplate; filled: number; left: string[] }

/** what only the browser can do, and why: the binding is left to it */
class Left extends Error {}
const left = (why: string): never => { throw new Left(why); };

const METHODS = new Set('map filter find findIndex some every includes join slice concat at flatMap indexOf trim toLowerCase toUpperCase startsWith endsWith split padStart'.split(' '));
const STATICS = new Set(['Array.isArray', 'Object.keys', 'Object.values', 'Object.entries', 'Math.max', 'Math.min', 'Math.round', 'Math.floor', 'Math.ceil', 'Math.abs']);
const FNS = new Set(['$hv', '$hq', '$k', 'String', 'Number', 'Boolean', 'encodeURIComponent']);
const BINARY = new Set(['===', '!==', '==', '!=', '<', '<=', '>', '>=', '+', '-', '*', '/', '%']);

/** the functions a helpers module declares itself, by name */
function helperNodes(source: string, file: string): Map<string, N> {
  const out = new Map<string, N>();
  for (const n of parseModule(source, file).body as N[]) {
    const d = n.type === 'ExportNamedDeclaration' ? n.declaration : n;
    if (d?.type === 'FunctionDeclaration') out.set(d.id.name, d);
    if (d?.type === 'VariableDeclaration' && d.kind === 'const') for (const v of d.declarations) if (v.id.name && v.init) out.set(v.id.name, v.init);
  }
  return out;
}

/** The page's functions as the template's expressions. */
function expressions({ fns, lang, jobs, namespaces }: EarlyParts, own: Map<string, N>) {
  const helpers: Json[] = [], index = new Map<string, number | null>(), dates: HtmlTemplate['dates'] = {}, times: HtmlTemplate['times'] = {}, numbers: HtmlTemplate['numbers'] = {};
  const helper = (name: string): number => {
    const at = index.get(name);
    if (at !== undefined) return at ?? left(`the helper \`${name}()\` calls itself`);
    const n = own.get(name);
    if (!n) return left(`\`${name}()\` is not a function of the helpers module`);
    index.set(name, null);
    let made: Json;
    try { made = fn(n, []); } catch (e) { index.delete(name); if (e instanceof Left) left(`the helper \`${name}()\`: ${e.message}`); throw e; }
    const i = helpers.push(made) - 1;
    index.set(name, i);
    return i;
  };
  const fn = (n: N, names: string[]): Json => {
    if (!/^(ArrowFunctionExpression|FunctionExpression|FunctionDeclaration)$/.test(n.type) || n.async || n.generator) left('not a plain function');
    const ps: string[] = n.params.map((p: N) => (p.type === 'Identifier' ? p.name : left('a parameter that is not a plain name')));
    const all = [...names, ...ps];
    return ['=>', ps, n.body.type === 'BlockStatement' ? block(n.body.body, all) : ex(n.body, all)];
  };
  /** `const`, `if (…) return`, `return` */
  const block = (st: N[], names: string[]): Json => {
    const [s, ...rest] = st;
    if (!s) return ['#u'];
    if (s.type === 'ReturnStatement') return s.argument ? ex(s.argument, names) : ['#u'];
    if (s.type === 'VariableDeclaration' && s.kind === 'const') {
      const next = (i: number, ns: string[]): Json => {
        const d = s.declarations[i];
        if (!d) return block(rest, ns);
        return d.id.type === 'Identifier' ? ['let', d.id.name, ex(d.init, ns), next(i + 1, [...ns, d.id.name])] : left('a destructuring');
      };
      return next(0, names);
    }
    if (s.type === 'IfStatement') {
      const body = (b: N): N[] => (!b ? [] : b.type === 'BlockStatement' ? b.body : [b]);
      return ['?', ex(s.test, names), block([...body(s.consequent), ...rest], names), block([...body(s.alternate), ...rest], names)];
    }
    return left(`a \`${s.type}\``);
  };
  /** the page's function `i`, as an expression over the scope `$`; one that asks the browser for something is known there alone */
  const inTable = (i: number, names: string[]): Json => {
    // (whether this tab has rows cached from another page: a page's first visit, as the server sees it, has none)
    if (fns[i]!.startsWith('() => { for (const k of Object.keys(sessionStorage))')) return ['#', true];
    const f = parseExpression(`(${fns[i]!})`) as N;
    if (f.type !== 'ArrowFunctionExpression' || f.params[0]?.name !== '$') return ['browser'];
    if (f.body.type !== 'BlockStatement') return ex(f.body, names);
    // (a component's choice, for one)
    try { return block(f.body.body, names); } catch (e) { if (e instanceof Left) return ['browser']; throw e; }
  };
  const ex = (n: N, names: string[]): Json => {
    const x = (m: N): Json => ex(m, names), all = (l: N[]): Json[] => l.map((a) => (!a ? left('a hole in a list') : a.type === 'SpreadElement' ? ['...', x(a.argument)] : x(a)));
    switch (n.type) {
      case 'Literal': return n.regex || typeof n.value === 'bigint' ? left('a regular expression or a big integer') : ['#', n.value];
      case 'TemplateLiteral': return ['`', ...n.quasis.flatMap((q: N, i: number) => [...(q.value.cooked ? [['#', q.value.cooked]] : []), ...(n.expressions[i] ? [x(n.expressions[i])] : [])])];
      case 'Identifier': return n.name === 'undefined' ? ['#u'] : names.includes(n.name) ? ['$', n.name] : left(`\`${n.name}\``);
      case 'TSAsExpression': case 'TSNonNullExpression': case 'TSSatisfiesExpression': case 'ParenthesizedExpression': return x(n.expression);
      case 'ChainExpression': return ['~', x(n.expression)];
      case 'MemberExpression':
        if (!n.computed && n.object.type === 'Identifier' && n.object.name === '$') return n.property.name === '$locale' ? (lang ? ['#', lang] : left('the visitor’s language')) : ['$', n.property.name];
        return n.computed ? [n.optional ? '?[' : '[', x(n.object), x(n.property)] : [n.optional ? '?.' : '.', x(n.object), n.property.name];
      case 'ConditionalExpression': return ['?', x(n.test), x(n.consequent), x(n.alternate)];
      case 'LogicalExpression': return [n.operator, x(n.left), x(n.right)];
      case 'BinaryExpression': return BINARY.has(n.operator) ? [n.operator, x(n.left), x(n.right)] : left(`\`${n.operator}\``);
      case 'UnaryExpression': return n.operator === '!' ? ['!', x(n.argument)] : n.operator === '-' ? ['neg', x(n.argument)] : left(`\`${n.operator}\``);
      case 'SequenceExpression': return [',', ...n.expressions.map(x)];
      case 'ArrayExpression': return ['[]', ...all(n.elements)];
      case 'ObjectExpression': return ['{}', ...n.properties.filter((p: N) => p.key?.name !== '__proto__').flatMap((p: N) => (p.type === 'SpreadElement' || p.computed || p.method || p.kind !== 'init' ? left('a computed key') : [p.key.name ?? String(p.key.value), x(p.value)]))];
      case 'ArrowFunctionExpression': case 'FunctionExpression': return fn(n, names);
      case 'NewExpression': return n.callee.name === 'Set' && n.arguments.length === 1 ? ['f', 'Set', x(n.arguments[0])] : left(`\`new ${n.callee.name}\``);
      case 'CallExpression': return call(n, names, x, () => all(n.arguments));
    }
    return left(`a \`${n.type}\``);
  };
  const call = (n: N, names: string[], x: (m: N) => Json, args: () => Json[]): Json => {
    const c = n.callee;
    // another function of the table, and the compiler's `(($) => …)($)`
    if (c.type === 'MemberExpression' && c.computed && c.object.name === 'f' && !names.includes('f') && typeof c.property.value === 'number') return inTable(c.property.value, names);
    if (c.type === 'ArrowFunctionExpression' && c.params[0]?.name === '$' && c.body.type !== 'BlockStatement') return ex(c.body, names);
    // a package's helper (`md$parse`, as the compiler writes `md.parse`), which the server has only as a result
    const [ns, member] = c.type === 'Identifier' ? c.name.split('$') : [];
    if (member && namespaces[ns] && !names.includes(c.name)) left(`\`${ns}.${member}()\` is a package's: with \`sinter({ compute: ['${ns}.${member}'] })\` the server runs it (docs/compute.md)`);
    if (c.type === 'MemberExpression' && !c.computed) {
      const st = c.object.type === 'Identifier' ? `${c.object.name}.${c.property.name}` : '';
      // `Array.from({ length }, (_, i) => …)`
      const of = st === 'Array.from' && !names.includes('Array') ? n.arguments[0] : null;
      if (of?.type === 'ObjectExpression' && of.properties.length === 1 && of.properties[0].key?.name === 'length') {
        const range: Json = ['f', 'range', x(of.properties[0].value)];
        return n.arguments[1] ? ['()', 'map', range, x(n.arguments[1])] : range;
      }
      if (STATICS.has(st) && !names.includes(c.object.name)) return ['f', st, ...args()];
      if (!METHODS.has(c.property.name) || n.optional) left(`\`.${c.property.name}()\``);
      // (`.filter(Boolean)`)
      const f = n.arguments[0]?.name === 'Boolean' && !names.includes('Boolean') ? [['f', 'Boolean']] : args();
      return [c.optional ? '?()' : '()', c.property.name, x(c.object), ...f];
    }
    if (c.type !== 'Identifier') return left('a call');
    // whether a token is stored
    if (c.name === '$so') return ['browser'];
    // a helper the server runs (docs/compute.md): its result is in the page's placeholder
    if (c.name === '$cw') return x(n.arguments[0].body);
    if (c.name === '$cq') {
      const key = JSON.stringify([n.arguments[0].value, n.arguments[1].value, x(n.arguments[2].body)]);
      const job = jobs?.find((j) => { const q = (parseExpression(j.code) as N).arguments; return JSON.stringify([q[0].value, q[1].value, x(q[2].body)]) === key; });
      return job ? ['result', job.id] : left('a helper the server does not run');
    }
    if (names.includes(c.name)) return ['call', x(c), ...args()];
    if (own.has(c.name)) return ['call', ['h', helper(c.name)], ...args()];
    if (c.name === 'date') {
      const [v, s, t] = n.arguments, style = s ? s.value : 'medium', time = t && t.value !== undefined ? t.value : null;
      if (!lang || (s && s.value === undefined) || (t && t.value === undefined) || (style !== null && !/^(full|long|medium|short)$/.test(style))) return left('`date()` in the visitor’s language, or with a style that is not written as a text');
      if (time !== null) {
        const table = timeTable(lang, style, time), key = `${style} ${time}`;
        if (!table) return left(`\`date()\` with the time \`${time}\``);
        times[key] = table;
        return ['f', 'time', x(v), ['#', key]];
      }
      const table = dateTable(lang, (style ?? 'medium') as DateStyle);
      if (!table) return left('`date()` in this language');
      dates[style ?? 'medium'] = table;
      return ['f', 'date', x(v), ['#', style ?? 'medium']];
    }
    if (c.name === 'number') {
      const [v, o] = n.arguments, options: Record<string, unknown> = {};
      if (o && o.type !== 'ObjectExpression') return left('`number()` with options that are not written there');
      for (const p of o?.properties ?? []) { if (p.type !== 'Property' || p.computed || p.value.type !== 'Literal') return left('`number()` with options that are not written there'); options[p.key.name ?? p.key.value] = p.value.value; }
      const table = lang ? numberTable(lang, options) : null, key = JSON.stringify(options);
      if (!table) return left('`number()` in this format');
      numbers[key] = table;
      return ['f', 'number', x(v), ['#', key]];
    }
    return FNS.has(c.name) ? ['f', c.name, ...args()] : left(`\`${c.name}()\``);
  };
  return { helpers, dates, times, numbers, compile: (i: number): Json => inTable(i, []) };
}

const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/;
const attrText = (s: string) => s.replace(/&/g, '&amp;').replace(/\u00a0/g, '&nbsp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const WHAT: Record<string, string> = { if: 'data-sn-if', for: 'data-sn-for', ch: '<sn-component use>', text: 'data-sn-text', attr: 'data-sn-attr', class: 'data-sn-class', show: 'data-sn-show', style: 'data-sn-style', model: 'data-sn-model', cmp: 'a component’s script' };

/**
 * The template of a built page (`html`) from its early parts; `ids`: its placeholders; `helpers`: the helpers module.
 * Null when the server could write nothing the page does not have already.
 */
export function serverHtml(html: string, early: EarlyParts, ids: number[], helpers: { source: string; file: string } | null, serverPart: (earlyRenderer: string) => ServerPart | null): Made | null {
  // an anchor whose content the HTML parser would move (a `<div>` in a `<p>`): the browser's
  const moved = new Set<number>();
  for (;;) {
    const made = template(html, early, ids, helpers, serverPart, moved), bad = made && misplaced(made.template.body);
    if (!bad?.length) return made;
    const before = moved.size;
    for (const id of bad) moved.add(id);
    if (moved.size === before) return null;
  }
}

function template(html: string, early: EarlyParts, ids: number[], helpers: { source: string; file: string } | null, serverPart: (earlyRenderer: string) => ServerPart | null, moved: Set<number>): Made | null {
  const doc = parse(html) as N, { ir } = early;
  const attrs = (n: N): Record<string, string> => Object.fromEntries((n.attrs ?? []).map((a: N) => [(a.prefix ? a.prefix + ':' : '') + a.name, a.value]));
  const E = expressions(early, helpers ? helperNodes(helpers.source, helpers.file) : new Map());
  const why = new Set<string>(), slots = new Set(ids.map(String));
  let filled = 0;
  /** something of the place (or template) being made is left to the browser */
  let some = false;
  const contents = new Map<number, N>(), roots = new Map(ir.roots.map((r) => [r.id!, r]));
  const visit = (n: N) => {
    const id = n.nodeName === 'template' ? /^sn-t-(\d+)$/.exec(attrs(n).id ?? '') : null;
    if (id) contents.set(+id[1]!, n.content);
    (n.childNodes ?? []).forEach(visit);
  };
  visit(doc);
  /** a binding's part of the template; null: left to the browser */
  const attempt = <T>(b: Pick<Binding, 'k'> | null, on: string, f: () => T): T | null => {
    try { const r = f(); filled++; return r; } catch (e) {
      if (!(e instanceof Left)) throw e;
      some = true;
      why.add(`${b ? WHAT[b.k] ?? b.k : 'state'} on ${on}: ${e.message}`);
      return null;
    }
  };
  const push = (out: Json[], ...xs: Array<Json | null>) => {
    for (const x of xs) if (x === null || x === '') continue; else if (typeof x === 'string' && typeof out.at(-1) === 'string') out[out.length - 1] += x; else out.push(x);
  };
  const bodies = new Map<number, Json[] | null>(), partial = new Set<number>(), parts: HtmlTemplate['parts'] = {};
  /** what a template's rows or branch write: its content, without the comments the early script needs in its own clones */
  const body = (id: number): Json[] => {
    const had = bodies.get(id);
    if (partial.has(id)) some = true;
    if (had) return had;
    // inside itself: a part of its own
    if (had === null) { parts[id] ??= []; return [['part', String(id)]]; }
    const t = ir.templates[id], at = contents.get(id);
    if (!at) return left('a template the page does not have');
    bodies.set(id, null);
    const top = t?.w ? at.childNodes[0] : at, defs = new Map<N, NodeDef>();
    for (const d of t?.nodes ?? []) defs.set((d.path ?? []).reduce((n: N, i: number) => n?.childNodes[i], top), d);
    let out: Json[] = [];
    const before = some;
    some = false;
    nodes(top.childNodes, (n) => defs.get(n), out, true);
    if (some) partial.add(id);
    some ||= before;
    if (parts[id]) { parts[id] = out; out = [['part', String(id)]]; }
    bodies.set(id, out);
    return out;
  };
  const nodes = (list: N[], defOf: (n: N) => NodeDef | undefined, out: Json[], inside: boolean) => {
    for (let i = 0; i < list.length; i++) {
      const n = list[i], def = defOf(n), before = some, state = def?.state == null ? null : attempt(null, `<${n.nodeName}>`, () => E.compile(def.state!)) ?? ['browser'];
      let made: Json[] = [];
      some = false;
      node(n, def, defOf, made, inside);
      // a text without an element, in place of the empty comment that holds its place
      const run = inside && def?.b.find((x) => x.k === 'text' && (n.nodeName === '#comment' || x.n === '+')), next = list[i + 1];
      if (run) {
        if (next?.nodeName === '#comment' && !next.data) i++;
        push(made, ['x', attempt(run, 'the page', () => E.compile(run.f!)) ?? ['browser'], list[i + 1]?.nodeName === '#text' ? 1 : 0]);
      }
      // a place of the page: what is left of it, not of the places in it
      if (!inside && def) { made = [['root', def.id!, some ? 1 : 0, made]]; some = before; } else some ||= before;
      if (state) push(out, ...(made.every((x) => typeof x === 'string') ? made : [['state', '$s' + def!.sid, state, made, ...(def!.persist ? [1] : [])]])); else push(out, ...made);
    }
  };
  const node = (n: N, def: NodeDef | undefined, defOf: (n: N) => NodeDef | undefined, out: Json[], inside: boolean) => {
    const b = def?.b ?? [];
    if (n.nodeName === '#comment') {
      push(out, `<!--${n.data}-->`);
      for (const x of b) if (x.k !== 'text' || !inside) push(out, attempt(x, 'the page', (): Json => {
        if (def!.id != null && moved.has(def!.id) && !inside) left('the HTML parser would move its content out of the element it is in');
        if (x.k === 'if') return ['if', E.compile(x.f!), body(x.x!), x.z != null ? body(x.z) : []];
        if (x.k === 'for') { const t = ir.templates[x.x!]; return ['for', E.compile(x.f!), t?.item ?? 'item', t?.index ?? null, body(x.x!)]; }
        if (x.k === 'ch') return ['ch', E.compile(x.f!), x.c!.map((c) => [ir.templates[c]?.item ?? 'item', body(c)])];
        // at the page's top level it is a node the early script finds itself
        return left('a text without an element');
      }));
      return;
    }
    if (!n.tagName) { push(out, serializeOuter(n)); return; }
    const a = attrs(n), on = `<${n.tagName}>`;
    if (n.tagName === 'script' && a.type === 'application/json' && slots.has(a['data-sn']!)) { push(out, `<script type="application/json" data-sn="${a['data-sn']}">`, ['json', +a['data-sn']!], '</script>'); return; }
    const dyn: Json[] = [], classes: Json[] = [], styles: Json[] = [];
    // (a control's value: an empty one is as the page has it, another the early script writes)
    const own: Json[] = [];
    let text: Json | null = null, script: Json | null = null;
    const set = (name: string, e: Json, url = false) => { dyn.push(['a', name, e, url ? 1 : 0, a[name] ?? null]); delete a[name]; };
    for (const x of b) if (x.f != null && !(x.k === 'text' && x.n === '+' && inside)) attempt(x, on, () => {
      const e = E.compile(x.f!);
      if (x.k === 'text' && x.n !== '+') text = ['t', e, serialize(n)];
      else if (x.k === 'attr') set(x.n!, e, URL_ATTR.test(x.n!.toLowerCase()) || x.n!.toLowerCase().endsWith('srcset'));
      else if (x.k === 'show') set('hidden', ['!', e]);
      else if (x.k === 'class') classes.push([x.n ?? null, e]);
      else if (x.k === 'style') styles.push([x.n!, e]);
      else if (x.k === 'cmp') {
        const file = early.renderers?.[x.n!], p = file && serverPart(file);
        if (!p) return left('its content is made in the browser');
        // (its parts by names of their own: the page's are numbers too)
        const own = (y: Json): Json => (!Array.isArray(y) ? y : y[0] === 'part' ? ['part', `${x.n}.${y[1]}`] : y.map(own));
        for (const [k, l] of Object.entries(p.parts)) parts[`${x.n}.${k}`] = own(l) as Json[];
        script = ['cmp', e, own(p.body)];
      } else if (x.k === 'model' && x.p == null) own.push(['empty', e]); else left('the browser’s');
    });
    if (classes.length) { dyn.push(['c', a.class ?? '', classes]); delete a.class; }
    if (styles.length) { dyn.push(['s', a.style ?? '', styles]); delete a.style; }
    push(out, `<${n.tagName}`, ...(n.tagName === 'html' ? [['told']] : []));
    push(out, Object.entries(a).map(([k, v]) => ` ${k}="${attrText(v)}"`).join(''), ...dyn, ...own, '>');
    if (!VOID.test(n.tagName)) {
      // (a `<template>`'s own content, the head's among them, stays as it is)
      if (text ?? script) push(out, text ?? script); else if (n.nodeName === 'template') push(out, serialize(n)); else nodes(n.childNodes, defOf, out, inside);
      push(out, `</${n.tagName}>`);
    }
  };
  const out: Json[] = [];
  nodes(doc.childNodes, (n) => { const id = n.nodeName === '#comment' ? /^sn (\d+)$/.exec(n.data)?.[1] : attrs(n)['data-sn']; return id === undefined || n.nodeName === 'script' ? undefined : roots.get(+id); }, out, false);
  if (!filled) return null;
  const resources = Object.fromEntries(Object.entries(ir.emb ?? {}).map(([n, x]) => [n, { ...(x.select ? { select: x.select } : {}), ...(x.ls ? { list: true as const } : {}) }]));
  return { template: { resources, ...(early.shown ? { shown: early.shown } : {}), dates: E.dates, times: E.times, numbers: E.numbers, helpers: E.helpers, parts, body: out }, filled, left: [...why] };
}

/** The page's anchors that the HTML parser takes apart, with one row or either branch written at each. */
function misplaced(body: Json[]): number[] {
  const bad = new Set<number>();
  for (const second of [false, true]) {
    const write = (all: Json[]): string => all.map((x) => {
      if (typeof x === 'string') return x;
      const [k, , c, d, e] = x as [string, Json, any, any, any];
      if (k === 'if') return write(second && d.length ? d : c);
      if (k === 'for') return write(e);
      if (k === 'ch') return write((c.at(second ? -1 : 0) ?? [0, []])[1]);
      // (a component's own content is inside its element whatever it is)
      return k === 'state' || k === 'root' ? write(d) : k === 't' || k === 'x' ? 'x' : '';
    }).join('');
    // the place of the page whose content is being looked at: one inside a row or branch has no number
    let at = -1;
    const closed = (n: N): boolean => {
      let depth = 0;
      for (const x of n.parentNode.childNodes.slice(n.parentNode.childNodes.indexOf(n) + 1)) if (x.nodeName === '#comment') { if (x.data === '/sn') { if (!depth--) return true; } else if (/^sn( |$)/.test(x.data)) depth++; }
      return false;
    };
    const visit = (n: N) => {
      const anchor = n.nodeName === '#comment' && /^sn(?: (\d+))?$/.exec(n.data);
      if (anchor) { if (anchor[1]) at = +anchor[1]; if (at >= 0 && !closed(n)) bad.add(at); }
      (n.childNodes ?? []).forEach(visit);
    };
    visit(parse(write(body)));
  }
  return [...bad];
}
