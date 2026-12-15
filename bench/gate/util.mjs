// Small shared parts: paths, the work directory, the measurement lock, statistics.
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = dirname(fileURLToPath(import.meta.url));
/** The checkout this harness runs from (a worktree or the main checkout). */
export const REPO = resolve(HERE, '../..');
/** Shared between worktrees and agents: builds of git refs (main), the TLS certificate, results. */
export const WORK = process.env.GATE_WORK ?? '/tmp/sinter-gate';
/** One lock file for every measuring process on the machine (see README: "The measurement lock"). */
export const LOCK = process.env.GATE_LOCK ?? '/tmp/sinter-gate.lock';
mkdirSync(WORK, { recursive: true });

// localhost never goes through the container's proxy
for (const k of ['NO_PROXY', 'no_proxy']) process.env[k] = ['localhost', '127.0.0.1', '::1', process.env[k]].filter(Boolean).join(',');

/** The main checkout: the one whose .git the current checkout shares (it holds the installed node_modules). */
export function mainCheckout() {
  if (process.env.SINTER_CHECKOUT) return process.env.SINTER_CHECKOUT;
  const common = execFileSync('git', ['-C', REPO, 'rev-parse', '--path-format=absolute', '--git-common-dir']).toString().trim();
  return dirname(common);
}

export const loadavg = () => { try { return readFileSync('/proc/loadavg', 'utf8').split(' ').slice(0, 3).join(' '); } catch { return '?'; } };

/**
 * Takes the measurement lock: `flock` in a child process holds it until release() or until this process exits (its
 * stdin closes). Waits for other holders (prints who is waiting). Returns release().
 */
export async function takeLock(file = LOCK, log = console.error) {
  const child = spawn('flock', [file, 'sh', '-c', 'echo locked; read x'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const t0 = Date.now();
  const timer = setTimeout(() => log(`gate: waiting for the measurement lock ${file} (another measurement is running)…`), 1000);
  await new Promise((ok, fail) => {
    child.stdout.once('data', ok);
    child.once('exit', (c) => fail(new Error(`flock exited (${c}): is util-linux flock installed?`)));
  });
  clearTimeout(timer);
  child.removeAllListeners('exit');
  if (Date.now() - t0 > 1500) log(`gate: got the lock after ${Math.round((Date.now() - t0) / 1000)} s`);
  return () => { child.stdin.end(); };
}

export function median(a) {
  const s = a.filter((x) => x != null && !Number.isNaN(x)).sort((x, y) => x - y), m = s.length >> 1;
  return s.length === 0 ? null : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
export const workDir = (...p) => { const d = join(WORK, ...p); mkdirSync(d, { recursive: true }); return d; };

/** The share of CPU time busy over `ms` (all CPUs, from /proc/stat). */
export async function cpuBusy(ms = 300) {
  const read = () => { const f = readFileSync('/proc/stat', 'utf8').split('\n')[0].trim().split(/\s+/).slice(1).map(Number); return [f[3] + f[4], f.reduce((a, b) => a + b, 0)]; };
  const [i0, t0] = read(); await sleep(ms); const [i1, t1] = read();
  return t1 > t0 ? 1 - (i1 - i0) / (t1 - t0) : 0;
}

/**
 * Before a load: waits until at most `max` of the CPU time is busy (other agents' builds and tests do not take the
 * lock), at most `maxWait` ms. Returns the busy share it saw last.
 */
export async function waitQuiet(max, maxWait = 120_000) {
  const t0 = Date.now(); let b;
  while ((b = await cpuBusy()) > max && Date.now() - t0 < maxWait) await sleep(700);
  return +b.toFixed(2);
}
