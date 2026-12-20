// @vitest-environment node
// The generator (src/next/gen, docs/proposals/next-backend.md §1.2, task 1.7): pages compiled by the real compiler
// (test/next/gen/fixtures.ts) as page modules of direct DOM code. Each module is snapshotted, parses as an ES module
// (and its `function` form as a function body), imports exactly what it calls, and passes every binding's dependencies
// as node ids of its path table, the IR's own.
import * as acorn from 'acorn';
import { describe, expect, test } from 'vitest';
import { generatePage, type GenOpts } from '../../../src/next/gen/index.js';
import { FIXTURES, compileFixture, fixtureOpts } from './fixtures.js';

const gen = (name: string, o: GenOpts = {}) => {
  const parts = compileFixture(name);
  return { parts, out: generatePage(parts, { todo: 'skip', ...fixtureOpts(name), ...o }) };
};

/** Every node of an acorn AST. */
function* nodes(n: any): Generator<any> {
  if (!n || typeof n.type != 'string') return;
  yield n;
  for (const k in n) {
    const v = n[k];
    if (Array.isArray(v)) for (const x of v) yield* nodes(x);
    else if (v && typeof v == 'object' && typeof v.type == 'string') yield* nodes(v);
  }
}

/** the argument index of each runtime call's dependencies */
const DEPS: Record<string, number> = { txt: 2, show: 2, attr: 3, cls: 3, sty: 3, prop: 3, when: 3, choice: 3, list: 3 };

const names = Object.keys(FIXTURES);

describe('generated page modules', () => {
  test.each(names)('%s: snapshot', async (name) => {
    const { out } = gen(name);
    await expect(`${out.code}\n// todo: ${JSON.stringify(out.todo)}\n`).toMatchFileSnapshot(`__out__/${name}.js`);
  });

  test.each(names.filter((n) => n != 'static'))('%s: parses, imports what it calls and nothing else', (name) => {
    const { out } = gen(name);
    const ast = acorn.parse(out.code!, { ecmaVersion: 'latest', sourceType: 'module' });
    const imported = new Map<string, string>(), specs = new Set<string>();
    for (const n of ast.body) if (n.type == 'ImportDeclaration') {
      specs.add(n.source.value as string);
      for (const s of n.specifiers) imported.set(s.local.name, n.source.value as string);
    }
    expect(specs).toEqual(new Set(out.imports));
    // only a module that hooks in as it loads is imported for its effect alone
    for (const n of ast.body) if (n.type == 'ImportDeclaration' && !n.specifiers.length) expect(['@tiaforge-ui/sinter/next/req-token', '@tiaforge-ui/sinter/next/req-dedupe', '@tiaforge-ui/sinter/next/fail']).toContain(n.source.value);
    // each imported name is referenced outside its import
    const refs = new Set<string>();
    for (const n of nodes(ast)) if (n.type == 'Identifier') refs.add(n.name);
    for (const n of ast.body) if (n.type != 'ImportDeclaration') for (const x of nodes(n)) if (x.type == 'Identifier') imported.delete(x.name);
    expect([...imported.keys()]).toEqual([]);
    // and as a function body (render(), docs/proposals/next-backend.md §4.1)
    const fn = gen(name, { format: 'function' }).out.code!;
    expect(fn).not.toMatch(/^import /m);
    expect(() => acorn.parse(`(function (sn$im, sn$o) {\n${fn}\n})`, { ecmaVersion: 'latest' })).not.toThrow();
    expect(refs.has('page')).toBe(true);
  });

  test.each(names.filter((n) => n != 'static'))('%s: dependencies are the IR\'s path-table node ids', (name) => {
    const { parts, out } = gen(name);
    const ast = acorn.parse(out.code!, { ecmaVersion: 'latest', sourceType: 'module' });
    const local = new Map<string, string>();
    for (const n of ast.body) if (n.type == 'ImportDeclaration') for (const s of n.specifiers as any[]) local.set(s.local.name, s.imported.name);
    const count = parts.ir.ps!.p.length, emitted: string[] = [];
    for (const n of nodes(ast)) if (n.type == 'CallExpression' && n.callee.type == 'Identifier') {
      const k = DEPS[local.get(n.callee.name) ?? ''];
      if (k == null) continue;
      const a = n.arguments[k];
      expect(a.type).toBe('ArrayExpression');
      const ids = a.elements.map((e: any) => e.value);
      for (const id of ids) expect(Number.isInteger(id) && id >= 0 && id < count).toBe(true);
      emitted.push(JSON.stringify(ids));
      // a list with row code (task 1.21): each value's dependencies are the nodes whose mask has its bit
      const r = n.arguments[4]?.properties?.find((x: any) => x.key.name == 'r')?.value;
      if (r) {
        const masks = JSON.parse(out.code!.slice(r.elements[2].start, r.elements[2].end)) as Record<string, number>;
        r.elements[1].elements.forEach((_: unknown, i: number) => emitted.push(JSON.stringify(Object.keys(masks).map(Number).filter((d) => masks[d]! >> i & 1).sort((x, y) => x - y))));
      }
    }
    // the same lists as the IR's bindings that a phase-1 module writes (handlers, models... are later tasks')
    const kinds = new Set(['text', 'attr', 'class', 'style', 'show', 'prop', 'if', 'ch', 'for']);
    const all = [...parts.ir.roots, ...parts.ir.templates.flatMap((t) => t.nodes)];
    const reached = new Set(out.templates.flatMap((t, i) => (t == null ? [] : [parts.ir.templates[i]!])));
    // (a value's dependencies in row code are sorted, by its masks)
    const want = [...parts.ir.roots, ...parts.ir.templates.filter((t) => reached.has(t)).flatMap((t) => t.nodes)].flatMap((nd) => nd.b.filter((b) => kinds.has(b.k)).map((b) => JSON.stringify(b.d ?? [])));
    const sorted = (l: string[]) => l.map((x) => JSON.stringify((JSON.parse(x) as number[]).sort((a, b) => a - b))).sort();
    expect(all.length).toBeGreaterThan(0);
    expect(sorted(emitted)).toEqual(sorted(want));
  });
});

