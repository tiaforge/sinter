// @vitest-environment node
// Lazy packages, the build side (docs/lazy.md): which uses of a lazy package's imports a stub can
// serve (awaited calls), which it refuses (SN324), and how an import is rewritten.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { lazyDiagnostics, lazyHelpers, lineCol, parseLazyId, reachLazy, rewriteLazy, scanLazy, stubId, stubModule } from '../src/lazy-build.js';
import { lazyOf } from '../src/project.js';
import { setAppAliases } from '../src/fold-check.js';
import { nextCode } from './helpers/next-code.js';

const scan = (code: string, file = 'a.ts') => scanLazy(code, file, ['openpgp', 'chart.js']);
const problems = (code: string) => scan(code).problems.map((p) => p.message);

describe('awaited calls', () => {
  test('a namespace import: the members it calls, awaited, returned, chained or discarded', () => {
    const s = scan(`import * as openpgp from 'openpgp';
export async function f(t: string) {
  const m = await openpgp.createMessage({ text: t });
  void openpgp.sign({ message: m });
  openpgp.readKey({ armoredKey: t }).then((k) => k.getFingerprint());
  return openpgp.encrypt({ message: m });
}
export const g = (a: string) => openpgp.readMessage({ armoredMessage: a });`);
    expect(s.problems).toEqual([]);
    expect([...s.lazy[0]!.names].sort()).toEqual(['createMessage', 'encrypt', 'readKey', 'readMessage', 'sign']);
  });

  test('nested calls: each call is checked on its own (Caley\'s keyring.ts)', () => {
    const s = scan(`import * as openpgp from 'openpgp';
export async function verify(text: string, sig: string, keys: unknown[]) {
  return (await openpgp.verify({ message: await openpgp.createMessage({ text }), signature: await openpgp.readSignature({ armoredSignature: sig }), verificationKeys: keys as never })).signatures;
}`);
    expect(s.problems).toEqual([]);
    expect([...s.lazy[0]!.names].sort()).toEqual(['createMessage', 'readSignature', 'verify']);
  });

  test('named and default imports; Promise.all, ternaries and `as` pass the wait through', () => {
    const s = scan(`import Chart, { readKey, encrypt as enc } from 'openpgp';
export async function f(a: string, b: boolean) {
  const [x, y] = await Promise.all([readKey({ armoredKey: a }), enc({}) as Promise<unknown>]);
  return b ? Chart() : readKey({ armoredKey: a });
}`);
    expect(s.problems).toEqual([]);
    expect([...s.lazy[0]!.names].sort()).toEqual(['default', 'encrypt', 'readKey']);
  });

  test('a sync function of the package is fine once awaited', () => {
    expect(problems(`import * as marked from 'chart.js';\nexport const html = async (md: string) => await marked.parse(md);`)).toEqual([]);
  });
});

describe('type-only uses', () => {
  test('`import type`, type specifiers and types of a value import are no use', () => {
    const s = scan(`import type * as T from 'openpgp';
import { type PrivateKey, readKey } from 'openpgp';
import * as openpgp from 'openpgp';
let k: openpgp.PrivateKey | T.Key | PrivateKey;
function f(x: openpgp.UserID): openpgp.Key { return x as unknown as openpgp.Key; }
export async function g(a: string) { return readKey({ armoredKey: a }); }`);
    expect(s.problems).toEqual([]);
    expect(s.lazy.map((x) => [...x.names])).toEqual([['readKey'], []]);
    // a type-only import is no edge
    expect(s.imports).toEqual(['openpgp', 'openpgp']);
  });
});

