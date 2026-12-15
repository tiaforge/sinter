// A built page's script tags under the next back end (src/next/build/html.ts): the first render at the end of the
// body, inline or a file preloaded from the head; the CSS-only entry's module script removed; main's head mark gone.
import { describe, expect, test } from 'vitest';
import { inlineCode, withoutModule, withRender } from '../../../src/next/build/html.js';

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
