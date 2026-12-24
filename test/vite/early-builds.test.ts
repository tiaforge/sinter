// @vitest-environment node
// The early scripts of a build (src/vite.ts `generateBundle`): pages whose early source is the same text share one
// nested build, and each page's head script has the bytes it has when its page is built alone; a page whose early
// source differs gets its own build. Every one goes through one Vite builder (one resolved config) per build. Pages whose
// early sources differ only in literals share one build of their shape (src/early-opaque.ts), each a correct build of
// its page and, on these pages, its bytes; the shapes' rules are tested on the bundler directly at the end. A script
// several pages have, as it is or with each one's literals in its tag (`data-sn-lit`), is one file, `pages-…`.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

/** the nested early-script builds (`vite.build`, or a builder's `build`, whose input is the early entry), and the builders */
const early = vi.hoisted(() => ({ n: 0, builders: 0 }));
vi.mock('vite', async (orig) => {
  const vite = await orig<typeof import('vite')>();
  const isEarly = (c: import('vite').InlineConfig) => JSON.stringify(c.build?.rolldownOptions?.input ?? c.build?.rollupOptions?.input ?? '').includes('early-entry');
  return {
    ...vite,
    build: (c: import('vite').InlineConfig) => {
      if (isEarly(c)) early.n++;
      return vite.build(c);
    },
    createBuilder: async (c: import('vite').InlineConfig, legacy?: boolean | null) => {
      const b = await vite.createBuilder(c, legacy);
      if (!isEarly(c)) return b;
      early.builders++;
      const build = b.build.bind(b);
      return Object.assign(b, { build: (e: Parameters<typeof build>[0]) => { early.n++; return build(e); } });
    },
  };
});
const { build } = await import('vite');
const { default: sinter } = await import('../../src/vite.js');

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?([\w-]+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
const tmp = mkdtempSync(join(tmpdir(), 'sinter-early-builds-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
// the counts below are the builds without the self-check (`SN_EARLY_SHAPES_AUDIT=1` builds every page from its own source)
const audit = process.env.SN_EARLY_SHAPES_AUDIT;
beforeAll(() => { delete process.env.SN_EARLY_SHAPES_AUDIT; });
afterAll(() => { if (audit !== undefined) process.env.SN_EARLY_SHAPES_AUDIT = audit; });

const page = (api: string) => `<!doctype html><html><head><meta charset="utf-8"><title>x</title></head><body>
<sn-resource name="items" src="${api}?q={$url.q}" select="items" key="id" type="any"></sn-resource>
<ul><template data-sn-for="i in items"><li data-sn-text="i.name"></li></template></ul>
</body></html>
`;
const PAGES: Record<string, string> = {
  a: page('/api/items'), b: page('/api/items'), c: page('/api/other'),
  // one shape, a literal apart (the same length), and one whose program differs
  s1: page('/api/item-aa'), s2: page('/api/item-bb'), s3: page('/api/item-cc'), s4: page('/api/item-dd'), s5: page('/api/item-ee'),
  s6: page('/api/item-ff'), t: page('/api/item-gg').replace('?q={$url.q}', '?q={$url.q}&amp;r={$url.r}'),
};

/** builds `names` of PAGES in one app; each page's own head script and request script by name, and the nested early builds it ran */
async function site(names: string[], tag = '') {
  const root = join(tmp, names.join('') + tag);
  mkdirSync(root, { recursive: true });
  for (const n of names) writeFileSync(join(root, `${n}.html`), PAGES[n]!);
  const before = early.n, builders = early.builders;
  await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter()], build: { outDir: join(root, 'dist'), emptyOutDir: true, rollupOptions: { input: Object.fromEntries(names.map((n) => [n, join(root, `${n}.html`)])) } } });
  const assets = readdirSync(join(root, 'dist/assets'));
  // a page's script: its file, what is in it, and the page's own: the file's with the literals of its tag put back
  const script = (file: string, attrs: string) => {
    const text = readFileSync(join(root, 'dist/assets', file), 'utf8'), lit = / data-sn-lit='([^']*)'/.exec(attrs);
    if (!lit) return { file, text, code: text };
    // (the ends of its URLs in the tag, their starts in the script)
    const m = /^\(\(([^)]*)\)=>\{([\s\S]*)\n\}\)\(\.\.\.\(l=>(\[.*\])\.map\(\(s,i\)=>s\+l\[i\]\)\)\(JSON\.parse\(d/.exec(text)!;
    const ends = JSON.parse(lit[1]!) as string[], values = (JSON.parse(m[3]!) as string[]).map((x, i) => x + ends[i]!);
    return { file, text, code: m[1]!.split(',').reduce((c, name, i) => c.replaceAll(name, () => `\`${values[i]}\``), m[2]!) + '\n' };
  };
  const heads = Object.fromEntries(names.map((n) => {
    const html = readFileSync(join(root, 'dist', n, 'index.html'), 'utf8');
    const own = [...html.matchAll(/<script src="\/assets\/([\w-]+-head-[\w-]+\.js)"([^>]*)>/g)].find((m) => !m[1]!.startsWith('sinter-head-'))!;
    return [n, script(own[1]!, own[2]!)];
  }));
  const asks = Object.fromEntries(names.map((n) => {
    const m = /<script src="\/assets\/([\w-]+-ask-[\w-]+\.js)"([^>]*)>/.exec(readFileSync(join(root, 'dist', n, 'index.html'), 'utf8'))!;
    return [n, script(m[1]!, m[2]!)];
  }));
  const files = Object.fromEntries(walk(join(root, 'dist')).map((f) => [relative(root, f), readFileSync(f, 'utf8')]));
  return { heads, asks, files, builds: early.n - before, builders: early.builders - builders, shared: assets.find((f) => f.startsWith('sinter-head-')) };
}

test('pages with the same early source share one build, with the bytes each has built alone; another source builds apart', async () => {
  const all = await site(['a', 'b', 'c']);
  // the shared head script; the pages' render code (the same) and their request scripts, a's and b's (one build) and
  // c's; and the draw file every page has the same of (a draw names no URL: docs/first-paint.md#the-draw)
  expect(all.builds).toBe(5);
  expect(all.builders).toBe(1);
  expect(all.heads.a!.code).toBe(all.heads.b!.code);
  expect(all.asks.a!.code).toBe(all.asks.b!.code);
  expect(all.asks.a!.code).not.toBe(all.asks.c!.code);
  expect(all.asks.c!.code).toContain('/api/other');
  // one file for the pages that have the same, under a name of no page's; c's own for its requests
  expect(all.heads.a!.file).toMatch(/^pages-head-/);
  expect(all.heads.b!.file).toBe(all.heads.a!.file);
  expect(all.heads.c!.file).toBe(all.heads.a!.file);
  expect(all.asks.a!.file).toMatch(/^pages-ask-/);
  expect(all.asks.b!.file).toBe(all.asks.a!.file);
  expect(Object.keys(all.files).filter((f) => /-(?:head|ask|draw)-/.test(f)).length).toBe(5);
  for (const n of ['a', 'c']) {
    const alone = await site([n]);
    expect(alone.builds).toBe(4);
    expect(alone.heads[n]!.code).toBe(all.heads[n]!.code);
    expect(alone.asks[n]!.code.trimEnd()).toBe(all.asks[n]!.code.trimEnd());
    expect(alone.asks[n]!.file).toMatch(new RegExp(`^${n}-ask-`));
  }
}, 120_000);

test('pages whose early sources differ in one literal share one build of their shape, each with the bytes of its own', async () => {
  const names = ['s1', 's2', 's3', 's4', 's5', 's6', 't'];
  const all = await site(names);
  // the shared head script; of the request scripts the shape once (a free identifier for the literal) and its literals
  // printed once; t's apart; the render code, t's apart (and the pages' one draw file)
  expect(all.builds).toBe(7);
  expect(all.builders).toBe(1);
  expect(all.asks.s1!.code).toContain('/api/item-aa');
  expect(all.asks.s6!.code).toContain('/api/item-ff');
  // one file for the shape, which names no page's API; t's own
  expect(new Set(names.map((n) => all.asks[n]!.file)).size).toBe(2);
  expect(all.asks.s1!.file).toMatch(/^pages-ask-/);
  expect(all.asks.s1!.text).not.toContain('/api/item-');
  expect(all.asks.t!.file).toMatch(/^t-ask-/);
  for (const n of ['s3', 's6', 't']) {
    const alone = await site([n]);
    expect(alone.builds).toBe(4);
    expect(alone.heads[n]!.code).toBe(all.heads[n]!.code);
    expect(alone.asks[n]!.code.trimEnd()).toBe(all.asks[n]!.code.trimEnd());
  }
  // with the sharing off, a build of its own per source, and the same scripts, each page's requests in a file of its own
  process.env.SN_EARLY_SHAPES = '0';
  try {
    const off = await site(names, '-off');
    expect(off.builds).toBe(11);
    for (const n of names) {
      expect(off.heads[n]).toEqual(all.heads[n]);
      expect(off.asks[n]!.code.trimEnd()).toBe(all.asks[n]!.code.trimEnd());
      expect(off.asks[n]!.file).toMatch(new RegExp(`^${n}-ask-`));
    }
  } finally {
    delete process.env.SN_EARLY_SHAPES;
  }
}, 120_000);

// The shapes' rules on the bundler itself (Rolldown, minified, one IIFE, as an early script is).
const { rolldown } = await import('rolldown');
const mini = async (code: string) => {
  const b = await rolldown({ input: 'e', plugins: [{ name: 'e', resolveId: (id) => (id === 'e' ? id : null), load: (id) => (id === 'e' ? code : null) }] });
  const c = (await b.generate({ format: 'iife', minify: true })).output[0];
  return { code: c.code, map: null, modules: c.modules as Record<string, { renderedLength: number; code?: string | null }>, keys: new Set<string>() };
};
const of = (f: (i: number) => string, n = 6) => Array.from({ length: n }, (_, i) => f(i + 1));

// The scheme (src/early-opaque.ts): a free identifier in each varying literal's place, the page's literal put
// back into the built output as syntax. Correct for every value; the bytes of the page's own build unless the
// minifier computed something from the value.
const { shareOpaque, urlStart, opaqueStats, substitute, sites, liftable } = await import('../../src/early-opaque.js');
/** each literal of `src` and whether a placeholder may stand for it */
const lifts = (src: string) => { const c = sites(src)!; liftable(src, c); return c.sites.map((x) => [x.value, x.lift]); };
const { runInNewContext } = await import('node:vm');
const { gzipSync } = await import('node:zlib');
/** each source through `shareOpaque`: its script, its own build's, the nested builds run and the fallbacks */
async function opaque(srcs: string[], audit = false) {
  const before = { ...opaqueStats, fallbacks: new Map(opaqueStats.fallbacks) };
  if (audit) process.env.SN_EARLY_SHAPES_AUDIT = '1';
  try {
    const got = await shareOpaque(srcs.map((src, i) => ({ src, extra: '', what: `p${i}` })), (src) => mini(src), (x) => gzipSync(x).length);
    const own = await Promise.all(srcs.map(async (src) => (await mini(src)).code));
    const d = (k: 'builds' | 'shapes' | 'usedValue' | 'same' | 'rawBytes') => opaqueStats[k] - before[k];
    return { got: got.map((g) => g.code), own, builds: d('builds'), shapes: d('shapes'), usedValue: d('usedValue'), same: d('same'), rawBytes: d('rawBytes'), fell: Object.fromEntries([...opaqueStats.fallbacks].map(([k, n]) => [k, n - (before.fallbacks.get(k) ?? 0)]).filter(([, n]) => n)) };
  } finally {
    delete process.env.SN_EARLY_SHAPES_AUDIT;
  }
}
/** what a script leaves in `x` when run, its helpers recording their arguments */
const run = (code: string, document?: unknown) => { const g: Record<string, unknown> = { calls: [] as unknown[], document }; g.globalThis = g; g.f = (...a: unknown[]) => ((g.calls as unknown[]).push(a), a); g.g = {}; g.h = (a: unknown) => a; runInNewContext(code, g); return JSON.stringify([g.x, g.calls, typeof g.req === 'function' ? (g.req as (q: (u: () => string) => string, n: unknown[]) => unknown)((u) => u(), ['n']) : null]); };

test('opaque: every literal kind shares one build, with the bytes of each page\'s own', async () => {
  for (const src of [
    of((i) => `globalThis.x = [f("alpha${i}"), ({ k: "key${i}" }), g["name${i}"], g?.["if"], g["a-${i}"]];`),
    of((i) => `globalThis.x = [f("100${i}"), f("2024-01-0${i}"), f(${i}), f(${i}000), f(0.${i})];`),
    // a string that needs escaping, one character, a template's characters, a line separator
    of((i) => `globalThis.x = f("it's \\"${i}\\" \`$\{x}\` </script>\\u2028");`),
    of((i) => `globalThis.x = f("${'abc'[i % 3]}");`),
    // the early script's form, and a value twice
    of((i) => `const f = [($) => ((("post-${i}"))), ($) => ({})]; globalThis.req = (q, n) => q(() => "/api/comments" + h([["post", f[0](n[0])]]));`),
    of((i) => `globalThis.x = [f("ab-${i}", "ab-${i}"), (${i}).toFixed(1)];`),
  ]) {
    const r = await opaque(src, true);
    expect(r.got).toEqual(r.own);
    expect(r).toMatchObject({ shapes: 1, usedValue: 0, same: 6, fell: {} });
  }
  // without the audit: the shape and the printed literals, nothing else
  expect((await opaque(of((i) => `globalThis.x = f("post-${i}");`))).builds).toBe(2);
}, 60_000);

test('opaque: where the minifier would compute from the value, the shared script keeps the expression, and behaves the same', async () => {
  for (const src of [
    of((i) => `globalThis.x = "/api/" + "ab-${i}";`),
    of((i) => `globalThis.x = "ab-0${i}".indexOf("-");`),
    of((i) => `globalThis.x = ["ab-${i}" === "ab-3", ${i}00 + 1];`),
    of((i) => `const a = "ab-${i}"; globalThis.x = 1;`),
  ]) {
    const r = await opaque(src, true);
    expect(r.shapes).toBe(1);
    expect(r.usedValue).toBeGreaterThan(0);
    expect(r.rawBytes).toBeGreaterThan(0);
    for (const [i, code] of r.got.entries()) expect(run(code)).toBe(run(r.own[i]!));
  }
}, 60_000);

test('opaque: one script for the whole shape where the literals that differ are URLs, each page\'s end of them in its tag', async () => {
  /** each page's run of the shape's script, the ends of its URLs read off the tag that runs it; and of its own build */
  const both = async (srcs: string[]) => {
    const got = await shareOpaque(srcs.map((src, i) => ({ src, extra: '', what: `p${i}` })), (src) => mini(src), (x) => gzipSync(x).length);
    return got.map((g) => [g.shared && run(g.shared.code, { currentScript: { getAttribute: (n: string) => (n === 'data-sn-lit' ? g.shared!.values : null) } }), run(g.code)] as const);
  };
  const pad = `f(${JSON.stringify('x'.repeat(400))});`;
  for (const src of [
    of((i) => `${pad} globalThis.x = [f("/api/a?q=it's \\"${i}\\" \`$\{x}\` </script>&amp;\\u2028\\ud800"), g["/n/${i}"], ("https://x.test/a/${i}").length];`),
    // a name the script has already
    of((i) => `${pad} const $0 = f("a"), $1 = "$$0"; globalThis.x = [$0, $1, "/x/ab-${i}/c", "/ab/${i}"];`),
  ]) for (const [shared, own] of await both(src)) { expect(shared).toBeTruthy(); expect(shared).toBe(own); }
  // one text for them all
  const got = await shareOpaque(of((i) => `${pad} f("/api/c?post=ab-${i}&n=1");`).map((src) => ({ src, extra: '', what: 'p' })), (src) => mini(src), (x) => gzipSync(x).length);
  expect(new Set(got.map((g) => g.shared!.code)).size).toBe(1);
  expect(got.map((g) => g.shared!.values)).toEqual(of((i) => `["ab-${i}&n=1"]`));
  expect(got[0]!.shared!.code).toContain('["/api/c?post="]');
  const none = Array.from({ length: 6 });
  // not a long one, and nothing but URLs: the tag is markup, which must not say what a script does
  for (const x of [(i: number) => `f("/a/${'y'.repeat(200)}${i}")`, (i: number) => `f("ab-${i}")`, (i: number) => `f(${i})`, (i: number) => `f("/a/${i}", g["k${i}"])`]) expect((await both(of((i) => `${pad} ${x(i)};`))).map((r) => r[0])).toEqual(none);
}, 60_000);

test('opaque: the start of a URL a shared script holds: its origin always, whatever a tag says', () => {
  for (const [values, want] of [
    [['/api/c?post=a-1&s=1', '/api/c?post=a-2&s=1'], '/api/c?post='], [['/api/p/a/comments', '/api/p/b/comments'], '/api/p/'], [['/api/a', '/api/a'], '/api/'],
    [['https://x.test:81/a', 'https://x.test:81/b'], 'https://x.test:81/'], [['/a', '/b'], null], [['/a', '/ab/c'], null], [['//x.test/a', '//x.test/b'], null], [['/\\\\x.test/a', '/\\\\x.test/b'], null],
    [['https://x.test/a', 'https://y.test/a'], null], [['https://x.test@y.test/a', 'https://x.test@y.test/b'], null], [['javascript:a/1', 'javascript:a/2'], null], [['a/1', 'a/2'], null], [[1, 2], null], [['/a/1', 2], null],
  ] as const) expect(urlStart([...values]), values.join(' ')).toBe(want);
  for (const start of ['/api/', '/api/c?post=', 'https://x.test:81/']) for (const end of ['//evil.test/', '../..//evil.test/', '\\\\evil.test', '@evil.test/', '\t//evil.test', ':80@evil.test/', '#']) expect(new URL(start + end, 'https://here.test/x').origin).toBe(new URL(start, 'https://here.test').origin);
});

test('opaque: what is not lifted, and the refusals of the substitution', async () => {
  // a key, a module specifier and a directive are not lifted: pages differing there build apart (a pair shares)
  expect(await opaque(of((i) => `globalThis.x = { "k${i % 3}": f("v-${i}") };`))).toMatchObject({ shapes: 3, builds: 6, fell: {} });
  expect((await opaque(of((i) => `globalThis.x = { "k${i}": 1 };`))).fell).toEqual({ 'a literal that differs where a placeholder cannot stand': 6 });
  expect(lifts(`"use strict"; import a from "m-1"; export * from "m-2"; delete "x"; f("y"); ({ "k": "v" })`)).toEqual([['use strict', false], ['m-1', false], ['m-2', false], ['x', false], ['y', true], ['k', false], ['v', true]]);
  // a source a build step reads literals of lifts nothing
  expect(lifts(`f("y", import.meta.url)`)[0]![1]).toBe(false);
  // a page whose program differs is a shape of its own
  expect(await opaque([...of((i) => `globalThis.x = f("ab-${i}");`, 3), 'globalThis.x = g("ab-9");'])).toMatchObject({ shapes: 1, builds: 3 });
  // a number before a member, a would-be directive; a name in a string, a declaration, a member's name: refused
  expect(substitute('A.toFixed();A;f(A)', ['A'], ['1'], [true])).toBe('1 .toFixed();(1);f(1)');
  expect(substitute('A.toFixed()', ['A'], ['1e3'], [true])).toBe('1e3.toFixed()');
  expect(substitute('f("A")', ['A'], ['1'], [true])).toBe(null);
  expect(substitute('let A=1;f(A)', ['A'], ['1'], [true])).toBe(null);
  expect(substitute('x.A;f(A)', ['A'], ['1'], [true])).toBe(null);
  expect(substitute('A=2', ['A'], ['1'], [true])).toBe(null);
}, 60_000);

test('opaque: a free identifier costs the bundler nothing: no log, no import, one token', async () => {
  const logs: string[] = [];
  const b = await rolldown({ input: 'e', onLog: (_l, m) => { logs.push(m.message); }, plugins: [{ name: 'e', resolveId: (id) => (id === 'e' ? id : null), load: (id) => (id === 'e' ? 'globalThis.x = [f(__sn_lit0_0__), `a${__sn_lit0_0__}`];' : null) }] });
  const code = (await b.generate({ format: 'iife', minify: true })).output[0].code;
  expect(logs).toEqual([]);
  expect(code.trim()).toBe('(function(){globalThis.x=[f(__sn_lit0_0__),`a${__sn_lit0_0__}`]})();');
});
