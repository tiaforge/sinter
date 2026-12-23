// The cross-check's worker (fold-worker.ts), as the build starts it: it loads its copy of the helpers module at once,
// and `run` gives it the pages' calls and waits for its answer. Any failure of the worker itself (it cannot start,
// a call's arguments cannot be sent, it dies) rejects, and the build runs the check on its own thread instead.
import type { FoldCall } from './fold-cross.js';
import { threadOf } from './own-worker.js';
import type { CrossAnswer, CrossJob } from './fold-worker.js';

export interface CrossWorker { run(pages: Array<[string, FoldCall[]]>): Promise<CrossAnswer>; stop(): void }

export function crossWorker(job: CrossJob): CrossWorker {
  const worker = threadOf('fold-worker', job);
  // it never keeps the process alive: a build that stops before waiting for it leaves it behind
  worker.unref();
  let failed: Error | null = null;
  const fail = (e: unknown) => { failed ??= e instanceof Error ? e : new Error(String(e)); };
  worker.on('error', fail);
  worker.on('exit', (code) => fail(new Error(`the cross-check's worker stopped (${code})`)));
  return {
    run(pages) {
      return new Promise<CrossAnswer>((resolve, reject) => {
        if (failed) return reject(failed);
        worker.once('message', (a: CrossAnswer) => { resolve(a); void worker.terminate(); });
        worker.once('error', reject);
        worker.once('exit', (code) => reject(new Error(`the cross-check's worker stopped (${code})`)));
        try { worker.postMessage(pages); } catch (e) { reject(e); void worker.terminate(); }
      });
    },
    stop() { void worker.terminate(); },
  };
}
