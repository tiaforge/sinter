// `Math` at build time (docs/first-paint.md, Build-time constants): its functions and constants are the browser's,
// so an expression over constants that uses them is a constant; `Math.random` is not, however it is read.
import { describe, expect, test } from 'vitest';
import { compile } from '../../src/compiler/index.js';
import { render } from '../../src/testing/index.js';

const build = (body: string, more: Record<string, unknown> = {}) => compile(`<!doctype html><html><head><title>x</title></head><body>${body}</body></html>`, {
  file: '/p/index.html', root: '/p', dev: false, prerender: true, moduleSrc: '/@sinter/index.html.js',
  helpers: { module: '', names: [], namespaces: {} }, readFile: (f: string) => { throw new Error(`no such file: ${f}`); }, ...more,
});
const errors = (out: ReturnType<typeof build>) => out.diagnostics.filter((d) => d.severity === 'error').map((d) => `${d.code} ${d.message}`);

describe('Math over constants', () => {
  test('is computed at build time wherever a constant is: the page ships no JavaScript', () => {
    const out = build(`<main data-sn-state="{ list: [3, 9, 4], half: Math.round(4.6) }" data-sn-let="{ top: Math.max(...list) }">
      <p data-sn-text="Math.max(1, 2)"></p><b data-sn-text="half"></b><i data-sn-text="top"></i>
      <u data-sn-attr="{ title: Math.floor(Math.PI) }"></u><s data-sn-style="{ width: Math.min(120, 100) + '%' }"></s>
      <template data-sn-if="Math.sign(-2) < 0"><em>below</em></template><template data-sn-else><em>above</em></template>
      <ul><template data-sn-for="x in list"><li data-sn-text="Math.min(x, 5)"></li></template></ul>
      <ol><template data-sn-for="x in list.map(Math.sqrt)"><li data-sn-text="x > 2"></li></template></ol></main>`);
    expect(errors(out)).toEqual([]);
    expect(out.static).toBe(true);
    expect(out.html).not.toContain('<script');
    for (const s of ['<p>2</p>', '<b>5</b>', '<i>9</i>', '<u title="3"></u>', '<em>below</em>', '<li>3</li><li>5</li><li>4</li>', '<li>false</li>']) expect(out.html).toContain(s);
    expect(out.html).toMatch(/<s style="width: ?100%;?"><\/s>/);
    expect(out.html).not.toContain('above');
  });

  test('shows what the browser computes over state something writes', async () => {
    const page = (written: boolean) => `<main data-sn-state="{ d: [-0.4, 2.5, 7] }">${written ? '<i data-sn-on-click="d = [...d]"></i>' : ''}<ul><template data-sn-for="x in d"><li data-sn-attr="{ title: Math.trunc(x) }" data-sn-text="Math.round(x) + '/' + Math.max() + '/' + Math.sqrt(-1)"></li></template></ul></main>`;
    const rows = async (written: boolean) => { const r = await render(page(written)); await r.flush(); return [...r.root.querySelectorAll('li')].map((e) => `${e.title}|${e.textContent}`); };
    expect(await rows(false)).toEqual(['0|0/-Infinity/NaN', '2|3/-Infinity/NaN', '7|7/-Infinity/NaN']);
    expect(await rows(false)).toEqual(await rows(true));
  });
});

describe('what stays in the browser', () => {
  const EXPRS = {
    'Math.random()': 'Math.random() < 2', 'a computed key': `Math['ran' + 'dom']() < 2`, 'destructured': '(({ random }) => random() < 2)(Math)',
    'as a callback': '[1].map(Math.random).length', 'a descriptor': `Object.getOwnPropertyDescriptor(Math, 'random').value() < 2`,
    'copied': 'Object.keys(Object.getOwnPropertyDescriptors(Math)).length', 'a name it lacks': 'Math.nope', 'Math itself': 'Math', 'Math in data': '[Math]',
  };
  for (const [name, x] of Object.entries(EXPRS)) test(name, () => {
    for (const body of [`<p data-sn-text="${x}"></p>`, `<p data-sn-attr="{ title: ${x} }"></p>`, `<main data-sn-state="{ v: ${x} }"><p data-sn-text="v"></p></main>`,
      `<ul><template data-sn-for="i in [1]"><li data-sn-text="${x}"></li></template></ul>`]) {
      const out = build(body);
      expect(errors(out), body).toEqual([]);
      expect(out.static, body).toBeFalsy();
      expect(out.html, body).toContain('<script');
    }
  });

  test('a build cannot be changed through it', () => {
    build(`<p data-sn-text="Object.assign(Math, { max: () => 7 }) && 1"></p>`);
    build(`<p data-sn-text="Object.defineProperty(Math, 'zz', { value: 7 }) && 1"></p>`);
    expect(Math.max(1, 2)).toBe(2);
    expect('zz' in Math).toBe(false);
  });
});

test('a field over a helper and `Math` that JSON cannot hold is not embedded: the browser computes it', () => {
  const helpers = { module: '/h.js', names: ['some'], namespaces: {} };
  const more = { helpers, helperValues: { some: (n: number) => Array(n).fill(4) }, helperFold: new Map([['some', { fold: true }]]) };
  const page = (n: number) => `<main data-sn-state="{ was: 0, lo: Math.min(...some(${n})) }"><button data-sn-on-click="was = lo" data-sn-text="was"></button></main>`;
  expect(errors(build(page(2), more))).toEqual([]);
  expect(build(page(2), more).html).toMatch(/<script type="application\/json"[^>]*>4<\/script>/);
  const out = build(page(0), more);
  expect(errors(out)).toEqual([]);
  expect(out.html).not.toContain('>null<');
  expect(out.module).toContain('Math.min(');
});
