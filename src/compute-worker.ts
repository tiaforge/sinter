// The worker a server layer that is not JavaScript runs beside the build's compute module (docs/compute.md): the
// build writes this text, exactly, as `sinter-compute-worker.mjs` next to `sinter-compute.mjs`. It is the contract's
// own text (the server layers are tested against it): change it only with them.
export const COMPUTE_WORKER = `// Written by sinter's build next to sinter-compute.mjs. A server layer that is not JavaScript runs it
// (\`node sinter-compute-worker.mjs\`, or bun, or deno) and asks it for helper results over its pipes:
//   request   u32le n, then n bytes: u32le id, u32le fn, the JSON text \`[data, …]\` (the job's resources, in order)
//   response  u32le n, then n bytes: u32le id, u8 status, then the placeholder's JSON text (status 0),
//             or why there is none, as text (status 1)
// Requests are answered in order, one at a time. It ends when its input ends. Nothing else is written to its output.
import process from 'node:process';
import { Buffer } from 'node:buffer';
import { compute } from './sinter-compute.mjs';

// a helper's console.log must not corrupt the frames
console.log = console.info = console.debug = console.error;

const answer = (id, status, text) => {
  const body = Buffer.from(text, 'utf8'), out = Buffer.allocUnsafe(9 + body.length);
  out.writeUInt32LE(5 + body.length, 0);
  out.writeUInt32LE(id, 4);
  out.writeUInt8(status, 8);
  body.copy(out, 9);
  process.stdout.write(out);
};

let buf = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
  for (;;) {
    if (buf.length < 4) return;
    const n = buf.readUInt32LE(0);
    if (buf.length < 4 + n) return;
    const id = buf.readUInt32LE(4), fn = buf.readUInt32LE(8), text = buf.toString('utf8', 12, 4 + n);
    buf = buf.subarray(4 + n);
    try {
      const out = compute(fn, JSON.parse(text));
      if (typeof out === 'string') answer(id, 0, out); else answer(id, 1, 'no result');
    } catch (e) {
      answer(id, 1, String(e?.message ?? e));
    }
  }
});
// no exit() when the input ends: the process ends by itself once the answers still queued are written
`;