describe('what the generator decides', () => {
  test('a page with nothing to run has no module', () => {
    const { out } = gen('static');
    expect(out).toMatchObject({ code: null, imports: [], todo: [] });
  });

  test('the runtime modules imported are those the page uses', () => {
    const mods = (n: string) => gen(n).out.imports.filter((s) => s.startsWith('@tiaforge-ui/sinter/next/')).map((s) => s.slice(25));
    // (task 1.10: a page with handlers imports events.ts and handlers.ts; with actions act.ts, models model.ts, store
    // functions items.ts)
    expect(mods('text')).toEqual(['core', 'dom', 'scope', 'events', 'handlers']);
    expect(mods('branches')).toEqual(['core', 'dom', 'if', 'scope', 'events', 'handlers', 'focus']);
    expect(mods('lists')).toEqual(['core', 'dom', 'if', 'list', 'scope', 'events', 'handlers', 'focus']);
    // (phase 2: a page with lists or ifs focus.ts, with nodes in a dialog dialog.ts)
    // (task 1.11: an optimistic change's store functions items.ts, write-through res-write.ts, a persisted model persist.ts)
    // (`relative()` follows `$now`: clock.ts)
    // (phase 3: a page with `<sn-sync>` sync.ts, versions on every load res-refresh.ts, the journal res-optimistic.ts)
    expect(mods('messages')).toEqual(['core', 'dom', 'if', 'list', 'url', 'url-write', 'fail', 'res', 'res-keyset', 'res-back', 'res-cache-write', 'res-refresh', 'res-return', 'events', 'handlers', 'act', 'items', 'res-optimistic', 'res-write', 'helpers', 'clock', 'focus', 'sync', 'sync-open']);
    // (two resources over one URL: req-dedupe.ts)
    // (an ordered resource sorts in the app's locale: locale.ts `ordered`)
    expect(mods('contacts')).toEqual(['core', 'dom', 'list', 'scope', 'req-dedupe', 'fail', 'res', 'res-back', 'res-cache-write', 'res-refresh', 'res-return', 'events', 'model', 'handlers', 'act', 'items', 'res-optimistic', 'res-write', 'persist', 'helpers', 'locale', 'focus', 'dialog', 'sync', 'sync-open']);
    // (embedded, the two still share one request: a stream's first open reloads both at once; Caley's contacts over
    // HTTP/2 sent two)
    const embedded = generatePage(compileFixture('contacts', { embed: true }), { todo: 'skip', ...fixtureOpts('contacts') });
    expect(compileFixture('contacts', { embed: true }).ir.resources.map((r) => r.data != null)).toEqual([true, true]);
    expect(embedded.imports).toContain('@tiaforge-ui/sinter/next/req-dedupe');
  });

  test('the page\'s templates at the end of its body (Trusted Types: no HTML from a string); T by id, 1 for each', () => {
    const { parts, out } = gen('branches');
    expect(parts.html).toMatch(/<template id="sn-t-0">/);
    expect(out.html.match(/sn-t-0/g)!.length).toBe(1);
    expect(out.templates).toEqual(['<section><b></b><!--sn--><!--/sn--></section>', '<i></i>', '<p>off</p>']);
    expect(out.html).toContain(`${out.templates.map((t, i) => `<template id="sn-t-${i}">${t}</template>`).join('')}</body>`);
    expect(out.code).toContain('const T = [1, 1, 1];');
    expect(out.dataT).toBeUndefined();
  });

  test('templates with no head template: a wrapper is its anchor, a text run its comments', () => {
    expect(gen('choice').out.templates[0]).toBe('<!--sn--><!--/sn-->');
    expect(gen('runs').out.templates.slice(0, 2)).toEqual(['<!--sn--><!----><!--/sn-->', '<!--sn--><!----><!--/sn-->']);
  });

  test('a function used twice in a row\'s code is declared once, elsewhere written at each use; locals avoid the names the page\'s code reads', () => {
    // (a row's make function or row code runs per row: one function for them all)
    const { out } = gen('lists');
    expect(out.code).toMatch(/^const f6 = \(\$\) => \(\$\.g\);$/m);
    expect(out.code!.match(/f6/g)!.length).toBe(3);
    // the mount's own code and a branch's: written at each use (it compresses better than a const)
    const v = gen('values').out.code!;
    expect(v).not.toMatch(/^const f/m);
    expect(v.match(/\(\$\) => \(\$\.\$s0\.n\)/g)!.length).toBe(2);
    // a helper named like a runtime function: the runtime's is imported under another name
    const parts = compileFixture('text');
    const fns = parts.fns.map((f) => f.replace("'Hello, ' +", "txt('Hello') +"));
    const g = generatePage({ ...parts, fns, helpers: { user: ['txt'], builtin: [] } }, { todo: 'skip', helpers: { module: '/h.ts', names: ['txt'], namespaces: {} } });
    expect(g.code).toContain('import { root, txt as txt1 } from "@tiaforge-ui/sinter/next/dom";');
    expect(g.code).toContain('import { txt } from "/h.ts";');
    expect(g.code).toMatch(/txt1\(root\(2\), \(\$\) => \(txt\('Hello'\)/);
  });

  test('nothing of the fixtures is left for a later task: streams are generated since phase 3 (sync.ts)', () => {
    expect(generatePage(compileFixture('contacts')).code).toMatch(/\bsync\(pg, \(\$\) => "\/api\/events\/stream", \[/);
    // (keyset pagination: generated since phase 2, res-keyset.ts)
    expect(gen('messages').out.todo).toEqual([]);
    // (optimistic actions, write-through and persisted models: generated since task 1.11)
    expect(gen('contacts').out.todo).toEqual([]);
    expect(gen('text').out.todo).toEqual([]);
  });

  test('a dev build\'s helper calls (`$.$hv`) go through the dev module\'s count of repeated calls; a production build has none of it', async () => {
    const { compileParts } = await import('../../../src/compiler/index.js');
    const helpers = { module: '/h.ts', names: ['shout'], namespaces: {} };
    const parts = (dev: boolean) => compileParts(FIXTURES.text!.html.replace("'Hello, ' + name", 'shout(name)'), { file: `${__dirname}/../../compiler/golden/text.html`, root: `${__dirname}/../../compiler/golden`, dev, prerender: true, moduleSrc: '/@sinter/text.html.js', helpers, componentNames: [], readFile: () => { throw new Error('x'); } });
    expect(parts(true).fns.join()).toContain('$.$hv(shout, "shout", ');
    const code = generatePage(parts(true), { todo: 'skip', helpers }).code!;
    expect(code).not.toContain('$.$hv');
    expect(code).toMatch(/import \{ [^}]*\bhv\b[^}]* \} from "@tiaforge-ui\/sinter\/next\/dev"/);
    // (the binding at its place: rt/dev.ts `x` names it when it throws)
    expect(code).toMatch(/x\(\(\$\) => \(?hv\(shout, "shout", "[^"]*text\.html:\d+:\d+"\)\(\$\.\$s0\.name\)\)?, 6, "text", "p", "[^"]*text\.html:\d+:\d+"\)/);
    const prod = generatePage(parts(false), { todo: 'skip', helpers }).code!;
    expect(prod).not.toMatch(/\$hv|sinter\/next\/dev/);
    expect(prod).toMatch(/\(\$\) => \(?shout\(\$\.\$s0\.name\)/);
  });

  test('content namespaces: the entries the page calls compiled in, in its language; the formatter imported only for an entry that needs it', async () => {
    const { compileParts } = await import('../../../src/compiler/index.js');
    const { format, inline } = await import('../../../src/messages/format.js');
    const helpers = { module: null, names: [], namespaces: { m: { module: 'sinter:content/m', members: ['hi', 'count', 'n', 'unused'] } } };
    const contentNs = { m: { entries: {
      hi: { id: 'hi', m: { p: ['Hallo'] } }, count: { id: 'count', m: { p: [{ v: 'n' }, ' neu'] } },
      n: { id: 'n', m: { s: [{ n: 'n', f: 'plural' as const }], v: [[['one'], ['ein']], [['*'], [{ v: 'n' }]]] as any } }, unused: { id: 'unused', m: { p: ['x'] } },
    }, format: '@tiaforge-ui/sinter/messages/format', formatFn: format as never, inlineFn: inline, module: '@tiaforge-ui/sinter/messages' } };
    const locale = { name: 'de', urls: null, base: '/', prefix: false as const };
    const page = (body: string) => compileParts(`<!doctype html><html><body><main data-sn-state="{ k: 2 }">${body}<button data-sn-on-click="k = k + 1"></button></main></body></html>`, { file: '/p/index.html', root: '/p', dev: false, prerender: true, moduleSrc: '/x.js', helpers, componentNames: [], readFile: () => { throw new Error('x'); }, locale, contentNs });
    const plain = generatePage(page('<p data-sn-text="m.count({ n: k })"></p>'), { helpers, locale, contentNs }).code!;
    expect(plain).toContain('const m$count = (p = {}) => ("n" in p ? p["n"] : "{n}") + " neu";');
    expect(plain).not.toMatch(/messages\/format|m\$unused|m\$hi/);
    const plural = generatePage(page('<p data-sn-text="m.n({ n: k })"></p>'), { helpers, locale, contentNs }).code!;
    expect(plural).toContain('import { format } from "@tiaforge-ui/sinter/messages/format";');
    expect(plural).toContain('const m$n = (p) => format({"id":"n","m":');
    expect(plural).toMatch(/, p, "de"\);/);
    // without the entries: left for later, as before
    expect(generatePage(page('<p data-sn-text="m.n({ n: k })"></p>'), { helpers, todo: 'skip' }).todo.join()).toMatch(/content namespaces/);
  });

  test('$locale: locale.ts where the code reads or writes it; ordered resources sort in the locale (`ordered`)', async () => {
    const { compileParts } = await import('../../../src/compiler/index.js');
    const helpers = { module: null, names: [], namespaces: {} };
    const page = (body: string) => generatePage(compileParts(`<!doctype html><html lang="de"><body><sn-resource name="cs" src="/api/c" key="id" order="n"></sn-resource>${body}</body></html>`, { file: '/p/index.html', root: '/p', dev: false, prerender: true, moduleSrc: '/x.js', helpers, componentNames: [], readFile: () => { throw new Error('x'); } }), { helpers, split: true }).code!;
    const read = page('<p data-sn-text="$locale"></p>');
    expect(read).toMatch(/import \{ (ordered, )?locale(, ordered)? \} from "@tiaforge-ui\/sinter\/next\/locale";/);
    expect(read).toMatch(/\$lang\("de"\);\n\s*locale\(pg\);/);
    expect(read).toMatch(/resource\(pg, "cs", [^\n]*x: \[ordered\]/);
    expect(page('<button data-sn-on-click="$locale = \'sv\'"></button>')).toMatch(/import \{ (ordered, )?locale(, ordered)? \}[^\n]*\n[\s\S]*resource\(pg, "cs", [^\n]*x: \[ordered\]/);
    expect(page('<p data-sn-text="number(1)"></p>')).not.toMatch(/\blocale\b(?!")/);
  });

  test('the IR as the compiler gives it is compacted here: the same module as from a compacted one', async () => {
    const { compileParts } = await import('../../../src/compiler/index.js');
    const raw = compileParts(FIXTURES.text!.html, { file: `${__dirname}/../../compiler/golden/text.html`, root: `${__dirname}/../../compiler/golden`, dev: false, prerender: true, moduleSrc: '/@sinter/text.html.js', helpers: { module: null, names: [], namespaces: {} }, componentNames: [], readFile: () => { throw new Error('x'); } });
    expect(raw.ir.ps).toBeUndefined();
    expect(generatePage(raw, { todo: 'skip' }).code).toBe(gen('text').out.code);
  });
});
