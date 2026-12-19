// Phase-3 review: an app without swaps (`__SN_SWAP__` false, as plugin.ts sets it for pages of no swap list).
import { afterEach, expect, test, vi } from 'vitest';

vi.hoisted(() => { (globalThis as any).__SN_SWAP__ = false; });

import { cfg } from '../../src/next/rt/api.js';
import { env, setEnv } from '../../src/next/rt/env.js';
import { open } from '../../src/next/rt/sync-open.js';
import { render } from '../../src/testing/index.js';

const ES = Symbol.for('sinter.es');
class FakeES {
  static all: FakeES[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ls = new Map<string, Array<(e: { data: string }) => void>>();
  constructor(public url: string) { FakeES.all.push(this); }
  addEventListener(n: string, f: (e: { data: string }) => void) { (this.ls.get(n) ?? this.ls.set(n, []).get(n)!).push(f); }
  open() { this.readyState = 1; this.onopen?.(); }
  send(n: string, p: unknown) { if (this.readyState != 2) for (const f of this.ls.get(n) ?? []) f({ data: JSON.stringify(p) }); }
  close() { this.readyState = 2; }
}
(globalThis as any).EventSource = FakeES;
afterEach(() => { delete (globalThis as any)[ES]; FakeES.all = []; });

const PAGE = `<html><head></head><body><main data-sn-state="{ log: '' }"><p data-sn-text="log"></p>
  <sn-sync src="/api/events"><sn-event name="a" then="log = log + 'a'"></sn-event></sn-sync></main></body></html>`;

test('the first module\'s open, after the page connected itself (rest module needed before the first frame): no second EventSource', async () => {
  // the first module ran `open("/api/events", ["a"])`, whose frame has not come yet (a tab opened in the background)
  let paint: (() => void) | undefined;
  const was = { ...env }, d = Object.getOwnPropertyDescriptor(cfg, 'transport');
  // the rest module ran first (a failure, a branch it has: split.ts `nd`): the page connects on its own
  // (render()'s transport answers undefined for a URL in the registry: the page's own EventSource then)
  (globalThis as any)[ES] = new (class extends Map { override has() { return true; } })();
  const r = await render(PAGE, { backend: 'next', url: location.href });
  await r.settle();
  expect(FakeES.all).toHaveLength(1);
  FakeES.all[0]!.open();
  delete (globalThis as any)[ES];
  Object.defineProperty(cfg, 'transport', { value: null, configurable: true, writable: true });
  setEnv({ frame: (f: () => void) => { paint = f; }, setTimeout: (f: () => void, ms: number) => (ms ? 0 : f()) } as never);
  try {
    open('/api/events', ['a']);
    // the tab is shown: the first frame, then the task
    paint!();
  } finally {
    if (d) Object.defineProperty(cfg, 'transport', d); else delete (cfg as any).transport;
    setEnv(was);
  }
  // one connection for the URL: the page's
  expect(FakeES.all.filter((e) => e.readyState != 2)).toHaveLength(1);
});

test('the first module\'s open while the page\'s own stream waits to reconnect (dropped): no second EventSource', async () => {
  (globalThis as any)[ES] = new (class extends Map { override has() { return true; } })();
  const r = await render(PAGE, { backend: 'next', url: location.href });
  await r.settle();
  expect(FakeES.all).toHaveLength(1);
  FakeES.all[0]!.open();
  delete (globalThis as any)[ES];
  // the connection drops: the page closes it and waits to reconnect
  FakeES.all[0]!.onerror!();
  await r.flush();
  expect(FakeES.all.filter((e) => e.readyState != 2)).toHaveLength(0);
  let paint: (() => void) | undefined;
  const was = { ...env }, d = Object.getOwnPropertyDescriptor(cfg, 'transport');
  Object.defineProperty(cfg, 'transport', { value: null, configurable: true, writable: true });
  setEnv({ frame: (f: () => void) => { paint = f; }, setTimeout: (f: () => void, ms: number) => (ms ? 0 : f()) } as never);
  try {
    open('/api/events', ['a']);
    paint!();
  } finally {
    if (d) Object.defineProperty(cfg, 'transport', d); else delete (cfg as any).transport;
    setEnv(was);
  }
  expect(FakeES.all.filter((e) => e.readyState != 2)).toHaveLength(0);
  // the page reconnects: one connection again (render()'s transport leaves a URL of the registry to an EventSource)
  (globalThis as any)[ES] = new (class extends Map { override has() { return true; } })();
  await r.advance(60_000);
  await r.settle();
  expect(FakeES.all.filter((e) => e.readyState != 2)).toHaveLength(1);
});
