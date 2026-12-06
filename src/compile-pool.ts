// A SPIKE, off unless `SN_COMPILE_WORKERS=<n>`: a build's pages compiled in worker
// threads. Each worker resolves the app's Vite config itself and so holds a whole instance of the plugin (its project,
// content, helpers, kept templates, units); the build's thread sends it a page (`PoolJob`) and takes the compile's
// result back (`PoolAnswer`), and keeps everything the build keeps of a page, as without the pool.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fork } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import type { CompileResult, LaterData, StyleSheet } from './compiler/index.js';
import type { FoldArg } from './compiler/types.js';

export interface PoolJob {
  file: string; html: string;
  styles?: StyleSheet[]; lineHeights?: Map<string, number>; zeros?: Map<string, number | null>; minifyStyles?: StyleSheet[];
  late: boolean; prefetch: string | null; prefetchOther: string | null;
}
/** a call that folded: the page it is logged under, its key, arguments, the hash of its result, its id */
export type PoolFold = [page: string, key: string, args: FoldArg[], hash: string, id: number];
export interface PoolAnswer { out: CompileResult; folds: PoolFold[]; later: LaterData | null; ms: number; /** `SN_COMPILE_WORKERS_LOG=1`: the serialized sizes of `out` and `folds` */ bytes?: [number, number] }
export interface PoolSetup { root: string; configFile: string; mode: string; base: string; outDir: string; sourcemap: boolean | 'inline' | 'hidden'; /** the build's instance's (vite.ts `headMark`) */ headMark: string }
export interface CompilePool {
  /** the page's compile from a worker, or `'here'`: the build's thread is free and compiles this one itself, now */
  compile(job: PoolJob): Promise<PoolAnswer | 'here'>;
  stop(): void;
  /** what the pool did, for `SN_COMPILE_WORKERS_LOG=1` */
  stats(): { workers: number; startedAt: number; ready: number[]; pages: number[]; compileMs: number[]; here: number; firstJob: number; lastAnswer: number; outKb: number; foldsKb: number; p50: number; kind: string };
}
type Pending = { job: PoolJob; resolve(a: PoolAnswer | 'here'): void; reject(e: Error): void };

/** how many pages a worker holds at once: one compiling, one waiting, so it never idles while the build's thread is busy */
const WINDOW = 2;

/**
 * null where the pool cannot run: no built worker beside this file (the plugin run from its sources). `mainToo`: the
 * build's thread compiles pages as well, one at a time between the workers' messages, from the same queue (so pages
 * compile while the workers start, and a small site is done before they are ready).
 */
