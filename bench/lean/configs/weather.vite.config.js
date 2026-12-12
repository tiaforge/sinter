// examples/weather with the lean back end: its script `async` (the page builds with firstPaint: false). Run from
// examples/weather: vite build -c ../../bench/lean/configs/weather.vite.config.js
import base from '../../../examples/weather/vite.config.js';
import lean from '../plugin.mjs';

export default { ...base, plugins: [...[base.plugins].flat(), lean({ head: process.env.LEAN_HEAD || 'async', viewTransitions: false, shared: process.env.LEAN_SHARED === '0' ? false : undefined, classic: process.env.LEAN_ESM ? false : undefined })] };
