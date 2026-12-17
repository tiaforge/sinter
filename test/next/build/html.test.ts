// A built page's script tags under the next back end (src/next/build/html.ts): the first render at the end of the
// body, inline or a file preloaded from the head; the CSS-only entry's module script removed; main's head mark gone.
import { describe, expect, test } from 'vitest';
import { inlineCode, stylesInSheet, withDraw, withoutModule, withRender } from '../../../src/next/build/html.js';
import { drawLoader, waitsForData } from '../../../src/next/build/plugin.js';

const page = '<!doctype html><html><head><title>t</title><!--sn-head-0123abcd-->\n  <link rel="stylesheet" href="/a.css">\n</head><body><p>x</p>\n</body></html>';

describe('withRender', () => {
  test('inline: the last thing in the body', () => {
    expect(withRender(page, { inline: 'f()' })).toBe('<!doctype html><html><head><title>t</title>\n  <link rel="stylesheet" href="/a.css">\n</head><body><p>x</p>\n<script>f()</script>\n</body></html>');
  });
  test('file: a classic script at the end of the body, its preload at the end of the head', () => {
    const out = withRender(page, { src: '/assets/p-1.js' });
    expect(out).toContain('<link rel="stylesheet" href="/a.css">\n  <link rel="preload" as="script" href="/assets/p-1.js">\n</head>');
    expect(out).toMatch(/<p>x<\/p>\n<script src="\/assets\/p-1\.js"><\/script>\n<\/body>/);
  });
  test('no script (a page with nothing to run): only the mark goes', () => {
    expect(withRender(page, null)).toBe(page.replace('<!--sn-head-0123abcd-->', ''));
  });
  test('async (firstPaint: false): an inline module script, or an async file; it does not wait for the stylesheets', () => {
    expect(withRender(page, { inline: 'f()' }, null, true)).toContain('<p>x</p>\n<script type="module" async>f()</script>\n</body>');
    const out = withRender(page, { src: '/assets/p-1.js' }, null, true);
    expect(out).toContain('<link rel="preload" as="script" href="/assets/p-1.js">\n</head>');
    expect(out).toContain('<p>x</p>\n<script async src="/assets/p-1.js"></script>\n</body>');
  });
  test('a page without </body> or </head>', () => {
    expect(withRender('<p>x</p>', { inline: 'f()' })).toBe('<p>x</p><script>f()</script>\n');
    expect(withRender('<title>t</title><body><p>x</p>', { src: 'p.js' })).toBe('<title>t</title><link rel="preload" as="script" href="p.js">\n<body><p>x</p><script src="p.js"></script>\n');
  });
});

test('inline code cannot end its element or open a comment', () => {
  const code = 'const T=["<script></script>","<!-- c -->","</SCRIPT >"];';
  const out = inlineCode(code);
  expect(out).not.toMatch(/<\/script|<!--/i);
  expect(new Function(`${out}; return T;`)()).toEqual(new Function(`${code}; return T;`)());
});

test('the CSS-only entry\'s module script and its preload are removed', () => {
  const html = '<head>\n  <script type="module" crossorigin src="/assets/index-a.js"></script>\n  <link rel="modulepreload" crossorigin href="/assets/index-a.js">\n  <link rel="stylesheet" href="/assets/index-b.css">\n</head>';
  expect(withoutModule(html, '/assets/index-a.js')).toBe('<head>\n  <link rel="stylesheet" href="/assets/index-b.css">\n</head>');
});

