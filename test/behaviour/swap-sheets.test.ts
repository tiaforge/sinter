// @vitest-environment jsdom
// The next page's stylesheets with the CSSOM (docs/proposals/swap-navigation.md §4): loaded before the commit but
// disabled, given their own media through the CSSOM, enabled by it. The attribute keeps `not all`: changing it
// reloads the sheet in WebKit and Firefox, and WebKit styles the page without it until that load is done.
import { expect, test } from 'vitest';
import { heads } from '../../src/swap-run.js';
import type { SwapState } from '../../src/swap.js';

const parse = (head: string) => new DOMParser().parseFromString(`<!doctype html><html><head>${head}</head><body></body></html>`, 'text/html');

test('the next page\'s stylesheets: disabled with their own media until the commit enables them; undone, they go', () => {
  const was = document.head.innerHTML;
  try {
    document.head.innerHTML = '<style>p { color: red }</style>';
    const s = { sheets: new Set(document.head.querySelectorAll('style')) } as unknown as SwapState;
    const h = heads(s, parse('<style>p { color: red }</style><style>b { color: blue }</style><style media="print">i { color: blue }</style>'), new URL(location.href))!;
    // what applies: a sheet's own media, unless it is disabled
    const applied = () => [...document.head.querySelectorAll('style')].map((x) => x.sheet!.disabled ? 'disabled' : x.sheet!.media.mediaText);
    const attrs = () => [...document.head.querySelectorAll('style')].map((x) => x.getAttribute('media'));
    // the shared one stays as it is; the new ones are there, applying nothing
    expect(applied()).toEqual(['', 'disabled', 'disabled']);
    const sheets = [...document.head.querySelectorAll('style')].map((x) => x.sheet);
    h.done();
    // enabled at once, the same sheets (no reload), their attributes left alone
    expect(applied()).toEqual(['', '', 'print']);
    expect([...document.head.querySelectorAll('style')].map((x) => x.sheet)).toEqual(sheets);
    expect(attrs()).toEqual([null, 'not all', 'not all']);
    const again = heads({ sheets: new Set(document.head.querySelectorAll('style')) } as unknown as SwapState, parse('<style>i { color: green }</style>'), new URL(location.href))!;
    expect(document.head.querySelectorAll('style')).toHaveLength(4);
    again.undo();
    expect(document.head.querySelectorAll('style')).toHaveLength(3);
  } finally { document.head.innerHTML = was; }
});
