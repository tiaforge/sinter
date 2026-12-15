// Caley as the benchmark builds it, written into caley/frontend as vite.lean.config.ts by bench/lean/tools/caley-config.sh.
// Build: ./node_modules/.bin/vite build -c vite.lean.config.ts --outDir <dist>
// Caley's own options, with swaps on (the server-event stream lives across navigations) and the page's scripts `async`:
// Caley's pages settle sooner that way than with the scripts holding the parser (lean-direct.md §8c); LEAN_HEAD=block
// for the other.
import base from './vite.config.ts';
import sinter from '@tiaforge-ui/sinter/vite';
import { apis } from './apis.ts';

const plugins = base.plugins.flat().filter((p: any) => !String(p?.name ?? '').startsWith('sinter'));
export default {
  ...base,
  plugins: [
    sinter({
      typecheck: false, strict: false, embed: true, localePrefix: true, swap: true, prefetch: false, compileHints: true,
      head: (process.env.LEAN_HEAD || 'async') as 'async' | 'block',
      lazy: ['openpgp', '@tiavision/sinter-mail'], fonts: { preload: ['Figtree Variable'] },
      libraries: ['@tiavision/sinter-mail', '@tiavision/sinter-alloy'], apis: apis('openapi.json'),
    }),
    ...plugins,
  ],
};
