// Unit tests of task 1.10's rt modules (events, handlers, act, model, form, fields, items), on hand-written page code
// (test/next/rt-page.ts); the behaviour files run them through the generator (`npx vitest run test/behaviour`).
import { afterEach, describe, expect, test } from 'vitest';
import { flush } from '../../src/next/rt/core.js';
import { root } from '../../src/next/rt/dom.js';
import { listen, on } from '../../src/next/rt/events.js';
import { handlers, type Rec } from '../../src/next/rt/handlers.js';
import { model, read } from '../../src/next/rt/model.js';
import { formBody, serialize } from '../../src/next/rt/form.js';
import { clean, items } from '../../src/next/rt/items.js';
import { resource } from '../../src/next/rt/res.js';
import { state } from '../../src/next/rt/scope.js';
import { R } from '../../src/next/rt/req.js';
import { setEnv } from '../../src/next/rt/env.js';
import { fakeEnv, mountOn } from './rt-page.js';

afterEach(() => { setEnv(null); document.body.innerHTML = ''; R.mw = []; });

const proto = () => ({ polluted: (Object.prototype as any).polluted, ctor: ({} as any).constructor === Object });

describe('handlers', () => {
  test('a click runs the element\'s handler in its scope with $el, $event, $f, then marks what it writes', () => {
    const env = fakeEnv();
    let seen: any;
    const H: Rec[][] = [[{ e: 'click', f: ($) => { seen = [$.$s0.n, $.$el.id, $.$event.type, typeof $.$f.navigate]; $.$s0.n++; }, w: [0] }]];
    const { pg, box } = mountOn('<div data-sn="0"><button id="b" data-sn="1"></button><p data-sn="2"></p></div>', [], (pg) => {
      listen(pg, ['click']);
      handlers(pg, H);
      state(root(0)!, 0, () => ({ n: 1 }), () => { on(root(1)!, 0); });
    });
    box.querySelector('button')!.click();
    expect(seen).toEqual([1, 'b', 'click', 'function']);
    expect(pg.q.map((d) => d.w)).toEqual([0]);
    env.all();
  });

  test('the walk stops at the first element with a handler of the type; a key filter decides for keys', () => {
    fakeEnv();
    const log: string[] = [];
    const H: Rec[][] = [[{ e: 'click', f: () => log.push('outer') }], [{ e: 'click', f: () => log.push('inner') }]];
    const { box } = mountOn('<div data-sn="0"><span data-sn="1"><i>x</i></span></div>', [], (pg) => {
      listen(pg, ['click']);
      handlers(pg, H);
      on(root(0)!, 0);
      on(root(1)!, 1);
    });
    box.querySelector('i')!.click();
    expect(log).toEqual(['inner']);
  });
});

describe('models', () => {
  test('a text field shows the value and writes it back on input (typing)', () => {
    const env = fakeEnv();
    const s = { q: 'a' };
    const H: Rec[][] = [[{ r: read, n: 'text', f: ($) => $.s.q, s: ($, v) => { $.s.q = v; }, w: [0] }]];
    const { pg, box } = mountOn('<input data-sn="0">', [], (pg, $) => {
      $.s = s;
      listen(pg, ['input', 'change']);
      handlers(pg, H);
      on(root(0)!, 0);
      model(root(0) as Element, 'text', ($) => $.s.q, [0]);
    });
    const input = box.querySelector('input')!;
    expect(input.value).toBe('a');
    input.value = 'ab';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(s.q).toBe('ab');
    expect(pg.q[0]!.t).toBe(true);
    env.all();
  });

  test('read(): a checkbox group gives a new array, a number field a number or null', () => {
    const box = document.createElement('div');
    box.innerHTML = '<input type="checkbox" value="b" checked><input type="number" value="">';
    const [c, n] = box.querySelectorAll('input');
    const cur = ['a'];
    const v = read(c, 'checkbox', () => cur) as string[];
    expect(v).toEqual(['a', 'b']);
    expect(v).not.toBe(cur);
    expect(read(n, 'number', () => 0)).toBe(null);
  });
});

