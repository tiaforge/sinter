// Small pieces of the IR as the passes write it: paths as strings (`strs`), a binding without its empty fields and its
// runtime flags (`binding`, `usesEl`), pagination's parameters, cursor and start, the ids of a kept element's nodes, a
// text's hash, a nested list's item schema. A leaf: the passes import it, and it imports none of them.
import type * as acorn from 'acorn';
import { freeRefs, parseExpression } from './parse.js';
import type { ExprResult } from './expr.js';
import { deref, properties } from './openapi.js';
import type { Binding, EarlyIR, Paginate, PathRef } from '../ir.js';

/** the compiler's IR holds paths as strings (the page module's holds node ids) */
export const strs = (x: PathRef[] | undefined) => (x ?? []) as string[];

/** an old cursor (`{uid}`, `{ before: id }`, its fields bare) as the cursor of `$item`: `{ uid: $item.uid }` */
export function itemCursor(text: string): string {
  let ast: acorn.Expression;
  try { ast = parseExpression(text); } catch { return text; }
  const edits: Array<[number, number, string]> = [];
  // the fields are its free names: not a name a function in it binds (`tags.map((id) => id)`)
  freeRefs(ast, (id, shorthand) => {
    if (id.name.startsWith('$')) return;
    if (shorthand) edits.push([shorthand.start, shorthand.end, `${id.name}: $item.${id.name}`]);
    else edits.push([id.start, id.end, `$item.${id.name}`]);
  });
  let out = text;
  for (const [a, b, t] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + t + out.slice(b);
  return out;
}

export function paginateParams(p: Paginate, cursor: string | undefined): string[] {
  const out = [p.sizeParam];
  if (p.mode === 'numbered') out.push(p.skipParam ?? p.pageParam);
  else {
    out.push(p.directionParam);
    if (p.skipParam) out.push(p.skipParam);
    if (cursor) {
      try {
        const ast = parseExpression(cursor) as acorn.Expression;
        if (ast.type === 'ObjectExpression') for (const x of ast.properties) {
          if (x.type === 'Property' && !x.computed) out.push(x.key.type === 'Identifier' ? x.key.name : String((x.key as acorn.Literal).value));
        }
      } catch { /* reported where the cursor is compiled */ }
    }
  }
  return out;
}

/** Flags for the runtime: `e` when the expression reads `$el`, `i` when it reads a loop index. */
export const usesEl = (r: ExprResult): Pick<Binding, 'e' | 'i'> => ({ ...(r.usesEl ? { e: 1 as const } : {}), ...(r.usesIndex ? { i: 1 as const } : {}) });

export function binding(b: Binding): Binding {
  const out: Binding = { k: b.k };
  for (const key of ['f', 'd', 'n', 'q', 'm', 'x', 'a', 'y', 'z', 'c', 'w', 'p', 'e', 'i', 'ms', 's', 'g', 'r'] as const) {
    const v = b[key];
    if (v === undefined || (Array.isArray(v) && v.length === 0 && key !== 'd')) continue;
    (out as unknown as Record<string, unknown>)[key] = v;
  }
  if (out.d && out.d.length === 0) delete out.d;
  return out;
}

/** The item schema of a nested list: the list under `fields` of an item of `schema` (any of them), its items. */
export function nestedSchema(doc: unknown, schema: unknown, fields: string[]): unknown {
  for (const f of fields) {
    const props = properties(doc, schema);
    if (!props.has(f)) continue;
    const list = deref(doc, props.get(f)) as { items?: unknown } | null;
    if (list?.items) return list.items;
  }
  return null;
}

/** the ids of a kept element's nodes: a range of its own, from its name, past any page's own numbering */
export const KEPT_IDS = 1000;
export const keptBase = (name: string) => {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  return 1_000_000 + ((h >>> 0) % 1000) * KEPT_IDS;
};
export const hashText = (t: string) => {
  let h = 2166136261;
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
};

/**
 * the early file's and the next-page data's `model` (paginate) start: page n's parameters are the first page's with `k`
 * set (the page, or with `params.offset` the items to skip); `model` is for numbered lists, whose pages all send the same
 * parameters in the same order (`pageParams`)
 */
export function startOf(cfg: Paginate, f: number): NonNullable<NonNullable<EarlyIR['res']>[number]['sp']> {
  const k = cfg.skipParam ?? cfg.pageParam;
  return { f, k, s: cfg.size, ...(cfg.skipParam ? { o: 1 as const } : {}) };
}
