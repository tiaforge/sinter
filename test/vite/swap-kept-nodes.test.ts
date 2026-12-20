// @vitest-environment node
// A kept element's rows and branches across a swap (next: rt/swap.ts `handOver`, if.ts / list.ts under `KEEP`; main's
// swap-run.ts `handOver`): the next page's code adopts the nodes the page shown rendered, matched by anchor and by
// position, and runs its writers on them, so a focused field in a row keeps its focus, text and selection, a scrolled
// box in a row its position. A branch of the same side stays; one of another side is replaced. Rows past the next
// page's items go; rows it adds are made. Before (`fresh`), every row and branch was made again: focus and scroll lost.
// Also: the page's flag (`__SN_KEEP__`) is in the pages whose kept element binds, and out of every other page.
import { createServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dir = mkdtempSync(join(tmpdir(), 'sinter-swap-kept-'));
afterAll(() => { if (!process.env.SN_KEEP) rmSync(dir, { recursive: true, force: true }); });

const LAYOUT = `<!doctype html>
<html lang="en" data-sn-props="{ title: string; kind: string }">
<head><meta charset="utf-8"><title data-sn-text="title"></title></head>
<body>
  <a id="to-a" href="/">a</a> <a id="to-b" href="/b/">b</a> <a id="to-c" href="/c/">c</a>
  <section id="kept" data-sn-permanent="kept" data-sn-state="{ ns: [1, 2, 3], open: true }">
    <button id="more" data-sn-on-click="ns = [...ns, ns.length + 1]">more</button>
    <button id="fewer" data-sn-on-click="ns = ns.slice(0, -1)">fewer</button>
    <ul><template data-sn-for="n in ns" data-sn-key="n"><li>
      <input class="field" data-sn-attr="{ 'aria-label': kind + ' ' + n }">
      <div class="box" style="block-size: 2rem; overflow: auto"><div style="block-size: 20rem">tall</div></div>
      <span class="tag" data-sn-text="kind + n"></span>
    </li></template></ul>
    <template data-sn-if="open"><p id="open">open <span id="open-kind" data-sn-text="kind"></span></p></template>
    <template data-sn-if="kind == 'a'"><em id="side">a</em></template><template data-sn-else><strong id="side">not a</strong></template>
  </section>
  <main><slot></slot></main>
</body>
</html>
`;

test.skipIf(!chromium)('a kept element\'s rows and branches are the same nodes after a swap: focus, selection and scroll in a row stay', async () => {
  const put = (f: string, s: string) => { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), s); };
  put('src/layouts/two-layout.html', LAYOUT);
  put('index.html', `<two-layout data-sn-with="{ title: 'A', kind: 'a' }"><p id="a">A</p></two-layout>\n`);
  put('b/index.html', `<two-layout data-sn-with="{ title: 'B', kind: 'b' }"><p id="b" data-sn-state="{ c: 0 }" data-sn-on-click="c++" data-sn-text="'B ' + c"></p></two-layout>\n`);
  // a page of the same build whose kept element binds nothing: not in the swap's pairs with the others, no flag
  put('c/index.html', `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>C</title></head><body><p id="c" data-sn-state="{ c: 0 }" data-sn-on-click="c++" data-sn-text="'C ' + c"></p></body></html>\n`);
  const out = join(dir, 'dist');
  await build({ root: dir, logLevel: 'silent', plugins: [sinter({ swap: true, prefetch: false })], resolve: { alias },
    build: { outDir: out, emptyOutDir: true, rolldownOptions: { input: { index: join(dir, 'index.html'), b: join(dir, 'b/index.html'), c: join(dir, 'c/index.html') } } } });
  // the adoption is in A's and B's scripts (their kept element binds), not in C's: list.ts's leftover rows' removal
  // (`h.slice(items.length)`) is the mark, as the bundle writes it
  const assets = join(out, 'assets'), js = readdirSync(assets).filter((f) => f.endsWith('.js'));
  const has = (page: string) => js.filter((f) => f.startsWith(page + '-') && !f.includes('-rest-') && !f.includes('-draw-')).some((f) => /\.slice\(\w+\.length\)\)for\(let/.test(readFileSync(join(assets, f), 'utf8')));
  expect({ a: has('index'), b: has('b'), c: has('c') }).toEqual({ a: true, b: true, c: false });

  const server: Server = createServer((req, res) => {
    const path = new URL(req.url!, 'http://x').pathname;
    try {
      const file = path.endsWith('/') ? path + 'index.html' : extname(path) ? path : path + '.html';
      const body = readFileSync(join(out, file));
      res.setHeader('Content-Type', extname(file) === '.js' ? 'text/javascript' : 'text/html');
      res.end(body);
    } catch { res.statusCode = 404; res.end(''); }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const browser = await chromium!.launch();
  try {
    const p = await browser.newPage();
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(String(e)));
    await p.goto(base + '/');
    await p.waitForFunction(() => document.title === 'A' && document.querySelectorAll('#kept li').length === 3);
    // (the rest module and the nav file)
    await new Promise((r) => setTimeout(r, 800));
    const docs: string[] = [];
    p.on('request', (r) => { if (r.resourceType() === 'document') docs.push(r.url()); });
    // the second row's field focused, with text and a selection; its box scrolled; the nodes remembered
    await p.click('#kept li:nth-child(2) .field');
    await p.keyboard.type('hello');
    await p.evaluate(() => {
      const w = window as any, li = document.querySelectorAll('#kept li');
      (li[1]!.querySelector('.field') as HTMLInputElement).setSelectionRange(1, 3);
      li[1]!.querySelector('.box')!.scrollTop = 90;
      w.__rows = [...li];
      w.__open = document.getElementById('open');
      w.__side = document.getElementById('side');
    });
    const read = () => p.evaluate(() => {
      const w = window as any, li = [...document.querySelectorAll('#kept li')], f = document.activeElement as HTMLInputElement;
      return {
        title: document.title, same: li.map((x, i) => x === w.__rows[i]), open: document.getElementById('open') === w.__open,
        side: document.getElementById('side')?.localName, sameSide: document.getElementById('side') === w.__side,
        focused: f?.classList.contains('field') ? li.indexOf(f.closest('li')!) : -1, value: f?.value, sel: [f?.selectionStart, f?.selectionEnd],
        scroll: (li[1]?.querySelector('.box') as HTMLElement | undefined)?.scrollTop, tags: li.map((x) => x.querySelector('.tag')!.textContent),
        labels: li.map((x) => x.querySelector('.field')!.getAttribute('aria-label')), openKind: document.getElementById('open-kind')?.textContent,
      };
    });
    // a swap from the keyboard focus (the field keeps it: a link activated by script, as a shortcut would)
    await p.evaluate(() => (document.getElementById('to-b') as HTMLAnchorElement).click());
    await p.waitForFunction(() => location.pathname === '/b/' && document.title === 'B' && document.querySelector('#kept .tag')?.textContent === 'b1');
    await p.waitForFunction(() => document.getElementById('open-kind')?.textContent === 'b', null, { timeout: 2000 }).catch(() => {});
    // the rows and the `open` branch: the same nodes, B's values written on them; the other side's branch replaced
    expect(await read()).toEqual({
      title: 'B', same: [true, true, true], open: true, side: 'strong', sameSide: false,
      focused: 1, value: 'hello', sel: [1, 3], scroll: 90, tags: ['b1', 'b2', 'b3'], labels: ['b 1', 'b 2', 'b 3'], openKind: 'b',
    });
    // B's code owns them: its handlers run in its scopes, a row added is made, one removed goes
    await p.click('#b');
    await p.click('#more');
    await p.waitForFunction(() => document.querySelectorAll('#kept li').length === 4 && document.getElementById('b')?.textContent === 'B 1', null, { timeout: 3000 }).catch(() => {});
    expect((await read()).tags).toEqual(['b1', 'b2', 'b3', 'b4']);
    // back to A with four rows shown: A's state has three; the first three are adopted, the fourth goes
    await p.evaluate(() => { (window as any).__rows = [...document.querySelectorAll('#kept li')]; });
    await p.click('#to-a', { noWaitAfter: true });
    await p.waitForFunction(() => location.pathname === '/' && document.title === 'A' && document.querySelector('#kept .tag')?.textContent === 'a1');
    const a = await read();
    expect({ same: a.same, tags: a.tags, side: a.side, scroll: a.scroll, open: a.open }).toEqual({ same: [true, true, true], tags: ['a1', 'a2', 'a3'], side: 'em', scroll: 90, open: true });
    await p.click('#fewer');
    await p.waitForFunction(() => document.querySelectorAll('#kept li').length === 2, null, { timeout: 3000 }).catch(() => {});
    expect((await read()).tags).toEqual(['a1', 'a2']);
    expect(docs).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    server.close();
  }
}, 120_000);
