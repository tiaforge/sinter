/// <reference types="vite/client" />
// Persisted facts (CONTRACT.md §3.2, "Draw pass" 12; branches.ts `persistedFacts`): a root `if` over persisted state is
// in the page's HTML as a variant, shown by a fact the draw module's top level sets on <html> before the body parses
// (one of its keys stored and its condition true, evaluated as the drawing evaluates it). The drawing removes the variant
// and draws the anchor; the first module adopts it. Caley mail's repeat visit: the search field over the remembered view
// was missing from a frame painted before the drawing, which then moved the list (CLS 0.046).
import { afterEach, describe, expect, test } from 'vitest';
import * as core from '../../../src/next/rt/core.js';
import { R } from '../../../src/next/rt/req.js';
import { setEnv } from '../../../src/next/rt/env.js';
import { generatePage, type GeneratedPage } from '../../../src/next/gen/index.js';
import { MAX_FACTS } from '../../../src/next/gen/branches.js';
import { compileFixture, fixtureOpts, FIXTURES } from './fixtures.js';

const RT = '@tiaforge-ui/sinter/next/';
const rt = import.meta.glob('../../../src/next/rt/*.ts', { eager: true }) as Record<string, object>;
const modules: Record<string, object> = Object.fromEntries(Object.entries(rt).map(([p, m]) => [RT + /([\w-]+)\.ts$/.exec(p)![1], m]));
modules['/src/lib/pick.ts'] = { pick: (u: string | undefined, v: unknown) => (u ? { box: u } : v) };
const sn$im = (s: string) => modules[s] ?? (() => { throw new Error(`no module ${s}`); })();
const g = globalThis as any;

const page = (body: string) => `<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`;
const helpers = { module: '/src/helpers.ts', names: ['pick'], from: { pick: { module: '/src/lib/pick.ts', name: 'pick' } }, namespaces: {} };
// (the mail page's shape: a header whose search field shows once the list shown is known, the URL's or the remembered one)
const MAIL = (persist = ' data-sn-persist="mail"', cond = 'cur && cur.box') => page(`<main data-sn-state="{ view: null, n: 0 }"${persist} data-sn-let="{ cur: pick($url.box, view) }">
  <div class="hdr"><h2 data-sn-text="cur ? cur.box : '-'"></h2><template data-sn-if="${cond}"><div class="field"><input type="search"></div></template></div>
  <div class="list"><button data-sn-on-click="n++">x</button><p data-sn-text="n"></p></div></main>`);
const add = (name: string, html: string) => { FIXTURES[name] = { html, helpers }; };
add('pf-mail', MAIL());
add('pf-plain', MAIL(''));
add('pf-res', page(`<sn-resource name="items" src="/api/items"></sn-resource>${MAIL(' data-sn-persist="mail"', 'cur && cur.box && items').replace(/^<!doctype html><html><head><title>t<\/title><\/head><body>|<\/body><\/html>$/g, '')}`));
// three URL facts first (each `if` over `$url` alone), then the persisted one: past MAX_FACTS, the persisted one is left out
add('pf-many', page(`<template data-sn-if="$url.a"><i>a</i></template><template data-sn-if="$url.b"><i>b</i></template><template data-sn-if="$url.c"><i>c</i></template>${MAIL().replace(/^<!doctype html><html><head><title>t<\/title><\/head><body>|<\/body><\/html>$/g, '')}`));

const gen = (name: string, o: object = {}): GeneratedPage =>
  generatePage(compileFixture(name), { format: 'function', todo: 'skip', draw: true, shareT: true, branches: true, ...fixtureOpts(name), ...o } as never);

const pages: core.Page[] = [];
afterEach(() => {
  for (const p of pages.splice(0)) core.destroy(p);
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('data-sn-f0');
  document.documentElement.removeAttribute('data-sn-f3');
  setEnv(null);
  R.apis = [];
  g.sn$q = g.sn$T = g.sn$e = g.sn$t = undefined;
  localStorage.clear();
  history.replaceState(null, '', '/');
});

const box = (html: string): HTMLElement => {
  const b = document.createElement('div');
  b.innerHTML = /<body>([\s\S]*)<\/body>/.exec(html)![1]!;
  document.body.append(b);
  return b;
};
/** The draw module run (its top level: the facts), its drawing not yet. */
const load = (gp: GeneratedPage) => new Function('sn$im', gp.draw!)(sn$im) as (r: ParentNode) => unknown[];
const mount = (gp: GeneratedPage, b: HTMLElement) => {
  pages.push(new Function('sn$im', 'sn$o', gp.code!)(sn$im, { root: b, wire: 'now', err: () => {} }) as core.Page);
};
const bare = (e: Element): string => { const c = e.cloneNode(true) as Element; for (const t of c.querySelectorAll('template[id^="sn-"]')) t.remove(); return c.innerHTML; };
const fact = () => document.documentElement.hasAttribute('data-sn-f0');
const variant = (b: HTMLElement) => b.querySelector('[data-sn-v="f0"]');

