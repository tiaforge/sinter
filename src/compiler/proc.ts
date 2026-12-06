// The process the compiler runs in, where there is one: its environment switches (`SN_*`) and exit hooks.

/** the process, where there is one (the compiler has no Node imports of its own) */
export const proc = (globalThis as { process?: { env: Record<string, string | undefined>; on?: (e: string, f: () => void) => void; getBuiltinModule?: (m: string) => unknown } }).process;
