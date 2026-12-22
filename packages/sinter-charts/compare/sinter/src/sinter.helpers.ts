import type { Point } from './sinter.types.js';
/** a made-up series of `n` points, the same for the same seed */
export function series(n: number, seed: number): Point[] {
  return Array.from({ length: n }, (_, i) => ({ t: String(i), v: 500 + Math.round(300 * Math.sin((i / n) * 12 + seed) + 100 * Math.sin(i * 7.3 + seed)) }));
}
export const seed = () => Math.random() * 10;
export * as charts from '@tiaforge-ui/sinter-charts';
