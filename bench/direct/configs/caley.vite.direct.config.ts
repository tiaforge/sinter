// Caley with the direct back end, written into caley/frontend by tools/caley/install-config.sh (which fills in
// the paths to bench/direct and its .work folder). Build: ./node_modules/.bin/vite build -c vite.direct.config.ts --outDir <dist>
import base from './vite.config.ts';
import sinter from '@tiaforge-ui/sinter/vite';
import direct from '__DIRECT__/plugin.mjs';
import dumpraw from '__DIRECT__/dumpraw.mjs';
import { apis } from './apis.ts';
// page modules before rewriting (dumpraw) and after (direct), for usage.mjs and irsum.mjs
const D = '__WORK__/caleydump';
// Caley's config, with sinter's early scripts off (the direct runtime renders from scratch) and the direct back end after it
const plugins = base.plugins.flat().filter((p: any) => !String(p?.name ?? '').startsWith('sinter'));
export default {
  ...base,
  plugins: [
    sinter({
      typecheck: false, strict: false, embed: true, localePrefix: true, swap: true, compileHints: true,
      lazy: ['openpgp', '@tiavision/sinter-mail'], fonts: { preload: ['Figtree Variable'] },
      libraries: ['@tiavision/sinter-mail', '@tiavision/sinter-alloy'], apis: apis('openapi.json'),
    }),
    ...plugins, dumpraw(D), direct({ dump: D }),
  ],
};
