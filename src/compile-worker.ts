// A SPIKE (compile-pool.ts): one of the pool's workers. It resolves the app's Vite config as the build did, which
// gives it the app's instance of the plugin with its options, and compiles the pages it is sent with it.
import { parentPort, workerData } from 'node:worker_threads';
import { resolveConfig } from 'vite';
import type { PoolAnswer, PoolJob, PoolSetup } from './compile-pool.js';

interface WorkerApi { init(setup: PoolSetup): Promise<void>; compile(job: PoolJob): Promise<PoolAnswer> }

// (a thread of the build's process, or a child process: `SN_COMPILE_SETUP`)
const child = !parentPort;
const setup = (child ? JSON.parse(process.env.SN_COMPILE_SETUP!) : workerData) as PoolSetup;
const post = (m: unknown) => { if (child) process.send!(m); else parentPort!.postMessage(m); };
const ready: Promise<WorkerApi> = (async () => {
  const config = await resolveConfig({ root: setup.root, configFile: setup.configFile, mode: setup.mode, base: setup.base, logLevel: 'silent', build: { outDir: setup.outDir, sourcemap: setup.sourcemap } }, 'build', setup.mode);
  const api = (config.plugins.find((p) => p.name === 'sinter')?.api as { worker?: WorkerApi } | undefined)?.worker;
  if (!api) throw new Error('the config has no sinter plugin');
  await api.init(setup);
  return api;
})();
ready.then(() => post({ ready: 1 }), (e) => post({ failed: String((e as Error)?.stack ?? e) }));

(child ? process : parentPort!).on('message', async (m: { id: number; job: PoolJob }) => {
  let api: WorkerApi;
  try { api = await ready; } catch { return; }
  try { post({ id: m.id, answer: await api.compile(m.job) }); }
  catch (e) { post({ id: m.id, error: { message: String((e as Error)?.message ?? e), stack: (e as Error)?.stack } }); }
});
