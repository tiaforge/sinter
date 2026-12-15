// The dispatcher of a page's handlers (docs/proposals/next-backend.md §1.6; main's `dispatch` in src/runtime/app.ts,
// src/keys.ts, src/debounce.ts): what events.ts's root listeners call once this module's `handlers(pg, H)` ran. The
// generator imports it only for pages with handlers, actions or models (the rest module, task 1.12).
//
// `H` is the page's handler table: one list of records per element that has handlers (events.ts `on(el, id)` gave the
// element its id and scope). An event walks from its target up to the root: a model on the target writes first; then
// each element's records of the event's type run (a key filter decides for keys; a debounced one runs once, its last
// event, if its element is still in the document), and the walk ends where main's does (any handler ran, unless a
// bubbling custom event goes on until one prevents it, or a key no filter matched and nothing prevented). An event
// before the wire pass runs it; an event on a row painted and not wired yet wires that row (its scope holds list.ts's
// `ROW`), not all of `pg.l`.
//
// A handler runs in a child of its element's scope with `$el`, `$event` and `$f` (the store functions its code calls,
// `$f.navigate(…)`), then marks the paths it writes (`Binding.w`). `U.e` (url.ts) is the outermost event while its
// handlers run, so a `$url` write it causes pushes a history entry when it is the user's.
import { mark, wire, type Fn, type Page } from './core.js';
import { clear, href, navigate as go, replace, timeout } from './env.js';
import type { Ev } from './events.js';
import { ROW } from './list.js';
import { U } from './url.js';

/** An action (act.ts `act`): runs for element `el` in scope `s`, triggered by `e` (null: `run()`). */
export type Act = (pg: Page, el: Element, s: any, e: Event | null) => void;

/** A model's reader (model.ts `read`). */
export type Read = (el: any, k: string, cur: () => unknown) => unknown;

/** A handler record: one binding of an element (`on`, an action's trigger, or `model`). */
export interface Rec {
  /** the event type (`Binding.n`); absent for a model (`input` / `change`) */
  e?: string;
  /** the handler's code (`Binding.f`; a model's: its value), the paths it writes (`Binding.w`) */
  f?: Fn;
  w?: number[];
  /** the action it triggers (in place of `f`) */
  a?: Act;
  /** `data-sn-debounce-<event>`, a model's `data-sn-model-debounce`: ms */
  d?: number;
  /** a key filter: `keys` (below), the key (`Binding.q`) and modifier bits (`Binding.m`) */
  k?: typeof keys;
  q?: string;
  m?: number;
  /** a model: model.ts's `read`, the control's kind (`Binding.n`), its setter (`Binding.a`) */
  r?: Read;
  n?: string;
  s?: ($: any, v: unknown) => void;
}

/** A page with handlers: its table (`H`) and the store functions other modules add (`fx`: signOut, upsert…). */
type Pg = Page & Ev & { H?: Rec[][]; fx?: object; rs?: Record<string, { load(): unknown; p?: (t: unknown) => void }> };

/** Work the page waits for (debounced runs, queued actions): render()'s settle counts it. */
export const B = { n: 0 };

/** `run()` submits a form: its `submit` is not the user's event. */
let synth = 0;

/** Runs `f` with `u` as the event whose handlers run (url.ts `U.e`), then restores the one before. */
export function as(u: Event | null, f: () => void): void {
  const w = U.e;
  U.e = u;
  try { f(); } finally { U.e = w; }
}

const timers = new WeakMap<object, Map<object, unknown>>();

/**
 * Runs `run` once `ms` pass without another call for `key` and `sub` (an element and its record), counted as work
 * the page waits for; `ms` 0 drops the pending one and runs now.
 */
export function debounce(key: object, sub: object, ms: number, run: () => void): void {
  let m = timers.get(key);
  if (!m) timers.set(key, (m = new Map()));
  const t = m.get(sub);
  if (t) { clear(t); B.n--; m.delete(sub); }
  if (ms <= 0) return run();
  B.n++;
  m.set(sub, timeout(() => { m!.delete(sub); B.n--; run(); }, ms, 'debounce'));
}

/** The element `id` names in the page (without a selector: any id works). */
const byId = (pg: Page, id: string, s = '[id]') => [...pg.n.querySelectorAll(s)].find((d) => d.id === id) as any;

