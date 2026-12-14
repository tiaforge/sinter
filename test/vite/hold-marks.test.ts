// @vitest-environment node
// The early hold of clicks where the markup has a click handler (generate.ts `eclick`, hold.ts): in a built page
// (head: 'async'), where an element of the markup is marked `data-sn-click`, some script of the page (the hold script,
// the page's) holds clicks for it (its selector has `data-sn-click`); in components, actions, a closed dialog, in a root
// if or for; with none, the hold script holds none.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-hold-marks-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const form = `<form id="f" data-sn-on-submit="$event.preventDefault(); n++"><button>Go</button></form>`;
const wrap = (body: string, bodyAttr = '') => `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body${bodyAttr}>
<div data-sn-state="{ n: 0, on: true, who: 'me' }"><sn-resource name="tasks" src="/api/tasks?of={who}" type="any"></sn-resource><p id="t" data-sn-text="tasks ? tasks.length : '-'"></p><p id="n" data-sn-text="'n ' + n"></p>${form}${body}</div></body></html>`;

const cases: [string, string, string?, Record<string, string>?][] = [
  ['a component whose root has a click handler', `<x-btn data-sn-with="{ }"></x-btn>`, '', { 'src/components/x-btn.html': `<template data-sn-props="{ }"><button data-sn-state="{ c: 0 }" data-sn-on-click="c++" data-sn-text="c"></button></template>` }],
  ['a component with an inner click handler', `<x-btn2 data-sn-with="{ }"></x-btn2>`, '', { 'src/components/x-btn2.html': `<template data-sn-props="{ }"><div data-sn-state="{ c: 0 }"><button data-sn-on-click="c++" data-sn-text="c"></button></div></template>` }],
  ['an action trigger', `<button data-sn-post="/api/x">post</button>`],
  ['a click in a closed dialog', `<button commandfor="d" command="show-modal">open</button><dialog id="d"><button data-sn-on-click="n++">in</button></dialog>`],
  ['a click in a root if', `<template data-sn-if="on"><button data-sn-on-click="n++">b</button></template>`],
  ['a click in a root for', `<template data-sn-for="x in [1]"><button data-sn-on-click="n++">b</button></template>`],
  ['none', `<button>plain</button>`],
];
for (const [name, body, bodyAttr, files] of cases) {
  test(`eclick: ${name}: a marked element's click is held`, async () => {
    const at = mkdtempSync(join(root, 'p-')), out = join(at, 'dist');
    writeFileSync(join(at, 'index.html'), wrap(body, bodyAttr));
    for (const [f, s] of Object.entries(files ?? {})) { mkdirSync(join(at, f, '..'), { recursive: true }); writeFileSync(join(at, f), s); }
    let err: unknown = null;
    try { await build({ root: at, logLevel: 'silent', plugins: [sinter({ head: 'async' })], resolve: { alias }, build: { outDir: out, emptyOutDir: true } }); } catch (e) { err = e; }
    if (err) throw err;
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    const js = readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.js'));
    const hold = js.find((f) => f.startsWith('sn-hold-c-'));
    const holdSrc = js.map((f) => readFileSync(join(out, 'assets', f), 'utf8')).join('\n');
    const marked = /data-sn-click/.test(html);
    if (marked) expect(holdSrc).toContain('data-sn-click');
    else expect(hold ? readFileSync(join(out, 'assets', hold), 'utf8') : '').not.toContain('data-sn-click');
  }, 60_000);
}
