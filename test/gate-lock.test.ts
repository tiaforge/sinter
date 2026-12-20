// The measurement lock of bench/gate (lock.mjs), on lock files of its own (never the machine's /tmp/sinter-gate.lock).
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
// @ts-expect-error plain JS module of the gate
import { takeLock, lockHolder } from '../bench/gate/lock.mjs';

const LOCK_MJS = resolve(__dirname, '../bench/gate/lock.mjs');
const hasFlock = (() => { try { execFileSync('flock', ['--version'], { stdio: 'ignore' }); return existsSync('/proc/locks'); } catch { return false; } })();
const dir = mkdtempSync(join(tmpdir(), 'sinter-lock-test-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
const lockFile = () => join(dir, `l${n++}.lock`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => boolean, ms = 8000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timed out'); await sleep(50); } };
/** A node process that takes the lock, prints `held`, and keeps it (until killed). */
const holder = (file: string, pre: string[] = []) => {
  const code = `import(${JSON.stringify(LOCK_MJS)}).then(async (m) => { await m.takeLock(${JSON.stringify(file)}, { log() {} }); console.log('held'); setInterval(() => {}, 1e6); });`;
  const [cmd, ...args] = [...pre, process.execPath, '-e', code];
  const p = spawn(cmd!, args, { stdio: ['ignore', 'pipe', 'ignore'] });
  const held = new Promise<void>((ok) => p.stdout!.on('data', (d) => { if (String(d).includes('held')) ok(); }));
  return { p, held };
};

describe.skipIf(!hasFlock)('takeLock', () => {
  test('one holder at a time; says who holds it; logs the pids when taken and released', async () => {
    const file = lockFile(), logs: string[] = [], log = (m: string) => logs.push(m);
    const h = holder(file);
    await h.held;
    let got = false;
    const p = takeLock(file, { log }).then((r: () => void) => { got = true; return r; });
    await sleep(1300);
    expect(got).toBe(false);
    expect(logs.find((l) => l.includes('waiting for the measurement lock'))).toContain(`held by pid ${h.p.pid} `);
    h.p.kill();
    const r = await p;
    expect(logs.at(-1)).toContain(`taken by pid ${process.pid}`);
    r();
    expect(logs.at(-1)).toContain(`released by pid ${process.pid}`);
    await until(() => lockHolder(file) === null);
  });

  test('a holder that dies (SIGKILL) frees the lock', async () => {
    const file = lockFile(), h = holder(file);
    await h.held;
    h.p.kill('SIGKILL');
    const t = Date.now(), r = await takeLock(file, { log() {} });
    expect(Date.now() - t).toBeLessThan(5000);
    r();
  });

  test('the holder lets go after the maximum hold time, and says so', async () => {
    const file = lockFile(), lost: string[] = [];
    const r = await takeLock(file, { log() {}, maxMin: 0.02, onLost: (m: string) => lost.push(m) });
    await until(() => lost.length > 0);
    expect(lost[0]).toMatch(/lost after \d+ s/);
    expect(lockHolder(file)).toBe(null);
    r();
  });

  test('a nested takeLock in the same process does not wait for itself', async () => {
    const file = lockFile(), logs: string[] = [];
    const r1 = await takeLock(file, { log: (m: string) => logs.push(m) });
    const r2 = await takeLock(file, { log: (m: string) => logs.push(m) });
    expect(logs.at(-1)).toMatch(/has it already/);
    r2();
    expect(lockHolder(file)).toBeTypeOf('number'); // the outer one still holds it
    r1();
    await until(() => lockHolder(file) === null);
  });

  test('a process started under `flock <file>` does not wait for its own lock', async () => {
    const file = lockFile(), h = holder(file, ['flock', file]);
    await Promise.race([h.held, sleep(8000).then(() => { throw new Error('deadlock: waits for its own flock'); })]);
    h.p.kill('SIGKILL');
  });
});
