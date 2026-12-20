// A page built in one language (`localePrefix`, docs/static-pages.md#languages): `$locale` and messages are
// constants, in text and attributes; `localeUrl()`; the prefix on `data-sn-path`; the cookie; `$locale` not assignable.
import { describe, expect, test } from 'vitest';
import { nextCompile } from '../helpers/next-code.js';
import type { GenOpts } from '../../src/next/gen/index.js';

const de = { greeting: 'Hallo {name}', title: 'Über uns', label: 'Menü' };
const build = (html: string, locale: Record<string, unknown> = { name: 'de', urls: { en: '/en/about/', de: '/de/about/' }, base: '/' }, file = '/p/about.html', gen: GenOpts = {}) => nextCompile(html, {
  file, root: '/p', dev: false, prerender: true, locale,
  contentNs: { m: { entries: de, format: null } },
  helpers: { module: null, names: [], namespaces: { m: { module: 'sinter:content/m', members: Object.keys(de) } } },
  readFile: () => { throw new Error('missing'); },
} as never, gen);
const page = (head: string, body: string, html = '<html lang="de">') => `<!doctype html>${html}<head><title>x</title>${head}</head><body>${body}</body></html>`;

describe('a page in one language', () => {
  test('messages and $locale are that language\'s constants, in text and attributes: no JavaScript', () => {
    const out = build(page('<meta name="description" data-sn-attr="{ content: m.title() }">', '<h1 data-sn-text="m.greeting({ name: \'Ada\' })"></h1><nav data-sn-attr="{ \'aria-label\': m.label() }" data-sn-class="{ de: $locale === \'de\' }"></nav>'));
    expect(out.diagnostics).toEqual([]);
    expect(out.html).toContain('<meta name="description" content="Über uns">');
    expect(out.html).toContain('<h1>Hallo Ada</h1>');
    expect(out.html).toContain('<nav aria-label="Menü" class="de"></nav>');
    expect(out.html).not.toContain('data-sn-m');
    expect(out.static).toBe(true);
  });

  test('a message over data: a function of the language\'s text in the page module; no dictionary, no wait', () => {
    const out = build(page('', '<p data-sn-text="m.greeting({ name: $url.who })"></p><p data-sn-text="$url.who ? m.title() : \'\'"></p>', '<html lang="de" data-sn-path="/hi/:who">'), { name: 'de', urls: null, base: '/' }, '/p/hi.html');
    expect(out.diagnostics).toEqual([]);
    // (a namespace app code does not import: no runtime module, nothing installed)
    expect(out.code).not.toContain('@tiaforge-ui/sinter/messages');
    expect(out.code).toContain('m$greeting = (p = {}) => "Hallo " + ("name" in p ? p["name"] : "{name}") + ""');
    expect(out.code).toContain('m$title = () => "Über uns"');
    expect(out.code).not.toContain('$ready');
    expect(out.code).not.toContain('$m.');
  });

  test('number(), bytes() and a calendar date are written at build time; a moment stays the browser\'s', () => {
    const out = build(page('', '<div data-sn-state="{ n: 1234.5, size: 2048, day: \'2026-11-11\', at: \'2026-11-11T09:00:00Z\' }"><p data-sn-text="number(n)"></p><p data-sn-text="bytes(size)"></p><p data-sn-text="date(day, \'long\')"></p><p data-sn-text="date(at)"></p></div>'));
    expect(out.diagnostics).toEqual([]);
    expect(out.html).toContain('<p>1.234,5</p><p>2 kB</p><p>11. November 2026</p><p data-sn=');
    // only the moment runs (and its state)
    expect(out.runtime.map((r) => r.what)).toEqual(['`data-sn-state`', '`data-sn-text`']);
  });

  test('localeUrl(): this page in another language', () => {
    const out = build(page('', '<a hreflang="en" data-sn-attr="{ href: localeUrl(\'en\') }">English</a>'));
    expect(out.html).toContain('<a hreflang="en" href="/en/about/">English</a>');
  });

  test('a page whose path is a pattern: its patterns under the prefix; localeUrl() from the browser\'s path', () => {
    const out = build(page('', '<a data-sn-attr="{ href: localeUrl(\'en\') }">English</a><p data-sn-text="$url.slug"></p>', '<html lang="de" data-sn-path="/article/:slug">'), { name: 'de', urls: null, base: '/' }, '/p/article.html');
    expect(out.ir.path).toEqual(['/de/article/:slug']);
    expect(out.code).toContain('((l) => "/" + l + location.pathname.slice(3))');
  });

  test('under a base', () => {
    const out = build(page('', '<p data-sn-text="$url.slug"></p>', '<html data-sn-path="/docs/ /docs/article/:slug">'), { name: 'de', urls: null, base: '/docs/' }, '/p/index.html');
    expect(out.ir.path).toEqual(['/docs/de/', '/docs/de/article/:slug']);
  });

  // (next: the rest module's, when the page has one: no first-render byte; else the first module's, per visit with swaps)
  test('a page with a script records its language', () => {
    const out = build(page('', '<div data-sn-state="{ n: 0 }"><button data-sn-on-click="n++">+</button><b data-sn-text="n"></b></div>'));
    expect(out.code).toContain('document.cookie = "locale=de; Path=/; Max-Age=31536000; SameSite=Lax";');
  });

  test('split: the cookie is the rest module\'s; the first module has none', () => {
    const c = 'document.cookie = "locale=de; Path=/; Max-Age=31536000; SameSite=Lax";';
    const html = page('', '<div data-sn-state="{ n: 0 }"><button data-sn-on-click="n++">+</button><b data-sn-text="n"></b></div>');
    const out = build(html, undefined, undefined, { split: '/rest.js' });
    expect(out.page.rest).toContain(c);
    expect(out.page.code).not.toContain('cookie');
    // with swaps: the rest module runs per visit (rt/split.ts), so does its cookie
    expect(build(html, undefined, undefined, { split: '/rest.js', swap: true }).page.rest).toContain(c);
  });

  test('swaps, the page built whole: the cookie is in the function the swap runs per visit', () => {
    const out = build(page('', '<div data-sn-state="{ n: 0 }"><button data-sn-on-click="n++">+</button><b data-sn-text="n"></b></div>'), undefined, undefined, { swap: true });
    expect(out.page.code).toMatch(/\(\(\) => \{ document\.cookie = "locale=de; Path=\/; Max-Age=31536000; SameSite=Lax"; (?:const [\s\S]*)?return [\w$]+\(/);
    expect(out.page.code!.match(/document\.cookie/g)).toHaveLength(1);
  });

  test('a page not under a language prefix (one language, `prefix: false`; no locale) records nothing', () => {
    const html = page('', '<div data-sn-state="{ n: 0 }"><button data-sn-on-click="n++">+</button><b data-sn-text="n"></b></div>');
    expect(build(html, { name: 'de', urls: null, base: '/', prefix: false }).code).not.toContain('cookie');
    expect(nextCompile(html, { file: '/p/about.html', root: '/p', dev: false, prerender: true, helpers: { module: null, names: [], namespaces: {} }, readFile: () => '' } as never).code).not.toContain('cookie');
  });

  test('$locale cannot be assigned', () => {
    const w = build(page('', '<button data-sn-on-click="$locale = \'en\'">English</button>'));
    expect(w.diagnostics.map((d) => d.code)).toEqual(['SN203']);
    expect(w.diagnostics[0]!.message).toContain("`$locale` is this page's language (`de`)");
  });
});
