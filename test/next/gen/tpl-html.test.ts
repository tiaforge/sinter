// gen/tpl-html.ts: a template's HTML as a module carries it, shorter, the same nodes when parsed
import { describe, expect, test } from 'vitest';
import { shortHtml } from '../../../src/next/gen/tpl-html.js';

const nodes = (html: string) => { const t = document.createElement('template'); t.innerHTML = html; return t; };

describe('shortHtml', () => {
  const cases: Array<[string, string]> = [
    ['<p class="view" hidden="">v</p>', '<p class=view hidden>v</p>'],
    ['\n  <span data-tm-caption="" data-x="a b">x</span>\n', '\n  <span data-tm-caption data-x="a b">x</span>\n'],
    // (kept: a value with a character an unquoted value cannot hold; a value before `/`; text and comments as written)
    ['<a href="/x?a=1" title=\'say "hi"\' data-q="x`y">t</a>', '<a href="/x?a=1" title=\'say "hi"\' data-q="x`y">t</a>'],
    ['<img alt="a"/><br class="c" />', '<img alt="a"/><br class=c />'],
    ['<i data-a="&amp;b">t="x"</i><!-- c="d" -->', '<i data-a="&amp;b">t="x"</i><!-- c="d" -->'], // (a character reference: kept)
    ['<textarea>&lt;b class="x"&gt;</textarea><svg><use xlink:href="#a" viewBox="0 0 1 1"></use></svg>', '<textarea>&lt;b class="x"&gt;</textarea><svg><use xlink:href=#a viewBox="0 0 1 1"></use></svg>'],
    ['<template><b class="in"></b></template><table><tr><td colspan="2"></td></tr></table>', '<template><b class=in></b></template><table><tr><td colspan=2></td></tr></table>'],
  ];
  for (const [i, o] of cases) test(JSON.stringify(i), () => {
    expect(shortHtml(i)).toBe(o);
    expect(nodes(shortHtml(i)).innerHTML).toBe(nodes(i).innerHTML);
  });
});
