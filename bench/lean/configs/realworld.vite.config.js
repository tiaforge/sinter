// examples/realworld with the lean back end: platform navigation (no swap, no data prefetch), no separate early
// script (the page's own code renders as the parser goes), lean() after sinter's plugin
import base from './vite.config.base.js';
import lean from '__LEAN__/plugin.mjs';

export default { ...base, plugins: [...base.plugins, lean({ head: process.env.LEAN_HEAD || 'block' })] };
