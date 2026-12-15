// What sinter keeps in the browser for whoever is signed in (main's `clearStored`, src/runtime/config.ts): the
// `data-sn-persist` values (localStorage, `sn:`), the page-load cache (sessionStorage, `sn:c:`, res-cache.ts) and the
// next-page data (sessionStorage, `sn:p:`). A module of its own, with no side effects: req-token.ts calls it when a
// token comes or goes (`T.changed`), api.ts exports it to the app (`clearStored()`), neither pulls the other in.
import { session, storage } from './env.js';

/** Removes every key of `s` under `prefix` (no storage, or storage refused: nothing). */
const drop = (s: Storage | null, prefix: string) => {
  try {
    const l: string[] = [];
    for (let i = 0, k; i < s!.length; i++) if ((k = s!.key(i))?.startsWith(prefix)) l.push(k);
    for (const k of l) s!.removeItem(k);
  } catch { /* none */ }
};

/** Removes everything sinter stored for whoever is signed in; an app calls it on sign-in and sign-out (sinter does on a token come or gone). */
export const clearStored = (): void => {
  const s = session();
  drop(storage(), 'sn:');
  drop(s, 'sn:c:');
  drop(s, 'sn:p:');
};
