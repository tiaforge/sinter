// Component files: reading and kinding a component's file (its template, script and styles), the libraries a tag
// comes from, and the paths and packages they are written relative to.
import { attr, type P5Element, type P5Parent, type P5Node } from './dom.js';
import * as parse5 from 'parse5';
import type { DefaultTreeAdapterMap } from 'parse5';
import { declaringTemplate, kindOfComponent } from './head.js';
import { inlineScriptLang, inlineScriptPath, inlineScripts, componentPaths, COMPONENT_NAME } from './components.js';
import { normalize } from './file-paths.js';
import type { CompileLibrary } from './types.js';
import { distance, suggest } from './diagnostics.js';
import { report } from './positions.js';
import type { Compiler, ComponentFile, CachedComponent, Use } from './compile.js';
import { RETIRED } from './markup-names.js';
import { scriptMayFill, pascalName } from './component-uses.js';
import { once } from './expand.js';

/**
 * A component's or a layout's `data-sn-props`, under the name the compiler reads for its kind (`data-sn-component`,
 * `data-sn-head`, `data-sn-layout`), with its place in the source, so diagnostics point at what was written. The
 * old names written in the file are SN101.
 */
export function declaration(cx: Compiler, el: P5Element, as: string, retired: string[]) {
  for (const n of retired) if (attr(el, n) !== undefined) once(cx, el, n, 'SN101', `\`${n}\` ${RETIRED[n]}`, 0);
  const a = el.attrs.find((x) => x.name === 'data-sn-props');
  if (!a) return;
  a.name = as;
  const loc = el.sourceCodeLocation?.attrs;
  if (loc?.['data-sn-props']) loc[as] = loc['data-sn-props'];
}

export function asKind(cx: Compiler, def: ComponentFile, head: boolean): ComponentFile {
  let k = cx.kinds.get(def);
  if (!k) cx.kinds.set(def, (k = {}));
  return (head ? k.head : k.body) ?? (k[head ? 'head' : 'body'] = Object.assign(Object.create(def) as ComponentFile, { head, either: false }));
}

