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
	var pr = (e) => e.$meta.here.loading || e.$meta.place.loading || e.$meta.weather.loading;
	var mr = (e) => e.$s1.open === e.i;
	var hr = (e) => {
		e.$s1.open = e.$s1.open === e.i ? -1 : e.i;
	};
