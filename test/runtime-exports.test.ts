// @vitest-environment node
// Every module a built page imports is exported under `@tiaforge-ui/sinter/runtime/`: a module the build names without
// an export fails an app's build ("not exported"), which the source-aliased tests would not see. The feature modules
// the compiler adds by default import are left out of the built page (the lean runtime does them itself).
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';

const repo = resolve(__dirname, '..');
const pkg = JSON.parse(readFileSync(resolve(repo, 'package.json'), 'utf8')) as { exports: Record<string, string> };

test('each runtime module the build names is a runtime/ export', () => {
  const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(resolve(d, e.name)) : e.name.endsWith('.ts') ? [resolve(d, e.name)] : []));
  const src = files(resolve(repo, 'src')).map((f) => readFileSync(f, 'utf8')).join('\n');
  const named = [...src.matchAll(/sinter\/runtime\/([a-z-]+)/g)].map((m) => m[1]!);
  expect(named.length).toBeGreaterThan(0);
  for (const f of [...new Set(named), 'lazy', 'swap', 'remote', 'dev']) expect(pkg.exports, f).toHaveProperty([`./runtime/${f}`]);
  // the interpreter's core is gone
  expect(pkg.exports['./runtime']).toBeUndefined();
  // one name per module: the components feature (and the `Component` class its generated bases extend) is only under runtime/
  expect(Object.values(pkg.exports).filter((f) => f === './dist/components.js')).toEqual(['./dist/components.js']);
  expect(Object.keys(pkg.exports).filter((k, i, all) => all.findIndex((j) => pkg.exports[j] === pkg.exports[k]) !== i)).toEqual([]);
});
