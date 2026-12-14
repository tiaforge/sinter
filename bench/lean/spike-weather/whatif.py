# whatif.py: NOT checkpoints. Each entry removes one behaviour from c15.js (the all-behaviours floor) to show what it
# costs; writes w-<name>.js for each alone and w-all.js with all of them, and prints the gzip saving of each.
import re, subprocess
src = open('c15.js').read()
W = {}
W['progressive'] = [  # bind roots once, at DOMContentLoaded (no MutationObserver pass while parsing)
("""		let r = N, i = [...t], a = (t, n) => {
			if (document.body?.hasAttribute(`data-sn-failed`)) return !(i.length = 0);
			for (let o = 0; o < i.length;) {
				let s = i[o], l = ut(s[0]);
				!t && (!l || !At(l) || s[2] != null && !document.getElementById(`sn-t-` + s[2])) ? o++ : (i.splice(o, 1), l && z(() => s[1](l, e), r));
			}
			return !i.length;
		};
		if (a(document.readyState != `loading`)) return;
		let s = () => {
			c.disconnect();
		}, c = new MutationObserver(() => a() && s());
		c.observe(document, {
			childList: !0,
			subtree: !0
		}), document.addEventListener(`DOMContentLoaded`, () => {
			s(), a(!0);
		}, { once: !0 });""","""		let r = N, a = () => {
			if (!document.body?.hasAttribute(`data-sn-failed`)) for (let s of t) {
				let l = ut(s[0]);
				l && z(() => s[1](l, e), r);
			}
		};
		document.readyState != `loading` ? a() : document.addEventListener(`DOMContentLoaded`, a, { once: !0 });""")]
W['hold'] = [  # no early-submit hold and replay
("""	if (document.readyState != `complete`) {
		document.addEventListener(`submit`, Yt, !0);
		addEventListener(`load`, () => {
			document.removeEventListener(`submit`, Yt, !0);
			Jt(1);
		}, { once: !0 });
	}""",""),(", G.length && !Kt && (Kt = !0, queueMicrotask(Jt));",";")]
W['list-moves'] = [  # list: no longest-kept-run (re-insert every row in order), no focus restoration, no duplicate keys
("""				if (l.has(r)) {
					let e = (b ??= /* @__PURE__ */ new Map()).get(r) ?? 1;
					b.set(r, e + 1), r = (typeof r == `object` ? sn.get(r) ?? (sn.set(r, ++cn), cn) : r) + `\\0` + e;
				}
""",""),
("""			let C = document.activeElement, w = e.parentNode, T = -1, E, D = 0;
			for (let e of v.values()) {
				let t = e.n;
				T < 0 && t.some((e) => e.contains(C)) && (T = e.o - D, E = on(t).indexOf(C)), D++, L(e.s), rn(t);
			}
			let O = e;
			if (u) {
				let t = document.createDocumentFragment();
				for (let e of l.values()) t.append(e.f), e.f = null;
				e.before(t);
			} else {
				let e = [...l.values()], t = Qt(e);
				for (let n = e.length - 1; n >= 0; n--) {
					let r = e[n];
					r.f ? (O.before(r.f), r.f = null) : !t.has(r) && r.n.at(-1).nextSibling !== O && O.before(...r.n), O = r.n[0];
				}
			}
			if (v = l, T >= 0 && !C.isConnected) {
				let e = [...l.values()], t = e[Math.min(T, e.length - 1)], n = t ? on(t.n) : [];
				(n[E] ?? n[0] ?? (w.matches(an) || (w.tabIndex = -1), w)).focus();
			}""","""			for (let e of v.values()) L(e.s), rn(e.n);
			for (let t of l.values()) e.before(...t.n);
			v = l;""")]
W['reload'] = [  # resources: no reload on pageshow/online/prerender activation
("""		let t = Y.map((t, j) => An(e, t, j)), i = () => {
			for (let e of t) e();
		};
		if (B(y(`pageshow`, (e) => e?.persisted && i())), B(y(`online`, i)), document.prerendering) {
			let e = () => {
				document.prerendering || (document.removeEventListener(`prerenderingchange`, e), i());
			};
			Zn(document, `prerenderingchange`, e);
		}""","""		Y.map((t, j) => An(e, t, j));"""),
("""		}, t.deps), () => q ??= Promise.resolve().then(() => {
			q = null, T != null && j(T);
		});""","""		}, t.deps);""")]