describe('merges guard __proto__, constructor and prototype', () => {
  test('clean() keeps own keys but the forbidden ones', () => {
    const x = JSON.parse('{"a":1,"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}},"prototype":2}');
    const c = clean(x);
    expect(Object.keys(c)).toEqual(['a']);
    expect(Object.getPrototypeOf(c)).toBe(Object.prototype);
    expect(proto()).toEqual({ polluted: undefined, ctor: true });
  });

  test('merge() and upsert() of a resource never write a forbidden key, nor reach Object.prototype', async () => {
    const env = fakeEnv();
    R.mw = [async () => new Response(JSON.stringify([{ id: 1, n: 'a' }]), { headers: { 'Content-Type': 'application/json' } })];
    const { pg } = mountOn('', [], (pg) => { resource(pg, 'c', () => '/api/c', { k: ['id'] }); resource(pg, 'one', () => '/api/one', {}); });
    for (let i = 0; i < 5; i++) { env.all(); await new Promise((r) => setTimeout(r)); }
    const f = items(pg as any), rs = (pg as any).rs;
    const evil = JSON.parse('{"n":"b","__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}}}');
    f.merge(['c'], { id: 1 }, evil);
    const row = rs.c.data[0];
    expect(row).toEqual({ id: 1, n: 'b' });
    expect(Object.hasOwn(row, '__proto__')).toBe(false);
    expect(Object.hasOwn(row, 'constructor')).toBe(false);
    f.upsert('c', JSON.parse('{"id":2,"__proto__":{"polluted":1}}'));
    expect(rs.c.data.map((x: any) => Object.keys(x))).toEqual([['id', 'n'], ['id']]);
    f.upsert('one', JSON.parse('{"__proto__":{"polluted":1},"v":1}'));
    expect(Object.keys(rs.one.data)).toEqual(['v']);
    f.remove(['c'], { id: 1 });
    expect(rs.c.data.map((x: any) => x.id)).toEqual([2]);
    expect(proto()).toEqual({ polluted: undefined, ctor: true });
    flush(pg);
  });

  test('a form\'s field names never reach a prototype', () => {
    const form = document.createElement('form');
    form.innerHTML = '<input name="__proto__.polluted" value="1"><input name="a.constructor.prototype.polluted" value="1">'
      + '<input name="u[prototype]" value="1"><input name="user.email" value="e"><input name="tags[0]" value="t">';
    const v = serialize(form) as any;
    expect(JSON.parse(JSON.stringify(v))).toEqual({ user: { email: 'e' }, tags: ['t'] });
    expect(Object.getPrototypeOf(v)).toBe(null);
    expect(proto()).toEqual({ polluted: undefined, ctor: true });
    expect('' + formBody({ a: [1, 2], b: null, c: { x: 1 } })).toBe('a=1&a=2&c=%7B%22x%22%3A1%7D');
  });
});

