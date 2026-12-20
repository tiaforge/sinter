type Severity = 'error' | 'warning';

export interface Diagnostic {
  severity: Severity;
  code: string;
  message: string;
  file: string;
  line: number;
  col: number;
  hint?: string;
  /** what an editor underlines, when it is more than the name at `line:col` (a whole attribute, a tag name) */
  span?: { line: number; col: number; endLine: number; endCol: number };
}

export const CODES = {
  SN101: 'unknown-attribute',
  SN102: 'wrong-element',
  SN104: 'unsupported-model',
  SN105: 'reserved-comment',
  SN106: 'anchor-in-raw-text',
  SN201: 'unknown-identifier',
  SN202: 'forbidden-global',
  SN203: 'side-effect',
  SN204: 'optimistic-scope',
  SN205: 'resource-mutation',
  SN206: 'unknown-namespace-member',
  SN207: 'unsafe-sink',
  SN208: 'type-error',
  SN209: 'name-conflict',
  SN210: 'url-list-mismatch',
  SN211: 'url-list-condition',
  SN212: 'url-object-value',
  SN213: 'element-of-anchor',
  SN214: 'helper-changes-argument',
  SN301: 'unknown-resource',
  SN303: 'unknown-meta-field',
  SN304: 'keyset-jump',
  SN306: 'component-cycle',
  SN307: 'openapi-invalid',
  SN308: 'unknown-schema-field',
  SN309: 'unknown-element-id',
  SN310: 'unknown-action',
  SN312: 'invalid-component',
  SN313: 'unknown-prop',
  SN314: 'unknown-slot',
  SN315: 'unknown-component-event',
  SN317: 'no-item-source',
  SN318: 'invalid-layout',
  SN320: 'head-content',
  SN321: 'duplicate-head',
  SN322: 'ships-javascript',
  SN323: 'needs-site',
  SN324: 'lazy-package-use',
  SN325: 'lazy-package-bundled',
  SN326: 'unknown-operation',
  SN327: 'undeclared-query',
  SN328: 'absolute-url',
  SN329: 'api-config',
  SN330: 'configured-shape',
  SN331: 'invalid-slot',
  SN332: 'build-time-source',
  SN333: 'invalid-text',
  SN334: 'empty-root',
  SN337: 'invalid-library',
  SN339: 'library-component',
  SN340: 'invalid-entry-page',
  SN342: 'unknown-collection',
  SN343: 'broken-entry-link',
  SN344: 'content-fields',
  SN345: 'url-param-entry',
  SN346: 'kept-element',
  SN347: 'session',
  SN348: 'removed-option',
  SN349: 'component-location',
  SN350: 'messages-by-name',
  SN351: 'compute-helper',
  SN401: 'parse-error',
  SN501: 'unused-resource',
  SN502: 'non-reactive-value',
  SN503: 'data-bound-id',
  SN504: 'untyped-resource',
  SN505: 'undeclared-query-in-spec',
  SN506: 'untyped-event',
  SN507: 'complex-expression',
  SN509: 'run-cycle',
  SN510: 'redundant-write',
  SN511: 'image-too-small',
  SN512: 'image-stretched',
  SN513: 'bound-local-image',
  SN514: 'auto-fit-rows',
  SN515: 'redundant-path',
  SN516: 'unfed-live',
  SN517: 'missing-resource-key',
  SN518: 'redundant-shape',
  SN519: 'dropped-query',
  SN520: 'unused-preload',
  SN521: 'redirected-link',
  SN522: 'untranslated-messages',
  SN523: 'first-paint-budget',
  SN524: 'redirects-limit',
  SN525: 'images-unoptimized',
  SN526: 'font-download',
  SN527: 'css-image-sizes',
  SN528: 'remote-image',
  SN529: 'content-sized-list',
  SN530: 'unsized-late-image',
  SN531: 'encoded-body',
  SN532: 'repeated-id',
  SN533: 'helpers-unloaded',
  SN534: 'helper-not-folded',
  SN535: 'close-slot-name',
  SN536: 'expansion-limit',
  SN537: 'library-version',
  SN538: 'unreachable-candidate',
  SN539: 'empty-glob',
  SN540: 'swap-script',
  SN541: 'kept-playback',
  SN542: 'unkeyed-list-write',
  SN543: 'filled-at-mount',
  SN544: 'click-without-keyboard',
  SN545: 'late-live-region',
  SN546: 'image-alt',
  SN547: 'close-component-name',
  SN548: 'untraceable-writes',
  SN549: 'swap-module-effects',
  SN550: 'early-module-unused',
  SN551: 'early-off-empty-draw',
} as const;

export type Code = keyof typeof CODES;

const DOCS_URL = 'https://github.com/tiaforge/sinter/blob/main/docs/diagnostics.md';

/** Link to a code's section of `docs/diagnostics.md` (GitHub's heading anchor). */
export function docsUrl(code: string): string {
  const name = CODES[code as Code];
  return `${DOCS_URL}#${code.toLowerCase()}${name ? `-${name}` : ''}`;
}

export function severityOf(code: Code): Severity {
  return code >= 'SN500' ? 'warning' : 'error';
}

/**
 * Warnings that depend on the machine or the network rather than on the project (a package not
 * installed, a download that failed): `--strict` does not turn them into errors, since a build
 * would then pass or fail with the network.
 */
export const ENVIRONMENT_CODES: ReadonlySet<string> = new Set(['SN525', 'SN526', 'SN527', 'SN528', 'SN533']);

