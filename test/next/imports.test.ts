// @vitest-environment node
// The imports rule of the next back end (docs/proposals/next-backend.md §4.3): main's runtime never ships in a next
// page. What runs in the browser (src/next/rt/**, and the rest of src/next but gen/ and build/) reaches nothing of main's
// interpreter, by any value import, re-export or `import()`, however indirectly. Main's interpreter is defined
// mechanically: every file reachable from package.json's exports `./runtime` and `./runtime/*` (`.` is api.ts's
// facade), so a new main feature is covered without editing this rule; and by name, src/early*.ts, src/runtime/**
// and src/lean/** (PR #185's directory). Pure modules both back ends use live in src/shared/, which is allowed;
// type-only imports are too.
// src/next/gen/** and src/next/build/** run at build time, in Node: they may import the compiler (src/compiler/**,
// src/ir.ts, and whatever those reach), but import nothing of main's interpreter directly (the files forbidden by name,
// the package's runtime specifiers, and a file main's entries reach that the compiler does not), and no src/next/rt
// value (they emit its specifiers as strings).
import * as acorn from 'acorn';
import { tsPlugin } from '@sveltejs/acorn-typescript';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';

const root = resolve(__dirname, '../..');
const src = join(root, 'src');
const rel = (f: string) => relative(root, f).split('\\').join('/');

const parser = acorn.Parser.extend(tsPlugin() as never);

interface Edge { spec: string; dynamic: boolean }
/** A module's value imports: `import`, `export … from`, `import()`; `import type`, `export type` and all-type specifier lists left out. */
const importsCache = new Map<string, Edge[] | { error: string }>();
function importsOf(file: string): Edge[] | { error: string } {
  const hit = importsCache.get(file);
  if (hit) return hit;
  let out: Edge[] | { error: string };
  try {
    const ast = parser.parse(readFileSync(file, 'utf8'), { ecmaVersion: 'latest', sourceType: 'module', locations: true }) as any;
    const edges: Edge[] = [];
    const typeOnly = (n: any, kind: string) => n[kind] === 'type' || (n.specifiers?.length > 0 && n.specifiers.every((s: any) => s[kind] === 'type'));
    const visit = (n: any) => {
      if (!n || typeof n.type !== 'string') return;
      if (n.type === 'ImportDeclaration' && !typeOnly(n, 'importKind')) edges.push({ spec: n.source.value, dynamic: false });
      else if ((n.type === 'ExportNamedDeclaration' || n.type === 'ExportAllDeclaration') && n.source && !typeOnly(n, 'exportKind')) edges.push({ spec: n.source.value, dynamic: false });
      else if (n.type === 'ImportExpression') {
        const s = n.source;
        if (s.type === 'Literal' && typeof s.value === 'string') edges.push({ spec: s.value, dynamic: true });
        else if (s.type === 'TemplateLiteral' && !s.expressions.length) edges.push({ spec: s.quasis[0].value.cooked, dynamic: true });
        else edges.push({ spec: '', dynamic: true });
      }
      for (const k in n) {
        if (k === 'parent') continue;
        const v = n[k];
        if (Array.isArray(v)) v.forEach(visit);
        else if (v && typeof v === 'object' && typeof v.type === 'string') visit(v);
      }
    };
    visit(ast);
    out = edges;
  } catch (e) {
    out = { error: (e as Error).message };
  }
  importsCache.set(file, out);
  return out;
}

const walkTs = (d: string): string[] => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walkTs(join(d, e.name)) : /\.ts$/.test(e.name) ? [join(d, e.name)] : [])) : []);

/** A relative or absolute specifier as a file: `./x.js` is `./x.ts`, a directory its `index.ts`; null for a package. */
function resolveSpec(from: string, spec: string): string | null {
  if (!spec.startsWith('.') && !spec.startsWith('/')) return null;
  const base = resolve(dirname(from), spec);
  for (const f of [base.replace(/\.js$/, '.ts'), base, `${base}.ts`, join(base, 'index.ts')]) if (existsSync(f) && statSync(f).isFile()) return f;
  // a file that does not exist (yet): its path still decides whether it is forbidden by name
  return base.replace(/\.js$/, '.ts');
}

