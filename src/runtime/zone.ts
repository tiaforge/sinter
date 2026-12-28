// Whether a page a server wrote has other times than this visitor's (`<meta data-sn-zone>`, src/server-template.ts).
/**
 * `zone`: for each offset the times in the page were written with, in minutes, the earliest and the latest of them (seconds
 * since 1970), so that visitors of every zone with the same times keep the page. (No `Intl`: its first use takes
 * several milliseconds, before the first paint)
 */
export const otherTimes = (zone: string | null | undefined): boolean => !!zone && zone.split(' ').some((x) => {
  const [offset, ...at] = x.split(',').map(Number);
  return at.some((t) => new Date(t * 1000).getTimezoneOffset() != -offset!);
});
