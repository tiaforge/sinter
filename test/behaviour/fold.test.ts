// Helpers over constants run at build time (docs/spec.md, Helpers at build time): a helper call in a binding
// or a state initializer whose arguments are build-time constants runs in the compiler when the static check
// lets it, and its plain-data result joins the constants; `file:` values are constants too.
import { describe, expect, test } from 'vitest';
import { compile, type CompileOptions, type CompileResult } from '../../src/compiler/index.js';
import type { GeneratedPage } from '../../src/next/gen/index.js';
import { compileParts } from '../../src/compiler/passes.js';
import { firstPaint, render } from '../../src/testing/index.js';
import type { FoldVerdict } from '../../src/fold-check.js';
import { nextCode } from '../helpers/next-code.js';

const yes: FoldVerdict = { fold: true };
const no = (reason: string): FoldVerdict => ({ fold: false, reason, file: '/p/src/lib/x.ts', line: 3, col: 7, chain: ['stamp'] });

/** the options a build compiles a page under /p with, the helpers given (values and verdicts) */
function options(helpers: Record<string, [unknown, FoldVerdict]>, o: Partial<CompileOptions> = {}, files: Record<string, string> = {}): CompileOptions {
  const names = Object.keys(helpers).filter((k) => !k.includes('.'));
  const ns: Record<string, { module: string; members: string[] }> = {};
  const values: Record<string, unknown> = {}, fold = new Map<string, FoldVerdict>();
  for (const [k, [v, verdict]] of Object.entries(helpers)) {
    const [a, b] = k.split('.') as [string, string | undefined];
    if (b) { (ns[a] ??= { module: `/src/${a}.ts`, members: [] }).members.push(b); ((values[a] ??= {}) as Record<string, unknown>)[b] = v; fold.set(`${a}$${b}`, verdict); }
    else { values[a] = v; fold.set(a, verdict); }
  }
  return {
    file: '/p/index.html', root: '/p', dev: true, prerender: true,
    helpers: { module: '/src/sinter.helpers.ts', names, namespaces: ns },
    readFile: (f) => { const t = files[f.replace(/^\/p\//, '')]; if (t === undefined) throw new Error(`no such file: ${f}`); return t; },
    helperValues: values, helperFold: fold, ...o,
  };
}
/**
 * compiles a page under /p as a build does, with the helpers given; `next`: the page as the next back end generates it,
 * with its draw module, and `code` its module (compiled when read: a compile calls the helpers)
 */
function build(html: string, helpers: Record<string, [unknown, FoldVerdict]>, o: Partial<CompileOptions> = {}, files: Record<string, string> = {}) {
  const opts = options(helpers, o, files);
  let next: GeneratedPage | undefined;
  return Object.defineProperties(compile(html, opts) as CompileResult & { readonly next: GeneratedPage; readonly code: string }, {
    next: { get: () => (next ??= nextCode(html, opts, { draw: true }).page) },
    code: { get: () => (next ??= nextCode(html, opts, { draw: true }).page).code ?? '' },
  });
}
const errors = (out: ReturnType<typeof build>) => out.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.code} ${d.message}`);
const warnings = (out: ReturnType<typeof build>) => out.diagnostics.filter((d) => d.code === 'SN534').map((d) => d.message);
const upper = (s: string) => s.toUpperCase();

describe('a helper call over constants runs at build time', () => {
  test('in a binding: its result is written into the HTML, and the page module does not call it', () => {
    const out = build(`<main data-sn-state="{ name: 'ada' }"><p data-sn-text="upper(name)"></p></main>`, { upper: [upper, yes] });
    expect(errors(out)).toEqual([]);
    expect(out.html).toContain('<p>ADA</p>');
    expect(out.code).not.toContain('upper');
  });

  test('in a state initializer, a namespace member, a let over a helper, and the list of a loop that unrolls', () => {
    const split = (s: string) => s.split(' ').map((w) => ({ w }));
    const out = build(`<main data-sn-state="{ title: fmt.title('hello world') }" data-sn-let="{ words: split(title) }">
      <h1 data-sn-text="title"></h1><ul><template data-sn-for="x in words"><li data-sn-text="x.w"></li></template></ul></main>`,
    { 'fmt.title': [(s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase()), yes], split: [split, yes] });
    expect(errors(out)).toEqual([]);
    expect(out.html).toContain('<h1>Hello World</h1>');
    expect(out.html).toMatch(/<li>Hello<\/li><li>World<\/li>/);
    expect(out.code).not.toMatch(/fmt\$title|split/);
  });

  test('a page calls a helper once per arguments (and once more for the check), whatever its passes evaluate; the next page again', () => {
    let calls = 0;
    const words = (s: string) => { calls++; return s.split(' ').map((w) => ({ w })); };
    // a let read by several bindings, a loop that unrolls, and a decided condition: the page is compiled twice
    const html = `<main data-sn-state="{ s: 'a b c' }" data-sn-let="{ ws: words(s) }"><b data-sn-text="ws.length"></b>
      <ul><template data-sn-for="x in ws"><li data-sn-text="x.w"></li></template></ul><template data-sn-if="ws.length > 2"><i>long</i></template><p data-sn-text="words(s)[0].w"></p></main>`;
    const out = build(html, { words: [words, yes] }, { dev: false });
    expect(errors(out)).toEqual([]);
    expect(out.html).toMatch(/<li>a<\/li><li>b<\/li><li>c<\/li>/);
    expect(calls).toBe(2);
    // another page (another file) starts again
    build(html, { words: [words, yes] }, { dev: false, file: '/p/other.html' });
    expect(calls).toBe(4);
  });

  test('a build (`foldLog`): each distinct call runs twice in the page, as everywhere, and is logged once for the cross-check at the end of the build; a call over its result by reference', () => {
    let calls = 0;
    const words = (s: string) => { calls++; return s.split(' '); };
    const log: unknown[] = [];
    const out = build(`<main data-sn-state="{ s: 'a b' }" data-sn-let="{ ws: words(s) }"><b data-sn-text="words(s).length"></b><i data-sn-text="words(s)[0]"></i><u data-sn-text="size(ws)"></u></main>`,
      { words: [words, yes], size: [(x: string[]) => x.length, yes] }, { dev: false, foldLog: (k, a, r, id) => log.push([k, a, r, id]) });
    expect(out.html).toContain('<b>2</b><i>a</i><u>2</u>');
    expect(calls).toBe(2);
    expect(log).toEqual([['words', [{ v: 'a b' }], 'j["a","b"]', 0], ['size', [{ r: 0 }], 'j2', 1]]);
  });

  test('not in a handler: a click runs it in the browser', async () => {
    let calls = 0;
    const out = build(`<main data-sn-state="{ n: '' }"><button data-sn-on-click="n = upper('x')"></button><p data-sn-text="n"></p></main>`, { upper: [(s: string) => { calls++; return s.toUpperCase(); }, yes] });
    expect(errors(out)).toEqual([]);
    expect(calls).toBe(0);
    expect(out.code).toContain('upper');
  });

  test('a helper the static check does not let fold stays in the browser, and SN322 says why on a static page', () => {
    const out = build(`<main data-sn-state="{ s: 'x' }"><p data-sn-text="stamp(s)"></p></main>`, { stamp: [(s: string) => s + Date.now(), no('`Date`')] }, { static: true });
    expect(out.html).toContain('<p data-sn="');
    expect(errors(out)).toEqual(expect.arrayContaining([expect.stringContaining('but `data-sn-text` (`stamp()` cannot run at build time: it reaches `Date` (src/lib/x.ts:3:7), which is not one of the globals a build-time call may use) runs in the browser')]));
  });

  test('a call that throws, returns what is not plain data, or another result the second time: in the browser, SN534 at the call (dev), once', () => {
    let n = 0;
    const out = build(`<main data-sn-state="{ s: 'x' }"><p data-sn-text="boom(s)"></p><p data-sn-text="when(s)"></p><p data-sn-text="drift(s)"></p><p data-sn-text="boom(s) + 1"></p></main>`, {
      boom: [() => { throw new Error('nope'); }, yes], when: [() => new Date(0), yes], drift: [() => String(n++), yes],
    });
    expect(warnings(out)).toEqual([
      '`boom()` threw at build time (nope), so this call stays in the browser',
      '`when()` returned something that is not plain data (JSON values), so this call stays in the browser',
      '`drift()` returned another result when called again with the same arguments: a helper must be pure, so this call stays in the browser',
      '`boom()` threw at build time (nope), so this call stays in the browser',
    ]);
    expect(out.diagnostics.find((d) => d.code === 'SN534')!.severity).toBe('warning');
    expect(out.code).toMatch(/boom/);
    // a production build does not warn
    expect(warnings(build(`<main data-sn-state="{ s: 'x' }"><p data-sn-text="boom(s)"></p></main>`, { boom: [() => { throw new Error('nope'); }, yes] }, { dev: false }))).toEqual([]);
    // and runs each call twice too: a helper that changes between calls in a way the static check cannot see stays in the browser
    let m = 0;
    const prod = build(`<main data-sn-state="{ s: 'x' }"><p data-sn-text="drift(s)"></p><i data-sn-text="upper(s)"></i></main>`, { drift: [() => String(m++), yes], upper: [upper, yes] }, { dev: false });
    expect(prod.html).toContain('<i>X</i>');
    expect(prod.html).not.toMatch(/<p>\d<\/p>/);
    expect(prod.code).toMatch(/drift/);
  });

  test('render() and firstPaint() fold too: a helper whose own source reads only its arguments', async () => {
    const r = await firstPaint(`<main data-sn-state="{ s: 'ab' }"><p data-sn-text="twice(s)"></p><i data-sn-text="later(s)"></i></main>`, { helpers: { twice: (s: string) => s + s, later: (s: string) => s + Date.now() } });
    expect(r.html).toContain('<p>abab</p>');
    expect(r.html).not.toMatch(/<i>ab\d+<\/i>/);
    const rendered = await render(`<main data-sn-state="{ s: 'ab' }"><p data-sn-text="twice(s)"></p></main>`, { helpers: { twice: (s: string) => s + s } });
    expect(rendered.root.querySelector('p')!.textContent).toBe('abab');
  });
});

describe('a folded value the browser still reads is written once, as embedded data', () => {
  const page = `<!doctype html><html><head></head><body><main data-sn-state="{ open: false, title: titled('hello world') }">
    <button data-sn-on-click="open = !open"></button><h1 data-sn-text="open ? title : '…'"></h1></main></body></html>`;
  const titled = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());

  test('the state field reads it from the head; the helper is in neither the page module nor the early file', () => {
    const out = build(page, { titled: [titled, yes] }, { early: { module: null } });
    expect(errors(out)).toEqual([]);
    expect(out.html).toMatch(/<script type="application\/json" data-sn="(\d+)">"Hello World"<\/script>/);
    // (next: the embedded value at the end of the body; the draw module is the early file)
    const id = /data-sn="(\d+)">"Hello World"/.exec(out.next.html)![1];
    expect(out.code).toContain(`$.$d(${id})`);
    expect(out.code).not.toContain('titled');
    expect(out.next.draw ?? '').not.toContain('titled');
  });

  test('a helper that returns `undefined` for a field the browser still reads: not embedded (JSON has no such value), the browser calls it', async () => {
    const html = `<!doctype html><html><head></head><body><main data-sn-state="{ open: false, title: pick('x') }">
      <button id="t" data-sn-on-click="open = !open"></button><h1 data-sn-text="open ? String(title) : '…'"></h1></main></body></html>`;
    const pick = (s: string): string | undefined => (s === 'y' ? s : undefined);
    for (const dev of [true, false]) {
      const out = build(html, { pick: [pick, yes] }, { early: { module: null }, dev });
      expect(errors(out)).toEqual([]);
      expect(out.html).not.toMatch(/<script type="application\/json" data-sn="\d+">/);
      expect(out.code).toContain('pick');
    }
    const r = await render(html, { helpers: { pick } });
    r.root.querySelector<HTMLElement>('#t')!.click();
    await r.flush();
    expect(r.root.querySelector('h1')!.textContent).toBe('undefined');
  });

  test('a value the early file reads stays in the head; one only the page module reads is at the end of the body', async () => {
    // `title` shows when the stored `open` is true (the early file names it); `sub` only after a click
    const html = `<!doctype html><html><head></head><body><main data-sn-state="{ open: false, last: '', title: titled('hello world'), sub: titled('later on') }">
      <input type="checkbox" data-sn-model="open" data-sn-persist="open"><button data-sn-on-click="last = sub"></button>
      <h1 data-sn-text="open ? title : '…'"></h1><h2 data-sn-text="last"></h2></main></body></html>`;
    const out = build(html, { titled: [titled, yes] }, { early: { module: null }, dev: false });
    expect(errors(out)).toEqual([]);
    const head = out.html.slice(0, out.html.indexOf('</head>')), body = out.html.slice(out.html.indexOf('<body'));
    expect(head).toMatch(/<script type="application\/json" data-sn="\d+">"Hello World"<\/script>/);
    expect(head).not.toContain('Later On');
    expect(body).toMatch(/<script type="application\/json" data-sn="\d+">"Later On"<\/script>\s*<\/body>/);
    // the page module finds the one at the end of the body by its id, as it finds the head's
    const r = await render(html, { helpers: { titled }, firstPaint: true });
    await r.settle();
    expect(document.body.lastElementChild!.textContent).toBe('"Later On"');
    r.root.querySelector('button')!.click();
    await r.flush();
    expect(r.root.querySelector('h2')!.textContent).toBe('Later On');
    (r.root.querySelector('input') as HTMLInputElement).click();
    await r.flush();
    expect(r.root.querySelector('h1')!.textContent).toBe('Hello World');
  });

  test('the early script reads the value: its state is made with every field, a stored model shows it and a branch over another field is as its initial value says', async () => {
    // (the early script read the value from an element that was not parsed yet when it started: the initializer threw,
    // the state had no field, and `!done` was painted as true, to be taken out again when the page module mounted)
    const html = `<!doctype html><html><head></head><body><main data-sn-state="{ pinned: false, done: true, title: titled('hello world') }">
      <input type="checkbox" data-sn-model="pinned" data-sn-persist="pinned"><button data-sn-on-click="done = !done; title = title + '!'"></button>
      <template data-sn-if="!done"><p id="todo">to do</p></template><template data-sn-else><p id="fine">done</p></template>
      <template data-sn-if="pinned"><h1 data-sn-text="title"></h1></template></main></body></html>`;
    localStorage.setItem('sn:pinned', 'true');
    try {
      const early = await firstPaint(html, { helpers: { titled }, storage: localStorage });
      expect(early.root.querySelector('h1')?.textContent).toBe('Hello World');
      expect(early.root.querySelector('#todo')).toBeNull();
      expect(early.root.querySelector('#fine')).not.toBeNull();
      // and the page module takes that over: the same elements, nothing painted to be removed
      let fine: Element | null = null;
      const r = await render(html, { helpers: { titled }, storage: localStorage, firstPaint: { afterEarly: () => { fine = document.querySelector('#fine'); } } });
      await r.settle();
      expect(fine).not.toBeNull();
      expect(document.querySelector('#fine')).toBe(fine);
      expect(r.root.querySelector('h1')!.textContent).toBe('Hello World');
    } finally { localStorage.clear(); }
  });

  test('where the value stands: after the head\'s leading <meta>s, before the early script (the dev server\'s tag) and everything else of the head', async () => {
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>t</title><link rel="icon" href="data:,"></head><body><main data-sn-state="{ pinned: false, title: titled('hello world'), sub: titled('second one'), head: parsedSoFar() }">
      <input type="checkbox" data-sn-model="pinned" data-sn-persist="pinned"><button data-sn-on-click="title = title + '!'; sub = sub + '!'; head = ''"></button>
      <template data-sn-if="pinned"><h1 data-sn-text="title"></h1><h2 data-sn-text="sub"></h2></template><i data-sn-text="head"></i></main></body></html>`;
    // (run in the browser alone: it reads the document; the early script calls it as it makes the state, when it starts)
    const parsedSoFar = () => [...document.head.children].map((e) => e.localName).join(' ');
    const order = (out: ReturnType<typeof build>) => [...out.html.slice(0, out.html.indexOf('</head>')).matchAll(/<meta|<title|<link rel="icon|<script src="\/early\.js"|"Hello World"|"Second One"/g)].map((m) => m[0].replace(/^</, ''));
    // a build (its head scripts are the Vite plugin's, put in before the first stylesheet or script that is no value)
    const helpers: Record<string, [unknown, FoldVerdict]> = { titled: [titled, yes], parsedSoFar: [parsedSoFar, no('reads the document')] };
    const built = build(html, { ...helpers }, { early: { module: null }, dev: false });
    expect(errors(built)).toEqual([]);
    expect(order(built)).toEqual(['meta', 'meta', '"Hello World"', '"Second One"', 'title', 'link rel="icon']);
    // the dev server: its early script's tag, a classic script that runs where it stands
    const dev = build(html, { ...helpers }, { early: { module: null, src: '/early.js' }, observe: true, moduleSrc: '/page.js' });
    expect(errors(dev)).toEqual([]);
    expect(order(dev)).toEqual(['meta', 'meta', '"Hello World"', '"Second One"', 'script src="/early.js"', 'title', 'link rel="icon']);
    // `firstPaint()` starts the early script there: the <meta>s and the values parsed, nothing after them
    localStorage.setItem('sn:pinned', 'true');
    try {
      const early = await firstPaint(html, { helpers: { titled, parsedSoFar }, storage: localStorage });
      expect(early.root.querySelector('i')?.textContent).toBe('meta meta script script');
      expect(early.root.querySelector('h1')?.textContent).toBe('Hello World');
      expect(early.root.querySelector('h2')?.textContent).toBe('Second One');
    } finally { localStorage.clear(); }
  });

  test('at run time and in the first paint: the value, a copy per state', async () => {
    const r = await render(page, { helpers: { titled } });
    expect(r.root.querySelector('h1')!.textContent).toBe('…');
    r.root.querySelector('button')!.click();
    await r.flush();
    expect(r.root.querySelector('h1')!.textContent).toBe('Hello World');
    const early = await firstPaint(page.replace('open: false', 'open: true').replace('data-sn-on-click="open = !open"', 'data-sn-on-click="open = false"'), { helpers: { titled } });
    expect(early.root.querySelector('h1')!.textContent).toBe('Hello World');
  });

  test('the state\'s function that reads it is at the state in the source map, after rows the build renders too', () => {
    // (compiled after the walk: it takes the state's site, not where the walk was last, the rows' template or their last element)
    const html = page.replace('</h1></main>', '</h1><ul><template data-sn-for="x in [1, 2]"><li data-sn-text="x"></li></template></ul></main>');
    const site = (render: boolean) => {
      if (!render) process.env.SN_RENDER = '0';
      try {
        const parts = compileParts(html, { file: '/p/index.html', root: '/p', dev: true, prerender: true, sourcemap: true, helpers: { module: '/src/sinter.helpers.ts', names: ['titled'], namespaces: {} }, readFile: () => { throw new Error('no'); }, helperValues: { titled }, helperFold: new Map([['titled', yes]]) });
        expect(parts.html).toContain('<li>2</li>');
        const i = parts.fns.findIndex((c) => c.includes('$.$d('));
        expect(i).toBeGreaterThanOrEqual(0);
        return parts.sources!.fns[i];
      } finally { delete process.env.SN_RENDER; }
    };
    const at = html.slice(0, html.indexOf('{ open')).split('\n');
    expect(site(true)).toMatchObject({ file: '/p/index.html', line: at.length, col: at.at(-1)!.length + 1 });
    expect(site(false)).toEqual(site(true));
  });

  test('a helper of a module that reaches a lazy package does not fold, with that reason', () => {
    const waits = build(`<main data-sn-state="{ s: 'x' }" data-sn-let="{ v: slow(s) }"><p data-sn-text="v"></p></main>`, { slow: [upper, yes] }, { static: true, lazyModule: (m) => (m === '/src/sinter.helpers.ts' ? ['fakelib'] : []) });
    expect(waits.html).not.toContain('<p>X</p>');
    expect(errors(waits)).toEqual(expect.arrayContaining([expect.stringContaining('`slow()` cannot run at build time: its module reaches a lazy package')]));
  });
});

