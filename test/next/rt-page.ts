// Test pages for the next back end's rt modules (dom, if, list): a tiny path table whose written node `k` reaches
// dependency node `k` and no other, a container with the page's markup, and a fake env that runs microtasks, frames
// and tasks when told to.
import type { PathTable } from '../../src/ir.js';
import { flush, mark, page, type Mount, type Page } from '../../src/next/rt/core.js';
import { setEnv } from '../../src/next/rt/env.js';

/** Nodes 0..n-1, each written node reaching its own dependency node. */
export const PS = (n = 4): PathTable => ({ p: Array(n).fill(-1), r: Array.from({ length: n }, (_, k) => [k]), x: {} });

/** A fake env: queued microtasks, frames and tasks, run on demand. */
export function fakeEnv() {
  const micro: Array<() => void> = [], frames: Array<() => void> = [], tasks: Array<() => void> = [];
  setEnv({ queueMicrotask: (fn) => void micro.push(fn), frame: (fn) => frames.push(fn), setTimeout: (fn) => tasks.push(fn), clearTimeout: () => {} });
  return {
    micro: () => { while (micro.length) micro.shift()!(); },
    frame: () => { for (const f of frames.splice(0)) f(); },
    task: () => { for (const f of tasks.splice(0)) f(); },
    /** microtasks, then frames and tasks, until nothing is left */
    all() { for (let i = 0; i < 50 && micro.length + frames.length + tasks.length; i++) { this.micro(); this.frame(); this.task(); } },
    frames, tasks,
  };
}

/**
 * Templates `T` (HTML by id) as a build's page has them, `<template id="sn-t-N">` in the document (the earlier test's
 * replaced); the page's `T` (1 for each).
 */
export function tpls(T: string[]): Page['T'] {
  for (const t of document.querySelectorAll('template[id^="sn-t-"]')) t.remove();
  return T.map((x, i) => {
    const e = document.createElement('template');
    e.id = `sn-t-${i}`;
    e.innerHTML = x;
    document.head.append(e);
    return 1 as const;
  });
}

/** Mounts `mount` on a container holding `html` (attached to the document), with templates `T`. */
export function mountOn(html: string, T: string[], mount: Mount, wire: 'now' | 'late' | 'auto' = 'now', n = 4): { pg: Page; box: HTMLElement; errs: unknown[] } {
  const box = document.createElement('div'), errs: unknown[] = [];
  box.innerHTML = html;
  document.body.append(box);
  const pg = page(PS(n), tpls(T), mount, { root: box, wire: wire == 'auto' ? undefined : wire, err: (e) => errs.push(e) });
  return { pg, box, errs };
}

/** Marks node `k` and flushes now. */
export const change = (pg: Page, ...ks: number[]): void => { for (const k of ks) mark(pg, k); flush(pg); };
