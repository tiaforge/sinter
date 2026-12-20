// Helpers the server runs (`sinter({ compute })`, docs/compute.md): a waiting let's call of a listed helper whose
// arguments are only embedded data and constants gets a placeholder; with the server's result in it, the page module
// and the early script return that result, and nothing loads; without (empty, missing, other arguments), the let waits
// exactly as it does without compute. Which calls are computable (each rule), the early file, the takeover, a swap.
import { describe, expect, test } from 'vitest';
import { firstPaint, render } from '../../src/testing/index.js';
import { compile, type CompileOptions } from '../../src/compiler/index.js';
import * as runtime from '../../src/runtime-entry.js';
import lets from '../../src/lets.js';
import computed from '../../src/computed.js';
import { later } from '../../src/lazy.js';
import { owned } from '../../src/swap-run.js';
import { callKey } from '../../src/compute-key.js';
import { instance } from '../../src/runtime/app.js';
import type * as sinter from '../../src/runtime/app.js';
import { nextCode } from '../helpers/next-code.js';

const parse = (s: string) => ({ words: String(s).split(' ').filter(Boolean) });
/** the lazy helper module: it arrives when the test opens it; `calls` are the browser's own calls of it */
const lazyMod = () => {
  let open!: () => void;
  const gate = new Promise<void>((ok) => { open = ok; });
  const calls: string[] = [], loads: number[] = [];
  return { calls, loads, open, helpers: { crunch: { members: ['parse', 'other'], load: async () => { loads.push(1); await gate; return { parse: (s: string) => { calls.push(s); return parse(s); }, other: (s: string) => s.length }; } } } };
};
/** a page with the post's data embedded, as a server writes it */
const withData = (body: string, post: unknown = { body: 'a b c' }) => `<!doctype html><html><head><script type="application/json" data-sn-resource="post">${JSON.stringify(post)}</script></head><body><sn-resource name="post" src="/api/post"></sn-resource>
${body}</body></html>`;
const PAGE = withData(`<main data-sn-state="{ n: 0 }" data-sn-let="{ doc: crunch.parse(post.body) }"><p data-sn-text="doc ? doc.words.length : 'later'"></p><b data-sn-text="n"></b><button data-sn-on-click="n++"></button></main>`);
const COMPUTE = { helpers: ['crunch.parse'], run: { 'crunch.parse': parse } };
const NO_SERVER = { helpers: ['crunch.parse'] };

/** the page compiled as a build with `embed` and `compute` compiles it */
const opts = (extra: Partial<CompileOptions> = {}): CompileOptions => ({
  file: '/p/a.html', root: '/p', dev: false, readFile: () => '', moduleSrc: '/m.js', embed: true, compute: ['crunch.parse'], lazyModule: (m) => (m === '/lazy.js' ? ['pkg'] : []),
  helpers: { module: '/h.js', names: ['plain'], namespaces: { crunch: { module: '/lazy.js', members: ['parse', 'other'] } } }, ...extra,
});
const jobs = (body: string, extra: Partial<CompileOptions> = {}, head = '') => {
  const html = `<!doctype html><html><head>${head}</head><body><sn-resource name="post" src="/api/post"></sn-resource><sn-resource name="tags" src="/api/tags"></sn-resource><sn-resource name="cfg" src="file:cfg.json"></sn-resource>${body}</body></html>`;
  const r = compile(html, opts(extra));
  // (`code`: the page's module as the next back end generates it)
  return { r, code: nextCode(html, opts(extra)).code, calls: (r.compute ?? []).map((c) => c.text) };
};
const letOf = (expr: string) => `<main data-sn-state="{ s: 'x' }" data-sn-let="{ v: ${expr} }"><p data-sn-text="v ?? 'later'"></p></main>`;

