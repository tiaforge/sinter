// The app's own `import()` on the next back end (rt/stale.ts): in the first-render and rest scripts' builds, each dynamic
// import of an app module (not a package's, not the runtime's, not the generated page modules': their loaders are
// lazy.ts's) becomes `imp(import(…))`, so a chunk a deploy removed is a stale page, as main's call.ts reports it. A
// normal-phase plugin: the module is JavaScript by then (TypeScript stripped).
// Node only. Imports no compiler or rt values (the imports rule, §4.3).
import { parse } from 'acorn';
import { simple } from 'acorn-walk';
import type { Plugin } from 'vite';
import { RT } from '../gen/imports.js';

/** What a wrapped module imports first (on its first line: the lines below keep their numbers). */
const HEAD = `import { imp as sn$imp } from ${JSON.stringify(RT + 'stale')};`;

/** `code` with each `import(…)` as `sn$imp(import(…))`; null when it has none (or does not parse). */
export function wrapImports(code: string): string | null {
  if (!/\bimport\s*\(/.test(code)) return null;
  let ast;
  try { ast = parse(code, { ecmaVersion: 'latest', sourceType: 'module' }); } catch { return null; }
  const at: Array<[number, number]> = [];
  simple(ast, { ImportExpression(n) { at.push([n.start, n.end]); } });
  if (!at.length) return null;
  let out = code;
  // (from the end, so the earlier offsets stay; an `import()` inside another's argument is left: the outer one's)
  const outer = at.filter(([s, e]) => !at.some(([s2, e2]) => s2 < s && e <= e2));
  for (const [s, e] of outer.sort((a, b) => b[0] - a[0])) out = `${out.slice(0, s)}sn$imp(${out.slice(s, e)})${out.slice(e)}`;
  return HEAD + out;
}

/** The plugin; `skip`: a module that is not the app's (the generated page modules, the runtime's). */
export function stalePlugin(skip: (id: string) => boolean): Plugin {
  return {
    name: 'sinter:next-stale',
    transform(code, id) {
      if (id.startsWith('\0') || id.includes('/node_modules/') || skip(id) || !/\.[cm]?[jt]sx?$/.test(id.replace(/[?#].*$/, ''))) return null;
      const w = wrapImports(code);
      return w === null ? null : { code: w, map: null };
    },
  };
}
