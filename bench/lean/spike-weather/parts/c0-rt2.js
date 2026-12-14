	var At = (e) => {
		for (; e && e !== document; e = e.parentNode) if (e.nextSibling) return !0;
		return !1;
	};
	var Nt = (e, t, n, r, i) => {
		t[`$s` + n] = hn(r(t), i, n);
	};
	var Pt = (e, t) => vt[e] ??= document.getElementById(`sn-t-` + e).content;
	var It = (e) => e == null ? `` : String(e);
	var W = (e, t, n, r, i) => {
		return R(() => {
			let n = `` + (r(t) ?? ``);
			e.nodeType == 3 ? e.data !== n && (e.data = n) : e.textContent !== n && (e.textContent = n);
		}, n, t);
	};
	var Lt = (e, t, n, r, i) => R(() => {
		let n = i(t);
		if (n == null || n === !1) e.removeAttribute(r);
		else {
			let t = n === !0 ? `` : String(n);
			e.getAttribute(r) !== t && e.setAttribute(r, t);
		}
	}, n, t);
	var Rt = (e, t, n, r, i) => R(() => {
		let n = !!i(t);
		e.classList.contains(r) != n && e.classList.toggle(r, n);
	}, n, t);
	var zt = (e, t, n, r) => R(() => {
		let n = !r(t);
		e.hidden != n && (e.hidden = n);
	}, n, t);
	function Bt(e, t, n, r, i, a, o, s, c) {
		let l = () => a(t), u = (e) => {
			o(t, e), ot(r, t);
		};
		let _, ee = () => {
			let t = _;
			e.value !== It(t) && (e.value = It(t));
		}, v = () => R(() => {
			_ = l(), ee();
		}, n, t), y = () => u(e.value);
		if (document.readyState != `complete` && (e.localName == `input` || e.localName == `textarea`) && e.value != e.defaultValue && (_ = l(), y()), false);
		else v();
		let b = i == `text` ? `input` : `change`, x = (t, n) => Gt(e, t, (t) => (t.target == e && n(), 0), 1);
		if (e.form && Gt(e.form, `reset`, (t) => (h(() => t.defaultPrevented || y(), 0, `task`), 0)), true) b == `input` && x(`change`, y), x(b, () => {
			y();
		});
	}
	function Vt(e, t, n, r, i, a, o = 0, s) {
		let c = Ut.get(i) ?? (Ut.set(i, /* @__PURE__ */ new Map()), Ut.get(i)), l = a == null && !s ? `` : a + `\0` + o + `\0` + s, u = c.get(l);
		u || c.set(l, u = (e, t, r) => {
			if (a != null && !Me(a, o, t, e, !1)) return 0;
			let c = () => {
				try {
					i(zn(r, t, e));
				} catch (e) {
					console.error(e);
				}
				ot(n, r);
			};
			return c(), 1;
		}), Gt(e, r, u, 0, t);
	}
	var Ut = /* @__PURE__ */ new WeakMap();
	var Wt = /* @__PURE__ */ new Set();
	var Gt = (e, t, n, r, i) => {
		let a = e.$h ??= [];
		r ? a.unshift(t, n, i) : a.push(t, n, i), Wt.has(t) || (Wt.add(t), document.addEventListener(t, Xt, !0)), G.length && !Kt && (Kt = !0, queueMicrotask(Jt));
	};
	var G = [];
	var Kt = !1;
	var qt = (e, t) => !!e.$h?.includes(t);
	function Jt(e) {
		for (Kt = !1; G.length && (e === 1 || qt(G[0][0], G[0][1]));) {
			let [, e, t, n, r] = G.shift();
			if (t.isConnected) {
				if (e == `submit`) try {
					t.requestSubmit(r);
				} catch {
					t.requestSubmit();
				}
				else t.dispatchEvent(new n.constructor(e, n));
			}
		}
	}
	function Yt(e) {
		let t = de(e);
		t && !qt(t, e.type) && (e.preventDefault(), e.stopImmediatePropagation(), G.push([
			t,
			e.type,
			e.target,
			e,
			e.submitter
		]));
	}
	if (typeof document < `u` && document.readyState != `complete`) {
		for (let e of [`click`, `submit`]) document.addEventListener(e, Yt, !0);
		addEventListener(`load`, () => {
			for (let e of [`click`, `submit`]) document.removeEventListener(e, Yt, !0);
			Jt(1);
		}, { once: !0 });
	}
	function Xt(e) {
		let t = e.target.nodeType == 1 ? e.target : e.target.parentElement;
		for (; t; t = t.parentElement) {
			let n = 0, r = t.$h;
			if (r) for (let i = 0; i < r.length; i += 3) r[i] == e.type && (n |= r[i + 1](e, t, r[i + 2]));
			if (n && (e instanceof CustomEvent && e.bubbles ? e.defaultPrevented : !/^key/.test(e.type) || e.defaultPrevented || n & 2)) return;
		}
	}
	var K = (e, t) => {
		let n = [];
		if (!e) return n;
		let r = ht(t);
		for (let t = e; t && (n.push(t), t !== r); t = t.nextSibling);
		return n;
	};
	function Zt(e, t, n, r, i, a) {
		let o = N, s = yt, c, l = null, u = null, d = null;
		R(() => {
			let n = !!r(t);
			if (n === c) return;
			if (c = n, false);
			let p = document.activeElement;
			d && (L(d), rn(K(l, u)), l = u = d = null);
			let m = n ? i : a;
			m != null && (d = z(() => {
				let n = St(s, m, t);
				[l, u] = [n.firstChild, n.lastChild], e.before(n);
			}, o)), p?.id && !p.isConnected && document.getElementById(p.id)?.focus();
		}, n, t), B(() => {
			d && L(d), rn(K(l, u));
		});
	}
	function Qt(e) {
		let t = -1, n = !0;
		for (let r of e) if (!r.f && r.was != null) {
			if (r.was < t) {
				n = !1;
				break;
			}
			t = r.was;
		}
		if (n) {
			let t = /* @__PURE__ */ new Set();
			for (let n of e) !n.f && n.was != null && t.add(n), n.was = null;
			return t;
		}
		let r = [], i = /* @__PURE__ */ new Map();
		for (let t of e) {
			if (t.f || t.was == null) continue;
			let e = 0, n = r.length;
			for (; e < n;) {
				let i = e + n >> 1;
				r[i].was < t.was ? e = i + 1 : n = i;
			}
			i.set(t, e ? r[e - 1] : null), r[e] = t;
		}
		let a = /* @__PURE__ */ new Set();
		for (let e = r[r.length - 1]; e; e = i.get(e)) a.add(e);
		for (let t of e) t.was = null;
		return a;
	}
	function $t(e, t, n, r, i, a, o, s, c, l = 0, u) {
		let d = N, f = yt, p = l & 1, m = l & 2, h = false, _ = typeof a == `function` ? (e, n) => a(dn(t, {
			[o]: e,
			...s && { [s]: n },
			...c && { [c]: n }
		})) : null, v = /* @__PURE__ */ new Map();
		if (R(() => {
			let n = r(t), a = n == null ? [] : Array.isArray(n) ? n : [...n], l = /* @__PURE__ */ new Map(), u = !v.size, b;
			for (let e = 0; e < a.length; e++) {
				let n = a[e], r = _(n, e);
				if (l.has(r)) {
					let e = (b ??= /* @__PURE__ */ new Map()).get(r) ?? 1;
					b.set(r, e + 1), r = (typeof r == `object` ? sn.get(r) ?? (sn.set(r, ++cn), cn) : r) + `\0` + e;
				}
				let y = u ? null : v.get(r);
				if (y) {
					v.delete(r), y.was = y.o;
					let t = y.sc, i = t[c || s] !== e, a = m || I;
					t[o] !== n && (fn(t, o, n), a = 1), i && (s && (t[s] = e), c && (t[c] = e), p && (a = 1)), a && Ke(y.s, I);
				} else {
					let r = Object.create(t);
					if (fn(r, o, n), s && (r[s] = e), c && (r[c] = e), y = { sc: r }, false);
					else y.s = z(() => {
						let e = St(f, i, r, 1);
						y.f = e, e.nodeType == 11 ? (y.first = e.firstChild, y.last = e.lastChild) : y.first = y.last = e;
					}, d), y.s.b = 1;
				}
				y.o = e, l.set(r, y);
			}
			let C = document.activeElement, w = e.parentNode;
			if (!l.size && v.size && e.$s && w.firstChild === e.$s && w.lastChild === e) {
				let t = C !== w && w.contains(C);
				for (let e of v.values()) L(e.s);
				w.replaceChildren(e.$s, e), v = l, t && (w.matches(an) || (w.tabIndex = -1), w).focus();
				return;
			}
			let T = -1, E, D = 0;
			for (let e of v.values()) {
				let t = K(e.first, e.last);
				T < 0 && t.some((e) => e.contains(C)) && (T = e.o - D, E = on(t).indexOf(C)), D++, L(e.s), rn(t);
			}
			let O = e;
			if (u) {
				let t = document.createDocumentFragment();
				for (let e of l.values()) e.f && t.append(e.f), e.f = null;
				e.before(t);
			} else {
				let e = [...l.values()], t = Qt(e);
				for (let n = e.length - 1; n >= 0; n--) {
					let r = e[n];
					r.f ? (O.before(r.f), r.f = null) : r.first && !t.has(r) && ht(r.last).nextSibling !== O && O.before(...K(r.first, r.last)), O = r.first ?? O;
				}
			}
			if (v = l, T >= 0 && !C.isConnected) {
				let e = [...l.values()], t = e[Math.min(T, e.length - 1)], n = t ? on(K(t.first, t.last)) : [];
				(n[E] ?? n[0] ?? (w.matches(an) || (w.tabIndex = -1), w)).focus();
			}
		}, n, t), h);
		B(() => {
			for (let e of v.values()) L(e.s), rn(K(e.first, e.last));
		});
	}
	var rn = (e) => {
		for (let t of e) t.remove();
	};
	var an = `a[href],button,input,select,textarea,summary,[tabindex],[contenteditable]`;
	var on = (e) => e.flatMap((e) => e.nodeType == 1 ? [e, ...e.querySelectorAll(an)] : []).filter((e) => e.matches(an) && !e.closest(`:disabled,[hidden],[inert]`));
	var sn = /* @__PURE__ */ new WeakMap();
	var cn = 0;
	var dn = (e, t) => Object.create(e, Object.getOwnPropertyDescriptors(t));
	var fn = (e, t, n) => {
		e[t] = n;
	};
	var pn = (e) => {
		try {
			let t = _().getItem(`sn:` + e);
			return t == null ? void 0 : JSON.parse(t);
		} catch {
			return;
		}
	};
	var mn = (e, t) => {
		try {
			_().setItem(`sn:` + e, JSON.stringify(t));
		} catch {}
	};
	function hn(e, t, n) {
		if (t) {
			let r = pn(t);
			if (r && typeof r == `object`) for (let t of Object.keys(e)) Object.hasOwn(r, t) && (e[t] = r[t]);
			We(He(() => mn(t, JSON.parse(JSON.stringify(e))), 0, null, it(V.x[`$s${n}.**`])));
		}
		return e;
	}
	var gn = () => Ee;
	var q;
	var _n = {};
	var vn = {};
	var Y = [];
	var Tn = (e, t) => [...t.deps ?? [], ...[]];
	function En(e, t) {
		for (let n of t) {
			let t = {}, r = {
				loading: !1,
				error: null,
				loadedAt: null
			};
			for (let e in r) Dn(t, e, `$meta.` + n.name, r[e]);
			e.$meta[n.name] = t, Dn(e.$r, n.name, `$r.` + n.name, null);
		}
	}
	var Dn = (e, t, n, r) => Object.defineProperty(e, t, {
		enumerable: !0,
		configurable: !0,
		get: () => r,
		set: (e) => {
			e !== r && (r = e, st(n));
		}
	});
	function On(e, t, n, r) {
		En(e, Y);
		for (let i of Y) An(e, i, t, n, r);
		let i = () => {
			for (let e of Y) _n[e.name]?.load();
		};
		if (B(y(`pageshow`, (e) => e?.persisted && i())), B(y(`online`, i)), document.prerendering) {
			let e = () => {
				if (!document.prerendering) {
					document.removeEventListener(`prerenderingchange`, e);
					for (let e of Y) _n[e.name]?.load();
				}
			};
			Zn(document, `prerenderingchange`, e);
		}
	}
	function An(e, t, n, r, i) {
		let { name: a, url: o } = t, s = false, c = t.when, l = t.call, u = t.select, d = t.then, y = false;
		n = null, vn[a] = t;
		let x = e.$meta[a], C = !1;
		B(() => {
			C = !0, E?.abort();
		});
		let T, E, te = (n, r, i, o, c) => {
			c = n ?? null, e.$r[a] = c;
		}, ne = (e, n, r) => {
			let [i, a] = le(e, u, s);
			return te(i, a, n, null), x.error = null, i;
		}, re = (n) => {
			x.loadedAt = new Date(m()), x.loading = !1, d && (d(dn(e, { $result: n })), ot(t.w, e));
		}, ie = (e, t) => {
			if (x.error = e, x.loading = !1, false);
			t || Hn(e, null, a);
		}, ue = null, de = !1, A, j = (n, r, i, o) => {
			if (C) return;
			if (E?.abort(), false);
			let s = E = new AbortController();
			let c = n;
			o || (x.loading = !0), (async () => {
				let t;
				try {
					t = await u();
				} finally {
					s.signal.aborted;
				}
				t && re(t[0]);
			})();
			async function u() {
				let u;
				try {
					if (l) u = await l.run(r, {
						signal: s.signal,
						request: (e, t) => gn().send(e, {
							...t,
							signal: s.signal
						}),
						el: null
					});
					else u = await gn().send(c, { signal: s.signal });
					if (s.signal.aborted) return;
				} catch (e) {
					if (s.signal.aborted) return;
					ie(l ? await Vn(e) : he(e), o && x.error != null);
					return;
				}
				return [ne(u, i, c)];
			}
		}, M = () => {
			if (c && !c(e)) return null;
			if (l) {
				let t = A = l.args(e);
				return JSON.stringify(t);
			}
			try {
				return o(e);
			} catch (e) {
				return er(17, [a, e?.message ?? e], () => console.error(e)), null;
			}
		};
		R(() => {
			let i = M();
			if (i === T) return;
			T = i, i == null ? (E?.abort(), (x.loadedAt || x.error) && (e.$r[a] = null, x.loadedAt = x.error = null), x.loading = !1) : (() => {
				j(i, l && A);
			})();
		}, Tn(e, t), e), _n[a] = {
			url: () => T == null || l || y ? null : o(e),
			load(e) {
				return e || (de = !0), ue ??= Promise.resolve().then(() => {
					ue = null;
					let e = !de;
					de = !1, T != null && j(T, l && A, void 0, e);
				});
			},
			page: (e) => false
		};
	}
	var Rn = (e) => {
		return {};
	};
	var zn = (e, t, n, r) => Object.assign(Object.create(e), {
		$event: n,
		$el: t
	}, r);
	var Vn = (e) => {
		if (e instanceof O) return e;
		let t = (e instanceof Error ? e.message : typeof e == `string` ? e : ``) || null;
		return new O(null, e, t ?? String(e), t);
	};
	function Hn(e, t, n) {
		let r = t ?? document, i = new CustomEvent(`sn-error`, {
			detail: {
				error: e,
				element: r,
				resource: n
			},
			bubbles: !0,
			cancelable: !0
		});
		r.dispatchEvent(i), i.defaultPrevented || M.onError?.(e, r);
	}
	var Zn = (e, t, n, r) => {
		e.addEventListener(t, n, r), B(() => e.removeEventListener(t, n, r));
	};
	function Qn(e, t, n, r) {
		let i = (r) => {
			Y = e, yt = t;
			try {
				tr = z(n, null);
			} finally {}
			return 1;
		};
		return i();
	}
	var er = (e, t, n) => n?.();
	var tr = null;
	function fr(e, t, n, r, i, a, o) {
		V = e, $e = [], nt = [];
		let c = {}, l = null;
		if (q = {
			$r: {},
			$meta: {},
			$url: c,
			$f: Rn(null),
			get $now() {
				return l;
			},
			$m: (e, t) => t,
			$d: null
		}, false);
		return o?.(q), q;
	}
