// @vitest-environment node
// What the built weather example does beyond what the benchmark's suite asks of it, in Chromium: the behaviours a
// smaller runtime could lose without that suite noticing (lean-direct.md §8z: with all of them dropped it still passes
// its 22 tests). The page as built (`examples/weather`), and a copy whose outer `if` does not close while a load runs,
// so that the forecast list is evaluated again with its rows alive (on the real page every load closes the branch).
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import type { Browser, Page } from 'playwright';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

vi.setConfig({ testTimeout: 60_000 });
const src = resolve(__dirname, '../../src'), app = resolve(__dirname, '../../examples/weather');
// (the bare package name is left to the plugin, which gives the app's modules the lean runtime's `configure`)
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }];
const tmp = mkdtempSync(join(tmpdir(), 'sinter-weather-'));
const mock = JSON.parse(readFileSync(join(app, 'public/mocks/weather-data.json'), 'utf8'));
const types: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.html': 'text/html', '.png': 'image/png', '.ico': 'image/x-icon' };

/** where `?split=` cuts the document: the rest comes 1.5 s later, so what is above it is bound while the parser waits */
const splits: Record<string, (h: string) => number> = {
  // after the loading box: the form and the boxes above can bind; the error box and the `if` are not parsed yet
  loading: (h) => h.indexOf('<p class="error__message"'),
  // right after `</form>`: nothing follows the form anywhere up its chain, so it is not bound yet
  form: (h) => h.indexOf('</form>') + 7,
  // right after the `<input>`: parsed, not bound
  input: (h) => h.indexOf('>', h.indexOf('<input type="text"')) + 1,
};
const serve = (dist: string) => new Promise<{ url: string; server: Server }>((done) => {
  const server = createServer((req, res) => {
    const u = new URL(req.url!, 'http://x');
    if (u.pathname == '/') {
      const h = readFileSync(join(dist, 'index.html'), 'utf8'), at = splits[u.searchParams.get('split') ?? '']?.(h) ?? h.length;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      if (at >= h.length) return void res.end(h);
      res.write(h.slice(0, at));
      setTimeout(() => res.end(h.slice(at)), 1500);
      return;
    }
    const f = join(dist, decodeURIComponent(u.pathname));
    if (!f.startsWith(dist) || !existsSync(f)) { res.writeHead(404); return void res.end(); }
    res.writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' });
    res.end(readFileSync(f));
  });
  server.listen(0, '127.0.0.1', () => done({ url: `http://127.0.0.1:${(server.address() as { port: number }).port}/`, server }));
});

let browser: Browser, real = '', live = '';
const servers: Server[] = [];
beforeAll(async () => {
  if (!chromium) return;
  const make = async (root: string, out: string) => {
    await build({ root, configFile: false, base: './', logLevel: 'silent', plugins: [sinter({ origins: ['https://api.open-meteo.com', 'https://geocoding-api.open-meteo.com'] })], resolve: { alias }, build: { outDir: out, emptyOutDir: true } });
    const s = await serve(out);
    servers.push(s.server);
    return s.url;
  };
  real = await make(app, join(tmp, 'real'));
  const copy = join(tmp, 'live-src');
  cpSync(app, copy, { recursive: true, filter: (f) => !/node_modules|[/\\]dist$/.test(f) });
  const html = readFileSync(join(copy, 'index.html'), 'utf8'), cond = 'data-sn-if="weather && at && !loading && !lost"';
  expect(html).toContain(cond);
  writeFileSync(join(copy, 'index.html'), html.replace(cond, 'data-sn-if="weather && at && !lost"'));
  live = await make(copy, join(tmp, 'live'));
  browser = await chromium.launch();
}, 120_000);
afterAll(async () => {
  await browser?.close();
  for (const s of servers) s.close();
  rmSync(tmp, { recursive: true, force: true });
});

