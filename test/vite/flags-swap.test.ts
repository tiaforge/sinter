// @vitest-environment node
// Two pages of one build that disagree about the runtime paths a page's facts leave out (generate.ts `eclick`, `clear`,
// `kit`, `else`): page A needs all four (a click handler in its markup, a list that is all its parent holds, a key that
// reads only the item, a branch with an else), page B none (a submit handler only, a list after an element, a key that
// reads more than the item, a branch without an else). The shared runtime keeps a path one page needs, and serves the
// page a swap goes to, either way round; A's path table is wired, B's is not (generate.ts `wire`), and each has a
// branch in its rows. In Chromium on a real build.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview, type PreviewServer } from 'vite';
import { afterAll, expect, test, vi } from 'vitest';
import sinter from '../../src/vite.js';
import { chromium } from '../browser.js';

vi.setConfig({ testTimeout: 90_000 });
const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-flags-swap-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

// the scripts a built page loads, their sources
const scriptsOf = (out: string, html: string) => [...html.matchAll(/<script src="\/?([^"]+)"/g)].map((m) => readFileSync(join(out, m[1]!), 'utf8'));
const head = '<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>';
// A: every path kept
const a = `${head}<main data-sn-state="{ on: true, xs: [{ id: 1, t: 'a' }, { id: 2, t: 'b' }, { id: 3, t: 'c' }] }">
<button id="t" data-sn-on-click="on = !on">t</button><button id="rev" data-sn-on-click="xs = [...xs].reverse()">rev</button>
<button id="none" data-sn-on-click="xs = []">none</button><button id="back" data-sn-on-click="xs = [{ id: 1, t: 'a' }, { id: 2, t: 'b' }]">back</button>
<p id="br"><template data-sn-if="on"><b>yes</b></template><template data-sn-else><i>no</i></template></p>
<ul id="box"><template data-sn-for="x in xs" data-sn-key="x.id"><li data-sn-text="x.t"></li></template></ul>
<ol id="rb"><template data-sn-for="x in xs" data-sn-key="x.id"><li><template data-sn-if="on"><b data-sn-text="x.t"></b></template><template data-sn-else><i>-</i></template></li></template></ol>
<a id="go" href="/b/">b</a>
</main></body></html>`;
// B: every path left out (its handlers: a form's submit, and clicks in rows, which the early hold does not count)
const sub = (id: string, act: string) => `<form id="${id}" data-sn-on-submit="$event.preventDefault(); ${act}"><button>${id}</button></form>`;
const b = `${head}<main data-sn-state="{ on: true, k: 'k', xs: [{ id: 1, t: 'a' }, { id: 2, t: 'b' }, { id: 3, t: 'c' }] }">
${sub('t', 'on = !on')}${sub('rev', 'xs = [...xs].reverse()')}${sub('none', 'xs = []')}${sub('back', "xs = [{ id: 1, t: 'a' }, { id: 2, t: 'b' }]")}
<p id="br"><template data-sn-if="on"><b>yes</b></template></p>
<ul id="box"><li>h</li><template data-sn-for="x in xs" data-sn-key="x.id + k"><li><span data-sn-text="x.t"></span><button class="bang" data-sn-on-click="x.t = x.t + '!'">!</button></li></template></ul>
<ol id="rb"><template data-sn-for="x in xs" data-sn-key="x.id"><li><template data-sn-if="on"><b data-sn-text="x.t"></b></template></li></template></ol>
<a id="go" href="/">a</a>
</main></body></html>`;

