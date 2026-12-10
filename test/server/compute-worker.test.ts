// @vitest-environment node
// sinter-compute-worker.mjs (src/compute-worker.ts, docs/compute.md): the build's text, run as a child process the way
// the Rust and .NET layers run it, beside a stand-in compute module, on Node and (when installed) Bun. Frames split
// anywhere, frames too short for their header, helpers that throw what is not an Error, async helpers and stray errors,
// a helper's console output, a large frame in many chunks: the worker answers in order and keeps running.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { COMPUTE_WORKER } from '../../src/compute-worker.js';

// job 0 echoes its data; 1 throws an object without a prototype; 2 a Symbol; 3 an object whose `message` and
// `toString` throw; 4 returns a promise that rejects; 5 throws later, from a timer; 6 writes with every console
// method; 7 returns its data's length as text (for a large request); 8 has no result
const MODULE = `export function compute(fn, data) {
  if (fn === 0) return JSON.stringify({ k: 'k', v: data });
  if (fn === 1) throw Object.create(null);
  if (fn === 2) throw Symbol('s');
  if (fn === 3) throw { get message() { throw new Error('getter'); }, toString() { throw new Error('toString'); } };
  if (fn === 4) return Promise.reject(new Error('later'));
  if (fn === 5) { setTimeout(() => { throw Object.create(null); }, 1); Promise.reject(Symbol('stray')); return '{"k":"k","v":5}'; }
  if (fn === 6) { console.log('log'); console.info('info'); console.debug('debug'); console.dir({ a: 1 }); console.table([1]); console.trace('trace'); console.group('g'); console.count(); return '{"k":"k","v":6}'; }
  if (fn === 7) return JSON.stringify({ k: 'k', v: data[0].length });
  return null;
}
`;
const dir = mkdtempSync(join(tmpdir(), 'sinter-worker-'));
writeFileSync(join(dir, 'sinter-compute-worker.mjs'), COMPUTE_WORKER);
writeFileSync(join(dir, 'sinter-compute.mjs'), MODULE);

const bun = spawnSync('bun', ['--version'], { stdio: 'ignore' }).status === 0;
const runtimes = [process.execPath, ...(bun ? ['bun'] : [])];

const frame = (id: number, fn: number, json: string | Buffer) => {
  const body = typeof json == 'string' ? Buffer.from(json, 'utf8') : json, b = Buffer.alloc(12 + body.length);
  b.writeUInt32LE(8 + body.length, 0); b.writeUInt32LE(id, 4); b.writeUInt32LE(fn, 8); body.copy(b, 12);
  return b;
};
/** `n` as a frame's length, then `body`: a frame the layers never send */
const raw = (n: number, body: number[] = []) => { const b = Buffer.alloc(4 + body.length); b.writeUInt32LE(n, 0); Buffer.from(body).copy(b, 4); return b; };
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

type Answer = [id: number, status: number, text: string];
/** the worker on `runtime`, fed by `feed`; its answers once its input has ended and it has exited, and its stderr */
async function worker(runtime: string, feed: (write: (b: Buffer) => void) => Promise<void>) {
  const child = spawn(runtime, [join(dir, 'sinter-compute-worker.mjs')], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] });
  const out: Buffer[] = [];
  let err = '';
  child.stdout.on('data', (c: Buffer) => out.push(c));
  child.stderr.on('data', (c: Buffer) => { err += c; });
  const exited = new Promise<number | null>((ok) => child.on('close', (code) => ok(code)));
  await feed((b) => child.stdin.write(b));
  child.stdin.end();
  const code = await exited;
  const buf = Buffer.concat(out), answers: Answer[] = [];
  for (let at = 0; at < buf.length;) {
    const n = buf.readUInt32LE(at);
    expect(at + 4 + n, 'a whole frame').toBeLessThanOrEqual(buf.length);
    answers.push([buf.readUInt32LE(at + 4), buf.readUInt8(at + 8), buf.toString('utf8', at + 9, at + 4 + n)]);
    at += 4 + n;
  }
  return { code, answers, err };
}

