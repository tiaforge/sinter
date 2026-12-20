// @vitest-environment node
// The imports rule (docs/proposals/next-backend.md §4.3, as it stands since main's runtime was removed): what runs in the
// browser is src/next/rt/** and the package's browser entries (`.`, `./ws`, `./retry`, `./runtime/lazy`,
// `./runtime/components`: facades over src/next/rt), and it reaches, by any value import, re-export or `import()`,
// however indirectly, only src/next/rt/** and src/shared/** (pure modules the build uses too): never the compiler,
// the build, Node or another package. Type-only imports are allowed. Main's runtime stays gone: src/runtime/**,
// src/early*.ts, src/lean/** and src/runtime-entry.ts do not exist, nor do the package exports `./runtime` and
// `./runtime/*` but the two facades.
// src/next/gen/** and src/next/build/** run at build time, in Node: they import no src/next/rt value (they emit its
// specifiers as strings).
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

const walk = (d: string): string[] => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : /\.ts$/.test(e.name) ? [join(d, e.name)] : [])) : []);

/** A relative or absolute specifier as a file: `./x.js` is `./x.ts`, a directory its `index.ts`; null for a package. */
function resolveSpec(from: string, spec: string): string | null {
  if (!spec.startsWith('.') && !spec.startsWith('/')) return null;
  const base = resolve(dirname(from), spec);
  for (const f of [base.replace(/\.js$/, '.ts'), base, `${base}.ts`, join(base, 'index.ts')]) if (existsSync(f) && statSync(f).isFile()) return f;
  // a file that does not exist (yet): its path still decides whether it is allowed
  return base.replace(/\.js$/, '.ts');
}

