// Browser work the markup cannot do: the visitor's position
/** @import { CallContext } from '@tiaforge-ui/sinter' */
/** @import { Here } from './sinter.types' */

/**
 * Where the visitor is, from the browser: null when it is unknown or the visitor refused (not an error: the
 * page shows a default city then)
 * @param {CallContext} ctx
 * @returns {Promise<Here | null>}
 */
export function locate(ctx) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {return resolve(null);}
    ctx.signal.addEventListener('abort', () => reject(ctx.signal.reason));
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude }),
      () => resolve(null),
      { timeout: 10_000, maximumAge: 300_000 }
    );
  });
}
