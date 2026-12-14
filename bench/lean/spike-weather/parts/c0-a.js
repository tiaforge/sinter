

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
