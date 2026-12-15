# The rt contract (fixed by task 1.1)

What generated page code (`src/next/gen`, task 1.7) and the runtime modules (tasks 1.2, 1.3, 1.5, 1.21...) agree
on. Changed only with both sides (docs/proposals/next-backend.md §6). The types are in `core.ts`, `dom.ts`, `if.ts`,
`list.ts`, `res.ts`; this file says how they fit. Module specifiers: `@tiaforge-ui/sinter/next/<module>`.

## A generated page

```js
import { page } from '@tiaforge-ui/sinter/next/core';
import { root, tpl, at, txt, cls, attr } from '@tiaforge-ui/sinter/next/dom';
import { when } from '@tiaforge-ui/sinter/next/if';
import { list } from '@tiaforge-ui/sinter/next/list';
import { resource } from '@tiaforge-ui/sinter/next/res';
const T = ['<b>…</b>', /* template HTML by template id (main's ids) */];
const PS = { p: [...], k: {...}, r: [...], x: {...} };      // main's PathTable, as compactIR writes it
page(PS, T, (pg, $) => {
  tpl(2, (n, $) => { txt(at(n, [0, 1]), ($) => $.$r.user.name, [9]); });    // template 2's make function
  resource(pg, 'articles', ($) => `/articles?tag=${$.$url.tag ?? ''}`, { d: [17], k: ['slug'] });
  txt(root(4), ($) => $.$meta.articles.loading ? 'Loading…' : '', [17, 21]);
  when(root(5), 2, ($) => !!$.$r.user, [9]);
  list(root(6), 3, ($) => $.$r.articles, [12], { i: 'a', k: ['slug'] });
});
```

