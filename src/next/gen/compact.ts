// What the generator writes in a compact form (size lever 2, docs/proposals/next-backend.md §4.4): data the runtime
// reads, without what it never reads.
import type { PathTable } from '../../ir.js';

/**
 * The page's path table as the runtime reads it (CONTRACT.md "The path table"). The next runtime reads `p` and `k` in
 * `mark()` only, for the values of `{name}` segments above the written node: `k` keeps its `{name}` entries, `p` a
 * node's parent only where a `{name}` node is above it (a hole elsewhere: the walk up stops there). `r` and `x` as the
 * compiler wrote them. A dev build's table (with `n`, the dev module's segment names) is written whole.
 */
export function pathTable(ps: PathTable): string {
  if (ps.n) return JSON.stringify(ps);
  const named = new Set(Object.entries(ps.k ?? {}).filter(([, s]) => s[0] == '{').map(([n]) => +n));
  const above = (n: number): boolean => { const q = ps.p[n]!; return q >= 0 && (named.has(q) || above(q)); };
  const p = ps.p.map((q, n) => (named.size && above(n) ? String(q) : ''));
  while (p.length && !p[p.length - 1]) p.pop();
  const k = [...named].map((n) => `${JSON.stringify(String(n))}:${JSON.stringify(ps.k![n])}`);
  return `{"p":[${p.join(',')}]${k.length ? `,"k":{${k.join(',')}}` : ''},"r":${JSON.stringify(ps.r)},"x":${JSON.stringify(ps.x)}}`;
}