/** The component file for a tag (null: a plain custom element, or not a valid component name). */
export function componentFile(cx: Compiler, tag: string): ComponentFile | null {
  if (!COMPONENT_NAME.test(tag) || tag.startsWith('sn-')) return null;
  let c = cx.componentFiles.get(tag);
  if (c !== undefined) return c;
  // a library's prefix: its component, public or internal, and never the app's
  const lib = libOfTag(cx, tag);
  const internal = !!lib?.internal.includes(tag);
  const dir = lib ? `${normalize(lib.folder).replace(/\/$/, '')}/components${internal ? '/internal' : ''}` : cx.opts.components ?? `${normalize(cx.opts.root).replace(/\/$/, '')}/src/components`;
  const allowed = !lib || internal || lib.public.includes(tag);
  // read and kinded by an earlier compile of the build: a copy of what it found, the components its markup names
  // looked up first, as kinding it looked them up (`componentFiles` is filled in the same order)
  const cache = cx.opts.componentCache as Map<string, CachedComponent> | undefined;
  const key = cache ? [tag, dir, cx.opts.root, allowed, librariesKey(cx)].join('\0') : '';
  const hit = cache?.get(key);
  if (hit) {
    cx.kinding.add(tag);
    for (const t of hit.names) if (!cx.kinding.has(t)) componentFile(cx, t);
    cx.kinding.delete(tag);
    c = hit.base && { ...hit.base, ...(lib ? { lib } : {}) };
    cx.componentFiles.set(tag, c);
    return c;
  }
  const names: string[] = [];
  // `<tag>.html`, or `<tag>/<tag>.html` in a folder of its own (component-files.ts; both at once is SN349)
  c = null;
  if (allowed) for (const p of componentPaths(tag)) {
    const file = normalize(`${dir}/${p}`);
    try { c = { file, text: cx.opts.readFile(file) }; break; } catch { /* not here */ }
  }
  const file = c?.file ?? '';
  if (c && lib) { c.lib = lib; if (internal) c.internal = true; }
  // its kind from its markup; a component's tag in it counts by its own kind (a cycle is a body component)
  if (c) {
    cx.kinding.add(tag);
    const kind = kindOfComponent(c.text, (t) => {
      names.push(t);
      // a cycle: what each component on it is depends on where the walk entered it, so none of them is kept for the build
      if (cx.kinding.has(t)) { for (const k of cx.kinding) cx.kindCycle.add(k); return null; }
      const f = componentFile(cx, t);
      return !f || f.either ? null : !!f.head;
    });
    cx.kinding.delete(tag);
    if (kind === 'head') c.head = true;
    else if (kind === 'either') c.either = true;
  }
  if (c) {
    // its script: a top-level `<script>` in the file (served as `<tag>.html.script.ts`), or a file beside it; the component
    // runs it per instance
    const root = normalize(cx.opts.root).replace(/\/$/, '');
    const rel = (f: string) => (f.startsWith(root + '/') ? f.slice(root.length) : f);
    let scriptText: string | null = null;
    const inline = inlineScripts(c.text);
    if (inline.length) {
      c.inline = inline;
      c.script = rel(inlineScriptPath(file, inlineScriptLang(inline[0]!.lang) ?? 'js'));
      scriptText = inline[0]!.code;
    }
    for (const ext of ['.ts', '.js', '.mts', '.mjs']) {
      const f = file.replace(/\.html$/, ext);
      let text: string;
      try { text = cx.opts.readFile(f); } catch { continue; }
      // both: reported where the component expands (its script is in one place)
      if (inline.length) { c.scriptBeside = rel(f); break; }
      c.script = rel(f);
      scriptText = text;
      break;
    }
    if (scriptText !== null) {
      // the class: imported by its name, so the runtime looks nothing up
      const pascal = pascalName(tag);
      c.exported = new RegExp(`export\\s+(?:abstract\\s+)?class\\s+${pascal}\\b|export\\s*\\{[^}]*\\b${pascal}\\b[^}]*\\}`).test(scriptText) ? pascal
        : /export\s+default\b|export\s*\{[^}]*\bas\s+default\b/.test(scriptText) ? 'default' : null;
    }
    // its styles in a file of their own: `<tag>.css` beside it, scoped as its `<style>` would be
    {
      const f = file.replace(/\.html$/, '.css');
      try { c.cssText = cx.opts.readFile(f); c.cssFile = f; } catch { /* none */ }
    }
    // its early renderer: `<tag>.early.ts` beside it, run by the early script where the use's props are known before
    // the page module (only with a script: the instance adopts what it rendered)
    if (c.script) for (const ext of ['.ts', '.js', '.mts', '.mjs']) {
      const f = file.replace(/\.html$/, `.early${ext}`);
      let text: string;
      try { text = cx.opts.readFile(f); } catch { continue; }
      c.early = f.startsWith(root + '/') ? f.slice(root.length) : f;
      c.earlyDefault = /export\s+default\b|export\s*\{[^}]*\bas\s+default\b/.test(text);
      break;
    }
    // a root element with no content of its own (white space at most): what the component shows is its script's
    // (SN543 where a use of it would render early). Not a `hidden` root: it shows nothing, whatever its script does
    // (a component that only works: measures, warms a parser up, listens). Nor one whose script writes no content:
    // no DOM-writing call, and its root passed to no function (a library's `mount(this.root)`): a resize handle that
    // only listens is empty by design
    if (c.script && scriptText !== null && scriptMayFill(scriptText)) {
      const t = declaringTemplate(parse5.parseFragment(c.text).childNodes) as DefaultTreeAdapterMap['template'] | null;
      const roots = t ? t.content.childNodes.filter((n): n is P5Element => 'tagName' in n) : [];
      if (roots.length === 1 && roots[0]!.tagName !== 'template' && !roots[0]!.tagName.includes('-') && roots[0]!.tagName !== 'slot'
        && !roots[0]!.attrs.some((a) => a.name === 'hidden')
        && roots[0]!.childNodes.every((n) => n.nodeName === '#text' && !(n as DefaultTreeAdapterMap['textNode']).value.trim())) c.scriptFilled = true;
    }
  }
  cx.componentFiles.set(tag, c);
  if (cache && !cx.kindCycle.has(tag)) {
    // (as found, before this compile marks it: `bad`, `css`, `dataSlots`; the library is each compile's own)
    let base: ComponentFile | null = null;
    if (c) { const { lib: _, ...rest } = c; base = rest; }
    cache.set(key, { base, names });
  }
  return c;
}

/** what `componentFile`'s keys for the build's cache say of the libraries: the same tag is another file under others */
export function librariesKey(cx: Compiler): string {
  return (cx.librariesKeyText ??= JSON.stringify([cx.opts.components ?? null, (cx.opts.libraries ?? []).map((l) => [l.prefix, l.folder, l.public, l.internal])]));
}

/** the library whose prefix a tag has, or null */
export function libOfTag(cx: Compiler, tag: string): CompileLibrary | null {
  if (!cx.opts.libraries?.length) return null;
  const p = tag.split('-')[0];
  return cx.opts.libraries.find((l) => l.prefix === p) ?? null;
}

/** the file whose markup an element is (its own origin, or the nearest ancestor's); undefined for markup sinter made */
export function markupFile(cx: Compiler, el: P5Element): string | undefined {
  for (let n: P5Node | P5Parent | null = el; n; n = (n as { parentNode?: P5Parent | null }).parentNode ?? null) {
    const o = cx.origins.get(n as P5Element);
    if (o) return o.file;
  }
  return undefined;
}

/** the package a use's component is in: its library, or null for the app's components (one package) */
export function packageOf(cx: Compiler, u: Use): CompileLibrary | null {
  return componentFile(cx, u.name)?.lib ?? null;
}

