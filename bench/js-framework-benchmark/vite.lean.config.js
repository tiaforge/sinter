// The same page on the lean back end (src/lean; docs/proposals/redesign-notes/lean-direct.md): `self.mjs dist dist-lean`
import { defineConfig } from 'vite';
import sinter from '@tiaforge-ui/sinter/vite';
import lean from '../lean/plugin.mjs';

export default defineConfig({
  base: './',
  plugins: [sinter({ firstPaint: false, lean: true }), lean({ report: () => {}, keepModules: !!process.env.LEAN_MAP, ...(process.env.LEAN_SHARED == 'none' && { shared: false }) })],
  build: { modulePreload: { polyfill: false } },
});
