// What markdown-it imports from `entities`: decodeHTML, which it calls with one whole named reference, `&name;` (CommonMark
// requires the `;`); numeric references it decodes itself. The table is scripts/unpack-entities.js's;
// scripts/build-parser.mjs writes it in the place of PACKED_ENTITIES.
import { COMMON, unpack } from './unpack-entities.js';

/** the whole table once it is unpacked: a member, which sinter's build-time check takes for the memo it is */
const lazy = { table: null };

/** the character of a named reference, `&name;`; the reference itself if there is no such name */
export function decodeHTML(match) {
  const name = match.slice(1, -1);
  return (Object.hasOwn(COMMON, name) ? COMMON[name] : (lazy.table ??= unpack(PACKED_ENTITIES)).get(name)) ?? match;
}
