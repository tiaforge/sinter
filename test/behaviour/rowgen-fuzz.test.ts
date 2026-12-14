// @vitest-environment jsdom
// Generated rows against the table path under random pages (rowgen-harness.ts): seeded random simple row templates
// (element trees of depth up to 4, one root element or several, static text and whitespace between them, value
// bindings of every kind a simple row can have on random nodes, handlers with key filters, custom events and debounce
// on random elements), random items and a random sequence of list operations (each a button of the page, so the
// compiler's own marks run) and events on random elements of the rows. After every step both ways must agree
// (DOM, handler calls, focus, console), in a production and a dev build.
//
// SN_ROWGEN_FUZZ=<n>: n seeds from SN_ROWGEN_FUZZ_FROM (default 1000) instead of the fixed list; SN_ROWGEN_SEEDS=a,b:
// those seeds (to replay one). A failure prints its seed, the page and the steps.
import { afterAll, expect, test } from 'vitest';
import { click, compare, key, writeReport, type Ctx, type Step } from './rowgen-harness.js';

afterAll(() => writeReport());

/** mulberry32: a seeded PRNG whose first values already differ between nearby seeds */
function rng(seed: number) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Item { id: number; t: string; n: number; on: boolean; k: string; u: string }

/** one random page: its markup, the operations (a button each) and the steps */
export function page(seed: number) {
  const R = rng(seed);
  const int = (n: number) => Math.floor(R() * n);
  const pick = <T,>(xs: readonly T[]): T => xs[int(xs.length)]!;
  const chance = (p: number) => R() < p;
  let ids = 0;
  const item = (): Item => ({ id: ++ids, t: pick(['a', 'b', 'c', 'dd', 'e e', '']), n: int(5), on: chance(0.5), k: pick(['x', 'y', 'z']), u: pick(['/p/1', 'https://example.com/', 'javascript:alert(1)', 'rel', '']) });
  const lit = (x: Item) => `{id: ${x.id}, t: '${x.t}', n: ${x.n}, on: ${x.on}, k: '${x.k}', u: '${x.u}'}`;
  const items = (n: number) => Array.from({ length: n }, item);

  const keyMode = pick(['field', 'none', 'function'] as const);
  // a third of the pages: only what the narrowest generator takes (text on an element, a named class, click handlers,
  // one value binding per node, one root element and no whitespace), so that a narrow tree is reached too
  const narrow = chance(0.35);
  const useIndex = !narrow && chance(0.5);
  const ws = !narrow && chance(0.3);
  let hn = 0;
  const handlers: string[] = [];
  /** a value expression over the row (and sometimes the index, the outer `sel`, `$el`) */
  const val = (kind: 'str' | 'bool' | 'num', noEl = false) => {
    const base = kind === 'bool' ? pick(['r.on', '!r.on', 'r.n > 2', `r.id === sel`, `r.k == 'x'`]) : kind === 'num' ? pick(['r.n', 'r.id', 'r.n * 2']) : pick(['r.t', `r.t + r.n`, `'#' + r.id`, 'r.k + r.t', 'String(r.on)']);
    if (kind === 'str' && useIndex && chance(0.3)) return `${base} + ':' + i`;
    // (`$el`: not in a `<template data-sn-text>`, which has no element, SN213)
    if (!narrow && !noEl && kind === 'str' && chance(0.08)) return `${base} + $el.localName`;
    return base;
  };
  // (containers the parser nests as written; `p`, `a`, `button`, `input` only as leaves: a `<p>` ends at a block, an `<a>`
  // in an `<a>` and a `<button>` in a `<button>` are moved by the parser)
  const BOXES = ['div', 'span', 'b', 'i', 'em', 'section', 'strong', 'article'], LEAVES = ['p', 'a', 'button', 'input'];
  const node = (depth: number): string => {
    let leaf = depth >= 3 || chance(0.35);
    const tag = depth === 0 ? pick(['li', 'div', 'article']) : leaf ? pick([...BOXES, ...(narrow ? LEAVES.slice(0, 3) : LEAVES)]) : pick(BOXES);
    if (LEAVES.includes(tag)) leaf = true;
    const attrs: string[] = [];
    // value bindings: the entries of each attribute, merged (an attribute is written once)
    const attr: string[] = [], cls: string[] = [], sty: string[] = [];
    const nb = narrow ? int(2) : int(4);
    const used = new Set<string>();
    if (tag === 'input' && chance(0.7)) { used.add('form'); attr.push(pick([`value: ${val('str')}`, `checked: ${val('bool')}`])); }
    for (let x = 0; x < nb; x++) {
      const kind = narrow ? pick(['text', 'class'] as const) : pick(tag === 'input' ? ['attr', 'class', 'show', 'style', 'form'] : ['text', 'attr', 'class', 'clsx', 'show', 'style', 'styles', 'url'] as const);
      if (used.has(kind) || (kind === 'text' && !leaf)) continue;
      used.add(kind);
      if (kind === 'text') attrs.push(`data-sn-text="${val('str')}"`);
      else if (kind === 'attr') attr.push(`title: ${val('str')}`, `'data-b': ${pick([val('bool'), `${val('bool')} ? 'y' : null`, `${val('bool')} && 'z'`])}`);
      else if (kind === 'url') attr.push(tag === 'a' || chance(0.5) ? `href: ${pick(['r.u', `'/r/' + r.id`])}` : `'data-u': r.u`);
      else if (kind === 'form') attr.push(pick([`value: ${val('str')}`, `checked: ${val('bool')}`]));
      else if (kind === 'class') cls.push(`on: ${val('bool')}`);
      else if (kind === 'clsx') cls.push(`['c-' + r.k]: ${val('bool')}`, `fixed: ${val('bool')}`);
      else if (kind === 'show') attrs.push(`data-sn-show="${val('bool')}"`);
      else if (kind === 'style') sty.push(`width: ${val('num')} + 'px'`);
      else if (kind === 'styles') sty.push(`color: r.on ? 'red' : 'blue'`, `'--n': ${val('num')}`);
      if (narrow) break;
    }
    if (attr.some((a) => a.startsWith('checked'))) attrs.push('type="checkbox"');
    if (attr.length) attrs.push(`data-sn-attr="{${attr.join(', ')}}"`);
    if (cls.length) attrs.push(`data-sn-class="{${cls.join(', ')}}"`);
    if (sty.length) attrs.push(`data-sn-style="{${sty.join(', ')}}"`);
    if (!narrow && chance(0.15)) attrs.push(`class="${pick(['s1', 's2 on'])}"`);
    // handlers
    const nh = chance(0.55) ? 1 + int(2) : 0;
    for (let x = 0; x < nh; x++) {
      const h = `h${++hn}`;
      handlers.push(h);
      const what = narrow ? pick(['click', 'click', 'ping'] as const) : pick(['click', 'click', 'keydown', 'keydown-enter', 'keydown-escape', 'ping', 'input'] as const);
      const body = `rec('${h}', r.id${useIndex ? ', i' : ''}, $el, $event.type)${what === 'click' && chance(0.2) ? '; sel = r.id' : ''}${what === 'ping' ? "; $event.detail == 'stop' && $event.preventDefault()" : ''}${what.startsWith('keydown') && chance(0.3) ? '; $event.preventDefault()' : ''}`;
      if (attrs.some((a) => a.startsWith(`data-sn-on-${what}=`))) continue;
      attrs.push(`data-sn-on-${what}="${body}"`);
      if (what === 'input' && chance(0.6)) attrs.push(`data-sn-debounce-input="${pick([30, 50])}"`);
    }
    const open = `<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}>`;
    if (tag === 'input') return open;
    const kids: string[] = [];
    if (!leaf || !used.has('text')) {
      const n = leaf ? int(2) : 1 + int(3);
      for (let x = 0; x < n; x++) {
        const r = R();
        if (!leaf && r < 0.55) kids.push(node(depth + 1));
        else if (r < 0.75) kids.push(pick(['x', 'lbl ', ' y ']));
        else if (r < 0.88 && !narrow) kids.push(`<template data-sn-text="${val('str', true)}"></template>`);
        else kids.push(node(Math.max(depth + 1, 3)));
        if (ws && chance(0.4)) kids.push('\n  ');
      }
    }
    return `${open}${kids.join('')}</${tag}>`;
  };
  const roots = narrow || chance(0.75) ? 1 : 2 + int(2);
  const content = Array.from({ length: roots }, () => node(0)).join(ws ? '\n    ' : '');
  const pad = ws ? '\n    ' : '';
  const keyAttr = keyMode === 'field' ? ' data-sn-key="r.id"' : keyMode === 'function' ? ' data-sn-key="kf(r)"' : '';
  const loop = useIndex ? '(r, i) in rows' : 'r in rows';

  // the operations, each a button (the handlers the compiler marks as a page's would)
  const ops: Record<string, string> = {};
  const op = (expr: string) => { const id = `op${Object.keys(ops).length}`; ops[id] = expr; return id; };
  const steps: Array<{ name: string; kind: string; arg?: unknown }> = [];
  const nsteps = 8 + int(10);
  for (let x = 0; x < nsteps; x++) {
    const r = R();
    if (r < 0.4) {
      const e = pick([
        () => `rows.push(${lit(item())})`,
        () => `rows.unshift(${lit(item())})`,
        () => `rows.splice(${int(3)}, 0, ${lit(item())}, ${lit(item())})`,
        () => `rows.splice(${int(4)}, 1)`,
        () => 'rows.length > 2 && rows.splice(1, 1, rows.splice(rows.length - 1, 1, rows[1])[0])',
        () => 'rows.reverse()',
        () => 'rows.sort((a, b) => a.t < b.t ? -1 : a.t > b.t ? 1 : a.id - b.id)',
        () => `rows = [${items(int(5)).map(lit).join(', ')}]`,
        () => 'rows = []',
        () => `rows.length && (rows[0] = {id: rows[0].id, t: 'same', n: 9, on: !rows[0].on, k: 'y', u: '/same'})`,
        () => `rows.length && (rows[${int(4)} % rows.length].${pick(['t', 'k', 'u'])} = '${pick(['q', 'w', 'javascript:x'])}')`,
        () => `rows.length && (rows[${int(4)} % rows.length].${pick(['n = 7', 'on = !rows[0].on'])})`,
        () => 'rows.forEach((x) => x.n++)',
        () => `sel = ${1 + int(ids + 1)}`,
        () => `rows.push(${lit({ ...item(), id: 1 })})`, // (a duplicate id: a duplicate key where rows are keyed by id)
      ])();
      steps.push({ name: `op ${e}`, kind: 'op', arg: op(e) });
    } else if (r < 0.65) steps.push({ name: 'click', kind: 'click', arg: R() });
    else if (r < 0.72) steps.push({ name: 'key', kind: 'key', arg: [R(), pick(['Enter', 'Escape', 'a'])] });
    else if (r < 0.84) steps.push({ name: 'ping', kind: 'ping', arg: [R(), pick(['go', 'go', 'stop'])] });
    else if (r < 0.9) steps.push({ name: 'input', kind: 'input', arg: [R(), 20 + int(60)] });
    // what a translation extension does to a text node of the rows: replaced, split, wrapped in <font>
    else steps.push({ name: 'text edited from outside', kind: 'extern', arg: [R(), pick(['replace', 'split', 'wrap'])] });
  }
  const html = `<div data-sn-state="{ rows: [${items(1 + int(4)).map(lit).join(', ')}], sel: 0 }"><ul><template data-sn-for="${loop}"${keyAttr}>${pad}${content}${pad}</template></ul>`
    + Object.entries(ops).map(([id, e]) => `<button id="${id}" data-sn-on-click="${e.replace(/"/g, '&quot;')}">o</button>`).join('') + '</div>';
  return { html, steps, narrow };
}