/** The package's export map, as sources: `./dist/x.js` is `src/x.ts`. */
const exportsMap = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).exports as Record<string, string>;
const source = (target: string) => join(root, target.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts'));
/** The package's entries that run in the browser: facades over src/next/rt. */
const BROWSER_KEYS = ['.', './ws', './retry', './runtime/lazy', './runtime/components'];
const browserEntries = BROWSER_KEYS.map((k) => source(exportsMap[k]!));

/** What browser code may reach: src/next/rt/** and src/shared/**. */
const allowedInBrowser = (f: string) => /^src\/(next\/rt|shared)\//.test(rel(f));
/** main's runtime, by name: none of it may come back */
const byName = (f: string) => { const r = rel(f); return /^src\/early[^/]*\.ts$/.test(r) || r.startsWith('src/runtime/') || r.startsWith('src/lean/') || r === 'src/runtime-entry.ts'; };

/**
 * What browser `files` reach that the rule forbids, as `chain -> offender` lines: each value import followed until it
 * reaches a file outside src/next/rt and src/shared, a package (`node:` included), or an `import()` whose specifier is
 * not a string. `files` themselves may be entries outside those directories (the facades).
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
    if (!existsSync(f)) { out.push(`${chain(f)}: no such file`); continue; }
    const edges = importsOf(f);
    if ('error' in edges) { out.push(`${chain(f)}: cannot parse (${edges.error})`); continue; }
    for (const e of edges) {
      if (!e.spec) { out.push(`${chain(f)}: an import() whose specifier is not a string`); continue; }
      const t = resolveSpec(f, e.spec);
      if (!t) { out.push(`${chain(f)} -> '${e.spec}'`); continue; }
      if (!allowedInBrowser(t)) { out.push(`${chain(f)} -> ${rel(t)}`); continue; }
      if (!via.has(t)) via.set(t, f);
      todo.push(t);
    }
  }
  return out;
}

describe('the imports rule (docs/proposals/next-backend.md §4.3)', () => {
  test('the package\'s exports have sources; its browser entries are among them', () => {
    for (const k of BROWSER_KEYS) expect(exportsMap[k], k).toBeDefined();
    for (const [k, v] of Object.entries(exportsMap)) expect(k.includes('*') ? existsSync(dirname(source(v))) : existsSync(source(v)), k).toBe(true);
    // generated pages import `@tiaforge-ui/sinter/next/<module>`: src/next/rt
    expect(source(exportsMap['./next/*']!)).toBe(join(src, 'next/rt/*.ts'));
  });

  test('main\'s runtime is gone, and stays out of the export map', () => {
    expect(walk(src).filter(byName).map(rel)).toEqual([]);
    expect(Object.keys(exportsMap).filter((k) => k === './runtime' || k.startsWith('./runtime/'))).toEqual(['./runtime/lazy', './runtime/components']);
  });

  test('src/next/rt and the browser entries reach only src/next/rt and src/shared', () => {
    const files = [...walk(join(src, 'next/rt')), ...browserEntries];
    expect(files.map(rel)).toContain('src/next/rt/index.ts');
    expect(violations(files)).toEqual([]);
  });

  test('src/next/gen and src/next/build import no src/next/rt values (they emit its specifiers as strings)', () => {
    const rt = join(src, 'next/rt');
    const files = [...walk(join(src, 'next/gen')), ...walk(join(src, 'next/build'))];
    expect(files.map(rel)).toContain('src/next/gen/index.ts');
    const bad = files.flatMap((f) => {
      const edges = importsOf(f);
      return 'error' in edges ? [`${rel(f)}: cannot parse (${edges.error})`] : edges.flatMap((e) => { const t = e.spec && resolveSpec(f, e.spec); return t && t.startsWith(rt + '/') ? [`${rel(f)} -> ${rel(t)}`] : []; });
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

    test('a direct import of build-time code fails', () => {
      const [f] = plant({ 'direct.ts': `import { compileParts } from '@src/compiler/index.js';\nexport const c = compileParts;\n` });
      expect(violations([f!])).toEqual([expect.stringMatching(/direct\.ts -> src\/compiler\/index\.ts$/)]);
    });

    test('a transitive import fails, with the chain that reaches it', () => {
      const [a] = plant({ 'a.ts': `import { b } from './b.js';\nexport const a = b;\n`, 'b.ts': `export * from '@src/next/rt/retry.js';\nexport * from '@src/next/build/plugin.js';\nexport const b = 1;\n` });
      // (the fixture's own files are outside src/next/rt: a.ts reaching b.ts is already one)
      expect(violations([a!]).some((v) => /a\.ts -> .*b\.ts$/.test(v))).toBe(true);
      const [b] = plant({ 'b.ts': `export * from '@src/next/rt/retry.js';\nexport * from '@src/next/build/plugin.js';\nexport const b = 1;\n` });
      expect(violations([b!])).toEqual([expect.stringMatching(/b\.ts -> src\/next\/build\/plugin\.ts$/)]);
    });

    test('a dynamic import fails, and so does one whose specifier is not a string', () => {
      const [f] = plant({ 'dyn.ts': `export const x = () => import('@src/vite.js');\nexport const z = (s: string) => import(s);\n` });
      const v = violations([f!]);
      expect(v).toHaveLength(2);
      expect(v.join('\n')).toMatch(/src\/vite\.ts/);
      expect(v.join('\n')).toMatch(/not a string/);
    });

    test('packages fail: the package\'s own specifiers, Node\'s', () => {
      const [f] = plant({ 'pkg.ts': `import x from '@tiaforge-ui/sinter';\nimport { readFileSync } from 'node:fs';\nexport const m = [x, readFileSync];\n` });
      expect(violations([f!])).toHaveLength(2);
    });

    test('src/next/rt, src/shared and type-only imports are allowed', () => {
      const [f] = plant({ 'ok.ts': [
        `import { readUrl } from '@src/shared/url.js';`,
        `import { $k } from '@src/shared/keys.js';`,
        `import { retry } from '@src/next/rt/retry.js';`,
        `import type { CompileResult } from '@src/compiler/types.js';`,
        `import { type PageResult } from '@src/next/build/plugin.js';`,
        `export type { SinterOptions } from '@src/vite.js';`,
        `export const ok = [readUrl, $k, retry];`,
        `export type E = CompileResult | PageResult;`,
      ].join('\n') });
      expect(violations([f!])).toEqual([]);
    });
  });
});
