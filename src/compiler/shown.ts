// `sinter({ embed: { html } })`, experimental: which embedded data a page only shows. A server that writes the page's content
// (src/server-template.ts) then leaves that data out of the page, which says everything twice otherwise, and the page module
// binds the places that show it once it has the data for another reason: a reload brought it.
import { mapFns, templatesOf, type Binding, type IR, type NodeDef } from '../ir.js';

/** a place's bindings that write what they read and nothing else; a component's script (`cmp`), when it does nothing until its props change */
const SHOWS = new Set<Binding['k']>(['text', 'attr', 'class', 'style', 'show', 'if', 'for', 'ch', 'cmp']);

/**
 * Marks the resources whose data the page only shows (`ResourceDef.sv`) and the bindings that show it (`Binding.sv`): read
 * nowhere else (a handler, a state, another request), in places without anything to act on that read no state. Gives the
 * placeholders of that data, those of the helpers' results the server made from it (`ir.cp`) too, and the places.
 * `idle`: whether a component's script does nothing until its props change.
 */
export function markShown(ir: IR, fns: readonly string[], idle: (b: Binding) => boolean): { ids: number[]; roots: number[] } | null {
  // (a component without state of its own has an empty one)
  const stateful = (n: NodeDef) => n.state !== undefined && fns[n.state] !== '($) => ({})';
  const bindings = (n: NodeDef): Binding[] => n.b.flatMap((b) => [b, ...templatesOf(b).flatMap((t) => inside(t))]);
  const seen = new Set<number>(), inside = (t: number): Binding[] => {
    if (seen.has(t)) return [];
    seen.add(t);
    return ir.templates[t]!.nodes.flatMap((n) => { if (stateful(n)) state = true; return bindings(n); });
  };
  let state = false;
  // the page's places that only show something, with what they read
  const places = new Map<NodeDef, { b: Binding[]; reads: Set<string> }>();
  for (const n of ir.roots) {
    seen.clear();
    state = stateful(n);
    const b = bindings(n), reads = new Set<string>();
    if (!b.length || state || b.some((x) => !SHOWS.has(x.k) || x.s || x.e || (x.k === 'cmp' && !idle(x)))) continue;
    // a path of the page, not a row's (`$i0`, `$p4`). The address and the language change seldom: the data is loaded then
    for (const d of b.flatMap((x) => (x.d ?? []) as string[])) if (/^\$(?:(?:r|meta|now)\b|s\d)/.test(d)) reads.add(/^\$(?:r|meta)\.([\w$]+)/.exec(d)?.[1] ?? '$');
    if (reads.size) places.set(n, { b, reads });
  }
  const shown = new Set(ir.resources.filter((r) => r.data != null && !r.fx && r.then == null && !r.paginate && !r.call && !r.each && r.body == null && r.cache == null && !(r.sch && ir.actions.length)).map((r) => r.name));
  let text = '';
  for (let before = -1; before !== shown.size;) {
    before = shown.size;
    for (const [n, p] of places) if ([...p.reads].some((x) => !shown.has(x))) places.delete(n);
    // every other function of the page
    const other = new Set<number>(), kept = new Set<number>(), add = (t: number) => { if (kept.has(t)) return; kept.add(t); for (const n of ir.templates[t]!.nodes) for (const b of n.b) templatesOf(b).forEach(add); };
    const roots = ir.roots.filter((n) => !places.has(n));
    for (const n of roots) for (const b of n.b) templatesOf(b).forEach(add);
    mapFns({ ...ir, roots, templates: ir.templates.map((t, i) => (kept.has(i) ? t : { id: i, nodes: [] })) }, (i) => { other.add(i); return i; });
    text = [...other].map((i) => fns[i]).join('\n') + JSON.stringify([ir.syncs, ir.actions]);
    if (/\$r\b(?!\.)/.test(text)) return null;
    for (const name of shown) {
      const x = name.replace(/\$/g, '\\$');
      if (new RegExp(`\\$(?:r|meta)\\.${x}(?![\\w$])|["'\`]${x}["'\`]`).test(text) || ![...places.values()].some((p) => p.reads.has(name))) shown.delete(name);
    }
  }
  if (!shown.size) return null;
  const ids: number[] = [];
  for (const r of ir.resources) if (shown.has(r.name)) { r.sv = 1; ids.push(r.data!); }
  // (a call's arguments are what its place reads)
  for (const [id, i, name] of ir.cp ?? []) if (!text.includes(`$q(${i}, ${JSON.stringify(name)}`)) ids.push(id);
  for (const [n, p] of places) for (const b of n.b) b.sv = [...p.reads];
  return { ids, roots: [...places.keys()].map((n) => n.id!) };
}
