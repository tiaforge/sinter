// `sinter({ embed: { html } })`, experimental (docs/server.md#finished-html-for-chosen-pages): the function that writes a page's
// content into its HTML, not only its data, made from the page as built and its early parts (what the early script draws from
// the embedded data). It goes into the build's compute module, which a server runs in Node, Bun or Deno. The page is nodes first,
//   text to write as it is, or (`f`: a function of the page by its number)
//     ['t', f, html]                  escaped text (`html` when the browser alone knows it)
//     ['a', name, f, tag, fixed]      an attribute (`tag`: its scheme is checked; `fixed`: its value when unknown)
//     ['h', f, fixed]                 `hidden`, unless `f`
//     ['c', fixed, [[name, f], …]]    `class`; ['s', fixed, [[name, f], …]] `style`
//     ['if', f, nodes, nodes]         ['for', f, item, index, nodes]
//     ['ch', f, [[item, nodes], …]]   a component by `[its number, its props]`, the props as `item` and as `$pp`
//     ['state', name, f, nodes, 1]    (`1`: the browser may have stored another)
//     ['x', f, more]                  a text without an element (`more` 1: a text follows it)
//     ['empty', f]                    nothing: a value there is the browser's to write
//     ['root', id, left, nodes]       a place of the page (`left` 1: some of it is the browser's)
//     ['part', name]                  nodes of `parts` (a component used inside itself)
//     ['cmp', f, number]              what a component's script renders from its props, which are `$r` there
// and then calls of the writers in server-page.ts.
// The browser keeps what the server wrote and does not draw it again: the page module finds the rows, branches and texts in
// it as the early script would have left them (runtime/served.ts), by comments the server writes: `<!--,-->` before a row that is
// not the first, `<!--2-->` before a branch that is not the first, `<!--.-->` after a text a text follows. `<html data-sn-left>`
// lists the places the early script takes out and draws, as without a server: those with something only the browser knows.
import { parse, serialize, serializeOuter } from 'parse5';
import { parseExpression } from './compiler/parse.js';
import type { EarlyParts } from './compiler/types.js';
import type { Binding, NodeDef } from './ir.js';
import { URL_ATTR } from './runtime/security.js';
import { TOLD } from './server-page.js';

type N = any;
export type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
/** nodes that are written from several places, some of them their own */
type Parts = Record<string, Json[]>;
/**
 * `<name>.server.json` beside a component's early renderer: the same content for a server to write, over the component's props
 * (`$r`), with the functions it calls. A library makes it from a page that renders the same through components
 * (packages/sinter-markdown/test/server.test.ts)
 */
export interface ServerPart { /** the component's script does nothing until its props change */ idle?: true; fns: string[]; parts: Parts; body: Json[] }
export interface Made extends ServerPart { /** the page's body, over its scope */ code: string; /** `Page.timed` */ timed: boolean; filled: number; left: string[] }

/** what only the browser can do, and why: the binding is left to it */
class Left extends Error {}
const left = (why: string): never => { throw new Left(why); };

