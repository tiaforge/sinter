// Under SINTER_BACKEND=lean, the tests test/lean-skips.ts lists are skipped (each with why there).
import { beforeEach } from 'vitest';
import { LEAN_SKIPS } from './lean-skips.js';

if (process.env.SINTER_BACKEND === 'lean') {
  beforeEach((ctx) => {
    const file = ctx.task.file?.name.replace(/^.*[\\/]/, '').replace(/\.test\.ts$/, '') ?? '';
    const list = LEAN_SKIPS[file];
    if (!list) return;
    const names: string[] = [];
    for (let t: { name: string; suite?: unknown } | undefined = ctx.task; t; t = t.suite as typeof t) if (t.name && !/\.test\.ts$/.test(t.name)) names.unshift(t.name);
    const full = names.join(' > ');
    if (list.some(([part]) => full.includes(part))) ctx.skip();
  });
}
