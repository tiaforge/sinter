// `@tiaforge-ui/sinter/runtime/lazy`: the loaders of lazy packages and lazy component scripts (docs/lazy.md), as the
// generated loader modules (lazy-build.ts) import them; src/next/rt/lazy.ts, which a build resolves the same name to.
export { lazy, later, loadError } from './next/rt/lazy.js';
