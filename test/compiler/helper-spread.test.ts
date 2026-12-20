// A helper called only after a spread's `...` (`[...pick(n)]`, `{ ...pick(n) }`) is imported. The page module's
// imports were decided by a pattern that took any name after a `.` for a member's property, `...` included: the
// binding called a helper the module never imported.
//
// NEXT BUG (phase 5 port, flagged): next's generator has the same bug (gen/index.ts `NAME`, a lookbehind that skips a
// name after any `.`, so `...pick(n)` imports no `pick`). The three spread tests are `test.fails` on next's code until it
// is fixed (then make them plain tests); the compiler's own record of the call (`parts.helpers`) is checked beside them.
import { expect, test } from 'vitest';
import { nextCompile } from '../helpers/next-code.js';

const build = (body: string) => nextCompile(`<!doctype html><html lang="en"><head></head><body>${body}</body></html>`, {
  file: '/p/index.html', root: '/p', dev: false, prerender: true, moduleSrc: '/m.js',
  helpers: { module: '/src/sinter.helpers.ts', names: ['pick', 'other'], namespaces: { m: { module: '/src/m.ts', members: ['list'] } } },
  readFile: () => { throw new Error('no files'); },
});

const imports = (body: string) => {
  const out = build(`<div data-sn-state="{ n: 0 }"><button data-sn-on-click="n++">+</button>${body}</div>`);
  expect(out.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return out.code.split('\n').filter((l) => l.startsWith('import ')).join('\n');
};

test('the compiler records a helper or a member called only in a spread', () => {
  const used = (body: string) => { const out = build(`<div data-sn-state="{ n: 0 }"><button data-sn-on-click="n++">+</button>${body}</div>`); return { helpers: out.helpers.user, ns: out.namespaces }; };
  expect(used(`<p data-sn-text="[...pick(n)].length"></p>`).helpers).toEqual(['pick']);
  expect(used(`<p data-sn-text="JSON.stringify({ ...pick(n) })"></p>`).helpers).toEqual(['pick']);
  expect(used(`<p data-sn-text="[...m.list(n)].length"></p>`).ns).toEqual({ m: ['list'] });
});

test.fails('a helper called only in an array spread is imported', () => {
  expect(imports(`<p data-sn-text="[...pick(n)].length"></p>`)).toMatch(/import \{[^}]*\bpick\b[^}]*\} from "\/src\/sinter\.helpers\.ts"/);
});

test.fails('a helper called only in an object spread is imported', () => {
  expect(imports(`<p data-sn-text="JSON.stringify({ ...pick(n) })"></p>`)).toMatch(/\bpick\b/);
});

test.fails('a namespace member called only in a spread is imported', () => {
  expect(imports(`<p data-sn-text="[...m.list(n)].length"></p>`)).toContain('import { list as m$list } from "/src/m.ts"');
});

test('a helper the page does not call is still not imported', () => {
  expect(imports(`<p data-sn-text="[...pick(n)].length"></p>`)).not.toMatch(/\bother\b/);
});
