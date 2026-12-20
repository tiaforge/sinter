// A draw module that shows none of the page's content (emit-draw.ts `bare`, `GeneratedPage.drawBare`): it draws no
// template, runs no component's early renderer, holds no placeholder, and what it writes into the HTML's own elements
// is a field's value, an attribute nothing paints or a resource's loading state, reading no data it has. The build gives such a page no draw module (plugin.ts; CONTRACT.md
// "Draw pass" 14): its first frame is the parsed HTML, as the weather example's and Caley's mail view.
import { afterEach, expect, test } from 'vitest';
import { generatePage } from '../../../src/next/gen/index.js';
import { compileFixture, fixtureOpts, FIXTURES } from './fixtures.js';

const card = '<template data-sn-props="{ n: number }"><section><b data-sn-text="n"></b><template data-sn-if="n > 0"><i data-sn-text="n * 2"></i></template></section></template>';
const page = (body: string) => `<!doctype html><html><head><title>t</title></head><body><main data-sn-state="{ k: 1, q: '' }"><button data-sn-on-click="k++">k</button>${body}</main></body></html>`;
const RES = '<sn-resource name="items" src="/api/items"></sn-resource>';
const made: string[] = [];
afterEach(() => { for (const n of made.splice(0)) delete FIXTURES[n]; });

/** the page's draw: its module, and whether it shows nothing of the page */
function draw(name: string, body: string, components: Record<string, string> = { 'x-card': card }) {
  FIXTURES[name] = { html: page(body), components, helpers: { module: '/src/helpers.ts', names: ['shout'], namespaces: {} } };
  made.push(name);
  const g = generatePage(compileFixture(name), { format: 'function', todo: 'skip', ...fixtureOpts(name), draw: true, shareT: true });
  return { code: g.draw, bare: !!g.drawBare };
}

test('bare: the content waits for data the draw has not; it only writes a field and the loading state into the HTML', () => {
  const d = draw('b-wait', RES + '<p data-sn-show="$meta.items.loading">Loading</p><button data-sn-attr="{ disabled: $meta.items.loading }" data-sn-text="$meta.items.loading ? \'Loading...\' : \'Go\'">Go</button>'
    + '<input data-sn-model="q"><ul><template data-sn-for="x in items ?? []"><li data-sn-text="x.name"></li></template></ul>'
    + '<template data-sn-if="items"><h1 data-sn-text="items.length"></h1></template>');
  expect(d.code).toBeTruthy();
  expect(d.bare).toBe(true);
  // (a closed dialog's content is the runtime's)
  expect(draw('b-dialog', '<dialog><template data-sn-if="k > 0"><h1>Shown</h1></template><x-card data-sn-with="{ n: k }"></x-card></dialog>').bare).toBe(true);
});

test('not bare: a template it draws, a component it renders, data it reads, a text from state', () => {
  for (const [name, body] of [
    ['b-state', '<b data-sn-text="shout(\'k\' + k)"></b>'],
    ['b-tpl', '<template data-sn-if="k > 0"><h1>Shown</h1></template>'],
    ['b-cmp', '<x-card data-sn-with="{ n: k }"></x-card>'],
    ['b-url', '<p data-sn-text="$url.q"></p>'],
  ]) {
    const d = draw(name!, body!);
    expect(d.code, name).toBeTruthy();
    expect(d.bare, name).toBe(false);
  }
});
