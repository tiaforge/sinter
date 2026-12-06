// @vitest-environment node
// No module exports a `let` (or a `var`). Another module reads an exported binding as the module that assigns it has
// it now in native ES modules, but a loader that turns the modules into CommonJS (jiti, which runs `src/cli.ts` in the
// CLI tests) may not keep it live across an import cycle: the compiler's `fn()` once read another module's walk state
// that way and saw it as it was when the module loaded, so a page compiled otherwise under `sinter check`
// (test/check-cli.test.ts). A module keeps its state in a `let` of its own and exports a function that reads it
// (`unitShiftBy`, `auditing`).
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { expect, test } from 'vitest';

const src = resolve(__dirname, '../../src');
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : e.name.endsWith('.ts') ? [join(d, e.name)] : []));

test('no module exports a let or a var', () => {
  const found = files(src).flatMap((f) => readFileSync(f, 'utf8').split('\n').flatMap((l, i) => (/^export (let|var)\b/.test(l) ? [`${relative(src, f)}:${i + 1}: ${l.trim()}`] : [])));
  expect(found).toEqual([]);
});
