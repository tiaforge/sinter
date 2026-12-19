// On the next back end (the resolved one: `SINTER_BACKEND`, else `DEFAULT_BACKEND` in src/next/backend.ts), each test
// test/next/skips.ts lists is skipped with its reason, and each test it lets run without what later tasks generate runs
// so (render()'s generator with `todo: 'skip'`). Nothing on main's back end. `SINTER_NEXT_SKIPS=off` runs every test (to
// review the list).
import { relative, resolve } from 'node:path';
import { afterEach, beforeEach } from 'vitest';
import { resolvedBackend } from '../../src/next/backend.js';
import { label, runsWithout, skipOf, testName } from './skips.js';

const root = resolve(__dirname, '../..');
/** src/testing/next.ts's `TODO` (not imported: that module loads the rt modules, some of which hook in as they load) */
const TODO = Symbol.for('sinter.next.todo');
const env = globalThis.process?.env ?? {};

if (resolvedBackend() == 'next' && env.SINTER_NEXT_SKIPS != 'off') {
  beforeEach((ctx) => {
    const titles: string[] = [];
    for (let s: { name: string; suite?: unknown } | undefined = ctx.task; s && (s as { type?: string }).type != 'file' && s.name; s = s.suite as typeof s) titles.unshift(s.name);
    const file = relative(root, ctx.task.file.filepath).split('\\').join('/'), name = testName(titles);
    const why = skipOf(file, name);
    if (why) ctx.skip(label(why));
    if (runsWithout(file, name)) (globalThis as { [TODO]?: 'skip' })[TODO] = 'skip';
  });
  afterEach(() => { delete (globalThis as { [TODO]?: 'skip' })[TODO]; });
}
