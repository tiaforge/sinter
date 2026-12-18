// The URLs of images from the API through the app's resizing service (docs/images.md, step 2): both back ends' runtime
// (src/remote.ts re-exports it for main; src/next/rt/remote.ts for the next back end).
export interface RemoteConfig {
  /** `{url}` (percent-encoded), `{url:raw}`, `{w}`, `{h}`, `{q}` */
  url: string;
  /** for a box cropped by `object-fit: cover`, with `{h}`; null: `url`, by width only */
  cover: string | null;
  /** `'self'` and origins (`https://uploads.example.com`) */
  origins: string[];
  quality: number;
}

export interface Remote {
  /** the 1x file's URL (`w` px wide; `r`: height / width of a cover crop, else 0), or `v` as it is */
  src(v: unknown, w: number, r: number): unknown;
  /** the `srcset` for `ws`, or null when `v` is not sent through the service */
  set(v: unknown, ws: number[], r: number): string | null;
}

export function remote(c: RemoteConfig): Remote {
  /** the image as the template takes it: a same-origin path, else the absolute URL; null when not sent */
  const source = (v: unknown): string | null => {
    if (typeof v !== 'string' || !v) return null;
    let u: URL;
    try { u = new URL(v, document.baseURI); } catch { return null; }
    if (!/^https?:$/.test(u.protocol) || /\.(svg|gif)$/i.test(u.pathname)) return null;
    const self = u.origin === location.origin;
    if (!(self ? c.origins.includes('self') : c.origins.includes(u.origin))) return null;
    return self ? u.pathname + u.search : u.href;
  };
  const url = (s: string, w: number, r: number) => {
    const h = r && c.cover ? Math.round(w * r) : 0;
    return (h ? c.cover! : c.url).replace(/\{(url:raw|url|w|h|q)\}/g, (_, k: string) =>
      k === 'url' ? encodeURIComponent(s) : k === 'url:raw' ? s : k === 'w' ? String(w) : k === 'h' ? String(h) : String(c.quality));
  };
  return {
    src(v, w, r) { const s = source(v); return s === null ? v : url(s, w, r); },
    set(v, ws, r) { const s = source(v); return s === null ? null : ws.map((w) => `${url(s, w, r)} ${w}w`).join(', '); },
  };
}
