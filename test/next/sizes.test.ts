// @vitest-environment node
// Byte budgets of the next back end's runtime modules (docs/proposals/next-backend.md §6): each module bundled the
// way a page gets it (Vite's build, minified), from an entry that imports everything the module exports, gzip -9.
// A budget is the task's gate; a module that grows past it fails here, not at the phase gate.
import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build, type Rollup } from 'vite';
import { describe, expect, test } from 'vitest';

const rt = resolve(__dirname, '../../src/next/rt');

/** gzip -9 bytes of `file` minified with everything it exports kept (an entry imports them all). */
async function gz(file: string): Promise<number> {
  const names = [...readFileSync(file, 'utf8').matchAll(/^export (?:function|const|let) (\w+)/gm)].map((m) => m[1]);
  const out = await build({
    configFile: false, logLevel: 'silent',
    plugins: [{ name: 'entry', resolveId: (id) => (id == 'entry' ? id : null), load: (id) => (id == 'entry' ? `import { ${names} } from ${JSON.stringify(file)};\nglobalThis.x = [${names}];\n` : null) }],
    build: { write: false, minify: true, modulePreload: false, rollupOptions: { input: 'entry' } },
  }) as Rollup.RollupOutput[] | Rollup.RollupOutput;
  const chunks = (Array.isArray(out) ? out : [out]).flatMap((o) => o.output).filter((c): c is Rollup.OutputChunk => c.type == 'chunk');
  return chunks.reduce((n, c) => n + gzipSync(c.code, { level: 9 }).length, 0);
}

describe('runtime byte budgets', () => {
  // task 1.1: the reactivity core and the env functions it calls (here 879 B; esbuild --minify 891 B at task 1.1)
  test('core.ts ≤ 0.9 KB', async () => {
    const n = await gz(`${rt}/core.ts`);
    console.log(`core.ts: ${n} B gzip -9`);
    expect(n).toBeLessThanOrEqual(900);
  }, 30_000);
});
