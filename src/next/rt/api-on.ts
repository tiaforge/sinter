// What api.ts's `instance(root).on(event, fn)` gives app code (Caley's email-notifier.ts): `fn` for each server event
// `event` of the page's streams (`<sn-sync>`), mapped or not; returns the remover. The listeners are kept on the page
// (`pg.sl`) from the first render on: sync.ts subscribes their names on every connect, and a new name at once on an open
// connection (`pg.sn`). A module of its own that hooks into api.ts as it loads (res.ts `pages.n`, as api-writes.ts its `W`; package.json
// `sideEffects` lists it): the build imports it with an app module that calls `.on(` (src/next/build/plugin.ts
// `writesHook`), so a page whose app code never listens (RealWorld, weather) does not carry it. render() imports it always.
import type { Page } from './core.js';
import type { App } from './api.js';
import { pages } from './res.js';

type Pg = Page & { sl?: [string, (p: any) => void][]; sn?: (n: string) => void };

// (spread into each instance, a method: the page is the instance's, by its `root`; `instance(root).on(…)` as app code calls it)
(pages as { n?: Pick<App, 'on'> }).n = {
  on(this: App, n, f) {
    const pg = pages.get(this.root) as Pg, e: [string, typeof f] = [n, f];
    (pg.sl ??= []).push(e);
    pg.sn?.(n);
    return () => { pg.sl = pg.sl!.filter((x) => x != e); };
  },
};