describe('which calls the server runs', () => {
  test.each([
    ['a member chain from a filled resource', 'crunch.parse(post.body)', 'crunch.parse(post.body)'],
    ['optional chaining and fixed keys', `crunch.parse(post?.meta?.['lead'][0])`, `crunch.parse(post?.meta?.['lead'][0])`],
    ['the resource itself', 'crunch.parse(tags)', 'crunch.parse(tags)'],
    ['literals, a template without expressions, objects and lists of them, a negative number', 'crunch.parse(post.body, `t`, { a: [1, -2, null, true], \'b\': \'x\' })', 'crunch.parse(post.body, `t`, { a: [1, -2, null, true], \'b\': \'x\' })'],
    ['two resources', 'crunch.parse(post.body, tags[0])', 'crunch.parse(post.body, tags[0])'],
  ])('computable: %s', (_, expr, text) => {
    const { calls, code } = jobs(letOf(expr));
    expect(calls).toEqual([text]);
    expect(code).toContain('$.$q(0, "parse", () => [');
    expect(code).not.toContain('$.$z(0, "parse")');
  });
  test.each([
    ['state', 'crunch.parse(s)'],
    ['an operator', `crunch.parse(post.body + '!')`],
    ['a template with an expression', 'crunch.parse(`${post.body}`)'],
    ['another call', 'crunch.parse(post.body.trim())'],
    ['$url', 'crunch.parse($url.q)'],
    ['a key that is not fixed', 'crunch.parse(post[s])'],
    ['a build-time resource (file:)', 'crunch.parse(cfg.body)'],
    ['a helper not listed', 'crunch.other(post.body)'],
    ['unary other than - on a number', 'crunch.parse(!post.body)'],
    ['a shorthand property', 'crunch.parse({ s })'],
  ])('not computable: %s', (_, expr) => {
    const { calls, r, code } = jobs(letOf(expr));
    expect(calls).toEqual([]);
    expect(code).not.toContain('$.$q(');
    // the page's placeholders are its data's alone (`post` and `tags`; `cfg` is the build's), and no job's
    const slots = r.html.match(/<script type="application\/json" data-sn="\d+"><\/script>/g) ?? [];
    expect(r.embed.map((d) => d.resource).sort()).toEqual(['post', 'tags']);
    expect(slots).toHaveLength(2);
    // a page without a computable call carries none of it
    expect(code).not.toContain('computed');
  });
  test('a loop variable is not computable', () => {
    const { calls } = jobs(`<ul><template data-sn-for="t in tags"><li data-sn-let="{ v: crunch.parse(t) }" data-sn-text="v ?? ''"></li></template></ul>`);
    expect(calls).toEqual([]);
  });
  test('a prop that waits; the same call twice shares one placeholder; one placeholder per job, last in the head', () => {
    const { r } = jobs(`${letOf('crunch.parse(post.body)')}<section data-sn-let="{ w: crunch.parse(post.body), z: crunch.parse(tags) }"><i data-sn-text="w ?? z ?? ''"></i></section>`);
    expect(r.compute!.map((c) => c.text)).toEqual(['crunch.parse(post.body)', 'crunch.parse(tags)']);
    const head = /<head>([^]*)<\/head>/.exec(r.html)![1]!;
    const ids = [...head.matchAll(/<script type="application\/json" data-sn="(\d+)"><\/script>/g)].map((m) => Number(m[1]));
    const data = r.embed.map((d) => d.id), cp = r.compute!.map((c) => c.id);
    expect(ids).toEqual([...data, ...cp]);
    expect(r.compute![0]).toMatchObject({ helper: 'crunch.parse', module: '/lazy.js', export: 'parse', needs: [{ resource: 'post', select: null }], args: '(d) => [d[0].body]' });
  });
  test('only with embed and compute: otherwise the call waits as before', () => {
    for (const extra of [{ embed: false }, { compute: [] }, { compute: ['crunch.other'] }] as Array<Partial<CompileOptions>>) {
      const { calls, code } = jobs(letOf('crunch.parse(post.body)'), extra);
      expect(calls).toEqual([]);
      expect(code).toContain('$.$z(0, "parse")');
    }
  });
});

