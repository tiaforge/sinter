// @vitest-environment node
// `keysOnly` (src/i18n-build.ts): a yes only where every identifier named like the import is the import or a message
// read, member names in interfaces and object types passed over, and an enum member named by a string like the import
// a no; and the specifier of `m` alone read as the messages. Where the answer is yes, the module runs as written and
// as rewritten (TypeScript removed by the build's transformer) and the two agree.
import { transformWithOxc } from 'vite';
import { describe, expect, test } from 'vitest';
import { inlineTexts, keysOnly } from '../../src/i18n-build.js';
import { m, state } from '../../src/messages.js';

const FROM = '@tiaforge-ui/sinter/messages';
const entries: Record<string, string> = { plain: 'Plain', hello: 'Hello {name}!', toString: 'A message named toString', call: 'Call' };
const s = state(); s.locale = s.base = 'en'; s.locales = ['en']; s.dicts.en = { ...entries };
const IMPORT = `import { m } from '${FROM}';\n`;
const other = { plain: () => 'the other module\'s' };

/** a module's `out`, as written and as rewritten; `imports`: its import lines (taken out to run it) */
async function both(body: string, imports = IMPORT) {
  const code = imports + body, id = '/x/mod.ts';
  const x = inlineTexts(code, id, (k) => (Object.hasOwn(entries, k) ? entries[k] : undefined), { ref: null });
  const run = async (c: string) => {
    const js = (await transformWithOxc(c.replace(imports, ''), id, { target: 'esnext', decorator: { legacy: true } } as never)).code.replace(/^export \{\s*\};?$/m, '').replace(/^export /gm, '');
    try { return { out: new Function('m', 'n', 'msg', 'getLocale', 'other', `"use strict";let out;${js}\n;return out;`)(m, m, m, () => state().locale, other) as unknown }; } catch (e) { return { threw: (e as Error).constructor.name }; }
  };
  return { yes: keysOnly(code, id), rewritten: x !== null, written: await run(code), early: x ? await run(x.code) : null };
}

describe('a member name in an interface or an object type is no binding; the rewrite beside it is right', () => {
  test.each([
    ['an optional member', 'interface X { m?: number }\nout = m.plain();'],
    ['a method and a getter signature', 'interface X { m(): void; get m(): number }\nout = m.plain();'],
    ['a mapped type\'s parameter', 'type T = { [m in "a"]: number };\nout = m.plain();'],
    ['a type literal on a parameter', 'const f = (o: { m: number }) => m.plain() + o.m;\nout = f({ m: 1 });'],
    ['a destructured parameter renamed, with its type', 'const f = ({ m: x }: { m: number }) => m.plain() + x;\nout = f({ m: 1 });'],
    ['an abstract member and a declared field', 'abstract class A { abstract m(): void; declare m2: number }\nout = m.plain() + typeof A;'],
    ['a class implementing the interface', 'interface X { m: number }\nclass A implements X { m = 1 }\nout = m.plain() + new A().m;'],
    ['an interface merged with a namespace', 'interface N { m: number }\nnamespace N { export const x = () => m.plain() }\nout = N.x() + m.plain();'],
    ['a type parameter\'s constraint and default', 'const f = <T extends { m: number } = { m: 1 }>(x: T) => m.plain();\nout = f({ m: 1 });'],
    ['`satisfies` an object type', 'out = (1 satisfies number | { m?: number }, m.plain());'],
    ['a `this` parameter\'s type', 'function g(this: { m: number }) { return m.plain() + this.m; }\nout = g.call({ m: 2 });'],
  ])('%s', async (_what, body) => {
    const r = await both(body);
    expect(r.yes && r.rewritten).toBe(true);
    expect(r.early).toEqual(r.written);
  });

  test.each([
    ['a computed member name', 'interface X { [m]: number }\nout = m.plain();'],
    ['an index signature\'s parameter', 'interface X { [m: string]: number }\nout = m.plain();'],
    ['`typeof m.key` in a type', 'type T = { n: typeof m.plain };\nout = m.plain();'],
    ['a template literal type', 'type T = `${typeof m extends object ? "a" : "b"}`;\nout = m.plain();'],
    ['a function type\'s parameter', 'let x: (m: number) => void;\nout = m.plain();'],
    ['an overload\'s parameter', 'function g(m: number): void;\nfunction g(x: any) { return m.plain(); }\nout = g(1);'],
    ['a shorthand destructured parameter', 'const f = ({ m }: { m: { plain(): string } }) => m.plain();\nout = f({ m: { plain: () => "local" } });'],
    ['an enum member', 'out = m.toString();\nenum E { m = 2, k = m.toString().length }'],
    ['a label', 'm: for (;;) { out = m.plain(); break m; }'],
  ])('a no: %s', async (_what, body) => {
    expect((await both(body)).yes).toBe(false);
  });
});

describe('only the specifier of `m` is the messages', () => {
  test.each<[string, string, string]>([
    ['`import { m, m as n }`', `import { m, m as n } from '${FROM}';\n`, 'out = m.plain() + n.call();'],
    ['`import { m as msg, getLocale as m }`', `import { m as msg, getLocale as m } from '${FROM}';\n`, 'out = msg.plain() + (m as any).call(null);'],
    ['two import statements', `import { m } from '${FROM}';\nimport { m as n, getLocale } from '${FROM}';\n`, 'out = m.plain() + n.call() + getLocale.call(null);'],
    ['`m` of another module beside `m as msg`', `import { m as msg } from '${FROM}';\nimport { m as other } from './other';\n`, 'out = msg.plain() + other.plain();'],
  ])('%s', async (_what, imports, body) => {
    // (run with `m` bound as the specifier's local name says: `getLocale as m` is the locale's function)
    const code = imports + body, id = '/x/mod.ts';
    const x = inlineTexts(code, id, (k) => (Object.hasOwn(entries, k) ? entries[k] : undefined), { ref: null });
    const run = async (c: string) => {
      const js = (await transformWithOxc(c.replace(imports, ''), id, { target: 'esnext' })).code.replace(/^export \{\s*\};?$/m, '');
      const locale = () => state().locale;
      return new Function('m', 'n', 'msg', 'getLocale', 'other', `"use strict";let out;${js}\n;return out;`)(imports.includes('getLocale as m') ? locale : m, m, m, locale, other) as unknown;
    };
    expect(x).not.toBeNull();
    expect(await run(x!.code)).toEqual(await run(code));
  });
});

describe('a binding whose name is no identifier: an enum member named by a string', () => {
  // `enum E { "m" = 2, … }` binds `m` in the enum's later initialisers; the member's name is a string, which a walk over
  // identifiers does not meet: with the same message called elsewhere in the module (its key known) it must still be a no
  test('`enum E { "m" = 2, k = m.toString().length }` in a module that also calls the message `toString`', async () => {
    const r = await both('const label = () => m.toString();\nenum E { "m" = 2, k = m.toString().length }\nout = E.k + "/" + label();');
    expect(r.yes).toBe(false);
    expect(r.written).toEqual({ out: '1/A message named toString' });
    expect(r.early ?? r.written).toEqual(r.written);
  });
  test('an enum member named by a string that is not the import\'s name: a yes, and the rewrite is right', async () => {
    const r = await both('const label = () => m.plain();\nenum E { "n-1" = 2, k = 3 }\nout = E.k + "/" + label();');
    expect(r.yes && r.rewritten).toBe(true);
    expect(r.early).toEqual(r.written);
  });
});
