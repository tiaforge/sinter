// @vitest-environment node
// The environment switches (`SN_*`) and their registry, `Switches` (src/compiler/proc.ts), kept in step: every name src
// reads from the environment is in it, and every name in it is read somewhere in src. The compiler reads them as
// `proc?.env.SN_X`, typed with `Switches`; the modules outside it as `(process.env as Switches).SN_X`; so a misspelt
// name in src is a type error, and a read in another
// form is caught here. The names the tests, scripts, benches and CI mention are checked too: each is a switch, or one
// of the few that only a test or a bench reads (`TEST_ONLY`).
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { expect, test } from 'vitest';

const root = resolve(__dirname, '../..');
const src = join(root, 'src');
const SKIP = new Set(['node_modules', 'dist', 'out', 'fixtures-out']);
const files = (d: string, ext: RegExp): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (SKIP.has(e.name) || e.name.startsWith('.') ? [] : files(join(d, e.name), ext)) : ext.test(e.name) ? [join(d, e.name)] : []));
const text = (f: string) => readFileSync(f, 'utf8');

/** the names `Switches` lists, in its order */
const registry = (() => {
  const s = text(join(src, 'compiler/proc.ts'));
  const body = s.slice(s.indexOf('export interface Switches {'), s.indexOf('\n}\n', s.indexOf('export interface Switches {')));
  return [...body.matchAll(/^ {2}(SN_[A-Z0-9_]+)\?: string;$/gm)].map((m) => m[1]!);
})();

/** a read of a switch, in each form src has: `proc?.env.SN_X`, `proc.env.SN_X`, `(process.env as Switches).SN_X`, `env('SN_X')`, `env['SN_X']` */
const READ = /\benv(?:\s+as\s+\w+\))?\s*(?:\?\.|\.|\[\s*['"`]|\(\s*['"`])(SN_[A-Z0-9_]+)/g;
/** a name: `SN_` and capitals, not a part of a longer word (the build's marks `__SN_CHUNK__`, `__SN_SHARED__` are not switches) */
const NAME = /(?<![\w$])SN_[A-Z0-9_]*[A-Z0-9](?![\w$])/g;
/** names in src that are not environment switches */
const NOT_SWITCHES = new Set(['SN_NAMES']);
/** names only the tests and the benches read (a fuzz test's seeds, a test's kept output, bench/tools' instrumentation and the code it adds to the compiler) */
const TEST_ONLY = new Set(['SN_FUZZ_SEEDS', 'SN_FUZZ_DEPTH', 'SN_FUZZ_FIRST', 'SN_FUZZ_ONLY', 'SN_FUZZ_OUT', 'SN_MEMO_SEEDS', 'SN_KEEP', 'SN_COUNT', 'SN_METHODS', 'SN_CLOCK', 'SN_PHASES', 'SN_MINE',
  // (generated rows' black-box tests: their fuzz seeds and their report of what the switch changed)
  'SN_ROWGEN_FUZZ', 'SN_ROWGEN_FUZZ_FROM', 'SN_ROWGEN_SEEDS', 'SN_ROWGEN_REPORT', 'SN_ROWGEN_WIRE']);

const at = (f: string, s: string, i: number) => `${relative(root, f)}:${s.slice(0, i).split('\n').length}`;
const srcFiles = files(src, /\.ts$/);
const reads = new Map<string, string[]>();
for (const f of srcFiles) { const s = text(f); for (const m of s.matchAll(READ)) reads.set(m[1]!, [...(reads.get(m[1]!) ?? []), at(f, s, m.index!)]); }

test('the registry lists each switch once, each with its doc comment', () => {
  expect(registry.length).toBeGreaterThan(30);
  expect(registry.filter((n, i) => registry.indexOf(n) !== i)).toEqual([]);
  const s = text(join(src, 'compiler/proc.ts')).split('\n');
  expect(registry.filter((n) => !/^ {2}\/\*\*.*\*\/$/.test(s[s.findIndex((l) => l === `  ${n}?: string;`) - 1] ?? ''))).toEqual([]);
});

test('every switch src reads is in the registry', () => {
  expect([...reads].filter(([n]) => !registry.includes(n)).map(([n, w]) => `${n} (${w.join(', ')})`)).toEqual([]);
});

test('every switch in the registry is read somewhere in src', () => {
  expect(registry.filter((n) => !reads.has(n))).toEqual([]);
});

test('src reads the process\'s switches through the registry\'s type', () => {
  // (outside the compiler: `(process.env as Switches).SN_X`, which the typecheck holds to the registry's names)
  const plain = srcFiles.flatMap((f) => { const s = text(f); return [...s.matchAll(/process\??\.env\s*(?:\?\.|\.|\[)\s*['"`]?SN_/g)].map((m) => at(f, s, m.index!)); });
  expect(plain).toEqual([]);
});

test('every name src mentions, its comments and messages too, is a switch', () => {
  const odd = srcFiles.flatMap((f) => { const s = text(f); return [...s.matchAll(NAME)].filter((m) => !registry.includes(m[0]) && !NOT_SWITCHES.has(m[0])).map((m) => `${m[0]} (${at(f, s, m.index!)})`); });
  expect(odd).toEqual([]);
});

test('every name the tests, scripts, benches and CI mention is a switch, or one only they read', () => {
  const others = [
    ...files(join(root, 'test'), /\.(ts|mjs|js)$/), ...files(join(root, 'scripts'), /\.(mjs|js|ts)$/), ...files(join(root, 'bench'), /\.(mjs|js|ts)$/),
    ...files(join(root, '.github/workflows'), /\.ya?ml$/), join(root, 'package.json'), join(root, 'vitest.config.ts'),
  ].filter((f) => f !== __filename);
  const odd = others.flatMap((f) => { const s = text(f); return [...s.matchAll(NAME)].filter((m) => !registry.includes(m[0]) && !TEST_ONLY.has(m[0])).map((m) => `${m[0]} (${at(f, s, m.index!)})`); });
  expect(odd).toEqual([]);
  // (and each test-only name is still mentioned there: a stale entry is taken out)
  const all = new Set(others.flatMap((f) => text(f).match(NAME) ?? []));
  expect([...TEST_ONLY].filter((n) => !all.has(n))).toEqual([]);
});
