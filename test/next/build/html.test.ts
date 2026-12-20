// A built page's script tags under the next back end (src/next/build/html.ts): no inline script; the head file, the
// CSS branches' rules and the draw script where main's head scripts went, or an async first-render file at the end of
// the body on a page without a draw script; the CSS-only entry's module script removed; main's head mark gone.
import { describe, expect, test } from 'vitest';
import { stylesInSheet, withHead, withoutModule, withScripts } from '../../../src/next/build/html.js';
import { drawLoader, waitsForData } from '../../../src/next/build/plugin.js';

const page = '<!doctype html><html><head><title>t</title><!--sn-head-0123abcd-->\n  <link rel="stylesheet" href="/a.css">\n</head><body><p>x</p>\n</body></html>';
const head = { src: '/assets/app-head-12345678.js', key: 3 };

describe('withScripts: a page without a draw script', () => {
  test('the head file at the head mark, the first-render file async at the end of the body; no inline script', () => {
    const out = withScripts(page, { head, render: '/assets/p-1.js' });
    expect(out).toBe('<!doctype html><html><head><title>t</title><script src="/assets/app-head-12345678.js" data-sn-head="3"></script>\n  <link rel="stylesheet" href="/a.css">\n</head><body><p>x</p>\n<script async src="/assets/p-1.js"></script>\n</body></html>');
    expect(out).not.toMatch(/<script>|<script async>|preload/);
  });
  test('no head file (a page with no early code)', () => {
    expect(withScripts(page, { render: '/assets/p-1.js' })).toBe('<!doctype html><html><head><title>t</title>\n  <link rel="stylesheet" href="/a.css">\n</head><body><p>x</p>\n<script async src="/assets/p-1.js"></script>\n</body></html>');
  });
  test('no script (a page with nothing to run): only the mark goes', () => {
    expect(withScripts(page, null)).toBe(page.replace('<!--sn-head-0123abcd-->', ''));
  });
  test('a page without </body>, </head> or the mark', () => {
    expect(withScripts('<p>x</p>', { render: 'p.js' })).toBe('<p>x</p><script async src="p.js"></script>\n');
    expect(withScripts('<head><meta charset="utf-8"><title>t</title></head><body><p>x</p>', { head, render: 'p.js' })).toBe('<head><meta charset="utf-8"><script src="/assets/app-head-12345678.js" data-sn-head="3"></script><title>t</title></head><body><p>x</p><script async src="p.js"></script>\n');
  });
});

test('the early links where main\'s head scripts went', () => {
  expect(withHead(page, ['<link rel="preconnect" href="https://x.test" crossorigin>'])).toContain('<title>t</title><link rel="preconnect" href="https://x.test" crossorigin><!--sn-head-0123abcd-->');
  expect(withHead(page, [])).toBe(page);
});

test('the CSS-only entry\'s module script and its preload are removed', () => {
  const html = '<head>\n  <script type="module" crossorigin src="/assets/index-a.js"></script>\n  <link rel="modulepreload" crossorigin href="/assets/index-a.js">\n  <link rel="stylesheet" href="/assets/index-b.css">\n</head>';
  expect(withoutModule(html, '/assets/index-a.js')).toBe('<head>\n  <link rel="stylesheet" href="/assets/index-b.css">\n</head>');
});

