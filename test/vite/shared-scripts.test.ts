// @vitest-environment node
// A page per entry with a live resource (`<html data-sn-for>`, docs/first-paint.md#one-file-for-pages-alike): the
// entry's request is known at build time, so the HTML preloads it and names it for the draw (`data-sn-lit`), and every
// entry's page has the one draw file. Checked on the built files and in the browsers: each page shows its own entry's data
// before its page module runs, requested once (twice in WebKit, as every preloaded request).
import { createServer as http } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { engines } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dir = mkdtempSync(join(tmpdir(), 'sinter-shared-scripts-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// a name the URL has to encode, and one the attribute has to escape
const NAMES = ['one', "it's <2> & \"so\"", 'three'];
const slug = (i: number) => `p${i + 1}`;
const out = join(dir, 'out'), off = join(dir, 'off');
async function site(outDir: string) {
  const root = join(dir, 'app');
  mkdirSync(join(root, 'content/posts'), { recursive: true });
  mkdirSync(join(root, 'blog'), { recursive: true });
  mkdirSync(join(root, 'src'), { recursive: true });
  NAMES.forEach((n, i) => writeFileSync(join(root, `content/posts/${slug(i)}.json`), JSON.stringify({ slug: slug(i), name: n })));
  writeFileSync(join(root, 'blog/post.html'), `<!doctype html>
<html lang="en" data-sn-path="/blog/:slug" data-sn-for="post in posts">
<head><meta charset="utf-8"><title data-sn-text="post.name"></title></head>
<body>
<sn-resource name="posts" src="file:/content/posts/*.json" key="slug" type="any"></sn-resource>
<h1 data-sn-text="post.name"></h1>
<sn-resource name="comments" src="/api/comments?post={post.name}&amp;sort=new" select="comments" key="id" type="any"></sn-resource>
<ul><template data-sn-for="c in comments"><li data-sn-text="c.body"></li></template></ul>
</body>
</html>
`);
  await build({ root, logLevel: 'silent', resolve: { alias }, plugins: [sinter()], build: { outDir, emptyOutDir: true, rollupOptions: { input: { post: join(root, 'blog/post.html') } } } });
}
beforeAll(async () => {
  await site(out);
  process.env.SN_EARLY_SHAPES = '0';
  try { await site(off); } finally { delete process.env.SN_EARLY_SHAPES; }
}, 120_000);

const html = (o: string, i: number) => readFileSync(join(o, `blog/${slug(i)}.html`), 'utf8');
const scripts = (o: string) => readdirSync(join(o, 'assets')).filter((f) => /-(?:draw|ask|head)-[\w-]+\.js$/.test(f));
/** a page's draw tag: its file and the literals in it */
const drawOf = (text: string) => { const m = /<script async fetchpriority="high" src="\/assets\/([\w-]+\.js)"(?: data-sn-lit='([^']*)')?><\/script>/.exec(text)!; return { file: m[1]!, lit: m[2] && JSON.parse(m[2].replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(+n))) as unknown[] }; };
const urlOf = (i: number) => `/api/comments?post=${encodeURIComponent(NAMES[i]!)}&sort=new`;

test('the build: one script for all entries, which preload their requests and name them in the tag', () => {
  // no head script: the preload has the request, and the draw takes its response
  expect(scripts(out)).toEqual([expect.stringMatching(/^pages-draw-/)]);
  const [draw] = scripts(out);
  expect(readFileSync(join(out, 'assets', draw!), 'utf8')).toContain('["/api/comments?post="]');
  NAMES.forEach((_, i) => {
    const page = html(out, i);
    expect(drawOf(page)).toEqual({ file: draw, lit: [urlOf(i).slice('/api/comments?post='.length)] });
    expect(page).toContain(`<link rel="preload" as="fetch" crossorigin="" href="${urlOf(i).replace(/&/g, '&amp;')}">`);
  });
  // each source built on its own: a file per entry, its request in it
  expect(scripts(off).length).toBe(3);
  NAMES.forEach((_, i) => {
    const d = drawOf(html(off, i));
    expect(d.lit).toBeUndefined();
    expect(d.file).toMatch(new RegExp(`^blog-${slug(i)}-draw-`));
    expect(readFileSync(join(off, 'assets', d.file), 'utf8')).toContain(urlOf(i));
  });
});

for (const { name, type, executablePath } of await engines()) test(`in ${name}: each entry's page draws its own data before its page module runs, requested once`, async () => {
  const asked: string[] = [];
  let hold: Promise<void> | null = null;
  const server = http(async (req, res) => {
    const u = new URL(req.url!, 'http://x');
    if (u.pathname === '/api/comments') { asked.push(req.url!); res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ comments: [{ id: 1, body: `on ${u.searchParams.get('post')}` }] })); }
    const f = u.pathname.startsWith('/assets/') ? u.pathname : `${u.pathname}.html`;
    if (u.pathname.startsWith('/assets/') && !/-draw-/.test(u.pathname)) await hold;
    try {
      const text = readFileSync(join(out, f));
      res.setHeader('Content-Type', f.endsWith('.js') ? 'text/javascript' : 'text/html');
      res.end(text);
    } catch { res.statusCode = 404; res.end(); }
  });
  const port = await new Promise<number>((r) => server.listen(0, '127.0.0.1', () => r((server.address() as { port: number }).port)));
  const browser = await type.launch(executablePath ? { executablePath } : {});
  try {
    const tab = await browser.newPage(), errors: string[] = [];
    tab.on('pageerror', (e) => errors.push(e.message));
    for (const [i, n] of NAMES.entries()) {
      asked.length = 0;
      let go = () => {};
      hold = new Promise((r) => { go = r; });
      await tab.goto(`http://127.0.0.1:${port}/blog/${slug(i)}`, { waitUntil: 'commit' });
      // (the page module is held back: the draw shows it)
      await tab.waitForFunction((want) => document.querySelector('li')?.textContent === want, `on ${n}`);
      await tab.evaluate(() => { (document.querySelector('li') as HTMLElement).id = 'drawn'; });
      go();
      await tab.waitForLoadState('networkidle');
      expect(await tab.locator('li').evaluateAll((l) => l.map((x) => [x.id, x.textContent]))).toEqual([['drawn', `on ${n}`]]);
      // once, but in WebKit, which takes no `<link rel="preload" as="fetch">` for a fetch and asks again
      // (as a browser writes the URL: `'` as `%27`)
      expect((name === 'webkit' ? [...new Set(asked)] : asked).map((u) => new URL(u, 'http://x').href)).toEqual([new URL(urlOf(i), 'http://x').href]);
    }
    expect(errors).toEqual([]);
  } finally { await browser.close(); server.close(); }
}, 60_000);
