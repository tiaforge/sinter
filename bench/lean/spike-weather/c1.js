

// ../../../spike-b-out/base-nomin/assets/index-BFccJzcS.js
	var e = {
		0: `Clear sky`,
		1: `Mainly clear`,
		2: `Partly cloudy`,
		3: `Overcast`,
		45: `Fog`,
		48: `Depositing rime fog`,
		51: `Light drizzle`,
		53: `Moderate drizzle`,
		55: `Dense drizzle`,
		56: `Light freezing drizzle`,
		57: `Dense freezing drizzle`,
		61: `Slight rain`,
		63: `Moderate rain`,
		65: `Heavy rain`,
		66: `Light freezing rain`,
		67: `Heavy freezing rain`,
		71: `Slight snow fall`,
		73: `Moderate snow fall`,
		75: `Heavy snow fall`,
		77: `Snow grains`,
		80: `Slight rain showers`,
		81: `Moderate rain showers`,
		82: `Violent rain showers`,
		85: `Slight snow showers`,
		86: `Heavy snow showers`,
		95: `Thunderstorm`,
		96: `Thunderstorm with slight hail`,
		99: `Thunderstorm with heavy hail`
	};
	var t = (t) => e[t] ?? `Unknown`;
	function n(e, t = 1) {
		return e === 0 ? t ? `☀️` : `🌙` : e <= 3 ? t ? `⛅` : `☁️` : e <= 48 ? `🌫️` : e <= 67 || e >= 80 && e <= 82 ? `🌧️` : e <= 77 ? `❄️` : e <= 86 ? `🌨️` : `⛈️`;
	}
	function r(e) {
		return e === 0 ? `weather-condition-sunny` : e >= 51 && e <= 67 || e >= 80 && e <= 82 ? `weather-condition-rainy` : e >= 95 ? `weather-condition-stormy` : `weather-condition-cloudy`;
	}
	var i = (e) => `${Math.round(e ?? 0)}°C`;
	var a = (e) => `${Math.round(e ?? 0)}%`;
	var o = [
		`N`,
		`NNE`,
		`NE`,
		`ENE`,
		`E`,
		`ESE`,
		`SE`,
		`SSE`,
		`S`,
		`SSW`,
		`SW`,
		`WSW`,
		`W`,
		`WNW`,
		`NW`,
		`NNW`
	];
	var s = (e) => o[Math.round(e / 22.5) % 16];
	function c(e, t = /* @__PURE__ */ new Date()) {
		let n = new Date(e), r = new Date(t);
		return r.setDate(t.getDate() + 1), n.toDateString() === t.toDateString() ? `Today` : n.toDateString() === r.toDateString() ? `Tomorrow` : n.toLocaleDateString(`en-US`, { weekday: `long` });
	}
	var l = (e) => e ? new Date(e).toLocaleTimeString(`en-US`, {
		hour: `2-digit`,
		minute: `2-digit`,
		hour12: !1
	}) : `–`;
	function u(e) {
		if (!e) return [];
		let t = e.daily;
		return t.time.slice(0, 7).map((e, n) => ({
			date: e,
			high: t.temperature_2m_max[n],
			low: t.temperature_2m_min[n],
			code: t.weather_code[n],
			sunrise: t.sunrise?.[n],
			sunset: t.sunset?.[n],
			rain: t.rain_sum?.[n],
			uv: t.uv_index_max?.[n],
			precipitation: t.precipitation_probability_max?.[n]
		}));
	}
	function d(e) {
		return new Promise((t, n) => {
			if (!navigator.geolocation) return t(null);
			e.signal.addEventListener(`abort`, () => n(e.signal.reason)), navigator.geolocation.getCurrentPosition(({ coords: e }) => t({
				latitude: e.latitude,
				longitude: e.longitude
			}), () => t(null), {
				timeout: 1e4,
				maximumAge: 3e5
			});
		});
	}
	var f = globalThis;
	var p = (e) => {
		try {
			return e();
		} catch {
			return null;
		}
	};
	var m = () => Date.now();
	var h = (e, t, n) => f.setTimeout(e, t);
	var _ = () => p(() => f.localStorage);
	var v = () => f.location.href;
	var y = (e, t) => (f.addEventListener(e, t), () => f.removeEventListener(e, t));
	var O = class extends Error {
		status;
		body;
		detail;
		stale;
		constructor(e, t, n, r = null, i = !1) {
			super(n), this.status = e, this.body = t, this.detail = r, this.stale = i, this.name = `SinterError`;
		}
	};
	var re = (e) => encodeURIComponent(String(e ?? ``)).replace(/^\.\.?$/, (e) => e.replace(/\./g, `%2E`));
	var ie = (e) => {
		let t = [];
		for (let n of e) if (typeof n == `string`) t.push(n);
		else for (let e of Array.isArray(n[1]) ? n[1] : [n[1]]) e != null && t.push(n[0] + `=` + re(e));
		return t.length ? `?` + t.join(`&`) : ``;
	};
	var ce = (e, t) => {
		if (t) for (let n of t.split(`.`)) e = e?.[n];
		return e;
	};
	var le = (e, t, n) => {
		let r = n ? ce(e, n) : null;
		return [ce(e, t), r == null ? null : +r];
	};
	var ue = `[data-sn-click],a[href],input,select,textarea,label,[commandfor]`;
	var de = (e, t) => {
		let n = e.type == `submit`;
		for (let r = e.target.nodeType == 1 ? e.target : null; r; r = r.parentElement) {
			let e = t?.(r);
			if (e) return e & (n ? 2 : 1) ? r : null;
			if (n ? r.hasAttribute(`data-sn-submit`) : r.matches(ue)) return r.hasAttribute(n ? `data-sn-submit` : `data-sn-click`) ? r : null;
		}
		return null;
	};
	var M = {
		request: [],
		onError: null,
		confirm: null,
		fieldErrors: null,
		origins: [],
		apis: []
	};
	function fe(e) {
		Object.assign(M, e);
	}
	var pe = (e) => {
		M.origins = [.../* @__PURE__ */ new Set([...M.origins, ...e])];
	};
	var me = (e) => e?.name == `AbortError`;
	var he = (e) => e instanceof O ? e : new O(0, null, e?.message || `network error`);
	var ve = (e) => {
		return fetch(e);
	};
	var ye = null;
	async function Ce(e, t = {}) {
		let n = new URL(e, v());
		if (n.origin != new URL(v()).origin && !M.origins.some((e) => new URL(e).origin == n.origin)) throw new O(0, null, `request to ${n.origin} refused: origin not allowed`);
		ye ??= M.request.reduceRight((e, t) => (n) => t(n, e), ve);
		let r = (t.method ?? `GET`).toUpperCase(), i = new Headers(t.headers), a = r == `GET` ? void 0 : t.body;
		a instanceof URLSearchParams ? (a = String(a), i.set(`Content-Type`, `application/x-www-form-urlencoded;charset=UTF-8`)) : a != null && !(a instanceof FormData) && (a = JSON.stringify(a), i.set(`Content-Type`, `application/json`)), i.has(`Accept`) || i.set(`Accept`, `application/json`);
		let c = async () => {
			return await ye(new Request(n, {
				method: r,
				headers: i,
				body: a ?? null,
				credentials: `same-origin`,
				signal: t.signal ?? null,
				keepalive: r != `GET` && (a == null || a.length < 6e4),
				...t.priority && { priority: t.priority }
			}));
		}, l = () => c();
		return l();
	}
	async function we(e, t) {
		return Te(e, t);
	}
	async function Te(e, t) {
		let n;
		try {
			n = await Ce(e, t);
		} catch (e) {
			throw me(e) ? e : he(e);
		}
		let r = n.status == 204 ? `` : await n.text(), i = null;
		if (r) {
			if (!/[/+]json\b/i.test(n.headers.get(`Content-Type`) ?? ``)) i = r;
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
		return i;
	}
	var Ee = {
		send: we,
		raw: Ce,
		waiting: 0
	};
	var je = (e, t) => {
		let n = e.localName, r = t == `Enter` || t == ` `;
		return (e.isContentEditable ?? !!e.closest?.(`[contenteditable]:not([contenteditable=false])`)) || n == `textarea` || n == `select` || (n == `input` ? r || !/^(button|submit|reset|checkbox|radio|image|file|color)$/.test(e.type) : r && /^(button|a|summary)$/.test(n));
	};
	function Me(e, t, n, r, i) {
		let a = r.key ?? ``, o = r.target;
		if (r.isComposing || o != n && o.localName && je(o, e) || a != e) return !1;
		return r.ctrlKey || r.altKey || r.shiftKey || r.metaKey ? !1 : (r.preventDefault(), !0);
	}
	var N = null;
	var Pe = 0;
	var P = /* @__PURE__ */ new Set();
	var F = !1;
	function Fe(e) {
		e.dead || (P.add(e), Ie());
	}
	var Ie = () => {
		if (!F) F = !0, queueMicrotask(ze);
	};
	function ze() {
		for (let e = 0; e < 100 && (H.length || P.size); e++) {
			H.length && lt();
			let t = [...P].sort((e, t) => e.id - t.id);
			P.clear();
			for (let e of t) We(e);
		}
		if (F = !1, false);
	}
	function He(e, t, n, r) {
		let i = {
			id: Pe++,
			fn: e,
			d: t || null,
			S: n,
			t: r,
			in: 0,
			kids: null,
			ends: null,
			dead: !1,
			dl: null
		};
		if (N && (N.kids ??= []).push(i), i.d) for (let e of i.d) (Je[e] ??= /* @__PURE__ */ new Set()).add(i);
		return r != null && (Ye[r] ??= /* @__PURE__ */ new Set()).add(i), i;
	}
	function Ue(e) {
		let t = e.kids, n = e.ends;
		if (e.kids = e.ends = null, t) for (let e of t) L(e);
		if (n) for (let e of n) e();
	}
	var I = 0;
	function We(e) {
		if (e.dead) return;
		Ue(e);
		let t = N, n = I;
		N = e, I = e.in, e.in = 0;
		try {
			e.fn();
		} catch (e) {} finally {
			N = t, I = n;
		}
	}
	function L(e) {
		if (!e.dead) {
			if (e.dead = !0, P.delete(e), e.d) for (let t of e.d) Je[t].delete(e);
			e.t != null && Ye[e.t].delete(e), Ue(e);
		}
	}
	function R(e, t, n) {
		let r = He(e, t, n);
		return We(r), r;
	}
	function z(e, t = N) {
		let n = N;
		N = t;
		let r = He(null);
		N = r;
		try {
			e();
		} finally {
			N = n;
		}
		return r;
	}
	var B = (e) => N && (N.ends ??= []).push(e);
	var Ke = (e, t) => {
		if (e?.kids) for (let n of e.kids) n.dead || (n.fn ? (t && (n.in = 1), Fe(n)) : n.b || Ke(n, t));
	};
	var V = null;
	var H = [];
	var Je = [];
	var Ye = [];
	var $e = [];
	var nt = [];
	var rt = (e) => {
		let t = nt[e];
		if (t == null) {
			t = 0;
			for (let n = e; n >= 0; n = V.p[n]) t++;
			nt[e] = t;
		}
		return t;
	};
	var it = (e) => {
		let t = $e[e];
		if (t == null) {
			for (t = e; V.p[t] >= 0; t = V.p[t]);
			$e[e] = t;
		}
		return t;
	};
	function at(e, t) {
		e == null || e < 0 || !V || (H.push([e, 0]), Ie());
	}
	var ot = (e, t) => {
		if (e) for (let n of e) at(n, t);
	};
	var st = (e) => V && at(V.x[e] ?? -1);
	function lt() {
		let e = H;
		H = [];
		for (let [t, n] of e) {
			let e = V.r[t] || [];
			for (let r of e) {
				let e = r, i = Je[e];
				if (!i) continue;
				let a = V.k?.[t] == `**` ? rt(t) - 1 <= rt(e) : rt(t) > rt(e);
				for (let e of i) a && (e.in = 1), Fe(e);
			}
			let r = Je[t];
			if (r && !e.some((e) => e === t)) for (let e of r) Fe(e);
			let i = Ye[it(t)];
			if (i) for (let e of i) Fe(e);
		}
	}
	var U;
	var ut = (e) => {
		if (U && (e === void 0 || U.has(e) || document.readyState != `loading`)) return U;
		U = /* @__PURE__ */ new Map();
		let t = document.createTreeWalker(document, 129);
		for (let e; e = t.nextNode();) if (e.nodeType == 1) {
			let t = e.getAttribute(`data-sn`);
			t != null && U.set(+t, U.has(+t) ? null : e);
		} else if (e.data.startsWith(`sn `)) {
			let t = +e.data.slice(3);
			U.set(t, U.has(t) ? null : e);
		}
		return U;
	};
	var ft = (e) => {
		let t = ut(e).get(e), n = mt(t);
		return n || t.after(n = new Comment(`/sn`)), n.$s = t, n;
	};
	var pt = (e) => e.nodeType == 8 && (e.data == `sn` || e.data.startsWith(`sn `));
	var mt = (e) => {
		let t = 0;
		for (let n = e.nextSibling; n; n = n.nextSibling) if (n.nodeType == 8) {
			if (n.data == `/sn`) {
				if (!t--) return n;
			} else pt(n) && t++;
		}
	};
	var ht = (e) => e.nodeType == 8 && pt(e) ? mt(e) ?? e : e;
	var gt = (e) => {
		let t = ht(e);
		return t === e ? e.nextSibling : t;
	};
	// roots: [id, bind(node, scope), last template id it needs]; progressive binding while parsing (unchanged logic)
	var kt = (e, t) => {
		let r = N, i = [...t], a = (t, n) => {
			if (document.body?.hasAttribute(`data-sn-failed`)) return !(i.length = 0);
			U = null;
			let a = ut();
			for (let o = 0; o < i.length;) {
				let s = i[o], l = s[0] < 0 ? document : a.get(s[0]);
				l && !l.isConnected && (U = null, l = (a = ut()).get(s[0])), !t && s[0] >= 0 && (!l || !At(l) || s[2] != null && !document.getElementById(`sn-t-` + s[2])) ? o++ : (i.splice(o, 1), l && z(() => s[1](l, e), r));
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
		}, { once: !0 });
	};
	// template clone: a fragment of template n's content
	var tc = (n) => (vt[n] ??= document.getElementById(`sn-t-` + n).content).cloneNode(!0);
	// a fresh template's empty marker pair: the end marker, with $s its start
	var mk = (n) => {
		let e = n.nextSibling;
		return e.$s = n, e;
	};
	var vt = [];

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
		let o = N, c, l = null, u = null, d = null;
		R(() => {
			let n = !!r(t);
			if (n === c) return;
			if (c = n, false);
			let p = document.activeElement;
			d && (L(d), rn(K(l, u)), l = u = d = null);
			let m = n ? i : a;
			m != null && (d = z(() => {
				let n = m(t);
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
		let d = N, p = l & 1, m = l & 2, h = false, _ = typeof a == `function` ? (e, n) => a(dn(t, {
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
						let e = i(r);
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
			Y = e;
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
	if (!(globalThis[Symbol.for(`sinter`)] ??= {}).appC) {
		(globalThis[Symbol.for(`sinter`)] ??= {}).appC = 1;
		let e = new URLSearchParams(location.search), t = /HeadlessChrome|Playwright/.test(navigator.userAgent), n = e.get(`mock`) !== `false` && (e.get(`mock`) === `true` || t), r = {
			London: {
				name: `London`,
				country: `United Kingdom`,
				latitude: 51.5074,
				longitude: -.1278
			},
			Tokyo: {
				name: `Tokyo`,
				country: `Japan`,
				latitude: 35.6762,
				longitude: 139.6503
			},
			Paris: {
				name: `Paris`,
				country: `France`,
				latitude: 48.8566,
				longitude: 2.3522
			},
			"São Paulo": {
				name: `São Paulo`,
				country: `Brazil`,
				latitude: -23.5505,
				longitude: -46.6333
			},
			"New York": {
				name: `New York`,
				country: `United States`,
				latitude: 40.7128,
				longitude: -74.006
			}
		}, i = (e) => new Response(JSON.stringify(e), { headers: { "content-type": `application/json` } });
		fe({ request: [(e, t) => {
			if (!n) return t(e);
			let a = new URL(e.url);
			if (a.hostname === `geocoding-api.open-meteo.com`) {
				let e = a.searchParams.get(`name`) ?? ``;
				return Promise.resolve(i({ results: /Invalid|123/.test(e) ? [] : [r[e] ?? r.London] }));
			}
			return a.hostname === `api.open-meteo.com` ? fetch(new URL(`mocks/weather-data.json`, location.href)) : t(e);
		}] });
	}
	pe([`https://api.open-meteo.com`, `https://geocoding-api.open-meteo.com`]);
	// ---- page: direct code (generated from the IR) ----
	var pr = (e) => e.$meta.here.loading || e.$meta.place.loading || e.$meta.weather.loading;
	var mr = (e) => e.$s1.open === e.i;
	var hr = (e) => {
		e.$s1.open = e.$s1.open === e.i ? -1 : e.i;
	};
	// template 2: a day's details (if-branch in a row)
	var T2 = (e) => {
		let f = tc(2), d = f.childNodes[1], v = (k) => d.childNodes[k].childNodes[3];
		let x1 = v(1), x3 = v(3), x5 = v(5), x7 = v(7), x9 = v(9), x11 = v(11);
		W(x1, e, 0, (e) => l(e.d.sunrise));
		W(x3, e, 0, (e) => l(e.d.sunset));
		W(x5, e, 0, (e) => (e.d.rain ?? 0).toFixed(1) + ` mm`);
		W(x7, e, 0, (e) => (e.d.uv ?? 0).toFixed(1));
		W(x9, e, 0, (e) => a(e.d.precipitation));
		W(x11, e, 0, (e) => i(e.d.low) + ` to ` + i(e.d.high));
		return f;
	};
	// template 1: a forecast row
	var T1 = (e) => {
		let f = tc(1), w = f.childNodes[1], o = w.childNodes[5], p = o.childNodes[3];
		let xd = w.childNodes[1], xi = w.childNodes[3], xc = o.childNodes[1], xh = p.childNodes[1], xl = p.childNodes[3], xm = mk(w.childNodes[7]);
		Lt(w, e, [28], `aria-expanded`, mr);
		Lt(w, e, 0, `aria-label`, (e) => `View detailed forecast for ` + c(e.d.date));
		Rt(w, e, [28], `active`, mr);
		Vt(w, e, [28], `click`, hr);
		Vt(w, e, [28], `keydown`, hr, `Enter`, 0);
		Vt(w, e, [28], `keydown`, hr, ` `, 0);
		W(xd, e, 0, (e) => c(e.d.date));
		W(xi, e, 0, (e) => n(e.d.code));
		W(xc, e, 0, (e) => t(e.d.code));
		W(xh, e, 0, (e) => i(e.d.high));
		W(xl, e, 0, (e) => i(e.d.low));
		Zt(xm, e, [28], mr, T2);
		return f;
	};
	// template 0: the weather content (if-branch)
	var T0 = (e) => {
		let f = tc(0), y = f.firstChild.firstChild, w = y.firstChild.childNodes[1].firstChild, m = w.childNodes[1], g = m.childNodes[1], d = w.childNodes[2], v = (k) => d.childNodes[k].childNodes[1];
		let xl = w.firstChild, xi = m.firstChild, xt = g.firstChild, xc = g.childNodes[1], x0 = v(0), x1 = v(1), x2 = v(2), x3 = v(3), x4 = v(4), x5 = v(5), xs = mk(y.childNodes[1].childNodes[1].firstChild.childNodes[1]);
		W(xl, e, [3, 14, 16, 17, 27], (e) => e.$s1.city || e.$meta.here.loadedAt && !e.$r.here ? e.$r.place.name + (e.$r.place.country ? `, ` + e.$r.place.country : ``) : `Current Location`);
		W(xi, e, [19], (e) => n(e.$r.weather.current.weather_code, e.$r.weather.current.is_day));
		W(xt, e, [19], (e) => i(e.$r.weather.current.temperature_2m));
		W(xc, e, [19], (e) => t(e.$r.weather.current.weather_code));
		Lt(xc, e, [19], `class`, (e) => `current-weather__condition ` + r(e.$r.weather.current.weather_code));
		W(x0, e, [19], (e) => i(e.$r.weather.current.apparent_temperature));
		W(x1, e, [19], (e) => a(e.$r.weather.current.relative_humidity_2m));
		W(x2, e, [19], (e) => Math.round(e.$r.weather.current.wind_speed_10m) + ` km/h`);
		W(x3, e, [19], (e) => Math.round(e.$r.weather.current.pressure_msl ?? e.$r.weather.current.surface_pressure ?? 0) + ` hPa`);
		W(x4, e, [19], (e) => a(e.$r.weather.current.cloud_cover));
		W(x5, e, [19], (e) => s(e.$r.weather.current.wind_direction_10m));
		$t(xs, e, [18], (e) => u(e.$r.weather), T1, (e) => e.d.date, `d`, `i`, `$i1`, 3);
		return f;
	};
	Qn([
		{
			name: `here`,
			when: (e) => !e.$s1.city,
			deps: [27],
			w: [29],
			call: {
				args: (e) => [],
				run: (e, t) => d(...e, t)
			},
			then: (e) => {
				e.$s1.q = e.$s1.q || (e.$result ? e.$s1.q : `London`);
			}
		},
		{
			name: `place`,
			url: (e) => `https://geocoding-api.open-meteo.com/v1/search` + ie([
				[`name`, e.$s1.city || (e.$meta.here.loadedAt && !e.$r.here ? `London` : ``)],
				`count=1`,
				`language=en`,
				`format=json`
			]),
			when: (e) => e.$s1.city || (e.$meta.here.loadedAt && !e.$r.here ? `London` : ``),
			deps: [3, 14, 27],
			select: `results.0`
		},
		{
			name: `weather`,
			url: (e) => `https://api.open-meteo.com/v1/forecast` + ie([
				[`latitude`, (e.$s1.city || e.$meta.here.loadedAt && !e.$r.here ? e.$r.place : e.$r.here).latitude],
				[`longitude`, (e.$s1.city || e.$meta.here.loadedAt && !e.$r.here ? e.$r.place : e.$r.here).longitude],
				`daily=temperature_2m_max,temperature_2m_min,weather_code,sunrise,sunset,rain_sum,uv_index_max,precipitation_probability_max`,
				`current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,cloud_cover,pressure_msl,surface_pressure,wind_direction_10m,wind_speed_10m`,
				`timezone=GMT`
			]),
			when: (e) => e.$s1.city || e.$meta.here.loadedAt && !e.$r.here ? e.$r.place : e.$r.here,
			deps: [3, 14, 15, 27],
			w: [28],
			then: (e) => {
				e.$s1.open = -1;
			}
		}
	], 0, () => {
		let e = fr({
			p: [-1, -1, 1, 2, 2, 1, 5, 5, 5, 1, 9, 9, -1, -1, 13, 13, 15, 15, 13, 18, -1, 20, 20, 20, -1, 24, 24, 24, 24, 24, -1],
			k: { 22: `**`, 26: `**` },
			r: [0, 0, [3, 4], 0, 0, [6, 7, 8], 0, 0, 0, [10, 11], 0, 0, 0, 0, [14], [15, 16, 17], 0, 0, [18, 19], 0, 0, 0, 0, 0, 0, 0, [27, 28, 29], [27], [28], [29]],
			x: {
				$locale: 0,
				$url: 30,
				$now: 12,
				"$r.here": 14,
				"$meta.here": 2,
				"$r.place": 15,
				"$meta.place": 5,
				"$r.weather": 18,
				"$meta.weather": 9,
				"$s0.**": 22,
				"$s0.$error": 21,
				"$s1.**": 26,
				"$s1.$error": 25
			}
		}, [0, `d`, 0], [], [], {});
		kt(e, [[-1, (x, e) => {
			Nt(x, e, 0, (e) => ({ saved: `` }), `weather-app-location`);
			Nt(x, e, 1, (e) => ({ q: e.$s0.saved, city: e.$s0.saved, open: -1 }));
		}]]), On(e), kt(e, [
			[2, (x, e) => Vt(x, e, [23, 27], `submit`, (e) => {
				e.$event.preventDefault(), e.$s1.city = e.$s1.q.trim(), e.$s0.saved = e.$s1.city;
			})],
			[3, (x, e) => Bt(x, e, [29], [29], `text`, (e) => e.$s1.q, (e, t) => {
				e.$s1.q = t;
			})],
			[4, (x, e) => Lt(x, e, [4, 8, 11], `disabled`, pr)],
			[5, (x, e) => W(x, e, [4, 8, 11], (e) => e.$meta.here.loading || e.$meta.place.loading || e.$meta.weather.loading ? `Loading...` : `Get Weather`)],
			[6, (x, e) => zt(x, e, [4, 8, 11], pr)],
			[7, (x, e) => zt(x, e, [3, 4, 6, 7, 8, 10, 11, 14, 15, 27], (e) => !(e.$meta.here.loading || e.$meta.place.loading || e.$meta.weather.loading) && (e.$meta.place.error || (e.$s1.city || (e.$meta.here.loadedAt && !e.$r.here ? `London` : ``)) && e.$meta.place.loadedAt && !e.$r.place || e.$meta.weather.error))],
			[8, (x, e) => W(x, e, [3, 6, 7, 14, 15, 27], (e) => e.$meta.place.error || (e.$s1.city || e.$meta.here.loadedAt && !e.$r.here) && e.$meta.place.loadedAt && !e.$r.place ? `Unable to find location. Please check the city name and try again.` : `Unable to fetch weather data. Please try again later.`)],
			[9, (x, e) => Zt(ft(9), e, [3, 4, 6, 7, 8, 11, 14, 15, 18, 27], (e) => e.$r.weather && (e.$s1.city || e.$meta.here.loadedAt && !e.$r.here ? e.$r.place : e.$r.here) && !(e.$meta.here.loading || e.$meta.place.loading || e.$meta.weather.loading) && !(e.$meta.place.error || (e.$s1.city || e.$meta.here.loadedAt && !e.$r.here) && e.$meta.place.loadedAt && !e.$r.place), T0), 2]
		]);
	});