/** the nodes as an expression over the scope `s`, the functions in `f` and the parts in `P` */
function emit(all: Json[]): string {
  const q = JSON.stringify, fn = (i: Json) => `f[${i}]`, body = (l: Json[]) => `(s) => ${emit(l)}`;
  return all.map((x) => {
    if (typeof x === 'string') return q(x);
    const [k, a, b, c, d] = x as [string, any, any, any, any];
    switch (k) {
      case 't': return `$p.text(s, ${fn(a)}, ${q(b)})`;
      case 'a': return `$p.set(s, ${fn(b)}, ${q(a)}, ${q(c)}, ${q(d)})`;
      case 'h': return `$p.hidden(s, ${fn(a)}, ${q(b)})`;
      case 'c': case 's': return `$p.${k === 'c' ? 'classes' : 'styles'}(s, ${q(a)}, [${b.map(([n, f]: Json[]) => `[${q(n)}, ${fn(f!)}]`).join(', ')}])`;
      case 'if': return `$p.iff(s, ${fn(a)}, ${body(b)}, ${c.length ? body(c) : 'null'})`;
      case 'for': return `$p.each(s, ${fn(a)}, ${q(b)}, ${q(c)}, ${body(d)})`;
      case 'ch': return `$p.choice(s, ${fn(a)}, [${b.map(([n, l]: [string, Json[]]) => `[${q(n)}, ${body(l)}]`).join(', ')}])`;
      case 'state': return `$p.state(s, ${fn(b)}, ${q(a)}, ${d ? 1 : 0}, ${body(c)})`;
      case 'x': return `$p.run(s, ${fn(a)}, ${b})`;
      case 'empty': return `$p.empty(s, ${fn(a)})`;
      case 'root': return `$p.root(s, ${a}, ${b}, ${body(c)})`;
      case 'part': return `$P[${q(a)}](s)`;
      case 'cmp': return `$p.part(s, ${fn(a)}, $C[${b}])`;
    }
    throw new Error(`sinter: a node ${k}`);
  }).join(' + ') || '""';
}
/** a function over the page's or a component's content, with its functions and parts around it */
const around = (fns: string[], parts: Parts, body: Json[]) => `(() => { const f = [${fns.join(',\n')}], $P = { ${Object.entries(parts).map(([k, l]) => `${JSON.stringify(k)}: (s) => ${emit(l)}`).join(', ')} }; return (s) => ${emit(body)}; })()`;