const ITEM = '[data-testid=forecast-item]', INPUT = '[data-testid=search-input]', BUTTON = '[data-testid=search-button]', WHERE = '[data-testid=current-location]';
const open = async (init?: (page: Page) => Promise<unknown>) => {
  const ctx = await browser.newContext({ permissions: [] }), page = await ctx.newPage(), errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() == 'error' && !/Failed to load resource|ERR_/.test(m.text())) errors.push(m.text()); });
  await init?.(page);
  return { ctx, page, errors };
};
const ready = (page: Page) => page.waitForSelector(ITEM, { timeout: 15_000 });
/** each row: its day and `aria-expanded` */
const rows = (page: Page) => page.$$eval(ITEM, (els) => els.map((e) => e.querySelector('.forecast-item__day')!.textContent + '|' + e.getAttribute('aria-expanded')));
const shows = (page: Page, city: string) => page.waitForFunction(([s, c]) => document.querySelector(s!)?.textContent?.includes(c!), [WHERE, city], { timeout: 15_000 });
const stored = (page: Page) => page.evaluate(() => localStorage.getItem('sn:weather-app-location'));
/** the mock data with its days in the order `perm` */
const daily = (perm: number[]) => ({ ...mock, daily: Object.fromEntries(Object.entries(mock.daily as Record<string, unknown[]>).map(([k, v]) => [k, perm.map((i) => v[i])])) });
const json = (body: unknown) => ({ contentType: 'application/json', body: JSON.stringify(body) });

test.skipIf(!chromium)('first render; the searched city is kept in localStorage and read back by the next load', async () => {
  const { ctx, page, errors } = await open();
  await page.goto(real + '?mock=true');
  await ready(page);
  expect(await page.textContent(WHERE)).toBe('London, United Kingdom');
  expect(await rows(page)).toHaveLength(7);
  await page.fill(INPUT, 'Tokyo');
  await page.click(BUTTON);
  await shows(page, 'Tokyo');
  expect(await stored(page)).toBe('{"saved":"Tokyo"}');
  await page.reload();
  await ready(page);
  expect([await page.textContent(WHERE), await page.inputValue(INPUT)]).toEqual(['Tokyo, Japan', 'Tokyo']);
  expect(errors).toEqual([]);
  await ctx.close();
});

test.skipIf(!chromium)('a row opens by Enter, Space and click, not with a modifier and not from a field inside it; focus stays on the row', async () => {
  const { ctx, page, errors } = await open();
  await page.goto(real + '?mock=true');
  await ready(page);
  const open1 = async () => (await rows(page)).map((r) => r.endsWith('|null') ? 0 : 1);
  const items = await page.$$(ITEM);
  await items[2]!.focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('.forecast-item__details');
  expect(await open1()).toEqual([0, 0, 1, 0, 0, 0, 0]);
  expect(await page.$$eval('.forecast-item__details', (e) => e.length)).toBe(1);
  // (a key filter without modifiers does not match a key pressed with one)
  await page.keyboard.press('Shift+Enter');
  await page.waitForTimeout(100);
  expect(await open1()).toEqual([0, 0, 1, 0, 0, 0, 0]);
  await page.keyboard.press(' ');
  await page.waitForFunction(() => !document.querySelector('.forecast-item__details'));
  expect(await open1()).toEqual([0, 0, 0, 0, 0, 0, 0]);
  // a key typed into a field inside the row is the field's
  await page.evaluate((s) => { const i = document.createElement('input'); i.id = 'probe-in'; document.querySelectorAll(s)[1]!.append(i); }, ITEM);
  await page.focus('#probe-in');
  await page.keyboard.press(' ');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  expect(await open1()).toEqual([0, 0, 0, 0, 0, 0, 0]);
  expect(await page.inputValue('#probe-in')).toBe(' ');
  await items[4]!.click();
  await page.waitForSelector('.forecast-item__details');
  expect(await open1()).toEqual([0, 0, 0, 0, 1, 0, 0]);
  expect(await page.evaluate(() => document.activeElement?.className)).toBe('forecast-item active');
  expect(errors).toEqual([]);
  await ctx.close();
});

