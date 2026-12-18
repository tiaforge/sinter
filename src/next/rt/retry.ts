// Retry policies on the next back end (`@tiaforge-ui/sinter/retry` resolves here, src/next/build/plugin.ts; main's
// src/retry.ts, the same options and behaviour): `configure({ retry: retry({ policies, get }) })`. A write is sent
// again only when its action names a policy (`data-sn-retry`: act.ts passes `retry` and `stop` in the request's init);
// a GET uses the policy `get` names, unless its init says `retry: false` (a background refresh, res-refresh.ts).
// Between tries the request waits: the wait doubles from the policy's first to its longest (±25 %); after a network
// error the session probe (`configure({ sessionProbe })`) decides whether to try again (2xx), stop (401), or wait
// longer. A write carries an idempotency key, the same on every try. While a write waits, leaving the page asks first
// (`beforeunload`); `online` ends a wait; a newer `latest` trigger (`stop`) ends the tries.
//
// The policy object has main's shape (`has`, `wrap(method, url, init, headers, layer, env)`), so render() can hand the
// next back end a policy made by main's module. `use()` puts the request wrap in place (`R.wrap`, after the token's:
// each try carries the token); `retry()` calls it, so a page whose app never configures retries carries none of this.
import type { Env } from '../../runtime/env.js';
import { cfg } from './api.js';
import { clear, listen, now, random, timeout } from './env.js';
import { R, SinterError, isAbort, raw, toError, type SendInit, type Wrap } from './req.js';

/** A duration as in `refresh` and `cache`: a number and `s`, `m`, `h` or `d`. */
type Duration = `${number}${'s' | 'm' | 'h' | 'd'}`;

export interface RetryPolicy {
  /** the first and the longest wait between tries; default `['1s', '30s']`. Equal values: a fixed interval */
  backoff?: [Duration, Duration];
  /** how many times the request is sent again after the first try; default: no limit */
  retries?: number;
  /** no new try once this long has passed since the first; default: no limit */
  maxAge?: Duration;
  /** the header carrying a write's idempotency key; `false` sends none. Default `Idempotency-Key` */
  key?: string | false;
}

export interface RetryOptions {
  policies: Record<string, RetryPolicy>;
  /** the policy every GET uses (resource loads, GET actions); absent: GETs are sent once */
  get?: string;
}

/** A request's retry settings (act.ts, res-refresh.ts): a policy name or `false`; `stop` ends the tries. */
export type RetryInit = SendInit & { retry?: string | false; stop?: AbortSignal };

/** What the policy's sends need: the raw send (the probe), and the count of requests waiting between tries. */
export interface Layer { raw(url: string, init?: RetryInit): Promise<Response>; waiting: number; log?: (m: string) => void }
type Wrapper = (once: () => Promise<Response>) => Promise<Response>;

/** What `retry()` gives `configure({ retry })` (main's `Retry`). */
export interface Retry {
  has(name: string): boolean;
  wrap(method: string, url: string, init: RetryInit, headers: Headers, layer: Layer, env: Pick<Env, 'setTimeout' | 'clearTimeout' | 'listen' | 'now' | 'random'>): Wrapper | null;
}

interface Policy { name: string; min: number; max: number; retries: number; maxAge: number; key: string | false }

const UNITS: Record<string, number> = { s: 1e3, m: 6e4, h: 36e5, d: 864e5 };

function duration(v: unknown, name: string): number {
  const m = /^(\d+(?:\.\d+)?)([smhd])$/.exec(String(v).trim());
  if (!m) throw Error(`sinter: retry policy \`${name}\`: ${JSON.stringify(v)} is not a duration such as '30s', '5m' or '1h'`);
  return +m[1]! * UNITS[m[2]!]!;
}

function policyOf(name: string, p: RetryPolicy): Policy {
  const [a, b] = p.backoff ?? ['1s', '30s'], min = duration(a, name), max = duration(b, name), retries = p.retries ?? Infinity;
  if (max < min || !(retries >= 0)) throw Error(`sinter: retry policy \`${name}\`: the longest wait is shorter than the first, or retries is negative`);
  return { name, min, max, retries, maxAge: p.maxAge == null ? Infinity : duration(p.maxAge, name), key: p.key ?? 'Idempotency-Key' };
}

/** `Retry-After`, in milliseconds from now: seconds, or an HTTP date. NaN when absent or unreadable. */
const retryAfter = (v: string | null, at: number): number => (v?.trim() ? (/^\d+$/.test(v.trim()) ? +v * 1e3 : Date.parse(v) - at) : NaN);

