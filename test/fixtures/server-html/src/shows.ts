/** 'jazz, folk ,jazz' as a list, each once */
export function tags(s?: string): string[] {
  if (!s) return [];
  return [...new Set(s.split(',').map((t) => t.trim()).filter(Boolean))];
}
export const stars = (n?: number): number[] => Array.from({ length: n ?? 0 }, (_, i) => i + 1);
/** a replacer with a function */
export const shout = (s: string): string => s.replace(/[aeiou]/g, (c) => c.toUpperCase());
/** throws for a show without a price */
export const cents = (s: { price?: number | string }): string => { if (s.price == null) throw Error('no price'); return `${Math.round(+s.price * 100)} ct`; };
/** reads the clock */
export const age = (d?: string): string => (d && Date.now() > Date.parse(d) ? 'over' : 'to come');