/** a use written in the markup of another package than its component's (rule 3): a new contract, outer fills do not reach into it */
export function crossesPackage(cx: Compiler, u: Use): boolean {
  if (!cx.opts.libraries?.length || cx.defHosts.has(u.host)) return false;
  const file = markupFile(cx, u.host);
  return file !== undefined && libOfFile(cx, file) !== packageOf(cx, u);
}

/** the library a file is in, or null: the app's */
export function libOfFile(cx: Compiler, file: string | undefined): CompileLibrary | null {
  if (!file || !cx.opts.libraries?.length) return null;
  const f = normalize(file);
  return cx.opts.libraries.find((l) => f.startsWith(normalize(l.folder).replace(/\/$/, '') + '/')) ?? null;
}

/** a library file as messages name it: `@acme/ui/sinter/components/ui-card.html` */
export function libPath(cx: Compiler, file: string): string {
  const l = libOfFile(cx, file);
  const f = normalize(file), dir = l ? normalize(l.dir).replace(/\/$/, '') : '';
  return l && f.startsWith(dir + '/') ? `${l.name}/${f.slice(dir.length + 1)}` : rootRel(cx, f);
}

/** a file relative to the root, as diagnostics name it */
export function rootRel(cx: Compiler, file: string): string {
  const root = normalize(cx.opts.root).replace(/\/$/, '');
  const f = normalize(file);
  return f.startsWith(root + '/') ? f.slice(root.length + 1) : f;
}

/** The components the markup of a file chooses among (`<sn-component use>`): a library's own (rule 7), or the app's and the libraries' public ones. */
export function choicePool(cx: Compiler, file: string | undefined): string[] {
  const lib = libOfFile(cx, file);
  if (lib) return [...lib.public, ...lib.internal].filter((n) => componentFile(cx, n) && !componentFile(cx, n)!.head).sort();
  return [...new Set([...(cx.opts.componentNames ?? []), ...cx.componentFiles.keys()])].filter((n) => componentFile(cx, n) && !componentFile(cx, n)!.head && !componentFile(cx, n)!.internal).sort();
}

/**
 * SN547: a dashed tag that is no component, so the browser keeps it as a custom element, with a name close to a
 * component's: likely a misspelled use. A tag close to none is a web component of its own and stays silent, as does
 * one whose first part differs from the component's by more than a letter (`<sl-button>` beside `<ui-button>`, a
 * prefix of a library of web components). With `data-sn-with` on it and the first part the component's, it is an
 * error: the props meant for `<text-input>` would be set as properties of a plain custom element instead.
 */
export function closeComponentName(cx: Compiler, el: P5Element) {
  const tag = el.tagName;
  if (!COMPONENT_NAME.test(tag) || tag.startsWith('sn-') || componentFile(cx, tag) || libOfTag(cx, tag)) return;
  const lib = libOfFile(cx, cx.origins.get(el)?.file);
  const pool = new Set([...(cx.opts.componentNames ?? []), ...cx.componentFiles.keys(), ...(cx.opts.libraries ?? []).flatMap((l) => l === lib ? [...l.public, ...l.internal] : l.public)]);
  const near = suggest(tag, [...pool].filter((n) => n !== tag && componentFile(cx, n) && (!componentFile(cx, n)!.internal || componentFile(cx, n)!.lib === lib)));
  if (!near) return;
  const first = (t: string) => t.slice(0, t.indexOf('-'));
  const samePrefix = first(tag) === first(near);
  if (!samePrefix && distance(tag, near) > 1) return;
  const n = cx.diagnostics.length;
  const props = attr(el, 'data-sn-with') !== undefined && samePrefix;
  once(cx, el, null, 'SN547', `\`<${tag}>\` is not a component, so it stays a plain custom element; \`<${near}>\` is a component. Did you mean \`${near}\`?`, 0,
    props ? `\`data-sn-with\` on it sets properties of that element, not the props of \`<${near}>\`` : `a custom element of this name, defined by a script (\`customElements.define\`), is fine: keep the name; in strict mode, keep it a warning with \`strict: { allow: { SN547: '…' } }\``);
  if (props) for (const d of cx.diagnostics.slice(n)) d.severity = 'error';
}

/** A library's internal component used outside its library (SN339): the error, naming the public ones. */
export function internalUse(cx: Compiler, el: P5Element, def: ComponentFile, offset = 0, attrName: string | null = null): boolean {
  // a shared definition's host is sinter's: its uses were checked where they are written
  if (!def.internal || cx.defHosts.has(el)) return false;
  const file = markupFile(cx, el);
  if (file === undefined || libOfFile(cx, file) === def.lib) return false;
  const pub = def.lib!.public;
  report(cx, el, attrName, 'SN339', `\`<${el.tagName === 'sn-component' ? cx.points.get(el) ?? '' : el.tagName}>\` is internal to \`${def.lib!.name}\` (\`components/internal/\`): only its own components use it`, offset,
    pub.length ? `its public components: ${pub.map((n) => `\`<${n}>\``).join(', ')}` : `\`${def.lib!.name}\` has no public components`);
  return true;
}
