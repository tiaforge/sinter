// build/once.ts: what of an app module runs once per document in a swap build (CONTRACT.md "Swaps", app modules),
// and what SN549 reads.
import { describe, expect, test } from 'vitest';
import { decided, once, onceKey, placeholder, PLACEHOLDER, scan } from '../../src/next/build/once.js';

describe('scan', () => {
  test('exports, effects and state', () => {
    expect(scan("import { a } from './a.js';\nexport function f() {}\nexport const X = 1, R = /x/i;\ndocument.addEventListener('k', f);\nexport { a as b };")).toEqual({
      exports: ['f', 'X', 'R', 'b'], effects: ["document.addEventListener('k', f);"], state: "document.addEventListener('k', f);",
    });
    expect(scan('export class A {}')!.state).toBe('export class A {}');
    expect(scan('export let n = 0;')!.state).toBe('export let n = 0;');
    expect(scan('const m = new Map();\nexport const get = (k) => m.get(k);')!.state).toBe('const m = new Map();');
    expect(scan('export const o = {};')!.state).toBe('export const o = {};');
    expect(scan('export const g = /x/g;')!.state).toBe('export const g = /x/g;');
    expect(scan("export * from './x.js';\nexport default function () {}")).toEqual({ exports: ['*', 'default'], effects: [], state: null });
  });
  test('state the document holds, a global\'s property, the build\'s own statements: none', () => {
    expect(scan('const m = (globalThis.app ??= new Map());\nconst s = self.x ??= {};\nconst n = navigator.userAgent;\nexport const f = () => m;')!.state).toBe(null);
    expect(scan('import { heard as sn$heard } from "x";\nsn$heard(["a"]);\n{const s=globalThis[Symbol.for("sinter.i18n")]??={};Object.assign(s,{})}\nexport const f = () => 1;')).toEqual({ exports: ['f'], effects: [], state: null });
  });
  test('a call of sinter\'s configure() is no effect (each page configures its own runtime), but is the module\'s', () => {
    expect(scan("import { configure as c } from '@tiaforge-ui/sinter';\nc({ request: [] });")).toEqual({ exports: [], effects: [], state: 'c({ request: [] });' });
    expect(scan("import { configure } from './mine.js';\nconfigure({});")!.effects).toEqual(['configure({});']);
  });
  test('not a module acorn reads: null', () => { expect(scan('let x: number = 1;')).toBe(null); });
});

describe('once', () => {
  const run = (code: string, k: string, ctx: Record<string, unknown>) => {
    // (as the chunk decides it: once)
    const body = code.replace(PLACEHOLDER, (_, x: string) => decided(x, true)).replace(/^import .*$/gm, '');
    new Function('self', 'configure', 'document', body)(ctx, ctx.configure, ctx.document);
  };
  test('the body behind its guard, the imports at the top, lines where they were; runs once per document', () => {
    const k = onceKey('src/islands.js');
    const code = "import { a } from './a.js';\nconst n = 1;\n\ndocument.addEventListener('k', () => a + n);\nexport {};\n";
    const out = once(code, k)!;
    expect(out).toBe(`import { a } from './a.js';\nif (!${placeholder(k)}) { const n = 1;\n\ndocument.addEventListener('k', () => a + n);\n}\n`);
    const added: string[] = [], ctx = { document: { addEventListener: (t: string) => added.push(t) } };
    run(out, k, ctx);
    run(out, k, ctx);
    expect(added).toEqual(['k']);
  });
  test('the placeholder and both decisions are the same length (the chunk\'s map stays right)', () => {
    const k = onceKey('a.js');
    expect(k).toMatch(/^[0-9a-f]{6}$/);
    expect(decided(k, true)).toHaveLength(placeholder(k).length);
    expect(decided(k, false)).toHaveLength(placeholder(k).length);
    expect(placeholder(k)).toMatch(new RegExp(`^${PLACEHOLDER.source}$`));
    // (per page: the body runs each time)
    expect(`if (!${decided(k, false)}) x();`).toMatch(/^if \(!0 +\) x\(\);$/);
  });
  test('configure() in a once module: its options kept, each later copy configures its own runtime with them', () => {
    const k = onceKey('src/setup.js');
    const out = once("import { configure } from '@tiaforge-ui/sinter';\nconst mw = (r, n) => n(r);\nconfigure({ request: [mw] });\n", k)!;
    const pages: unknown[][] = [], ctx: Record<string, unknown> = {};
    for (let i = 0; i < 3; i++) { const got: unknown[] = []; pages.push(got); ctx.configure = (o: unknown) => got.push(o); run(out, k, ctx); }
    // the first page's options, on every page's runtime
    expect(pages.map((p) => p.length)).toEqual([1, 1, 1]);
    expect(pages[1]![0]).toBe(pages[0]![0]);
    expect(pages[2]![0]).toBe(pages[0]![0]);
  });
  test('a module with exports, or with nothing after its imports: null', () => {
    expect(once("export const a = 1;\nf();", 'abcdef')).toBe(null);
    expect(once("import './x.js';", 'abcdef')).toBe(null);
  });
  test('an import after the body moves to the top (an import in a block is no module)', () => {
    const out = once("f();\nimport './x.js';\ng();\n", 'abcdef')!;
    expect(out).toMatch(/^import '\.\/x\.js'; if \(!__SN_ONCE_abcdef_+\) \{ f\(\);\n {16}\ng\(\);\n\}\n$/);
  });
});