describe('SN324: what a stub cannot serve', () => {
  test.each([
    ['a call nothing waits for', `import * as openpgp from 'openpgp';\nexport function f() { openpgp.encrypt({}); }`, /`openpgp\.encrypt\(…\)` is not awaited/],
    ['a call assigned without await', `import { readKey } from 'openpgp';\nexport function f() { const k = readKey({}); return k; }`, /`readKey\(…\)` is not awaited/],
    ['`new`', `import Chart from 'chart.js';\nexport function f(c: HTMLCanvasElement) { return new Chart(c, {}); }`, /`Chart` needs chart\.js loaded at once/],
    ['`instanceof`', `import * as openpgp from 'openpgp';\nexport const f = (k: unknown) => k instanceof openpgp.PrivateKey;`, /`openpgp\.PrivateKey` needs openpgp loaded at once/],
    ['a constant', `import * as openpgp from 'openpgp';\nexport const algo = openpgp.enums.symmetric.aes256;`, /`openpgp\.enums` needs/],
    ['a setting', `import * as openpgp from 'openpgp';\nopenpgp.config.aeadProtect = true;`, /`openpgp\.config` needs/],
    ['a function passed as a value', `import * as openpgp from 'openpgp';\nexport const f = (a: string[]) => a.map(openpgp.readKey as never);`, /`openpgp\.readKey` needs/],
    ['the namespace passed around', `import * as openpgp from 'openpgp';\nexport const lib = openpgp;`, /`openpgp` needs/],
    ['an optional call', `import * as openpgp from 'openpgp';\nexport const f = async () => await openpgp.encrypt?.({});`, /`openpgp\.encrypt` needs/],
    ['an import for side effects', `import 'openpgp';`, /runs the package for its side effects/],
    ['a re-export', `export { readKey } from 'openpgp';`, /re-exporting `openpgp`/],
    ['a re-export of everything', `export * from 'openpgp/lightweight';`, /re-exporting `openpgp\/lightweight`/],
  ])('%s', (_, code, message) => {
    expect(problems(code).join('\n')).toMatch(message);
  });

  test('the app\'s helpers module: a re-export of a lazy package is dropped, not refused (pages import each member from its declaring module)', () => {
    const code = `import { k } from './session.js';\nexport * as md from 'openpgp';\nexport { readKey } from 'openpgp/lightweight';\nexport const f = () => k();\n`;
    const s = scanLazy(code, 'src/sinter.helpers.ts', ['openpgp'], true);
    expect(s.problems).toEqual([]);
    expect(rewriteLazy(code, s)).toBe(`import { k } from './session.js';\n\n\nexport const f = () => k();\n`);
    // any other module still may not
    expect(scanLazy(code, 'src/other.ts', ['openpgp']).problems.length).toBe(2);
  });

  test('a stylesheet or asset of a lazy package is no code of it: imported for its side effects without loading the package', () => {
    const s = scan(`import 'openpgp/style.css';\nimport url from 'chart.js/logo.svg?url';\nexport const u = url;`);
    expect(s.problems).toEqual([]);
    expect(s.lazy).toEqual([]);
    expect(problems(`import 'openpgp/lightweight';`).join('\n')).toMatch(/runs the package for its side effects/);
  });

  test('type re-exports are fine', () => {
    expect(problems(`export type { PrivateKey } from 'openpgp';\nexport type * from 'openpgp';`)).toEqual([]);
  });

  test('a dynamic import of the package is the app\'s own split, left alone', () => {
    expect(problems(`export const f = async () => { const { Chart } = await import('chart.js'); return new Chart(null as never, {} as never); };`)).toEqual([]);
  });
});

describe('rewriting', () => {
  test('only the specifier changes: lines stay, each importer gets the stubs it calls', () => {
    const code = `import * as openpgp from 'openpgp';\nimport { x } from './x.js';\nexport const f = async () => openpgp.encrypt({});\n`;
    const out = rewriteLazy(code, scan(code));
    expect(out).toBe(`import * as openpgp from "/@sinter/lazy/openpgp.js?n=encrypt";\nimport { x } from './x.js';\nexport const f = async () => openpgp.encrypt({});\n`);
  });

  test('the generated modules', () => {
    expect(parseLazyId(stubId('openpgp/lightweight', ['b', 'a', 'delete']))).toEqual({ spec: 'openpgp/lightweight', names: ['a', 'b', 'delete'] });
    expect(parseLazyId('/@sinter/lazy/@scope/pkg.js')).toEqual({ spec: '@scope/pkg', names: null });
    const m = stubModule('openpgp', ['encrypt', 'default', 'delete', 'odd-name']);
    expect(m).toContain('import { load } from "/@sinter/lazy/openpgp.js";');
    expect(m).toContain('const $0 = (...a) => load().then((m) => m["encrypt"](...a));');
    expect(m).toContain('export { $0 as encrypt, $1 as default, $2 as delete, $3 as "odd-name" };');
  });
});