describe('the build', () => {
  test('the anchor over persisted state: its template as a variant after its anchor, hidden unless the fact is set; the draw module sets it', () => {
    const gp = gen('pf-mail');
    expect(gp.html).toMatch(/<!--sn \d+--><div data-sn-v="f0" class="field"><input type="search"><\/div><!--\/sn-->/);
    expect(gp.css).toBe('html:not([data-sn-f0]) [data-sn-v="f0"]{display:none!important}\n');
    // (no URL or token fact: no head script; the draw module's top level sets it)
    expect(gp.head).toBeNull();
    expect(gp.draw).toMatch(/document\.documentElement\.setAttribute\("data-sn-f0", ""\)/);
    // removed by the drawing and the first module (`unvary`)
    expect(gp.draw).toContain('[data-sn-v]:not([data-sn-h])');
    expect(gp.code).toMatch(/unvary\(\);/);
  });

  test('none without persisted state, over a resource, or without a draw module', () => {
    for (const [name, o] of [['pf-plain', {}], ['pf-res', {}], ['pf-mail', { draw: false }]] as const) {
      const gp = gen(name, o);
      expect(gp.html).not.toContain('data-sn-v');
      expect(gp.css ?? '').toBe('');
      if (gp.draw) expect(gp.draw).not.toContain('data-sn-f');
    }
  });

  test(`past ${MAX_FACTS} facts the persisted one is left out, never a URL or token fact`, () => {
    const gp = gen('pf-many');
    expect(gp.head).toMatch(/data-sn-f/);
    expect(gp.css).toContain('[data-sn-f2]');
    expect(gp.css).not.toContain('[data-sn-f3]');
    expect(gp.html.match(/data-sn-v="f\d"/g)).toEqual(['data-sn-v="f0"', 'data-sn-v="f1"', 'data-sn-v="f2"']);
    expect(gp.draw).not.toContain('data-sn-f3');
    expect(gp.notes!.some((n) => n.includes('persisted state, more than 3 facts'))).toBe(true);
  });
});

describe('in the browser', () => {
  setEnv(null);
  // [stored view, URL]: the fact is the compiled condition's value over both, set only with the key stored
  // [what, stored view (undefined: none), URL, fact, field drawn]
  const cases: Array<[string, unknown, string, boolean, boolean]> = [
    ['stored view, no URL', { box: 'INBOX' }, '/', true, true],
    ['stored view without a box, the URL with one', { other: 1 }, '/?box=Sent', true, true],
    ['stored view without a box, no URL', { other: 1 }, '/', false, false],
    ['the stored view off, the URL off', null, '/', false, false],
    ['stored key, the URL on', null, '/?box=Sent', true, true],
    ['nothing stored (a first visit), the URL on: unchanged, the drawing draws it as before', undefined, '/?box=Sent', false, true],
  ];
  for (const [what, view, href, on, drawn] of cases) test(`${what}: fact ${on}; drawn the same as without the variant, then adopted`, () => {
    history.replaceState(null, '', href);
    if (view !== undefined) localStorage.setItem('sn:mail', JSON.stringify({ view, n: 2 }));
    setEnv({ href: () => 'http://localhost' + href, fetch: () => new Promise<Response>(() => {}) });
    const gp = gen('pf-mail');
    // the page alone (no draw module, no variant): the reference
    const alone = generatePage(compileFixture('pf-mail'), { format: 'function', todo: 'skip', ...fixtureOpts('pf-mail') } as never);
    const a = box(alone.html);
    mount(alone, a);
    // the static frame: the variant is in the HTML; the draw module's top level sets the fact (before the body parses)
    const b = box(gp.html);
    expect(variant(b)).not.toBeNull();
    const draw = load(gp);
    expect(fact()).toBe(on);
    // the drawing: the variant removed, the anchor drawn where it was; the first module adopts it
    const v = variant(b)!;
    draw(b);
    expect(b.contains(v)).toBe(false);
    expect(variant(b)).toBeNull();
    expect(!!b.querySelector('.field')).toBe(drawn);
    mount(gp, b);
    expect(bare(b)).toBe(bare(a));
  });

  test('the draw module late (not cached, the static frame painted): the fact shows the variant, the drawing puts the field in its place', () => {
    localStorage.setItem('sn:mail', JSON.stringify({ view: { box: 'INBOX' } }));
    setEnv({ href: () => 'http://localhost/', fetch: () => new Promise<Response>(() => {}) });
    const gp = gen('pf-mail');
    const b = box(gp.html);
    // (the whole body parsed before the module ran: the top level sets the fact, then the drawing at once)
    const draw = load(gp);
    expect(fact()).toBe(true);
    const anchor = [...b.querySelector('.hdr')!.childNodes].find((n) => n.nodeType == 8 && /^sn \d+$/.test((n as Comment).data))!;
    expect(anchor.nextSibling).toBe(variant(b));
    draw(b);
    // the field drawn right after the anchor, where the variant was: nothing after it moved
    expect((anchor.nextSibling as Element).className).toBe('field');
    expect((anchor.nextSibling as Element).hasAttribute('data-sn-v')).toBe(false);
  });
});