describe('file: values are constants', () => {
  const files = { 'intro.txt': 'hello there', 'team.json': JSON.stringify({ people: [{ id: 1, name: 'Ada' }, { id: 2, name: 'Grace' }] }) };

  test('bindings and loops over them fold; when nothing in the browser reads one, it leaves the page, which can ship no JavaScript', () => {
    const out = build(`<!doctype html><html><head></head><body>
      <sn-resource name="intro" src="file:./intro.txt"></sn-resource>
      <sn-resource name="team" src="file:./team.json" select="people" key="id"></sn-resource>
      <p data-sn-text="upper(intro)"></p><b data-sn-text="$meta.intro.loading ? '…' : 'ready'"></b>
      <ul><template data-sn-for="p in team"><li data-sn-text="p.name"></li></template></ul></body></html>`, { upper: [upper, yes] }, { static: true }, files);
    expect(errors(out)).toEqual([]);
    expect(out.static).toBe(true);
    expect(out.html).toContain('<p>HELLO THERE</p>');
    expect(out.html).toContain('<b>ready</b>');
    expect(out.html).toMatch(/<li>Ada<\/li><li>Grace<\/li>/);
    expect(out.html).not.toContain('application/json');
  });

  test('what still runs in the browser reads it from the embedded data', () => {
    const out = build(`<!doctype html><html><head></head><body><sn-resource name="intro" src="file:./intro.txt"></sn-resource>
      <main data-sn-state="{ open: false }"><button data-sn-on-click="open = !open"></button><p data-sn-text="open ? intro : ''"></p><i data-sn-text="intro"></i></main></body></html>`, {}, {}, files);
    expect(errors(out)).toEqual([]);
    expect(out.html).toContain('<i>hello there</i>');
    expect(out.html).toContain('"hello there"</script>');
    expect(out.code).toContain('$.$r.intro');
  });
});
