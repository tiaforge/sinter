// @ts-nocheck -- the lean runtime, typed in a later pass
// Helpers the server ran (`sinter({ compute })`): a waiting let's call of one (`$.$q`) takes the page's result for
// its arguments, frozen; a miss is `$z`'s, as without a server. sinter's computed module, for the lean runtime: only
// pages with such a call load it.
import { results } from '../compute-key.js';
import { tell } from './rt.js';

/** a parsed JSON value, frozen at every depth (without recursion) */
function freeze(v) {
  const todo = [v];
  while (todo.length) {
    const x = todo.pop();
    if (x && typeof x == 'object' && !Object.isFrozen(x)) { Object.freeze(x); for (const k in x) todo.push(x[k]); }
  }
  return v;
}

export function computed($, cp) {
  // (the placeholder read last: the one a bad result is in, which dev warning 39 names by its call)
  let id = 0;
  const r = results(cp, (i) => document.querySelector(`head > script[data-sn="${(id = i)}"]`)?.textContent, () => globalThis.__snNo_dev && globalThis.__snNo_env || tell(39, [id]));
  $.$q = (i, name, a) => {
    if (!r.has(i, name)) return $.$z(i, name)(...a());
    let args;
    try { args = a(); } catch (e) { $.$z(i, name); throw e; }
    const hit = r.hit(i, name, args);
    return hit ? freeze(hit.v) : $.$z(i, name)(...args);
  };
}
