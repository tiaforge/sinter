// @vitest-environment node
// Byte budgets of the next back end's runtime modules (docs/proposals/next-backend.md §6): each module bundled the
// way a page gets it (Vite's build, minified), from an entry that imports everything the module exports, gzip -9.
// A budget is the task's gate; a module that grows past it fails here, not at the phase gate.
import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build, type Rollup } from 'vite';
import { describe, expect, test } from 'vitest';

const rt = resolve(__dirname, '../../src/next/rt');

/**
 * gzip -9 bytes of `file` minified with everything it exports kept (an entry imports them all), its top-level code
 * kept too (a module that only hooks in, as handover.ts, has no export: the package's `sideEffects: false` would drop
 * it); `also`: other modules kept whole as well (to measure what `file` adds to them, subtract their own measure);
 * `only`: the exports of `file` kept (default all). `draw`: with the draw pass's adoption (core.ts `DRAW`), which the build
 * compiles out of a page with no draw module (as here by default; `DRAW` itself is no export a page imports). `props`: with
 * the calls of props.ts's hooks (core.ts `PROPS`), compiled out of a page with no component that props.ts compares.
 * `keep`: with the adoption of a kept element's rows and branches after a swap (core.ts `KEEP`), compiled out of every
 * page but a swapping one whose kept element binds.
 */
async function gz(file: string, also: string[] = [], only?: string[], draw = false, props = false, keep = false): Promise<number> {
  const all = [file, ...also], names = all.map((f, i) => [...readFileSync(f, 'utf8').matchAll(/^export (?:async )?(?:function|const|let|class) (\w+)/gm)].map((m) => m[1]).filter((n) => n != 'DRAW' && n != 'CLOCK' && n != 'DEV' && n != 'PROPS' && n != 'KEEP' && (i || !only || only.includes(n!))));
  const entry = all.map((f, i) => `import { ${names[i]!.map((n) => `${n} as ${n}_${i}`)} } from ${JSON.stringify(f)};`).join('\n') +
    `\nglobalThis.x = [${names.flatMap((l, i) => l.map((n) => `${n}_${i}`))}];\n`;
  const out = await build({
    configFile: false, logLevel: 'silent', define: { __SN_DRAW__: String(draw), __SN_CLOCK__: 'false', __SN_DEV__: 'false', __SN_PROPS__: String(props), __SN_SEL__: 'false', __SN_QR__: 'false', __SN_KEEP__: String(keep) },
    plugins: [{
      name: 'entry', enforce: 'pre',
      async resolveId(id, importer, o) {
        if (id == 'entry') return id;
        const r = await this.resolve(id, importer, { ...o, skipSelf: true });
        return r && { ...r, moduleSideEffects: true };
      },
      load: (id) => (id == 'entry' ? entry : null),
    }],
    build: { write: false, minify: true, modulePreload: false, rollupOptions: { input: 'entry' } },
  }) as Rollup.RollupOutput[] | Rollup.RollupOutput;
  const chunks = (Array.isArray(out) ? out : [out]).flatMap((o) => o.output).filter((c): c is Rollup.OutputChunk => c.type == 'chunk');
  return chunks.reduce((n, c) => n + gzipSync(c.code, { level: 9 }).length, 0);
}

