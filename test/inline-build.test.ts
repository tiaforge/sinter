// @vitest-environment node
// The page with its first paint's files in it (docs/first-paint.md#inlined): what goes in and how it is written, and what keeps the files
import { expect, test } from 'vitest';
import { inlinePage, scriptText, styleText, type InlinePage } from '../src/inline-build.js';

const FILES: Record<string, string> = {
  'assets/ask.js': '(function(){ask()})();\n', 'assets/head.js': 'head();', 'assets/app.css': 'b{background:url(./x.svg)}',
  'assets/draw.js': 'import("./drawn-0.js").then(go)',
};
const LOW = '<link rel="modulepreload" crossorigin fetchpriority="low" href="/assets/vendor.js">';
const PAGE = '<script type="module" fetchpriority="low" crossorigin src="/assets/page.js" async></script>';
const page = (more = '', css = '<link rel="stylesheet" crossorigin href="/assets/app.css">') => `<!doctype html><html><head><meta charset="utf-8"><title>T</title>${more}
<template data-sn-draw><script async fetchpriority="high" src="/assets/draw.js"></script></template>
<script src="/assets/ask.js"></script><script nonce="n1" src="/assets/head.js"></script>${css}
<link data-sn-shared rel="modulepreload" crossorigin href="/assets/drawn-0.js">
${PAGE}
${LOW}
</head><body><p>x</p></body></html>`;
const opts = (more: Partial<InlinePage> = {}): InlinePage => ({ base: '/', scripts: ['assets/ask.js', 'assets/head.js'], draw: 'assets/draw.js', taken: ['assets/drawn-0.js'], read: (f) => FILES[f] ?? null, ...more });
const html = (x: ReturnType<typeof inlinePage>) => { if ('why' in x) throw new Error(x.why); return x.html; };
const why = (x: ReturnType<typeof inlinePage>) => ('why' in x ? x.why : null);

test('a script\'s and a stylesheet\'s text cannot end their element, and mean the same', () => {
  const code = 'a = "</script>"; b = "<!-- x"; c = `</SCRIPT >`';
  const out = scriptText(code);
  expect(out).not.toMatch(/<\/script|<!--/i);
  const run = (s: string) => new Function(`let a, b, c; ${s}; return [a, b, c]`)() as string[];
  expect(run(out)).toEqual(run(code));
  expect(styleText('a::after{content:"</style>"}', 'assets/a.css', '/')).toBe('a::after{content:"<\\/style>"}');
});

test('a stylesheet\'s URLs are the ones its file has', () => {
  const css = 'a{b:url(./x.svg) url("../y.svg") url(\'z w.svg\') url(/abs.svg) url(data:image/png;base64,AA==) url(#f) url(https://a.b/c)}@import "./more.css";';
  expect(styleText(css, 'assets/css/a.css', '/app/')).toBe('a{b:url("/app/assets/css/x.svg") url("/app/assets/y.svg") url("/app/assets/css/z w.svg") url(/abs.svg) url(data:image/png;base64,AA==) url(#f) url(https://a.b/c)}@import "/app/assets/css/more.css";');
});

test('the head scripts, the stylesheets and the draw go into the page; the package the draw waits for is asked for first, what only the page module needs with the data', () => {
  const out = html(inlinePage(page(), opts()));
  expect(out).not.toMatch(/src="\/assets\/(ask|head|draw)\.js"|<link rel="stylesheet"/);
  expect(out).toContain('<meta charset="utf-8"><link data-sn-shared rel="modulepreload" crossorigin href="/assets/drawn-0.js"><title>');
  expect(out).toContain('<script>(function(){ask()})();</script><script nonce="n1">head();</script><style data-sn-href="/assets/app.css">b{background:url("/assets/x.svg")}</style>');
  expect(out).toContain(`<template data-sn-later>${LOW.replace('modulepreload"', 'preload" as="script"')}</template></head>`);
  // (the draw's own folder is not the page's)
  expect(out).toContain('<p>x</p><script>import("/assets/drawn-0.js").then(go)</script></body>');
  expect(out.indexOf(PAGE)).toBeGreaterThan(0);
});

test('a page that draws no package\'s data keeps its page module\'s tags in place; one that draws nothing asks for them first', () => {
  const drawn = html(inlinePage(page(), opts({ taken: [] })));
  expect(drawn).not.toContain('data-sn-later');
  expect(drawn).toContain(`${PAGE}\n${LOW}`);
  const plain = html(inlinePage(page(), opts({ taken: [], draw: undefined })));
  expect(plain).toContain(`<meta charset="utf-8">${PAGE}${LOW}<title>`);
  // (its draw stays a file: it draws only for a visitor with a token)
  expect(plain).toContain('<template data-sn-draw><script async fetchpriority="high" src="/assets/draw.js"></script></template>');
});

test('all of a page\'s files go in or none', () => {
  expect(why(inlinePage(page('<meta http-equiv="Content-Security-Policy" content="script-src \'self\'">'), opts()))).toContain('Content Security Policy');
  expect(why(inlinePage(page('<link rel="stylesheet" href="https://fonts.example/a.css">'), opts()))).toContain('https://fonts.example/a.css');
  expect(why(inlinePage(page('<script src="/mine.js"></script>'), opts()))).toContain('/mine.js');
  let big = '';
  for (let i = 0; big.length < 200_000; i++) big += `.a${(i * 2654435761 % 4294967296).toString(36)}{--x:${(i * 40503 % 65536 * 7919).toString(36)}}`;
  expect(why(inlinePage(page(), opts({ read: (f) => (f.endsWith('.css') ? big : FILES[f] ?? null) })))).toMatch(/kB gzip, over 33/);
  // what does not block the first paint stays, and keeps nothing else out
  const out = html(inlinePage(page('<script async src="https://stats.example/a.js"></script><noscript><link rel="stylesheet" href="/assets/fonts.css"></noscript>'), opts()));
  expect(out).toContain('src="https://stats.example/a.js"');
  expect(out).toContain('<noscript><link rel="stylesheet" href="/assets/fonts.css"></noscript>');
});