for (const head of ['block', 'async'] as const) {
  test.skipIf(!chromium)(`pages that disagree about eclick, clear, kit and else, one build (head ${head}), swapped both ways: each behaves`, async () => {
    const dir = join(root, head), out = join(dir, 'dist');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), a);
    writeFileSync(join(dir, 'b.html'), b);
    await build({ root: dir, logLevel: 'silent', plugins: [sinter({ swap: true, head })], resolve: { alias }, build: { outDir: out, emptyOutDir: true, rollupOptions: { input: { index: join(dir, 'index.html'), b: join(dir, 'b.html') } } } });
    const scripts = (f: string) => [...readFileSync(join(out, f), 'utf8').matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]!);
    expect(scripts('index.html').filter((s) => scripts('b/index.html').includes(s)).some((s) => /sn-rt-c-/.test(s))).toBe(true);
    // (A's table wired, B's the compiler's (a row's handler writes its own item), as in wired-mixed.test.ts; SN_WIRE=0: neither)
    const shared = scripts('index.html').filter((s) => scripts('b/index.html').includes(s));
    const own = (f: string) => readFileSync(join(out, scripts(f).find((s) => !shared.includes(s) && /-c-/.test(s) && !/\/sn-/.test(s))!), 'utf8');
    expect(own('b/index.html')).toMatch(/\bp:\[-1,/);
    if (process.env.SN_WIRE !== '0') expect(own('index.html')).not.toMatch(/\bp:\[-1,/);
    let server: PreviewServer | null = null;
    const browser = await chromium!.launch();
    try {
      server = await preview({ root: dir, logLevel: 'silent', build: { outDir: out }, preview: { port: 0 } });
      const url = server.resolvedUrls!.local[0]!;
      const tab = await browser.newPage(), errors: string[] = [];
      tab.on('pageerror', (e) => { if (e.stack || !/ViewTransition|Transition was aborted/.test(e.message)) errors.push(e.message); });
      const until = (f: string, want: string) => tab.waitForFunction(([f, w]) => (0, eval)(f!) === w, [f, want], { timeout: 10_000 });
      const rb = `document.querySelector('#rb').textContent`, br = `document.querySelector('#br').textContent`, lis = `[...document.querySelectorAll('#box li')].map((e) => e.firstChild.textContent).join(',')`;
      const press = (id: string) => tab.click(`#${id} button, button#${id}`);
      // the rows a reverse keeps (by key): the same elements, in the other order
      const tagged = () => tab.evaluate(() => { document.querySelectorAll('#box li').forEach((e, i) => ((e as unknown as { $tag: number }).$tag = i)); });
      const tags = () => tab.evaluate(() => [...document.querySelectorAll('#box li')].map((e) => (e as unknown as { $tag?: number }).$tag ?? -1).join(','));
      const onA = async () => {
        await until(br, 'yes');
        await until(lis, 'a,b,c');
        await until(rb, 'abc');
        await press('t');
        await until(br, 'no');
        await until(rb, '---');
        await press('t');
        await until(br, 'yes');
        await until(rb, 'abc');
        await tagged();
        await press('rev');
        await until(lis, 'c,b,a');
        expect(await tags()).toBe('2,1,0');
        await press('none');
        await until(lis, '');
        expect(await tab.evaluate(() => document.querySelector('#box')!.childNodes.length)).toBe(2);
        await press('back');
        await until(lis, 'a,b');
      };
      const onB = async () => {
        await until(br, 'yes');
        await until(lis, 'h,a,b,c');
        await until(rb, 'abc');
        await press('t');
        await until(br, '');
        await until(rb, '');
        await press('t');
        await until(br, 'yes');
        await until(rb, 'abc');
        await tagged();
        await press('rev');
        await until(lis, 'h,c,b,a');
        expect(await tags()).toBe('0,3,2,1');
        await tab.click('#box li:nth-child(2) .bang');
        await until(lis, 'h,c!,b,a');
        await press('none');
        await until(lis, 'h');
        await press('back');
        await until(lis, 'h,a,b');
      };
      for (const [first, then] of [[onA, onB], [onB, onA]] as const) {
        await tab.goto(url + (first === onA ? '' : 'b/'));
        await first();
        await tab.click('#go');
        await tab.waitForURL(first === onA ? /\/b\/$/ : /\/$/);
        await then();
        await tab.click('#go');
        await tab.waitForURL(first === onA ? /\/$/ : /\/b\/$/);
        await first();
      }
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
      await server?.close();
    }
  });
}

// a page with a layout file: a click handler in the layout's markup, or the layout tag's own (on the layout's
// `<body>`), keeps the early hold of clicks (`eclick`), as hold-marks.test.ts checks for a page's own markup
const layout = (body: string) => `<!doctype html><html lang="en" data-sn-props="{ }"><head><meta charset="utf-8"><title>t</title></head><body>${body}<main><slot></slot></main></body></html>`;
const pageOf = (tagAttr: string) => `<site-layout data-sn-with="{ }"${tagAttr}><div data-sn-state="{ n: 0 }"><sn-resource name="tasks" src="/api/tasks?of={n}" type="any"></sn-resource><p id="t" data-sn-text="tasks ? tasks.length : '-'"></p><p id="n" data-sn-text="'n ' + n"></p><form id="f" data-sn-on-submit="$event.preventDefault(); n++"><button>Go</button></form></div></site-layout>`;
for (const [name, body, tagAttr, held] of [
  ['a click handler in the layout', `<header data-sn-state="{ c: 0 }"><button id="lc" data-sn-on-click="c++" data-sn-text="c"></button></header>`, '', true],
  ['a click handler on the layout tag', '<header>h</header>', ` data-sn-state="{ k: 0 }" data-sn-on-click="k++"`, true],
  ['none', '<header>h</header>', '', false],
] as const) {
  test(`eclick, a page with a layout file, ${name}: clicks ${held ? '' : 'not '}held early`, async () => {
    const at = mkdtempSync(join(root, 'layout-')), out = join(at, 'dist');
    mkdirSync(join(at, 'src/layouts'), { recursive: true });
    writeFileSync(join(at, 'src/layouts/site-layout.html'), layout(body));
    writeFileSync(join(at, 'index.html'), pageOf(tagAttr));
    await build({ root: at, logLevel: 'silent', plugins: [sinter({ head: 'async' })], resolve: { alias }, build: { outDir: out, emptyOutDir: true } });
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    expect(/data-sn-click/.test(html)).toBe(held);
    // (held: some script of the page holds clicks for a marked element; not held: the hold script holds none)
    const js = scriptsOf(out, html), hold = [...html.matchAll(/<script src="\/?([^"]+)" data-sn-hold>/g)].map((m) => readFileSync(join(out, m[1]!), 'utf8'));
    expect(hold.length).toBe(1);
    if (held) expect(js.some((s) => s.includes('data-sn-click'))).toBe(true);
    else expect(hold[0]).not.toContain('data-sn-click');
  }, 60_000);
}
