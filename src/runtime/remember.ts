// Remembered `$url` parameters (`<html data-sn-remember="folder">`, docs/navigation.md#remembered-parameters): what the
// page's head script, its page module, the next page's requests and the server layer (src/server.ts) share. The page
// keeps the parameters in a cookie, so that a server sees them; opened at its URL without a query, it has them again.

/** a longer view is not kept, nor read (a cookie has 4 KB at most, and goes with every request of the site) */
export const REMEMBER_MAX = 2048;
/** set where the URL was given the remembered parameters (their query): the page module's (src/remember.ts), once */
export const REMEMBERED = Symbol.for('sinter.remembered');

/**
 * The parameters `names` (separated by spaces) of the cookie `name`, as a query without its `?`; `''` for none.
 * `cookies`: a `Cookie` header or `document.cookie`
 */
export function recall(cookies: string, name: string, names: string): string {
  const v = cookies.split(/; */).find((c) => c.startsWith(name + '='))?.slice(name.length + 1) ?? '', out = new URLSearchParams();
  if (v.length <= REMEMBER_MAX) { const q = new URLSearchParams(v); for (const n of names.split(' ')) for (const x of q.getAll(n)) out.append(n, x); }
  return '' + out;
}

/**
 * Gives the page's URL its remembered parameters, in the current history entry, before anything reads `$url`; a URL
 * with a query is taken as it is written. A server that fills the page's data says which it took (`<script data-sn-url>`,
 * in the head before the scripts): the page then shows what its data is of, whatever the cookie holds by now.
 */
export function remember(name: string, names: string): void {
  if (location.search) return;
  try {
    const t = document.querySelector('head > script[data-sn-url]')?.textContent, q = t ? JSON.parse(t) : recall(document.cookie, name, names);
    if (!q) return;
    history.replaceState(history.state, '', `${location.origin}${location.pathname}?${q}${location.hash}`);
    (globalThis as any)[REMEMBERED] = q;
  } catch { /* no cookies here (a sandboxed frame), or a history call the browser refuses: the page as its URL says */ }
}
