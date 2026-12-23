// The names markup is written in, as the compiler reads them: sinter's attributes and elements (from vocabulary.ts),
// those that are retired or renamed, what an action or a resource takes, sinter's events and the events only a visitor
// causes, the elements a head has once, durations, and the names sinter keeps for itself (a content namespace's module,
// the libraries' layer sheet, its anchor comments). A leaf: it imports only vocabulary.ts (and dom.ts's types).
import { ATTRIBUTES, ELEMENTS } from './vocabulary.js';
import type { P5Element } from './dom.js';

/** the built-in messages' module, and a content namespace's (as compiler/index.ts names them) */
export const isContentNsModule = (m: string) => m.startsWith('sinter:content/');

/**
 * The built-in formatters an early binding may call: each gives, before the first paint, the text the page module
 * writes at mount (the runtime's own functions, bundled into the page's early file beside the messages module that
 * sets their locale). Not `relative`: it reads the clock.
 */
export const EARLY_FORMATTERS = ['date', 'number', 'bytes'];

const ATTRS = ATTRIBUTES.map((a) => a.name);
/** the `data-sn-` attributes `element` knows (the names `declaration()` gives `data-sn-props` for the compiler; the old names are reported there) */
export const KNOWN_SN = new Set<string>([...ATTRS.map((a) => `data-sn-${a}`), 'data-sn-component', 'data-sn-head', 'data-sn-layout']);
/** `data-sn-${n}`, made once for each name an element's attributes are asked about (`get`, `has`) */
const SN_NAMES = new Map<string, string>();
export const snName = (n: string): string => { let x = SN_NAMES.get(n); if (x === undefined) SN_NAMES.set(n, x = `data-sn-${n}`); return x; };

export const METHODS = ['post', 'put', 'patch', 'delete'] as const;
/** attributes that are gone or renamed (docs/proposals/vocabulary.md): what to write instead. Removed at 1.0, as SN316 was */
export const RETIRED: Record<string, string> = {
  'data-sn-data': 'is renamed to `data-sn-resource`, which names the resource the embedded JSON is for: `<script type="application/json" data-sn-resource="people">`',
  'data-sn-prop': 'is renamed to `data-sn-with`, so passing values and declaring them (`data-sn-props`) are different words: `<contact-card data-sn-with="{ contact: c }">`',
  'data-sn-component': 'is renamed to `data-sn-props`, the one declaration of a component\'s or a layout\'s props: `<template data-sn-props="{ article: Article }">`',
  'data-sn-head': 'is renamed to `data-sn-props`: a component whose markup is head elements is a head component, `<template data-sn-props="{ title?: string }"><title …></template>`',
  'data-sn-layout': 'is renamed to `data-sn-props` on the layout\'s `<html>`: `<html lang="en" data-sn-props="{ title?: string }">`',
  'data-sn-pages': 'is renamed to `data-sn-for`, on `<html>` (or a layout\'s tag): `<html data-sn-for="post in posts" data-sn-path="/blog/:slug">` builds the page once per entry',
  'data-sn-apply': 'is renamed to `data-sn-write-through`, the name of what it turns off: `data-sn-write-through="off"`',
  'data-sn-listbox': 'is renamed to `data-sn-options`, which also serves menus and lists: on a text field it works as before; on the element that holds the options, that element takes the focus',
  'data-sn-get': 'is gone: data a GET loads is a resource, `<sn-resource name="hits" src="/api/search?q={q}" when="q">`, which reloads when the values its URL reads change (latest wins); a load a click starts sets the state its `when` reads (docs/recipes/click-to-load.html), or is a `data-sn-call`',
};

/** `<sn-resource items>` (docs/proposals/vocabulary.md, step 20): reported on every kind of resource (fetched, `file:`, `content:`) */
export const ITEMS_RENAMED = '`items` is renamed to `select`: the path in the response where the data is, a list or one object: `<sn-resource name="people" src="/api/people" select="people" key="id">`';
/** an action's expressions evaluated when it triggers, so they see `$event` */
export const TRIGGER_TIME = new Set(['data-sn-post', 'data-sn-put', 'data-sn-patch', 'data-sn-delete', 'data-sn-call', 'data-sn-body', 'data-sn-confirm', 'data-sn-optimistic', 'data-sn-when']);
/** attributes sinter writes on the page for CSS to style (docs/attributes.md), never written in markup */
export const SET_BY_SINTER: Record<string, string> = {
  'data-sn-marked': 'on the option a `data-sn-options` list marks',
  'data-sn-error': 'on the message it inserts after a field with a server error',
  'data-sn-failed': 'on the `<body>` of a page whose server render failed',
};
/**
 * A duration in markup, one grammar for every attribute that takes one: a number and `ms`, `s`, `m`, `h` or `d`
 * (`300ms`, `2s`, `10m`, `1d`). `bare: 'ms'`: a number alone is milliseconds (the debounces). Null when malformed.
 */
export function duration(v: string, bare: 'ms' | null): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?\s*$/.exec(v);
  if (!m || (!m[2] && bare !== 'ms')) return null;
  return Number(m[1]) * { ms: 1, s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[(m[2] ?? 'ms') as 'ms'];
}
export const DURATION = 'a duration such as `300ms`, `2s`, `10m`, `2h` or `1d`';

