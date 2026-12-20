// Which back end a build or a test runs on (docs/proposals/next-backend.md §5): `main`, the interpreter in
// src/runtime, or `next`, the generated page code in src/next. `sinter({ backend })` chooses; `SINTER_BACKEND` in the
// environment overrides it (examples and CI). Unset, `DEFAULT_BACKEND`. The testing module is on next only. Node only
// (the Vite plugin); nothing here reaches a browser bundle.
import type { Switches } from '../compiler/proc.js';

export type Backend = 'main' | 'next';

/** The back end used when neither the option nor `SINTER_BACKEND` names one. Flipping the default is this line. */
export const DEFAULT_BACKEND: Backend = 'next';

const check = (v: unknown, where: string): Backend | undefined => {
  if (v === undefined || v === '') return undefined;
  if (v === 'main' || v === 'next') return v;
  throw new Error(`sinter: ${where} takes 'main' or 'next', not ${JSON.stringify(v)}`);
};

/** The environment's `SINTER_BACKEND`, checked: undefined when unset or empty. */
export const backendEnv = (): Backend | undefined =>
  check((globalThis.process?.env as Switches | undefined)?.SINTER_BACKEND, '`SINTER_BACKEND`');

/** The back end a run is on when nothing names one in code: the environment's, else the default. What tests key on
 * (skips, back-end-specific assertions), never the raw `SINTER_BACKEND`. */
export const resolvedBackend = (): Backend => backendEnv() ?? DEFAULT_BACKEND;

/** `sinter({ backend })`: the environment wins over the option (CI and the examples run either back end unchanged). */
export const pluginBackend = (option: unknown): Backend => backendEnv() ?? check(option, 'sinter({ backend })') ?? DEFAULT_BACKEND;

/** What a path of the next back end that does not exist yet throws. */
export const notImplemented = (where: string): Error =>
  new Error(`sinter: the next back end is not implemented yet (${where} with backend 'next'); use backend 'main', or unset SINTER_BACKEND`);

/**
 * SN550: the app's early module (`src/sinter.early.*`), which the next back end never runs (no early script: the first
 * app code is the config module, which the first-render file imports). `early`, `config`: their paths from the root.
 */
export const earlyUnusedMessage = (early: string, config: string | null): string =>
  `\`${early}\` is not run on the next back end (\`sinter({ backend: 'next' })\`): what it does, its \`configure(...)\` call included, never happens. Move its \`configure(...)\` call into the config module (\`${config ?? 'src/sinter.config.ts'}\`), and remove the file`;
