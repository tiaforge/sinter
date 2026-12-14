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
