// What a form sinter sends does before the page's script runs, or where it never does: the browser's own submit is a
// POST, so its fields (a password) are never in the URL.
import { expect, test } from 'vitest';
import { compile } from '../../src/compiler/index.js';

const html = (body: string) => {
  const r = compile(`<!doctype html><html lang="en"><head><title>t</title></head><body>${body}</body></html>`, { file: '/p/index.html', root: '/p', dev: false, moduleSrc: '/@sinter/index.html.js', helpers: { module: null, names: [], namespaces: {} }, readFile: () => { throw new Error('missing'); } });
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return r.html;
};
const form = (attrs: string, inside = '<input type="password" name="p"><button>Go</button>') => /<form[^>]*>/.exec(html(`<div data-sn-state="{ n: 0, p: '' }"><form ${attrs}>${inside}</form></div>`))![0];

test('a form with an action of sinter\'s is a POST to the browser', () => {
  expect(form('data-sn-post="/api/login"')).toContain('method="post"');
  expect(form('data-sn-put="/api/login" data-sn-debounce="300ms"')).toContain('method="post"');
});

test('a submit handler that always prevents the default, too; one that may not leaves the form as written', () => {
  expect(form('data-sn-on-submit="n++; $event.preventDefault()"')).toContain('method="post"');
  expect(form('data-sn-on-submit="n++"')).not.toContain('method');
  expect(form('data-sn-on-submit="p || $event.preventDefault()"')).not.toContain('method');
  expect(form('data-sn-on-submit="$event.preventDefault()" data-sn-debounce-submit="300ms"')).not.toContain('method');
});

test('a form that says where or how it is sent stays as written, and so does one sinter does not send', () => {
  expect(form('action="/signup" data-sn-post="/api/signup"')).not.toContain('method');
  expect(form('method="dialog" data-sn-post="/api/signup"')).toContain('method="dialog"');
  expect(form('data-sn-post="/api/x" data-sn-attr="{ action: p }"')).not.toContain('method');
  expect(form('data-sn-post="/api/x" data-sn-trigger="change"')).not.toContain('method');
  expect(form('role="search"', '<input name="q">')).not.toContain('method');
});

test('a submit button with an action, in a form that has none', () => {
  const button = (b: string, f = '') => /<(button|input type="submit")[^>]*>/.exec(html(`<form ${f}><input type="password" name="p">${b}</form>`))![0];
  expect(button('<button data-sn-post="/api/a">Go</button>')).toContain('formmethod="post"');
  expect(button('<input type="submit" data-sn-on-click="$event.preventDefault()">')).toContain('formmethod="post"');
  expect(button('<button type="button" data-sn-post="/api/a">Go</button>')).not.toContain('formmethod');
  expect(button('<button data-sn-post="/api/a">Go</button>', 'method="dialog"')).not.toContain('formmethod');
  expect(button('<button data-sn-post="/api/a">Go</button>', 'data-sn-post="/api/b"')).not.toContain('formmethod');
  expect(html('<button data-sn-post="/api/a">Go</button>')).not.toContain('formmethod');
});

test('in a list\'s rows as well', () => {
  expect(html('<div data-sn-state="{ l: [1] }"><template data-sn-for="x in l"><form data-sn-post="/api/{x}"><button>Go</button></form></template></div>')).toMatch(/<form method="post">/);
});
