// two pages, swap on; a.html carries an sn-navigate guard
import { resolve } from 'node:path';
import sinter from '@tiaforge-ui/sinter/vite';

export default {
  build: { rollupOptions: { input: { a: resolve(import.meta.dirname, 'a.html'), b: resolve(import.meta.dirname, 'b.html') } } },
  plugins: [sinter({ swap: true, prefetch: false, strict: true, head: 'block' })],
  resolve: { dedupe: ['@tiaforge-ui/sinter'] },
};
