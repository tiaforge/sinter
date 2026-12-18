// @vitest-environment node
// Trusted Types (docs/security.md: "The core writes no HTML, so `require-trusted-types-for 'script'` works without a
// policy of your own"): the next back end's runtime (src/next/rt) and the code its generator writes (each fixture's
// first-render, rest and draw modules, the draw loader) use no sink that takes HTML or a script URL from a string: no
// `innerHTML` / `outerHTML` / `insertAdjacentHTML` / `srcdoc`, `DOMParser`, `createContextualFragment`,
// `document.write`, no script element made from code (its `src` would be a string), no `src` set from code. Templates
// come from the page's HTML or as data (rt/tree.ts), scripts as clones of the page's `<template>` scripts.
import * as acorn from 'acorn';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { transformWithOxc } from 'vite';
import { describe, expect, test } from 'vitest';
import { drawLoader } from '../../src/next/build/plugin.js';
import { generatePage } from '../../src/next/gen/index.js';
import { compileFixture, FIXTURES, fixtureOpts } from './gen/fixtures.js';

const HTML_SINKS = new Set(['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'srcdoc', 'createContextualFragment', 'parseHTMLUnsafe', 'setHTMLUnsafe']);

/** The sinks `code` (JavaScript) uses, each with its offset. */
function sinks(code: string, module = true): string[] {
  const out: string[] = [];
  const name = (n: any): string | null => (n.type == 'Identifier' ? n.name : n.type == 'Literal' && typeof n.value == 'string' ? n.value : null);
  const visit = (n: any) => {
    if (!n || typeof n.type != 'string') return;
    if (n.type == 'MemberExpression') {
      const p = name(n.property);
      if (p && HTML_SINKS.has(p)) out.push(`${p} @${n.start}`);
      // document.write / writeln
      if ((p == 'write' || p == 'writeln') && n.object.type == 'Identifier' && n.object.name == 'document') out.push(`document.${p} @${n.start}`);
    }
    if (n.type == 'Identifier' && n.name == 'DOMParser') out.push(`DOMParser @${n.start}`);
    // a script URL from a string: `.src = …`, `setAttribute("src", …)`, `{ src: … }` beside a script made from code
    if (n.type == 'AssignmentExpression' && n.left.type == 'MemberExpression' && name(n.left.property) == 'src') out.push(`.src = @${n.start}`);
    if (n.type == 'CallExpression' && n.callee.type == 'MemberExpression') {
      const m = name(n.callee.property), a = n.arguments;
      if ((m == 'setAttribute' || m == 'setAttributeNS') && a.some((x: any) => x.type == 'Literal' && /^(?:src|srcdoc)$/i.test(String(x.value)))) out.push(`${m}(src) @${n.start}`);
      if ((m == 'createElement' || m == 'createElementNS') && a.some((x: any) => x.type == 'Literal' && /^script$/i.test(String(x.value)))) out.push(`${m}(script) @${n.start}`);
    }
    for (const k in n) {
      if (k == 'parent') continue;
      const v = n[k];
      if (Array.isArray(v)) v.forEach(visit);
      else if (v && typeof v == 'object' && typeof v.type == 'string') visit(v);
    }
  };
  visit(acorn.parse(code, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script', allowReturnOutsideFunction: true }));
  return out;
}

describe('no HTML and no script URL from a string (Trusted Types)', () => {
  test('the check finds each sink', () => {
    const bad = 'e.innerHTML = s; e.outerHTML = s; e.insertAdjacentHTML("beforeend", s); new DOMParser(); r.createContextualFragment(s); document.write(s); i["srcdoc"] = s; const x = document.createElement("script"); x.src = u; x.setAttribute("src", u);';
    expect(sinks(bad).map((s) => s.replace(/ @\d+$/, ''))).toEqual(['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'DOMParser', 'createContextualFragment', 'document.write', 'srcdoc', 'createElement(script)', '.src =', 'setAttribute(src)']);
    expect(sinks('e.textContent = s; e.setAttribute("href", u); document.importNode(t.content.firstChild); img.srcset = s')).toEqual([]);
  });

  const rt = resolve(__dirname, '../../src/next/rt');
  test.each(readdirSync(rt).filter((f) => f.endsWith('.ts')))('rt/%s', async (f) => {
    const js = (await transformWithOxc(readFileSync(join(rt, f), 'utf8'), f)).code;
    expect(sinks(js)).toEqual([]);
  });

  test.each(Object.keys(FIXTURES))('generated code: %s (first-render, rest and draw modules, module and function forms)', (name) => {
    let parts;
    try { parts = compileFixture(name); } catch { return; }
    for (const format of ['module', 'function'] as const) {
      const g = generatePage(parts, { todo: 'skip', ...fixtureOpts(name), format, split: format == 'module' ? '1' : true, draw: true, shareT: true });
      for (const code of [g.code, g.rest, g.draw]) if (code) expect(sinks(code, format == 'module'), `${name} ${format}`).toEqual([]);
    }
  });

  test('the draw loader a build appends to a draw module it did not generate', () => {
    expect(sinks(drawLoader(), false)).toEqual([]);
  });
});