/** The element's handler records. */
const recs = (pg: Pg, el: any): Rec[] | undefined => (el.snh != null ? pg.H?.[el.snh] : void 0);

/**
 * The store functions a handler's code calls (`$.$f.<name>`), for element `el` (null: a resource's `then`), with the
 * page's other ones (`pg.fx`).
 */
export const fns = (pg: Pg, el: Element | null) => ({
  // (the swap's navigation is phase 3's: the browser goes)
  navigate: (u: string, o?: { replace?: boolean }) => { const to = new URL(u, href()).href; o?.replace ? replace(to) : go(to); },
  openDialog: (id: string) => { const d = byId(pg, id, 'dialog'); if (d && !d.open) d.showModal(); },
  closeDialog: (id?: string) => (id ? byId(pg, id, 'dialog') : el?.closest('dialog'))?.close(),
  closePopover: (id?: string) => (id ? byId(pg, id, '[popover]') : el?.closest('[popover]'))?.hidePopover(),
  refresh: (...n: string[]) => { for (const x of n) pg.rs?.[x]?.load(); },
  page: (n: string, t: unknown) => pg.rs?.[n]?.p?.(t),
  // `emit()` in markup `k` components deep: marked with its level (compile.ts `callerEmit`)
  emitAt: (k: number) => (n: string, detail?: unknown) => el?.dispatchEvent(Object.assign(new CustomEvent(n, { detail, bubbles: true, cancelable: true }), { snAt: k })),
  // the element's action, as if its trigger fired (a form is submitted); disabled or inert: nothing
  run: (id: string): void => {
    // (a resource's `then` before the rest module ran, task 1.12: once it has)
    if (!pg.H) return void ((pg as Pg & { wt?: Array<() => void> }).wt ??= []).push(() => fns(pg, el).run(id)), (pg as { nd?: () => void }).nd?.();
    const t = byId(pg, id), a = t && recs(pg, t)?.find((r) => r.a)?.a;
    if (!a || t.matches(':disabled') || t.closest('[inert]')) return;
    if (t.localName != 'form') return a(pg, t, t.sns, null);
    synth = 1;
    try { t.requestSubmit(); } finally { synth = 0; }
  },
  ...pg.fx,
});

/**
 * Runs code `f` for element `el` in a child of scope `s` with `$el`, `$f` and `x` (`$event`, `$result`, `$error`), then
 * marks the paths `w` it may have written. A throw is the page's error (`pg.err`); the marks still go.
 */
export function exec(pg: Pg, f: Fn, s: any, w: number[] | undefined, el: Element | null, x?: object): void {
  const c = Object.assign(Object.create(s), { $el: el, $f: fns(pg, el) }, x);
  try { f(c); } catch (e) { pg.err?.(e); }
  for (const n of w ?? []) mark(pg, n, c);
}

/** A model's control was changed: its value (unless undefined) written by the setter, its paths marked (`t`: typing). */
function set(pg: Pg, r: Rec, el: any, t?: boolean): void {
  const s = el.sns, v = r.r!(el, r.n!, () => r.f!(s));
  if (v === undefined) return;
  try { r.s!(s, v); } catch (e) { return pg.err?.(e); }
  for (const n of r.w ?? []) mark(pg, n, s, t);
}

/** Wires the outermost painted row around scope `s` (list.ts `ROW`), if any. */
function row(s: any): void {
  let w;
  for (; s; s = Object.getPrototypeOf(s)) if (Object.hasOwn(s, ROW)) w = s[ROW];
  w?.();
}

