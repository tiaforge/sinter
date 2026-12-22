import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import sinter from '@tiaforge-ui/sinter/vite';

const pages = ['index', 'mail'], { MODE = 'static' } = process.env;

export default defineConfig({
  appType: 'mpa',
  // run.mjs builds each: page loads or swaps, static files or a server that fills the page's data
  plugins: [sinter({ swap: MODE.includes('swap'), embed: MODE.includes('server') })],
  build: { outDir: `dist/${MODE}`, rollupOptions: { input: Object.fromEntries(pages.map((p) => [p, resolve(import.meta.dirname, `${p}.html`)])) } },
});