export function compilePool(n: number, setup: PoolSetup, mainToo: boolean, procs = false): CompilePool | null {
  const entry = new URL('./compile-worker.js', import.meta.url);
  if (!existsSync(fileURLToPath(entry))) return null;
  const t0 = performance.now();
  const queue: Pending[] = [];
  const each: number[] = [];
  let seq = 0, stopped = false, firstJob = 0, lastAnswer = 0, here = 0, hereRunning = false, outBytes = 0, foldBytes = 0;
  const workers = Array.from({ length: n }, (_, i) => {
    // (`procs`: child processes instead of threads, the same messages over IPC with V8's serialization)
    const worker: Port = procs ? processPort(fileURLToPath(entry), setup) : threadPort(entry, setup);
    const w = { worker, busy: new Map<number, Pending>(), ok: true, ready: 0, pages: 0, ms: 0, index: i };
    const down = (e: Error) => {
      if (!w.ok) return;
      w.ok = false;
      // its pages go to the others; with none left, they fail (the build's thread then compiles them itself)
      const mine = [...w.busy.values()];
      w.busy.clear();
      queue.unshift(...mine);
      if (workers.some((x) => x.ok)) pump(); else for (const p of queue.splice(0)) p.reject(e);
    };
    w.worker.on('message', (m: { ready?: number; failed?: string; id?: number; answer?: PoolAnswer; error?: { message: string; stack?: string; pool?: boolean } }) => {
      if (m.ready !== undefined) { w.ready = Math.round(performance.now() - t0); return; }
      if (m.failed !== undefined) { down(new PoolDown(m.failed)); return; }
      const p = w.busy.get(m.id!);
      if (!p) return;
      w.busy.delete(m.id!);
      if (m.error) { const e = new Error(m.error.message); if (m.error.stack) e.stack = m.error.stack; p.reject(e); } else { w.pages++; w.ms += m.answer!.ms; each.push(m.answer!.ms); outBytes += m.answer!.bytes?.[0] ?? 0; foldBytes += m.answer!.bytes?.[1] ?? 0; lastAnswer = Math.round(performance.now() - t0); p.resolve(m.answer!); }
      pump();
    });
    w.worker.on('error', (e) => down(new PoolDown(String((e as Error)?.message ?? e))));
    w.worker.on('exit', (code) => { if (!stopped) down(new PoolDown(`a compile worker stopped (${code})`)); });
    return w;
  });
  function pump() {
    while (queue.length) {
      const w = workers.filter((x) => x.ok && x.busy.size < WINDOW).sort((a, b) => a.busy.size - b.busy.size)[0];
      if (!w) return;
      const p = queue.shift()!, id = seq++;
      w.busy.set(id, p);
      try { w.worker.postMessage({ id, job: p.job }); } catch (e) { w.busy.delete(id); p.reject(e as Error); }
    }
  }
  /** the build's thread takes pages too: each resolves `'here'`, compiles in the caller's continuation, and the loop yields to the workers' messages before the next */
  async function mainLoop() {
    if (hereRunning) return;
    hereRunning = true;
    // (first the workers' windows: what is left in the queue is what nobody has started)
    await new Promise((r) => setImmediate(r));
    while (queue.length && !stopped) {
      here++;
      queue.shift()!.resolve('here');
      await new Promise((r) => setImmediate(r));
    }
    hereRunning = false;
  }
  return {
    compile(job) {
      return new Promise<PoolAnswer | 'here'>((resolve, reject) => {
        if (!workers.some((x) => x.ok)) return reject(new PoolDown('no compile worker is running'));
        firstJob ||= Math.round(performance.now() - t0);
        queue.push({ job, resolve, reject });
        pump();
        if (mainToo && queue.length) void mainLoop();
      });
    },
    stop() { stopped = true; for (const w of workers) void w.worker.terminate(); },
    stats: () => ({ kind: procs ? 'processes' : 'threads', p50: +([...each].sort((a, b) => a - b)[each.length >> 1] ?? 0).toFixed(1), workers: n, startedAt: Math.round(t0), firstJob, lastAnswer, here, outKb: Math.round(outBytes / 1024), foldsKb: Math.round(foldBytes / 1024), ready: workers.map((w) => w.ready), pages: workers.map((w) => w.pages), compileMs: workers.map((w) => Math.round(w.ms)) }),
  };
}

/** a worker as the pool drives it: a thread or a child process */
interface Port { postMessage(m: unknown): void; on(event: 'message', f: (m: never) => void): void; on(event: 'error', f: (e: unknown) => void): void; on(event: 'exit', f: (code: number | null) => void): void; terminate(): unknown }
function threadPort(entry: URL, setup: PoolSetup): Port {
  const w = new Worker(entry, { workerData: setup });
  w.unref();
  return w as unknown as Port;
}
function processPort(entry: string, setup: PoolSetup): Port {
  const c = fork(entry, [], { serialization: 'advanced', env: { ...process.env, SN_COMPILE_SETUP: JSON.stringify(setup) }, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  c.unref();
  (c.channel as { unref?(): void } | undefined)?.unref?.();
  return { postMessage: (m) => { c.send(m as never); }, on: (event: string, f: (x: unknown) => void) => { c.on(event, f); }, terminate: () => c.kill() } as Port;
}

/** the pool itself failed (not a page's compile): the build's thread compiles the page */
export class PoolDown extends Error {}
