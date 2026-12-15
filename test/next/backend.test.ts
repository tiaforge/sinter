// The back end switch (docs/proposals/next-backend.md §5): `sinter({ backend })`, `render(html, { backend })` and
// `SINTER_BACKEND`; `main` by default, and the next back end's paths say they are not there yet.
import { afterEach, describe, expect, test, vi } from 'vitest';
import sinter from '../../src/vite.js';
import { render } from '../../src/testing/index.js';

const NOT_YET = /the next back end is not implemented yet/;

afterEach(() => { vi.unstubAllEnvs(); });

describe('sinter({ backend })', () => {
  test('main by default and when named', () => {
    vi.stubEnv('SINTER_BACKEND', '');
    expect(sinter().length).toBeGreaterThan(0);
    expect(sinter({ backend: 'main' }).length).toBeGreaterThan(0);
  });
  test('next throws, from the option or the environment', () => {
    vi.stubEnv('SINTER_BACKEND', '');
    expect(() => sinter({ backend: 'next' })).toThrow(NOT_YET);
    vi.stubEnv('SINTER_BACKEND', 'next');
    expect(() => sinter()).toThrow(NOT_YET);
  });
  test('the environment wins over the option', () => {
    vi.stubEnv('SINTER_BACKEND', 'main');
    expect(sinter({ backend: 'next' }).length).toBeGreaterThan(0);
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
  test('next rejects, from the option or the environment', async () => {
    vi.stubEnv('SINTER_BACKEND', '');
    await expect(render(page, { backend: 'next' })).rejects.toThrow(NOT_YET);
    vi.stubEnv('SINTER_BACKEND', 'next');
    await expect(render(page)).rejects.toThrow(NOT_YET);
  });
  test('the test\'s own choice wins over the environment', async () => {
    vi.stubEnv('SINTER_BACKEND', 'next');
    expect((await render(page, { backend: 'main' })).root.textContent).toBe('hi');
  });
});
