// @vitest-environment node
// Components through the Vite plugin: scoped styles go into the page's stylesheet, wrapped in
// native @scope from the component's roots to nested components and slot content; Chromium applies them.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import sinter from '../../src/vite.js';
import { engines } from '../browser.js';

const src = resolve(__dirname, '../../src');
const alias = [{ find: /^@tiaforge-ui\/sinter\/runtime$/, replacement: `${src}/runtime-entry.ts` }, { find: /^@tiaforge-ui\/sinter\/(?:runtime\/)?(.+)$/, replacement: `${src}/$1.ts` }, { find: /^@tiaforge-ui\/sinter$/, replacement: `${src}/index.ts` }];
const root = mkdtempSync(join(tmpdir(), 'sinter-components-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

beforeAll(() => {
  mkdirSync(join(root, 'src/components'), { recursive: true });
  writeFileSync(join(root, 'src/components/x-card.html'), `<template data-sn-props="{ title: string }">
  <section class="card"><h2 data-sn-text="title"></h2><p class="own">own</p><x-inner></x-inner><slot></slot></section>
  <!-- (a second instance below is a sibling: the first one's \`.card + .card\` must not reach it) -->
</template>
<style>
  @keyframes pulse { from { opacity: 0 } to { opacity: 1 } }
  .card { padding: 7px; }
  p { color: rgb(0, 0, 255); }
  .card .mine { font-weight: 900; }
  .card + .card { outline: 3px solid red; }
</style>
`);
  writeFileSync(join(root, 'src/components/x-inner.html'), '<template data-sn-props=""><div class="inner"><p class="nested">nested</p></div></template>\n');
  writeFileSync(join(root, 'src/components/x-page.html'), `<template data-sn-props=""><main><x-card data-sn-with="{ title: 'In page' }"><p class="mine">slot</p></x-card></main></template>
<style>p { text-decoration: underline; }</style>
`);
  writeFileSync(join(root, 'index.html'), `<!doctype html><html><head><title>c</title></head><body>
<div data-sn-state="{ t: 'Hello' }"><x-card data-sn-with="{ title: t }"><p class="page">from the page</p></x-card><x-card class="second" data-sn-with="{ title: 'two' }"></x-card></div>
<x-page></x-page>
</body></html>`);
});

test('a build: scoped styles in the page\'s stylesheet, roots and slot content marked, Chromium scopes them', async () => {
  const out = join(root, 'dist');
  await build({ root, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, build: { outDir: out, emptyOutDir: true, minify: false } });
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  const cssFile = readdirSync(join(out, 'assets')).find((f) => f.endsWith('.css'))!;
  expect(cssFile).toBeDefined();
  expect(html).toContain(`<link rel="stylesheet" crossorigin href="/assets/${cssFile}">`);
  const css = readFileSync(join(out, 'assets', cssFile), 'utf8');
  expect(css).toMatch(/@keyframes pulse/);
  expect(css).toContain('@scope ([data-sn-c="x-card"], [data-sn-s="x-card"]) to ([data-sn-c], [data-sn-s])');
  // a selector's first compound may be the root: a copy with the same specificity
  expect(css).toMatch(/\.card,\s*:where\(:scope\):is\(\.card\)\s*\{/);
  expect(css).not.toMatch(/@scope[^{]*\{[^}]*@keyframes/);
  expect(html).toContain('<section class="card" data-sn-c="x-card">');
  expect(html).toContain('<div class="inner" data-sn-c="x-inner">');
  // slot content: the page's, and the one x-page passes into x-card
  expect(html).toContain('<p class="page" data-sn-s="">');
  expect(html).toContain('<p class="mine" data-sn-s="x-page">');
  for (const engine of await engines()) {
  const browser = await engine.type.launch(engine.executablePath ? { executablePath: engine.executablePath } : {});
  try {
    const tab = await browser.newPage();
    await tab.setContent(html.replace(/<link rel="stylesheet"[^>]*>/, `<style>${css}</style>`).replace(/<script[\s\S]*?<\/script>/g, ''));
    const style = (sel: string) => tab.$eval(sel, (el) => { const s = getComputedStyle(el); return { color: s.color, weight: s.fontWeight, deco: s.textDecorationLine, pad: s.padding }; });
    expect((await style('.card')).pad, engine.name).toBe('7px');
    expect((await style('.own')).color).toBe('rgb(0, 0, 255)');
    // a nested component and slot content are not the card's
    expect((await style('.nested')).color).not.toBe('rgb(0, 0, 255)');
    expect((await style('.page')).color).not.toBe('rgb(0, 0, 255)');
    // slot content is its caller's: x-page's styles reach what it passes into the card, also through the card's markup
    expect((await style('.mine')).deco).toBe('underline');
    expect((await style('.mine')).weight).not.toBe('900');
    expect((await style('x-page .own, main .own')).deco).not.toBe('underline');
    // instances are isolated: a sibling instance is outside the first one's scope
    expect(await tab.$eval('.second', (el) => getComputedStyle(el).outlineStyle), engine.name).toBe('none');
  } finally {
    await browser.close();
  }
  }
}, 120_000);

test('a component with a script: its base class from its HTML, the generated types, and the built page running it', async () => {
  const app = mkdtempSync(join(tmpdir(), 'sinter-component-script-'));
  try {
    mkdirSync(join(app, 'src/components'), { recursive: true });
    writeFileSync(join(app, 'src/sinter.types.ts'), 'export interface Task { id: number; done: boolean }\n');
    writeFileSync(join(app, 'src/components/task-ring.html'), `<template data-sn-props="{ tasks: Task[] }" data-sn-emits="{ pick: 'done' | 'open' }">
  <figure data-sn-state="{ drawn: 0 }">
    <canvas data-sn-ref="canvas"></canvas>
    <figcaption data-sn-text="tasks.filter((t) => t.done).length + ' done, drawn ' + drawn"></figcaption>
  </figure>
</template>
`);
    writeFileSync(join(app, 'src/components/task-ring.ts'), `import { TaskRingComponent } from './task-ring.html';
export class TaskRing extends TaskRingComponent {
  connected() { this.draw(); this.refs.canvas.addEventListener('click', () => this.emit('pick', 'done')); }
  propsChanged() { this.draw(); }
  draw() { this.refs.canvas.width = 10 + this.props.tasks.length; this.state.drawn = this.state.drawn + 1; }
}
`);
    writeFileSync(join(app, 'index.html'), `<!doctype html><html><head><title>t</title></head><body>
<div data-sn-state="{ tasks: [{ id: 1, done: true }, { id: 2, done: false }], picked: '' }">
  <task-ring data-sn-with="{ tasks }" data-sn-on-pick="picked = $event.detail"></task-ring>
  <button data-sn-on-click="tasks = [...tasks, { id: 3, done: true }]">add</button>
  <output data-sn-text="picked"></output>
</div>
</body></html>`);
    const out = join(app, 'dist');
    await build({ root: app, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, build: { outDir: out, emptyOutDir: true, minify: false } });
    // the types: written with the build, and the script checks against them
    const dts = readFileSync(join(app, 'src/sinter.components.d.ts'), 'utf8');
    expect(dts).toContain("declare module '*/task-ring.html' {");
    expect(dts).toContain("type Task = import('./sinter.types').Task;");
    expect(dts).toContain('export class TaskRingComponent extends Base<{ tasks: Task[] }, { pick: \'done\' | \'open\' }, { canvas: HTMLElementTagNameMap["canvas"] }, { drawn: number }> {}');
    const { findTsc } = await import('../../src/check/index.js');
    const { spawnSync } = await import('node:child_process');
    const tsconfig = (files: string[]) => JSON.stringify({ compilerOptions: { strict: true, noEmit: true, target: 'es2022', module: 'esnext', moduleResolution: 'bundler', lib: ['es2023', 'dom', 'dom.iterable'], allowImportingTsExtensions: true, skipLibCheck: true,
      paths: { '@tiaforge-ui/sinter/runtime/components': [join(src, 'components.ts')] } }, files });
    writeFileSync(join(app, 'tsconfig.json'), tsconfig(['src/sinter.components.d.ts', 'src/components/task-ring.ts']));
    const tsc = (path = app) => spawnSync(process.execPath, [findTsc(process.cwd()), '-p', path], { encoding: 'utf8' }).stdout;
    expect(tsc()).toBe('');
    writeFileSync(join(app, 'src/components/task-ring.ts'), readFileSync(join(app, 'src/components/task-ring.ts'), 'utf8').replace("this.emit('pick', 'done')", "this.emit('pik', 'done')"));
    expect(tsc()).toMatch(/Argument of type '"pik"' is not assignable/);
    const { preview } = await import('vite');
    const server = await preview({ root: app, logLevel: 'silent', preview: { port: 0 }, build: { outDir: out } });
    for (const engine of await engines()) {
    const browser = await engine.type.launch(engine.executablePath ? { executablePath: engine.executablePath } : {});
    try {
      const tab = await browser.newPage();
      await tab.goto(server.resolvedUrls!.local[0]!);
      await tab.waitForFunction(() => document.querySelector('figcaption')?.textContent === '1 done, drawn 1');
      expect(await tab.$eval('canvas', (c) => (c as HTMLCanvasElement).width)).toBe(12);
      await tab.click('button');
      await tab.waitForFunction(() => document.querySelector('figcaption')?.textContent === '2 done, drawn 2');
      expect(await tab.$eval('canvas', (c) => (c as HTMLCanvasElement).width)).toBe(13);
      await tab.click('canvas');
      await tab.waitForFunction(() => document.querySelector('output')?.textContent === 'done');
    } finally {
      await browser.close();
    }
    }
    await new Promise((r) => server.httpServer.close(r));
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
}, 120_000);

test('a component in a folder of its own: its HTML, script, styles and modules together, beside a component that is one file', async () => {
  const app = mkdtempSync(join(tmpdir(), 'sinter-component-folder-'));
  try {
    mkdirSync(join(app, 'src/components/task-ring'), { recursive: true });
    writeFileSync(join(app, 'src/components/task-ring/task-ring.html'), `<template data-sn-props="{ done: number; open: number }" data-sn-emits="{ pick: 'done' | 'open' }">
  <figure class="ring" data-sn-state="{ share: '' }">
    <canvas data-sn-ref="canvas"></canvas>
    <figcaption data-sn-text="done + ' of ' + (done + open) + ', ' + share"></figcaption>
    <ring-legend></ring-legend>
  </figure>
</template>
`);
    // its styles in a file of their own, beside it
    writeFileSync(join(app, 'src/components/task-ring/task-ring.css'), '.ring { margin: 3px; }\n');
    // a module of the component's own, imported by its script: bundled with it
    writeFileSync(join(app, 'src/components/task-ring/ring-math.ts'), 'export const share = (done: number, open: number) => `${Math.round((100 * done) / (done + open))}%`;\n');
    writeFileSync(join(app, 'src/components/task-ring/task-ring.ts'), `import { TaskRingComponent } from './task-ring.html';
import { share } from './ring-math.js';
export class TaskRing extends TaskRingComponent {
  connected() { this.draw(); this.refs.canvas.addEventListener('click', () => this.emit('pick', 'done')); }
  propsChanged() { this.draw(); }
  draw() { this.state.share = share(this.props.done, this.props.open); }
}
`);
    // a component that is one file, used from inside the folder's
    writeFileSync(join(app, 'src/components/ring-legend.html'), '<template><p class="legend">legend</p></template>\n');
    writeFileSync(join(app, 'index.html'), `<!doctype html><html><head><title>t</title></head><body>
<div data-sn-state="{ done: 1, open: 3, picked: '' }">
  <task-ring data-sn-with="{ done, open }" data-sn-on-pick="picked = $event.detail"></task-ring>
  <button data-sn-on-click="done = done + 1">add</button>
  <output data-sn-text="picked"></output>
</div>
</body></html>`);
    const out = join(app, 'dist');
    await build({ root: app, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, build: { outDir: out, emptyOutDir: true, minify: false } });
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    expect(html).toMatch(/<figure class="ring"[^>]* data-sn-c="task-ring">/);
    expect(html).toContain('<p class="legend"');
    const css = readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.css')).map((f) => readFileSync(join(out, 'assets', f), 'utf8')).join('\n');
    expect(css).toContain('@scope ([data-sn-c="task-ring"]');
    expect(css).toMatch(/\.ring[^{]*\{\s*margin:\s*3px/);
    // the types: the component's base, under its file in the folder
    const dts = readFileSync(join(app, 'src/sinter.components.d.ts'), 'utf8');
    expect(dts).toContain("declare module '*/task-ring.html' {");
    expect(dts).toContain('the base of `src/components/task-ring/task-ring.ts`');
    expect(dts).toContain('type ComponentName = "ring-legend" | "task-ring";');
    const { findTsc } = await import('../../src/check/index.js');
    const { spawnSync } = await import('node:child_process');
    writeFileSync(join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true, noEmit: true, target: 'es2022', module: 'esnext', moduleResolution: 'bundler', lib: ['es2023', 'dom', 'dom.iterable'], skipLibCheck: true,
      paths: { '@tiaforge-ui/sinter/runtime/components': [join(src, 'components.ts')] } }, files: ['src/sinter.components.d.ts', 'src/components/task-ring/task-ring.ts'] }));
    expect(spawnSync(process.execPath, [findTsc(process.cwd()), '-p', app], { encoding: 'utf8' }).stdout).toBe('');
    const { preview } = await import('vite');
    const server = await preview({ root: app, logLevel: 'silent', preview: { port: 0 }, build: { outDir: out } });
    const [engine] = await engines();
    const browser = await engine!.type.launch(engine!.executablePath ? { executablePath: engine!.executablePath } : {});
    try {
      const tab = await browser.newPage();
      await tab.goto(server.resolvedUrls!.local[0]!);
      await tab.waitForFunction(() => document.querySelector('figcaption')?.textContent === '1 of 4, 25%');
      await tab.click('button');
      await tab.waitForFunction(() => document.querySelector('figcaption')?.textContent === '2 of 5, 40%');
      await tab.click('canvas');
      await tab.waitForFunction(() => document.querySelector('output')?.textContent === 'done');
    } finally {
      await browser.close();
      await new Promise((r) => server.httpServer.close(r));
    }
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
}, 120_000);

test('SN349: a component in both places, and HTML in a folder where no component can be, fail the build', async () => {
  const app = mkdtempSync(join(tmpdir(), 'sinter-component-place-'));
  try {
    mkdirSync(join(app, 'src/components/x-card'), { recursive: true });
    mkdirSync(join(app, 'src/components/forms'), { recursive: true });
    mkdirSync(join(app, 'src/components/shared'), { recursive: true });
    writeFileSync(join(app, 'src/components/x-card.html'), '<template><p>flat</p></template>\n');
    writeFileSync(join(app, 'src/components/x-card/x-card.html'), '<template><p>folder</p></template>\n');
    writeFileSync(join(app, 'src/components/x-card/x-part.html'), '<template><p>part</p></template>\n');
    writeFileSync(join(app, 'src/components/forms/text-input.html'), '<template><input></template>\n');
    // a folder of modules only is fine
    writeFileSync(join(app, 'src/components/shared/util.ts'), 'export const x = 1;\n');
    writeFileSync(join(app, 'index.html'), '<!doctype html><html><head><title>t</title></head><body><x-card></x-card></body></html>');
    const err = await build({ root: app, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, build: { outDir: join(app, 'dist'), emptyOutDir: true } }).then(() => null, (e: Error) => e);
    expect(err?.message).toContain('SN349');
    expect(err?.message).toContain('`<x-card>` is both `x-card.html` and `x-card/x-card.html`');
    expect(err?.message).toContain('`x-card/x-part.html` is not a component: in a component\'s folder, only `x-card.html` is its HTML');
    expect(err?.message).toContain('`forms/text-input.html` is not a component: a component in a folder of its own is `<name>/<name>.html`, and folders do not group components');
    expect(err?.message).not.toContain('util.ts');
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
}, 60_000);

test('a single-file component: its top-level `<script lang="ts">` is its script, bundled with its imports and run per instance; the dev server serves it with a map to the file', async () => {
  const app = mkdtempSync(join(tmpdir(), 'sinter-component-sfc-'));
  try {
    mkdirSync(join(app, 'src/components/task-ring'), { recursive: true });
    writeFileSync(join(app, 'src/components/task-ring/ring-math.ts'), 'export const share = (done: number, open: number): string => `${Math.round((100 * done) / (done + open))}%`;\n');
    writeFileSync(join(app, 'src/components/task-ring/task-ring.html'), `<template data-sn-props="{ done: number; open: number }" data-sn-emits="{ pick: 'done' | 'open' }">
  <figure class="ring" data-sn-state="{ share: '' }">
    <canvas data-sn-ref="canvas"></canvas>
    <figcaption data-sn-text="done + ' of ' + (done + open) + ', ' + share"></figcaption>
  </figure>
</template>

<script lang="ts">
  import { TaskRingComponent } from './task-ring.html';
  import { share } from './ring-math.js';

  export class TaskRing extends TaskRingComponent {
    connected() { this.draw(); this.refs.canvas.addEventListener('click', () => this.emit('pick', 'done')); }
    propsChanged() { this.draw(); }
    draw(): void { this.state.share = share(this.props.done, this.props.open); }
  }
</script>

<style>.ring { margin: 3px; }</style>
`);
    writeFileSync(join(app, 'index.html'), `<!doctype html><html><head><title>t</title></head><body>
<div data-sn-state="{ done: 1, open: 3, picked: '' }">
  <task-ring data-sn-with="{ done, open }" data-sn-on-pick="picked = $event.detail"></task-ring>
  <button data-sn-on-click="done = done + 1">add</button>
  <output data-sn-text="picked"></output>
</div>
</body></html>`);
    const out = join(app, 'dist');
    await build({ root: app, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, build: { outDir: out, emptyOutDir: true, minify: false } });
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    expect(html).toMatch(/<figure class="ring"[^>]*>/);
    expect(html).not.toContain('<script lang');
    const js = readdirSync(join(out, 'assets')).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(out, 'assets', f), 'utf8')).join('\n');
    // (minified)
    expect(js).toMatch(/Math\.round\(100 ?\* ?\w+ ?\/ ?\(\w+ ?\+ ?\w+\)\)/);
    // the generated types: its base, for the script in the file
    const dts = readFileSync(join(app, 'src/sinter.components.d.ts'), 'utf8');
    expect(dts).toContain('export class TaskRingComponent extends Base<{ done: number; open: number }');
    const { preview } = await import('vite');
    const server = await preview({ root: app, logLevel: 'silent', preview: { port: 0 }, build: { outDir: out } });
    const [engine] = await engines();
    const browser = await engine!.type.launch(engine!.executablePath ? { executablePath: engine!.executablePath } : {});
    try {
      const tab = await browser.newPage();
      await tab.goto(server.resolvedUrls!.local[0]!);
      await tab.waitForFunction(() => document.querySelector('figcaption')?.textContent === '1 of 4, 25%');
      await tab.click('button');
      await tab.waitForFunction(() => document.querySelector('figcaption')?.textContent === '2 of 5, 40%');
      await tab.click('canvas');
      await tab.waitForFunction(() => document.querySelector('output')?.textContent === 'done');
    } finally {
      await browser.close();
      await new Promise((r) => server.httpServer.close(r));
    }
    // dev: the module is served at its path beside the file, with its code at the file's lines and a map to the file
    const { createServer } = await import('vite');
    const dev = await createServer({ root: app, logLevel: 'silent', plugins: [sinter()], resolve: { alias }, server: { middlewareMode: true, hmr: false, ws: false } });
    try {
      const r = await dev.transformRequest('/src/components/task-ring/task-ring.html.script.ts');
      expect(r).toBeTruthy();
      expect(r!.code).toContain('ring-math');
      const map = r!.map as { sources: string[] } | null;
      expect(map?.sources.some((s) => s.endsWith('task-ring.html'))).toBe(true);
    } finally {
      await dev.close();
    }
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
}, 120_000);