/** Page `pg`'s handlers: `H` the generator's table, `fx` store functions of other modules (`signOut`, `upsert`…). Once per page. */
export function handlers(pg: Pg, H: Rec[][], fx?: object): void {
  if (pg.h) return;
  pg.H = H;
  pg.fx = fx;
  pg.h = (e) => {
    if (pg.x) return;
    wire(pg);
    let el = e.target as any;
    if (el?.nodeType != 1) el = el?.parentElement;
    if (!el) return;
    // the outermost event decides whether a `$url` write it causes pushes (a submit `run()` causes: not the user's)
    const was = U.e;
    if (!synth) U.e ??= e;
    try {
      // a model writes before the target's other handlers: a text field on `input`, other controls on `change`; a
      // debounced one once the field pauses, as a write that is not typing (a text field's `change` ends the pause)
      const m = recs(pg, el)?.find((r) => r.r);
      if (m && /^(input|change)$/.test(e.type)) {
        const text = m.n == 'text', input = e.type == 'input', u = U.e, t = el;
        row(t.sns);
        if (m.d) { if (text || !input) debounce(t, m, text && !input ? 0 : m.d, () => t.isConnected && as(u, () => set(pg, m, t))); }
        else if (input == text) set(pg, m, t, input && !t.localName.includes('-'));
      }
      for (; el; el = el.parentElement) {
        const hs = recs(pg, el)?.filter((r) => r.e == e.type && (!r.k || r.k(r, el, e as KeyboardEvent)));
        if (hs?.length) {
          const u = U.e, x = el;
          row(x.sns);
          for (const h of hs) {
            if (h.a) h.a(pg, x, x.sns, e);
            else if (h.d) debounce(x, h, h.d, () => x.isConnected && as(u, () => exec(pg, h.f!, x.sns, h.w, x, { $event: e })));
            else exec(pg, h.f!, x.sns, h.w, x, { $event: e });
          }
          // a bubbling custom event is a notification: it goes on up until a handler prevents it. Otherwise handled:
          // any handler or action ran; for keys, a filter matched (it prevents the default), an action or a debounced
          // handler ran, or a plain handler prevented the default. A key it did not prevent goes on up
          if (e instanceof CustomEvent && e.bubbles ? e.defaultPrevented : !/^key/.test(e.type) || e.defaultPrevented || hs.some((h) => h.a || h.d)) return;
        }
        if (el == pg.n) return;
      }
    } finally {
      U.e = was;
    }
  };
  // a form's reset: its models take the values it restored (the event comes before the browser restores them)
  if (H.some((l) => l.some((r) => r.r))) {
    const n = pg.n, f = (e: Event) => timeout(() => {
      if (pg.x || e.defaultPrevented) return;
      for (const c of (e.target as HTMLFormElement).elements ?? []) { const r = recs(pg, c)?.find((x) => x.r); if (r) set(pg, r, c); }
    }, 0, 'task');
    n.addEventListener('reset', f, true);
    pg.o.push(() => n.removeEventListener('reset', f, true));
  }
}

const nav = globalThis.navigator as (Navigator & { userAgentData?: { platform?: string } }) | undefined;

/**
 * A key filter (main's src/keys.ts): `data-sn-on-keydown-<key>`, `-shift-n`, `-mod-enter`… on record `r` of element
 * `el`. Letters match without regard to case (Shift exactly when named; a non-Latin layout: the physical key);
 * other characters match `key` (Shift not checked unless named); named keys and every filter: the modifiers held are
 * exactly those named, `mod` being Meta on Apple platforms and Ctrl elsewhere. A key pressed in a field, or Enter and
 * Space on a control, is that element's: only a filter on it matches. Never during composition. A match prevents
 * the default.
 */
export function keys(r: Rec, el: Element, e: KeyboardEvent): boolean {
  const q = r.q!, m = r.m ?? 0, k = e.key ?? '', t = e.target as HTMLElement, n = t.localName, act = q == 'Enter' || q == ' ';
  const own = (t.isContentEditable ?? !!t.closest?.('[contenteditable]:not([contenteditable=false])')) || n == 'textarea' || n == 'select'
    || (n == 'input' ? act || !/^(button|submit|reset|checkbox|radio|image|file|color)$/.test((t as HTMLInputElement).type) : act && /^(button|a|summary)$/.test(n));
  if (e.isComposing || (t != el && n && own)) return false;
  if (/^[a-z]$/.test(q) ? k.toLowerCase() != q && (/^[a-z]$/i.test(k) || e.code != 'Key' + q.toUpperCase()) : k != q) return false;
  const mac = /mac|iphone|ipad|ipod/i.test(nav?.userAgentData?.platform ?? nav?.platform ?? ''), loose = m & 32, altGr = loose && e.getModifierState?.('AltGraph');
  const want = (m & 15) | (m & 16 ? (mac ? 8 : 1) : 0);
  const have = (altGr ? 0 : (e.ctrlKey ? 1 : 0) | (e.altKey ? 2 : 0)) | (e.shiftKey ? 4 : 0) | (e.metaKey ? 8 : 0);
  if ((want ^ have) & (loose && !(m & 4) ? 11 : 15)) return false;
  e.preventDefault();
  return true;
}
