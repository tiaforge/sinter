// two pages, lean back end, swap on; a.html carries an sn-navigate guard
import { resolve } from 'node:path';
import sinter from '@tiaforge-ui/sinter/vite';
import lean from '../plugin.mjs';

export default {
  build: { rollupOptions: { input: { a: resolve(import.meta.dirname, 'a.html'), b: resolve(import.meta.dirname, 'b.html') } } },
  plugins: [sinter({ swap: true, prefetch: false, firstPaint: false, lean: true, strict: true }), lean({ head: 'block' })],
  resolve: { dedupe: ['@tiaforge-ui/sinter'] },
};
