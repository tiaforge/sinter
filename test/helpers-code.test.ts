// The build's helpers module in another thread, from the code Vite ran (src/helpers-code.ts): modules that import each
// other, and one that several import, are one instance each there, as in the build.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { importModule } from '../src/helpers-node.js';
import { runHelpers, type HelpersCode } from '../src/helpers-code.js';

let root: string;
beforeAll(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'sinter-helpers-code-'))); mkdirSync(join(root, 'src')); });
afterAll(() => rmSync(root, { recursive: true, force: true }));

test('modules that import each other load, and a shared module runs once', async () => {
  const put = (f: string, s: string) => writeFileSync(join(root, 'src', f), s);
  put('even.ts', `import { odd } from './odd.ts';\nimport { seen } from './shared.ts';\nseen.push('even');\nexport const even = (n: number): boolean => n === 0 || odd(n - 1);\n`);
  put('odd.ts', `import { even } from './even.ts';\nimport { seen } from './shared.ts';\nseen.push('odd');\nexport const odd = (n: number): boolean => n !== 0 && even(n - 1);\n`);
  put('shared.ts', 'export const seen: string[] = [];\n');
  put('sinter.helpers.ts', `import { seen } from './shared.ts';\nexport { even } from './even.ts';\nexport { odd } from './odd.ts';\nexport const order = () => seen.join();\n`);
  const file = join(root, 'src/sinter.helpers.ts'), code: HelpersCode = { file, builtins: [], modules: [] };
  type Helpers = { even(n: number): boolean; order(): string };
  const built = await importModule({ root, configFile: false }, file, undefined, code) as unknown as Helpers;
  const own = await runHelpers(code) as unknown as Helpers;
  expect([built.even(4), built.order()]).toEqual([true, 'odd,even']);
  expect([own.even(4), own.even(3), own.order()]).toEqual([true, false, 'odd,even']);
}, 10_000);
