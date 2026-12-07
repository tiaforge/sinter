// The process the compiler runs in, where there is one: its environment switches (`SN_*`), exit hooks and the files its
// audits and stats write.

/**
 * Every environment switch src reads, by name: `proc.env` is typed with it in the compiler, and the reads outside it
 * (vite.ts, check/index.ts, prefetch-build.ts, early-opaque.ts) go through it as `(process.env as Switches).SN_…`, so a
 * misspelt name is a type error. Types only: nothing here is read at run time, and each read stays a read of the
 * environment when it runs (tests set and delete switches as they go). test/compiler/switches.test.ts keeps this list
 * and the reads in step. Each read compares as it was written (`!== '0'`, `=== '1'`, or any non-empty value): the
 * value that matters is the one given here. Unset, every switch leaves the build as it ships.
 */
export interface Switches {
  // routes: `0` turns one off, and the compile or build goes the way it went before the route
  /** `0`: no build units, in either pass (units.ts `unitsOn`) */
  SN_UNITS?: string;
  /** `0`: no units in the second pass (units.ts `units2On`); `SN_UNITS=0` turns both off */
  SN_UNITS2?: string;
  /** `0`: a page placed through a unit asks every binding, not only the unit's candidates (prerender.ts `unitCands`) */
  SN_UNIT_CANDS?: string;
  /** `0`: no row programs, each row value its own call through the table (route-switches.ts `rowFnOn`) */
  SN_ROW_FN?: string;
  /** `0`: rows not rendered at build time, the second pass compiles every row (route-switches.ts `renderOn`) */
  SN_RENDER?: string;
  /** `0`: a template entry's second pass parses and expands the page again, not from the kept expansion (passes.ts `onePassOn`) */
  SN_ONE_PASS?: string;
  /** `0`: a rendered element's style bindings written one at a time (first-paint.ts `styleBatchOn`) */
  SN_STYLE_BATCH?: string;
  /** `0`: frozen data's heights measured by each evaluation (plain-data.ts `heightsOn`); read once per process, the first time it is asked */
  SN_FROZEN_HEIGHTS?: string;
  /** `0`: a file's value copied and frozen again for each pass, not one frozen copy shared (plain-data.ts `frozenCopy`) */
  SN_FILE_COPY?: string;
  /** `0`: a build's page of its own described by a compile, not read off its head (vite.ts `lateWhy`) */
  SN_LATE_DESCRIBE?: string;
  /** `0`: the fold cross-check on the build's thread at `buildEnd`; `1`: in a worker beside Vite's HTML step; unset, `1` but `0` under vitest (vite.ts `crossLateOn`) */
  SN_CROSS_LATE?: string;
  /** `0`: no on-disk cache of the fold check's analyses; `1`: the cache; unset, on but off under vitest (vite.ts) */
  SN_FOLD_CACHE?: string;
  /** `0`: every page through Vite's HTML step, none kept out of it (vite.ts, html-step.ts) */
  SN_HTML_SKIP?: string;
  /** any value: a build compiles its pages without the cache of shared definitions, so nothing is linked (vite.ts) */
  SN_NO_LINK?: string;
  /** `0`: the prefetch rules list every plain path, not one folded pattern for many (prefetch-build.ts) */
  SN_RULES_FOLD?: string;
  /** `0`: early scripts not shared by shape, one nested build per distinct source (early-opaque.ts `shapesOn`) */
  SN_EARLY_SHAPES?: string;
  /** `0`: `sinter check` checks every page whole, nothing shared between pages (check/index.ts) */
  SN_CHECK_SHARE?: string;
  /** `0`: `sinter check` writes each page's shadow whole and finds its functions by text, as before parts (check/index.ts) */
  SN_CHECK_PARTS?: string;

  // audits: each compiles or builds again the other way beside the route and requires the same result
  /** any value: every compile but dev's checked against itself linked through a cache of shared definitions; a difference throws (index.ts `audited`) */
  SN_LINK_AUDIT?: string;
  /** any value: every compile but dev's and `describeOnly` checked against itself through a build's first-pass units (index.ts `auditedUnits`) */
  SN_UNITS_AUDIT?: string;
  /** any value: as `SN_UNITS_AUDIT`, for the second pass's units, the same up to numbering (index.ts `auditedUnits2`) */
  SN_UNITS2_AUDIT?: string;
  /** `1`: each page compiled again with its first-pass definitions numbered otherwise; the result logged to `SN_UNITS_SHIFT_LOG`, not thrown (passes.ts `shiftAudit`) */
  SN_UNITS_SHIFT_AUDIT?: string;
  /** `1`: every compile again with each row value its own call, and the two the same (passes.ts `compileParts`) */
  SN_ROW_FN_AUDIT?: string;
  /** `1`: a compile that spliced rendered rows in compiled again without rendering, and the two the same (passes.ts `compileParts`) */
  SN_RENDER_AUDIT?: string;
  /** `1`: a second pass from the kept expansion compiled the old way beside it, and the two the same (passes.ts `secondPass`) */
  SN_ONE_PASS_AUDIT?: string;
  /** `1`: each unit object's own values recorded as it is made and checked after every page that places it (units.ts `restoreUnit`) */
  SN_UNITS_VERIFY?: string;
  /** `1`: a page described off its head described the old way beside it, and every build compile compared with its description; counts printed at exit (vite.ts; the exit print is decided when vite.ts loads) */
  SN_DESCRIBE_AUDIT?: string;
  /** `1`: every early script written from a shared shape's build built from its own source too, and compared (early-opaque.ts `shareOpaque`) */
  SN_EARLY_SHAPES_AUDIT?: string;
  /** `1`: `sinter check`'s shared plan made with parts and without, and the two the same (check/index.ts) */
  SN_CHECK_PARTS_AUDIT?: string;

