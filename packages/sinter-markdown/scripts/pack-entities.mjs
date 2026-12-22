// Writes the list that scripts/unpack-entities.js unpacks to character-entities: a short list of names from which its
// rules make them all (found greedily), and nothing else. Throws if the table comes out different by one entry.
import { derive, unpack } from './unpack-entities.js';

const OPS = ['<', '=', '>', '?'], MAX_OPS = 4;
/** about how many bits a name takes in the file, and one of OPS */
const bits = (name) => 6 + 4 * name.length, OP_BITS = 5;

export function packEntities(entities) {
  const names = Object.keys(entities);
  // what the rules make without the list
  const missing = new Set(names);
  for (const [n, v] of unpack('')) if (entities[n] === v) missing.delete(n);
  for (const [n, v] of Object.entries(entities)) {
    const lower = v.toLowerCase();
    if (lower !== v && v < '\u0500' && entities[n.toLowerCase()] === lower) missing.delete(n.toLowerCase());
  }

  // every name with every row of ops that makes names only
  const ways = [];
  for (const name of names) {
    if (/[\uD800-\uDFFF]/.test(entities[name])) continue;   // the counted letters: the list is of one UTF-16 unit each
    const extend = (found, ops) => {
      ways.push({ name, ops, names: found });
      if (ops.length === MAX_OPS) return;
      for (const op of OPS) {
        const made = [];
        let wrong = false;
        for (const n of found) {
          const [m, v] = derive(op, [n, entities[n]]);
          if (found.includes(m)) continue;
          if (entities[m] !== v) { wrong = true; break; }
          made.push(m);
        }
        if (!wrong && made.length) extend([...found, ...made], ops + op);
      }
    };
    extend([name], '');
  }

  // the way that makes the most of what is missing for its bits, until nothing is
  const worth = ({ name, ops, names: made }) => {
    let sum = 0;
    for (const n of made) if (missing.has(n)) sum += bits(n);
    return sum / (bits(name) + OP_BITS * ops.length);
  };
  let left = ways.map((way) => ({ way, worth: worth(way) })).sort((a, b) => b.worth - a.worth);
  const chosen = [];
  while (missing.size) {
    let best = null;
    // what a way is worth only falls: past one that was worth less than the best is now, none is better
    for (const w of left) {
      if (best && w.worth <= best.worth) break;
      w.worth = worth(w.way);
      if (w.worth > 0 && (!best || w.worth > best.worth)) best = w;
    }
    chosen.push(best.way);
    for (const n of best.way.names) missing.delete(n);
    left = left.filter((w) => w !== best && w.worth > 0).sort((a, b) => b.worth - a.worth);
  }

  // sorted by value, the names of one value by length, the longest first
  let code = 0, last = '', packed = '';
  for (const { name, ops } of chosen.sort((a, b) => cmp(entities[a.name], entities[b.name]) || b.name.length - a.name.length || cmp(a.name, b.name))) {
    const value = entities[name], first = value.charCodeAt(0);
    let step = first - code;
    if (value === last) packed += ' ';
    else if (step > 11 && first > 126 && !/\p{M}/u.test(value[0])) packed += value[0];
    else { for (; step > 11; step -= 11) packed += '+'; if (step || value.length === 1) packed += String.fromCharCode(32 + step); }
    if (value !== last) packed += value.slice(1);
    else if (value.length > 1) packed = packed.slice(0, -1) + value.slice(1);
    packed += name + ops;
    code = first;
    last = value;
  }

  const table = unpack(packed);
  for (const [n, v] of table) if (entities[n] !== v) throw new Error(`entities: ${n} unpacks to ${v}, not ${entities[n]}`);
  if (table.size !== names.length) throw new Error(`entities: ${names.filter((n) => !table.has(n)).join(' ')} missing`);
  return packed;
}
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
