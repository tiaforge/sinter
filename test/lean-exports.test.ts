// An app's own modules import the package (`@tiaforge-ui/sinter`); a lean build resolves that to the lean runtime
// (src/lean/vite.ts), so the runtime has every value the package exports.
import { expect, test } from 'vitest';
import * as pkg from '../src/index.js';
import * as rt from '../src/lean/rt.js';

test('the lean runtime exports what the package does', () => {
  expect(Object.keys(pkg).filter((k) => !(k in rt))).toEqual([]);
});