  // logs and stats: `1` prints counts at exit; a file path gets one line per event appended
  /** a file: one JSON line per page the link audit checked (index.ts `audited`) */
  SN_LINK_AUDIT_LOG?: string;
  /** a file: one line per page the row program audit checked (passes.ts) */
  SN_ROW_FN_AUDIT_LOG?: string;
  /** a file: one line per page the render audit checked (passes.ts) */
  SN_RENDER_AUDIT_LOG?: string;
  /** a file: one line per page the shift audit compiled, `same` or `differs` and up to numbering (passes.ts `shiftAudit`) */
  SN_UNITS_SHIFT_LOG?: string;
  /** a file: one line per second pass, its route, and under vitest the test (passes.ts `passStat`) */
  SN_PASS_STATS?: string;
  /** a file: one line per loop, rendered or the reason not, with its rows, and under vitest the test (evaluation.ts `renderStat`) */
  SN_RENDER_STATS?: string;
  /** `1`: the second passes' routes printed at exit (passes.ts), and the build's descriptions (vite.ts, decided when it loads) */
  SN_PASS_LOG?: string;
  /** `1`: the loops rendered and those left to the second pass, by reason, printed at exit (evaluation.ts) */
  SN_RENDER_LOG?: string;
  /** `1`: the row programs' fallbacks, by reason, printed at exit (row-program.ts) */
  SN_ROW_FN_LOG?: string;
  /** any value: where a unit is not placed because its page reads otherwise, the read that differs printed (units.ts) */
  SN_UNITS_WHY?: string;
  /** `1`: what the fold cross-check did and how long the build waited for it, printed (vite.ts) */
  SN_CROSS_LOG?: string;
  /** `1`: how many pages were kept out of Vite's HTML step and how many went through it, printed (vite.ts) */
  SN_HTML_LOG?: string;
  /** `1`: the early scripts' shared builds counted and printed at exit (early-opaque.ts) */
  SN_EARLY_SHAPES_LOG?: string;
  /** a file: one line per early script the shapes audit compared (early-opaque.ts) */
  SN_EARLY_SHAPES_AUDIT_LOG?: string;
  /** any value: what `sinter check` shared between pages, or why not, printed (check/index.ts `checkShared`) */
  SN_CHECK_DEBUG?: string;

  // debugging
  /** `1`: every compile's output but dev's in its canonical numbering, to compare two builds up to numbering (index.ts `compileOne`) */
  SN_CANON?: string;
  /** with the shift audit, where the numbering is shifted: `walk`, the whole first pass from before its walk; `p2`, the second pass (not in dev); unset, before each top-level definition (compile.ts, passes.ts) */
  SN_UNITS_SHIFT_AT?: string;
  /** a path prefix: with the shift audit, each page whose canonical forms differ written to `<prefix>.<pid>.<n>.json` (passes.ts `shiftAudit`) */
  SN_UNITS_SHIFT_DUMP?: string;
  /** `1`: every object a unit made frozen, so that a page changing one throws there; a property name: only the objects that have it (units.ts) */
  SN_UNITS_FREEZE?: string;
  /** any value: a kept expansion's copy refused for a value it cannot copy names the compiler field it was in (passes.ts `copyState`) */
  SN_COPY_FIELD?: string;
}

/** the process, where there is one (the compiler has no Node imports of its own) */
export const proc = (globalThis as { process?: { env: Switches; on?: (e: string, f: () => void) => void; getBuiltinModule?: (m: string) => unknown } }).process;

/** `node:fs`, where there is one: what the audits' and stats' logs are written with (`nodeFs()?.appendFileSync(…)`) */
export const nodeFs = () => proc?.getBuiltinModule?.('node:fs') as { appendFileSync(f: string, s: string): void; writeFileSync(f: string, s: string): void } | undefined;
