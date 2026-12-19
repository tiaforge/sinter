// @vitest-environment jsdom
// swap-streams.ts `x`: a navigation that did not commit closes the streams its page's file opened since its start, but
// those the navigation that took over declares (all of them when it has a URL over state), the page shown's (`f`) and
// the parked ones (`k`). On the navigation's abort, after a frame and a task (sync-open.ts opens after them).
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { streams } from '../../src/next/rt/swap-streams.js';
import type { SwapPage } from '../../src/next/rt/swap.js';

const KEY = Symbol.for('sinter.es');
const g = globalThis as any;
type Rec = { s: { close(): void; closed?: boolean }; n: string[]; t: number; f?: unknown; k?: object };
const rec = (t: number, more: Partial<Rec> = {}): Rec => { const s = { closed: false, close() { s.closed = true; } }; return { s, n: [], t, ...more }; };
const U = (p: string) => new URL(p, 'https://x.test/').href;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => setTimeout(f, 16));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); delete g[KEY]; });

const page = (y?: SwapPage['y']): SwapPage => ({ m: ['/p/'], ...(y ? { y } : {}) });
/** a navigation started at `t` (the clock): its controller */
const nav = (t: number, pg: SwapPage, u: string): AbortController => { vi.setSystemTime(t); const c = new AbortController(); streams.a(pg, new URL(u), t, c.signal); return c; };

test('the aborted navigation\'s streams close; the page shown\'s, the parked and the older ones stay', () => {
  const m = new Map<string, Rec>([[U('/mine'), rec(100, { f: () => {} })], [U('/parked'), rec(120, { k: {} })], [U('/older'), rec(90)], [U('/new'), rec(110)]]);
  g[KEY] = m;
  const b = nav(100, page([[U('/new'), []]]), 'https://x.test/b/');
  b.abort();
  expect(m.get(U('/new'))!.s.closed).toBe(false);
  vi.advanceTimersByTime(20);
  expect([...m.keys()]).toEqual([U('/mine'), U('/parked'), U('/older')]);
});

test('what the navigation that took over declares stays (that page takes it); a URL over state keeps them all', () => {
  const m = new Map<string, Rec>([[U('/same'), rec(110)], [U('/other'), rec(110)]]);
  g[KEY] = m;
  const b = nav(100, page(), 'https://x.test/b/');
  nav(105, page([['/same', []]]), 'https://x.test/c/');
  b.abort();
  vi.advanceTimersByTime(20);
  expect([...m.keys()]).toEqual([U('/same')]);
  m.set(U('/other'), rec(110));
  const d = nav(106, page(), 'https://x.test/d/');
  nav(107, page([['/same', []], 0]), 'https://x.test/e/');
  d.abort();
  vi.advanceTimersByTime(20);
  expect([...m.keys()]).toEqual([U('/same'), U('/other')]);
});

test('aborted before its page\'s file ran: swept again once it has (swap.ts calls `x` then)', () => {
  const m = new Map<string, Rec>();
  g[KEY] = m;
  const b = nav(100, page(), 'https://x.test/b/');
  b.abort();
  vi.advanceTimersByTime(20);
  m.set(U('/late'), rec(130));
  streams.x(b.signal);
  vi.advanceTimersByTime(20);
  expect(m.size).toBe(0);
});
