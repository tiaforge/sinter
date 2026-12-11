// Compile-time runtime prototype: plain state, dirty bits from the compiler's write lists, no proxies, no effects.

// A page: `flush(bits)` re-runs the bindings whose dependencies intersect `bits`, once per microtask.
export function page(flush) {
  let bits = 0, queued = 0;
  return (b) => {
    bits |= b;
    if (!queued) { queued = 1; queueMicrotask(() => { queued = 0; const d = bits; bits = 0; flush(d); }); }
  };
}

// Delegated events: an element's handler is `el.$h`, a row's context `el.$r`.
export function events(root, types) {
  for (const t of types) root.addEventListener(t, (e) => {
    let h, r;
    for (let n = e.target; n && n !== root.parentNode; n = n.parentNode) {
      if (!h && n.$h) h = n.$h;
      if (n.$r) { r = n.$r; break; }
    }
    h && h(r, e);
  });
}

// The comment pair `<!--sn id-->…<!--/sn-->` of a node.
export const anchor = (root, id) => {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
  for (let n; (n = w.nextNode());) if (n.data == 'sn ' + id) return [n, n.nextSibling];
};

// Keyed list by item identity. L = { s: start comment, e: end comment, m: Map item → row, r: rows, make(item), drop(row) }
export function list(L, items) {
  const old = L.r, n = items.length, m = L.m, p = L.e.parentNode;
  let any = 0;
  if (n && old.length) for (let i = 0; i < n; i++) if (m.has(items[i])) { any = 1; break; }
  if (!any) {
    if (old.length) {
      for (const r of old) L.drop(r);
      if (p.firstChild === L.s && p.lastChild === L.e) { p.textContent = ''; p.append(L.s, L.e); }
      else { const g = document.createRange(); g.setStartAfter(L.s); g.setEndBefore(L.e); g.deleteContents(); }
      m.clear();
    }
    const f = document.createDocumentFragment(), rows = (L.r = new Array(n));
    for (let i = 0; i < n; i++) { const r = L.make(items[i]); r.i = i; m.set(items[i], r); f.appendChild(r.el); rows[i] = r; }
    p.insertBefore(f, L.e);
    return;
  }
  const rows = new Array(n), next = new Map();
  let kept = 0;
  for (let i = 0; i < n; i++) {
    const it = items[i];
    let r = m.get(it);
    if (r) { m.delete(it); kept++; } else r = L.make(it), (r.i = -1);
    next.set(it, r); rows[i] = r;
  }
  for (const r of m.values()) { L.drop(r); r.el.remove(); }
  L.m = next; L.r = rows;
  // rows whose old positions are increasing stay; the rest move
  const keep = lis(rows);
  let at = L.e;
  for (let i = n - 1; i >= 0; i--) {
    const r = rows[i];
    if (!keep[i]) p.insertBefore(r.el, at);
    at = r.el; r.i = i;
  }
}

// keep[i] = 1 for rows on a longest increasing run of old positions (new rows are -1, never kept)
function lis(rows) {
  const n = rows.length, keep = new Uint8Array(n);
  let sorted = 1, last = -1;
  for (let i = 0; i < n; i++) { const o = rows[i].i; if (o < 0) continue; if (o < last) { sorted = 0; break; } last = o; }
  if (sorted) { for (let i = 0; i < n; i++) keep[i] = rows[i].i >= 0; return keep; }
  const tails = [], prev = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const o = rows[i].i; if (o < 0) continue;
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; rows[tails[mid]].i < o ? (lo = mid + 1) : (hi = mid); }
    prev[i] = lo ? tails[lo - 1] : -1; tails[lo] = i;
  }
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) keep[i] = 1;
  return keep;
}
