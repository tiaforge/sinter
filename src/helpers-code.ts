// The helpers module as the build loaded it, for another instance in a worker thread: the code of each module it reached,
// as Vite transformed it for Node. Vite's module runner runs it there without Vite itself, whose start in a thread costs
// more than most sites' helpers do.
import { ESModulesEvaluator, ModuleRunner, type FetchResult } from 'vite/module-runner';

export interface HelpersCode {
  file: string;
  builtins: unknown[];
  /** each module by the address and importer it was asked by */
  modules: Array<[key: string, result: FetchResult]>;
}

export const moduleKey = (url: string, importer?: string) => `${importer ?? ''}\0${url}`;

/** Another instance of the module. Throws what its import threw, and for a module the build's instance has not loaded. */
export async function runHelpers(code: HelpersCode): Promise<Record<string, unknown>> {
  const modules = new Map(code.modules);
  // (a module several import is asked by the one that comes first, which can be another here: a path says which it is)
  for (const [k, r] of code.modules) { const url = k.slice(k.indexOf('\0') + 1); if (/^(?:\/|file:)/.test(url)) modules.set(moduleKey(url), r); }
  const answer = (name: string, args: unknown[]) => {
    if (name === 'getBuiltins') return code.builtins;
    const url = args[0] as string, found = modules.get(moduleKey(url, args[1] as string | undefined)) ?? modules.get(moduleKey(url));
    if (!found) throw new Error(`the build did not load ${url}`);
    // (the build's first answer for a module tells its runner to drop an older copy; here there is none, and dropping the
    // one that is loading would load modules that import each other forever)
    return { ...found, invalidate: false };
  };
  const runner = new ModuleRunner({
    hmr: false, sourcemapInterceptor: false,
    transport: {
      invoke: async (m) => {
        const { name, data } = (m as { data: { name: string; data: unknown[] } }).data;
        try { return { result: answer(name, data) }; } catch (e) { return { error: { message: (e as Error).message } }; }
      },
    },
  }, new ESModulesEvaluator());
  return runner.import(code.file);
}
