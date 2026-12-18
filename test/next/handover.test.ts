// @vitest-environment node
// The early script (the head file)'s responses taken by the request core (src/next/rt/handover.ts, docs/proposals/
// next-backend.md §3.1): by URL, once, only when the request at the end of the app's middleware chain is the one the
// script sent (method, credentials, headers); else the early one is aborted and the request goes out itself. At
// `load`, what nothing took is aborted. (Node's Request, the browser's semantics; a window's `load` stood in for.)
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { GONE, R, send, type DrawR, type Middleware } from '../../src/next/rt/req.js';

interface Early { p: Promise<Response>; c: AbortController; h: Record<string, string>; k?: string }
const er = new Map<string, Early>();
const win = new EventTarget();
let sent: Request[];

beforeAll(async () => {
  // what the inline script and the window give the module before it runs
  (globalThis as any)[Symbol.for('sinter.er')] = er;
  (globalThis as any).addEventListener = win.addEventListener.bind(win);
  (globalThis as any).document = { readyState: 'interactive' };
  await import('../../src/next/rt/handover.js');
});

beforeEach(() => {
  er.clear(); sent = []; R.mw = []; R.apis = [];
  R.env = { ...R.env, href: () => 'http://localhost/page', fetch: async (r) => { sent.push(r); return json({ from: 'fetch' }); }, setTimeout: () => 0, clearTimeout: () => {} };
});

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
/** an entry as the inline script writes it for the request of signature `s`: started at once, its promise caught */
const early = (url: string, s: string, res: () => Promise<Response> = async () => json({ from: 'early' })) => {
  const c = new AbortController(), p = res(), [, k, ...hs] = s.split('|');
  p.catch(() => {});
  const h = Object.fromEntries(hs.map((x) => [x.slice(0, x.indexOf(',')), x.slice(x.indexOf(',') + 1)]));
  const e = { p, c, h, ...(k == 'same-origin' ? {} : { k }) };
  er.set(url, e);
  return e;
};
const GET = 'GET|same-origin|accept,application/json';

describe('take', () => {
  test('the module puts itself at the end of the chain, after the app\'s middleware', () => {
    expect(R.inner).toHaveLength(1);
  });

  test('the same request: its response, once, nothing fetched; the next one for that URL is fetched', async () => {
    early('http://localhost/api/a', GET);
    expect(await send('/api/a')).toEqual({ from: 'early' });
    expect(sent).toHaveLength(0);
    expect(er.size).toBe(0);
    expect(await send('/api/a')).toEqual({ from: 'fetch' });
    expect(sent).toHaveLength(1);
  });

  test('the signature: method, credentials, each header (lowercase, sorted) as name,value, joined by |', async () => {
    R.apis = [{ n: 'x', b: '/api', c: 'include', h: { 'X-Client': 'web' } }];
    early('http://localhost/api/a', 'GET|include|accept,application/json|authorization,Token t|x-client,web');
    expect(await send('/api/a', { headers: { Authorization: 'Token t' } })).toEqual({ from: 'early' });
    expect(sent).toHaveLength(0);
  });

  test('a middleware that changes the request (a header): the early request is aborted, this one fetched', async () => {
    const e = early('http://localhost/api/a', GET);
    R.mw = [((r, next) => { const h = new Headers(r.headers); h.set('X-Mw', '1'); return next(new Request(r, { headers: h })); }) as Middleware];
    expect(await send('/api/a')).toEqual({ from: 'fetch' });
    expect(e.c.signal.aborted).toBe(true);
    expect(er.size).toBe(0);
  });

  test('other credentials or another method: not taken', async () => {
    const a = early('http://localhost/api/a', GET);
    R.apis = [{ n: 'x', b: '/api', c: 'include' }];
    expect(await send('/api/a')).toEqual({ from: 'fetch' });
    expect(a.c.signal.aborted).toBe(true);
    R.apis = [];
    const b = early('http://localhost/api/b', GET);
    expect(await send('/api/b', { method: 'HEAD' })).toEqual({ from: 'fetch' });
    expect(b.c.signal.aborted).toBe(true);
  });

  test('another URL (a query the script did not know): fetched, the entry left for sweep', async () => {
    const e = early('http://localhost/api/a', GET);
    await send('/api/a?page=2');
    expect([sent.length, er.size, e.c.signal.aborted]).toEqual([1, 1, false]);
  });

  test('the caller\'s abort after taking aborts the early request with its reason, and rejects with it', async () => {
    const e = early('http://localhost/api/a', GET, () => new Promise((_, reject) => setTimeout(() => reject(Error('late')), 50)));
    e.c.signal.addEventListener('abort', () => {});
    const c = new AbortController(), p = send('/api/a', { signal: c.signal }).catch((x: any) => x);
    await new Promise((r) => setTimeout(r, 0));
    c.abort(GONE);
    expect(await p).toBe(GONE);
    expect(e.c.signal.aborted).toBe(true);
    expect(e.c.signal.reason).toBe(GONE);
  });

  test('a failed early request fails the request that took it (SinterError 0)', async () => {
    early('http://localhost/api/a', GET, async () => { throw new TypeError('Failed to fetch'); });
    const e: any = await send('/api/a').catch((x: any) => x);
    expect([e.name, e.status, e.message]).toEqual(['SinterError', 0, 'Failed to fetch']);
    expect(sent).toHaveLength(0);
  });
});