test.skipIf(!chromium)('the forecast list keeps its rows by key: moved, removed with the focus handed on, doubled, reversed', async () => {
  const { ctx, page, errors } = await open();
  let next: unknown = null;
  await page.route('**/mocks/weather-data.json', (r) => r.fulfill(json(next ?? mock)));
  await page.goto(live + '?mock=true');
  await ready(page);
  const days = (await rows(page)).map((r) => r.split('|')[0]!);
  await page.evaluate((s) => document.querySelectorAll(s).forEach((e, i) => ((e as any).__probe = i)), ITEM);
  // each row's element: the number it had at first, or 'new'
  const ident = () => page.$$eval(ITEM, (els) => els.map((e) => (e as any).__probe ?? 'new'));
  const search = async (city: string) => {
    await page.evaluate(([s, c]) => { const i = document.querySelector<HTMLInputElement>(s!)!; i.value = c!; i.dispatchEvent(new Event('input', { bubbles: true })); i.form!.requestSubmit(); }, [INPUT, city]);
    await shows(page, city);
    await page.waitForTimeout(300);
  };
  const names = async () => (await rows(page)).map((r) => r.split('|')[0]);
  let perm = [0, 1, 5, 2, 3, 4, 6];
  next = daily(perm);
  await search('Paris');
  expect(await names()).toEqual(perm.map((i) => days[i]));
  expect(await ident()).toEqual(perm);
  // the focused row goes: the row now at its place takes the focus
  await (await page.$$(ITEM))[3]!.focus();
  expect(await page.evaluate(() => (document.activeElement as any).__probe)).toBe(2);
  perm = [0, 1, 5, 3, 4, 6];
  next = daily(perm);
  await search('Tokyo');
  expect(await names()).toEqual(perm.map((i) => days[i]));
  expect(await ident()).toEqual(perm);
  expect(await page.evaluate(() => [(document.activeElement as any).__probe, document.activeElement!.className])).toEqual([3, 'forecast-item']);
  // a key twice: the first keeps the row, the second gets a new one
  perm = [0, 0, 1, 1, 2];
  next = daily(perm);
  await search('London');
  expect(await names()).toEqual(perm.map((i) => days[i]));
  expect(await ident()).toEqual([0, 'new', 1, 'new', 'new']);
  perm = [6, 5, 4, 3, 2, 1, 0];
  next = daily(perm);
  await search('New York');
  expect(await names()).toEqual(perm.map((i) => days[i]));
  expect(await ident()).toEqual(['new', 'new', 'new', 'new', 'new', 1, 0]);
  expect(errors).toEqual([]);
  await ctx.close();
});

test.skipIf(!chromium)('on the page as it is, a search renders the forecast again (its branch closes while the load runs)', async () => {
  const { ctx, page, errors } = await open();
  let next: unknown = null;
  await page.route('**/mocks/weather-data.json', (r) => r.fulfill(json(next ?? mock)));
  await page.goto(real + '?mock=true');
  await ready(page);
  const days = (await rows(page)).map((r) => r.split('|')[0]!);
  await page.evaluate((s) => document.querySelectorAll(s).forEach((e, i) => ((e as any).__probe = i)), ITEM);
  const perm = [0, 1, 5, 2, 3, 4, 6];
  next = daily(perm);
  await page.fill(INPUT, 'Paris');
  await page.click(BUTTON);
  await shows(page, 'Paris');
  await ready(page);
  expect((await rows(page)).map((r) => r.split('|')[0])).toEqual(perm.map((i) => days[i]));
  expect(await page.$$eval(ITEM, (els) => els.map((e) => (e as any).__probe ?? 'new'))).toEqual(perm.map(() => 'new'));
  expect(errors).toEqual([]);
  await ctx.close();
});

test.skipIf(!chromium)('a form reset gives the model the field\'s value again', async () => {
  const { ctx, page, errors } = await open();
  await page.goto(real + '?mock=true');
  await ready(page);
  await page.fill(INPUT, 'Paris');
  await page.evaluate(() => document.querySelector('form')!.reset());
  await page.waitForTimeout(200);
  await page.evaluate(() => document.querySelector('form')!.requestSubmit());
  await page.waitForFunction(() => localStorage.getItem('sn:weather-app-location') != null);
  expect(await stored(page)).toBe('{"saved":""}');
  expect(errors).toEqual([]);
  await ctx.close();
});