describe('runtime byte budgets', () => {
  // task 1.1: the reactivity core and the env functions it calls (here 879 B; esbuild --minify 891 B at task 1.1)
  test('core.ts ≤ 0.9 KB', async () => {
    const n = await gz(`${rt}/core.ts`);
    console.log(`core.ts: ${n} B gzip -9`);
    expect(n).toBeLessThanOrEqual(900);
  }, 30_000);

  // task 1.4's budgets, each module with what it imports (coordinator 2026-12-15): req.ts 1.5 KB, req-token.ts 650 B
  // and handover.ts 300 B over req.ts (what a page adds for them)
  test('req.ts ≤ 1.5 KB; req-token.ts ≤ 650 B and handover.ts ≤ 300 B over it', async () => {
    const req = await gz(`${rt}/req.ts`);
    const token = await gz(`${rt}/req-token.ts`, [`${rt}/req.ts`]) - req;
    const hand = await gz(`${rt}/handover.ts`, [`${rt}/req.ts`]) - req;
    console.log(`req.ts: ${req} B, req-token.ts: +${token} B, handover.ts: +${hand} B gzip -9`);
    expect(req).toBeLessThanOrEqual(1500);
    expect(token).toBeLessThanOrEqual(650);
    expect(hand).toBeLessThanOrEqual(300);
  }, 60_000);

  // task 1.5: what a page adds for resources (res.ts) and the page-load cache (res-cache.ts), over the core, env and
  // request modules every such page has anyway
  test('res.ts ≤ 1.2 KB; res-cache.ts ≤ 0.4 KB over it', async () => {
    const shared = [`${rt}/core.ts`, `${rt}/env.ts`, `${rt}/req.ts`];
    const base = await gz(shared[0]!, shared.slice(1));
    const res = await gz(`${rt}/res.ts`, shared) - base;
    const cache = await gz(`${rt}/res-cache.ts`, [`${rt}/res.ts`, ...shared]) - base - res;
    console.log(`res.ts: +${res} B, res-cache.ts: +${cache} B gzip -9`);
    expect(res).toBeLessThanOrEqual(1200);
    expect(cache).toBeLessThanOrEqual(400);
  }, 60_000);

  // task 1.2: what a page adds for the writers, clone / put / again, child steps, roots and anchors (dom.ts + if.ts)
  // over the core and env: 1,649 B at task 1.3; at task 1.21 the value writers exported for row code and roots found
  // by a selector. The gate was 1.1 KB and is NOT met (the coordinator decides); main's URL and style checks
  // (src/shared/safe.ts, needed by `attr` / `sty`) are about 240 B of it; this bound only stops growth past what 1.2
  // measured. Task 1.16 brought it to 1,795 B; task 1.10 (+86 B, 1,881): a text after an element (`<template
  // data-sn-text>` after `<i>`, main's `W.x`, written into the element before), a style group writing only what
  // changed (main's `W.g`), no `class=""`. Task 1.12 (+49 B, 1,939): a branch whose template is the rest module's
  // waits for it (if.ts, the split). Phase 2 (+24 B, 1,969): an if's branch replaced calls focus.ts's hook (`fo`), a
  // choice's painted branch keeps its scope when wired (a fix); then if.ts made smaller (1,944: within 1,945 again)
  test('dom.ts + if.ts over core ≤ 1.945 KB (gate 1.1 KB not met)', async () => {
    const shared = [`${rt}/core.ts`, `${rt}/env.ts`];
    const n = await gz(`${rt}/dom.ts`, [`${rt}/if.ts`, ...shared]) - await gz(shared[0]!, shared.slice(1));
    console.log(`dom.ts + if.ts: +${n} B gzip -9`);
    expect(n).toBeLessThanOrEqual(1945);
  }, 60_000);

  // D-draw: what the draw pass's adoption adds to a page that has a draw module (core, dom, if, list, events; compiled
  // out of the others, so the budgets above measure without it). Reported, not a gate yet.
  test('the draw pass\'s adoption: reported', async () => {
    const all = ['core', 'env', 'dom', 'if', 'list', 'events'].map((m) => `${rt}/${m}.ts`);
    const n = await gz(all[0]!, all.slice(1), undefined, true) - await gz(all[0]!, all.slice(1));
    console.log(`draw adoption: +${n} B gzip -9 (pages with a draw module only)`);
    expect(n).toBeGreaterThan(0);
  }, 60_000);

  // phase 2 (PROPS): what the calls of props.ts's hooks add to a page with a choice or a component used inside itself
  // (core, dom, if, list; compiled out of the others, so the budgets above measure without them), and props.ts itself
  // (the rest module's). Reported, not a gate.
  test('props.ts and its hooks\' calls: reported', async () => {
    const all = ['core', 'env', 'dom', 'if', 'list'].map((m) => `${rt}/${m}.ts`);
    const n = await gz(all[0]!, all.slice(1), undefined, false, true) - await gz(all[0]!, all.slice(1));
    const own = await gz(`${rt}/props.ts`, all, undefined, false, true) - await gz(all[0]!, all.slice(1), undefined, false, true);
    console.log(`props hooks' calls: +${n} B, props.ts: +${own} B gzip -9 (pages with components only)`);
    expect(n).toBeGreaterThan(0);
  }, 60_000);

  // phase 5 (KEEP): what the adoption of a kept element's rows and branches after a swap adds to a page of a swap list
  // whose kept element binds (core, dom, if, list; compiled out of the others, so the budgets above measure without it).
  // Reported, not a gate.
  test('a kept element\'s rows and branches adopted after a swap: reported', async () => {
    const all = ['core', 'env', 'dom', 'if', 'list'].map((m) => `${rt}/${m}.ts`);
    const n = await gz(all[0]!, all.slice(1), undefined, false, false, true) - await gz(all[0]!, all.slice(1));
    console.log(`kept rows and branches adopted: +${n} B gzip -9 (pages whose kept element binds only)`);
    expect(n).toBeGreaterThan(0);
    // (a ceiling against a runaway: 158 B at phase 5)
    expect(n).toBeLessThanOrEqual(200);
  }, 60_000);

  // task 1.3: what a page adds for keyed lists (generic rows painted then wired after the paint, `$.$m`) over the
  // core, env and dom.ts every page with a list has (830 B at task 1.3). Task 1.21 added row code (`ListDef.r`) and
  // the rows' watcher that wires a painted row only when a mark reaches it: 1,129 B. The gate was 0.9 KB and is NOT
  // met (the coordinator decides); this bound only stops growth past what 1.21 measured. Task 1.10 (+31 B, 1,137 →
  // 1,168): a simple row's handler marks (`RowCode` `h`), a painted generic row wired by the event that reaches it (`ROW`).
  // Rows fix (+156 B, 1,168 → 1,324; user approved ~150-250 B for the LIS/rows fix): minimal moves (`lis`), row code's
  // handler marks at the first event (events.ts `RH`), no value nodes kept per row. Phase 2: a run calls focus.ts's
  // hook (`fo`: the focus in a row that goes), within the budget after list.ts was made smaller (1,316)
  test('list.ts over dom ≤ 1.325 KB (gate 0.9 KB not met)', async () => {
    const shared = [`${rt}/dom.ts`, `${rt}/core.ts`, `${rt}/env.ts`];
    const n = await gz(`${rt}/list.ts`, shared) - await gz(shared[0]!, shared.slice(1));
    console.log(`list.ts: +${n} B gzip -9`);
    expect(n).toBeLessThanOrEqual(1325);
  }, 60_000);

  // task 1.14: what api.ts adds, every export kept, over the modules it imports (the page has them, or most of them);
  // no budget of its own (coordinator: record it, keep it small and tree-shakeable; an app keeps only what it imports,
  // RealWorld's configure + instance: test/next/api-types.test.ts). The ceiling only catches a runaway.
  test("api.ts: recorded over core, env, dom, req, res and stored", async () => {
    const shared = [`${rt}/core.ts`, `${rt}/env.ts`, `${rt}/dom.ts`, `${rt}/req.ts`, `${rt}/res.ts`, `${rt}/stored.ts`];
    const base = await gz(shared[0]!, shared.slice(1));
    const all = await gz(`${rt}/api.ts`, shared) - base;
    const token = await gz(`${rt}/req-token.ts`, [`${rt}/req.ts`]) - await gz(`${rt}/req.ts`);
    console.log(`api.ts: +${all} B gzip -9 (every export); req-token.ts now +${token} B over req.ts`);
    expect(all).toBeLessThanOrEqual(2000);
  }, 60_000);

  // task 1.6: what a page adds for `$url` (url.ts) over the core and env, and for a pager (res-pager.ts: `pager` or
  // `append`, a page imports the one its list uses) over res.ts and what it has anyway. The budgets were 0.6 / 0.5 KB;
  // with main's behaviour kept (patterns, array parameters, order kept, push / replace, Back; `model`, failures,
  // clamping, refused targets) url.ts is ~695 B and `pager` ~608 B: the coordinator accepted 0.7 / 0.62 KB. Task 1.12
  // moved `$url`'s writes (url-write.ts) and `page()` (res-page.ts) to the rest module: these are the first render's parts
  test('url.ts ≤ 0.7 KB; res-pager.ts ≤ 0.62 KB over res.ts', async () => {
    const shared = [`${rt}/core.ts`, `${rt}/env.ts`, `${rt}/req.ts`];
    const core = await gz(`${rt}/core.ts`, [`${rt}/env.ts`]);
    const url = await gz(`${rt}/url.ts`, [`${rt}/core.ts`, `${rt}/env.ts`]) - core;
    const res = await gz(`${rt}/res.ts`, shared);
    const one = (name: string) => gz(`${rt}/res-pager.ts`, [`${rt}/res.ts`, ...shared], [name]);
    const pager = await one('pager') - res, append = await one('append') - res, both = await gz(`${rt}/res-pager.ts`, [`${rt}/res.ts`, ...shared]) - res;
    console.log(`url.ts: +${url} B, res-pager.ts: pager +${pager} B, append +${append} B, both +${both} B gzip -9`);
    expect(url).toBeLessThanOrEqual(700);
    expect(pager).toBeLessThanOrEqual(620);
    expect(append).toBeLessThanOrEqual(500);
  }, 60_000);

  // task 1.8: what a page with a `<sn-resource call>` adds for it (res-call.ts) over res.ts and what it has anyway
  test('res-call.ts ≤ 250 B over res.ts', async () => {
    const shared = [`${rt}/core.ts`, `${rt}/env.ts`, `${rt}/req.ts`, `${rt}/res.ts`];
    const base = await gz(shared[0]!, shared.slice(1));
    const call = await gz(`${rt}/res-call.ts`, shared) - base;
    console.log(`res-call.ts: +${call} B gzip -9`);
    expect(call).toBeLessThanOrEqual(250);
  }, 60_000);

  // task 1.10: what a page adds for events, handlers, actions and models, each over what it imports (the page has it
  // anyway). No budgets of their own in §6: recorded, the ceilings only catch a runaway. events.ts is the first render's
  // part (root listeners, element marks); the rest is code the split (task 1.12) moves into the rest module
  test('events.ts, handlers.ts (and its `keys`), act.ts, model.ts, form.ts, fields.ts, items.ts, typing.ts: recorded', async () => {
    const shared = [`${rt}/core.ts`, `${rt}/env.ts`, `${rt}/dom.ts`, `${rt}/list.ts`, `${rt}/url.ts`];
    const base = await gz(shared[0]!, shared.slice(1));
    const over = async (f: string, also: string[] = [], only?: string[]) => await gz(`${rt}/${f}`, [...also.map((x) => `${rt}/${x}`), ...shared], only) - (also.length ? await gz(`${rt}/${also[0]}`, [...also.slice(1).map((x) => `${rt}/${x}`), ...shared]) : base);
    const api = ['api.ts', 'req.ts', 'res.ts', 'stored.ts'];
    const n = {
      events: await over('events.ts'),
      // (the key filter, `keys`, only on pages with `data-sn-on-keydown-<key>`)
      handlers: await over('handlers.ts', [], ['handlers', 'exec', 'as', 'debounce', 'B']),
      keys: await over('handlers.ts') - await over('handlers.ts', [], ['handlers', 'exec', 'as', 'debounce', 'B']),
      model: await over('model.ts'),
      // (`act`: an action page's; `opt` and what it pulls in, an optimistic page's, are task 1.11's below; a resource's
      // `then` is exec.ts's since lever 3, below)
      act: await over('act.ts', ['handlers.ts', ...api], ['act']),
      form: await over('form.ts'),
      fields: await over('fields.ts', ['scope.ts', ...api]),
      items: await over('items.ts'),
      typing: await over('typing.ts', ['handlers.ts', 'res.ts', 'req.ts']),
    };
    console.log(`task 1.10: ${Object.entries(n).map(([k, v]) => `${k} +${v} B`).join(', ')} gzip -9`);
    expect(n.events).toBeLessThanOrEqual(200);
    for (const v of Object.values(n)) expect(v).toBeLessThanOrEqual(1500);
  }, 120_000);

  // task 1.18: what a page adds for component scripts (components.ts), lazy loads and waiting lets (lazy.ts, over api.ts,
  // which it reports a failed load through and which every built page has) and server results (computed.ts, over
  // lazy.ts). No budgets of their own (only the pages that use them import them); the ceilings catch a runaway.
  test('components.ts, lazy.ts, computed.ts: recorded', async () => {
    const shared = [`${rt}/core.ts`, `${rt}/env.ts`, `${rt}/scope.ts`];
    const base = await gz(shared[0]!, shared.slice(1));
    const comp = await gz(`${rt}/components.ts`, shared) - base;
    const withApi = [...shared, `${rt}/dom.ts`, `${rt}/req.ts`, `${rt}/res.ts`, `${rt}/stored.ts`, `${rt}/api.ts`, `${rt}/fail.ts`];
    const apiBase = await gz(withApi[0]!, withApi.slice(1));
    const lz = await gz(`${rt}/lazy.ts`, withApi) - apiBase;
    const cmpd = await gz(`${rt}/computed.ts`, [`${rt}/lazy.ts`, ...withApi]) - (apiBase + lz);
    console.log(`components.ts: +${comp} B, lazy.ts: +${lz} B, computed.ts: +${cmpd} B gzip -9`);
    expect(comp).toBeLessThanOrEqual(900);
    expect(lz).toBeLessThanOrEqual(900);
    expect(cmpd).toBeLessThanOrEqual(1200);
  }, 60_000);

  // task 1.11: what a page adds for optimistic changes (res-optimistic.ts, with act.ts's `opt`), write-through
  // (res-write.ts) and persisted state (persist.ts), each over what it imports (items.ts, res.ts: a page with actions
  // and resources has them); items.ts over res.ts (its ops, `order` kept); api-writes.ts over api.ts and the modules a
  // page has (what an app whose code writes, `request()`s or `optimistic()`s adds). No budgets in §6: recorded, the
  // ceilings only catch a runaway. All of it is interaction code: task 1.12's rest module. At task 1.11: items +560,
  // res-optimistic + opt +424, res-write +629, persist +309, api-writes +483 B; items.ts over the 1.10 line grew 455 →
  // 707 B (ops, `order` kept, the hook), act.ts 781 → 831 B (`o`, `ap`, `latest` rolls back), res.ts +15 B (`sort` shared, `$meta` marked when a write changes the total),
  // api.ts +140 B every export (RealWorld's config + islands 1529 → 1664 B: the writes' dispatch through `W`).
  test('res-optimistic.ts, res-write.ts, persist.ts, items.ts, api-writes.ts: recorded', async () => {
    const shared = [`${rt}/core.ts`, `${rt}/env.ts`, `${rt}/req.ts`, `${rt}/res.ts`];
    const base = await gz(shared[0]!, shared.slice(1));
    const items = await gz(`${rt}/items.ts`, shared) - base;
    const withItems = [`${rt}/items.ts`, ...shared], over = async (f: string) => await gz(`${rt}/${f}`, withItems) - base - items;
    const act = [`${rt}/act.ts`, `${rt}/handlers.ts`, `${rt}/api.ts`, `${rt}/stored.ts`, `${rt}/dom.ts`, `${rt}/list.ts`, `${rt}/url.ts`, ...withItems];
    const opt = await gz(`${rt}/act.ts`, act.slice(1)) - await gz(`${rt}/act.ts`, act.slice(1), ['act']);
    const apiBase = [`${rt}/api.ts`, `${rt}/stored.ts`, `${rt}/dom.ts`, `${rt}/helpers.ts`, ...shared];
    const n = {
      items, 'res-optimistic + opt': opt, 'res-write': await over('res-write.ts'), persist: await gz(`${rt}/persist.ts`, [`${rt}/core.ts`, `${rt}/env.ts`]) - await gz(`${rt}/core.ts`, [`${rt}/env.ts`]),
      'api-writes': await gz(`${rt}/api-writes.ts`, [...withItems, ...apiBase.slice(0, 4)]) - await gz(`${rt}/items.ts`, [...apiBase.slice(0, 4), ...shared]),
    };
    console.log(`task 1.11: ${Object.entries(n).map(([k, v]) => `${k} +${v} B`).join(', ')} gzip -9`);
    for (const v of Object.values(n)) expect(v).toBeLessThanOrEqual(1200);
  }, 120_000);

  // task 1.12: the split. split.ts is what a split page's first render adds (the queue, the settle check, the rest
  // script); fail.ts, url-write.ts, res-page.ts and res-cache-write.ts are what moved to the rest module (over what
  // the first render has). `hold`: what a page whose same-page links are the rest module's adds over that (split.ts
  // `hold`, `links`). Recorded; the ceilings catch a runaway.
  test('split.ts; fail.ts, url-write.ts, res-page.ts, res-cache-write.ts: recorded', async () => {
    const shared = [`${rt}/core.ts`, `${rt}/env.ts`, `${rt}/req.ts`, `${rt}/res.ts`];
    const base = await gz(shared[0]!, shared.slice(1));
    const over = async (f: string, also: string[] = [], only?: string[]) => await gz(`${rt}/${f}`, [...also.map((x) => `${rt}/${x}`), ...shared], only) - (also.length ? await gz(`${rt}/${also[0]}`, [...also.slice(1).map((x) => `${rt}/${x}`), ...shared]) : base);
    // (`hold`, a page with same-page links the rest module handles: over split.ts without it)
    const sp = await over('split.ts', [], ['split', 'arrive']);
    const n = {
      split: sp,
      hold: await over('split.ts') - sp,
      fail: await over('fail.ts', ['api.ts', 'stored.ts']),
      'url-write': await over('url-write.ts', ['url.ts']),
      'res-page': await over('res-page.ts', ['res-pager.ts']),
      'res-cache-write': await over('res-cache-write.ts', ['res-cache.ts']),
    };
    console.log(`task 1.12: ${Object.entries(n).map(([k, v]) => `${k} +${v} B`).join(', ')} gzip -9`);
    expect(n.split).toBeLessThanOrEqual(500);
    for (const v of Object.values(n)) expect(v).toBeLessThanOrEqual(800);
  }, 60_000);

  // size lever 3 (one run, then a ratchet: user decision 2026-12-15, the ceilings are what it reached rounded up to the
  // next 128 B): what a first render that runs a resource's `then` adds over res.ts (exec.ts: `afterOwn` without the
  // store functions, `after` with them; handlers.ts and act.ts stay in the rest module), and model.ts's `model` without
  // a <select>'s sync (`select`, only on pages with one)
  test('exec.ts afterOwn / after over res.ts; model.ts model / select: lever 3 ratchet', async () => {
    const shared = [`${rt}/core.ts`, `${rt}/env.ts`, `${rt}/req.ts`, `${rt}/res.ts`, `${rt}/url.ts`];
    const base = await gz(shared[0]!, shared.slice(1));
    const own = await gz(`${rt}/exec.ts`, shared, ['afterOwn']) - base, after = await gz(`${rt}/exec.ts`, shared, ['after']) - base;
    const core = [`${rt}/core.ts`, `${rt}/env.ts`], c = await gz(core[0]!, core.slice(1));
    const model = await gz(`${rt}/model.ts`, core, ['model']) - c, select = await gz(`${rt}/model.ts`, core, ['model', 'select']) - c;
    console.log(`lever 3: exec afterOwn +${own} B, after +${after} B; model +${model} B, model + select +${select} B gzip -9`);
    expect(own).toBeLessThanOrEqual(LEVER3.own);
    expect(after).toBeLessThanOrEqual(LEVER3.after);
    expect(model).toBeLessThanOrEqual(LEVER3.model);
    expect(select).toBeLessThanOrEqual(LEVER3.select);
  }, 60_000);
});

/** Lever 3's reached sizes rounded up to the next 128 B (the ratchet): afterOwn 114, after 541, model 173, select 381 B. */
const LEVER3 = { own: 128, after: 640, model: 256, select: 384 };
