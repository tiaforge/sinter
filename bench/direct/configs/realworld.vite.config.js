// examples/realworld with the direct back end, written by WITH_DIRECT=1 tools/realworld/make-copy.sh (which fills in the
// path to bench/direct): the app's own config (vite.config.base.js), with direct() after sinter's plugin
import base from './vite.config.base.js';
import direct from '__DIRECT__/plugin.mjs';

export default { ...base, plugins: [...base.plugins, direct()] };
