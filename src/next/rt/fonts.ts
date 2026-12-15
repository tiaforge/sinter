// Web fonts after the window's `load` (docs/first-paint.md#fonts-after-the-load), on the next back end: the build moved
// the page's deferred faces into a stylesheet of their own, named by `<noscript data-sn-fonts="href">` at the start of
// the head, and left fitted fallback faces in the page's stylesheet, so the text painted first barely moves when the
// faces arrive. The page's first-render script calls `fonts()` (build/plugin.ts, on the pages vite.ts names): once
// the page has loaded, or 2 s after its first paint if the load takes longer, a `<link rel="stylesheet">` for it goes
// in after the `<noscript>`; at once for a reader whose last visit loaded the same stylesheet (noted in localStorage:
// the files are most likely cached). An element and its properties: no inline script or style, no CSP change.

const KEY = 'sn-fonts';

export function fonts(): void {
  const n = document.querySelector('noscript[data-sn-fonts]'), href = n?.getAttribute('data-sn-fonts');
  if (!href) return;
  let done = 0;
  const add = () => {
    if (done++) return;
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    if (n!.hasAttribute('crossorigin')) l.crossOrigin = '';
    l.href = href;
    l.onload = () => setTimeout(() => document.fonts.ready.then(() => { try { localStorage[KEY] = href; } catch { /* no storage */ } }), 100);
    n!.after(l);
  };
  try { if (document.readyState == 'complete' || localStorage[KEY] == href) return add(); } catch { /* no storage: a first visit */ }
  addEventListener('load', add);
  try { new PerformanceObserver((_, o) => { o.disconnect(); setTimeout(add, 2000); }).observe({ type: 'paint', buffered: true }); } catch { /* no paint timing: at load */ }
}