/** Every file reachable by value from `entries`, within the repository's src (packages are not followed). */
function reachable(entries: string[]): Set<string> {
  const seen = new Set<string>(), todo = [...entries];
  while (todo.length) {
    const f = todo.pop()!;
    if (seen.has(f) || !existsSync(f)) continue;
    seen.add(f);
    const edges = importsOf(f);
    if ('error' in edges) continue;
    for (const e of edges) { const t = e.spec && resolveSpec(f, e.spec); if (t) todo.push(t); }
  }
  return seen;
}

/** The package's entries that are main's interpreter and its features: `./runtime`, `./runtime/*`, as their sources. */
const mainEntries = (() => {
  const exp = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).exports as Record<string, string>;
  return Object.entries(exp)
    .filter(([k]) => k === './runtime' || k.startsWith('./runtime/'))
    .map(([, v]) => join(root, v.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts')));
})();

const shared = (f: string) => rel(f).startsWith('src/shared/');
/** main's interpreter: reachable from its entries (src/shared/ apart), and the files forbidden by name */
const reachedByMain = new Set([...reachable(mainEntries)].filter((f) => !shared(f)));
const byName = (f: string) => { const r = rel(f); return /^src\/early[^/]*\.ts$/.test(r) || r.startsWith('src/runtime/') || r.startsWith('src/lean/'); };
const forbiddenFile = (f: string) => !shared(f) && (reachedByMain.has(f) || byName(f));
const forbiddenSpec = (spec: string) => spec === '@tiaforge-ui/sinter' || spec.startsWith('@tiaforge-ui/sinter/runtime');
/** the compiler, as build-time code may import it: src/compiler/** and src/ir.ts, and everything they reach */
const compilerReach = reachable([...walkTs(join(src, 'compiler')), join(src, 'ir.ts')]);
/** what build-time code (src/next/gen, src/next/build) must not import directly */
const forbiddenDirect = (f: string) => byName(f) || (reachedByMain.has(f) && !compilerReach.has(f));

/**
 * What `files` reach that the rule forbids, as `chain -> offender` lines: each value import followed through any file
 * (in src/next or not) until it reaches a forbidden file or specifier, or an `import()` whose specifier is not a string.
 */
function violations(files: string[]): string[] {
  const out: string[] = [];
  const via = new Map<string, string>(), todo: string[] = [];
  const chain = (f: string): string => { const p = via.get(f); return p ? `${chain(p)} -> ${rel(f)}` : rel(f); };
  for (const f of files) { via.set(f, ''); todo.push(f); }
  const seen = new Set<string>();
  while (todo.length) {
    const f = todo.shift()!;
    if (seen.has(f)) continue;
    seen.add(f);
    if (!existsSync(f)) continue;
    const edges = importsOf(f);
    if ('error' in edges) { out.push(`${chain(f)}: cannot parse (${edges.error})`); continue; }
    for (const e of edges) {
      if (!e.spec) { out.push(`${chain(f)}: an import() whose specifier is not a string`); continue; }
      if (forbiddenSpec(e.spec)) { out.push(`${chain(f)} -> '${e.spec}'`); continue; }
      const t = resolveSpec(f, e.spec);
      if (!t) continue;
      if (forbiddenFile(t)) { out.push(`${chain(f)} -> ${rel(t)}`); continue; }
      if (!via.has(t)) via.set(t, f);
      todo.push(t);
    }
  }
  return out;
}

/**
 * What build-time `files` (src/next/gen, src/next/build) import directly that the rule forbids them, as `file -> offender`
 * lines: a file forbidden by name, one of main's interpreter the compiler does not reach, a forbidden specifier.
 */
function directViolations(files: string[]): string[] {
  return files.flatMap((f) => {
    const edges = importsOf(f);
    if ('error' in edges) return [`${rel(f)}: cannot parse (${edges.error})`];
    return edges.flatMap((e) => {
      if (!e.spec) return [];
      if (forbiddenSpec(e.spec)) return [`${rel(f)} -> '${e.spec}'`];
      const t = resolveSpec(f, e.spec);
      return t && forbiddenDirect(t) ? [`${rel(f)} -> ${rel(t)}`] : [];
    });
  });
}

const walk = walkTs;
/** build-time code: src/next/gen/** and src/next/build/** */
const buildTime = (f: string) => /^src\/next\/(gen|build)\//.test(rel(f));

describe('the imports rule (docs/proposals/next-backend.md §4.3)', () => {
  test('main\'s interpreter, as the rule computes it', () => {
    const names = [...reachedByMain].map(rel);
    expect(names).toContain('src/runtime/app.ts');
    expect(names).not.toContain('src/index.ts');
    expect(names).toContain('src/sse.ts');
    expect(names).toContain('src/early.ts');
    // reachable from main, but shared: allowed
    expect(names.filter((n) => n.startsWith('src/shared/'))).toEqual([]);
    expect([...reachable(mainEntries)].map(rel)).toContain('src/shared/url.ts');
    // every file main reaches parses (else what it imports would go unseen)
    expect([...reachable(mainEntries)].filter((f) => 'error' in importsOf(f)).map(rel)).toEqual([]);
  });

  test('src/next, but its build-time code, reaches nothing of main\'s interpreter', () => {
    const files = walk(join(src, 'next')).filter((f) => !buildTime(f));
    expect(files.map(rel)).toContain('src/next/rt/index.ts');
    expect(files.map(rel)).not.toContain('src/next/gen/index.ts');
    expect(violations(files)).toEqual([]);
  });

  test('src/next/gen and src/next/build import nothing of main\'s interpreter directly', () => {
    const files = walk(join(src, 'next')).filter(buildTime);
    expect(files.map(rel)).toContain('src/next/gen/index.ts');
    expect(directViolations(files)).toEqual([]);
    // the compiler is allowed, whatever it reaches (prerender.ts folds the built-in formatters with src/next/rt/helpers.ts)
    expect(compilerReach.has(join(src, 'next/rt/helpers.ts'))).toBe(true);
  });

  test('src/next/gen and src/next/build import no src/next/rt values (they emit its specifiers as strings)', () => {
    const rt = join(src, 'next/rt');
    const bad = [...walk(join(src, 'next/gen')), ...walk(join(src, 'next/build'))].flatMap((f) => {
      const edges = importsOf(f);
      return 'error' in edges ? [] : edges.flatMap((e) => { const t = e.spec && resolveSpec(f, e.spec); return t && t.startsWith(rt + '/') ? [`${rel(f)} -> ${rel(t)}`] : []; });
    });
    expect(bad).toEqual([]);
  });

  describe('planted imports (a temporary fixture, never committed)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sinter-imports-rule-'));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));
    /** writes fixture files; `@src/` in their text is the relative path to the repository's src */
    const plant = (files: Record<string, string>): string[] => Object.entries(files).map(([name, text]) => {
      const f = join(dir, name);
      writeFileSync(f, text.replaceAll('@src/', relative(dirname(f), src).split('\\').join('/') + '/'));
      return f;
    });

    test('a direct import of main\'s runtime fails', () => {
      const [f] = plant({ 'direct.ts': `import { mount } from '@src/runtime/app.js';\nexport const m = mount;\n` });
      expect(violations([f!])).toEqual([expect.stringMatching(/direct\.ts -> src\/runtime\/app\.ts$/)]);
    });

    test('a feature module reachable from ./runtime/* fails, though it is not under src/runtime', () => {
      const [f] = plant({ 'feature.ts': `export { default } from '@src/sse.js';\n` });
      expect(violations([f!])).toEqual([expect.stringMatching(/-> src\/sse\.ts$/)]);
    });

    test('a transitive import fails, with the chain that reaches it', () => {
      const [a] = plant({ 'a.ts': `import { b } from './b.js';\nexport const a = b;\n`, 'b.ts': `export * from '@src/early.js';\nexport const b = 1;\n` });
      expect(violations([a!])).toEqual([expect.stringMatching(/a\.ts -> .*b\.ts -> src\/early\.ts$/)]);
    });

    test('a dynamic import fails, and so does one of the branch\'s src/lean by name', () => {
      const [f] = plant({ 'dyn.ts': `export const x = () => import('@src/runtime/store.js');\nexport const y = () => import('@src/lean/rows.js');\nexport const z = (s: string) => import(s);\n` });
      const v = violations([f!]);
      expect(v).toHaveLength(3);
      expect(v.join('\n')).toMatch(/src\/runtime\/store\.ts/);
      expect(v.join('\n')).toMatch(/src\/lean\/rows\.ts/);
      expect(v.join('\n')).toMatch(/not a string/);
    });

    test('the package\'s own specifiers fail', () => {
      const [f] = plant({ 'pkg.ts': `import { mount } from '@tiaforge-ui/sinter/runtime';\nimport x from '@tiaforge-ui/sinter';\nexport const m = [mount, x];\n` });
      expect(violations([f!])).toHaveLength(2);
    });

    test('build-time code: the compiler and src/ir.ts are allowed, what reaches main\'s interpreter otherwise fails', () => {
      const [ok] = plant({ 'gen-ok.ts': [
        `import { compileParts } from '@src/compiler/index.js';`,
        `import { compactIR } from '@src/ir.js';`,
        `import { $k } from '@src/shared/keys.js';`,
        `import type { Env } from '@src/runtime/env.js';`,
        `import * as parse5 from 'parse5';`,
        `export const ok = [compileParts, compactIR, $k, parse5];`,
        `export type E = Env;`,
      ].join('\n') });
      expect(directViolations([ok!])).toEqual([]);
      // (the strict rule would refuse it: the compiler reaches main's runtime)
      expect(violations([ok!]).length).toBeGreaterThan(0);
      const [bad] = plant({ 'gen-bad.ts': [
        `import { date } from '@src/runtime/helpers.js';`,
        `import { early } from '@src/early.js';`,
        `import { rows } from '@src/lean/rows.js';`,
        `import feature from '@src/sse.js';`,
        `import { mount } from '@tiaforge-ui/sinter/runtime';`,
        `export const lazy = () => import('@src/runtime/store.js');`,
        `export const bad = [date, early, rows, feature, mount];`,
      ].join('\n') });
      const v = directViolations([bad!]);
      expect(v).toHaveLength(6);
      for (const x of ['src/runtime/helpers.ts', 'src/early.ts', 'src/lean/rows.ts', 'src/sse.ts', "'@tiaforge-ui/sinter/runtime'", 'src/runtime/store.ts']) expect(v.join('\n')).toContain(x);
    });

    test('src/shared, type-only imports and packages are allowed', () => {
      const [f] = plant({ 'ok.ts': [
        `import { readUrl } from '@src/shared/url.js';`,
        `import { $k } from '@src/shared/keys.js';`,
        `import type { Env } from '@src/runtime/env.js';`,
        `import { type App } from '@src/runtime/app.js';`,
        `export type { Feature } from '@src/runtime/app.js';`,
        `import { gzipSync } from 'node:zlib';`,
        `export const ok = [readUrl, $k, gzipSync];`,
        `export type E = Env | App;`,
      ].join('\n') });
      expect(violations([f!])).toEqual([]);
    });
  });
});