W['abort+snerror'] = [  # resources: no abort of a superseded load, no sn-error event (onError only)
("""		B(() => {
			C = !0, E?.abort();
		});
		let j = (n) => {
			if (C) return;
			E?.abort();
			let s = E = new AbortController();""","""		let j = (n) => {
			let s = new AbortController();"""),
("					}) : await Te(n, { signal: s.signal }), s.signal.aborted) return;","					}) : await Te(n, { signal: s.signal }), 0) return;"),
("					if (s.signal.aborted) return;\n","",),
("Hn(x.error, a);","M.onError?.(x.error, document);"),
("i == null ? (E?.abort(), (x.loadedAt","i == null ? ((x.loadedAt")]
W['request'] = [  # request core: no origin allow-list, no body encoding/headers, no SinterError detail; plain JSON
("""		let n = new URL(e, v());
		if (n.origin != new URL(v()).origin && !M.origins.some((e) => new URL(e).origin == n.origin)) throw new O(0, null, `request to ${n.origin} refused: origin not allowed`);
		ye ??= M.request.reduceRight((e, t) => (n) => t(n, e), ve);
		let r = (t.method ?? `GET`).toUpperCase(), i = new Headers(t.headers), a = r == `GET` ? void 0 : t.body;
		a instanceof URLSearchParams ? (a = String(a), i.set(`Content-Type`, `application/x-www-form-urlencoded;charset=UTF-8`)) : a != null && !(a instanceof FormData) && (a = JSON.stringify(a), i.set(`Content-Type`, `application/json`)), i.has(`Accept`) || i.set(`Accept`, `application/json`);
		return ye(new Request(n, {
				method: r,
				headers: i,
				body: a ?? null,
				credentials: `same-origin`,
				signal: t.signal ?? null,
				keepalive: r != `GET` && (a == null || a.length < 6e4),
				...t.priority && { priority: t.priority }
			}));""","""		ye ??= M.request.reduceRight((e, t) => (n) => t(n, e), ve);
		return ye(new Request(new URL(e, v()), t));"""),
("""		let r = n.status == 204 ? `` : await n.text(), i = null;
		if (r) {
			if (!/[/+]json\\b/i.test(n.headers.get(`Content-Type`) ?? ``)) i = r;
			else try {
				i = JSON.parse(r);
			} catch {
				throw new O(n.status, r, `invalid JSON`);
			}
		}
		if (!n.ok) {
			let e = typeof i == `string` ? i.length < 200 && i.trim() : i?.message ?? i?.error, t = typeof e == `string` && e ? e : null;
			throw new O(n.status, i, t ?? `${n.status} ${n.statusText}`.trim(), t);
		}
		return i;""","""		if (!n.ok) throw new O(n.status, null, n.status);
		return n.json();""")]
W['key-guard'] = [  # key filters: no editable-target guard, no IME/modifier checks
("""		let a = r.key ?? ``, o = r.target;
		if (r.isComposing || o != n && o.localName && je(o, e) || a != e) return !1;
		return r.ctrlKey || r.altKey || r.shiftKey || r.metaKey ? !1 : (r.preventDefault(), !0);""","""		return r.key == e && (r.preventDefault(), !0);""")]
W['model-extras'] = [  # text model: no typed-before-binding, no form reset
("		document.readyState != `complete` && e.value != e.defaultValue && y(), R(() => {","		R(() => {"),
("}, n), Gt(e.form, `reset`, (t) => (h(() => t.defaultPrevented || y()), 0)), x(`change`), x(`input`);","}, n), x(`input`);")]
W['if-focus'] = [("let p = document.activeElement;\n",""),("}, o)), p?.id && !p.isConnected && document.getElementById(p.id)?.focus();","}, o));")]
W['effect-order'] = [("let t = [...P].sort((e, t) => e.id - t.id);","let t = [...P];")]
def size(code, name):
    open(name, 'w').write(code)
    out = subprocess.run(['node', 'min.mjs', name], capture_output=True, text=True)
    m = re.search(r'gzip (\d+)', out.stdout)
    if not m: raise SystemExit(out.stderr)
    return int(m.group(1))
def apply(code, reps):
    for a, b in reps:
        assert code.count(a) == 1, a[:80]
        code = code.replace(a, b)
    return code
base = size(src, 'c15.js')
print('c15 (all behaviours)', base)
allc = src
for k, reps in W.items():
    print(f'  without {k:15s} {base - size(apply(src, reps), f"w-{k}.js"):5d} B saved')
    allc = apply(allc, reps)
print('w-all (all of the above dropped)', size(allc, 'w-all.js'))
