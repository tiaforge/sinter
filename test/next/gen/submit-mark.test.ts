// A form sent before the runtime (CONTRACT.md "Draw pass" 6): with a draw module, the build marks the elements whose
// `submit` the runtime handles (gen/index.ts `markSubmits`, `data-sn-s`: a form's action, `data-sn-on-submit`, on the
// form or around it, in the page or in a template); the draw module's early listener holds a submit in one of them
// (its action runs at the replay: not sent natively, a GET with its fields in the URL) and leaves any other form to the
// browser (sent natively, as without script).
import { afterEach, describe, expect, test } from 'vitest';
import { compileParts } from '../../../src/compiler/index.js';
import { generatePage } from '../../../src/next/gen/index.js';
import { selfStart } from '../../../src/next/gen/emit-draw.js';
import { markAt } from '../../../src/next/gen/tpl-html.js';

const html = `<sn-resource name="me" src="/api/me"></sn-resource><main data-sn-state="{ s: '' }">
  <form id="a" data-sn-put="/api/user"><input name="password" data-sn-model="s"><button>go</button></form>
  <div id="d" data-sn-on-submit="$event.preventDefault(); s = 'x'"><form id="c"><button>go</button></form></div>
  <form id="p" action="/search"><input name="q"><button>go</button></form>
  <template data-sn-if="me"><p>t</p><form id="t" data-sn-post="/api/x"><button>go</button></form></template>
</main>`;
const gen = (draw: boolean) => generatePage(compileParts(`<html><head></head><body>${html}</body></html>`, {
  file: '/p/index.html', root: '/p', dev: false, prerender: true, moduleSrc: '/@sinter/p.js',
  helpers: { module: null, names: [], namespaces: {} }, componentNames: [], readFile: () => { throw new Error('none'); },
}), { todo: 'skip', draw, split: true });

const g = globalThis as any;
afterEach(() => { document.body.innerHTML = ''; g.sn$e = undefined; });

describe('forms sent before the runtime', () => {
  test('the build marks what handles `submit` (a root, an element around a form, a template\'s form), not a plain form', () => {
    const p = gen(true), marked = (h: string) => [...h.matchAll(/<\w+ id=\\?"?(\w)\b([^>]*)>/g)].map((m) => m[1] + (/data-sn-s\b/.test(m[2]!) ? '+' : '-'));
    // (the page's, then its templates' at the end of the body: `<template id="sn-t-N">`)
    expect(marked(p.html)).toEqual(['a+', 'd+', 'c-', 'p-', 't+']);
    // the template's form
    expect(p.templates.filter(Boolean).map((t) => marked(t!))).toEqual([['t+']]);
    // without a draw module: no mark (nothing early to hold)
    expect(gen(false).html).not.toContain('data-sn-s');
  });

  test('the early listener holds a submit inside a marked element and leaves a plain form to the browser', () => {
    const p = gen(true);
    // (the page, and its templates' content shown: their forms in the document)
    document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(p.html)![1]!.replace(/<template id="sn-t-\d+">[\s\S]*?<\/template>/g, '') + p.templates.filter(Boolean).join('');
    const code = selfStart({ draw: 'D', done: 'n', go: 'gg', ee: 'E' }, ['submit', 'input'], 1 | 2 | 4).filter((l) => !l.startsWith('export ')).join('\n');
    new Function('D', code)(() => {});
    const E = g.sn$e;
    try {
      const sent = ['a', 'c', 't', 'p'].map((id) => { const e = new Event('submit', { bubbles: true, cancelable: true }); document.getElementById(id)!.dispatchEvent(e); return e.defaultPrevented; });
      // held: the action's form, the form inside a handler, the template's form; sent natively: the plain one
      expect(sent).toEqual([true, true, true, false]);
      expect(E.length).toBe(4);
    } finally {
      for (const x of ['click', 'submit', 'input']) document.removeEventListener(x, E.f, true);
    }
    // a page without a `submit` binding holds nothing
    expect(selfStart({ draw: 'D', done: 'n', go: 'gg', ee: 'E' }, ['submit'], 1).join('\n')).not.toContain('preventDefault');
  });

  test('markAt: the element at a path, an anchor counting as one node', () => {
    expect(markAt('<p>a</p><!--sn--><i></i><!--/sn--><form><b></b></form>', [2], 'data-sn-s')).toBe('<p>a</p><!--sn--><i></i><!--/sn--><form data-sn-s><b></b></form>');
    expect(markAt('<div> <!--sn 3--><!--sn--><!--/sn--><!--/sn--><form/></div>', [0, 2], 'x')).toBe('<div> <!--sn 3--><!--sn--><!--/sn--><!--/sn--><form x/></div>');
    expect(markAt('<p></p>', [5], 'x')).toBe('<p></p>');
  });
});
