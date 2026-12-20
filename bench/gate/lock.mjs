// The measurement lock (README: "The measurement lock"): an exclusive flock(2) on one file, held by a `flock` child
// process for this process. No side effects on import (the tests use it with their own lock files).
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync, readlinkSync, realpathSync, statSync, openSync, closeSync } from 'node:fs';

/** One lock file for every measuring process on the machine. */
export const LOCK = process.env.SINTER_GATE_LOCK ?? process.env.GATE_LOCK ?? '/tmp/sinter-gate.lock';
/** The longest the lock is held (minutes): then the holder lets it go (and the measuring process is told). */
export const MAX_HOLD_MIN = +(process.env.SINTER_GATE_LOCK_MAX_MIN ?? 90);

// The holder: started by `flock -o` once it has the lock (so the lock is `flock`'s alone: whoever kills that pid,
// the one lsof shows with W, frees it). It prints `locked` and keeps the lock until the first of: the measuring
// process closes its stdin (release(), or its exit), the measuring process is gone (checked every 2 s, in case its
// stdin pipe was kept open elsewhere), its `flock` is gone, or the maximum hold time.
const HOLDER = `
const [owner, max, file] = [+process.argv.at(-1), +process.env.SN_LOCK_MAX_MS, process.env.SN_LOCK_FILE], flock = process.ppid;
const done = (why) => { if (why) process.stderr.write('gate: lock ' + file + ' (flock pid ' + flock + ', for pid ' + owner + '): released by its holder: ' + why + '\\n'); process.exit(why ? 3 : 0); };
const alive = (p) => { try { process.kill(p, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
if (!alive(owner)) done('pid ' + owner + ' was gone before the lock was free');
process.stdout.write('locked ' + process.pid + '\\n');
process.stdin.on('end', () => done()).on('error', () => done()).resume();
setInterval(() => { if (!alive(owner)) done('pid ' + owner + ' is gone'); else if (process.ppid !== flock) done('its flock is gone'); }, 2000);
setTimeout(() => done('held for ' + max / 60000 + ' min, the maximum (SINTER_GATE_LOCK_MAX_MIN)'), max);
`;

/** The pid holding a flock(2) write lock on `file` (from /proc/locks), or null. */
export function lockHolder(file) {
  let ino; try { ino = statSync(file).ino; } catch { return null; }
  try {
    for (const l of readFileSync('/proc/locks', 'utf8').split('\n')) {
      const m = /^\d+: FLOCK\s+\S+\s+WRITE\s+(\d+)\s+[0-9a-f]+:[0-9a-f]+:(\d+)\s/.exec(l); // a waiter's line has "->" before FLOCK
      if (m && +m[2] === ino) return +m[1];
    }
  } catch { /* no /proc */ }
  return null;
}

const MARK = 'sinter-gate-lock-holder-for';
const cmdline = (pid) => { try { return readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean); } catch { return null; } };
/** "pid N (its command), for M min"; for a takeLock holder, the process it holds the lock for. */
export const describe = (pid) => {
  if (!pid) return 'unknown holder';
  const c = cmdline(pid);
  if (c?.includes(MARK)) { const o = +c.at(-1); return `pid ${o} (${(cmdline(o) ?? ['gone']).join(' ').slice(0, 160)}; its flock pid ${pid}${age(pid)})`; }
  return `pid ${pid} (${(c ?? ['gone']).join(' ').slice(0, 160)}${age(pid)})`;
};
const age = (pid) => {
  let age = '';
  try {
    const start = +readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ')[19], up = +readFileSync('/proc/uptime', 'utf8').split(' ')[0];
    age = `, for ${Math.round((up - start / 100) / 60)} min`; // clock ticks: 100 on Linux
  } catch { /* gone */ }
  return age;
};

/** Whether this process has `file` open already: started under `flock <file> …`, whose lock it then shares. */
function inherited(file) {
  try {
    const want = realpathSync(file);
    return readdirSync('/proc/self/fd').some((fd) => { try { return readlinkSync(`/proc/self/fd/${fd}`) === want; } catch { return false; } });
  } catch { return false; }
}

const held = new Map(); // file -> count: this process holds it already (a nested takeLock)

