// `data-sn-state` scopes (docs/proposals/next-backend.md §1.1 `scope.ts`). Added with the generator (task 1.7): the
// generated code wraps the code of the nodes inside a state element in `state(el, sid, init, body)`. Persisted state
// (`data-sn-persist`) is persist.ts's (task 1.11: `kept`, the init's wrapper, and `save`); lets are compiled into the expressions that read them.
import { C, under } from './core.js';

/** where an element keeps its state object: the paint pass makes it, the wire pass finds the same one */
const S = Symbol();

/**
 * State scope `$s<sid>` of element `el`: runs `body` with the current scope's child that adds it. The state object is
 * made by `init` (main's `NodeDef.state`, in the current scope) the first time and kept on the element, so the mount's
 * second pass, and a branch or row made again on the same nodes, binds to the same object.
 */
export function state(el: Node, sid: number, init: ($: any) => object, body: () => void): void {
  const { p, s, o } = C;
  const e = el as Node & { [S]?: object; snd?: number };
  if (!e[S]) try { e[S] = init(s); } catch (x) { p.err?.(x); e[S] = {}; }
  e.snd = sid;
  under(p, Object.assign(Object.create(s), { ['$s' + sid]: e[S] }), o, body);
}

/** The state object `el` holds (`data-sn-state`), if the page made one: render()'s `state(el)` and the dev module read it. */
export const stateOf = (el: Node): object | undefined => (el as Node & { [S]?: object })[S];

/** The sid of the state `el` holds (`$s<sid>`): fields.ts marks `$s<sid>.$error` of a form's state. */
export const sidOf = (el: Node): number | undefined => (el as Node & { snd?: number }).snd;
