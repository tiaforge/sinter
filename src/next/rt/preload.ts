// `data-sn-preload` on the next back end (docs/proposals/next-backend.md §3.4, D4): the lazy packages a page names are
// code for later, so they never compete with the first render. The build writes their chunks as inert
// `<link data-sn-late href>` (build/preload.ts); `preload()`, called by the page's first-render script, turns each into a
// low-priority `<link rel="modulepreload">` once the window has loaded. Elements and properties: no CSP change.

export function preload(): void {
  const go = () => {
    for (const l of document.querySelectorAll<HTMLLinkElement>('link[data-sn-late]')) {
      const n = document.createElement('link');
      n.rel = 'modulepreload';
      n.crossOrigin = '';
      n.fetchPriority = 'low';
      n.href = l.href;
      l.replaceWith(n);
    }
  };
  if (document.readyState == 'complete') go();
  else addEventListener('load', go, { once: true });
}