describe('the generator (emit-act.ts)', () => {
  const gen = async (html: string, dev = false) => {
    const { compileParts } = await import('../../src/compiler/index.js');
    const { generatePage } = await import('../../src/next/gen/index.js');
    const parts = compileParts(`<html><head></head><body>${html}</body></html>`, {
      file: '/p/index.html', root: '/p', dev, prerender: true, moduleSrc: '/@sinter/p.js',
      helpers: { module: null, names: [], namespaces: {} }, componentNames: [], readFile: () => { throw new Error('none'); },
    });
    return generatePage(parts, { todo: 'skip' }).code!;
  };

  test('a model on a $url parameter: its record says so, and the page has the typing module', async () => {
    const code = await gen('<input data-sn-model="$url.q"><input data-sn-model="other" data-sn-state="{ other: \'\' }">');
    expect(code).toMatch(/\{ r: read, n: "text", f: \(\$\) => \(\$\.\$url\.q\), s: [^]*?, u: 1, w: \[\d+\] \}/);
    expect(code.match(/u: 1/g)).toHaveLength(1);
    expect(code).toContain('typing(pg);');
    expect(code).toContain('import { typing } from "@tiaforge-ui/sinter/next/typing";');
    // a page without one: no typing module
    expect(await gen('<div data-sn-state="{ a: \'\' }"><input data-sn-model="a"></div>')).not.toContain('typing');
  });

  test('a resource\'s `then` is the extension `after(f, w)`; its `$f` calls choose the store functions', async () => {
    const code = await gen('<sn-resource name="u" src="/api/u" then="upsert(u, $result)"></sn-resource><p data-sn-text="u"></p>');
    expect(code).toMatch(/x: \[after\(\(\$\) => \{\$\.\$f\.upsert\("u", \$\.\$result\)/);
    // (Back and Forward restore it in the rest module, or after the resources built whole: no `cache` on the page)
    expect(code).toContain('backs(["u"], pg);');
    expect(code).toContain('handlers(pg, H, { ...items(pg) });');
  });

  test('a text after an element (`<template data-sn-text>`) is written after it, not into it', async () => {
    // (a branch's template in a row: its nodes found by path, the text's node is the `<i>` before it)
    const code = await gen('<div data-sn-state="{ d: [{ on: true, t: \'x\' }] }"><template data-sn-for="x in d"><template data-sn-if="x.on"><i> </i><template data-sn-text="x.t"></template></template></template><button data-sn-on-click="d = []"></button></div>');
    expect(code).toMatch(/txt\(at\(n, \[0\]\), [^\n]*, "\+"\);/);
  });

  test('code that runs at an event and reads `$url` (an action\'s `then`) has `url(pg)` in the mount', async () => {
    const code = await gen('<form data-sn-post="/api/x" data-sn-then="navigate($url.next || \'/\')"><button>go</button></form>');
    expect(code).toMatch(/^  url\(pg\);$/m);
  });

  test('an action that may call an operation issuing the token imports req-token-issue.ts; others do not', async () => {
    const { compileParts } = await import('../../src/compiler/index.js');
    const { generatePage } = await import('../../src/next/gen/index.js');
    const apis = { defaultApi: null, list: [{ name: 'main', base: '/api', specs: [], shapes: {}, token: { storage: 'local', key: 'jwt', header: 'Authorization', scheme: 'Token', from: { 'POST /users/login': 'user.token' }, required: null } }] } as any;
    const page = (html: string) => generatePage(compileParts(`<html><head></head><body>${html}</body></html>`, {
      file: '/p/index.html', root: '/p', dev: false, prerender: true, moduleSrc: '/@sinter/p.js', apis,
      helpers: { module: null, names: [], namespaces: {} }, componentNames: [], readFile: () => { throw new Error('none'); },
    }), { todo: 'skip', apis }).imports;
    const login = page('<form data-sn-post="/api/users/login" data-sn-body="{ a: 1 }"><button>in</button></form>');
    expect(login).toContain('@tiaforge-ui/sinter/next/req-token-issue');
    expect(login).toContain('@tiaforge-ui/sinter/next/req-token');
    const other = page('<form data-sn-post="/api/articles" data-sn-body="{ a: 1 }"><button>go</button></form>');
    expect(other).not.toContain('@tiaforge-ui/sinter/next/req-token-issue');
    expect(other).toContain('@tiaforge-ui/sinter/next/req-token');
  });

  test('a dev build\'s checked helper call in a handler (`$.$hc`) goes through the dev module; a production build\'s is a plain call', async () => {
    const { compileParts } = await import('../../src/compiler/index.js');
    const { generatePage } = await import('../../src/next/gen/index.js');
    const helpers = { module: '/h.ts', names: ['step'], namespaces: {} };
    const parts = compileParts('<html><head></head><body><div data-sn-state="{ s: null }"><button data-sn-on-click="s = step($event, s)"></button></div></body></html>', {
      file: '/p/index.html', root: '/p', dev: true, prerender: true, moduleSrc: '/@sinter/p.js', helpers, componentNames: [], readFile: () => { throw new Error('none'); },
    });
    expect(parts.fns.join()).toContain('$.$hc(step, "step", [');
    const code = generatePage(parts, { todo: 'skip', helpers }).code!;
    expect(code).not.toContain('$.$hc');
    expect(code).toContain('$.$s0.s = hc(step, "step", ["$event","s"])($.$event, $.$s0.s)');
    const prod = generatePage({ ...parts, features: parts.features.filter((f) => f != 'dev'), fns: parts.fns.map((f) => f.replace(/\$\.\$hc\((\w+), "\w+", \[[^\]]*\]\)/, '$1')) }, { todo: 'skip', helpers }).code!;
    expect(prod).not.toContain('next/dev');
    expect(prod).toContain('$.$s0.s = step($.$event, $.$s0.s)');
  });
});

test('act.ts can be imported dynamically (an export named `then` would make its namespace a thenable)', async () => {
  const m = await import('../../src/next/rt/act.js');
  expect(typeof m.act).toBe('function');
  expect('then' in m).toBe(false);
});