Differences from §1.2's sketch, decided here: `page(PS, T, mount, opts?)` takes the template HTML; `root(id)` and
`tpl(id, make)` are dom.ts functions on the current page, not `pg` methods (minified names, tree shaking); `mark`
takes the page first; fixed paths are marked by node (`pg.ps.x['$r.articles']`), not by name; list's fifth argument
is a `ListDef` (item / index names, key, row code). `pg.on` / `pg.rest` (§1.2's rest module) are for tasks 1.10 /
1.12 to define as functions in `events.ts`.

## Rules for generated code

- Every value is a function of the scope, `($) => …` (main's `fns`, inlined); dependencies are path-table node ids,
  literal arrays. Nothing else is evaluated eagerly.
- **The mount runs twice** (paint pass, then wire pass, §2.3). It must be safe to: everything in it is a call of an
  rt function, and each rt function does its one-time work once (a resource is made once per page and name; `tpl`
  registering again is harmless; a branch or list painted in the first pass is found again, not drawn again).
  App code with side effects (helpers called at mount) does not go in the mount body; only in value functions.
- A template's make function `(first, $) => void` binds its nodes, found with `at(first, path)` from the first node
  of its content (main's `NodeDef.path`), in scope `$` (also the current scope `C.s`). It runs in either pass, on a
  fresh clone or on painted nodes.

## Core (`core.ts`)

- **Context.** `C.p` (page), `C.s` (scope), `C.o` (owner) are the current context (one exported object: the
  repository exports no `let`): set by `page()` for the mount, by
  `under(p, s, o, f)` for anything else (a branch's content, a row), by core for an effect while it runs (its page,
  scope and owner). Writers read them; they take no page argument. `under` also catches: a throw in `f` is reported to
  `p.err` and breaks nothing else (D10: what was not written keeps its old value).
- **`bind(d, f)`** is the one way to make a binding. Paint pass (`C.p.w == 0`): `f(C.s)` runs once, nothing is kept.
  Wire pass and after: an effect (`Fx`) owned by `C.o`, subscribed to each node of `d`, run once now. `f` reads the
  value and writes it, comparing with what the node shows (so the wire pass does not rewrite painted values).
- **Owners.** An `Owner` is an array of effects and cleanups; `drop(o)` ends them (effects are forgotten by the next
  flush that meets them). if / list give each branch / row its own owner and pass it to `under`. `cleanup(fn)` adds
  to `C.o`. An effect's own re-runs use the owner it was made in.
- **`mark(pg, w, s?, typed?)`**: node `w` (from the generated code's `w` lists, or `pg.ps.x[name]` for `$r.<name>`,
  `$meta.<name>`, `$url`, `$now`, `$s<sid>.**`), its `{name}` segments from the writer's scope `s`. A microtask
  flush follows. `typed`: a keystroke made it; an effect that only keystrokes reached sees `C.t` true
  (res.ts waits for the next keystroke, as main's `TYPING`).
- **`flush(pg)`**: wires the page first if it was not; then rounds while marks remain (an effect may mark; ≤ 100):
  each effect a mark reaches (`ps.r` + scope checks, `reaches()`) runs once per round, in creation order.
  Scope check `[3, t]` (a row written through `$.$m`) asks `pg.mk(t, s)`, which list.ts sets.
- **`wire(pg)`**: the wire pass, once. Scheduled by `page()` after the first paint (env `frame`, then a task), or run
  at once by `flush` (a mark came first) or by events.ts (an event came first). Marks made before it are dropped: no
  effect existed, and it evaluates every binding after them.
- **`page(PS, T, mount, opts?)`**: makes the page (`pg.$` is the page scope: modules add `$r`, `$meta`, `$url`,
  `$m`, `$s<sid>`), runs the paint pass, schedules the wire pass (`opts.wire`: `'now'` for render(), `'late'` for
  tests of the window between the passes). `opts.root`: where roots are found (default the document);
  `opts.err`: reports throws from the start (the paint pass's too).
- **`destroy(pg)`**: drops everything; later marks and passes do nothing.

## Env (`env.ts`)

One function per capability (`now`, `timeout`, `clear`, `micro`, `frame`, `send` (fetch), `storage`, `session`,
`href`, `navigate`, `replace`, `replaceState`, `pushState`, `random`, `listen`, `hidden`), each the browser's own
unless `setEnv(e)` set an override (main's `Env` shape: render()'s fake clock, storage and history work unchanged).
Import the functions, never `globalThis` timers or `fetch` directly. req.ts's `R.env` is these functions (task 1.5).

## Resources (`res.ts`, task 1.5)

- **`resource(pg, name, url, o)`** returns a `Res`: `name`, `data` (`$.$r.<name>`, a getter on the page scope),
  `meta` (`$.$meta.<name>`, the same object: `loading`, `error` (`SinterError` | null), `loadedAt` (Date | null: null
  until the server answers on this page, as main's), `total` (with `o.t`)), `load()`. Made once per page and name
  (`pg.rs`); every call (both passes) binds `r.c(C.t)` on `o.d`: the paint pass's run is the first load, the wire
  pass's makes the reload effect. Marks go through `mark()` whatever the pass (core decides what a mark before the
  wire pass costs).
- **Data** is replaced per load (copy-on-write): select `o.s`, list with `o.k` / `o.ls` (not an array: `[]`), one row
  per key, sorted by `o.o` (nulls last, strings by a numeric collator). Empty: `[]` with `o.k` / `o.ls`, else null.
- **Extensions** `o.x` run once, before the first load, with `(r, pg)`: they read `r.o`, `r.w()` (the URL now) and
  `r.u` (the URL of the data; null while `when` is false), write with `r.set(data, total?)` (marks `$r.<name>`), hear
  each stored load through `r.ok`, and end with the page through `pg.o` (as res-cache.ts does).
- **Signed out**: `R.so(url)` (req.ts's field, set by req-token.ts from `needs()`): true, no request; the resource is
  loaded and empty (also after a 401 that took the token). **Failures**: `meta.error`, then `onFail.f(r, e)` (api.ts:
  `sn-error` / `onError`). **Typing**: `C.t` waits `TYPING` ms (env `timeout`, kind `debounce`).
- **res-cache.ts**: `cache(ms?)` is the extension; `clear()` removes every entry (api.ts's `clearStored()`, `T.changed`);
  any 401 clears (a wrap on `R.wrap`).

## What each track implements against this

| module | task | owns |
| --- | --- | --- |
| `dom.ts` | 1.2 | writers (`txt`, `attr`, `cls`, `sty`, `show`, `prop`: each one `bind`), `clone(t)` (parse `C.p.T[t]` once per page); `root`, `tpl`, `at` are done |
| `if.ts` | 1.2 | `when`, `choice`: paint the branch; in the wire pass find it between the anchor's comments and run its make under a branch owner |
| `list.ts` | 1.3, 1.21 | `list`: paint rows (row code `paint`, or make in the paint pass), then one watcher (`bind`) and row records; sets `pg.mk`, `$.$m` |
| `scope.ts` | 1.7 (state), 1.11 (persist) | `state(el, sid, init, body)`: `data-sn-state`, the object made once per element (both passes bind to it), `body` run in the child scope with `$s<sid>`; `stateOf(el)` |
| `res.ts` | 1.5 | done (see Resources); `res-cache.ts` done; `res-pager.ts` (1.6) hooks in as an extension |

## What the generator emits (task 1.7), and what it asks of the runtime

- `T[id]` is a template's content HTML as the compiler wrote its head template (`<template id="sn-t-N">`, removed from
  the page's HTML). A template with no head template gets its anchor's markup: a wrapper (`TemplateDef.a`, its content
  one if / choice anchor) `<!--sn--><!--/sn-->`, a text run (`tx`) `<!--sn--><!----><!--/sn-->`. Holes: templates the
  page cannot render.
- Every template the page can render is registered with `tpl`, also one with nothing bound (`tpl(2, () => {})`), so an
  anchor never waits for a make function that would not come.
- A text run (a root or template node `#` with a `text` binding, `n: '+'`) is `txt(startComment, f, d)`: dom.ts writes
  the text node between the comments.
- **Asked, not yet agreed:** `choice(anchor, c, f, d, names)`: the fifth argument is each case template's props name
  (`TemplateDef.item`: `$p<t>` for a component, `$sl<t>` for a slot's fill); the case's scope sets it (and `$pp`, as
  main does). Without it if.ts cannot name the props.
- **Open:** foreign content (`TemplateDef.w`: `T[t]` is `<svg>…</svg>`, the rows its children) and a class binding's
  first write on a clone (`NodeDef.cl`) are not visible to dom.ts through these signatures.
