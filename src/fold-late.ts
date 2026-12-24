// The cross-check's worker (fold-worker.ts), as the build starts it: it loads its copy of the helpers module at once,
// and `run` gives it the pages' calls and waits for its answer. Any failure of the worker itself (it cannot start,
// a call's arguments cannot be sent, it dies) rejects, and the build runs the check on its own thread instead.
import type { FoldCall } from './fold-cross.js';
import { threadOf } from './own-worker.js';
import type { CrossAnswer, CrossJob } from './fold-worker.js';

export interface CrossWorker { run(pages: Array<[string, FoldCall[]]>): Promise<CrossAnswer>; stop(): void }

/** pages enough to split among threads: each loads the helpers, and is slow until it is warm */
const MANY = 300;

/**
 * The check in one worker, which starts now, or for a large site compiled in threads (`threads`) in two, the second when
 * the calls are there and those threads have ended (a third made the rest of the build wait longer than it saved). Each has a
 * fresh copy of the module and every other page, in reverse order: nearer to the browser, where each page has a copy of
 * its own, than one copy for all.
 */
export function crossWorkers(job: CrossJob, threads: boolean): CrossWorker {
  const first = crossWorker(job);
  return {
    async run(pages) {
      const n = pages.length < MANY || !threads ? 1 : 2;
      const parts = Array.from({ length: n }, (_, i) => pages.filter((_, j) => j % n === i));
      const answers = await Promise.all(parts.map((p, i) => (i ? crossWorker(job) : first).run(p)));
      const bad = [];
      for (const a of answers) { if ('error' in a) return a; bad.push(...a.bad); }
      // (as one copy reports them: the pages in reverse order)
      const at = new Map(n > 1 && bad.length ? pages.map(([page], i) => [page, i]) : []);
      return { bad: n > 1 ? bad.sort((a, b) => at.get(b.page)! - at.get(a.page)!) : bad };
    },
    stop: first.stop,
  };
}

function crossWorker(job: CrossJob): CrossWorker {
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