describe('the page module', () => {
  test('a result in the page: the let has it, the same object at every read, and the module does not load', async () => {
    const m = lazyMod();
    const r = await render(PAGE, { lazyHelpers: m.helpers, compute: COMPUTE, dev: false });
    const slot = document.head.querySelector('script[data-sn]:last-of-type')!;
    expect(JSON.parse(slot.textContent!)).toEqual({ k: callKey(['a b c']), v: parse('a b c') });
    expect(r.root.querySelector('p')!.textContent).toBe('3');
    r.root.querySelector('button')!.click();
    await r.settle();
    expect(r.root.querySelector('b')!.textContent).toBe('1');
    expect(m.loads).toEqual([]);
    expect(m.calls).toEqual([]);
  });

  test('the same object at every read', async () => {
    const m = lazyMod();
    const seen: unknown[] = [];
    const r = await render(withData(`<main data-sn-let="{ doc: crunch.parse(post.body) }"><p data-sn-text="keep(doc)"></p><i data-sn-text="keep(doc)"></i></main>`), { lazyHelpers: m.helpers, compute: COMPUTE, helpers: { keep: (d: unknown) => { seen.push(d); return 'x'; } }, dev: false });
    await r.settle();
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.every((x) => x === seen[0] && x !== undefined)).toBe(true);
  });

  test('a result for other arguments than the call has now: the module loads and the call is the browser\'s', async () => {
    const m = lazyMod();
    // the server's answer for other data than the page has now (an older article)
    const r = await render(PAGE, { lazyHelpers: m.helpers, compute: NO_SERVER, dev: false, firstPaint: { afterDraw: () => { document.head.querySelector('script[data-sn]:last-of-type')!.textContent = JSON.stringify({ k: callKey(['other text']), v: parse('x y') }); } } });
    expect(r.root.querySelector('p')!.textContent).toBe('later');
    expect(m.loads).toEqual([1]);
    m.open();
    await r.settle();
    expect(r.root.querySelector('p')!.textContent).toBe('3');
    expect([...new Set(m.calls)]).toEqual(['a b c']);
  });

  test('an empty placeholder: exactly the waiting let without compute', async () => {
    const run = async (compute: boolean) => {
      const m = lazyMod();
      const r = await render(PAGE, { lazyHelpers: m.helpers, ...(compute ? { compute: NO_SERVER } : {}), dev: false });
      const before = [r.root.querySelector('p')!.textContent, m.loads.length];
      m.open();
      await r.settle();
      return [...before, r.root.querySelector('p')!.textContent, [...new Set(m.calls)]];
    };
    expect(await run(true)).toEqual(await run(false));
    expect(await run(true)).toEqual(['later', 1, '3', ['a b c']]);
  });

  test.each([
    ['not JSON', '{"k": nope'],
    ['JSON without `v`', '{"k":"1"}'],
    ['JSON that is no object', '[1]'],
  ])('a result that is not usable (%s) is dev warning 39, naming the call, and no result', async (_, text) => {
    const m = lazyMod();
    const r = await render(PAGE, { lazyHelpers: m.helpers, compute: { helpers: ['crunch.parse'], run: { 'crunch.parse': () => 'unused' } }, strict: false, dev: true, firstPaint: { afterDraw: () => { document.head.querySelector('script[data-sn]:last-of-type')!.textContent = text; } } });
    await r.flush();
    const w = r.warnings().filter((x) => x.code === 39);
    expect(w).toHaveLength(1);
    expect(w[0]!.message).toContain('the result the server wrote into the page for `crunch.parse(…)`');
    expect(w[0]!.message).toContain('the browser runs the helper itself');
    expect(r.warnings().some((x) => x.code === 5)).toBe(false);
    expect(r.root.querySelector('p')!.textContent).toBe('later');
  });

  test('a result is frozen at every depth, as memo() freezes the helper\'s own: a component cannot change it for later reads', async () => {
    const m = lazyMod();
    const seen: Array<{ words: string[] }> = [];
    const r = await render(withData(`<main data-sn-let="{ doc: crunch.parse(post.body) }"><p data-sn-text="keep(doc)"></p></main>`), { lazyHelpers: m.helpers, compute: COMPUTE, helpers: { keep: (d: { words: string[] }) => { seen.push(d); return 'x'; } }, dev: false });
    await r.settle();
    const doc = seen.find((x) => x !== undefined)!;
    expect(doc.words).toEqual(['a', 'b', 'c']);
    expect(Object.isFrozen(doc) && Object.isFrozen(doc.words)).toBe(true);
    expect(() => { 'use strict'; doc.words.push('d'); }).toThrow(TypeError);
  });
});

