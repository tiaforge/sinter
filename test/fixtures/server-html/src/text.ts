// @ts-expect-error a package the test makes
import { count } from 'fake-words';

/** with a package loaded lazily: the server's (`compute`) */
export function words(s: string): { n: number } { return { n: count(s) }; }
