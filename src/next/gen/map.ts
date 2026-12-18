// A generated module's source map (main's page module has one, compiler/sourcemap.ts `MappedLines`): each compiled
// function the module holds, found by its text, maps to where it was written in the HTML (`CompiledParts.sources`,
// with `sourcemap`), and each expression inlined into it to that expression. The generator writes a function's text as
// the compiler gave it (gen/index.ts `text`), wherever it puts it (a binding, a handler, a hoisted constant), so a search
// finds it; a text too short to tell apart (`MIN`) is left unmapped. Builds with `build.sourcemap` only.
import { vlq, type SourceMap } from '../../compiler/sourcemap.js';
import type { FnSources, SourcePos } from '../../compiler/types.js';

/** a function text shorter than this is not looked for: it may be any other code's */
const MIN = 12;

/**
 * The map of `code` back to the HTML, or null when no function of `fns` is in it. `self`: the module's own id, which the
 * rest of its code maps to (each line's start, and where a function ends, to that place in the module: what a bundler
 * maps a module without a map to), so the code the generator wrote stays the module's.
 */
export function pageMap(code: string, fns: readonly string[], sources: FnSources, self?: string): SourceMap | null {
  // (`src` null: the module's own place)
  const marks: Array<{ at: number; src: SourcePos | null }> = [];
  fns.forEach((f, i) => {
    const src = sources.fns[i];
    if (!src || f.length < MIN) return;
    const { parts, ...whole } = src;
    for (let at = code.indexOf(f); at >= 0; at = code.indexOf(f, at + f.length)) {
      marks.push({ at, src: whole });
      if (self !== undefined && at + f.length < code.length) marks.push({ at: at + f.length, src: null });
      for (const { at: k, len, ...pos } of parts ?? []) {
        marks.push({ at: at + k, src: pos });
        if (k + len < f.length) marks.push({ at: at + k + len, src: whole });
      }
    }
  });
  if (!marks.length) return null;
  if (self !== undefined) {
    // (each line's start: a mark at the same place as a function's start is the function's, which comes first)
    for (let at = 0; at >= 0 && at < code.length; at = code.indexOf('\n', at) + 1 || -1) marks.push({ at, src: null });
  }
  // (at one place: the last of the HTML's, an inlined part over its function, as main's map; else the module's own)
  marks.sort((a, b) => a.at - b.at || (a.src ? 1 : 0) - (b.src ? 1 : 0));
  const files = [...new Set(marks.map((m) => m.src?.file ?? self!))].sort(), index = new Map(files.map((f, i) => [f, i]));
  // (each offset's line and column, in one pass over the code)
  const rows: string[][] = [];
  let line = 0, start = 0, nl = code.indexOf('\n'), file = 0, sl = 0, sc = 0, genLine = -1, genCol = 0;
  for (const [k, m] of marks.entries()) {
    if (marks[k + 1]?.at === m.at) continue;
    while (nl >= 0 && nl < m.at) { line++; start = nl + 1; nl = code.indexOf('\n', start); }
    const col = m.at - start, f = index.get(m.src?.file ?? self!)!, l = m.src ? m.src.line - 1 : line, c = m.src ? m.src.col - 1 : col;
    if (line !== genLine) { genLine = line; genCol = 0; }
    (rows[line] ??= []).push(vlq(col - genCol) + vlq(f - file) + vlq(l - sl) + vlq(c - sc));
    genCol = col; file = f; sl = l; sc = c;
  }
  const mappings = Array.from(rows, (r) => (r ?? []).join(',')).join(';');
  return { version: 3, sources: files, sourcesContent: files.map((f) => (f === self ? code : sources.content[f] ?? '')), names: [], mappings };
}
