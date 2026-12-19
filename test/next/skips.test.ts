// @vitest-environment node
// The skip list of the behaviour tests on the next back end (test/next/skips.ts): every entry names a test file that
// exists and titles written in it (unless the file makes its titles), with one of the six kinds of reason; a `later`
// reason names its task or phase. Whether each listed test still fails on next is the run's to show
// (`SINTER_NEXT_SKIPS=off`).
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { SKIPS, WITHOUT, label, skipOf } from './skips.js';

const root = resolve(__dirname, '../..');
/** A test file's text with its string escapes undone (titles are compared as written). */
const text = (f: string) => readFileSync(resolve(root, f), 'utf8').replace(/\\(['"`\\])/g, '$1');

describe('test/next/skips.ts', () => {
  test('every entry names a test file and titles written in it', () => {
    const missing: string[] = [];
    for (const [f, tests] of [...Object.entries(SKIPS).map(([f, t]) => [f, Object.keys(t)] as const), ...Object.entries(WITHOUT)]) {
      if (!existsSync(resolve(root, f))) { missing.push(f); continue; }
      // (a file that makes titles, `test(\`${…}\`)` (after `.skipIf(…)` too), `test.each`, `test(name, …)`: its names are the run's to check)
      const src = text(f), made = /\b(test|it|describe)(\.(skipIf|runIf)\([^)]*\))?(\.each\(|\(\s*(`[^`]*\$\{|[A-Za-z_$]))/.test(src);
      for (const name of tests) if (name != '*' && !made) for (const t of name.split(' > ')) if (!src.includes(t)) missing.push(`${f}: ${t}`);
    }
    expect(missing).toEqual([]);
  });

  test('every reason is one of the six kinds; a later one names its task or phase', () => {
    for (const tests of Object.values(SKIPS)) for (const r of Object.values(tests)) {
      expect(['early', 'later', 'internals', 'build', 'draw', 'differs']).toContain(r.why);
      expect(r.note).not.toBe('');
      if (r.why == 'later') expect(r.task).toMatch(/^(\d+\.\d+|phase \d|none yet)$/);
      expect(label(r)).toMatch(/^next: (main's early script|later-phase feature \((task \d+\.\d+|phase \d|none yet)\)|interpreter internals|main's build output|draw pass|differs from main): /);
    }
  });

  test('a test runs without what later tasks generate, or is skipped: not both', () => {
    for (const [f, names] of Object.entries(WITHOUT)) for (const n of names) expect(skipOf(f, n), `${f}: ${n}`).toBeNull();
  });
});
