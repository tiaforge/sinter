// @vitest-environment node
// A build with `build.sourcemap`: the draw module's map covers the bindings it inlined (emit-draw.ts `DrawText`,
// gen/map.ts `drawSources`), each to its attribute in the page, as the first-render module's map covers its functions.
// The draw file's bytes are the same with and without maps (the maps are build output only).
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { afterAll, expect, test } from 'vitest';
import './on-next.js';
import sinter from '../../../src/vite.js';

const dir = mkdtempSync(join(tmpdir(), 'sinter-draw-map-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

// (persisted state: not known at build, so the draw draws its bindings)
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>
<main data-sn-state="{ n: 2, name: 'Ada' }" data-sn-persist="k"><button data-sn-on-click="n++">+</button>
<p data-sn-text="'Hello, ' + name.toUpperCase()"></p>
<ul><template data-sn-for="x in [n, n * 10]"><li data-sn-text="'item ' + (x + n)"></li></template></ul></main>
</body></html>
`;

/** each mapping's original line and column (1-based) in `source`, from a v3 map's `mappings` */
function origins(map: { sources: string[]; mappings: string }, source: (s: string) => boolean): Set<string> {
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', out = new Set<string>();
  let src = 0, line = 0, col = 0;
  for (const row of map.mappings.split(';')) for (const seg of row.split(',')) {
    if (!seg) continue;
    const v: number[] = [];
    for (let i = 0, n = 0, sh = 0; i < seg.length; i++) {
      const d = B64.indexOf(seg[i]!);
      n += (d & 31) << sh;
      if (d & 32) { sh += 5; continue; }
      v.push(n & 1 ? -(n >> 1) : n >> 1);
      n = 0; sh = 0;
    }
    if (v.length < 4) continue;
    src += v[1]!; line += v[2]!; col += v[3]!;
    if (source(map.sources[src]!)) out.add(`${line + 1}:${col + 1}`);
  }
  return out;
}

async function built(name: string, sourcemap: boolean): Promise<{ draw: string; map: { sources: string[]; mappings: string } | null }> {
  const root = join(dir, name), out = join(root, 'dist');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'index.html'), PAGE);
  await build({ root, logLevel: 'silent', plugins: [sinter({ backend: 'next', typecheck: false })], build: { outDir: out, emptyOutDir: true, sourcemap: sourcemap ? 'hidden' : false } });
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  const src = /<script async src="\/(assets\/[\w-]+-draw-[\w-]{8}\.js)"><\/script>/.exec(html)?.[1];
  expect(src, 'the page has a draw script').toBeTruthy();
  const maps = readdirSync(join(out, 'assets')).includes(src!.slice('assets/'.length) + '.map');
  return { draw: readFileSync(join(out, src!), 'utf8'), map: maps ? JSON.parse(readFileSync(join(out, src! + '.map'), 'utf8')) : null };
}

test('the draw module\'s inlined bindings map to their attributes; its bytes are the same without maps', async () => {
  const on = await built('maps', true), off = await built('plain', false);
  expect(on.draw).toBe(off.draw);
  const at = origins(on.map!, (s) => s.endsWith('index.html'));
  const lines = PAGE.split('\n'), pos = (needle: string) => { const l = lines.findIndex((x) => x.includes(needle)); return `${l + 1}:${lines[l]!.indexOf(needle) + 1}`; };
  // the text binding (the state's scope for `$`), the list and the row's binding (the row's)
  expect([...at]).toEqual(expect.arrayContaining([pos("'Hello, ' + name"), pos('[n, n * 10]'), pos("'item ' + (x + n)")]));
}, 60_000);
