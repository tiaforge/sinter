// The build's cross-check (fold-cross.ts) in a worker thread: it loads its fresh copy of the helpers module as the
// build starts, while the pages compile, and runs the pages' calls when the build has them (at its `buildEnd`), while
// Vite writes the pages; the build waits for it after Vite's HTML step (vite.ts, `SN_CROSS_LATE`). A copy of its own
// in a thread of its own: what the build's instance kept is not there, as in a fresh instance on the main thread.
// For a compiler that calls helpers away from the build's thread (`PageCompiler.helperThread`) it serves them while the
// pages compile, and loads the fresh copy after that: one thread, which loads Vite once.
import { parentPort, workerData } from 'node:worker_threads';
import { crossCheck, hashOf, type CrossMismatch, type FoldCall } from './fold-cross.js';
import { importModule } from './helpers-node.js';

export interface CrossJob { root: string; helpersFile: string; configFile?: string | false; mode?: string; alias?: unknown; serve?: { module: string; id: number } }
/** what the module of `serve` exports: it calls the helpers of the pages compiled with this `id` here from then on */
export interface HelperServer { serve(helpers: Record<string, unknown>, id: number, hashOf: (result: string) => string): void }
/** the worker's answer: the differences, or why the fresh copy could not be loaded */
export type CrossAnswer = { bad: CrossMismatch[] } | { error: string };

const job = workerData as CrossJob;
type Loaded = { module: Record<string, unknown> } | { error: string };
const load = (): Promise<Loaded> => importModule({
  root: job.root, fresh: true,
  ...(job.configFile !== undefined ? { configFile: job.configFile } : {}), ...(job.mode ? { mode: job.mode } : {}), ...(job.alias ? { alias: job.alias } : {}),
}, job.helpersFile).then((module) => ({ module }), (e) => ({ error: (e as Error)?.message ?? String(e) }));
let loaded = load();
if (job.serve) {
  const { module, id } = job.serve, first = loaded;
  // (without it, or if the helpers do not load here, they are called on the build's thread)
  void Promise.all([first, import(module) as Promise<HelperServer>]).then(([l, { serve }]) => { if ('module' in l) serve(l.module, id, hashOf); }).catch(() => {});
}

parentPort!.on('message', async (pages: Array<[string, FoldCall[]]>) => {
  // (the copy that served has kept what a helper keeps)
  if (job.serve) loaded = load();
  const l = await loaded;
  const answer: CrossAnswer = 'error' in l ? { error: l.error } : { bad: crossCheck(l.module, pages) };
  parentPort!.postMessage(answer);
});
