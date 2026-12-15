// A response that issues a token (`sinter({ apis: { <name>: { token: { from } } } })`, main's `f`: operation
// `METHOD /path` → path in the JSON), imported only by pages with an action that calls such an operation (sign-in,
// sign-up, a profile update): the token there is stored, and the next request sends it. Sets req-token.ts's `T.issue`.
import { T, same, write } from './req-token.js';

T.issue = async (t, m, path, res) => {
  // `same` splits on `/`: the method and its space are one more segment, compared as they are (the config's keys are
  // distinct operations, so at most one matches)
  for (const k in t.f) if (same(k, m + ' ' + path)) {
    let x: any = await res.clone().json().catch(() => {});
    for (const n of t.f[k]!.split('.')) x = x?.[n];
    if (typeof x == 'string' && x) write(t, x);
  }
};
