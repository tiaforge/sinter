// @vitest-environment node
// The built head asks for the stylesheets before the page's modules: Vite writes the entry script, its modulepreloads,
// then the stylesheets; the build's post HTML step moves those stylesheets to just before the entry script (after
// the early head scripts). A server sends in the order it is asked, over HTTP/2 from one large send buffer, so a
// stylesheet asked for last arrives after every module (docs/first-paint.md).
import { describe, expect, test } from 'vitest';
import { stylesheetsFirst } from '../../src/vite.js';

describe('stylesheetsFirst', () => {
  const entry = '<script type="module" crossorigin src="/assets/index-a.js"';
  const page = (head: string) => `<!doctype html><html><head>\n  <meta charset="utf-8">\n  ${head}\n</head><body><link rel="stylesheet" href="/body.css"></body></html>`;
  const order = (html: string) => [...html.slice(0, html.indexOf('</head>')).matchAll(/<(link|script|noscript|template)\b[^>]*?(?:href|src|id)="([^"]+)"|<(noscript|template)\b/g)].map((m) => m[2] ?? m[3]);

  test('several stylesheets move before the entry script, in their order, with their attributes; nothing else moves', () => {
    const html = page(`<script src="/assets/sinter-head-x.js"></script>
  <script type="module" crossorigin src="/assets/index-a.js" async></script>
  <link rel="modulepreload" crossorigin href="/assets/app-b.js">
  <link rel="stylesheet" crossorigin href="/assets/a.css">
  <link rel="stylesheet" crossorigin href="/assets/b.css" media="print" data-x="1">
  <link rel="modulepreload" crossorigin fetchpriority="low" href="/assets/later-c.js">`);
    const out = stylesheetsFirst(html, entry);
    expect(order(out)).toEqual(['/assets/sinter-head-x.js', '/assets/a.css', '/assets/b.css', '/assets/index-a.js', '/assets/app-b.js', '/assets/later-c.js']);
    expect(out).toContain('<link rel="stylesheet" crossorigin href="/assets/b.css" media="print" data-x="1">');
    // the same tags, only reordered; the body is not touched
    expect(out.length).toBe(html.length);
    expect(out).toContain('<body><link rel="stylesheet" href="/body.css"></body>');
  });

  test('no stylesheet after the script, or no entry script: unchanged', () => {
    const none = page(`<script type="module" crossorigin src="/assets/index-a.js" async></script>\n  <link rel="modulepreload" crossorigin href="/assets/app-b.js">`);
    expect(stylesheetsFirst(none, entry)).toBe(none);
    const noEntry = page(`<link rel="modulepreload" crossorigin href="/assets/app-b.js">\n  <link rel="stylesheet" href="/assets/a.css">`);
    expect(stylesheetsFirst(noEntry, entry)).toBe(noEntry);
  });

  test('a stylesheet written before the scripts stays; one in a <noscript> or <template> is not moved', () => {
    const html = page(`<link rel="stylesheet" href="https://cdn.example/hand.css">
  <script type="module" crossorigin src="/assets/index-a.js" async></script>
  <link rel="modulepreload" crossorigin href="/assets/app-b.js">
  <link rel="stylesheet" crossorigin href="/assets/a.css">
  <noscript><link rel="stylesheet" href="/assets/fonts-later.css"></noscript>
  <template id="sn-t-1"><link rel="stylesheet" href="/in-template.css"></template>`);
    const out = stylesheetsFirst(html, entry);
    expect(order(out)).toEqual(['https://cdn.example/hand.css', '/assets/a.css', '/assets/index-a.js', '/assets/app-b.js', 'noscript', '/assets/fonts-later.css', 'sn-t-1', '/in-template.css']);
  });
});
