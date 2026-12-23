# Changing data: actions

An **action** is an element that sends a request when something happens to it: a click, a submit, a
change. Add one method attribute and you have a working save, delete or toggle. What the server
answers is applied to your lists, and a failure is undone or shown, without handler code.

```html
<template data-sn-for="c in contacts">
  <li>
    <span data-sn-text="c.name"></span>
    <button data-sn-delete="/api/contacts/{c.id}"
            data-sn-confirm="'Delete ' + c.name + '?'"
            data-sn-optimistic="remove(c)">Delete</button>
  </li>
</template>
```

Click, confirm, and the row is gone at once. If the server refuses, it comes back and the error is
reported. Nothing else to write.

## Sending a request

One method attribute per element: `data-sn-post`, `-put`, `-patch` or `-delete`, with a URL
template (`{c.id}` reads the row in scope). With [`sinter({ apis })`](apis.md) it is a path relative to
an API (`data-sn-delete="/contacts/{c.id}"`), and the operation must be one the API declares. Add other
attributes as needed. Data that a GET loads is a [resource](resources.md), not an action: its `src`
reloads when the values it reads change.

| Attribute | Does |
| --- | --- |
| `data-sn-trigger="input"` | fires on this DOM event instead of the default |
| `data-sn-debounce="300"` | waits that many ms after the last trigger (a model waits with `data-sn-model-debounce`, [resources](resources.md)) |
| `data-sn-body="expr"` | sends the value as JSON, instead of serializing a form |
| `data-sn-encoding="form"` | sends `application/x-www-form-urlencoded` instead of JSON |
| `data-sn-when="expr"` | starts only where it holds; nothing happens otherwise ([below](#a-guard-data-sn-when)) |
| `data-sn-confirm="expr"` | asks first; a falsy value asks nothing |
| `data-sn-optimistic="…"` | changes lists before the request ([below](#optimistic-updates)) |
| `data-sn-then="…"`, `data-sn-catch="…"` | run after success or failure ([below](#then-and-catch)) |
| `data-sn-concurrency` | what to do with triggers while one is pending |
| `data-sn-write-through="off"` | turns off [write-through](#write-through) for this element |
| `data-sn-retry` | resend after a dropped connection: see [retry.md](retry.md) |

### Triggers

| Element | Default trigger |
| --- | --- |
| `<form>` | `submit` (the default is prevented) |
| `<button>`, `<a>` | `click` |
| `<input>`, `<select>`, `<textarea>` | `change` |
| anything else | `click` |

An `<a>` with a method attribute does not navigate. A `<button>` inside a form that has its own
method attribute is its own action, not a submit.

Until the page's script runs, and on a page where it never does, the browser submits a form itself, and by
default it puts the fields in the URL, a password too. So the build writes `method="post"` on a form with an
action, or whose `data-sn-on-submit` has `$event.preventDefault()` as a statement of its own
(`formmethod="post"` on a submit button with its own action): the fields are then in the request's body. A form
or button with a `method` or an `action` (`formmethod`, `formaction`) of yours stays as you wrote it.

```html
<textarea name="draft" data-sn-model="draft" data-sn-put="/api/drafts/{id}" data-sn-body="{ text: draft }"
          data-sn-trigger="input" data-sn-debounce="800" data-sn-concurrency="latest"></textarea>
```

### The body

- With `data-sn-body`, its value is sent as JSON.
- Otherwise a form is serialized to nested JSON from its named controls. `name="org"` becomes
  `{org}`, `name="emails[0].value"` becomes `{emails: [{value}]}`. Number and range inputs send
  numbers, a single checkbox a boolean, several checkboxes with one name an array of the checked
  values. Disabled controls are skipped.
- A form with an `<input type="file">` is sent as `multipart/form-data`.
- `DELETE` without `data-sn-body` sends no body.

`data-sn-encoding="form"` is for backends that expect a browser-style form post. A form's fields go
as a browser would send them (repeated names stay repeated). With `data-sn-body`, the object's keys
become fields: an array is a repeated key, `null` and `undefined` are left out, a nested object is
sent as JSON text.

### Upload progress

A page with a handler for `sn-progress` hears how much of an upload is sent. While the body of an action goes
out, and only if it is a form's `FormData` (a form with a file input), the event bubbles from the action's element with
`detail = {loaded, total}`, in bytes (the whole body, so a little more than the files):

```html
<form data-sn-state="{ part: 0 }" data-sn-post="/api/files"
      data-sn-on-sn-progress="part = $event.detail.loaded / $event.detail.total"
      data-sn-then="part = 0" data-sn-catch="part = 0">
  <input type="file" name="file" multiple>
  <progress data-sn-attr="{ value: part }"></progress>
  <button>Upload</button>
</form>
```

- The last event, `loaded` equal to `total`, says that the body is sent. The server's answer is still to come:
  `then` runs when it is there.
- It reports the requests of a [local action](#local-actions) too, those sent with its `request` and a `FormData`.
  A function that sends one file after the other reports each from 0.
- An upload may take longer than the 30 seconds other requests have. With a handler on the page, the 30 seconds
  start again with every part that leaves, so an upload that stops moving still fails; without one, a
  `FormData` body has no time limit.
- With a handler, such a body is sent with `XMLHttpRequest`, since `fetch` does not tell how far it is. The
  [middleware](configuration.md#the-request-layer) sees the same request and response. To another origin, the browser then
  always asks the server first (a CORS preflight), and an API with `credentials: 'omit'` is sent with `fetch`,
  with no events.
- Tests with `render()` send the event themselves ([testing](testing.md#render)).

### Confirmation

`data-sn-confirm` is evaluated when the action triggers. On "no" nothing happens: no optimistic
change, no request. A falsy value asks nothing, so the question can depend on state:

```html
<button data-sn-delete="/api/notes/{n.id}" data-sn-confirm="inTrash ? m.delete_forever() : null">Delete</button>
```

It uses `window.confirm`. `configure({ confirm })` replaces it with your own dialog and may return
a promise ([configuration.md](configuration.md)).

### A guard: `data-sn-when`

`data-sn-when` is asked as the action would start: when its trigger fires, when `run('id')` starts it, after a
debounce. Where it is falsy nothing happens: no question, no optimistic change, no request, no `then` or
`catch`, and a form is not submitted. Use it for an action that reads state something else sets first: a
handler before `run('id')`, a `dragstart` before `data-sn-trigger="drop"`:

```html
<button data-sn-on-click="pubKey = makeKey(); run('pub-key-save')">Save key</button>
<span hidden id="pub-key-save" data-sn-post="/api/keys" data-sn-when="pubKey" data-sn-body="pubKey"></span>

<li data-sn-post="/api/move" data-sn-trigger="drop" data-sn-when="drag.msg"
    data-sn-body="moveBody(drag.msg, mb.name)"></li>
```

Under `strictNullChecks`, `sinter check` narrows what the action evaluates as it starts by it, as an `if`
narrows: the call's arguments, the URL, the body, `data-sn-confirm` and `data-sn-optimistic`. Not `then` and
`catch`, which run once the response is there, over state that may have changed. The guard does not disable
the element: give a button `data-sn-attr="{ disabled: !draft }"` too where a click that does nothing would
puzzle.

## Forms and validation errors

A form is an action like any other. Put the method on the `<form>` and name the controls:

```html
<form data-sn-post="/api/signup">
  <p data-sn-show="$error && !$error.body?.errors" data-sn-text="$error?.detail"></p>
  <label>Email <input type="email" name="email"></label>
  <button>Sign up</button>
</form>
```

When the server answers 4xx with a JSON body whose `errors` is an object of `name: message` or
`name: [message, …]` (the shape Rails, Laravel, ASP.NET's validation problem details and RealWorld
use), sinter puts each message on the control with that name:

- the control gets `aria-invalid="true"`;
- the messages (joined with `; `) go into the element its `aria-errormessage` names, or into a
  `<small data-sn-error="email" data-tm-tone="danger">` inserted after the control;
- the first invalid control gets focus;
- editing a control clears its error, and sending the form again clears them all.

This applies to forms and to buttons inside them (`form="id"` counts) with `post`, `put`, `patch` or
`delete`, as long as the action has no `data-sn-catch`. Local actions mark no
fields. To place a message yourself, point `aria-errormessage` at an element:

```html
<input name="username" aria-errormessage="username-error">
<small id="username-error" hidden></small>
```

### Clearing a form

A form's fields follow their `data-sn-model` state, so a form clears by clearing its state, after the
send succeeds: `data-sn-then="body = ''"`. A `<button type="reset">` (or `form.reset()` in a component's
script) restores the fields to their markup's values, and their models follow.

### `$error` in a form

Inside a `<form>`, `$error` is the form's last failed send, `{status, body, message, detail}`, or
`null`. It is `null` again when the form is sent again. It is ordinary reactive state, so a summary
is plain markup. `detail` is the error in words when there is one (a short text body, a JSON
body's `message` or `error`); `message` falls back to the HTTP status.

When every message found a field, or the form's markup reads `$error`, the failure counts as shown.
Otherwise (a name no control has, a 5xx, a network error) it goes the [unhandled way](#unhandled-errors).

### Other error formats

`configure({ fieldErrors })` reads the server's messages out of `error.body` for APIs that use
another shape. Return `{ name: message | [message, …] }`, `null` to mark no field, or `undefined`
to fall back to the default:

```js
configure({
  fieldErrors: (error, { url, method }) => {
    const p = error.body?.['invalid-params'];                 // RFC 9457
    if (Array.isArray(p)) return Object.fromEntries(p.map((x) => [x.name, x.reason]));
  },
});
```

`() => null` marks no field and leaves everything to `$error` in your markup. If the server sends
codes instead of text, map them to your messages in this hook. Recipe: [field-errors](recipes/field-errors.html).

## Pending state and concurrency

While a request is pending, the element has `aria-busy="true"`, and a form in `block` mode is also
disabled. Actions follow a policy, applied per element, so rows in a list never block each other:

| `data-sn-concurrency` | While one is pending | Default for |
| --- | --- | --- |
| `block` | new triggers are ignored | `<form>` |
| `queue` | every trigger is sent, in order | everything else |
| `latest` | the newest waiting trigger is sent after the running one, older ones are dropped | nothing |

A toggle written as two buttons with one `id` in a `data-sn-if`/`data-sn-else` (a POST and a DELETE) is one
control: when the branch swaps while a request is running, the button with the id in the new branch carries on
its queue and busy state, so a quick second click waits for the first request instead of racing it.

`latest` suits autosave, and only when the body describes the target state (a full draft,
`set: true`), not an operation such as "create". A running mutation is never aborted, because
aborting `fetch` does not stop the server.

## Optimistic updates

`data-sn-optimistic` changes your lists before the request is sent, keeps the change if the request
succeeds, and undoes exactly that change if it fails.

```html
<button data-sn-patch="/api/messages/{m.id}"
        data-sn-body="{is_flagged: !m.is_flagged}"
        data-sn-optimistic="merge(m, {is_flagged: !m.is_flagged})"
        data-sn-catch="emit('toast', $error.message)"
        data-sn-attr="{'aria-pressed': m.is_flagged ? 'true' : 'false'}">★</button>
```

The expression may only call `merge`, `upsert` and `remove` (anything else is a build error, since
local state and side effects cannot be rolled back).

Like the body, it is evaluated when the action triggers and sees `$event` (`null` when `run('id')`
started it). So an action on a component's tag, triggered by the component's event, sends and shows
that event's detail with no state in between ([components](components.md#events)):

```html
<task-sort data-sn-with="{ items: tasks }"
           data-sn-put="/api/tasks/order" data-sn-trigger="move"
           data-sn-body="{ id: $event.detail.id, rank: $event.detail.rank }"
           data-sn-optimistic="merge(tasks.find((t) => t.id === $event.detail.id), { rank: $event.detail.rank })"></task-sort>
```

**Focus.** When a row goes while the focus is in it (its Delete button was pressed, or another user's
change removed it), the focus moves to the same control in the row now in its place, the next one, or
the new last row. With no row left it goes to the list's parent, which sinter makes focusable with
`tabindex="-1"`. A keyboard or screen reader user stays in the list instead of being sent back to the
top of the page.

### Model

Each resource keeps a **base** (what the server last confirmed) and an ordered list of
**layers** (optimistic changes whose request is pending). What the page shows is the base with every
layer applied on top, in order.

- Triggering the action records its `merge`, `upsert` and `remove` calls as one layer and re-renders
  the affected rows.
- On success (2xx) the layer is committed into the base, then `then` runs, so a write in `then`
  goes on top and wins. What is on screen does not change at commit, so nothing flickers.
- On failure the layer is dropped, which is the rollback, and `catch` runs. An aborted request, or a
  `latest` trigger replaced before it was sent, counts as a failure.
- Layers commit in order. If a later request answers first, its layer waits on top of the older
  one and joins the base once everything older has settled, so the last change made stays on top.
- Server events write to the base and layers are re-applied above them, so a live update that arrives
  mid-request is neither lost nor undone by a rollback.

Rollback is "drop the layer", not "restore a snapshot", so two overlapping actions on one item do
not wipe each other out when the first fails.

### Rules

- A `merge` on an item the base no longer has is ignored; a `remove` of an absent item does nothing.
- On a paginated resource, `remove` also lowers `$meta.<name>.total` in the same layer (as a server event's `remove` does), and the range `to` stays within it.
- A layer lives until its request settles: the 30 s timeout ([uploads](#upload-progress) may take longer), and with `data-sn-retry` every try of
  its policy.
- A bulk action puts all its changes into one layer, so they roll back together.

### Typical cases

| Action | Optimistic change |
| --- | --- |
| Flag or mark read | `merge(m, {is_flagged: …})` |
| Delete or move | `remove(m)` |
| Bulk mark read | one layer, one `merge` per selected message |
| Toggle visibility | `merge(cal, {hidden: !cal.hidden})` |
| Rename inline | `merge(i, {title})`, leaving edit mode on submit (below) |

An inline edit leaves edit mode when the form is sent, not in `then`: `then` runs when the server
answers, so the form would stay until then and the new title would wait for it. The request, the
rollback and `catch` still run after the form is gone.

```html
<template data-sn-if="editingId === i.id">
  <form data-sn-patch="/api/items/{i.id}" data-sn-body="{ title }"
        data-sn-optimistic="merge(i, { title })"
        data-sn-on-submit="editingId = null"
        data-sn-catch="emit('toast', $error.message)">…</form>
</template>
```

Recipe: [optimistic-toggle](recipes/optimistic-toggle.html).

## Write-through

A 2xx response is applied to the lists it is about, without a `then`. It happens after the
optimistic layer commits and before `then` runs. You declare nothing: the compiler knows from the
URL and body which resources and rows the action reads.

| Rule | When | Effect |
| --- | --- | --- |
| Confirm | the response holds an object of a schema `S` | every keyed list of `S` patches its item with that key; what the URL named is patched when it is an `S` |
| Create | a `POST` to a keyed list's own URL, query included | the response's object (else the body merged with the response's key fields; else a reload) is upserted. A filtered or paginated list is never inserted into |
| Update | a `PUT` or `PATCH` | the body patches the entity the URL named |
| Delete | a `DELETE` of that list's URL plus one path segment, built from a row | the row is removed |

- The first three need your OpenAPI spec (`sinter({ apis })`, [docs/apis.md](apis.md)). Without one you still get Delete,
  and Update when every body key is a field the row already has.
- Patches merge: fields the response omits stay.
- Nothing is matched by type alone. A response `Article` does not replace the single resource
  `article` unless the URL read it, and `DELETE /articles/{slug}/favorite` removes nothing.
- `data-sn-write-through="off"` turns it off for one element. `data-sn-call` has no write-through.
- A `then` that does what a rule already does is the warning `SN510`. Dev builds log each
  application to the console.

## then and catch

`data-sn-then` runs after a 2xx response with `$result` (the parsed body); `data-sn-catch` runs after
a failure with `$error`. Both are handlers: state assignments and these built-ins, separated by
`;`.

| Function | Effect |
| --- | --- |
| `refresh(contacts)`, `refresh(a, b)` | reload these resources |
| `upsert(contacts, $result)` | insert or replace an item |
| `merge(item, {…})` | change fields of an item, in the resource it came from |
| `remove(item)` | remove an item from the resource it came from (a single resource becomes `null`) |
| `page(messages, 'next')` | change the page of a paginated resource |
| `openDialog('edit')` | open `<dialog id="edit">`, nothing if it is open |
| `closeDialog()`, `closeDialog('edit')` | close the nearest `<dialog>`, or the one with that id |
| `closePopover()`, `closePopover('menu')` | hide the nearest open `popover`, or the one with that id; nothing if it is hidden |
| `emit('name', detail)` | dispatch a bubbling, cancelable `CustomEvent` from the element |
| `navigate(url, { replace })` | go to `url` (relative to the page's): to this page with only parameters it reads changed, as a [same-page link](navigation.md#same-page-links), in the page; anywhere else the browser loads it, as a new history entry or, with `replace: true`, in the current one |
| `run('id')` | start the action of the element with that id ([below](#run-an-action-from-a-handler)) |

### Where `merge` and `remove` act

`merge(item, {…})` and `remove(item)` take no resource name: they change the item in the resource it
came from, found by its key, so every list and binding that reads that resource shows the change.
The compiler knows where an item comes from:

- a row: `m in messages`; for `a in (mine ? feed : articles)`, the list the row is shown from;
- a row of a filtered or sorted list: `m in visible(messages, q)`, `m in messages.filter(…)` (a helper
  that takes one resource keeps its rows' source; one that takes two is an error);
- an element of a resource: `contacts[0]`, `messages.find((m) => m.id === openId)`, also through a
  `data-sn-let` name;
- a single resource: `merge(article, {…})`;
- a component's prop that is one of those, and an event detail the component emits from one
  (`data-sn-on-select="remove($event.detail)"`);
- state a handler assigned one of those: `sel = m`, or a copy, `draft = structuredClone(c)`.

Anything else (a key literal, `$result`, a server event's payload) is `SN317`, with the right tool in
its message. The same entity in another resource (the article in `feed` and in `articles`) follows
from write-through and server events.

State holding a row is a snapshot: sinter keeps resources and `data-sn-let` names current, not values
in state. `merge(sel, …)` still finds the right item through its key; to show the current row, keep
its key in state and derive the row with `data-sn-let`.

```html
<form data-sn-post="/api/people" data-sn-body="draft"
      data-sn-then="upsert(people, $result); draft = null; closeDialog()"
      data-sn-catch="emit('toast', $error.message)">
```

Non-2xx responses give `$error = {status, body, message, detail, stale}`. Network errors have `status: 0`,
a failed local action `status: null`. `error = $error.detail ?? m.save_failed()` shows the server's
reason or your own text. `stale` is true when code the action loads lazily is gone from the server (a
deploy replaced it): only a reload helps ([lazy packages](lazy.md#a-stale-page)).

Resource names in these functions must be string literals, `a ? 'x' : 'y'`, `||` or `??` between
literals, or a `data-sn-let` name holding one, so the compiler can check every name.

### Unhandled errors

An action that fails with no `data-sn-catch` (and no field or `$error` display that showed it)
reaches an `sn-error` event, which bubbles from the element with `detail = {error, element}`.
Handle it with `data-sn-on-sn-error` on any ancestor; `$event.preventDefault()` ends the walk. If
nothing prevented it, `configure({ onError(error, element) })` runs, for example to show a toast.
Dev builds log every unhandled error. A 401 never gets here: the login redirect handles it.

## Local actions

Work that is not one request (hashing, crypto, WebAuthn, other browser APIs) goes in functions you
export from `src/sinter.actions.js` (or `.ts`). A page calls them with `data-sn-call`:

```html
<button data-sn-call="upload(file, digest)" data-sn-when="file && digest" data-sn-attr="{disabled: !digest}"
        data-sn-then="url = $result.url" data-sn-catch="error = $error.message">Upload</button>
<sn-resource name="digest" call="sha256(file)" when="file"></sn-resource>
```

```js
// src/sinter.actions.js
export async function sha256(file, ctx) {
  const bytes = await file.arrayBuffer();
  ctx.signal.throwIfAborted();
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
```

- One call of an exported function or `export * as ns` member per element. Combining it with a
  method attribute or `data-sn-body` is an error.
- It is an action in every other respect: triggers, debounce, `aria-busy`, concurrency,
  `data-sn-optimistic`, `then` with `$result`, `catch` with `$error`, and the unhandled-error path.
- `data-sn-retry` applies to each request the function sends with `ctx.request`, with its own
  idempotency key; the function runs once ([retry.md](retry.md)).
- Arguments are expressions evaluated at trigger time (they see `$event`). The function receives
  them, then a context `{signal, request, el}`. `request` is `fetch` through your middleware
  (headers, 401 handling, allowed origins, timeout); `signal` aborts when the page is hidden; `el`
  is the element, `null` for a resource.
- `ctx.request(url, { method: 'POST', body: { username, password } })` encodes `body` as JSON
  itself (or as a form with `FormData` or `URLSearchParams`). Pass the object, not
  `JSON.stringify(…)`: a string is encoded too, so the server gets a JSON string and none of the
  fields. SN531 catches this in markup (`data-sn-body`), but not in your modules.
- A thrown `SinterError` reaches `$error` as is; any other throw becomes
  `{status: null, body: <thrown value>, message}`.
- Action functions return data and never touch state or the DOM: `then` puts the result where it
  belongs. Expressions cannot call them.
- `<sn-resource call="…">` is a resource fed by a function. It calls again when the arguments
  change, aborting the running call through `ctx.signal` and dropping its late result.
  `paginate`, `for` and `cache` do not combine with `call`.
- With JSDoc or TypeScript types, `sinter check` checks arguments against the parameters (without
  the trailing context) and `$result` against the return type.

Recipe: [local-actions](recipes/local-actions.html).

## Run an action from a handler

A handler cannot call an action function, because an action's lifecycle (busy state, concurrency,
rollback, `then`/`catch`) belongs to its element. `run('id')` starts the action of the element with
that id, and that lifecycle runs unchanged. Use it for a shortcut on a control that has no button,
for chaining, or for "mark read after the body loads":

```html
<body data-sn-on-keydown-e="run('archive')">
  <span hidden id="mark-read" data-sn-call="mail.markRead(open)" data-sn-when="open"
        data-sn-optimistic="merge(open, {is_read: true})"></span>
  <sn-resource name="body" call="mail.body(open)" when="open"
               then="$result && !open.is_read && run('mark-read')"></sn-resource>

  <button id="archive" data-sn-post="/api/archive?id={open.id}" data-sn-when="open" data-sn-attr="{disabled: !open}"
          data-sn-optimistic="remove(open)">Archive</button>
```

- The target is an element in the page (components included) that carries `data-sn-post`,
  `-put`, `-patch`, `-delete` or `data-sn-call`. The id must be a string literal naming exactly one
  such element, outside any `data-sn-for` row, or the build fails (`SN309`). Pass a row through
  state: `open = m; run('mark-read')`.
- It enters where the trigger event would: debounce, confirm, concurrency, optimistic layer, busy
  state, `then`/`catch` all apply. No DOM event is dispatched, so the target's own `data-sn-on-*`
  handlers do not run and nothing bubbles.
- A form is submitted with `requestSubmit()`: validation runs and an invalid form is not sent.
- The target's expressions see the target's own scope, not the caller's. `run()` takes no arguments
  and starts synchronously, so state assigned earlier in the same handler is visible to the URL and
  body.
- `$event` in the target's trigger-time expressions, `then` and `catch` is `null` (for a form, the `SubmitEvent`).
  Write `$event && $event.shiftKey`, not `$event.shiftKey`, if a button serves both a click and a
  shortcut.
- A disabled or `inert` target does nothing, so disabling the button also disables its shortcut. A
  hidden target runs; that is the pattern above. A `block` action with a request pending ignores
  the run.
- It returns nothing. Results go to the target's `then` and `catch`.
- Under `strictNullChecks`, `sinter check` cannot see that the caller set the state the target reads
  (`open = m; run('mark-read')`), so `{open.id}` is `'open' is possibly 'null'`. Guard the target with
  [`data-sn-when="open"`](#a-guard-data-sn-when): it narrows the URL and body, and the action does nothing
  where `open` is null.
- `run()` works in every handler (`data-sn-on-*`, `then`, `catch`, `<sn-resource then>`,
  `<sn-event then>`), not in value expressions or `data-sn-optimistic`.
- A loop of actions that run each other (`data-sn-catch="run('save')"` on `#save`) is an endless
  series of requests; nothing stops it at runtime. `sinter check` and the build report such cycles
  as `SN509`; a deliberate one, a guarded retry, stays a warning with `strict: { allow: { SN509: 'why' } }`.

Recipe: [run-action](recipes/run-action.html).

## Keyboard shortcuts

Name the key in the attribute: `data-sn-on-keydown-<modifiers->key` (also `data-sn-on-keyup-…`).

```html
<body data-sn-on-keydown-j="cursor = nextRow(list, cursor)"
      data-sn-on-keydown-shift-n="weekStart = addDays(weekStart, 28)"
      data-sn-on-keydown-mod-enter="run('send')"
      data-sn-on-keydown-escape="detailOpen = false">
```

Spelling: all lowercase, the modifiers (`ctrl`, `alt`, `shift`, `meta`, and `mod`, which is Cmd on
Apple platforms and Ctrl elsewhere) in any order, then exactly one key, joined with `-`.

| Key | Spelled |
| --- | --- |
| letters and digits | `a`-`z`, `0`-`9` |
| named keys | `escape`, `enter`, `tab`, `space`, `backspace`, `delete`, `insert`, `home`, `end`, `pageup`, `pagedown`, `arrowup`, `arrowdown`, `arrowleft`, `arrowright`, `contextmenu`, `f1`-`f12` |
| characters | `slash` /, `backslash` \\, `question` ?, `period` ., `comma` ,, `semicolon` ;, `colon` :, `quote` ', `backquote` \`, `minus` -, `plus` +, `equal` =, `asterisk` \*, `bracketleft` [, `bracketright` ] |

Anything else is `SN101` with a suggestion (`esc` becomes `escape`, `cmd` becomes `meta`, `?`
becomes `question`). Uppercase is an error too: N is `shift-n`.

- **The key printed on the key.** Filters match `KeyboardEvent.key`, so `z` is Z on a German
  keyboard, and `question` is ? however you type it. On a layout with no Latin letters, a letter
  filter falls back to the physical key, so `ctrl-n` still works.
- **Modifiers are exact.** `j` does not run for Ctrl+J, `escape` not for Shift+Escape. Digits and
  named characters ignore Shift unless the filter names it.
- **Keys in fields belong to the field.** A filter on an ancestor does not run while focus is in a
  text input, textarea, select or contenteditable, and does not take Enter or Space from a focused
  button, link, summary, checkbox or radio. A filter on the focused element does:
  `<textarea data-sn-on-keydown-mod-enter="send()">`. Escape is not exempt: in a dialog's field it
  closes the dialog.
- **A matching filter calls `preventDefault()`.** A plain `data-sn-on-keydown` never does.
- **Repeats run.** Holding `j` moves on. Guard with `$event.repeat || run('archive')`. Nothing
  matches during IME composition.
- **Nearest wins.** The nearest element from the target up that handles the key ends the walk: one
  whose filter matched, or whose plain handler ran and prevented the key. A
  `<dialog data-sn-on-keydown-escape>` does not swallow the `j` meant for `<body>`.
- **Where.** Keys go to the focused element, or `<body>` when nothing is focused. Page-wide
  shortcuts belong on `<body>` (with a layout, on its tag). For a shortcut over a part's own state,
  `<body>`'s filter sends the part an event it handles in its scope:
  `$el.querySelector('.pane')?.dispatchEvent(step(1))`, with `step` a helper that makes a
  `CustomEvent` ([pane-shortcuts](recipes/pane-shortcuts.html)).
- `data-sn-debounce-keydown-j` delays only that filter's handler.

Recipes: [keyboard-shortcuts](recipes/keyboard-shortcuts.html), [pane-shortcuts](recipes/pane-shortcuts.html).

## Lists you move through with the keys

`data-sn-options` lets the arrow keys move a mark through a list of options, and Enter click the
marked one. The focus stays on the element with the attribute. A text field with suggestions (a
combobox) is one use:

```html
<input data-sn-model="q" data-sn-options="hits" data-sn-on-sn-dismiss="open = false">
<ul id="hits" role="listbox" data-sn-show="open && hits.length">
  <template data-sn-for="h in hits">
    <li role="option" data-sn-on-click="q = h; open = false" data-sn-text="h"></li>
  </template>
</ul>
```

A menu, a command palette or a selectable list is another: the element that holds the options takes
the focus itself.

```html
<ul role="menu" data-sn-options>
  <template data-sn-for="c in commands"><li role="menuitem" data-sn-on-click="run(c.id)" data-sn-text="c.label"></li></template>
</ul>
```

- The value is the list's `id`. Left empty, the list is the element itself when it holds options,
  else the nearest `[role="listbox"]` or `[role="menu"]` around it (for inputs rendered in a loop).
- The options are the shown `[role="option"]`, `[role="menuitem"]`, `[role="menuitemcheckbox"]`
  and `[role="menuitemradio"]` elements, except those with `aria-disabled="true"`.
- The mark: `aria-activedescendant` on the element points at the marked option (an option without
  an `id` gets one), the option has `data-sn-marked` (style it with `[data-sn-marked]`), and an
  `option` also `aria-selected="true"`. The option is scrolled into view.
- ArrowDown and ArrowUp move the mark; ArrowRight and ArrowLeft instead when the list or the element
  has `aria-orientation="horizontal"`. Enter clicks the marked option. Escape fires a bubbling,
  cancelable `sn-dismiss` event on the element; one handler on a form can serve all its inputs, and an
  input's own handler keeps it there with `$event.preventDefault()`. Escape stays with the list when it
  closes something (a text field's suggestions, a mark, or a `sn-dismiss` handler that calls
  `$event.preventDefault()`); otherwise it goes on, so a menu in a `<dialog>` lets the dialog close. Other keys, and Enter with no
  marked option, do what they always do. Picking is your option's own click handler.
- **On a text field** the compiler adds `role="combobox"`, `aria-controls` and
  `aria-autocomplete="list"`. Tab clicks the marked option, or the only one; up from the first
  option goes back to the field; typing unmarks; a mouse press on an option does not take the focus
  from the input. The left and right arrows, Home, End and Space stay the field's.
- **On another element** the compiler adds `tabindex="0"` unless it has a `tabindex`. Home and End
  mark the first and last option, Space clicks like Enter, and the mark stays after a pick.
- It does not go on a `<select>` or a non-text `<input>`, which have keys of their own (`SN102`).
- A control of its own inside the list (a filter field, a button) keeps its keys, unless it is an option.

## Dialogs

Use the native `<dialog>`. A button that only opens it needs no handler: `commandfor` and
`command="show-modal"` are the platform's. Set the state the dialog reads in the same button:

```html
<button data-sn-on-click="draft = {name: '', emails: [{value: ''}]}"
        commandfor="edit" command="show-modal">New</button>

<dialog id="edit">
  <form data-sn-post="/api/people" data-sn-body="draft"
        data-sn-then="upsert(people, $result); draft = null; closeDialog()">
    <input data-sn-model="draft.name" required>
    <button>Save</button>
  </form>
</dialog>
```

- `openDialog('edit')` and `closeDialog('edit')` are for opening or closing from a handler, such as a
  `then` after a request or a custom event. `closeDialog()` alone closes the nearest dialog. The id must
  be a string literal naming a `<dialog id>` on the page or in the components it uses, or the build fails
  (`SN309`).
- `closePopover()` hides the popover around the element, `closePopover('menu')` the one with that id
  (a literal naming an element with `popover`, `SN309`). Buttons have the platform's
  `commandfor="menu" command="hide-popover"`; links do not, so a same-page link in a menu popover
  stays open as the page scrolls. `<a href="#services" data-sn-on-click="closePopover()">` closes it.
- Bindings inside a dialog render when it opens. A resource that only dialogs read loads with low
  priority.
- Reset state when the dialog closes, however it closes (Escape included):
  `<dialog id="person" data-sn-on-close="sel = null">`.
- Closing a form's dialog in `then` means a failed save leaves it open with the errors on its
  fields.

Recipe: [form-dialog](recipes/form-dialog.html).

## Row selection

Selection is state, not a feature. Keep the selected keys in state, toggle them in a click handler,
and keep the multi-select rules (Ctrl adds, Shift selects a range) in a pure helper so the handler
only applies its result:

```html
<section data-sn-state="{ sel: noSelection() }" data-sn-let="{ ids: files.map(f => f.id) }">
  <p data-sn-text="sel.keys.length + ' selected'"></p>
  <ul role="listbox" aria-multiselectable="true">
    <template data-sn-for="f in files">
      <li role="option" data-sn-attr="{'aria-selected': sel.keys.includes(f.id) ? 'true' : 'false'}"
          data-sn-on-click="sel = rowClick($event, sel, f.id, ids)" data-sn-text="f.name"></li>
    </template>
  </ul>
</section>
```

`noSelection()` returns `{ keys: [], anchor: null }` and `rowClick(event, sel, key, keys)` returns
the next selection, from `event.ctrlKey`, `event.metaKey` and `event.shiftKey`. Both live in your
helpers module and are testable without a page. A bulk action then reads `sel.keys`, and its
optimistic change is one layer, so it rolls back as a whole. Recipe: [row-select](recipes/row-select.html).

## Edge behavior

- A button or action inside a clickable row keeps the row's `data-sn-on-click` from running: the
  nearest element that handles a click wins. Custom events from `emit()` are different; they
  reach every ancestor with a handler, inner first, until one prevents the default.
- `then` runs after write-through, so what `then` writes has the last word.
- A later reload or server event also beats an optimistic change that has already committed, like
  any later write to the base.
- `data-sn-confirm` with a falsy value skips the question, not the action.
- `$error` outside a form and outside `data-sn-catch` is a build error (`SN201`); inside
  `data-sn-catch` it is that action's own error, and `data-sn-catch` also switches off the form's
  automatic field errors.

See also: [resources.md](resources.md), [sync.md](sync.md), [retry.md](retry.md),
[configuration.md](configuration.md), [attributes.md](attributes.md), [diagnostics.md](diagnostics.md).