/** the steps as the harness runs them */
const run = (steps: ReturnType<typeof page>['steps']): Step[] => steps.map((s) => ({
  name: s.name,
  run: async (c: Ctx) => {
    const at = (f: number) => { const els = c.$$('ul *'); return els.length ? els[Math.floor(f * els.length)]! : null; };
    if (s.kind === 'op') { click(c.$('#' + s.arg)); await c.flush(); return; }
    if (s.kind === 'click') { const e = at(s.arg as number); if (e) click(e); await c.flush(); return; }
    const [f, x] = s.arg as [number, string | number];
    if (s.kind === 'extern') {
      const w = document.createTreeWalker(c.$('ul'), NodeFilter.SHOW_TEXT), ts: Text[] = [];
      while (w.nextNode()) ts.push(w.currentNode as Text);
      const t = ts[Math.floor(f * ts.length)];
      if (!t) return;
      if (x === 'replace') t.replaceWith(document.createTextNode('[tr]' + t.data));
      else if (x === 'split') t.splitText(Math.min(1, t.data.length));
      else { const font = document.createElement('font'); t.replaceWith(font); font.append(t); }
      return;
    }
    const e = at(f);
    if (!e) return;
    if (s.kind === 'key') key(e, x as string);
    else if (s.kind === 'ping') e.dispatchEvent(new CustomEvent('ping', { bubbles: true, cancelable: true, detail: x }));
    else { e.dispatchEvent(new Event('input', { bubbles: true })); await c.advance(x as number); }
    await c.flush();
  },
}));

