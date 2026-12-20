// Persisted models at mount (persist.ts `keepModel`), as the split's plan (plan.ts), the draw module (emit-draw.ts)
// and the first-render module (emit-dom.ts) see them: which states they make unknown at build time, and which take
// their stored values before the rest of the mount.
import type { Binding, NodeDef } from '../../ir.js';
import { parseExpression } from '../../compiler/parse.js';

/**
 * The states a persisted model writes at mount (persist.ts `keepModel`), added to `kept` (their values not known at
 * build time, as a persisted state's); true when one writes into an object a state holds (`$.$s1.mine.open = v`),
 * which may be another state's, copied (`{ mine: prefs }`), or an element of its list (`{ first: list[0] }`).
 * gen/emit-draw.ts `firstFrame` reads the first frame's state by the same rule.
 */
export function persistedModels(nodes: Array<{ b: Binding[] }>, fns: string[], kept: Set<number>): boolean {
  let deep = false;
  for (const nd of nodes) for (const b of nd.b) {
    if (b.k != 'model' || b.p == null || b.a == null) continue;
    for (const m of fns[b.a]!.matchAll(/\$\.\$s(\d+)\b(\??\.[A-Za-z_$][\w$]*|\[)?(\??\.[A-Za-z_$]|\[)?/g)) {
      kept.add(+m[1]!);
      // (`$.$sN.field` writes the field; anything deeper, or a computed member, writes into what the field holds)
      if (m[3] || m[2] == '[') deep = true;
    }
  }
  return deep;
}

/**
 * The persisted models of a page's roots `list` that take their stored values first, before the rest of the mount
 * (emit-dom.ts `emitNodes`, emit-draw.ts: each in its states, made then and kept on their elements): in document
 * order a branch before one would show what the state held before its value was written (the paint pass has no
 * effects to run it again: the wire pass would open it a frame later). Those that write into another state than their
 * own (an outer one), and, when a model writes into an object (`deep`, `persistedModels`), every one. By node index.
 */
export function modelsFirst(list: NodeDef[], fns: string[], deep: boolean): Map<number, Binding[]> {
  const out = new Map<number, Binding[]>();
  list.forEach((nd, i) => {
    if (nd.dl) return;
    const ms = nd.b.filter((b) => b.k == 'model' && b.p != null && b.a != null);
    if (!ms.length) return;
    const own = nd.state != null ? nd.sid : (nd.p ?? -1) >= 0 ? list[nd.p!]!.sid : -1;
    if (deep || ms.some((b) => [...fns[b.a!]!.matchAll(/\$\.\$s(\d+)\b/g)].some((m) => +m[1]! != own))) out.set(i, ms);
  });
  return out;
}

/** The state nodes around node `i` of `list` (its own first if it has one), outermost first. */
export const statesOf = (list: NodeDef[], i: number): number[] => {
  const out: number[] = [];
  for (let j: number | undefined = list[i]!.state != null ? i : list[i]!.p; j != null && j >= 0; j = list[j]!.p) out.unshift(j);
  return out;
};


/**
 * `$build` as the browser has it (undefined: the runtime's scope answers so for a name it does not know), written into
 * a function the draw and the split's plan read, as main's early file does (compiler/early-parts.ts `noBuild`): their
 * scopes take an unknown name for one the build cannot know, and an `if` over `!$build && open` would be painted
 * neither way.
 */
export function noBuild(code: string): string {
  if (!code.includes('$.$build')) return code;
  let ast: any;
  try { ast = parseExpression(code); } catch { return code; }
  const at: Array<[number, number]> = [];
  const visit = (n: any): void => {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'MemberExpression' && !n.computed && n.object.type === 'Identifier' && n.object.name === '$' && n.property.name === '$build') { at.push([n.start, n.end]); return; }
    for (const k of Object.keys(n)) { const v = n[k]; if (Array.isArray(v)) v.forEach(visit); else if (v && typeof v === 'object') visit(v); }
  };
  visit(ast);
  for (const [a, b] of at.sort((x, y) => y[0] - x[0])) code = code.slice(0, a) + '(void 0)' + code.slice(b);
  return code;
}
