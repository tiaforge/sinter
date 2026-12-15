// node check.mjs [base]: drives the five guard checks in headless Chromium
const { chromium } = await import('/opt/node22/lib/node_modules/playwright/index.mjs');
const base = process.argv[2] || 'http://localhost:4719';
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome' });
const page = await browser.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('response', (r) => { if (r.status() >= 400) errors.push('HTTP ' + r.status() + ' ' + r.url()); });
const loads = []; page.on('load', () => loads.push(page.url()));
const res = {};
const t = (s) => page.textContent(s);
const wait = (ms) => page.waitForTimeout(ms);
const step = async (name, f) => { try { res[name] = await f(); } catch (e) { res[name] = 'FAIL: ' + e.message.split('\n')[0]; } console.log(name, '->', res[name]); };

await page.goto(base + '/a/');
await page.evaluate(() => { window.__mark = 1; });
await step('1 link refused when dirty', async () => {
  await page.fill('#field', 'x');
  await wait(50);
  await page.click('#link'); await wait(500);
  return { url: page.url(), title: await t('#title'), field: await page.inputValue('#field'), dirty: await t('#dirty'), seen: await t('#seen'), n: await t('#n'), mark: await page.evaluate(() => window.__mark) };
});
await step('3 navigate() refused when dirty', async () => {
  await page.click('#go'); await wait(500);
  return { url: page.url(), title: await t('#title'), seen: await t('#seen'), n: await t('#n'), mark: await page.evaluate(() => window.__mark) };
});
await step('3b navigate() allowed when clean', async () => {
  await page.click('#clean'); await wait(50);
  await page.click('#go'); await wait(800);
  const r = { url: page.url(), title: await t('#title'), mark: await page.evaluate(() => window.__mark) };
  if (r.title.includes('Page B')) { await page.goBack(); await wait(800); r.backTitle = await t('#title'); }
  return r;
});
await page.evaluate(() => { window.__mark = 1; });
await step('2 link swaps when clean', async () => {
  // reload state fresh guard: clean
  await page.click('#clean').catch(() => {}); await wait(50);
  await page.click('#link'); await wait(800);
  const r = { url: page.url(), title: await t('#title'), mark: await page.evaluate(() => window.__mark) };
  await page.click('#inc'); await page.click('#inc'); await wait(100);
  r.count = await t('#count');
  return r;
});
await step('4 back to guarded page, interactive, guard fires again', async () => {
  await page.goBack(); await wait(800);
  const r = { url: page.url(), title: await t('#title'), mark: await page.evaluate(() => window.__mark), n0: await t('#n') };
  await page.fill('#field', 'y'); await wait(50);
  r.dirty = await t('#dirty');
  await page.click('#link'); await wait(500);
  r.afterLink = { url: page.url(), title: await t('#title'), seen: await t('#seen'), n: await t('#n') };
  await page.click('#clean'); await wait(50);
  await page.click('#link'); await wait(800);
  r.afterClean = { url: page.url(), title: await t('#title'), mark: await page.evaluate(() => window.__mark) };
  return r;
});
console.log('loads', loads);
console.log('5 console errors/warnings', errors);
await browser.close();
