// What api.ts's `instance(root)` gives app code to write with (task 1.11): `resource(name).upsert / merge / remove`
// (items.ts: copy-on-write, cleaned of `__proto__` / `constructor` / `prototype`, under optimistic layers),
// `request()` (req.ts `send`: the app's middleware) and `optimistic(change, run)` (res-optimistic.ts). A module of its
// own that hooks into api.ts as it loads (`W`, its one top-level statement; package.json `sideEffects` lists it): the
// build imports it with an app module that calls one of them (src/next/build/plugin.ts `writesHook`), so a page whose
// app code only reads (RealWorld's islands) does not carry them in its first render. render() imports it always.
import { W } from './api.js';
import { merge, remove, upsert } from './items.js';
import { send } from './req.js';
import { optimistic } from './res-optimistic.js';

W.w = { u: upsert, m: merge, x: remove, q: send, o: optimistic };
