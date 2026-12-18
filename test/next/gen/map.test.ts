// A generated module's source map (gen/map.ts): each compiled function found by its text maps to where it was written.
import { expect, test } from 'vitest';
import { pageMap } from '../../../src/next/gen/map.js';

const F = '($) => ($.$s0.out)';

test('a function maps where it is in the module to its place in the HTML, an inlined part to its own, then back', () => {
  const code = `import x from "y";\n  txt(root(2), ${F}, [7]);\n`;
  const html = '<p>\n\n    <b data-sn-text="out"></b></p>\n';
  const m = pageMap(code, [F, 'short'], { fns: [{ file: '/app/index.html', line: 3, col: 5, parts: [{ at: 8, len: 9, file: '/app/index.html', line: 3, col: 21 }] }, { file: '/app/index.html', line: 1, col: 1 }], content: { '/app/index.html': html } })!;
  expect(m.sources).toEqual(['/app/index.html']);
  expect(m.sourcesContent).toEqual([html]);
  // line 2: the function at column 15 -> 3:5; its part at +8 -> 3:21; back to 3:5 at +17 (0-based in the map)
  expect(m.mappings).toBe(';eAEI,QAAgB,SAAhB');
  // ('short' is not looked for: too short to tell apart)
  expect(pageMap('short()', ['short'], { fns: [{ file: 'a', line: 1, col: 1 }], content: {} })).toBeNull();
});

test('with the module\'s own id, the rest of its code maps to its own place: each line\'s start, and where a function ends', () => {
  const code = `a();\n  txt(root(2), ${F}, [7]);\n`;
  const m = pageMap(code, [F], { fns: [{ file: '/app/index.html', line: 3, col: 5 }], content: { '/app/index.html': 'h' } }, '/app/sinter-page.html.js')!;
  expect(m.sources).toEqual(['/app/index.html', '/app/sinter-page.html.js']);
  expect(m.sourcesContent).toEqual(['h', code]);
  // 1:0 -> own 1:0; 2:0 -> own 2:0; 2:15 -> html 3:5; 2:33 -> own 2:33
  expect(m.mappings).toBe('ACAA;AACA,eDCI,kBCD6B');
});