/** A new idempotency key: a UUID, or 16 random bytes in hex where randomUUID is missing (plain-HTTP dev servers). */
const newKey = (): string => crypto.randomUUID?.() ?? [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join('');

/** The layer and environment the policies' sends get (render()'s count reads `L.waiting`). */
export const L: Layer = { raw, waiting: 0 };
const E = { setTimeout: timeout, clearTimeout: clear, listen, now, random };

/** The request wrap: each request the configured policy (`cfg.retry`) covers is sent through it. */
const W: Wrap = (c, go) => {
  const i = c.i as RetryInit, w = i.retry === false ? null : (cfg.retry as Retry | null)?.wrap(c.m, c.u, i, c.h, L, E);
  return w ? w(go) : go();
};

/** Puts the request wrap in place (once). */
export const use = (): void => void (R.wrap.includes(W) || R.wrap.push(W));

/** Writes waiting between tries, across the page: while there are any, leaving the page asks first. */
let held = 0, unlisten: (() => void) | null = null;
const ask = (e: Event) => { e.preventDefault(); (e as BeforeUnloadEvent).returnValue = ''; };
function holdWrite(d: number) {
  held += d;
  if (held && !unlisten) unlisten = listen('beforeunload', ask);
  else if (!held && unlisten) { unlisten(); unlisten = null; }
}

const aborted = () => new DOMException('', 'AbortError');

/** Waits `ms`; `online` ends the wait early; an abort of a signal rejects. */
const sleep = (ms: number, signals: Array<AbortSignal | undefined | null>) => new Promise<void>((ok, no) => {
  const fail = () => end(no, aborted()), end = (f: (e?: any) => void, e?: unknown) => {
    clear(t);
    off();
    for (const s of signals) s?.removeEventListener('abort', fail);
    f(e);
  };
  const t = timeout(() => end(ok), ms, 'backoff'), off = listen('online', () => end(ok));
  for (const s of signals) s?.aborted ? fail() : s?.addEventListener('abort', fail);
});

/** The retry policies (`configure({ retry: retry({ policies, get }) })`). */
export function retry(options: RetryOptions): Retry {
  const policies = new Map(Object.entries(options.policies).map(([n, p]) => [n, policyOf(n, p)]));
  if (options.get != null && !policies.has(options.get)) throw Error(`sinter: retry get names no policy: \`${options.get}\``);
  use();
  return {
    has: (name) => policies.has(name),
    wrap(method, url, init, headers, layer) {
      const write = method != 'GET' && method != 'HEAD', n = write ? init.retry : init.retry || options.get;
      if (!n) return null;
      const p = policies.get(n);
      if (!p) throw new SinterError(null, null, `unknown retry policy \`${n}\``);
      if (write && p.key && !headers.has(p.key)) headers.set(p.key, newKey());
      return (once) => send(p, method, write, once, init.signal, init.stop, layer);
    },
  };
}

async function send(p: Policy, method: string, write: boolean, once: () => Promise<Response>, signal: AbortSignal | null | undefined, stop: AbortSignal | undefined, layer: Layer): Promise<Response> {
  const deadline = now() + p.maxAge;
  let wait = p.min, tries = 0, waiting = false;
  /** the next wait: `wait` ±25 %, and the one after it twice as long, up to the longest */
  const next = () => { const d = Math.round(wait * (0.75 + random() * 0.5)); wait = Math.min(wait * 2, p.max); return d; };
  const pause = async (ms: number) => {
    layer.waiting++;
    try { await sleep(ms, [signal, stop]); } finally { layer.waiting--; }
    if (stop?.aborted) throw aborted();
  };
  try {
    for (;;) {
      let res: Response | null = null, err: SinterError | null = null;
      try { res = await once(); } catch (e) {
        if (isAbort(e)) throw e;
        // a network error or a timeout (status 0); a refused request (also 0) is not sent again
        err = toError(e);
        if (err.status !== 0 || /refused/.test(err.message)) throw err;
      }
      tries++;
      const status = res?.status ?? 0;
      if (res?.ok) return res;
      // a retried DELETE that finds nothing: the earlier try deleted it
      if (status == 404 && tries > 1 && method == 'DELETE') return new Response(null, { status: 204 });
      if (res && status < 500 && status != 429) return res;
      const quit = () => { if (res) return res; throw err; };
      // `Retry-After` on a 429 or 503: not sooner than that. Too late for the policy's last try (its deadline, or what
      // its remaining tries take at the longest wait): fail now
      const delay = Math.max(next(), (status == 429 || status == 503) && retryAfter(res!.headers.get('Retry-After'), now()) || 0);
      if (stop?.aborted) throw aborted();
      if (tries > p.retries || now() + delay > Math.min(deadline, now() + (p.retries - tries + 1) * p.max * 1.25)) return quit();
      if (write && !waiting) { waiting = true; holdWrite(1); }
      await pause(delay);
      // after a network error the session probe decides: 2xx tries again, 401 ends it (the sign-in), anything else
      // waits longer
      for (let s; err && cfg.sessionProbe && !((s = await layer.raw(cfg.sessionProbe, { retry: false }).then((r) => r.status, (e) => e?.status ?? 0)) >= 200 && s < 300);) {
        if (s == 401) throw new SinterError(401, null, 'unauthorized');
        const d = next();
        if (now() + d > deadline) return quit();
        await pause(d);
      }
    }
  } finally {
    if (waiting) holdWrite(-1);
  }
}
