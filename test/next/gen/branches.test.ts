// @vitest-environment node
// CSS branches for state the page knows before its script runs (src/next/gen/branches.ts, task 1.16): the facts a
// page's root branches depend on, the variants written into its HTML, the rules that hide the wrong ones, the head
// script that sets the facts, and the held placeholders of a signed-in branch.
import { describe, expect, test } from 'vitest';
import { expr, headScript, mark, rule, type Fact } from '../../../src/next/gen/branches.js';
import { generatePage } from '../../../src/next/gen/index.js';
import { compileFixture, fixtureOpts } from './fixtures.js';

const gen = (branches: boolean) => generatePage(compileFixture('early'), { todo: 'skip', ...fixtureOpts('early'), branches });

/** Runs a head script against a fake document, storage and location; the facts it sets. */
function run(src: string, o: { token?: string | null; search?: string; pathname?: string; storage?: 'throws' }): string[] {
  const set: string[] = [];
  const localStorage = { getItem: (k: string) => { if (o.storage == 'throws') throw new Error('denied'); return k == 'jwt' ? o.token ?? null : null; } };
  const document = { documentElement: { setAttribute: (n: string) => set.push(n) } };
  const location = { search: o.search ?? '', pathname: o.pathname ?? '/' };
  new Function('document', 'localStorage', 'sessionStorage', 'location', src)(document, localStorage, localStorage, location);
  return set;
}

describe('fact expressions and their rules', () => {
  test('the smallest sum of products', () => {
    expect(expr([0, 1], 1)).toBe('');
    expect(expr([1], 1)).toBe('f0');
    expect(expr([0], 1)).toBe('!f0');
    expect(expr([1, 3], 2)).toBe('f0');
    expect(expr([2], 2)).toBe('!f0&f1');
    expect(expr([1, 2, 3], 2)).toBe('f1|f0');
    expect(expr([0, 1, 2, 3, 5, 7], 3)).toBe('!f2|f0');
  });
  test('a rule hides the variants while their expression is false', () => {
    expect(rule('f0')).toBe('html:not([data-sn-f0]) [data-sn-v="f0"]{display:none!important}\n');
    expect(rule('!f1')).toBe('html[data-sn-f1] [data-sn-v="!f1"]{display:none!important}\n');
    expect(rule('!f0&f1|f2')).toBe('html:not(:not([data-sn-f0])[data-sn-f1],[data-sn-f2]) [data-sn-v="!f0&f1|f2"]{display:none!important}\n');
  });
});

describe('marking a branch', () => {
  test('every top-level element; none when the top level holds text or an anchor', () => {
    expect(mark('<a href="/">x</a> <b>y</b>', 'f0')).toBe('<a data-sn-v="f0" href="/">x</a> <b data-sn-v="f0">y</b>');
    expect(mark('text <b>y</b>', 'f0')).toBeNull();
    expect(mark('<!--sn 3--><!--/sn-->', 'f0')).toBeNull();
    expect(mark(' ', 'f0')).toBeNull();
  });
  test('a held placeholder: hidden from assistive technology, its white space left out', () => {
    expect(mark(' <a>x</a> ', 'f0', 2)).toBe('<a data-sn-v="f0" data-sn-h="2" aria-hidden="true">x</a>');
  });
});

describe('the head script', () => {
  const facts: Fact[] = [{ k: 'token', api: 'main', storage: 'local', key: 'jwt' }, { k: 'eq', p: 'tab', v: 'mine' }, { k: 'set', p: 'id' }];
  const src = headScript(facts, ['/items/:id']);
  test('a stored token, a query value, a path segment', () => {
    expect(run(src, {})).toEqual([]);
    expect(run(src, { token: 't', search: '?tab=all&tab=mine' })).toEqual(['data-sn-f0', 'data-sn-f1']);
    expect(run(src, { token: '', search: '?tab=mine&tab=all', pathname: '/items/7' })).toEqual(['data-sn-f2']);
    // the path's segment over the query's value, as url.ts reads it
    expect(run(src, { search: '?id=', pathname: '/items/7' })).toEqual(['data-sn-f2']);
  });
  test('storage that throws reads as no token', () => {
    expect(run(src, { storage: 'throws', search: '?tab=mine' })).toEqual(['data-sn-f1']);
  });
});

describe('a page with early state', () => {
  const on = gen(true), off = gen(false);
  test('off unless asked for (dev, no paint stylesheet)', () => {
    expect(off.css).toBeUndefined();
    expect(off.code).not.toMatch(/unvary|hold\(/);
  });
  test('variants in the HTML, their rules, the facts set in <head>', () => {
    expect(on.html).toContain('<!--sn 0--><a data-sn-v="!f0" href="/login">Sign in</a><!--/sn-->');
    expect(on.html).toContain('<!--sn 2--><h2 data-sn-v="f1">Mine</h2><h2 data-sn-v="!f1">All</h2><!--/sn-->');
    // loading at mount whatever the facts: written as is
    expect(on.html).toContain('<!--sn 4--><p data-sn-v="">Loading…</p><!--/sn-->');
    expect(on.css).toContain('html[data-sn-f0] [data-sn-v="!f0"]{display:none!important}');
    expect(on.css).toContain('html:not([data-sn-f1]) [data-sn-v="f1"]{display:none!important}');
    expect(run(on.head!, { token: 'x', search: '?tab=mine' })).toEqual(['data-sn-f0', 'data-sn-f1']);
    // removed at mount, before anything renders
    expect(on.code).toMatch(/^page\(PS, T, \(pg\) => \{\n {2}unvary\(\);/m);
  });
  test('a branch a stored token opens once its resource loads: held in place, invisible', () => {
    expect(on.html).toContain('<a data-sn-v="f0" data-sn-h="1" aria-hidden="true" href="/me">Me</a><!--sn 1--><!--/sn-->');
    expect(on.css).toContain('[data-sn-h]{visibility:hidden!important}');
    expect(on.code).toContain('hold(1, ($) => (($) => ($.$r.user))($) || !($.$meta["user"].loading), [9,4]);');
  });
});
