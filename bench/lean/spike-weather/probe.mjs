// Behaviour probe beyond the 22-test suite: node probe.mjs <dist-dir> [port]
// Serves the dist dir with vite preview (port default 3917, never 3000), drives it with Playwright, prints one line per
// probe. Run it on the baseline and on a checkpoint and diff the outputs.
import { spawn } from 'child_process';
import { createRequire } from 'module';
const require = createRequire('/tmp/claude-0/s/680253571370/scratchpad/spike-b-fb/package.json');
const { chromium } = require('playwright');
const dist = require('path').resolve(process.argv[2]), port = +(process.argv[3] || 3917), base = `http://localhost:${port}/`;
process.env.NO_PROXY = 'localhost,127.0.0.1'; process.env.no_proxy = 'localhost,127.0.0.1';
const srv = spawn('npx', ['vite', 'preview', '--outDir', dist, '--port', String(port), '--strictPort'],
  { cwd: '/tmp/claude-0/s/680253571370/scratchpad/spike-b/examples/weather', stdio: ['ignore', 'pipe', 'pipe'], detached: true });
const kill = () => { try { process.kill(-srv.pid); } catch {} };
process.on('exit', kill);
for (let i = 0; i < 100; i++) { try { await fetch(base); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
const mock = JSON.parse(require('fs').readFileSync(dist + '/mocks/weather-data.json', 'utf8'));
const browser = await chromium.launch({ executablePath: undefined });
const out = [];
const log = (k, v) => { out.push(`${k}: ${JSON.stringify(v)}`); };
const fresh = async () => {
  const ctx = await browser.newContext({ permissions: [] });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() == 'error' && !/Failed to load resource|403|ERR_/.test(m.text()) && errors.push(m.text()));
  return { ctx, page, errors };
};
const rows = (page) => page.$$eval('[data-testid=forecast-item]', (els) => els.map((e) => e.querySelector('.forecast-item__day').textContent + '|' + e.getAttribute('aria-expanded')));
const ready = (page) => page.waitForSelector('[data-testid=forecast-item]', { timeout: 15000 });
const settle = (page, ms = 300) => page.waitForTimeout(ms);
const daily = (perm) => ({ ...mock, daily: Object.fromEntries(Object.entries(mock.daily).map(([k, v]) => [k, perm.map((i) => v[i])])) });

try {
  // 1. first render + persisted state across reload
  {
    const { ctx, page, errors } = await fresh();
    await page.goto(base + '?mock=true'); await ready(page);
    log('initial.location', await page.textContent('[data-testid=current-location]'));
    log('initial.rows', await rows(page));
    await page.fill('[data-testid=search-input]', 'Tokyo'); await page.click('[data-testid=search-button]');
    await page.waitForFunction(() => document.querySelector('[data-testid=current-location]')?.textContent.includes('Tokyo'));
    log('persist.storage', await page.evaluate(() => localStorage.getItem('sn:weather-app-location')));
    await page.reload(); await ready(page); await settle(page);
    log('persist.afterReload', [await page.textContent('[data-testid=current-location]'), await page.inputValue('[data-testid=search-input]')]);
    log('errors1', errors);
    await ctx.close();
  }
  // 2. key filters, modifiers, editable-target guard, click toggle
  {
    const { ctx, page, errors } = await fresh();
    await page.goto(base + '?mock=true'); await ready(page);
    const items = await page.$$('[data-testid=forecast-item]');
    await items[2].focus(); await page.keyboard.press('Enter'); await settle(page, 100);
    log('key.enter', [await rows(page), await page.$$eval('.forecast-item__details', (e) => e.length)]);
    await page.keyboard.press('Shift+Enter'); await settle(page, 100);
    log('key.shiftEnter', await rows(page));
    await page.keyboard.press(' '); await settle(page, 100);
    log('key.space', await rows(page));
    await page.evaluate(() => { const i = document.createElement('input'); i.id = 'probe-in'; document.querySelectorAll('[data-testid=forecast-item]')[1].append(i); });
    await page.focus('#probe-in'); await page.keyboard.press(' '); await page.keyboard.press('Enter'); await settle(page, 100);
    log('key.editableGuard', [await rows(page), await page.inputValue('#probe-in')]);
    await items[4].click(); await settle(page, 100);
    log('click.toggle', await rows(page));
    log('focus.afterToggle', await page.evaluate(() => document.activeElement?.className));
    log('errors2', errors);
    await ctx.close();
  }
  // 3. keyed list: reorder (longest kept run), duplicate keys, removal with focus restoration, row identity
  {
    const { ctx, page, errors } = await fresh();
    let next = null;
    await page.route('**/mocks/weather-data.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(next ?? mock) }));
    await page.goto(base + '?mock=true'); await ready(page);
    await page.evaluate(() => { window.__ids = new Map(); document.querySelectorAll('[data-testid=forecast-item]').forEach((e, i) => e.__probe = i); });
    const ident = () => page.$$eval('[data-testid=forecast-item]', (els) => els.map((e) => e.__probe ?? 'new'));
    const search = async (city) => { await page.evaluate((c) => { const i = document.querySelector('[data-testid=search-input]'); i.value = c; i.dispatchEvent(new Event('input', { bubbles: true })); i.form.requestSubmit(); }, city); await page.waitForFunction((c) => document.querySelector('[data-testid=current-location]')?.textContent.includes(c), city); await settle(page); };
    next = daily([0, 1, 5, 2, 3, 4, 6]); await search('Paris');
    log('list.reorder', [await rows(page), await ident()]);
    // open a row, focus row 3, then remove it: focus should move to the row now at its index
    await (await page.$$('[data-testid=forecast-item]'))[3].focus();
    log('list.focusBefore', await page.evaluate(() => document.activeElement.__probe));
    next = daily([0, 1, 5, 3, 4, 6]); await search('Tokyo');
    log('list.removeFocused', [await rows(page), await ident(), await page.evaluate(() => [document.activeElement.__probe, document.activeElement.className])]);
    next = daily([0, 0, 1, 1, 2]); await search('London');
    log('list.duplicates', [await rows(page), await ident()]);
    next = daily([6, 5, 4, 3, 2, 1, 0]); await search('New York');
    log('list.reverse', [await rows(page), await ident()]);
    log('errors3', errors);
    await ctx.close();
  }
  // 4. form reset re-reads the field into the model
  {
    const { ctx, page, errors } = await fresh();
    await page.goto(base + '?mock=true'); await ready(page);
    await page.fill('[data-testid=search-input]', 'Paris');
    await page.evaluate(() => document.querySelector('form').reset()); await settle(page, 200);
    await page.evaluate(() => document.querySelector('form').requestSubmit()); await settle(page, 500);
    log('reset.saved', await page.evaluate(() => localStorage.getItem('sn:weather-app-location')));
    log('errors4', errors);
    await ctx.close();
  }
  // 5. reload on online / pageshow(persisted), abort of a superseded load
  {
    const { ctx, page, errors } = await fresh();
    let n = 0, delay = 0;
    await page.route('**/mocks/weather-data.json', async (r) => { n++; const d = delay; if (d) await new Promise((s) => setTimeout(s, d)); r.fulfill({ contentType: 'application/json', body: JSON.stringify(mock) }).catch(() => {}); });
    await page.goto(base + '?mock=true'); await ready(page); await settle(page);
    const n0 = n;
    await page.evaluate(() => dispatchEvent(new Event('online'))); await settle(page, 500);
    log('reload.online', n - n0);
    const n1 = n;
    await page.evaluate(() => { dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false })); }); await settle(page, 500);
    log('reload.pageshow', n - n1);
    await page.evaluate(() => { dispatchEvent(new Event('online')); dispatchEvent(new Event('online')); }); await settle(page, 500);
    log('reload.coalesced', n - n1 - 1);
    delay = 800;
    await page.evaluate(() => { window.__aborts = 0; const o = AbortController.prototype.abort; AbortController.prototype.abort = function (...a) { window.__aborts++; return o.apply(this, a); }; });
    await page.fill('[data-testid=search-input]', 'Paris'); await page.click('[data-testid=search-button]');
    await settle(page, 100);
    await page.fill('[data-testid=search-input]', 'Tokyo'); await page.click('[data-testid=search-button]');
    await page.waitForFunction(() => document.querySelector('[data-testid=current-location]')?.textContent.includes('Tokyo'), null, { timeout: 15000 }).catch(() => {});
    await settle(page, 1200);
    log('abort.final', [await page.textContent('[data-testid=current-location]'), await page.evaluate(() => window.__aborts > 0)]);
    log('loading.button', await page.textContent('[data-testid=search-button]'));
    log('errors5', errors);
    await ctx.close();
  }
  // 6. errors: sn-error event, SinterError shape (text body, invalid JSON), error box, place not found
  for (const [name, resp] of [['text500', { status: 500, contentType: 'text/plain', body: 'boom' }], ['badjson', { status: 200, contentType: 'application/json', body: '{x' }], ['json404', { status: 404, contentType: 'application/json', body: '{"message":"nope"}' }]]) {
    const { ctx, page, errors } = await fresh();
    await page.addInitScript(() => { window.__ev = []; document.addEventListener('sn-error', (e) => window.__ev.push({ r: e.detail.resource, n: e.detail.error?.name, s: e.detail.error?.status, m: e.detail.error?.message, d: e.detail.error?.detail, el: e.detail.element === document })); });
    await page.route('**/mocks/weather-data.json', (r) => r.fulfill(resp));
    await page.goto(base + '?mock=true'); await page.waitForSelector('[data-testid=error]:not([hidden])', { timeout: 15000 }).catch(() => {});
    log('error.' + name, [await page.evaluate(() => window.__ev), await page.textContent('.error__message'), await page.isVisible('[data-testid=error]'), await page.isVisible('[data-testid=loading]')]);
    log('errors6.' + name, errors.filter((e) => !/SinterError|boom|invalid JSON|nope/.test(e)));
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await fresh();
    await page.goto(base + '?mock=true'); await ready(page);
    await page.fill('[data-testid=search-input]', 'Invalid'); await page.click('[data-testid=search-button]');
    await page.waitForSelector('[data-testid=error]:not([hidden])', { timeout: 15000 }).catch(() => {});
    log('error.notFound', [await page.textContent('.error__message'), await page.$$eval('[data-testid=weather-content]', (e) => e.length)]);
    await page.fill('[data-testid=search-input]', 'Paris'); await page.click('[data-testid=search-button]');
    await ready(page); await settle(page);
    log('error.recover', [await page.isVisible('[data-testid=error]'), await page.textContent('[data-testid=current-location]'), (await rows(page)).length]);
    log('errors7', errors);
    await ctx.close();
  }
  // 7. no mock: origin requests go through the middleware chain to the network (blocked here) -> error path
  {
    const { ctx, page, errors } = await fresh();
    await page.addInitScript(() => { window.__ev = []; document.addEventListener('sn-error', (e) => window.__ev.push({ r: e.detail.resource, n: e.detail.error?.name, s: e.detail.error?.status })); });
    await page.route('https://geocoding-api.open-meteo.com/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ results: [{ name: 'Lima', country: 'Peru', latitude: -12, longitude: -77 }] }) }));
    await page.route('https://api.open-meteo.com/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(mock) }));
    await page.goto(base + '?mock=false'); await page.fill('[data-testid=search-input]', 'Lima'); await page.click('[data-testid=search-button]');
    await page.waitForFunction(() => document.querySelector('[data-testid=current-location]')?.textContent.includes('Lima'), null, { timeout: 15000 }).catch(() => {});
    log('nomock', [await page.textContent('[data-testid=current-location]').catch(() => null), await page.evaluate(() => window.__ev)]);
    await ctx.close();
  }
} catch (e) { log('PROBE-FAILED', String(e.stack || e)); }
await browser.close(); kill();
console.log(out.join('\n'));
process.exit(0);
