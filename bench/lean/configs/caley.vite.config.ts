// Caley with the lean back end, written into caley/frontend as vite.lean.config.ts by bench/lean/tools/caley-config.sh
// (which fills in the path to bench/lean). Build: ./node_modules/.bin/vite build -c vite.lean.config.ts --outDir <dist>
// Caley's own options, with no separate early script (the page's code renders as the parser goes), no data prefetch
// (platform navigation, lean-direct.md §8b), swaps on (the server-event stream lives across navigations), and lean()
// after sinter's plugin. The page's scripts load `async`: Caley's pages settle sooner that way than with the scripts
// holding the parser (lean-direct.md §8c); LEAN_HEAD=block for the other.
import base from './vite.config.ts';
import sinter from '@tiaforge-ui/sinter/vite';
import lean from '__LEAN__/plugin.mjs';
import { apis } from './apis.ts';

const plugins = base.plugins.flat().filter((p: any) => !String(p?.name ?? '').startsWith('sinter'));
export default {
  ...base,
  plugins: [
    sinter({
      typecheck: false, strict: false, embed: true, localePrefix: true, swap: true, prefetch: false, compileHints: true,
      firstPaint: false, lean: true,
      lazy: ['openpgp', '@tiavision/sinter-mail'], fonts: { preload: ['Figtree Variable'] },
      libraries: ['@tiavision/sinter-mail', '@tiavision/sinter-alloy'], apis: apis('openapi.json'),
    }),
    ...plugins, lean({ head: process.env.LEAN_HEAD || 'async' }),
  ],
};