// CONTRACT.md "Draw pass" 7: the draw script where main's head scripts went; the first-render file preloaded after the
// stylesheets only when the first frame waits for data the draw cannot draw
describe('withDraw', () => {
  test('the draw script at the head mark; no render script; no preload of the first-render file', () => {
    const out = withDraw(page, '/assets/p-draw-12345678.js', 'h()');
    expect(out).toBe('<!doctype html><html><head><title>t</title><script>h()</script><script async src="/assets/p-draw-12345678.js"></script>\n  <link rel="stylesheet" href="/a.css">\n</head><body><p>x</p>\n</body></html>');
  });
  test('a first frame that depends on a stored token (`block`): the draw script blocks rendering', () => {
    expect(withDraw(page, '/assets/p-draw-12345678.js', null, null, true)).toContain('<title>t</title><script async blocking="render" src="/assets/p-draw-12345678.js"></script>');
    expect(withDraw(page, '/assets/p-draw-12345678.js')).not.toContain('blocking');
  });
  test('a head file (`headSrc`): first, the parser waits for it; the CSS branches\' rules after it; the draw script async', () => {
    const out = withDraw(page, '/assets/p-draw-12345678.js', null, null, false, '/assets/p-head-12345678.js', 'html[data-sn-f0] [data-sn-v="!f0"]{display:none!important}\n');
    expect(out).toContain('<title>t</title><script src="/assets/p-head-12345678.js"></script><style>html[data-sn-f0] [data-sn-v="!f0"]{display:none!important}</style><script async src="/assets/p-draw-12345678.js"></script>\n  <link rel="stylesheet" href="/a.css">');
    // (one head file for every page: the page's code picked by `data-sn-head`)
    expect(withDraw(page, '/assets/p-draw-12345678.js', null, null, false, '/assets/app-head-12345678.js', null, 3)).toContain('<script src="/assets/app-head-12345678.js" data-sn-head="3"></script><script async src="/assets/p-draw-12345678.js"></script>');
    expect(stylesInSheet('<meta http-equiv="Content-Security-Policy" content="style-src \'self\'">')).toBe(true);
    expect(stylesInSheet('<meta http-equiv="Content-Security-Policy" content="script-src \'self\'">')).toBe(false);
    expect(stylesInSheet('<meta http-equiv="Content-Security-Policy" content="default-src \'self\' \'unsafe-inline\'">')).toBe(false);
  });
  test('a first frame that waits for data: the first-render file preloaded after the stylesheets', () => {
    const out = withDraw(page, '/assets/p-draw-12345678.js', null, '/assets/p-1.js');
    expect(out).toContain('<title>t</title><script async src="/assets/p-draw-12345678.js"></script>');
    expect(out).toContain('<link rel="stylesheet" href="/a.css">\n  <link rel="preload" as="script" href="/assets/p-1.js">\n</head>');
    expect(out).not.toContain('<script src');
  });
  test('the loader: the first-render script inserted at the first frame once the document is parsed; nothing after a sign-in redirect', () => {
    const run = (si: boolean, states: string[]) => {
      const added: Array<Record<string, unknown>> = [], frames: Array<() => void> = [];
      const d = { readyState: states.shift(), head: { append: (x: Record<string, unknown>) => added.push(x) }, createElement: (t: string) => ({ tag: t }) };
      new Function('self', 'document', 'requestAnimationFrame', drawLoader('/p.js'))(si ? { sn$si: 1 } : {}, d, (f: () => void) => frames.push(f));
      // (no frame before the stylesheets are in: each frame here is one the browser drew)
      while (frames.length) { frames.shift()!(); d.readyState = states.shift() ?? d.readyState; if (added.length) break; }
      return added;
    };
    expect(run(false, ['interactive'])).toEqual([{ tag: 'script', src: '/p.js' }]);
    expect(run(false, ['loading', 'loading', 'interactive'])).toEqual([{ tag: 'script', src: '/p.js' }]);
    expect(run(true, ['interactive'])).toEqual([]);
  });
  test('which first frames wait: a resource over HTTP requested at mount whose data is neither embedded nor drawn from an early response', () => {
    expect(waitsForData([{ name: 'a', data: null }])).toBe(true);
    expect(waitsForData([{ name: 'a' }, { name: 'b', data: 3 }])).toBe(true);
    expect(waitsForData([{ name: 'a', data: 3 }])).toBe(false);
    expect(waitsForData([{ name: 'a', when: 4 }])).toBe(false);
    expect(waitsForData([{ name: 'a', call: {} }])).toBe(false);
    expect(waitsForData([])).toBe(false);
    // drawn from the inline script's response: no wait, unless its `then` keeps it from the draw
    expect(waitsForData([{ name: 'a' }], new Set(['a']))).toBe(false);
    expect(waitsForData([{ name: 'a', then: 2 }], new Set(['a']))).toBe(true);
    expect(waitsForData([{ name: 'a' }, { name: 'b' }], new Set(['a']))).toBe(true);
  });
});
