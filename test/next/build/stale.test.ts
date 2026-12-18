// The app's own `import()` in the next back end's builds (build/stale.ts): each wrapped in rt/stale.ts's `imp`, so a chunk
// a deploy removed is a stale page. The browser side is test/vite/lazy.test.ts's.
import { expect, test } from 'vitest';
import { wrapImports } from '../../../src/next/build/stale.js';

test('each import() of a module wraps in imp, the import on the first line; none, or code that mentions one only in text, is left', () => {
  const code = `export async function heavy() {\n  const m = await import('../lib/heavy.ts');\n  return m.h() + (await import(\`./x/\${n}.js\`)).y;\n}\n`;
  const out = wrapImports(code)!;
  expect(out.split('\n')[0]).toBe('import { imp as sn$imp } from "@tiaforge-ui/sinter/next/stale";export async function heavy() {');
  expect(out).toContain("await sn$imp(import('../lib/heavy.ts'))");
  expect(out).toContain('(await sn$imp(import(`./x/${n}.js`))).y');
  expect(out.split('\n')).toHaveLength(code.split('\n').length);
  expect(wrapImports('export const a = 1;\n')).toBeNull();
  expect(wrapImports('// import(x) is how\nexport const s = "import(y)";\n')).toBeNull();
});

test('an import() inside another\'s argument is the outer one\'s', () => {
  expect(wrapImports('import(import("a").then(() => "b"));\n')).toBe('import { imp as sn$imp } from "@tiaforge-ui/sinter/next/stale";sn$imp(import(import("a").then(() => "b")));\n');
});