test.skipIf(!chromium)('resources load again when online again and when shown from the bfcache, once per burst; a newer search aborts the load before it', async () => {
  const { ctx, page, errors } = await open();
  let n = 0, delay = 0;
  await page.route('**/mocks/weather-data.json', async (r) => { n++; const d = delay; if (d) await new Promise((s) => setTimeout(s, d)); await r.fulfill(json(mock)).catch(() => {}); });
  await page.goto(real + '?mock=true');
  await ready(page);
  await page.waitForTimeout(300);
  const count = async (f: () => void) => { const n0 = n; await page.evaluate(f); await page.waitForTimeout(500); await ready(page); return n - n0; };
  expect(await count(() => { dispatchEvent(new Event('online')); })).toBe(1);
  // (a `pageshow` that is not from the bfcache loads nothing)
  expect(await count(() => { dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false })); })).toBe(1);
  expect(await count(() => { dispatchEvent(new Event('online')); dispatchEvent(new Event('online')); })).toBe(1);
  delay = 800;
  await page.evaluate(() => { (window as any).__aborts = 0; const o = AbortController.prototype.abort; AbortController.prototype.abort = function (...a) { (window as any).__aborts++; return o.apply(this, a as []); }; });
  await page.fill(INPUT, 'Paris');
  await page.click(BUTTON);
  await page.waitForTimeout(100);
  await page.fill(INPUT, 'Tokyo');
  await page.click(BUTTON);
  await shows(page, 'Tokyo');
  await page.waitForTimeout(1200);
  expect([await page.textContent(WHERE), await page.evaluate(() => (window as any).__aborts > 0)]).toEqual(['Tokyo, Japan', true]);
  expect((await page.textContent(BUTTON))!.replace(/\s+/g, ' ').trim()).toMatch(/^Get Weather/);
  expect(errors).toEqual([]);
  await ctx.close();
});

const failures: Array<[string, { status: number; contentType: string; body: string }, { s: number; m: string; d: string | null }]> = [
  ['a 500 with a text body', { status: 500, contentType: 'text/plain', body: 'boom' }, { s: 500, m: 'boom', d: 'boom' }],
  ['a 200 that is not JSON', { status: 200, contentType: 'application/json', body: '{x' }, { s: 200, m: 'invalid JSON', d: null }],
  ['a 404 with a JSON message', { status: 404, contentType: 'application/json', body: '{"message":"nope"}' }, { s: 404, m: 'nope', d: 'nope' }],
];
for (const [name, resp, want] of failures) {
  test.skipIf(!chromium)(`a failed load, ${name}: one sn-error from the document with the SinterError, the error box shown`, async () => {
    const { ctx, page, errors } = await open((page) => page.addInitScript(() => {
      (window as any).__ev = [];
      document.addEventListener('sn-error', (e: any) => (window as any).__ev.push({ r: e.detail.resource, n: e.detail.error?.name, s: e.detail.error?.status, m: e.detail.error?.message, d: e.detail.error?.detail ?? null, el: e.detail.element === document }));
    }));
    await page.route('**/mocks/weather-data.json', (r) => r.fulfill(resp));
    await page.goto(real + '?mock=true');
    await page.waitForSelector('[data-testid=error]:not([hidden])', { timeout: 15_000 });
    expect(await page.evaluate(() => (window as any).__ev)).toEqual([{ r: 'weather', n: 'SinterError', el: true, ...want }]);
    expect(await page.textContent('.error__message')).toBe('Unable to fetch weather data. Please try again later.');
    expect([await page.isVisible('[data-testid=error]'), await page.isVisible('[data-testid=loading]'), await page.$$eval(ITEM, (e) => e.length)]).toEqual([true, false, 0]);
    expect(errors.filter((e) => !/SinterError|boom|invalid JSON|nope/.test(e))).toEqual([]);
    await ctx.close();
  });
}

test.skipIf(!chromium)('a place that is not found shows its message and no forecast; the next search recovers', async () => {
  const { ctx, page, errors } = await open();
  await page.goto(real + '?mock=true');
  await ready(page);
  await page.fill(INPUT, 'Invalid');
  await page.click(BUTTON);
  await page.waitForSelector('[data-testid=error]:not([hidden])', { timeout: 15_000 });
  expect([await page.textContent('.error__message'), await page.$$eval('[data-testid=weather-content]', (e) => e.length)]).toEqual(['Unable to find location. Please check the city name and try again.', 0]);
  await page.fill(INPUT, 'Paris');
  await page.click(BUTTON);
  await shows(page, 'Paris');
  await ready(page);
  expect([await page.isVisible('[data-testid=error]'), await page.textContent(WHERE), (await rows(page)).length]).toEqual([false, 'Paris, France', 7]);
  expect(errors).toEqual([]);
  await ctx.close();
});

