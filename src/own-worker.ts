// A module of sinter's own run in a worker thread: from `dist`, or from the sources as this repository's tests run them.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Worker, type MessagePort } from 'node:worker_threads';

/**
 * From the sources (this repository's tests run the plugin from src/), the worker reads TypeScript: each `.ts` file
 * transformed by the bundler's own transform (Node strips types only, and since Node 26 has no flag for more: the
 * compiler's parameter properties need a transform), and `.js` specifiers that name a `.ts` file resolved to it, as
 * the build's `tsc` output has them.
 */
const FROM_SOURCE = `const { registerHooks } = require('node:module'), { existsSync, readFileSync } = require('node:fs'), { fileURLToPath } = require('node:url');
const { workerData } = require('node:worker_threads'), { transformSync } = require(workerData.transformer);
registerHooks({
  resolve(spec, ctx, next) {
    if (spec.endsWith('.js') && ctx.parentURL && ctx.parentURL.endsWith('.ts')) { const u = new URL(spec.slice(0, -3) + '.ts', ctx.parentURL); if (u.protocol === 'file:' && existsSync(fileURLToPath(u))) return next(u.href, ctx); }
    return next(spec, ctx);
  },
  load(url, ctx, next) {
    if (!url.startsWith('file:') || !url.endsWith('.ts')) return next(url, ctx);
    const file = fileURLToPath(url), out = transformSync(file, readFileSync(file, 'utf8'), {});
    if (out.errors.length) throw new Error(file + ': ' + out.errors[0].message);
    return { format: 'module', source: out.code, shortCircuit: true };
  },
});
import(workerData.entry);`;

/** a worker that runs `src/<name>.ts`, with its `workerData` */
export function threadOf(name: string, data: object, transfer: readonly MessagePort[] = []): Worker {
  const js = new URL(`./${name}.js`, import.meta.url), ts = new URL(`./${name}.ts`, import.meta.url);
  const fromSource = !existsSync(fileURLToPath(js)) && existsSync(fileURLToPath(ts)), transferList = [...transfer];
  return fromSource
    ? new Worker(FROM_SOURCE, { eval: true, workerData: { ...data, entry: ts.href, transformer: createRequire(import.meta.url).resolve('rolldown/utils') }, transferList, execArgv: ['--no-warnings'] })
    : new Worker(js, { workerData: data, transferList });
}
