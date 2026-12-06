// The process the compiler runs in, where there is one: its environment switches (`SN_*`), exit hooks and the files its
// audits and stats write.

/** the process, where there is one (the compiler has no Node imports of its own) */
export const proc = (globalThis as { process?: { env: Record<string, string | undefined>; on?: (e: string, f: () => void) => void; getBuiltinModule?: (m: string) => unknown } }).process;

/** `node:fs`, where there is one: what the audits' and stats' logs are written with (`nodeFs()?.appendFileSync(…)`) */
export const nodeFs = () => proc?.getBuiltinModule?.('node:fs') as { appendFileSync(f: string, s: string): void; writeFileSync(f: string, s: string): void } | undefined;
