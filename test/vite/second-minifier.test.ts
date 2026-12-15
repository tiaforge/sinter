// @vitest-environment node
// The second minifier (squeeze in src/lean/vite.ts): swc over each classic script's final text, after the bundler's
// minifier and before the script's name is hashed. Against a build without it (`LEAN_NOSWC=1`): no script grows, the
// scripts keep their top-level names (what classic scripts share: `__snrt`, `__snnav`, `__snLd`), the function each
// is wrapped in stays in parentheses, and each name's hash is that of the text written.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import * as acorn from 'acorn';
import { build } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-squeeze-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const page = (body: string) => `<!doctype html><html><head><title>x</title></head><body>${body}</body></html>`;
const files: Record<string, string> = {
  'index.html': page(`<form data-sn-state="{ dirty: false }" data-sn-on-input="dirty = true" data-sn-on-sn-navigate="dirty && $event.preventDefault()"><input></form><a href="/plain.html">plain</a>`),
  'plain.html': page(`<p data-sn-state="{ n: 1 }"><b data-sn-text="n"></b><button data-sn-on-click="n = n + 1">+</button></p><a href="/">home</a>`),
};
for (const [f, text] of Object.entries(files)) writeFileSync(join(root, f), text);

/** the build's scripts, by name; `swc`: with the second minifier */
async function scripts(swc: boolean, head?: 'async') {
  const out = join(root, `dist-${swc}-${head}`);
  mkdirSync(out, { recursive: true });
  const input = Object.fromEntries(Object.keys(files).map((f) => [f.replace(/\.html$/, ''), join(root, f)]));
  const was = process.env.LEAN_NOSWC;
  if (swc) delete process.env.LEAN_NOSWC; else process.env.LEAN_NOSWC = '1';
  try {
    await build({ root, logLevel: 'silent', plugins: [sinter({ swap: true, ...(head && { head }) })], resolve: { alias }, build: { outDir: out, emptyOutDir: true, rollupOptions: { input } } });
  } finally {
    if (was === undefined) delete process.env.LEAN_NOSWC; else process.env.LEAN_NOSWC = was;
  }
  const dir = join(out, 'assets');
  return new Map(readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
}
const role = (f: string) => f.replace(/-[\w-]{8}\.js$/, '');
// (the names of the other scripts a script loads, which differ between the two builds, as one: their hashes' bytes are
// not the second minifier's)
const gz = (s: string) => gzipSync(s.replace(/-c-[\w-]{8}\.js\b/g, '-c-HASH.js'), { level: 9 }).length;
/** a script's top-level `var`s and functions, and whether every top-level call of a function has it in parentheses */
function shape(code: string) {
  const names: string[] = [];
  let wrapped = true;
  const call = (n: any) => { if (n?.type === 'CallExpression' && n.callee.type === 'FunctionExpression' && code[n.callee.start - 1] !== '(') wrapped = false; };
  for (const st of (acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script' }) as any).body) {
    if (st.type === 'VariableDeclaration') for (const d of st.declarations) { names.push(d.id.name); call(d.init); }
    if (st.type === 'FunctionDeclaration') names.push(st.id.name);
    if (st.type === 'ExpressionStatement') (st.expression.type === 'SequenceExpression' ? st.expression.expressions : [st.expression]).forEach(call);
    // (a block at the top: its `var`s are global too)
    if (st.type === 'TryStatement') for (const s of st.block.body) if (s.type === 'VariableDeclaration' && s.kind === 'var') for (const d of s.declarations) names.push(d.id.name);
  }
  return { names: names.sort(), wrapped };
}

for (const head of [undefined, 'async'] as const) {
  test(`no script grows, top-level names and the parentheses stay, names hash the text (head: ${head ?? 'block'})`, async () => {
    const off = await scripts(false, head), on = await scripts(true, head);
    expect([...on.keys()].map(role).sort()).toEqual([...off.keys()].map(role).sort());
    expect([...on.keys()].map(role)).toEqual(expect.arrayContaining(['sn-rt-c', 'sn-nav-c', 'sn-swap-c', 'index-c', 'plain-c']));
    let before = 0, after = 0;
    for (const [f, code] of on) {
      const [, was] = [...off].find(([g]) => role(g) === role(f))!;
      before += gz(was); after += gz(code);
      expect(gz(code), f).toBeLessThanOrEqual(gz(was));
      expect(shape(code), f).toEqual(shape(was));
      expect(shape(code).wrapped, f).toBe(true);
      // (sn-*-c-<hash>, <page>-c-<hash>: the hash of the text written)
      if (/-c-[\w-]{8}\.js$/.test(f)) expect(f.slice(-11, -3), f).toBe(createHash('sha256').update(code).digest('base64url').slice(0, 8));
    }
    expect(after).toBeLessThan(before);
    // the shared runtime is read by name: `var __snrt=(function…`
    const rt = [...on].find(([f]) => role(f) === 'sn-rt-c')![1];
    expect(shape(rt).names).toContain('__snrt');
    // what one script names of another is the file written (the navigation script, from the shared runtime or the page)
    for (const code of on.values()) for (const [, n] of code.matchAll(/"((?:sn-[a-z]+|[\w-]+)-c-[\w-]{8}\.js)"/g)) expect(on.has(n!), n).toBe(true);
  });
}
