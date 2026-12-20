// @vitest-environment node
// `sinter({ compileHints: true })` on the next back end: each page's first-render and rest files start with V8's
// `//# allFunctionsCalledOnLoad` (the runtime and the mount run nearly whole at load), their source maps a line further
// down; the draw script is not hinted (main's early file was not either). Without the option, nothing changes.
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../../src/vite.js';
import './on-next.js';

const src = resolve(__dirname, '../../../src');
const out = mkdtempSync(join(tmpdir(), 'sinter-next-hints-'));
const root = join(out, 'app');
cpSync(resolve(__dirname, '../../fixtures/vite-app'), root, { recursive: true, filter: (p) => !p.includes('node_modules') });
afterAll(() => rmSync(out, { recursive: true, force: true }));
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?([\w-]+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const HINT = '//# allFunctionsCalledOnLoad\n';

/** the build's scripts by kind (first render, rest, draw), with their maps; `sourcemap`: the build's */
async function scripts(compileHints: boolean, sourcemap: true | 'inline') {
  const dir = join(out, `${compileHints}-${sourcemap}`);
  await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter({ backend: 'next', compileHints, typecheck: false })], build: { outDir: dir, emptyOutDir: true, minify: false, sourcemap } });
  const assets = join(dir, 'assets'), files = readdirSync(assets);
  const one = (re: RegExp) => {
    const f = files.find((x) => re.test(x))!;
    const code = readFileSync(join(assets, f), 'utf8');
    const inline = /base64,([A-Za-z0-9+/=]+)\s*$/.exec(code);
    const map = (inline ? JSON.parse(Buffer.from(inline[1]!, 'base64').toString('utf8')) : files.includes(f + '.map') ? JSON.parse(readFileSync(join(assets, f + '.map'), 'utf8')) : null) as { mappings: string } | null;
    return { f, code: code.replace(/\n\/\/# sourceMappingURL=\S*\s*$/, ''), map };
  };
  return { first: one(/^index-(?!draw|rest)[\w-]+\.js$/), rest: one(/^index-rest-[\w-]+\.js$/), draw: one(/^index-draw-[\w-]+\.js$/) };
}

for (const sourcemap of [true, 'inline'] as const) {
  test(`the first-render and rest files start with the hint once, their source maps shifted by a line; the draw script is as before (sourcemap: ${sourcemap})`, async () => {
    const off = await scripts(false, sourcemap), on = await scripts(true, sourcemap);
    for (const s of Object.values(off)) expect(s.code, s.f).not.toContain('allFunctionsCalledOnLoad');
    // (the first-render file names the rest file, whose name is its content's hash)
    const same = (code: string) => code.replace(/index-rest-[\w-]+\.js/g, 'index-rest.js');
    for (const k of ['first', 'rest'] as const) {
      const a = on[k], b = off[k];
      expect(a.code.startsWith(HINT), a.f).toBe(true);
      expect(a.code.split('allFunctionsCalledOnLoad').length, a.f).toBe(2);
      expect(same(a.code.slice(HINT.length)), a.f).toBe(same(b.code));
      expect(a.map!.mappings, a.f).toBe(';' + b.map!.mappings);
    }
    // the rest file's name changes with its content
    expect(on.rest.f).not.toBe(off.rest.f);
    expect(on.draw.code).toBe(off.draw.code);
    expect(on.draw.f).toBe(off.draw.f);
  }, 120_000);
}
