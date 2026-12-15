// Components with a script (docs/components.md): the base class of a component's script. sinter creates the script's
// object once per instance, on the instance's root, when the root is created or adopted, and ends it when the root
// leaves the page (the runtime's half: src/lean/rt.ts, which a build resolves `@tiaforge-ui/sinter/runtime/components`
// to). The markup is rendered by sinter; the script does browser work and writes state.

/**
 * The base of a component's script. A component's script extends the class generated from its HTML
 * (`import { TaskRingComponent } from './task-ring.html'`), which extends this one with its types.
 * `this` is not an element: it is an object sinter creates per instance.
 */
export class Component<P = Record<string, unknown>, E = Record<string, unknown>, R = Record<string, Element | undefined>, S = Record<string, unknown>> {
  /** the props, live: read them when needed (`propsChanged()` runs when one changed) */
  declare readonly props: Readonly<P>;
  /** the component's `data-sn-state`: assigning a field renders that field, as a handler does */
  declare readonly state: S;
  /** elements of the component's markup with `data-sn-ref="name"`; one inside a template that is not rendered is undefined */
  declare readonly refs: Readonly<R>;
  /** the instance's root element */
  declare readonly root: HTMLElement;
  /** dispatches a declared event (`data-sn-emits`) from the root: bubbling and cancelable, as `emit()` in markup */
  emit<K extends keyof E & string>(name: K, ...detail: undefined extends E[K] ? [E[K]?] : [E[K]]): boolean {
    return this.root.dispatchEvent(new CustomEvent(name, { detail: detail[0], bubbles: true, cancelable: true }));
  }
  // The hooks a script defines, which sinter calls (not declared here, so a script writes them without
  // `override`): `connected()` once the markup is rendered or adopted (refs are set); `propsChanged()`
  // once per render in which a prop changed; `disconnected()` when sinter removes the instance (its
  // row, its `data-sn-if` branch, or the page).
}
