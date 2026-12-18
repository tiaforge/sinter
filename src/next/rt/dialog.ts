// Bindings in a closed dialog wait for it to open (main's deferral: `waits`, `reveal`, `closes` in
// src/runtime/app.ts). The compiler marks the nodes that are a `<dialog>` or inside one of their block (`NodeDef.dl`);
// the generator writes their bindings (not their refs, not their handlers) inside `dlg(el, …)`. In the paint pass a
// node whose dialog is closed paints nothing (the build wrote its first value into the HTML); in the wire pass each
// effect made in it checks before it runs: while the dialog is closed, or one the current event is about to close
// (its default action runs after the handlers and their flush), it waits, and runs once the dialog opens (`toggle`)
// or the close did not happen (a handler prevented it: a task later). Refs are set at mount, also in a closed dialog.
//
// Imported by pages with such nodes (`dialogs(pg)` before the root listeners: its own listeners run first).
import { C, bind, under, type Fx, type Owner, type Page } from './core.js';
import { timeout } from './env.js';

/** The effects that wait, with the element whose dialog they wait for (every page's). */
const P = new Map<Fx, Element>();
/** Open dialogs the event being handled is about to close: their bindings wait as in a closed dialog. */
const closing = new Set<Element>();

/**
 * Whether bindings of `el` wait: in a closed dialog, or one the current event closes. A `<dialog popover>` that
 * `showPopover()` opened has no `open` attribute and is open: `:popover-open` says so (a browser without the
 * pseudo-class throws on the selector: closed by its attribute alone).
 */
function waits(el: Element): boolean {
  try { if (el.closest('dialog:not([open],:popover-open)')) return true; } catch { if (el.closest('dialog:not([open])')) return true; }
  for (const d of closing) if (d.contains(el)) return true;
  return false;
}

/** Runs the effects that wait in dialog `d`, which is open. */
function reveal(d: Element): void {
  for (const [e, el] of [...P]) if (e.x || d.contains(el)) { P.delete(e); if (!e.x) under(e.p, e.s, e.o, e.f); }
}

/**
 * The bindings `body` makes for node `n` (`NodeDef.dl`): in the paint pass, none while its dialog is closed; in the
 * wire pass each of its effects waits while it is (they are made through an owner that wraps them as they are added).
 */
export function dlg(n: Node, body: () => void, d: number[]): void {
  // (an anchor's start comment: its parent element)
  const o = C.o, el = n.nodeType == 1 ? n as Element : n.parentElement!;
  if (!C.p.w) return void (waits(el) || body());
  // closed as it is wired: the whole node waits, made once its dialog opens or a change of what its bindings read
  // (`d`) finds it open (a list makes its effects under its own owner, which the wrapping below does not reach: they
  // wait only for this first open)
  if (waits(el)) {
    // (still closed when it runs, an outer dialog's opening: it waits again, for its own)
    let done = 0, fx: Fx | undefined;
    bind(d, () => { if (!done) waits(el) ? fx && P.set(fx, el) : (done = 1, dlg(n, body, d)); });
    return void P.set((fx = o[o.length - 1] as Fx), el);
  }
  const w: Owner = Object.assign([], {
    push: (e: any) => {
      // (an effect: it has `f`; a nested owner or a cleanup goes as it is)
      if (e.f && e.p) {
        const f = e.f;
        e.f = ($: any) => (waits(el) ? void P.set(e, el) : f($));
      }
      return o.push(e);
    },
  });
  C.o = w;
  try { body(); } finally { C.o = o; }
}

/**
 * The open dialog the default action of `e` closes, before the handlers run: a `close` or `request-close` command
 * button, a submit of a `method="dialog"` form, Escape in a dialog that closes on it.
 */
function closes(pg: Page, e: Event, el: Element): Element | null {
  let d: any = null;
  // a submit by `s` of `f`, through its `formmethod` or the form's `method`
  const viaForm = (s: Element | null | undefined, f: HTMLFormElement | null) => f && (s?.getAttribute('formmethod') ?? f.getAttribute('method'))?.toLowerCase() == 'dialog' ? f.closest('dialog') : null;
  if (e.type == 'click') {
    const b = el.closest('button');
    if (!b || b.disabled) return null;
    const c = b.getAttribute('command'), t = b.getAttribute('commandfor');
    if (t && (c == 'close' || c == 'request-close')) d = (b as any).commandForElement ?? [...pg.n.querySelectorAll('dialog')].find((x) => x.id === t);
    else if (b.type == 'submit') d = viaForm(b, b.form);
  } else if (e.type == 'submit') d = viaForm((e as SubmitEvent).submitter, el as HTMLFormElement);
  else if (e.type == 'keydown' && (e as KeyboardEvent).key == 'Escape' && !e.defaultPrevented) {
    d = el.closest('dialog[open]');
    let modal = false;
    try { modal = !!d?.matches(':modal'); } catch { /* no :modal */ }
    if (d && !modal && !/^(any|closerequest)$/.test(d.getAttribute('closedby') ?? '')) d = null;
  }
  return d?.localName == 'dialog' && d.hasAttribute('open') ? d : null;
}

/** The page's listeners for its dialogs (a dialog opening, an event closing one), once; before the root listeners. */
export function dialogs(pg: Page & { dg?: 1 }): void {
  if (pg.dg) return;
  pg.dg = 1;
  const n = pg.n, f = (e: Event) => {
    let el = e.target as any;
    if (el?.nodeType != 1) el = el?.parentElement;
    if (!el || pg.x) return;
    // (open: by its `open` attribute, or as a popover)
    if (e.type == 'toggle' && el.localName == 'dialog' && !waits(el)) reveal(el);
    const d = closes(pg, e, el);
    if (d && !closing.has(d)) {
      closing.add(d);
      // the close runs after this event's handlers, in the same task; if it did not (prevented), render now
      timeout(() => { closing.delete(d); if (!pg.x && d.hasAttribute('open')) reveal(d); }, 0, 'task');
    }
  };
  for (const t of ['toggle', 'click', 'submit', 'keydown']) {
    n.addEventListener(t, f, true);
    pg.o.push(() => n.removeEventListener(t, f, true));
  }
}