/**
 * Warnings that are a measure, not a mistake: `--strict` leaves them warnings. `SN507` has its own
 * switch, `sinter({ complexity: { level: 'error' } })`; `SN536` is the build-time expansion limit; `SN548`,
 * which `sinter({ explainWrites: true })` turns on, says where a page's writes stop being followed; `SN549` reads a
 * module's top level and the state of what it imports by its shape, and code that runs again may be meant to; `SN551`
 * is advice: `data-sn-early="off"` may be meant to keep a use out of the first paint.
 */
export const HEURISTIC_CODES: ReadonlySet<string> = new Set(['SN507', 'SN536', 'SN548', 'SN549', 'SN551']);

/** Whether `--strict` turns a warning with this code into an error (unless allowed). */
export function strictPromotes(code: string): boolean {
  return !ENVIRONMENT_CODES.has(code) && !HEURISTIC_CODES.has(code);
}

/**
 * `--strict`: the warnings become errors, except those of `ENVIRONMENT_CODES` and
 * `HEURISTIC_CODES` and the codes in `allow`. A promoted diagnostic keeps its code and says
 * `(strict)` in its hint.
 */
export function applyStrict(diagnostics: readonly Diagnostic[], allow: ReadonlySet<string> = new Set()): Diagnostic[] {
  return diagnostics.map((d) => {
    if (d.severity !== 'warning' || allow.has(d.code) || !strictPromotes(d.code)) return d;
    const note = `a warning, an error with --strict (\`--allow ${d.code}\` keeps it a warning)`;
    return { ...d, severity: 'error', hint: d.hint ? `${d.hint}; ${note}` : note };
  });
}

/** The `strict` option with `SINTER_STRICT` applied: on or off, and the codes that stay warnings, with their reasons. */
export interface Strict {
  on: boolean;
  allow: Map<string, string>;
}

/** `SINTER_STRICT`: `1`/`true` on, `0`/`false` off, anything else (unset, empty) leaves the option to decide. */
export function strictEnv(value: string | undefined): boolean | null {
  const v = (value ?? '').trim().toLowerCase();
  return v === '1' || v === 'true' ? true : v === '0' || v === 'false' ? false : null;
}

/** The `strict` option, checked: `allow` names diagnostic codes, each with a reason. */
export function strictOf(s: unknown, env: string | undefined = globalThis.process?.env?.SINTER_STRICT): Strict {
  const bad = (m: string): never => { throw new Error(`sinter({ strict }): ${m}`); };
  const allow = new Map<string, string>();
  let on = false;
  if (s === true || s === false) on = s;
  else if (s != null) {
    if (typeof s !== 'object' || Array.isArray(s)) bad('takes `true`, `false` or `{ allow: { SN504: \'why it stays a warning\' } }`');
    for (const k of Object.keys(s as object)) if (k !== 'allow') bad(`\`${k}\` is not an option; the only one is \`allow\``);
    on = true;
    const a = (s as { allow?: unknown }).allow ?? {};
    if (typeof a !== 'object' || a === null || Array.isArray(a)) bad('`allow` takes an object of codes and reasons: `{ SN504: \'the legacy API has no types\' }`');
    for (const [code, why] of Object.entries(a as object)) {
      if (!(code in CODES)) bad(`\`${code}\` in \`allow\` is not a diagnostic code (docs/diagnostics.md)`);
      else if (severityOf(code as Code) === 'error') bad(`\`${code}\` is an error: \`allow\` keeps warnings as warnings, and errors fail the build either way`);
      else if (!strictPromotes(code)) bad(`\`${code}\` stays a warning in strict mode already (docs/strict.md#what-stays-a-warning): leave it out of \`allow\``);
      if (typeof why !== 'string' || !why.trim()) bad(`\`allow.${code}\` takes the reason it stays a warning, as a string`);
      allow.set(code, why);
    }
  }
  return { on: strictEnv(env) ?? on, allow };
}

/** A build warning that has no place in a file (the build, a module, the config), as the Vite logger prints it. */
export function formatWarning(code: Code, message: string): string {
  return `sinter: warning ${code} ${CODES[code]}: ${message}\n  docs: \`npx sinter docs ${code}\`, ${docsUrl(code)}`;
}

/** Formats a diagnostic the way the terminal and the testing module print it. */
export function formatDiagnostic(d: Diagnostic): string {
  const name = CODES[d.code as Code] ?? '';
  // a component library's file, by its package (`@acme/ui/sinter/components/x.html`), wherever it is installed
  const file = d.file.replace(/^.*[\\/]node_modules[\\/]/, '').split('\\').join('/');
  let s = `${file}:${d.line}:${d.col} ${d.severity} ${d.code} ${name}: ${d.message}`;
  if (d.hint) s += `\n  hint: ${d.hint}`;
  return s + `\n  docs: ${/^SN\d{3}$/.test(d.code) ? `\`npx sinter docs ${d.code}\`, ` : ''}${docsUrl(d.code)}`;
}

export function distance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]!;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j]!;
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length]!;
}

/** The closest candidate within a small edit distance, for "did you mean" messages. */
export function suggest(name: string, candidates: Iterable<string>): string | undefined {
  let best: string | undefined;
  let bestD = Math.max(2, Math.floor(name.length / 3)) + 1;
  for (const c of candidates) {
    const d = distance(name.toLowerCase(), c.toLowerCase());
    if (d < bestD) { best = c; bestD = d; }
  }
  return best;
}

export function didYouMean(name: string, candidates: Iterable<string>): string {
  const s = suggest(name, candidates);
  return s ? ` Did you mean \`${s}\`?` : '';
}