// CONTRACT.md "Draw pass" 7: the draw script where main's head scripts went; the first-render file preloaded after the
// stylesheets only when the first frame waits for data the draw cannot draw
describe('withScripts: a page with a draw script', () => {
  test('the head file first (the parser waits for it), the CSS branches\' rules, the draw script async; no render script', () => {
    const out = withScripts(page, { head, style: 'html[data-sn-f0] [data-sn-v="!f0"]{display:none!important}\n', draw: '/assets/p-draw-12345678.js' });
    expect(out).toBe('<!doctype html><html><head><title>t</title><script src="/assets/app-head-12345678.js" data-sn-head="3"></script><style>html[data-sn-f0] [data-sn-v="!f0"]{display:none!important}</style><script async src="/assets/p-draw-12345678.js"></script>\n  <link rel="stylesheet" href="/a.css">\n</head><body><p>x</p>\n</body></html>');
    expect(out).not.toContain('blocking');
    expect(withScripts(page, { draw: '/assets/p-draw-12345678.js', render: '/assets/p-1.js' })).not.toContain('p-1.js');
    expect(stylesInSheet('<meta http-equiv="Content-Security-Policy" content="style-src \'self\'">')).toBe(true);
    expect(stylesInSheet('<meta http-equiv="Content-Security-Policy" content="script-src \'self\'">')).toBe(false);
    expect(stylesInSheet('<meta http-equiv="Content-Security-Policy" content="default-src \'self\' \'unsafe-inline\'">')).toBe(false);
  });
  test('a first frame that waits for data: the first-render file preloaded after the stylesheets', () => {
    const out = withScripts(page, { draw: '/assets/p-draw-12345678.js', preload: '/assets/p-1.js' });
    expect(out).toContain('<title>t</title><script async src="/assets/p-draw-12345678.js"></script>');
    expect(out).toContain('<link rel="stylesheet" href="/a.css">\n  <link rel="preload" as="script" href="/assets/p-1.js">\n</head>');
    expect(out).not.toContain('<script src');
  });
  test('the scripts the page\'s code loads, in templates at the end of the body (no script URL from a string, Trusted Types): the first-render file, then the rest file; without a draw script, the rest file before the render script', () => {
    expect(withScripts(page, { draw: '/assets/p-draw-12345678.js', first: '/assets/p-1.js', rest: '/assets/p-rest-1.js' })).toContain('<body><p>x</p>\n<template id="sn-f"><script async src="/assets/p-1.js"></script></template>\n<template id="sn-r"><script async fetchpriority="low" src="/assets/p-rest-1.js"></script></template>\n</body>');
    expect(withScripts(page, { render: '/assets/p-1.js', rest: '/assets/p-rest-1.js' })).toContain('<body><p>x</p>\n<template id="sn-r"><script async fetchpriority="low" src="/assets/p-rest-1.js"></script></template>\n<script async src="/assets/p-1.js"></script>\n</body>');
    // (a page built whole: no rest file)
    expect(withScripts(page, { draw: '/assets/p-draw-12345678.js', first: '/assets/p-1.js' })).not.toContain('sn-r');
  });
  test('without a draw script, the render script after the page\'s templates (its clones look them up), preloaded where they begin', () => {
    const tpl = page.replace('<p>x</p>', '<p>x</p><template id="sn-t-0"><b></b></template><template id="sn-t-2"><i></i></template>');
    expect(withScripts(tpl, { render: '/assets/p-1.js' })).toContain('<body><p>x</p><link rel="preload" as="script" fetchpriority="low" href="/assets/p-1.js"><template id="sn-t-0"><b></b></template><template id="sn-t-2"><i></i></template>\n<script async src="/assets/p-1.js"></script>\n</body>');
    // no templates: the script where they would be, no preload
    expect(withScripts(page, { render: '/assets/p-1.js' })).not.toContain('preload');
  });
  test('the loader: the first-render script inserted as soon as the document is parsed (before its load); nothing after a sign-in redirect nor on a failed page', () => {
    const run = (si: boolean, states: string[], failed = false) => {
      const added: Array<Record<string, unknown>> = [], fs = new Set<() => void>();
      // (the script is a clone of the page's `<template id="sn-f">`'s: no script URL from a string; looked up only
      // once the document is parsed)
      const tpl = { 'sn-f': { content: { firstChild: { tag: 'script', src: '/p.js' } } } } as Record<string, { content: { firstChild: object } }>;
      const d = {
        readyState: states.shift(), head: { append: (x: Record<string, unknown>) => added.push(x) },
        getElementById: (id: string) => (d.readyState == 'loading' || failed ? null : tpl[id]), importNode: (n: object) => ({ ...n, imported: true }),
        addEventListener: (_: string, f: () => void) => fs.add(f), removeEventListener: (_: string, f: () => void) => fs.delete(f),
      };
      new Function('self', 'document', drawLoader())(si ? { sn$si: 1 } : {}, d);
      // (each state a readystatechange; "complete" after "interactive": still one script)
      for (const st of states) { d.readyState = st; for (const f of [...fs]) f(); }
      return added;
    };
    expect(run(false, ['interactive', 'complete'])).toEqual([{ tag: 'script', src: '/p.js', imported: true }]);
    expect(run(false, ['loading', 'interactive', 'complete'])).toEqual([{ tag: 'script', src: '/p.js', imported: true }]);
    expect(run(true, ['interactive'])).toEqual([]);
    // (a page a server ended with its error text, `<body data-sn-failed>`: no `sn-f` in its body, nothing inserted,
    // nothing thrown)
    expect(run(false, ['loading', 'interactive'], true)).toEqual([]);
  });
  test('which first frames wait: a resource over HTTP requested at mount whose data is neither embedded nor drawn from an early response', () => {
    expect(waitsForData([{ name: 'a', data: null }])).toBe(true);
    expect(waitsForData([{ name: 'a' }, { name: 'b', data: 3 }])).toBe(true);
    expect(waitsForData([{ name: 'a', data: 3 }])).toBe(false);
    expect(waitsForData([{ name: 'a', when: 4 }])).toBe(false);
    expect(waitsForData([{ name: 'a', call: {} }])).toBe(false);
    expect(waitsForData([])).toBe(false);
    // drawn from an early request's response: no wait, unless its `then` keeps it from the draw
    expect(waitsForData([{ name: 'a' }], new Set(['a']))).toBe(false);
    expect(waitsForData([{ name: 'a', then: 2 }], new Set(['a']))).toBe(true);
    expect(waitsForData([{ name: 'a' }, { name: 'b' }], new Set(['a']))).toBe(true);
  });
});
