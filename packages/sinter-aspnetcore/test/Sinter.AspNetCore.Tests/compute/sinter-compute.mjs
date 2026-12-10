// a hand-written stand-in for the build's module: job 0 upper-cases data[0].title; job 1 throws; job 2 has no result; job 3 spins
export function compute(fn, data) {
  if (fn === 0) return JSON.stringify({ k: 'k0', v: { title: String(data[0].title).toUpperCase(), n: data.length } });
  if (fn === 1) throw new Error('boom');
  if (fn === 2) return null;
  if (fn === 3) for (;;) {}
  throw new Error('no job ' + fn);
}
