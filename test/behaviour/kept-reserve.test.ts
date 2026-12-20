// The space a list in a kept element holds while its rows load (docs/first-paint.md#reserved-space), across a
// swap (docs/proposals/swap-navigation.md §3): its placeholder is numbered in the kept element's range, so the
// next page's code finds it in the element the swap keeps. (A swap while the kept list loads ran main's mount and
// swap-run.ts `handOver`; on the next back end a kept element's rows are handed over by rt/swap.ts, in Chromium:
// test/vite/swap-kept-nodes.test.ts.)
import { expect, test } from 'vitest';
import { compileParts } from '../../src/compiler/index.js';

const CSS = 'ul { margin: 0; padding: 0 } li { height: 20px }';
const KEPT = '<aside data-sn-permanent="side"><ul><template data-sn-for="p in people"><li data-sn-text="p.name"></li></template></ul></aside>';
const RES = '<sn-resource name="people" src="/api/people" select="people" key="id" paginate="{ numbered: true, size: 3 }"></sn-resource>';
const source = (before: string) => `<html><head></head><body>${RES}${before}${KEPT}</body></html>`;
const compiled = (before: string, file = '/p/x.html') => compileParts(source(before), {
  file, root: '/p', dev: false, swap: true, readFile: () => '', helpers: { module: null, names: [], namespaces: {} },
  styles: [{ file: 'test.css', css: CSS }], paintCss: 'paint.css',
});
const page = (before: string, file?: string) => {
  const parts = compiled(before, file);
  return { html: /<body>([\s\S]*)<\/body>/i.exec(parts.html)![1]!, paint: parts.paint };
};

test('the placeholder in a kept element: the same id and class on every page that keeps it, in the element\'s range', () => {
  const a = page('', '/p/a.html'), b = page('<p data-sn-state="{ n: 1 }"><b data-sn-text="n"></b><i data-sn-text="n + 1"></i></p>', '/p/b.html');
  const ph = (h: string) => { const d = document.createElement('div'); d.innerHTML = h; return d.querySelector('.sn-reserve')!; };
  expect(ph(a.html).getAttribute('data-sn')).toBe(ph(b.html).getAttribute('data-sn'));
  expect(Number(ph(a.html).getAttribute('data-sn'))).toBeGreaterThanOrEqual(1_000_000);
  expect(ph(a.html).className).toBe(ph(b.html).className);
  expect(b.paint).toContain(`.${ph(a.html).className.split(' ')[1]}:not(#_)`);
});
