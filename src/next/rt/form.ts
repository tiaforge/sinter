// Form bodies (main's src/form.ts): a form's own fields as an action's body (nested JSON, FormData with a file input),
// and `data-sn-encoding="form"` (application/x-www-form-urlencoded). The generator gives `form` to the actions that
// need it (a form's own action without `data-sn-body`, not DELETE; an action that encodes as a form): act.ts calls it.
//
// Field names make the nested object (`user.email`, `tags[0]`): a segment `__proto__`, `constructor` or `prototype`
// (src/shared/keys.ts `BAD_KEY`) leaves the field out, and every container is made without a prototype, so a field
// name never reaches `Object.prototype`.
import { BAD_KEY } from '../../shared/keys.js';
import type { ActDef } from './act.js';

/** A body as form fields: a form's own fields, or an object's keys with arrays as repeated keys; null and undefined left out. Files stay multipart. */
export function formBody(body: unknown): URLSearchParams | FormData | null {
  if (body == null) return null;
  if (body instanceof URLSearchParams) return body;
  const out = new URLSearchParams();
  if (body instanceof FormData) {
    for (const [k, v] of body) {
      if (typeof v != 'string') return body;
      out.append(k, v);
    }
    return out;
  }
  for (const [k, v] of Object.entries(body)) {
    for (const x of Array.isArray(v) ? v : [v]) if (x != null) out.append(k, typeof x == 'object' ? JSON.stringify(x) : '' + x);
  }
  return out;
}

/** A form's named controls as nested JSON, or FormData if it has a file input. */
export function serialize(form: HTMLFormElement): unknown {
  const cs = [...form.elements] as Array<HTMLInputElement & { selectedOptions: HTMLCollectionOf<HTMLOptionElement> }>;
  if (cs.some((c) => c.type == 'file')) return new FormData(form);
  const out = Object.create(null), boxes: Record<string, number> = Object.create(null);
  for (const c of cs) if (c.type == 'checkbox') boxes[c.name] = (boxes[c.name] ?? 0) + 1;
  for (const c of cs) {
    const { name, type } = c, segs = name?.match(/[^.[\]]+/g);
    if (!segs || c.disabled || /^(submit|button|reset|image|fieldset|output)$/.test(type) || (type == 'radio' && !c.checked) || segs.some((s) => BAD_KEY.test(s))) continue;
    const k = segs.pop()!;
    let o = out;
    // a container at each step; a scalar written there earlier (`a`, then `a.b`) is replaced
    segs.forEach((s, i) => (o = typeof o[s] == 'object' && o[s] ? o[s] : (o[s] = /^\d+$/.test(segs[i + 1] ?? k) ? [] : Object.create(null))));
    if (type == 'checkbox' && boxes[name]! > 1) (o[k] ??= []).push(...(c.checked ? [c.value] : []));
    else o[k] = type == 'checkbox' ? c.checked
      : /^(number|range)$/.test(type) ? (c.value === '' ? null : +c.value)
      : type == 'select-multiple' ? [...c.selectedOptions].map((x) => x.value)
      : c.value;
  }
  return out;
}

/** An action's body (act.ts `ActDef.fm`): a form's own fields when it has no `data-sn-body` (not DELETE), form-encoded with `en`. */
export function form(el: Element, a: ActDef, body: unknown): unknown {
  if (a.f && !a.b && a.m != 'DELETE') body = a.en ? new FormData(el as HTMLFormElement) : serialize(el as HTMLFormElement);
  return a.en ? formBody(body) : body;
}
