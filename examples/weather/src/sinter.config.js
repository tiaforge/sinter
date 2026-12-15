// Mock mode: with ?mock=true, or in a headless test browser (unless ?mock=false), the open-meteo requests are
// answered here from the shared mock data, as every app of the benchmark does
import { configure } from '@tiaforge-ui/sinter';

const params = new URLSearchParams(location.search);
const headless = /HeadlessChrome|Playwright/.test(navigator.userAgent);
const mock = params.get('mock') !== 'false' && (params.get('mock') === 'true' || headless);

const CITIES = /** @type {Record<string, { name: string; country: string; latitude: number; longitude: number }>} */ ({
  London: { name: 'London', country: 'United Kingdom', latitude: 51.5074, longitude: -0.1278 },
  Tokyo: { name: 'Tokyo', country: 'Japan', latitude: 35.6762, longitude: 139.6503 },
  Paris: { name: 'Paris', country: 'France', latitude: 48.8566, longitude: 2.3522 },
  'São Paulo': { name: 'São Paulo', country: 'Brazil', latitude: -23.5505, longitude: -46.6333 },
  'New York': { name: 'New York', country: 'United States', latitude: 40.7128, longitude: -74.006 }
});

/** @param {unknown} body */
const json = (body) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

/** @type {import('@tiaforge-ui/sinter').Middleware} */
const mocks = (request, next) => {
  if (!mock) {
    return next(request);
  }
  const url = new URL(request.url);
  if (url.hostname === 'geocoding-api.open-meteo.com') {
    const name = url.searchParams.get('name') ?? '';
    return Promise.resolve(json({ results: /Invalid|123/.test(name) ? [] : [CITIES[name] ?? CITIES.London] }));
  }
  if (url.hostname === 'api.open-meteo.com') {
    return fetch(new URL('mocks/weather-data.json', location.href));
  }
  return next(request);
};

configure({ request: [mocks] });
