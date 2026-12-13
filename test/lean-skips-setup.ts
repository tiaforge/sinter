// The tests test/lean-skips.ts lists are skipped (each with why there); LEAN_SKIPS=0 runs them.
import { beforeEach } from 'vitest';
import { LEAN_SKIPS } from './lean-skips.js';

// the behaviour suite runs each page as a `head: 'async'` build does where it gets a first frame (src/lean/ff.ts): the
// first frame is run before the page mounts and must draw what its first render draws (render()'s `firstFrame`,
// src/testing/lean.ts); SINTER_FF=0 turns it off, SINTER_FF=log:<file> notes the pages instead
beforeEach((ctx) => {
  if (process.env.SINTER_FF === undefined && /[\\/]test[\\/]behaviour[\\/]/.test(ctx.task.file?.filepath ?? '')) process.env.SINTER_FF = '1';
});

if (process.env.LEAN_SKIPS !== '0') {
  beforeEach((ctx) => {
    const file = ctx.task.file?.name.replace(/^.*[\\/]/, '').replace(/\.test\.ts$/, '') ?? '';
    const list = LEAN_SKIPS[file];
    if (!list) return;
    const names: string[] = [];
    for (let t: { name: string; suite?: unknown } | undefined = ctx.task; t; t = t.suite as typeof t) if (t.name && !/\.test\.ts$/.test(t.name)) names.unshift(t.name);
    const full = names.join(' ');
    if (list.some(([name]) => name == full)) ctx.skip();
  });
}