// the draw module's read body (CONTRACT.md "Draw pass" 11): res.ts asks `R.ed` at a load's start; the request still
// takes the entry here, which marks it (`u`), or aborts it on a mismatch (not marked: the page's own response is stored)
describe('a body the draw module read', () => {
  test('`R.ed`: the entry of the URL (absolute) only with a body; the entry stays for the request, which marks it taken', async () => {
    const e: any = early('http://localhost/api/a', GET);
    expect((R as DrawR).ed!('/api/a')).toBe(false);
    e.b = { from: 'draw' };
    expect((R as DrawR).ed!('/api/a')).toBe(e);
    expect((R as DrawR).ed!('/api/b')).toBeUndefined();
    expect(er.size).toBe(1);
    expect(await send('/api/a')).toEqual({ from: 'early' });
    expect([e.u, sent.length, er.size]).toEqual([1, 0, 0]);
  });

  test('a mismatch: aborted, not marked', async () => {
    const e: any = early('http://localhost/api/a', GET);
    e.b = null;
    expect((R as DrawR).ed!('/api/a')).toBe(e);
    R.mw = [((r, next) => { const h = new Headers(r.headers); h.set('X-Mw', '1'); return next(new Request(r, { headers: h })); }) as Middleware];
    expect(await send('/api/a')).toEqual({ from: 'fetch' });
    expect([e.u, e.c.signal.aborted]).toEqual([undefined, true]);
  });
});

describe('sweep', () => {
  test('at load: what nothing took is aborted and forgotten', async () => {
    const a = early('http://localhost/api/a', GET), b = early('http://localhost/api/b', GET);
    await send('/api/a');
    win.dispatchEvent(new Event('load'));
    expect([a.c.signal.aborted, b.c.signal.aborted, er.size]).toEqual([false, true, 0]);
  });

  test('loaded after `load` (readyState complete): swept in a microtask, so after the requests the page starts in the same task', async () => {
    // (vitest's module loader awaits between modules, so the microtask is caught and run by hand: in a browser a
    // graph of modules without top-level await evaluates in one go, before any microtask)
    vi.resetModules();
    const a = early('http://localhost/api/a', GET), b = early('http://localhost/api/b', GET);
    const queued: Array<() => void> = [], g = globalThis as any, real = { q: g.queueMicrotask, l: g.addEventListener };
    let loads = 0;
    g.document = { readyState: 'complete' };
    try {
      const fresh = await import('../../src/next/rt/req.js');
      g.queueMicrotask = (f: () => void) => { queued.push(f); };
      g.addEventListener = () => { loads++; };
      try { await import('../../src/next/rt/handover.js'); } finally { g.queueMicrotask = real.q; g.addEventListener = real.l; }
      expect([queued.length, loads]).toEqual([1, 0]);
      fresh.R.env = R.env;
      const started = fresh.send('/api/a');
      queued[0]!();
      expect([a.c.signal.aborted, b.c.signal.aborted, er.size]).toEqual([false, true, 0]);
      expect(await started).toEqual({ from: 'early' });
      expect(sent).toHaveLength(0);
    } finally {
      (globalThis as any).document = { readyState: 'interactive' };
    }
  });


});
