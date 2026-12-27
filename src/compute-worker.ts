// The worker a server layer that is not JavaScript runs beside the build's compute module (docs/compute.md): the
// build writes this text, exactly, as `sinter-compute-worker.mjs` next to `sinter-compute.mjs`. It is the contract's
// own text (the server layers are tested against it): change it only with them.
export const COMPUTE_WORKER = `// Written by sinter's build next to sinter-compute.mjs. A server layer that is not JavaScript runs it
// (\`node sinter-compute-worker.mjs\`, or bun, or deno) and asks it for helper results over its pipes:
//   request   u32le n, then n bytes: u32le id, u32le fn, the JSON text \`[data, …]\` (the job's resources, in order)
//   response  u32le n, then n bytes: u32le id, u8 status, then the placeholder's JSON text (status 0),
//             or why there is none, as text (status 1)
// Requests are answered in order, one at a time. It ends when its input ends. Nothing else is written to its output.
// With \`--kept\` after its name, the server keeps the results: the module does not keep them as well.
import process from 'node:process';
import { Buffer } from 'node:buffer';
import { Console } from 'node:console';
import { compute } from './sinter-compute.mjs';

// a helper's console.log (or dir, table, trace…) must not corrupt the frames: all of the console writes to stderr
const toErr = new Console({ stdout: process.stderr, stderr: process.stderr });
for (const k of Object.keys(console)) if (typeof console[k] === 'function' && typeof toErr[k] === 'function') console[k] = toErr[k].bind(toErr);

// what a helper threw, as text; never throws itself (it may have thrown anything: a Symbol, an object without a prototype)
const why = (e) => {
  try { return String(e?.message ?? e); } catch {}
  try { return String(e); } catch {}
  return 'threw a value that is not an Error';
};
const report = (what, e) => { try { console.error(\`sinter-compute-worker: \${what}: \${why(e)}\`); } catch {} };
// a stray error (a helper's promise that rejects later, a timer that throws) is reported, and the worker goes on
process.on('unhandledRejection', (e) => report('a promise rejected', e));
process.on('uncaughtException', (e) => report('an error', e));
process.stderr.on?.('error', () => {});

const answer = (id, status, text) => {
  const body = Buffer.from(text, 'utf8'), out = Buffer.allocUnsafe(9 + body.length);
  out.writeUInt32LE(5 + body.length, 0);
  out.writeUInt32LE(id, 4);
  out.writeUInt8(status, 8);
  body.copy(out, 9);
  process.stdout.write(out);
};

const kept = process.argv.includes('--kept');

// one request's n bytes: its answer
const run = (req) => {
  // shorter than its header: no id to answer (the layers never send one); skipped, the next frame is in sync
  if (req.length < 4) return report('skipped a request', \`\${req.length} bytes, shorter than its id\`);
  const id = req.readUInt32LE(0);
  if (req.length < 8) return answer(id, 1, \`a request of \${req.length} bytes, shorter than its header\`);
  let status = 1, text;
  try {
    const out = compute(req.readUInt32LE(4), JSON.parse(req.toString('utf8', 8)), kept);
    if (typeof out === 'string') { status = 0; text = out; }
    else if (out != null && typeof out.then === 'function') { text = 'no result (the helper returned a promise)'; Promise.resolve(out).catch(() => {}); }
    else text = 'no result';
  } catch (e) {
    status = 1; text = why(e);
  }
  answer(id, status, text);
};

// the input as it comes, joined once a whole frame is in (joining at each chunk would copy a large one many times)
let chunks = [], have = 0, want = 4;
process.stdin.on('data', (chunk) => {
  chunks.push(chunk); have += chunk.length;
  if (have < want) return;
  let buf = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, have);
  for (;;) {
    if (buf.length < 4) { want = 4; break; }
    const n = buf.readUInt32LE(0);
    if (buf.length < 4 + n) { want = 4 + n; break; }
    const req = buf.subarray(4, 4 + n);
    buf = buf.subarray(4 + n);
    try { run(req); } catch (e) { report('a request', e); }
  }
  chunks = buf.length ? [buf] : []; have = buf.length;
});
// no exit() when the input ends: the process ends by itself once the answers still queued are written
`;
