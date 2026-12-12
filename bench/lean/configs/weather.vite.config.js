// examples/weather as the benchmark builds it: the page's script `async` (LEAN_HEAD=block for the other). Run from
// examples/weather: vite build -c ../../bench/lean/configs/weather.vite.config.js
import base from '../../../examples/weather/vite.config.js';
import sinter from '@tiaforge-ui/sinter/vite';

export default { ...base, plugins: sinter({ origins: ['https://api.open-meteo.com', 'https://geocoding-api.open-meteo.com'], head: process.env.LEAN_HEAD || 'async' }) };
