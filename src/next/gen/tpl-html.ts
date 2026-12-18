// A template's HTML as a module carries it (`T`): the same nodes in fewer bytes. Each start tag's attributes as the
// HTML parser reads them, written shorter where that reads the same: an empty value as the bare name (`hidden=""` →
// `hidden`), a value of characters an unquoted value may hold without its quotes (`class="a"` → `class=a`, not before a
// `/`, which an unquoted value would take in). Text, comments and whitespace stay as they are: `innerHTML` makes the
// same DOM of either (test/next/gen/tpl-html.test.ts).
import * as parse5 from 'parse5';

/** characters an unquoted attribute value cannot hold (HTML's unquoted attribute value state; `&` reads as in quotes) */
const UNQUOTED = /^[^\s"'=<>`]+$/;

export function shortHtml(html: string): string {
  if (!html.includes('="')) return html;
  let doc: ReturnType<typeof parse5.parseFragment>;
  try { doc = parse5.parseFragment(html, { sourceCodeLocationInfo: true }); } catch { return html; }
  const edits: Array<[number, number, string]> = [];
  const visit = (n: any) => {
    const at = n.sourceCodeLocation?.attrs as Record<string, { startOffset: number; endOffset: number }> | undefined;
    if (at && n.sourceCodeLocation.startTag) for (const a of n.attrs as Array<{ name: string; value: string; prefix?: string }>) {
      const loc = at[a.prefix ? `${a.prefix}:${a.name}` : a.name] ?? at[a.name];
      if (!loc) continue;
      const src = html.slice(loc.startOffset, loc.endOffset), m = /^([^\s=]+)="([^"]*)"$/.exec(src);
      if (!m || m[2] !== a.value) continue;
      const next = html[loc.endOffset];
      if (a.value === '') edits.push([loc.startOffset, loc.endOffset, m[1]!]);
      else if (UNQUOTED.test(a.value) && next !== '/') edits.push([loc.startOffset, loc.endOffset, `${m[1]}=${a.value}`]);
    }
    for (const c of n.childNodes ?? []) visit(c);
    if (n.content) visit(n.content);
  };
  visit(doc);
  let out = html;
  for (const [a, b, t] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + t + out.slice(b);
  return out;
}

/** The attribute on an element whose `submit` has handlers (an action, `data-sn-on-submit`): CONTRACT.md "Draw pass" 6. */
export const SUBMIT_MARK = 'data-sn-s';

/** Whether parse5 node `n` is an anchor's start comment (dom.ts `isStart`). */
const isStart = (n: any) => n.nodeName == '#comment' && /^sn( \d+)?$/.test(n.data);

/**
 * Template HTML `html` with attribute `name` (bare) on the element at `path`, as dom.ts `at` finds it: child indexes
 * from the content's first node, an anchor (`<!--sn-->` to its `<!--/sn-->`) counting as one. Unchanged when the path
 * does not lead to an element of the source (it was built, not parsed).
 */
export function markAt(html: string, path: number[], name: string): string {
  let n: any;
  try { n = parse5.parseFragment(html, { sourceCodeLocationInfo: true }); } catch { return html; }
  for (let i = 0; i < path.length; i++) {
    const xs: any[] = n?.childNodes ?? [];
    let j = 0;
    for (let k = path[i]!; k-- && j < xs.length;) {
      if (isStart(xs[j])) for (let d = 0; ++j < xs.length;) { const x = xs[j]; if (x.nodeName == '#comment' && x.data == '/sn') { if (!d--) break; } else if (isStart(x)) d++; }
      j++;
    }
    n = xs[j];
  }
  const loc = n?.sourceCodeLocation?.startTag;
  if (!loc || !n.tagName) return html;
  const at = loc.endOffset - (html[loc.endOffset - 2] == '/' ? 2 : 1);
  return html.slice(0, at) + ' ' + name + html.slice(at);
}