export const ACTION_ONLY = ['when', 'body', 'trigger', 'debounce', 'concurrency', 'optimistic', 'then', 'catch', 'confirm', 'encoding', 'write-through', 'retry'];
export const UNSAFE_ELEMENTS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'base', 'meta', 'link', 'animate', 'set', 'animatemotion', 'animatetransform']);
export const FORM_CONTROLS = new Set(['input', 'select', 'textarea']);
// a build-time source's own attributes (`fields`, `drafts`: BUILD_TIME_ATTRS) are SN332 on a fetched resource
export const RESOURCE_ATTRS = ELEMENTS.find((e) => e.name === 'sn-resource')!.attrs;
/** the attributes `paginate` replaced (docs/proposals/vocabulary.md): reported with the object they become */
export const PAGINATE_OLD = ['page-size', 'size-param', 'cursor', 'direction-param', 'direction-values', 'page-param', 'offset-param', 'page-model'];
export const EVENT_ATTRS = ELEMENTS.find((e) => e.name === 'sn-event')!.attrs;
export const IDENT = /^[A-Za-z_][\w]*$/;
export const BAD_PARAM = /^(constructor|__proto__|prototype)$/;
export const SECRET_AUTOCOMPLETE = /^(cc-|one-time-code$|current-password$|new-password$)/;

/** the stylesheet `componentCss` serves for the libraries' layer (`@layer sinter-lib;`): a name no component can have */
export const LAYERS_SHEET = 'sn-layers';

const ONCE_NAMES = new Set(['viewport', 'description', 'robots']);
const ONCE_PROPERTIES = new Set(['og:title', 'og:description', 'og:url', 'og:type', 'twitter:card', 'twitter:title', 'twitter:description']);

/** An element a head has once (SN321): what identifies it, and how a message names it. */
export function onceKey(el: P5Element): { id: string; label: string } | null {
  const a = (n: string) => el.attrs.find((x) => x.name === n)?.value;
  if (el.tagName === 'title' || el.tagName === 'base') return { id: el.tagName, label: `\`<${el.tagName}>\`` };
  if (el.tagName === 'link' && a('rel')?.trim().toLowerCase() === 'canonical') return { id: 'canonical', label: '`<link rel="canonical">`' };
  if (el.tagName !== 'meta' || a('media') !== undefined) return null;
  if (a('charset') !== undefined) return { id: 'charset', label: '`<meta charset>`' };
  const name = a('name')?.trim().toLowerCase();
  if (name && ONCE_NAMES.has(name)) return { id: `name:${name}`, label: `\`<meta name="${name}">\`` };
  const prop = a('property')?.trim().toLowerCase();
  if (prop && ONCE_PROPERTIES.has(prop)) return { id: `property:${prop}`, label: `\`<meta property="${prop}">\`` };
  return null;
}

/** the events the runtime itself sends, which bubble up the page */
export const SINTER_EVENTS = ['sn-error', 'sn-dismiss', 'sn-navigate', 'sn-progress'];
/** sinter's own events before they took the `sn-` prefix, as every one of them has now */
export const UNPREFIXED: Record<string, string> = { navigate: 'sn-navigate', dismiss: 'sn-dismiss' };

/** a prop's value that is a build-time constant, and those of them that are falsy */
export const CONST_PROP = /^(true|false|null|undefined|-?\d+(\.\d+)?|'[^'\\]*'|"[^"\\]*")$/;
export const FALSY_PROP = ['false', 'null', 'undefined', '0', "''", '""'];

/** what a component's tag may not carry: these change its content, which belongs to the component */
export const TAG_ONLY_HINT = 'a component\'s tag takes `data-sn-with`, `data-sn-model`, handlers, actions, `data-sn-class`, `-attr`, `-href`, `-style`, `-show` and `-transition`; the rest belongs inside the component';

/** sinter's anchor comments, exactly: `sn` (in a row), `sn <id>`, `/sn`, and empty (a text separator) */
export const ANCHOR_COMMENT = /^(?:sn(?: \d+)?|\/sn)?$/;

/**
 * The events only a visitor causes (`loadEffects`): a handler of any other may run while a prerendered page loads. Not
 * `focus` (`autofocus`), `load`, `error`, `toggle` (`<details open>`), `scroll`, `sn-error` or a component's own events.
 */
export const USER_EVENTS = new Set(['click', 'dblclick', 'auxclick', 'contextmenu', 'input', 'beforeinput', 'change', 'submit', 'reset', 'invalid',
  'keydown', 'keyup', 'keypress', 'pointerdown', 'pointerup', 'pointermove', 'pointerover', 'pointerout', 'pointerenter', 'pointerleave',
  'pointercancel', 'mousedown', 'mouseup', 'mousemove', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave', 'touchstart', 'touchend',
  'touchmove', 'touchcancel', 'wheel', 'dragstart', 'drag', 'dragend', 'dragenter', 'dragover', 'dragleave', 'drop', 'copy', 'cut', 'paste',
  'close', 'cancel', 'navigate', 'dismiss', 'sn-progress']);
/** a helper's module that a package provides: a bare name, or a file in node_modules (not the app's own, nor a content namespace's) */
export const isPackageModule = (m: string) => !isContentNsModule(m) && (/[\\/]node_modules[\\/]/.test(m) || (!/^[./\0]/.test(m) && !/^[A-Za-z]:/.test(m)));
