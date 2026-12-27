// @vitest-environment node
// memo() in the compute module (src/compute-memo.ts), when the server keeps the results itself.
import { expect, test } from 'vitest';
import { memo, once } from '../src/compute-memo.js';

test('a job\'s first call is not kept, the calls inside it and after it are', () => {
  let calls = 0;
  const fib: (n: number) => number = memo((n: number) => { calls++; return n > 1 ? fib(n - 1) + fib(n - 2) : n; });
  once.next = true;
  expect(fib(30)).toBe(832040);
  expect(calls).toBe(31);
  fib(29);
  expect(calls).toBe(31);
  fib(30);
  fib(30);
  expect(calls).toBe(32);
});
