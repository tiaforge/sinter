// The import list of a generated module (docs/proposals/next-backend.md §1.1): what a page imports is what it ships,
// so a name is imported only when the emitted code calls it. The runtime's modules are named by specifier, never
// imported here (§4.3: gen emits rt's specifiers as strings). Output is deterministic: the runtime's modules in a fixed
// order, then the app's modules in the order first used; names in the order first used.

/** The runtime's modules, `@tiaforge-ui/sinter/next/<module>` (src/next/rt), in the order their imports are written. */
export const RT_MODULES = ['core', 'dom', 'if', 'list', 'scope', 'url', 'url-write', 'req-token', 'req-token-issue', 'req-dedupe', 'handover', 'api', 'signed-in', 'fail', 'res', 'res-call', 'res-post', 'res-each', 'res-pager', 'res-keyset', 'res-page', 'res-cache', 'res-back', 'res-ahead', 'res-cache-write', 'res-embed', 'res-refresh', 'res-return', 'events', 'split', 'model', 'exec', 'handlers', 'act', 'form', 'fields', 'items', 'nested', 'res-optimistic', 'res-write', 'persist', 'typing', 'helpers', 'locale', 'clock', 'components', 'lazy', 'computed', 'dev', 'options', 'nav', 'prefetch', 'query-links', 'transition', 'focus', 'dialog', 'remote', 'tree', 'props', 'sync', 'sync-open'] as const;
export type RtModule = (typeof RT_MODULES)[number];
export const RT = '@tiaforge-ui/sinter/next/';

/**
 * What comes before a name the code uses, as a pattern: not more of an identifier, and not a `.` that makes it a
 * member's property (`x.pick`, `x?.pick`). A spread's `...` is not a member access: `[...pick(x)]` calls `pick` (main's
 * compiler/code-text.ts `NAME_START`).
 */
export const NAME_START = String.raw`(?<![\w$])(?<!(?<!\.)\.)`;

/**
 * How the imports are written: `module`, ES `import` declarations (a build); `function`, a body for
 * `new Function('sn$im', 'sn$o', code)` that asks `sn$im(specifier)` for each module (render(), §4.1: no module loader in
 * happy-dom).
 */
export type Format = 'module' | 'function';

export class Imports {
  /** by specifier: imported name -> the local name the code uses (none: imported for its effect only) */
  private by = new Map<string, Map<string, string>>();

  /** @param local the local name for an imported one (it avoids every identifier the page's own code uses) */
  constructor(private local: (name: string) => string) {}

  /** The local name of `name` from runtime module `mod`, imported from now on. */
  rt(mod: RtModule, name: string): string { return this.from(RT + mod, name); }

  /** The local name of `name` from `spec`, imported from now on; `as`: the local name it must have (an app helper's). */
  from(spec: string, name: string, as?: string): string {
    let m = this.by.get(spec);
    if (!m) this.by.set(spec, (m = new Map()));
    let l = m.get(name);
    if (!l) m.set(name, (l = as ?? this.local(name)));
    return l;
  }

  /** `spec` imported for its effect alone (a module that hooks in as it loads, as req-token.ts), unless names are imported from it. */
  side(spec: string): void { if (!this.by.has(spec)) this.by.set(spec, new Map()); }

  /** The specifiers imported, runtime first (in `RT_MODULES` order), then the app's. */
  specifiers(): string[] {
    const rank = (s: string) => { const i = RT_MODULES.indexOf(s.slice(RT.length) as RtModule); return s.startsWith(RT) && i >= 0 ? i : RT_MODULES.length; };
    return [...this.by.keys()].sort((a, b) => rank(a) - rank(b));
  }

  /** The import lines. */
  lines(format: Format): string[] {
    return this.specifiers().map((spec) => {
      const m = this.by.get(spec)!;
      if (!m.size) return format == 'module' ? `import ${JSON.stringify(spec)};` : `sn$im(${JSON.stringify(spec)});`;
      const names = [...m].map(([n, l]) => (format == 'module' ? (n == l ? n : `${n} as ${l}`) : n == l ? n : `${n}: ${l}`));
      return format == 'module'
        ? `import { ${names.join(', ')} } from ${JSON.stringify(spec)};`
        : `const { ${names.join(', ')} } = sn$im(${JSON.stringify(spec)});`;
    });
  }
}
