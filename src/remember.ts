// Remembered `$url` parameters (`<html data-sn-remember="folder">`): the page module's part. It keeps the parameters in
// the page's cookie as they change, and forgets them when what they name is gone: a resource that reads one of them is
// refused (a 404 for a deleted account) while the page shows what it remembered, not what the visitor asked for. The
// page then goes on as its plain URL shows it. The URL gets them back in the head (runtime/remember.ts).
import type { App, Feature, ResourceLoader } from './runtime/app.js';
import { REMEMBERED, REMEMBER_MAX } from './runtime/remember.js';
export { remember } from './runtime/remember.js';

/** a year, in seconds */
const YEAR = 31536000;
/** the server refuses the request as it is: not a sign-in that ran out (401), nor one to send again later */
const refused = (status?: number) => status! >= 400 && status! < 500 && ![401, 408, 425, 429].includes(status!);

const feature: Feature = {
  name: 'remember',
  install(app: App) {
    const [cookie, names, reads] = app.ir.rm!, $url = app.page.$url, g = globalThis as any;
    let given: string | undefined = g[REMEMBERED], last = '', mounted = false;
    delete g[REMEMBERED];
    const query = () => {
      const q = new URLSearchParams();
      for (const n of names.split(' ')) for (const v of [$url[n] ?? []].flat()) q.append(n, v);
      return '' + q;
    };
    // (none: the cookie goes, as for a view too long to keep)
    const save = () => {
      const v = last.length > REMEMBER_MAX ? '' : last;
      document.cookie = `${cookie}=${v}; Path=/; Max-Age=${v ? YEAR : 0}; SameSite=Lax`;
    };
    app.afterFlush.push(() => {
      if (!mounted) {
        mounted = true;
        if (given) for (const r of reads) {
          const l = app.resource(r).loader as ResourceLoader;
          l.settled.push((ok) => {
            if (ok || !given || query() != given || !refused((l.res.meta.error as { status?: number } | null)?.status)) return;
            given = undefined;
            // (the page loads what its plain URL shows: that error is not its state)
            l.res.meta.error = null;
            for (const n of names.split(' ')) if (n in $url) app.ext.location!.set(n, null, 1);
          });
        }
      }
      // a URL that never had one of them leaves what is kept as it is (a link to one message)
      const q = query();
      if (q == last) return;
      last = q;
      // (a prerendered page that is never shown was not visited)
      app.shown(save);
    });
  },
};
export default feature;
