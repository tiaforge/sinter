// Where the early file and the page module meet. They are bundled apart (each holds its own copy
// of what it imports), so the two go through globals. Nothing else is in here: the early file
// imports it without the rest of the environment.
import { SWAP } from './flags.js';

/** A request the early file sent: its response, what aborts it, and what it was sent with (credentials, headers) */
export interface Started { res: Promise<Response>; c: AbortController; cr: RequestCredentials; h: Headers }
/**
 * What the early file asked for before the page module ran, handed to the request layer once each. Plain data: the early
 * file only fills it (it is small, and first on the page's connection); what takes from it is the page module's
 * (`takeEarly`, `sweepEarly`).
 */
export interface Prefetched {
  /** the requests sent and not taken, by URL */
  s: Map<string, Started>;
  /** the URLs of the requests a draw reads, by resource name (early.ts `send`) */
  n?: Map<string, string>;
  /** the data the draw read, by URL (early.ts `dw`), for the page module to mount with */
  d?: Record<string, unknown>;
  /** the parse has ended: the early page's base scope and document, for the draw */
  b?: [base: any, doc: Document];
  /** the draw, when its file ran before that */
  q?: (base: any, doc: Document) => void;
  /** set when the page module mounts: the draw renders nothing from then on */
  m?: 1;
  /** a draw that waits for a package (early.ts `miss`): shows what it covered, which the page module does when it mounts */
  u?: () => void;
  /** and renders again, once data has arrived */
  r?: () => void;
}
/**
 * What the early file sends a resource's request with: its API's credentials and static headers, and its token
 * (`t`: storage `l`ocal or `s`ession, key, header, what goes before it). `r` on `add`: the operation needs the token, so
 * without one nothing is sent
 */
export interface EarlyApi { c?: RequestCredentials; h?: Record<string, string>; t?: { s: 'l' | 's'; k: string; h: string; p: string } }
const PREFETCHED = Symbol.for('sinter.prefetched');
export const prefetched = (): Prefetched | undefined => (globalThis as any)[PREFETCHED];
/** the hand-off, made by the first to fill it */
export const handoff = (): Prefetched => ((globalThis as any)[PREFETCHED] ??= { s: new Map() });
/** a swap's hand-off, for the page it shows (swap-run.ts `give`) */
export const hand = (p: Prefetched) => { (globalThis as any)[PREFETCHED] = p; };
/**
 * the response started for this request, if it is the request the early file sent (method, URL, credentials, headers);
 * null when one was sent for its URL and this request differs (a middleware changed it), undefined when none was
 */
export function takeEarly(req: Request, signal: AbortSignal): Promise<Response> | null | undefined {
  const s = prefetched()?.s, e = s?.get(req.url), h = [...req.headers];
  if (!e) return undefined;
  // a middleware that changed the request (a header, credentials) gets a request of its own
  if (req.method != 'GET' || req.credentials != e.cr || h.length != [...e.h].length || h.some(([k, v]) => e.h.get(k) !== v)) return null;
  s!.delete(req.url);
  const abort = () => e.c.abort(signal.reason);
  signal.aborted ? abort() : signal.addEventListener('abort', abort, { once: true });
  return e.res;
}
/** aborts and forgets what no resource took */
export function sweepEarly(): void {
  const p = prefetched();
  p?.s.forEach((e) => e.c.abort());
  p?.s.clear();
  // (what a swap handed over is for the mount alone: a resource made later asks the server)
  if (SWAP && p) p.d = undefined;
}

/** Whether the early file started, and when it has rendered. */
export interface Meeting { started: boolean; done: Promise<void>; finish(): void }
export const meeting = (): Meeting => ((globalThis as any)[Symbol.for('sinter.early.page')] ??= (() => {
  let finish!: () => void;
  const done = new Promise<void>((r) => { finish = r; });
  return { started: false, done, finish };
})());