describe('the app\'s imports', () => {
  const root = mkdtempSync(join(tmpdir(), 'sinter-lazy-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const put = (f: string, s: string) => { mkdirSync(join(root, f, '..'), { recursive: true }); writeFileSync(join(root, f), s); };
  put('src/sinter.helpers.ts', `export { fmt } from './lib/fmt.ts';\nexport type { Key } from './lib/types.ts';`);
  put('src/lib/fmt.ts', `import { mime } from './mime';\nexport const fmt = (s: string) => mime(s);`);
  put('src/lib/mime.ts', `import { armor } from './pgp.js';\nexport const mime = (s: string) => s;`);
  put('src/lib/pgp.ts', `import * as openpgp from 'openpgp';\nexport const armor = async (s: string) => openpgp.readMessage({ armoredMessage: s });`);
  put('src/lib/types.ts', `import * as openpgp from 'openpgp';\nexport type Key = openpgp.Key;\nopenpgp.config.x = 1;`);
  put('src/components/task-ring.html', '<template data-sn-props=""><canvas></canvas></template>');
  put('src/components/task-ring.ts', `import Chart from 'chart.js';\nexport class TaskRing { c = new Chart(null as never, {} as never); }`);

  test('the shortest chain to a package, through the app\'s static value imports', () => {
    const r = reachLazy(join(root, 'src/sinter.helpers.ts'), ['openpgp'], root);
    expect(r.map((x) => [x.spec, x.chain.map((f) => f.slice(root.length + 1))])).toEqual([['openpgp', ['src/sinter.helpers.ts', 'src/lib/fmt.ts', 'src/lib/mime.ts', 'src/lib/pgp.ts']]]);
  });

  test('helper modules that reach a package: per declaring module, not through the helpers module\'s re-exports', () => {
    const lh = lazyHelpers(root, ['openpgp']);
    expect(lh.reach('/src/lib/fmt.ts')).toEqual(['openpgp']);
    expect(lh.reach('/src/sinter.helpers.ts')).toEqual([]);
    expect(lh.reach('/src/lib/mime.ts')).toEqual(['openpgp']);
    // what loads whole with the package: the declaring module and the modules between it and the package
    const whole = lh.whole({ module: '/src/sinter.helpers.ts', from: { fmt: { module: '/src/lib/fmt.ts' } }, namespaces: {} });
    expect([...whole].map((f) => f.slice(root.length + 1)).sort()).toEqual(['src/lib/fmt.ts', 'src/lib/mime.ts', 'src/lib/pgp.ts']);
  });

  test('sinter check: problems in the app\'s modules; component scripts and helper modules that load whole may use the package', () => {
    const whole = lazyHelpers(root, ['openpgp']).whole({ module: '/src/sinter.helpers.ts', from: { fmt: { module: '/src/lib/fmt.ts' } }, namespaces: {} });
    const d = lazyDiagnostics(root, ['openpgp', 'chart.js'], [join(root, 'src/sinter.helpers.ts'), null], whole, [join(root, 'src/components/task-ring.ts')]);
    expect(d).toEqual([]);
    // the types module's misuse is not reached (type-only re-export): put it in the graph
    const d2 = lazyDiagnostics(root, ['openpgp'], [join(root, 'src/lib/types.ts')], new Set(), []);
    expect(d2.map((x) => `${x.line}:${x.col} ${x.code}`)).toEqual(['3:1 SN324']);
  });

  test('through the app\'s alias, and to a .mts, .cjs or .jsx module, as a relative import of a .ts module', () => {
    put('src/lib/via.ts', `import { a } from '@lib/a';\nimport { b } from './b';\nimport { c } from './c';\nimport { d } from './d';\nexport const via = (s: string) => a(s) + b(s) + c(s) + d(s);`);
    put('src/lib/a.ts', `export const a = (s: string) => s;`);
    put('src/lib/b.mts', `import { readKey } from 'openpgp';\nexport const b = (s: string) => readKey(s);`);
    put('src/lib/c.cjs', `import { encrypt } from 'chart.js';\nexport const c = (s) => encrypt(s);`);
    put('src/lib/d.jsx', `export const d = (s) => s;`);
    expect(lazyHelpers(root, ['openpgp', 'chart.js']).reach('/src/lib/via.ts').sort()).toEqual(['chart.js', 'openpgp']);
    // the alias as Vite resolved it: `@lib/a` is src/lib/a.ts, which reaches the package through `@lib/pgp`
    put('src/lib/a.ts', `import { armor } from '@lib/pgp';\nexport const a = (s: string) => armor(s);`);
    expect(lazyHelpers(root, ['openpgp']).reach('/src/lib/a.ts')).toEqual([]);
    setAppAliases(root, [{ find: '@lib', replacement: join(root, 'src/lib') }]);
    try {
      expect(reachLazy(join(root, 'src/lib/a.ts'), ['openpgp'], root).map((r) => r.chain.map((f) => f.slice(root.length + 1)))).toEqual([['src/lib/a.ts', 'src/lib/pgp.ts']]);
      expect(lazyHelpers(root, ['openpgp']).reach('/src/lib/a.ts')).toEqual(['openpgp']);
      // sinter check follows it too: the misuse in a module the alias reaches
      put('src/lib/e.ts', `import type { Key } from '@lib/types';\nimport '@lib/types';\nexport type K = Key;`);
      expect(lazyDiagnostics(root, ['openpgp'], [join(root, 'src/lib/e.ts')], new Set(), []).map((x) => `${x.file.slice(root.length + 1)}:${x.line}:${x.col} ${x.code}`)).toEqual(['src/lib/types.ts:3:1 SN324']);
    } finally {
      setAppAliases(root, []);
    }
  });

  test('positions in messages: line and column of an offset, across sources', () => {
    const a = 'ab\ncd\n\nef', b = 'x\ny';
    expect([0, 2, 3, 6, 7, 9, 99].map((o) => lineCol(a, o))).toEqual([{ line: 1, col: 1 }, { line: 1, col: 3 }, { line: 2, col: 1 }, { line: 3, col: 1 }, { line: 4, col: 1 }, { line: 4, col: 3 }, { line: 4, col: 93 }]);
    expect(lineCol(b, 2)).toEqual({ line: 2, col: 1 });
    expect(lineCol(a, 4)).toEqual({ line: 2, col: 2 });
  });

  test('the option takes package names', () => {
    expect(lazyOf(['openpgp', '@scope/x', 'openpgp'])).toEqual(['openpgp', '@scope/x']);
    expect(() => lazyOf('openpgp')).toThrow(/takes a list/);
    expect(() => lazyOf(['./src/x.ts'])).toThrow(/is not a package name/);
    expect(() => lazyOf(['openpgp/lightweight'])).toThrow(/covered by its package/);
  });
});

describe('in markup: data-sn-import and data-sn-preload', () => {
  const page = async (html: string, lazy: string[] | undefined = ['openpgp']) => {
    const { compile } = await import('../src/compiler/index.js');
    return compile(html, { file: '/p/index.html', root: '/p', dev: false, helpers: { module: null, names: [], namespaces: {} }, readFile: () => { throw new Error('none'); }, ...(lazy ? { lazy } : {}) });
  };

  test('data-sn-import: the page module imports the loader, and a binding starts it when the element renders', async () => {
    const html = '<main data-sn-import="openpgp, openpgp/lightweight"><p>x</p></main>';
    const out = await page(html);
    expect(out.diagnostics).toEqual([]);
    // (next: the page's module; the binding is one with no dependencies, run once at mount)
    const code = nextCode(html, { file: '/p/index.html', root: '/p', dev: false, helpers: { module: null, names: [], namespaces: {} }, readFile: () => { throw new Error('none'); }, lazy: ['openpgp'] }).code;
    expect(code).toContain('import { load as $l$0 } from "/@sinter/lazy/openpgp.js";');
    expect(code).toContain('import { load as $l$1 } from "/@sinter/lazy/openpgp/lightweight.js";');
    expect(code).toContain('bind([], () => { $l$0().catch(() => {}); $l$1().catch(() => {}); });');
    expect(out.html).not.toContain('data-sn-import');
    expect(out.runtime.map((r) => r.what)).toEqual(['`data-sn-import`']);
  });

  test('data-sn-preload: listed for the build, and nothing to run', async () => {
    const out = await page('<!doctype html><html><head><title>t</title></head><body><template data-sn-if="false"><p data-sn-preload="openpgp">x</p></template><p>y</p></body></html>');
    expect(out.diagnostics).toEqual([]);
    expect(out.preload).toEqual(['openpgp']);
    expect(out.html).not.toContain('data-sn-preload');
  });

  test('a package that is not lazy is SN324, with the list', async () => {
    const d = (await page('<p data-sn-import="openpgg">x</p><p data-sn-preload="marked">y</p>')).diagnostics;
    expect(d.map((x) => `${x.code} ${x.message}`)).toEqual([
      'SN324 `openpgg` is not a lazy package: `data-sn-import` names packages of `sinter({ lazy })` (`openpgp`). Did you mean `openpgp`?',
      'SN324 `marked` is not a lazy package: `data-sn-preload` names packages of `sinter({ lazy })` (`openpgp`)',
    ]);
    expect((await page('<p data-sn-import="openpgp">x</p>', [])).diagnostics[0]!.message).toContain('which lists none');
  });
});
