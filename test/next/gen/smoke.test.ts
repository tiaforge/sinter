// Generated code on the runtime (task 1.7's smoke test): a static page and a page with a text binding over state,
// generated in `function` form (as render() will evaluate it, docs/proposals/next-backend.md §4.1) and mounted on
// happy-dom with the runtime's own modules. The runtime's writers are task 1.2's: while `txt` is a stub, the test
// stands in for it with the contract's definition (one `bind` that writes the text).
import { afterEach, describe, expect, test } from 'vitest';
import * as core from '../../../src/next/rt/core.js';
import * as dom from '../../../src/next/rt/dom.js';
import * as scope from '../../../src/next/rt/scope.js';
import { generatePage } from '../../../src/next/gen/index.js';
import { compileFixture } from './fixtures.js';

/** `txt` as CONTRACT.md defines it, for as long as dom.ts has the stub (it throws "not implemented") */
const txt = (() => {
  try { dom.txt(null as never, () => '', []); } catch (e) { if (/not implemented/.test(String(e))) return (el: Node, f: core.Fn, d: number[]) => core.bind(d, ($) => { const v = f($), s = v == null ? '' : String(v); if (el.textContent !== s) el.textContent = s; }); }
  return dom.txt;
})();
const RT = '@tiaforge-ui/sinter/next/';
const modules: Record<string, object> = { [`${RT}core`]: core, [`${RT}dom`]: { ...dom, txt }, [`${RT}scope`]: scope };

let pg: core.Page | null = null;
afterEach(() => { if (pg) core.destroy(pg); pg = null; document.body.innerHTML = ''; });

/** The fixture's page in a fresh container, its module run with `opts`: the page, the container, and the generated page. */
function mount(name: string, opts: core.PageOpts = {}) {
  const g = generatePage(compileFixture(name), { format: 'function', todo: 'skip' });
  const box = document.createElement('div');
  box.innerHTML = /<body>([\s\S]*)<\/body>/.exec(g.html)![1]!;
  document.body.append(box);
  if (g.code) pg = new Function('sn$im', 'sn$o', g.code)((s: string) => modules[s] ?? (() => { throw new Error(`no module ${s}`); })(), { root: box, err: (e: unknown) => { throw e; }, ...opts }) as core.Page;
  return { box, g };
}
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe('generated pages on the runtime', () => {
  test('a static page: no module, its HTML as it is', () => {
    const { box, g } = mount('static');
    expect(g.code).toBeNull();
    expect(box.querySelector('h1')!.textContent).toBe('Hello');
  });

  test('a text binding over state: painted, then live after the wire pass', async () => {
    const { box } = mount('text', { wire: 'now' });
    const p = box.querySelector('p')!;
    expect(p.textContent).toBe('Hello, Ada');
    // the state object the mount made, kept on its element (src/next/rt/scope.ts)
    const st = scope.stateOf(box.querySelector('main')!) as { name: string };
    st.name = 'Grace';
    // the handler's write: `w` of the button's `on` binding (task 1.10 generates it)
    core.mark(pg!, compileFixture('text').ir.roots[1]!.b[0]!.w![0] as number);
    await tick();
    expect(p.textContent).toBe('Hello, Grace');
  });

  test('between the passes: a write before the wire pass shows once the page is wired', async () => {
    const { box } = mount('text', { wire: 'late' });
    const p = box.querySelector('p')!;
    p.textContent = '';
    core.wire(pg!);
    expect(p.textContent).toBe('Hello, Ada');
    (scope.stateOf(box.querySelector('main')!) as { name: string }).name = 'Lin';
    core.mark(pg!, 5);
    await tick();
    expect(p.textContent).toBe('Hello, Lin');
  });
});
