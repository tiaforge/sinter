// The back end switch (docs/proposals/next-backend.md §5): `sinter({ backend })`, `render(html, { backend })` and
// `SINTER_BACKEND`; `main` by default. The plugin builds with the next back end (task 1.13); render() mounts a page on it
// (task 1.9, src/testing/next.ts).
import { afterEach, describe, expect, test, vi } from 'vitest';
import sinter from '../../src/vite.js';
import { render } from '../../src/testing/index.js';

afterEach(() => { vi.unstubAllEnvs(); });

describe('sinter({ backend })', () => {
  test('main by default and when named', () => {
    vi.stubEnv('SINTER_BACKEND', '');
    expect(sinter().length).toBeGreaterThan(0);
    expect(sinter({ backend: 'main' }).length).toBeGreaterThan(0);
  });
  const names = (o?: Parameters<typeof sinter>[0]) => sinter(o).map((p) => p.name);
  test('next adds its plugin, from the option or the environment', () => {
    vi.stubEnv('SINTER_BACKEND', '');
    expect(names()).not.toContain('sinter:next');
    expect(names({ backend: 'next' })).toContain('sinter:next');
    vi.stubEnv('SINTER_BACKEND', 'next');
    expect(names()).toContain('sinter:next');
  });
  test('the environment wins over the option', () => {
    vi.stubEnv('SINTER_BACKEND', 'main');
    expect(names({ backend: 'next' })).not.toContain('sinter:next');
  });
  test('next: { render } takes inline or file; SINTER_NEXT_RENDER overrides it', () => {
    vi.stubEnv('SINTER_BACKEND', 'next');
    expect(() => sinter({ next: { render: 'file' } })).not.toThrow();
    expect(() => sinter({ next: { render: 'late' as never } })).toThrow(/takes 'inline' or 'file', not "late"/);
    expect(() => sinter({ next: { rendr: 'file' } as never })).toThrow(/no option `rendr`/);
    vi.stubEnv('SINTER_NEXT_RENDER', 'blocking');
    expect(() => sinter()).toThrow(/not "blocking"/);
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
  test('main by default and when named', async () => {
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
