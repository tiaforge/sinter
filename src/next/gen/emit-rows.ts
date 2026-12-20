// Row code for a list's simple templates (docs/proposals/next-backend.md §1.4, §2.3; task 1.21): `ListDef.r`, the
// runtime's `RowCode` (src/next/rt/list.ts). A simple template's rows have no effect: the list's one watcher writes
// their values through dom.ts's value writers, in the paint pass and after it alike.
//
// Simple: every bound node of the template is an element (no anchor: no branch, choice, nested list or text run), no
// state scope, persisted state, dialog or `$el`, and its bindings are value writers (text, attr, class, style, show,
// prop) or handlers (task 1.10's), at most 32 values. Other templates take the generic path: their list gets the
// dependency nodes of the row's bindings, its nested templates' included (`ListDef.d`), so a mark that reaches a row
// painted and not wired yet wires that row.
import type { Binding, TemplateDef } from '../../ir.js';
import { reachable, type Cx } from './emit-dom.js';
import { handlerCalls, handles } from './emit-act.js';

/** The value writer (dom.ts) of each simple binding kind. */
const WRITER: Record<string, string> = { text: 'setText', attr: 'setAttr', class: 'setClass', style: 'setStyle', show: 'setShow', prop: 'setProp' };

/**
 * Row code of template `t` as a `RowCode` literal, or null when it is not simple. `find` gets the first node of a
 * row's content and gives the node of each value (main's `NodeDef.path`: the first step counts siblings, each further
 * step child indexes; a simple template has no anchor, so the steps are plain).
 */
export function rowCode(cx: Cx, t: TemplateDef): string | null {
  const vals: Array<[number[], Binding]> = [];
  for (const nd of t.nodes) {
    if (nd.tag == '#' || nd.state != null || nd.persist || nd.dl) return null;
    for (const b of nd.b) {
      if (b.k == 'on') continue;
      if (!WRITER[b.k] || b.e) return null;
      vals.push([nd.path!, b]);
    }
  }
  if (vals.length > 32) return null;

  // find: a local per node reached, each from the nearest node found before it (an earlier sibling, else its parent)
  const n = cx.first ??= cx.name('n'), locals = new Map<string, string>(), lines: string[] = [];
  let k = 0;
  const node = (path: number[]): string => {
    const key = path.join();
    let l = locals.get(key);
    if (l) return l;
    const last = path[path.length - 1]!;
    // an earlier sibling already found
    let from = '', steps = last;
    for (let i = last - 1; i >= 0 && !from; i--) {
      const s = locals.get([...path.slice(0, -1), i].join());
      if (s) { from = s; steps = last - i; }
    }
    if (!from) from = path.length == 1 ? (steps = last, n) : `${node(path.slice(0, -1))}.firstChild`;
    if (from == n && !steps) return n;
    l = `${'abcdefghijklmopqrstuvwxyz'[k % 25]}${k++ >= 25 ? k : ''}`;
    lines.push(`${l} = ${from}${'.nextSibling'.repeat(steps)}`);
    locals.set(key, l);
    return l;
  };
  const found = vals.map(([path]) => node(path));
  const find = lines.length ? `(${n}) => { const ${lines.join(', ')}; return [${found.join(', ')}]; }` : `(${n}) => [${found.join(', ')}]`;

  const masks: Record<number, number> = {};
  const values = vals.map(([, b], i) => {
    for (const d of b.d ?? []) masks[d as number] = (masks[d as number] ?? 0) | (1 << i);
    const name = b.k == 'style' ? (b.g != null ? cx.ir.sg![b.g] : b.n) : b.k == 'class' ? b.n ?? '' : b.n;
    return `[${cx.im.rt('dom', WRITER[b.k]!)}, ${cx.fn(b.f!)}${name != null ? `, ${JSON.stringify(name)}` : ''}]`;
  });
  // handlers (task 1.10, `RowCode.h`): each element that has some marked with its id and the row's scope
  const hs = t.nodes.filter(handles).flatMap((nd) => handlerCalls(cx, nd, `${cx.im.rt('dom', 'at')}(${n}, ${JSON.stringify(nd.path)})`, '$'));
  const h = hs.length ? `, (${n}, $) => { ${hs.join(' ')} }` : '';
  // selection values (`RowCode[4]`, the compiler's `Binding.s`): by dependency node of the outer side alone, their bits
  const sd: Record<number, number> = {}, sv: string[] = [];
  vals.forEach(([, b], i) => {
    if (!b.s) return;
    for (const d of b.s.d) sd[d as number] = (sd[d as number] ?? 0) | (1 << i);
    sv.push(`[${i}, ${cx.fn(b.s.r)}, ${cx.fn(b.s.o)}]`);
  });
  const s = sv.length ? `${h || ', 0'}, [${JSON.stringify(sd)}, [${sv.join(', ')}]]` : h;
  if (sv.length) cx.flags = (cx.flags ?? 0) | 1;
  return `[${find}, [${values.join(', ')}], ${JSON.stringify(masks)}${s}]`;
}

/** The dependency nodes of template `t`'s bindings and of every template it renders (`ListDef.d`), in order. */
export function rowDeps(cx: Cx, t: number): number[] {
  const ts = reachable({ ...cx.ir, roots: [{ tag: '#', b: [{ k: 'if', x: t }] }] }), d = new Set<number>();
  for (const i of ts) for (const nd of cx.ir.templates[i]!.nodes) for (const b of nd.b) if (b.k != 'on') for (const x of b.d ?? []) d.add(x as number);
  return [...d].sort((a, b) => a - b);
}
