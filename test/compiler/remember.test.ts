// `<html data-sn-remember>` as the build sees it (docs/navigation.md#remembered-parameters): the parameters it may name,
// the page's cookie, and where the URL gets them back (the page's first script, and its module).
import { expect, test } from 'vitest';
import { compile, type CompileOptions } from '../../src/compiler/index.js';

const READS = '<sn-resource name="rows" src="/api/rows?folder={$url.folder}" type="any"></sn-resource><p data-sn-text="rows.length + ($url.tag ?? \'\')"></p>';
const build = (html: string, more: Partial<CompileOptions> = {}, body = READS) => compile(`<!doctype html><html ${html}><head><title>x</title></head><body>${body}</body></html>`, {
  file: '/app/mail.html', root: '/app', dev: false, moduleSrc: '/@sinter/mail.html.js',
  helpers: { module: null, names: [], namespaces: {} }, readFile: () => { throw new Error('missing'); }, ...more,
});
const problems = (out: ReturnType<typeof build>) => out.diagnostics.map((d) => `${d.code} ${d.message}`);

test('the page keeps the parameters it names, once each, in its cookie', () => {
  const out = build('data-sn-remember=" folder tag folder "');
  expect(problems(out)).toEqual([]);
  expect(out.remember).toEqual({ cookie: 'sn-url-mail', params: ['folder', 'tag'] });
  expect(out.module).toMatch(/import [\w$]+ from '@tiaforge-ui\/sinter\/runtime\/remember'/);
  // before the mount, which reads `$url`
  const at = out.module.indexOf('remember("sn-url-mail", "folder tag");');
  expect(at).toBeGreaterThan(0);
  expect(out.module.indexOf('mount(document')).toBeGreaterThan(at);
  // a page without the attribute has none of it
  const none = build('');
  expect(none.remember).toBeUndefined();
  expect(none.module).not.toContain('remember');
});

test('the first script that reads the URL gives it them, only that one', () => {
  const { early, ask } = build('data-sn-remember="folder"', { early: { module: null } }) as { early?: string | null; ask?: { code: string } };
  const scripts = [ask?.code, early].filter((c): c is string => !!c);
  expect(scripts.length).toBeGreaterThan(0);
  expect(scripts.filter((c) => c.includes('remember("sn-url-mail", "folder")'))).toEqual([scripts[0]]);
});

test.each([
  ['/app/index.html', {}, 'sn-url-index'],
  ['/app/mail/index.html', {}, 'sn-url-mail'],
  ['/app/admin/all mail.html', {}, 'sn-url-admin.all_mail'],
  ['/app/mail.html', { base: '/shop/' }, 'sn-url-shop.mail'],
  // a tenant's own; one for all languages
  ['/app/mail.html', { axes: [{ value: { key: 'acme' }, key: 'acme', segment: 'acme' }] }, 'sn-url-acme.mail'],
  ['/app/mail.html', { locale: { name: 'de', urls: null, base: '/', prefix: true } }, 'sn-url-mail'],
])('the cookie of %s %o: %s', (file, more, cookie) => {
  expect(build('data-sn-remember="folder"', { file, ...more } as Partial<CompileOptions>).remember?.cookie).toBe(cookie);
});

test('the names are query parameters the page reads', () => {
  expect(problems(build('data-sn-remember=""'))).toEqual([expect.stringMatching(/^SN401 `data-sn-remember` names the `\$url` parameters/)]);
  expect(problems(build('data-sn-remember="folder, tag"'))).toContainEqual(expect.stringMatching(/^SN401 `folder,` is not a `\$url` parameter's name; separate several with spaces/));
  expect(problems(build('data-sn-remember="__proto__"'))).toContainEqual(expect.stringMatching(/^SN401 `__proto__` is not/));
  expect(problems(build('data-sn-path="/mail/:folder" data-sn-remember="folder"'))).toContainEqual(expect.stringMatching(/^SN401 `folder` is part of the page's path/));
  const typo = build('data-sn-remember="folder tga"');
  expect(problems(typo)).toEqual(['SN401 the page never reads `$url.tga`, so there is nothing of it to remember; it reads `folder`, `tag`']);
  expect(problems(build('data-sn-remember="folder"', {}, '<p>x</p>'))).toEqual([expect.stringMatching(/^SN401 the page never reads `\$url\.folder`.*it reads no query parameter$/)]);
  // read by a handler only, or as a whole
  expect(problems(build('data-sn-remember="folder"', {}, '<button data-sn-state="{ x: null }" data-sn-on-click="x = $url.folder" data-sn-text="x"></button>'))).toEqual([]);
  expect(problems(build('data-sn-remember="folder"', {}, '<p data-sn-text="Object.keys($url).length"></p>'))).toEqual([]);
});

test('it belongs on <html>, or on a layout\'s tag, which gives it to <html>', () => {
  expect(problems(build('', {}, `<main data-sn-remember="folder">${READS}</main>`))).toEqual(['SN102 `data-sn-remember` belongs on `<html>`']);
  const out = compile(`<site-layout data-sn-remember="folder">${READS}</site-layout>`, {
    file: '/app/mail.html', root: '/app', dev: false, moduleSrc: '/m.js', helpers: { module: null, names: [], namespaces: {} },
    readFile: (p) => { if (p.endsWith('/layouts/site-layout.html')) return '<!doctype html><html lang="en"><head><title>x</title></head><body><slot></slot></body></html>'; throw new Error('missing'); },
  });
  expect(problems(out)).toEqual([]);
  expect(out.remember).toEqual({ cookie: 'sn-url-mail', params: ['folder'] });
});
