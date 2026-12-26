/** 'jazz, folk ,jazz' as a list, each once */
export function tags(s?: string): string[] {
  if (!s) return [];
  return [...new Set(s.split(',').map((t) => t.trim()).filter(Boolean))];
}
export const stars = (n?: number): number[] => Array.from({ length: n ?? 0 }, (_, i) => i + 1);
/** a regular expression: the browser's */
export const shout = (s: string): string => s.replace(/[aeiou]/g, (c) => c.toUpperCase());
