// The audits' comparison (`SN_*_AUDIT=1`, which compile a page by two routes): a result as text, and the first place two
// such texts differ, thrown. A leaf: it imports nothing.

/** a result as an audit compares it: JSON, a function as `[fn]`, a map's or a set's entries as an array */
export const auditText = (r: unknown): string => JSON.stringify(r, (_, v) => (typeof v === 'function' ? '[fn]' : v instanceof Map ? [...v] : v instanceof Set ? [...v] : v));

/** the first top-level field of `x` whose text (`text` of the field alone) is not `y`'s */
export function differingField<T extends object>(x: T, y: T, text: (r: T) => string = auditText): string | undefined {
  return Object.keys(x).find((k) => text({ [k]: (x as Record<string, unknown>)[k] } as T) !== text({ [k]: (y as Record<string, unknown>)[k] } as T));
}

/**
 * Two routes' texts, which must be the same: at the first difference, `i`, throws `head(i)` and each side `width`
 * characters either side of it, after its label (the labels padded by the caller, as they line up)
 */
export function sameText(a: string, b: string, head: (i: number) => string, labels: readonly [string, string], width = 160): void {
  if (a === b) return;
  let i = 0;
  while (a[i] === b[i]) i++;
  throw new Error(`${head(i)}:\n  ${labels[0]} ${a.slice(Math.max(0, i - width), i + width)}\n  ${labels[1]} ${b.slice(Math.max(0, i - width), i + width)}`);
}
