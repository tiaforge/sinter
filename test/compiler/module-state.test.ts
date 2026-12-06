// @vitest-environment node
// No module exports a `let` (or a `var`). Another module reads an exported binding as the module that assigns it has
// it now in native ES modules, but a loader that turns the modules into CommonJS (jiti, which runs `src/cli.ts` in the
// CLI tests) may not keep it live across an import cycle: the compiler's `fn()` read B1's walk state that way, saw it
// as it was when the module loaded, and the second pass from the walk differed from the second pass under
// `sinter check` (`SN_FROM_WALK_AUDIT=1`, test/check-cli.test.ts). A module keeps its state in a `let` of its own and
// exports a function that reads it (`fwWalking`, `unitShiftBy`, `auditing`).
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { expect, test } from 'vitest';

const src = resolve(__dirname, '../../src');
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : e.name.endsWith('.ts') ? [join(d, e.name)] : []));

test('no module exports a let or a var', () => {
  const found = files(src).flatMap((f) => readFileSync(f, 'utf8').split('\n').flatMap((l, i) => (/^export (let|var)\b/.test(l) ? [`${relative(src, f)}:${i + 1}: ${l.trim()}`] : [])));
  expect(found).toEqual([]);
});
