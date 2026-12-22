// Remembered `$url` parameters (`<html data-sn-remember>`, docs/navigation.md#remembered-parameters), in Chromium, Firefox
// and WebKit: the page opened at its plain URL has them again before anything is requested, as a page load and as a swap,
// from static files and from the server layer (@tiaforge-ui/sinter/server), which fills the page's data for them; and
// what they name that is gone is forgotten. Exits non-zero on any failure.
//   node run.mjs [chromium|firefox|webkit ...]
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { embed } from '@tiaforge-ui/sinter/server';

const here = fileURLToPath(new URL('.', import.meta.url));
const pw = createRequire(join(here, '../../package.json'))('playwright');
const MODES = ['static', 'static-swap', 'server', 'server-swap'];
const built = await Promise.all(MODES.map((MODE) => new Promise((ok) => spawn('npx', ['vite', 'build', '--logLevel', 'warn'], { cwd: here, stdio: 'inherit', env: { ...process.env, MODE } }).on('exit', ok))));
if (built.some(Boolean)) process.exit(1);

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
/** the files and the API; `api.asked`: the message lists it was asked for, by whom: the page (`page`) or the server layer (`layer`); `api.accounts`: those there are */
const site = (dir, api) => async (req) => {
  const u = new URL(req.url), json = (v, status = 200) => Response.json(v, { status, headers: { 'cache-control': 'no-store' } });
  if (u.pathname.startsWith('/api/')) {
    const by = req.headers.get('sec-fetch-mode') ? 'page' : 'layer';
    if (u.pathname === '/api/accounts') return json(api.accounts.map((id) => ({ id, name: `account ${id}` })));
    const a = u.searchParams.get('account') ?? '1', f = u.searchParams.get('folder') ?? 'inbox';
    api.asked.push(`${by} ${f} of ${a}`);
    return api.accounts.includes(a) ? json([{ id: 1, subject: `${f} of ${a}` }]) : json({ error: 'no such account' }, 404);
  }
  const file = u.pathname === '/' ? 'index.html' : u.pathname === '/mail/' ? 'mail/index.html' : normalize(u.pathname).replace(/^\/+/, '');
  try { return new Response(await readFile(join(dir, file)), { headers: { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' } }); } catch { return new Response('none', { status: 404 }); }
};

let failed = 0;
const browsers = process.argv.slice(2).length ? process.argv.slice(2) : ['chromium', 'firefox', 'webkit'];
await Promise.all(MODES.map(async (mode) => {
  const dir = join(here, 'dist', mode), api = { asked: [], accounts: ['1', '2'] }, files = site(dir, api), server = mode.includes('server');
  const handler = server ? (await embed({ dir, onError: () => {} })).wrap(files) : files;
  const http = createServer(async (req, res) => {
    const r = await handler(new Request(`http://${req.headers.host}${req.url}`, { headers: req.headers }));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise((r) => http.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${http.address().port}`;
  for (const name of browsers) {
    let browser;
    // a browser that does not start: skipped here, a failure in CI (where all three are installed)
    try { browser = await pw[name].launch(); } catch (e) {
      console.log(`${name}: ${process.env.CI ? '✗ did not start' : 'skipped'} (${e.message.split('\n')[0]})`);
      if (process.env.CI) failed++;
      continue;
    }
    const context = await browser.newContext(), errors = [], steps = [];
    let page;
    const open = async (path) => {
      page = await context.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(base + path);
    };
    const check = (step, got, want) => {
      const bad = Object.entries(want).filter(([k, v]) => JSON.stringify(got[k]) !== JSON.stringify(v));
      steps.push(bad.length ? `✗ ${step}: ${bad.map(([k, v]) => `${k} ${JSON.stringify(got[k])}, want ${JSON.stringify(v)}`).join('; ')}` : `✓ ${step}`);
      if (bad.length) failed++;
    };
    /** the page once it shows `text`, a moment later (a request too many would be there by then) */
    const shows = async (text) => {
      await page.waitForFunction((t) => document.querySelector('#messages li')?.textContent === t, text, { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(100);
      return {
        ...await page.evaluate(() => ({ url: location.pathname + location.search, first: document.querySelector('#messages li')?.textContent, error: !!document.getElementById('error'), marker: window.__marker ?? 0 })),
        kept: (await context.cookies()).find((c) => c.name === 'sn-url-mail')?.value,
        messages: [...api.asked],
      };
    };
    const by = (x) => `${server ? 'layer' : 'page'} ${x}`;
    api.accounts = ['1', '2'];
    try {
      api.asked = [];
      await open('/mail/');
      check('a first visit: the plain page', await shows('inbox of 1'), { url: '/mail/', first: 'inbox of 1', messages: [by('inbox of 1')] });
      await page.click('#accounts li:nth-child(2) button');
      await shows('inbox of 2');
      await page.click('#sent');
      check('a view: in the URL and kept', await shows('sent of 2'), { url: '/mail/?account=2&folder=sent', first: 'sent of 2', kept: 'account=2&folder=sent' });

      api.asked = [];
      await open('/mail/');
      check('opened again at the plain URL: that view, requested once', await shows('sent of 2'), { url: '/mail/?account=2&folder=sent', first: 'sent of 2', messages: [by('sent of 2')], kept: 'account=2&folder=sent' });

      api.asked = [];
      await open('/mail/#x');
      check('a #hash stays', { ...await shows('sent of 2'), hash: await page.evaluate(() => location.hash) }, { url: '/mail/?account=2&folder=sent', hash: '#x' });

      api.asked = [];
      await open('/mail/?folder=trash');
      check('a URL with a query: as it is written, and kept from then on', await shows('trash of 1'), { url: '/mail/?folder=trash', first: 'trash of 1', messages: [by('trash of 1')], kept: 'folder=trash' });
      api.asked = [];
      await open('/mail/?message=5');
      check('one that names none of them leaves what is kept', await shows('inbox of 1'), { url: '/mail/?message=5', first: 'inbox of 1', kept: 'folder=trash' });

      // from another page: a load, or a swap whose requests, sent ahead, are for that view too
      api.asked = [];
      await open('/');
      await page.evaluate(() => { window.__marker = 1; });
      await page.click('#mail');
      check('a link from another page: that view, requested once', await shows('trash of 1'), { url: '/mail/?folder=trash', first: 'trash of 1' });
      // (a load's next-page data is requested as the link is pressed, and again by the page: next-page data, not a wrong view)
      check('… and no other', { views: [...new Set(api.asked.map((x) => x.replace(/^\w+ /, '')))] }, { views: ['trash of 1'] });
      // the link to the plain page, on the page: the visitor asks for the plain page, and that is what is kept
      await page.click('#plain');
      check('the page\'s own plain link: the plain page, and nothing kept', await shows('inbox of 1'), { url: '/mail/', first: 'inbox of 1', kept: undefined });
      await page.click('#sent');
      await shows('sent of 1');
      await page.click('#none');
      check('a parameter taken out: nothing kept', await shows('inbox of 1'), { url: '/mail/', kept: undefined });

      // the account goes: what is kept names nothing any longer
      await page.click('#accounts li:nth-child(2) button');
      await shows('inbox of 2');
      api.accounts = ['1'];
      for (const from of ['/mail/', '/']) {
        await context.addCookies([{ name: 'sn-url-mail', value: 'account=2&folder=sent', url: base }]);
        await open(from);
        if (from === '/') await page.click('#mail');
        check(`the account is gone (from ${from}): the plain page, no error, and nothing kept`, await shows('inbox of 1'), { url: '/mail/', first: 'inbox of 1', error: false, kept: undefined });
      }
      api.asked = [];
      if (!server) {
        await open('/mail/?account=2');
        await page.waitForSelector('#error', { timeout: 5000 });
        check('the visitor\'s own URL names it: the error stays', await shows(undefined), { url: '/mail/?account=2', error: true });
      }
    } catch (e) { steps.push(`✗ ${e.message}`); failed++; }
    if (errors.length) { steps.push(`✗ page errors: ${errors.join('; ')}`); failed++; }
    console.log(`${name}, ${mode} ${browser.version()}\n  ${steps.join('\n  ')}`);
    await browser.close();
  }
  http.close();
}));
process.exit(failed ? 1 : 0);
