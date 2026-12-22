// What a build marks `data-sn-held` (src/taps.ts): what the browser would do before the handler that may prevent it is there.
import { expect, test } from 'vitest';
import { compile } from '../../src/compiler/index.js';

const build = (body: string, more: Record<string, unknown> = {}) => compile(`<!doctype html><html lang="en"><head><title>t</title></head><body><div data-sn-state="{ n: 0, l: [1], s: '' }">${body}</div></body></html>`,
  { file: '/p/index.html', root: '/p', dev: false, moduleSrc: '/@sinter/index.html.js', observe: true, helpers: { module: null, names: [], namespaces: {} }, readFile: () => { throw new Error('missing'); }, ...more });
const held = (body: string) => [...build(body).html.matchAll(/<(\w+)[^>]* data-sn-held/g)].map((m) => m[1]);

test('a form, a link and a submit button in a form, with a handler or an action', () => {
  expect(held('<form data-sn-on-submit="n++"><button>Go</button></form>')).toEqual(['form']);
  expect(held('<a href="/x" data-sn-on-click="n++">x</a><a data-sn-href="/x/{n}" data-sn-delete="/api/x">x</a>')).toEqual(['a', 'a']);
  expect(held('<form><button data-sn-post="/api/x">Go</button><input type="submit" data-sn-on-click="n++"></form>')).toEqual(['button', 'input']);
  expect(held('<form id="f"></form><button form="f" data-sn-on-click="n++">Go</button>')).toEqual(['button']);
  expect(held('<template data-sn-for="x in l"><a href="/x" data-sn-on-click="n++">x</a></template>')).toEqual(['a']);
});

test('and nothing the browser does right on its own', () => {
  expect(held('<form action="/x"><button>Go</button></form><a href="/x">x</a>')).toEqual([]);
  expect(held('<button data-sn-on-click="n++">+</button><form><button type="button" data-sn-on-click="n++">+</button></form>')).toEqual([]);
  expect(held('<a href="/x" target="_blank" data-sn-on-click="n++">x</a><a href="/x" download data-sn-on-click="n++">x</a><a data-sn-on-click="n++">x</a>')).toEqual([]);
  expect(held('<a href="/x" data-sn-on-mouseenter="n++">x</a>')).toEqual([]);
  expect(build('<form data-sn-on-submit="n++"></form>', { dev: true }).html).not.toContain('data-sn-held');
  expect(build('<form data-sn-on-submit="n++"></form>', { observe: undefined }).html).not.toContain('data-sn-held');
});

test('a field that handles its Enter itself, for that key alone', () => {
  const enter = (body: string) => [...build(body).html.matchAll(/<(\w+)[^>]* data-sn-held="keydown"/g)].map((m) => m[1]);
  expect(enter('<form><input data-sn-on-keydown-enter="n++"><textarea data-sn-on-keydown-enter="n++"></textarea></form><input data-sn-on-keydown="n++">')).toEqual(['input', 'textarea', 'input']);
  expect(enter('<template data-sn-for="x in l"><input data-sn-on-keydown-enter="n++"></template>')).toEqual(['input']);
  // another key, one with a modifier, one let go; a new line in a textarea; a button's Enter is a click; and a page's shortcut
  expect(held('<input data-sn-on-keydown-escape="n++" data-sn-on-keydown-mod-enter="n++" data-sn-on-keyup-enter="n++">')).toEqual([]);
  expect(held('<textarea data-sn-on-keydown="n++"></textarea><input type="button" data-sn-on-keydown-enter="n++"><div tabindex="0" role="button" data-sn-on-keydown-enter="n++"></div>')).toEqual([]);
  expect(held('<main data-sn-on-keydown-j="n++" data-sn-on-keydown-enter="n++"><input></main>')).toEqual([]);
  expect(build('<input data-sn-on-keydown-enter="n++">', { dev: true }).html).not.toContain('data-sn-held');
});

test('the page says whether it has events to keep', () => {
  expect(build('<button data-sn-on-click="n++">+</button>').taps).toBe(true);
  expect(build('<input data-sn-model="s">').taps).toBe(true);
  expect(build('<input data-sn-on-keydown-enter="n++">').taps).toBe(true);
  expect(build('<main data-sn-on-keydown-j="n++"></main>').taps).toBeUndefined();
  expect(build('<b data-sn-text="n"></b><b data-sn-on-mouseenter="n++"></b>').taps).toBeUndefined();
  expect(build('<button data-sn-on-click="n++">+</button>', { dev: true }).taps).toBeUndefined();
});
