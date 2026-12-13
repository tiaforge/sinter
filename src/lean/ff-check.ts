// @ts-nocheck -- the lean runtime's style (./rt.ts); plain JavaScript, so that a harness can inline it as it is
// The check that the first frame (./ff.ts) drew what the page's first render draws (docs/spec.md, "The first frame"):
// render()'s first-frame mode (src/testing/lean.ts), the first-frame tests in Chromium and the RealWorld e2e's hook
// (bench/direct/tools/realworld) compare the body's HTML at the first frame and after the page's first render with it.

/**
 * `first`, `then`: the body's HTML as the first frame drew it and as the page's first render left it; `drew`: what the
 * first frame drew (ff.ts, `drew` on share.ts `handed()` under `__snFFDebug`: `a` the roots' anchors it drew, `no` the
 * root elements whose bindings it left to the page's script, -1 for all of them). Null where the two agree on all it
 * drew (an anchor it left empty, a root's binding it left as the page's markup has it, are the page script's), else
 * where they differ first
 */
export function ffDiff(first, then, drew) {
  if (!drew || drew.no.includes(-1)) return null;
  const a = new Set(drew.a), no = new Set(drew.no);
  const norm = (html) => {
    const t = document.createElement('template');
    t.innerHTML = html;
    const w = document.createTreeWalker(t.content, 129), cut = [];
    for (let n; (n = w.nextNode());) {
      if (n.nodeType == 8 && /^sn \d+$/.test(n.data) && !a.has(+n.data.slice(3))) cut.push(n);
      else if (n.nodeType == 1 && no.has(+(n.getAttribute('data-sn') ?? NaN))) {
        for (const x of [...n.attributes]) if (x.name != 'data-sn') n.removeAttribute(x.name);
        for (const c of [...n.childNodes]) if (c.nodeType == 3) c.remove();
      }
    }
    for (const s of cut) {
      for (let n = s.nextSibling, k = 0; n;) {
        if (n.nodeType == 8 && n.data == '/sn' && !k--) { n.remove(); break; }
        if (n.nodeType == 8 && (n.data == 'sn' || n.data.startsWith('sn '))) k++;
        const x = n.nextSibling;
        n.remove();
        n = x;
      }
    }
    return t.innerHTML;
  };
  const f = norm(first), p = norm(then);
  if (f === p) return null;
  let i = 0;
  while (f[i] === p[i]) i++;
  return `first frame: …${f.slice(Math.max(0, i - 100), i + 100)}…\npage:        …${p.slice(Math.max(0, i - 100), i + 100)}…`;
}
