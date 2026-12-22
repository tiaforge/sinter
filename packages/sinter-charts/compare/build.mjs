// Builds the two apps: the same pages with sinter-charts and with Chart.js.
import { mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'vite';
import sinter from '@tiaforge-ui/sinter/vite';

const HERE = import.meta.dirname;
const pages = ['static', 'remote', 'live'];
for (const app of ['sinter', 'chartjs']) {
  const root = join(HERE, app);
  const scope = join(root, 'node_modules/@tiaforge-ui');
  rmSync(join(root, 'node_modules'), { recursive: true, force: true });
  mkdirSync(scope, { recursive: true });
  symlinkSync(join(HERE, '..'), join(scope, 'sinter-charts'), 'dir');
  symlinkSync(join(HERE, '../node_modules/@tiaforge-ui/sinter'), join(scope, 'sinter'), 'dir');
  await build({
    root, configFile: false, logLevel: 'warn',
    plugins: [sinter({ embed: true, typecheck: true, libraries: app === 'sinter' ? ['@tiaforge-ui/sinter-charts'] : [] })],
    build: { rollupOptions: { input: pages.map((p) => join(root, p + '.html')) }, outDir: join(root, 'dist'), emptyOutDir: true },
  });
}
