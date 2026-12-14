// Parse-time behaviour probe: node probe2.mjs <dist-dir> [port]
// Serves <dist-dir> itself and streams index.html in two chunks with a pause, split at a chosen point, to observe
// (1) progressive binding of roots while the document is still parsing, (2) the early submit hold and replay,
// (3) a value typed into the input before it is bound.
import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
const require = createRequire('/tmp/claude-0/s/680253571370/scratchpad/spike-b-fb/package.json');
const { chromium } = require('playwright');
const dist = path.resolve(process.argv[2]), port = +(process.argv[3] || 3918);
const types = { '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.html': 'text/html', '.png': 'image/png', '.ico': 'image/x-icon' };
const splits = {
  // after the loading box: roots 2..6 can bind, the error box and the if-root not yet parsed
  loading: (h) => h.indexOf('<p class="error__message"'),
  // right after </form>: the form (root 2) has no following sibling anywhere up its chain, so it is not yet bound
  form: (h) => h.indexOf('</form>') + 7,
  // right after the <input> tag: the input (root 3) is parsed but not yet bound
  input: (h) => h.indexOf('>', h.indexOf('<input type="text"')) + 1,
};
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname == '/' || u.pathname == '/index.html') {
    const h = fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), at = splits[u.searchParams.get('split')]?.(h) ?? h.length;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.write(h.slice(0, at));
    setTimeout(() => res.end(h.slice(at)), 2500);
    return;
  }
  const f = path.join(dist, decodeURIComponent(u.pathname));
  if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream' });
  res.end(fs.readFileSync(f));
});
await new Promise((r) => srv.listen(port, r));
const base = `http://localhost:${port}/`;
const browser = await chromium.launch();
const out = [], log = (k, v) => out.push(`${k}: ${JSON.stringify(v)}`);
try {
  {
    const page = await browser.newPage();
    page.goto(base + '?mock=true&split=loading').catch(() => {});
    await page.waitForSelector('[data-testid=loading]', { state: 'attached' }); await page.waitForTimeout(800);
    log('progressive.midParse', await page.evaluate(() => [document.readyState, !!document.querySelector('form').$h, !!document.querySelector('[data-testid=search-input]').$h, document.querySelector('[data-testid=loading]').hidden, !!document.querySelector('[data-testid=error]')?.hasAttribute('hidden')]));
    await page.waitForLoadState('load'); await page.waitForSelector('[data-testid=forecast-item]', { timeout: 15000 });
    log('progressive.after', await page.textContent('[data-testid=current-location]'));
    await page.close();
  }
  {
    const page = await browser.newPage();
    const navs = []; page.on('framenavigated', (f) => f === page.mainFrame() && navs.push(f.url()));
    page.goto(base + '?mock=true&split=form').catch(() => {});
    await page.waitForSelector('[data-testid=search-button]', { state: 'attached' }); await page.waitForTimeout(500);
    log('hold.midParse.state', await page.evaluate(() => [document.readyState, !!document.querySelector('form').$h?.includes('submit')]));
    await page.fill('[data-testid=search-input]', 'Paris');
    await page.click('[data-testid=search-button]', { noWaitAfter: true });
    await page.waitForLoadState('load');
    await page.waitForFunction(() => document.querySelector('[data-testid=current-location]')?.textContent.includes('Paris'), null, { timeout: 15000 }).catch(() => {});
    log('hold.result', [await page.textContent('[data-testid=current-location]').catch(() => null), navs.length, await page.evaluate(() => localStorage.getItem('sn:weather-app-location'))]);
    await page.close();
  }
  {
    const page = await browser.newPage();
    page.goto(base + '?mock=true&split=input').catch(() => {});
    await page.waitForSelector('[data-testid=search-input]', { state: 'attached' }); await page.waitForTimeout(500);
    log('typed.midParse', await page.evaluate(() => [document.readyState, !!document.querySelector('[data-testid=search-input]').$h]));
    await page.type('[data-testid=search-input]', 'Tokyo');
    await page.waitForLoadState('load'); await page.waitForTimeout(1500);
    log('typed.after', await page.inputValue('[data-testid=search-input]'));
    // submitting now must search for the typed value (the model holds it)
    await page.click('[data-testid=search-button]');
    await page.waitForFunction(() => document.querySelector('[data-testid=current-location]')?.textContent.includes('Tokyo'), null, { timeout: 15000 }).catch(() => {});
    log('typed.submit', await page.textContent('[data-testid=current-location]').catch(() => null));
    await page.close();
  }
} catch (e) { log('PROBE2-FAILED', String(e.stack || e)); }
await browser.close(); srv.close();
console.log(out.join('\n'));
process.exit(0);
