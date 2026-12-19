// The back end switch (docs/proposals/next-backend.md §5): `sinter({ backend })`, `render(html, { backend })` and
// `SINTER_BACKEND`; else `DEFAULT_BACKEND` (main today: flipping it is that one line). The plugin builds with the next back end (task 1.13); render() mounts a page on it
// (task 1.9, src/testing/next.ts).
import { afterEach, describe, expect, test, vi } from 'vitest';
import sinter from '../../src/vite.js';
import { render } from '../../src/testing/index.js';
import { DEFAULT_BACKEND, pluginBackend, renderBackend, resolvedBackend } from '../../src/next/backend.js';

afterEach(() => { vi.unstubAllEnvs(); });

describe('the resolved back end', () => {
  test('the environment\'s, else the default', () => {
    vi.stubEnv('SINTER_BACKEND', '');
    expect(resolvedBackend()).toBe(DEFAULT_BACKEND);
    expect(pluginBackend(undefined)).toBe(DEFAULT_BACKEND);
    expect(renderBackend(undefined)).toBe(DEFAULT_BACKEND);
    for (const b of ['main', 'next'] as const) {
      vi.stubEnv('SINTER_BACKEND', b);
      expect(resolvedBackend()).toBe(b);
    }
  });
});

describe('sinter({ backend })', () => {
  const names = (o?: Parameters<typeof sinter>[0]) => sinter(o).map((p) => p.name);
  test('the default when unset; main when named', () => {
    vi.stubEnv('SINTER_BACKEND', '');
    expect(sinter().length).toBeGreaterThan(0);
    expect(names().includes('sinter:next')).toBe(DEFAULT_BACKEND === 'next');
    expect(names({ backend: 'main' })).not.toContain('sinter:next');
  });
  test('next adds its plugin, from the option or the environment', () => {
    vi.stubEnv('SINTER_BACKEND', '');
    expect(names({ backend: 'next' })).toContain('sinter:next');
    vi.stubEnv('SINTER_BACKEND', 'next');
    expect(names()).toContain('sinter:next');
  });
  test('the environment wins over the option', () => {
    vi.stubEnv('SINTER_BACKEND', 'main');
    expect(names({ backend: 'next' })).not.toContain('sinter:next');
  });
  test('next: { render } is gone: one delivery', () => {
    vi.stubEnv('SINTER_BACKEND', 'next');
    expect(() => sinter({ next: { render: 'file' } } as never)).toThrow(/sinter\(\{ next \}\) is gone/);
  });
  test('another value is refused', () => {
    vi.stubEnv('SINTER_BACKEND', '');
    expect(() => sinter({ backend: 'lean' as never })).toThrow(/sinter\(\{ backend \}\) takes 'main' or 'next', not "lean"/);
    vi.stubEnv('SINTER_BACKEND', 'nxt');
    expect(() => sinter()).toThrow(/`SINTER_BACKEND` takes 'main' or 'next', not "nxt"/);
  });
});

describe('render(html, { backend })', () => {
  const page = '<p>hi</p>';
  test('the default when unset; main when named', async () => {
    vi.stubEnv('SINTER_BACKEND', '');
    expect((await render(page)).root.textContent).toBe('hi');
    expect((await render(page, { backend: 'main' })).root.textContent).toBe('hi');
  });
  test('next, from the option or the environment (src/testing/next.ts)', async () => {
    vi.stubEnv('SINTER_BACKEND', '');
    expect((await render(page, { backend: 'next' })).root.textContent).toBe('hi');
    vi.stubEnv('SINTER_BACKEND', 'next');
    expect((await render('<p data-sn-state="{ n: 2 }" data-sn-text="n * 2">x</p>')).root.textContent).toBe('4');
  });
  test('the test\'s own choice wins over the environment', async () => {
    vi.stubEnv('SINTER_BACKEND', 'next');
    expect((await render(page, { backend: 'main' })).root.textContent).toBe('hi');
  });
});