test.skipIf(!chromium)('without the mock, the requests go through the middleware to the allowed origins', async () => {
  const { ctx, page } = await open((page) => page.addInitScript(() => { (window as any).__ev = []; document.addEventListener('sn-error', (e: any) => (window as any).__ev.push(e.detail.resource)); }));
  const asked: string[] = [];
  await page.route('https://geocoding-api.open-meteo.com/**', (r) => { asked.push(new URL(r.request().url()).searchParams.get('name')!); return r.fulfill({ ...json({ results: [{ name: 'Lima', country: 'Peru', latitude: -12, longitude: -77 }] }), headers: { 'access-control-allow-origin': '*' } }); });
  await page.route('https://api.open-meteo.com/**', (r) => { asked.push(new URL(r.request().url()).searchParams.get('latitude')!); return r.fulfill({ ...json(mock), headers: { 'access-control-allow-origin': '*' } }); });
  await page.goto(real + '?mock=false');
  await page.fill(INPUT, 'Lima');
  await page.click(BUTTON);
  await shows(page, 'Lima');
  expect(await page.textContent(WHERE)).toBe('Lima, Peru');
  expect(asked).toContain('Lima');
  expect(asked).toContain('-12');
  expect(await page.evaluate(() => (window as any).__ev)).toEqual([]);
  await ctx.close();
});

test.skipIf(!chromium)('while the document is still arriving: what is parsed is bound and rendered', async () => {
  const { ctx, page, errors } = await open();
  void page.goto(real + '?mock=true&split=loading').catch(() => {});
  await page.waitForSelector('[data-testid=loading]', { state: 'attached' });
  await page.waitForTimeout(500);
  // the form and the field have their handlers, and the loading box, shown in the markup, is hidden by its binding
  // (the data has come); the forecast's place is not parsed yet
  expect(readFileSync(join(tmp, 'real/index.html'), 'utf8')).toMatch(/<div class="loading" data-testid="loading"(?![^>]*\bhidden\b)[^>]*>/);
  expect(await page.evaluate(([i]) => [document.readyState, !!(document.querySelector('form') as any).$h, !!(document.querySelector(i!) as any).$h, document.querySelector<HTMLElement>('[data-testid=loading]')!.hidden, !!document.querySelector('.forecast-section')], [INPUT]))
    .toEqual(['loading', true, true, true, false]);
  await page.waitForLoadState('load');
  await ready(page);
  expect(await page.textContent(WHERE)).toBe('London, United Kingdom');
  expect(errors).toEqual([]);
  await ctx.close();
});

test.skipIf(!chromium)('a submit before the form is bound is held and runs once it is; the browser does not submit it', async () => {
  const { ctx, page, errors } = await open();
  const navs: string[] = [];
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) navs.push(f.url()); });
  void page.goto(real + '?mock=true&split=form').catch(() => {});
  await page.waitForSelector(BUTTON, { state: 'attached' });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => [document.readyState, !!(document.querySelector('form') as any).$h?.includes('submit')])).toEqual(['loading', false]);
  await page.fill(INPUT, 'Paris');
  await page.click(BUTTON, { noWaitAfter: true });
  await page.waitForLoadState('load');
  await shows(page, 'Paris');
  expect([await page.textContent(WHERE), navs.length, await stored(page)]).toEqual(['Paris, France', 1, '{"saved":"Paris"}']);
  expect(errors).toEqual([]);
  await ctx.close();
});

test.skipIf(!chromium)('a value typed before the field is bound is the model\'s', async () => {
  const { ctx, page, errors } = await open();
  void page.goto(real + '?mock=true&split=input').catch(() => {});
  await page.waitForSelector(INPUT, { state: 'attached' });
  await page.waitForTimeout(300);
  expect(await page.evaluate(([i]) => [document.readyState, !!(document.querySelector(i!) as any).$h], [INPUT])).toEqual(['loading', false]);
  await page.type(INPUT, 'Tokyo');
  await page.waitForLoadState('load');
  await page.waitForTimeout(500);
  expect(await page.inputValue(INPUT)).toBe('Tokyo');
  await page.click(BUTTON);
  await shows(page, 'Tokyo');
  expect(await page.textContent(WHERE)).toBe('Tokyo, Japan');
  expect(errors).toEqual([]);
  await ctx.close();
});
