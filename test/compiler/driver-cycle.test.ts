// @vitest-environment node
// The compiler's driver (index.ts → passes.ts → compile.ts) is in no import cycle. The phase modules call each other's
// functions and are mutually recursive by design, but the driver once took part in their cycle only for constants,
// tables, route state and `parseModule` it imported back from them, and a loader that turns the modules into CommonJS
// may not keep a binding live across a cycle (test/compiler/module-state.test.ts). The graph is of value imports:
// `import type` and inline `type` specifiers are left out, since they are gone at run time.
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';

const dir = resolve(__dirname, '../../src/compiler');
const DRIVER = ['index.ts', 'passes.ts', 'compile.ts'];

/** each module's value imports of the compiler's own modules */
function graph(): Map<string, string[]> {
  const g = new Map<string, string[]>();
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
    const text = readFileSync(join(dir, f), 'utf8');
    const to = [...text.matchAll(/^(?:import|export)\s+(type\s+)?(\{[^}]*\}|\*(?:\s+as\s+[\w$]+)?|[\w$]+(?:\s*,\s*\{[^}]*\})?)\s+from\s+'\.\/([\w-]+)\.js'/gm)]
      .filter((m) => !m[1] && !(m[2]!.startsWith('{') && m[2]!.slice(1, -1).split(',').every((s) => !s.trim() || /^type\s/.test(s.trim()))))
      .map((m) => `${m[3]}.ts`);
    g.set(f, [...new Set(to)]);
  }
  return g;
}

/** the shortest path of value imports from `from` back to itself, or null */
function cycleThrough(g: Map<string, string[]>, from: string): string[] | null {
  const back = new Map<string, string>(), queue = [from];
  for (let i = 0; i < queue.length; i++) {
    for (const t of g.get(queue[i]!) ?? []) {
      if (t === from) { const path = [queue[i]!]; while (path[0] !== from) path.unshift(back.get(path[0]!)!); return [...path, from]; }
      if (!back.has(t)) { back.set(t, queue[i]!); queue.push(t); }
    }
  }
  return null;
}

test('index.ts, passes.ts and compile.ts are in no cycle of value imports', () => {
  const g = graph();
  expect(DRIVER.filter((f) => !g.has(f))).toEqual([]);
  expect(DRIVER.flatMap((f) => { const c = cycleThrough(g, f); return c ? [c.join(' → ')] : []; })).toEqual([]);
});
