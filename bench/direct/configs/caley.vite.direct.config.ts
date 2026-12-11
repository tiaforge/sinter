import base from './vite.config.ts';
import sinter from '@tiaforge-ui/sinter/vite';
import direct from '../../direct/plugin.mjs';
import dumpraw from '../../direct/dumpraw.mjs';
import { apis } from './apis.ts';
const D = '/tmp/claude-0/s/685324023975/scratchpad/caleydump';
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