describe('the early script', () => {
  test('a result in the page: the let is early, painted before the page module, which takes over without writing', async () => {
    const m = lazyMod();
    await firstPaint(PAGE, { lazyHelpers: m.helpers, compute: COMPUTE });
    expect(document.querySelector('p')!.textContent).toBe('3');
    expect(m.loads).toEqual([]);

    const records: MutationRecord[] = [];
    let painted = '';
    const o = new MutationObserver((rs) => { records.push(...rs); });
    const r = await render(PAGE, { lazyHelpers: m.helpers, compute: COMPUTE, dev: false, firstPaint: { afterDraw: () => { painted = document.body.innerHTML; o.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true }); } } });
    await r.settle();
    records.push(...o.takeRecords());
    o.disconnect();
    expect(painted).toContain('>3</p>');
    expect(records.filter((x) => x.type !== 'attributes' || !/^data-sn/.test(x.attributeName ?? ''))).toEqual([]);
    expect(m.loads).toEqual([]);
  });

  test('an empty placeholder: what reads the let is the page module\'s, as without compute; then it waits as before', async () => {
    const m = lazyMod();
    // without compute, the waiting let is not early: its binding is the page module's
    await firstPaint(PAGE, { lazyHelpers: m.helpers });
    const without = document.body.innerHTML;
    expect(document.querySelector('p')!.textContent).toBe('');
    // with compute and no result: the same first paint (the binding throws, and is left to the page module)
    await firstPaint(PAGE, { lazyHelpers: m.helpers, compute: NO_SERVER });
    expect(document.querySelector('p')!.textContent).toBe('');
    expect(document.body.innerHTML).toBe(without);
    const r = await render(PAGE, { lazyHelpers: m.helpers, compute: NO_SERVER, dev: false, firstPaint: true });
    expect(r.root.querySelector('p')!.textContent).toBe('later');
    expect(m.loads).toEqual([1]);
    m.open();
    await r.settle();
    expect(r.root.querySelector('p')!.textContent).toBe('3');
  });

  test('the early file looks the result up only on a page with a computable call', () => {
    // (next: the draw module runs rt/computed.ts over the placeholders, and the let's call reads it)
    const draw = (let_: string) => nextCode(withData(letOf(let_)), { ...opts(), prerender: true }, { draw: true }).page.draw ?? '';
    const one = draw('crunch.parse(post.body)');
    expect(one).toContain('from "@tiaforge-ui/sinter/next/computed"');
    expect(one).toContain('$q(0, "parse", () => [');
    // a page with no computable call has no lookup in its early file
    expect(draw('crunch.parse(s)')).not.toContain('computed');
  });
});

