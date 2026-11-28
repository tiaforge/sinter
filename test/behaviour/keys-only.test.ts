// @vitest-environment node
// `keysOnly` (src/i18n-build.ts), the yes/no that lets an early module's messages be rewritten: a yes while another
// binding of the name is in scope would let `inlineTexts` rewrite a use that is no message. Every second binding here is
// a no; where the answer is a yes, the module runs as written and as rewritten (TypeScript removed by the transformer
// the build uses) and the two agree.
import { transformWithOxc } from 'vite';
import { describe, expect, test } from 'vitest';
import { inlineTexts, keysOnly } from '../../src/i18n-build.js';
import { m, state } from '../../src/messages.js';

const FROM = '@tiaforge-ui/sinter/messages';
const entries: Record<string, string> = { plain: 'Plain', hello: 'Hello {name}!', toString: 'A message named toString', call: 'Call' };
const s = state(); s.locale = s.base = 'en'; s.locales = ['en']; s.dicts.en = { ...entries };
const IMPORT = `import { m } from '${FROM}';\n`;

describe('another binding of `m` in scope is a no', () => {
  test.each([
    ['a parameter', 'export const f = (m: { plain(): string }) => m.plain();'],
    ['a destructured local', 'export const f = (o: any) => { const { m } = o; return m.plain(); };'],
    ['a renamed destructured local', 'export const f = (o: any) => { const { x: m } = o; return m.plain(); };'],
    ['an array pattern', 'export const f = (o: any) => { const [m] = o; return m.plain(); };'],
    ['a catch binding', 'export const f = () => { try { throw 0; } catch (m: any) { return m.plain(); } };'],
    ['a function named m', 'export const f = () => { function m() {} m.plain = () => "x"; return m.plain(); };'],
    ['a named function expression', 'export const f = function m(): string { return (m as any).plain(); };'],
    ['a class named m', 'export const f = () => { class m { static plain() { return "x"; } } return m.plain(); };'],
    ['a var hoisted from an inner block', 'export const f = () => { if (1) { var m: any = { plain: () => "x" }; } return m.plain(); };'],
    ['a for-of binding', 'export const f = (xs: any[]) => { for (const m of xs) return m.plain(); };'],
    ['a for-in binding', 'export const f = (xs: any) => { for (var m in xs) return (m as any).plain(); };'],
    ['a label and a variable', 'export const f = () => { m: { let m: any = { plain: () => "x" }; return m.plain(); } };'],
    ['a namespace named m', 'export namespace N { export namespace m { export const plain = () => "x"; } export const f = () => m.plain(); }'],
    ['an enum named m', 'export namespace N { export enum m { plain } export const f = () => m.plain; }'],
    ['a namespace member', 'export namespace N { export const m = { plain: () => "x" }; export const f = () => m.plain(); }'],
    ['an import alias in a namespace', 'namespace O { export const x = { plain: () => "x" }; }\nexport namespace N { import m = O.x; export const f = () => m.plain(); }'],
    ['a parameter property', 'export class C { constructor(public m: { plain(): string }) { m.plain(); } }'],
    ['a default parameter reading an earlier one', 'export const f = (m: any, x = m.plain()) => x;'],
    ['a class static block local', 'export class C { static { const m: any = { plain: () => "x" }; m.plain(); } }'],
  ])('%s', (_what, body) => {
    expect(keysOnly(IMPORT + body, '/x/mod.ts')).toBe(false);
  });
});

/** a module's `out`, as written and as rewritten */
async function both(body: string, imports = IMPORT) {
  const code = imports + body, id = '/x/mod.ts';
  const x = inlineTexts(code, id, (k) => (Object.hasOwn(entries, k) ? entries[k] : undefined), { ref: null });
  const run = async (c: string) => {
    const js = (await transformWithOxc(c.replace(imports, ''), id, { target: 'esnext' })).code.replace(/^export \{\s*\};?$/m, '');
    try { return { out: new Function('m', 'getLocale', `"use strict";let out;${js}\n;return out;`)(m, () => state().locale) as unknown }; } catch (e) { return { threw: (e as Error).constructor.name }; }
  };
  return { yes: keysOnly(code, id), rewritten: x?.code.replace(imports, '') ?? null, written: await run(code), early: x ? await run(x.code) : null };
}

describe('an enum member read by its bare name in a later initializer', () => {
  // an enum's members are in scope by their bare names in the enum's later initialisers: a member `m` is another binding
  // of the name, and a message named `toString` must not be written in for `m.toString()`
  test('an enum member `m` read by its bare name in a later member, where a message has that property\'s name', async () => {
    const r = await both('enum E { m = 2, k = m.toString().length }\nout = E.k;');
    expect(r.written).toEqual({ out: 1 });
    expect(r.early ?? r.written).toEqual(r.written);
  });
  test('the same where the module also calls that message itself (its key is one the build found)', async () => {
    const r = await both('const t = m.toString();\nenum E { m = 2, k = m.toString().length }\nout = t + E.k;');
    expect(r.yes).toBe(false);
    expect(r.written).toEqual({ out: 'A message named toString1' });
    expect(r.early ?? r.written).toEqual(r.written);
  });
  test('the same with the member named by a string, and across two declarations of the enum', async () => {
    const a = await both('enum E { "m" = 2, k = m.toString().length }\nout = E.k;'), b = await both('enum E { m = 2 }\nenum E { k = m.toString().length }\nout = E.k;');
    expect(a.early ?? a.written).toEqual(a.written);
    expect(b.early ?? b.written).toEqual(b.written);
  });
});

describe('`inlineTexts` reads only the specifier of `m` as the messages', () => {
  // (another export of the module, `getLocale`, is no message: `getLocale.call(null)` is no message named `call`)
  test('`getLocale.call(null)` where a message is named `call`', async () => {
    const imports = `import { m, getLocale } from '${FROM}';\n`;
    const r = await both('out = m.plain() + "/" + getLocale.call(null);', imports);
    expect(r.written).toEqual({ out: 'Plain/en' });
    expect(r.early).toEqual(r.written);
  });
});
