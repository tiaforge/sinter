// The IR's version (`v`, src/ir.ts): there is one, the one this package's compiler writes. The runtime mounts that
// version and refuses any other (docs/spec.md, "Stability"); it reads no older one.
import { afterEach, expect, test } from 'vitest';
import { compileParts } from '../src/compiler/index.js';
import { compactIR, validateIR, type IR } from '../src/ir.js';
import { instance, mount } from '../src/runtime/app.js';
import { defaultEnv } from '../src/runtime/env.js';

afterEach(() => { try { instance(document).destroy(); } catch { /* none */ } });

const source = '<html><head></head><body data-sn-state="{ n: 1 }"><b data-sn-text="n"></b></body></html>';
const page = () => {
  const parts = compileParts(source, { file: '/p/x.html', root: '/p', dev: false, readFile: () => '', helpers: { module: null, names: [], namespaces: {} } });
  expect(parts.diagnostics.filter((d) => d.severity == 'error')).toEqual([]);
  const fns = new Function(`return [${parts.fns.join(',')}]`)();
  return { parts, html: /<body[^>]*>[\s\S]*<\/body>/i.exec(parts.html)![0], ir: compactIR(parts.ir), fns };
};
const env = { ...defaultEnv, href: () => 'http://localhost/' };
const versioned = (ir: IR, v: number | undefined) => ({ ...ir, v }) as unknown as IR;

test('the compiler writes version 2, in its own IR and in the page module\'s, and the runtime mounts it', () => {
  const p = page();
  expect([p.parts.ir.v, p.ir.v]).toEqual([2, 2]);
  expect(validateIR(p.parts.ir, p.fns.length)).toEqual([]);
  document.documentElement.innerHTML = `<head></head>${p.html}`;
  mount(document, { ir: p.ir, fns: p.fns, env });
  expect(document.querySelector('b')!.textContent).toBe('1');
});

test.each([1, 3, undefined])('the runtime refuses version %s: nothing is mounted', (v) => {
  const p = page();
  document.documentElement.innerHTML = `<head></head>${p.html}`;
  expect(() => mount(document, { ir: versioned(p.ir, v), fns: p.fns, env })).toThrow('sinter: unsupported IR');
  expect(() => instance(document)).toThrow();
});

test.each([1, 3, undefined])('the structural check reports version %s, and nothing else of it', (v) => {
  const p = page();
  expect(validateIR(versioned(p.parts.ir, v), p.fns.length)).toEqual(['v must be 2']);
});
