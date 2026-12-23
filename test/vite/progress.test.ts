// @vitest-environment node
// `sn-progress` (docs/actions.md#upload-progress) in a build, against a server that reads slowly: the events, and that
// the request is the one fetch would send, with the same answers and errors.
import { createServer as http, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { engines } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const dir = mkdtempSync(join(tmpdir(), 'sinter-progress-')), root = join(dir, 'app'), out = join(dir, 'dist');
/** more than the socket buffers on both ends take at once, so the browser waits for the server */
const SIZE = 24_000_000;

beforeAll(async () => {
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'src/sinter.config.js'), "import { configure, header } from '@tiaforge-ui/sinter';\nconfigure({ request: [header('X-From', () => 'middleware')] });\n");
  writeFileSync(join(root, 'index.html'), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Upload</title><link rel="icon" href="data:,"></head>
<body data-sn-state="{ to: 'ok', seen: [], log: '' }">
  <form data-sn-post="/api/{to}" data-sn-on-sn-progress="seen = [...seen, [$event.detail.loaded, $event.detail.total]]"
        data-sn-then="log = 'then ' + JSON.stringify($result)" data-sn-catch="log = 'catch ' + $error.status + ' ' + $error.message">
    <input name="title" value="Übung"><input id="file" type="file" name="file"><button id="go">Send</button>
  </form>
  <button id="empty" data-sn-on-click="to = 'empty'"></button><button id="bad" data-sn-on-click="to = 'bad'"></button><button id="cut" data-sn-on-click="to = 'cut'"></button>
  <output id="to" data-sn-text="to"></output><output id="seen" data-sn-text="JSON.stringify(seen)"></output><output id="log" data-sn-text="log"></output>
</body></html>
`);
  await build({ root, logLevel: 'silent', plugins: [sinter()], resolve: { alias, dedupe: ['@tiaforge-ui/sinter'] }, build: { outDir: out, emptyOutDir: true } });
}, 60_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

interface Sent { path: string; from: string | undefined; type: string; length: number; body: Buffer }
async function serve() {
  const sent: Sent[] = [];
  const site: Server = http((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    if (req.method !== 'POST') {
      try {
        const file = readFileSync(join(out, path === '/' ? 'index.html' : path));
        res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html').end(file);
      } catch { res.writeHead(404).end(); }
      return;
    }
    if (path === '/api/cut') { req.once('data', () => req.socket.destroy()); return; }
    const parts: Buffer[] = [];
    // (a pause after each part, so that the body takes long enough for the browser to tell about it on the way)
    req.on('data', (d: Buffer) => { parts.push(d); req.pause(); setTimeout(() => req.resume(), 4); });
    req.on('end', () => {
      const body = Buffer.concat(parts);
      sent.push({ path, from: req.headers['x-from'] as string | undefined, type: req.headers['content-type'] ?? '', length: Number(req.headers['content-length']), body });
      if (path === '/api/empty') res.writeHead(204).end();
      else if (path === '/api/bad') res.writeHead(422, { 'Content-Type': 'application/json' }).end('{"message":"Too big"}');
      else res.setHeader('Content-Type', 'application/json').end('{"id":7}');
    });
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  return { sent, at: `http://127.0.0.1:${(site.address() as { port: number }).port}`, close: () => { site.closeAllConnections(); site.close(); } };
}

for (const { name, type, executablePath } of await engines()) {
  test(`${name}: an upload tells how much of it is sent, and is otherwise the request fetch sends`, async () => {
    const s = await serve(), b = await type.launch({ executablePath });
    try {
      const p = await b.newPage(), errors: string[] = [];
      p.setDefaultTimeout(15_000);
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(s.at);
      const file = Buffer.alloc(SIZE, 'sinter');
      const send = async (to: string | null, log: string, buffer = file.subarray(0, 100_000)) => {
        if (to) { await p.locator(`#${to}`).click(); await p.waitForFunction((t) => document.querySelector('#to')?.textContent === t, to); }
        await p.locator('#file').setInputFiles({ name: 'a.bin', mimeType: 'application/octet-stream', buffer });
        await p.locator('#go').click();
        await p.waitForFunction((t) => document.querySelector('#log')?.textContent?.startsWith(t), log);
      };

      await send(null, 'then {"id":7}', file);
      const seen = JSON.parse((await p.locator('#seen').textContent())!) as Array<[number, number]>;
      const got = s.sent[0]!;
      expect(seen.length).toBeGreaterThan(1);
      expect(seen.every(([n, all], i) => all === got.length && n <= all && (!i || n >= seen[i - 1]![0]))).toBe(true);
      expect(seen.at(-1)![0]).toBe(got.length);
      expect(got.from).toBe('middleware');
      const form = await new Response(new Uint8Array(got.body), { headers: { 'Content-Type': got.type } }).formData();
      expect(form.get('title')).toBe('Übung');
      const back = form.get('file') as File;
      expect([back.name, back.size]).toEqual(['a.bin', SIZE]);
      expect(Buffer.from(await back.arrayBuffer()).equals(file)).toBe(true);

      await send('empty', 'then null');
      await send('bad', 'catch 422 Too big');
      await send('cut', 'catch 0 ');
      expect(errors).toEqual([]);
    } finally { await b.close(); s.close(); }
  }, 60_000);
}