const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/;
const attrText = (s: string) => s.replace(/&/g, '&amp;').replace(/\u00a0/g, '&nbsp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const WHAT: Record<string, string> = { if: 'data-sn-if', for: 'data-sn-for', ch: '<sn-component use>', text: 'data-sn-text', attr: 'data-sn-attr', class: 'data-sn-class', show: 'data-sn-show', style: 'data-sn-style', model: 'data-sn-model', cmp: 'a component’s script' };

/**
 * What a server writes of a built page (`html`) from its early parts.
 * Null when the server could write nothing the page does not have already.
 */
export function serverHtml(html: string, early: EarlyParts, serverPart: (earlyRenderer: string) => ServerPart | null): Made | null {
  // an anchor whose content the HTML parser would move (a `<div>` in a `<p>`): the browser's
  const moved = new Set<number>();
  for (;;) {
    const made = template(html, early, serverPart, moved), bad = made && misplaced(made.body);
    if (!bad?.length) return made;
    const before = moved.size;
    for (const id of bad) moved.add(id);
    if (moved.size === before) return null;
  }
}

function template(html: string, early: EarlyParts, serverPart: (earlyRenderer: string) => ServerPart | null, moved: Set<number>): Made | null {
  const doc = parse(html) as N, { ir } = early;
  const attrs = (n: N): Record<string, string> => Object.fromEntries((n.attrs ?? []).map((a: N) => [(a.prefix ? a.prefix + ':' : '') + a.name, a.value]));
  const why = new Set<string>();
  /** the components' content, by a name of its own */
  const components: string[] = [];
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
  const bodies = new Map<number, Json[] | null>(), partial = new Set<number>(), parts: Parts = {};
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
      const n = list[i], def = defOf(n), before = some, state = def?.state ?? null;
      let made: Json[] = [];
      some = false;
      node(n, def, defOf, made, inside);
      // a text without an element, in place of the empty comment that holds its place
      const run = inside && def?.b.find((x) => x.k === 'text' && (n.nodeName === '#comment' || x.n === '+')), next = list[i + 1];
      if (run) {
        if (next?.nodeName === '#comment' && !next.data) i++;
        filled++;
        push(made, ['x', run.f!, list[i + 1]?.nodeName === '#text' ? 1 : 0]);
      }
      // a place of the page: what is left of it, not of the places in it
      if (!inside && def) { made = [['root', def.id!, some ? 1 : 0, made]]; some = before; } else some ||= before;
      if (state !== null) push(out, ...(made.every((x) => typeof x === 'string') ? made : [['state', '$s' + def!.sid, state, made, ...(def!.persist ? [1] : [])]])); else push(out, ...made);
    }
  };
  const node = (n: N, def: NodeDef | undefined, defOf: (n: N) => NodeDef | undefined, out: Json[], inside: boolean) => {
    const b = def?.b ?? [];
    if (n.nodeName === '#comment') {
      push(out, `<!--${n.data}-->`);
      for (const x of b) if (x.k !== 'text' || !inside) push(out, attempt(x, 'the page', (): Json => {
        if (def!.id != null && moved.has(def!.id) && !inside) left('the HTML parser would move its content out of the element it is in');
        if (x.k === 'if') return ['if', x.f!, body(x.x!), x.z != null ? body(x.z) : []];
        if (x.k === 'for') { const t = ir.templates[x.x!]; return ['for', x.f!, t?.item ?? 'item', t?.index ?? null, body(x.x!)]; }
        if (x.k === 'ch') return ['ch', x.f!, x.c!.map((c) => [ir.templates[c]?.item ?? 'item', body(c)])];
        // at the page's top level it is a node the early script finds itself
        return left('a text without an element');
      }));
      return;
    }
    if (!n.tagName) { push(out, serializeOuter(n)); return; }
    const a = attrs(n), on = `<${n.tagName}>`;
    const dyn: Json[] = [], classes: Json[] = [], styles: Json[] = [];
    // (a control's value: an empty one is as the page has it, another the early script writes)
    const own: Json[] = [];
    let text: Json | null = null, script: Json | null = null;
    const set = (name: string, e: number, url = false) => { dyn.push(['a', name, e, url ? n.tagName : 0, a[name] ?? null]); delete a[name]; };
    for (const x of b) if (x.f != null && !(x.k === 'text' && x.n === '+' && inside)) attempt(x, on, () => {
      const e = x.f!;
      if (x.k === 'text' && x.n !== '+') text = ['t', e, serialize(n)];
      else if (x.k === 'attr') set(x.n!, e, URL_ATTR.test(x.n!.toLowerCase()) || x.n!.toLowerCase().endsWith('srcset'));
      else if (x.k === 'show') { dyn.push(['h', e, a.hidden ?? null]); delete a.hidden; }
      else if (x.k === 'class') classes.push([x.n ?? null, e]);
      else if (x.k === 'style') styles.push([x.n!, e]);
      else if (x.k === 'cmp') {
        const file = early.renderers?.[x.n!], p = file && serverPart(file);
        if (!p) return left('its content is made in the browser');
        const code = around(p.fns, p.parts, p.body);
        if (!components.includes(code)) components.push(code);
        script = ['cmp', e, components.indexOf(code)];
      } else if (x.k === 'model' && x.p == null) own.push(['empty', e]); else left('the browser’s');
    });
    if (classes.length) { dyn.push(['c', a.class ?? '', classes]); delete a.class; }
    if (styles.length) { dyn.push(['s', a.style ?? '', styles]); delete a.style; }
    push(out, `<${n.tagName}`, ...(n.tagName === 'html' ? [TOLD] : []));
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
  // (whether this tab has rows cached from another page: a page's first visit, as the server sees it, has none)
  const fns = early.fns.map((x) => (x.startsWith('() => { for (const k of Object.keys(sessionStorage))') ? '() => true' : x));
  return { fns, body: out, parts, code: `(() => { const $C = [${components.join(', ')}]; return ${around(fns, parts, out)}; })()`, timed: fns.some(timed), filled, left: [...why] };
}

/** whether a function shows a date with a time (`date(v, style, time)`) */
function timed(code: string): boolean {
  if (!/\bdate\(/.test(code)) return false;
  const has = (n: N): boolean => !!n && typeof n === 'object' && ((n.type === 'CallExpression' && n.callee.name === 'date' && n.arguments.length > 2) || Object.values(n).some(has));
  return has(parseExpression(`(${code})`));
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
