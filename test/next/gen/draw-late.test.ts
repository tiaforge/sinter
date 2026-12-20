// SN551 (emit-draw.ts `lateOnly`): a draw module that paints nothing only because of `data-sn-early="off"` names the
// uses with the attribute (`GeneratedPage.drawLate`); a draw that paints something else, or is empty for other
// reasons, names none. The diagnostic (build/plugin.ts `lateDrawDiagnostic`): at the use in the page's source.
import { afterEach, expect, test } from 'vitest';
import { generatePage } from '../../../src/next/gen/index.js';
import { lateDrawDiagnostic } from '../../../src/next/build/plugin.js';
import { compileFixture, fixtureOpts, FIXTURES } from './fixtures.js';

const card = '<template data-sn-props="{ n: number }"><section><b data-sn-text="n"></b><template data-sn-if="n > 0"><i data-sn-text="n * 2"></i></template><ul><template data-sn-for="x in [n, n + 1]" data-sn-key="x"><li data-sn-text="x"></li></template></ul></section></template>';
const page = (body: string) => `<!doctype html><html><head><title>t</title></head><body><main data-sn-state="{ k: 1 }" data-sn-attr="{ 'aria-label': 'k ' + k }"><button data-sn-on-click="k++">k</button>${body}</main></body></html>`;
const made: string[] = [];
afterEach(() => { for (const n of made.splice(0)) delete FIXTURES[n]; });

/** the page's draw: its module, and the uses SN551 names */
function draw(name: string, body: string, components: Record<string, string> = { 'x-card': card }) {
  FIXTURES[name] = { html: page(body), components };
  made.push(name);
  const g = generatePage(compileFixture(name), { format: 'function', todo: 'skip', ...fixtureOpts(name), draw: true, shareT: true });
  return { code: g.draw, late: g.drawLate };
}

test('SN551: the only use the draw would paint has `data-sn-early="off"`: named (an `aria-label` is no paint)', () => {
  const d = draw('l-only', '<x-card data-sn-with="{ n: k }" data-sn-early="off"></x-card>');
  expect(d.code).toBeTruthy();
  expect(d.late).toEqual(['x-card']);
  // (without the attribute: drawn, nothing to report)
  expect(draw('l-none', '<x-card data-sn-with="{ n: k }"></x-card>').late).toBeUndefined();
});

test('SN551: the uses inside it are named by the outermost tag with the attribute', () => {
  const box = '<template data-sn-props="{ n: number }"><div><x-card data-sn-with="{ n }"></x-card></div></template>';
  expect(draw('l-outer', '<x-box data-sn-with="{ n: k }" data-sn-early="off"></x-box>', { 'x-card': card, 'x-box': box }).late).toEqual(['x-box']);
});

test('SN551: not when the draw paints something else (the attribute on a widget below the fold)', () => {
  for (const [name, other] of [['l-below', '<template data-sn-if="k > 0"><h1>Shown</h1></template>'], ['l-text', '<p data-sn-text="$url.q"></p>']]) {
    const d = draw(name!, other + '<x-card data-sn-with="{ n: k }" data-sn-early="off"></x-card>');
    expect(d.code).toBeTruthy();
    expect(d.late).toBeUndefined();
  }
});

test('SN551: not when the draw is empty for other reasons', () => {
  // (a closed dialog's content is the runtime's, with the attribute or without)
  expect(draw('l-dialog', '<dialog><x-card data-sn-with="{ n: k }" data-sn-early="off"></x-card></dialog>').late).toBeUndefined();
  // (what the use draws is already the HTML's: values the build wrote)
  const flat = '<template data-sn-props="{ n: number }"><section><b data-sn-text="n"></b></section></template>';
  expect(draw('l-flat', '<x-card data-sn-with="{ n: k }" data-sn-early="off"></x-card>', { 'x-card': flat }).late).toBeUndefined();
  // (no use with the attribute: an empty draw is not this warning's)
  expect(draw('l-plain', '<dialog><x-card data-sn-with="{ n: k }"></x-card></dialog>').late).toBeUndefined();
});

test('SN551: the diagnostic names the page and the uses, at the first use the page writes', () => {
  const html = '<!doctype html>\n<body>\n  <main>\n    <email-reader data-sn-with="{ open }" data-sn-early="off"></email-reader>\n';
  const d = lateDrawDiagnostic(html, '/app/mail/view/index.html', ['email-reader']);
  expect(d).toMatchObject({ severity: 'warning', code: 'SN551', file: '/app/mail/view/index.html', line: 4, col: 5 });
  expect(d.message).toBe('`data-sn-early="off"` on `<email-reader>` leaves this page\'s first paint with nothing the draw renders: on the next back end the draw can render it, and without it the first frame waits for the first-render file');
  // (a use inside a component the page uses: at the page's start)
  const two = lateDrawDiagnostic('<body><x-a></x-a></body>', 'p.html', ['x-a', 'x-b']);
  expect([two.line, two.col]).toEqual([1, 1]);
  expect(two.message).toContain('on `<x-a>` and `<x-b>` leaves');
  expect(two.message).toContain('can render them');
});