for (const runtime of runtimes) {
  const on = runtime == 'bun' ? 'bun' : 'node';

  test(`${on}: frames split anywhere, several in one chunk; answered in order`, async () => {
    const all = Buffer.concat([frame(1, 0, '[1]'), frame(2, 0, '[2]'), frame(3, 0, '["é"]'), frame(4, 8, '[4]')]);
    const { code, answers } = await worker(runtime, async (write) => {
      let at = 0;
      for (const k of [1, 2, 3, 10, 1, 7]) { write(all.subarray(at, at + k)); at += k; await sleep(10); }
      write(all.subarray(at));
    });
    expect(code).toBe(0);
    expect(answers).toEqual([[1, 0, '{"k":"k","v":[1]}'], [2, 0, '{"k":"k","v":[2]}'], [3, 0, '{"k":"k","v":["é"]}'], [4, 1, 'no result']]);
  }, 30_000);

  test(`${on}: a frame too short for its header is skipped (no id) or answered (an id), and the next is in sync`, async () => {
    const { code, answers, err } = await worker(runtime, async (write) => {
      write(raw(0)); write(raw(3, [9, 9, 9])); write(raw(4, [7, 0, 0, 0])); write(raw(7, [8, 0, 0, 0, 1, 2, 3]));
      write(frame(5, 0, '[5]'));
    });
    expect(code).toBe(0);
    expect(answers).toEqual([[7, 1, 'a request of 4 bytes, shorter than its header'], [8, 1, 'a request of 7 bytes, shorter than its header'], [5, 0, '{"k":"k","v":[5]}']]);
    expect(err).toContain('skipped a request: 0 bytes');
    expect(err).toContain('skipped a request: 3 bytes');
  }, 30_000);

  test(`${on}: a helper that throws what is not an Error, returns a promise, or leaves an error behind: an answer, and the worker goes on`, async () => {
    const { code, answers, err } = await worker(runtime, async (write) => {
      for (const [id, fn] of [[1, 1], [2, 2], [3, 3], [4, 4], [5, 5]]) write(frame(id!, fn!, '[1]'));
      await sleep(100);
      write(frame(6, 0, '[6]'));
      write(frame(7, 0, '[nope'));
    });
    expect(code).toBe(0);
    expect(answers.slice(0, 6)).toEqual([
      [1, 1, 'threw a value that is not an Error'],
      [2, 1, 'Symbol(s)'],
      [3, 1, 'threw a value that is not an Error'],
      [4, 1, 'no result (the helper returned a promise)'],
      [5, 0, '{"k":"k","v":5}'],
      [6, 0, '{"k":"k","v":[6]}'],
    ]);
    expect(answers[6]!.slice(0, 2)).toEqual([7, 1]);
    // the stray ones are reported on stderr
    expect(err).toContain('sinter-compute-worker: a promise rejected: Symbol(stray)');
    expect(err).toContain('sinter-compute-worker: an error: threw a value that is not an Error');
  }, 30_000);

  test(`${on}: a helper's console output goes to stderr, never into the frames`, async () => {
    const { code, answers, err } = await worker(runtime, async (write) => { write(frame(1, 6, '[1]')); write(frame(2, 0, '[2]')); });
    expect(code).toBe(0);
    expect(answers).toEqual([[1, 0, '{"k":"k","v":6}'], [2, 0, '{"k":"k","v":[2]}']]);
    for (const s of ['log', 'info', 'debug', '{ a: 1 }', 'Values']) expect(err).toContain(s);
  }, 30_000);

  test(`${on}: a 32 MB request in many chunks is joined once, not at each chunk`, async () => {
    const big = frame(1, 7, JSON.stringify(['x'.repeat(32 << 20)]));
    let t = 0;
    const { code, answers } = await worker(runtime, async (write) => {
      await sleep(200); // the worker has started
      t = performance.now();
      for (let at = 0; at < big.length; at += 65536) write(big.subarray(at, at + 65536));
      write(frame(2, 0, '[2]'));
    });
    const ms = performance.now() - t;
    expect(code).toBe(0);
    expect(answers).toEqual([[1, 0, `{"k":"k","v":${32 << 20}}`], [2, 0, '{"k":"k","v":[2]}']]);
    // joined at each chunk this took about 6 s on Node (0.1 s joined once); well under, with room for a busy machine
    expect(ms).toBeLessThan(3000);
  }, 60_000);
}