// (1..150, and a seed a longer run found on the spike tree: 1066, a split text node, FINDINGS.md F3; 68 and 131 are
// in 1..150, F1)
const FIXED = [...Array.from({ length: 150 }, (_, i) => i + 1), 1066];
const seeds = process.env.SN_ROWGEN_SEEDS ? process.env.SN_ROWGEN_SEEDS.split(',').map(Number)
  : process.env.SN_ROWGEN_FUZZ ? Array.from({ length: +process.env.SN_ROWGEN_FUZZ }, (_, i) => +(process.env.SN_ROWGEN_FUZZ_FROM ?? 1000) + i) : FIXED;

test.each(seeds)('random simple rows, seed %i', async (seed) => {
  const p = page(seed);
  try {
    await compare(`fuzz ${seed}`, { html: p.html, options: { helpers: { kf: (r: { id: number }) => 'k' + r.id } }, steps: run(p.steps) });
  } catch (e) {
    if (e instanceof Error) e.message = `seed ${seed} (replay: SN_ROWGEN_SEEDS=${seed})\npage:\n${p.html}\nsteps:\n${p.steps.map((s, i) => `  ${i + 1}. ${s.kind} ${JSON.stringify(s.arg)}  ${s.kind === 'op' ? s.name : ''}`).join('\n')}\n\n${e.message}`;
    throw e;
  }
});

test('the random pages compile and use every binding kind (the generator of this test is not dead)', () => {
  const all = FIXED.map((s) => page(s).html).join('\n');
  for (const k of ['data-sn-text=', 'data-sn-attr="{title', 'href:', 'value:', 'checked:', 'data-sn-class="{on', "['c-' + r.k]", 'data-sn-show=', 'data-sn-style="{width', "'--n'", '<template data-sn-text', '$el.localName', 'data-sn-on-click', 'data-sn-on-keydown-enter', 'data-sn-on-keydown-escape', 'data-sn-on-ping', 'data-sn-debounce-input', 'data-sn-key="r.id"', 'data-sn-key="kf(r)"', '(r, i) in rows']) {
    expect(all, k).toContain(k);
  }
});
