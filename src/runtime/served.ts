// What a server wrote into the page (`sinter({ embed: { html } })`, experimental, docs/server.md#finished-html-for-chosen-pages),
// for the page module to take over instead of drawing it again: an anchor's rows or branch as the early script would have left
// them on it, read off the comments the server puts between them (src/server-template.ts).
import { endOf, isStart } from './app.js';

type Taken = { end: Comment };
const comment = (n: Node | null) => (n?.nodeType == 8 ? (n as Comment).data : null);

/** The rows between an anchor's comments, each by its first and last node; undefined where there is nothing. */
export function servedRows(start: Node): (Taken & { rows: Node[][] }) | undefined {
  const end = endOf(start);
  let n = start.nextSibling, first = n;
  if (!end || n == end) return;
  const rows: Node[][] = [];
  while (n && n != end) {
    // (a list in a row is a node of it)
    const next: ChildNode | null = (isStart(n) ? endOf(n) ?? n : n).nextSibling;
    if (comment(n) == ',') { rows.push([first!, n.previousSibling!]); first = next; n.remove(); }
    n = next;
  }
  rows.push([first!, end.previousSibling!]);
  return { rows, end };
}

/** The branch between an anchor's comments: its number is written where it is not the first. */
export function servedBranch(start: Node): (Taken & { br: number; nodes: Node[] }) | undefined {
  const end = endOf(start), n = start.nextSibling, br = +(/^\d+$/.exec(comment(n) ?? '') ?? 1);
  if (br > 1) n!.remove();
  if (end && start.nextSibling != end) return { br, nodes: [start.nextSibling!, end.previousSibling!], end };
}
