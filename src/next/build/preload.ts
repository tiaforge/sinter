// `data-sn-preload` on the next back end (docs/proposals/next-backend.md §3.4, D4): main writes a lazy package's chunks
// as `<link rel="modulepreload">` in <head>, fetched with the page; here they wait for `load`. vite.ts asks for each
// tag (`lateTag`): an inert `<link data-sn-late>` on a page whose first-render script imports rt/preload.ts
// (`PRELOAD`, added by plugin.ts), which makes it a modulepreload after `load`. A package the first-render scripts import
// lazily (task 1.18's chunks, built apart) is found by its specifier (`lazyFilesOf`, vite.ts asks `NextBackend.lazyFiles`).
// Node only. Imports no compiler or rt values (the imports rule, §4.3).
import { RT } from '../gen/imports.js';

const attr = (v: string) => v.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);

/** A `data-sn-preload` chunk's tag on a page whose script adds it after `load`. */
export const lateTag = (href: string): string => `<link data-sn-late href="${attr(href)}">`;

/** What the first-render module of a page with `data-sn-preload` gets: rt/preload.ts, called at mount. */
export const PRELOAD = `\nimport { preload as sn$preload } from '${RT}preload';\nsn$preload();\n`;

/**
 * `data-sn-preload` names a package; the first-render scripts import its lazy chunks by their specifiers (`specs`:
 * resolved id -> specifier, `dyn`: id -> index, `lazy.of`: index -> file). The files for `spec`: the chunks of the
 * specifiers that are it or a subpath of it (`pkg/parser`), and every chunk those import; null when there is none.
 */
export function lazyFilesOf(specs: Map<string, string>, dyn: Map<string, number>, lazy: { files: Array<{ fileName: string; imports?: string[] }>; of: Map<number, string> }): (spec: string) => string[] | null {
  const byName = new Map(lazy.files.map((f) => [f.fileName, f]));
  return (spec) => {
    const out: string[] = [];
    const todo = [...specs].filter(([, s]) => s === spec || s.startsWith(spec + '/')).map(([id]) => lazy.of.get(dyn.get(id)!)!).filter(Boolean);
    while (todo.length) {
      const f = todo.shift()!;
      if (out.includes(f)) continue;
      out.push(f);
      todo.push(...(byName.get(f)?.imports ?? []));
    }
    return out.length ? out : null;
  };
}
