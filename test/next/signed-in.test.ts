// @vitest-environment node
// rt/signed-in.ts `guard` after the early script (the head file) sent the visitor to sign in (gen/inline.ts `guard`,
// `self.sn$si`): the page does not mount and does not navigate a second time (a second `location.replace` would
// restart the navigation already under way).
import { afterEach, expect, test } from 'vitest';
import { guard } from '../../src/next/rt/signed-in.js';
import { setEnv } from '../../src/next/rt/env.js';

afterEach(() => { setEnv(null); delete (globalThis as { sn$si?: true }).sn$si; });

test('the inline script sent the visitor: the guard stops the mount without navigating again', () => {
  const nav: string[] = [];
  const none = { getItem: () => null, setItem() {} } as unknown as Storage;
  setEnv({ replace: (u: string) => void nav.push(u), href: () => 'https://a.org/edit', storage: () => none, session: () => none });
  const pg = () => ({ $: {} }) as never;
  expect(guard(pg(), { s: 'l', k: 'jwt' }, '/login')).toBe(true);
  expect(nav).toEqual(['/login']);
  (globalThis as { sn$si?: true }).sn$si = true;
  expect(guard(pg(), { s: 'l', k: 'jwt' }, '/login')).toBe(true);
  expect(nav).toEqual(['/login']);
});