/**
 * Takes the lock on `file`: waits for other holders (says who, at once and every 5 min), logs the pids when it is
 * taken and released. Returns release() (the lock also goes when this process exits). Options: `log` (default
 * console.error), `waiting` (a message for the wait, instead of the default; or a function returning one, as before:
 * `takeLock(file, () => log('…'))`), `maxMin` (the maximum hold, default SINTER_GATE_LOCK_MAX_MIN or 90; at it the
 * holder lets go and `onLost` is called, default: a warning).
 *
 * The lock is not taken again (and release() does nothing) when this process has it already: a nested takeLock, or
 * a process started under `flock <file> …` (README), whose flock(2) on a new open of the file would otherwise wait
 * for itself forever.
 */
export async function takeLock(file = LOCK, opts = {}) {
  if (typeof opts === 'function') opts = { waiting: opts };
  const { log = console.error, maxMin = MAX_HOLD_MIN, onLost } = opts;
  const say = (m) => log(`gate: ${m}`);
  if (held.has(file) || inherited(file)) {
    say(`lock ${file}: pid ${process.pid} has it already (${held.has(file) ? 'taken earlier in this process' : 'it runs under flock'}): not taking it again`);
    held.set(file, (held.get(file) ?? 0) + 1);
    return () => { const n = held.get(file) - 1; if (n > 0) held.set(file, n); else held.delete(file); };
  }
  try { closeSync(openSync(file, 'a')); } catch { /* flock reports it */ }
  const t0 = Date.now();
  const child = spawn('flock', ['-o', file, process.execPath, '-e', HOLDER, MARK, String(process.pid)], {
    stdio: ['pipe', 'pipe', 'inherit'],
    env: { ...process.env, SN_LOCK_MAX_MS: String(Math.round(maxMin * 60_000)), SN_LOCK_FILE: file },
  });
  let got = false, released = false, out = '';
  const waitMsg = () => {
    if (typeof opts.waiting === 'function') return opts.waiting();
    say(opts.waiting ?? `waiting for the measurement lock ${file}: held by ${describe(lockHolder(file))} (pid ${process.pid} waits, flock pid ${child.pid})…`);
  };
  let timer;
  try {
    await new Promise((ok, fail) => {
      let n = 0;
      timer = setInterval(() => {
        // Not only the `locked` line: if /proc/locks says our flock has it, the lock is ours (a lost line must not
        // leave this process waiting while its own child holds the lock). The holder prints the line right after
        // flock(2), so give it 10 s first.
        const h = lockHolder(file);
        if (h === child.pid && ++n >= 20) { stop(); say(`lock ${file}: /proc/locks says flock pid ${child.pid} holds it, but its holder said nothing for 10 s: taking it as ours`); ok(); }
        else if (h !== child.pid) n = 0;
      }, 500);
      const first = setTimeout(waitMsg, 1000), every = setInterval(waitMsg, 300_000);
      const stop = () => { clearTimeout(first); clearInterval(every); };
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (d) => { out += d; if (/^locked/m.test(out)) { stop(); ok(); } });
      child.once('error', (e) => { stop(); fail(new Error(`flock: ${e.message}: is util-linux flock installed?`)); });
      child.once('exit', (c, s) => { stop(); fail(new Error(`flock exited (${c ?? s}) before the lock ${file} was taken${out ? `: ${out.trim()}` : ''}`)); });
    });
  } finally { clearInterval(timer); }
  got = true; held.set(file, 1);
  child.removeAllListeners('exit');
  child.once('exit', (c) => {
    if (released) return;
    held.delete(file);
    const why = `lock ${file} lost after ${Math.round((Date.now() - t0) / 1000)} s (its holder exited, ${c}): measurements from here on are not protected`;
    if (onLost) onLost(why); else say(`WARNING ${why}`);
  });
  child.stdin.on('error', () => {}); // holder gone: reported by 'exit'
  const waited = Date.now() - t0;
  say(`lock ${file} taken by pid ${process.pid} (flock pid ${child.pid})${waited > 1500 ? ` after ${Math.round(waited / 1000)} s` : ''}; held at most ${maxMin} min`);
  const t1 = Date.now();
  return () => {
    if (released || !got) return;
    released = true; held.delete(file);
    child.stdin.end();
    say(`lock ${file} released by pid ${process.pid} after ${Math.round((Date.now() - t1) / 1000)} s`);
  };
}