test('a swap: the incoming page\'s placeholders are read, as its data is', async () => {
  // (the page the last test rendered is gone, as a swap's is)
  try { instance(document).destroy(); } catch { /* none */ }
  const r = compile(PAGE, { ...opts(), swap: true });
  const imports = [...r.module.matchAll(/^import (.*) from (['"])(.*)\2;$/gm)];
  let loads = 0;
  const scope: Record<string, unknown> = { $laterH: later, $lp$0: () => new Promise(() => {}), $load: () => { loads++; return new Promise(() => {}); }, sn$lets: lets, sn$computed: computed };
  for (const [, what] of imports) {
    const named = /^\{ (.*) \}$/.exec(what!)?.[1];
    if (named) for (const n of named.split(', ')) if (!n.includes(' as ')) scope[n] = (runtime as Record<string, unknown>)[n];
  }
  const body = r.module.replace(/^import .*$/gm, '').replace(/import\("\/lazy\.js"\)/, '$load()').replaceAll('import.meta.url', '$url');
  const SWAPPING = Symbol.for('sinter.swapping'), PAGES = Symbol.for('sinter.pages');
  const head = (text: string, post: string) => r.html.replace(/^[^]*<head>([^]*)<\/head>[^]*$/, '$1')
    .replace(new RegExp(`<script type="application/json" data-sn="${r.embed[0]!.id}">[^<]*</script>`), `<script type="application/json" data-sn="${r.embed[0]!.id}">${JSON.stringify({ body: post })}</script>`)
    .replace(/<script type="application\/json" data-sn="(\d+)"><\/script>(?![^]*data-sn="\d+")/, `<script type="application/json" data-sn="$1">${text}</script>`);
  const visit = (text: string, post: string) => {
    document.head.innerHTML = head(text, post);
    document.body.innerHTML = /<body>([^]*)<\/body>/.exec(r.html)![1]!;
  };
  visit(JSON.stringify({ k: callKey(['a b c']), v: { words: [1, 2, 3, 4, 5] } }), 'a b c');
  (globalThis as Record<symbol, unknown>)[SWAPPING] = true;
  try {
    const fn = new Function(...Object.keys(scope), '$url', `return (async () => { ${body} })();`);
    await fn(...Object.values(scope), 'http://localhost/assets/a.js');
  } finally { delete (globalThis as Record<symbol, unknown>)[SWAPPING]; }
  const page = (globalThis as unknown as Record<symbol, Record<string, { boot: () => sinter.App }>>)[PAGES]!['http://localhost/assets/a.js']!;
  // the compute placeholder is one of the head nodes a swap brings in with the page
  expect(owned(document.head).some((n) => (n as Element).getAttribute?.('data-sn') === String(r.compute![0]!.id))).toBe(true);
  const first = page.boot();
  await new Promise((ok) => setTimeout(ok, 0));
  expect(document.querySelector('p')!.textContent).toBe('5');
  first.destroy();
  // the next visit (another article): its own data and result
  visit(JSON.stringify({ k: callKey(['d e']), v: { words: [1, 2] } }), 'd e');
  const second = page.boot();
  await new Promise((ok) => setTimeout(ok, 0));
  expect(document.querySelector('p')!.textContent).toBe('2');
  second.destroy();
  expect(loads).toBe(0);
});

// A component with an early renderer whose script loads with a lazy package (as `<md-view>` in sinter-markdown with the
// package in `lazy`): it starts with the props of the moment its script arrives. Whatever the order in which the helper's
// module, the script and the mount come, the page must end as the same app without compute (a miss) does, and an
// early-rendered root must not be kept for props that changed before `connected()` (a hit).
describe('an early-rendered component whose script loads lazily', () => {
  const VIEW = '<template data-sn-props="{ doc?: { words: string[] } | null; n?: number }"><div class="v"></div></template>';
  const draw = (root: Element, p: { doc?: { words: string[] } | null; n?: number }) => { root.textContent = p.doc ? `${p.doc.words.join('+')}/${p.n ?? 0}` : ''; };
  /** md-view's way: an early root is kept, as built from the props it has at `connected()` */
  class XView {
    declare early: boolean; declare root: HTMLElement; declare props: { doc?: { words: string[] } | null; n?: number };
    connected() { if (!this.early) draw(this.root, this.props); }
    propsChanged() { draw(this.root, this.props); }
  }
  /** the script's loader (lazy.ts `later`'s shape): it resolves when the test opens it */
  const lazyScript = () => {
    let open!: () => void;
    const gate = new Promise<void>((ok) => { open = ok; });
    return { open, load: Object.assign(() => gate.then(() => XView), { l: 1 as const }) };
  };
  const page = withData(`<main data-sn-state="{ n: 0 }" data-sn-let="{ doc: crunch.parse(post.body) }"><x-view data-sn-with="{ doc, n }"></x-view><button data-sn-on-click="n++"></button></main>`);
  const run = async (order: Array<'module' | 'script' | 'click'>, compute?: typeof COMPUTE | typeof NO_SERVER) => {
    const m = lazyMod(), s = lazyScript();
    let painted = '';
    const r = await render(page, { lazyHelpers: m.helpers, ...(compute ? { compute } : {}), dev: false, components: { 'x-view': VIEW }, scripts: { 'x-view': s.load }, earlyRenderers: { 'x-view': draw },
      firstPaint: { afterDraw: () => { painted = document.querySelector('.v')!.textContent!; } } });
    for (const step of order) {
      if (step === 'module') m.open(); else if (step === 'script') s.open(); else (r.root.querySelector('button') as HTMLButtonElement).click();
      // (the other one may still be on its way: no settle until both have come)
      for (let i = 0; i < 5; i++) await r.flush();
    }
    await r.settle();
    return { painted, end: r.root.querySelector('.v')!.textContent };
  };
  const orders: Array<Array<'module' | 'script'>> = [['module', 'script'], ['script', 'module']];

  test.each(orders)('an empty placeholder ends as without compute: %s first', async (...order) => {
    const lazy = await run(order);
    const miss = await run(order, NO_SERVER);
    expect(lazy).toEqual({ painted: '', end: 'a+b+c/0' });
    expect(miss).toEqual(lazy);
  });

  test.each(orders)('a result in the page: painted early and kept; a prop changed before the script connects is built: %s first', async (...order) => {
    expect(await run(order, COMPUTE)).toEqual({ painted: 'a+b+c/0', end: 'a+b+c/0' });
    expect(await run(['click', ...order], COMPUTE)).toEqual({ painted: 'a+b+c/0', end: 'a+b+c/1' });
  });
});
