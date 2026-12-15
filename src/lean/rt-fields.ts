// @ts-nocheck -- the lean runtime, typed in a later pass
// The direct runtime's server errors on the fields (sinter's fields module, unchanged): imported only by pages the
// compiler gives it (a form action without `data-sn-catch`). It fills in the core's hook `X.fs`: what an action
// calls as it sends (`sent(el, action)`), which returns what marks the form's fields when it fails.
import { X, markAt } from './rt.js';
import feature from '../fields.js';

export function fields() {
  // (what the module asks of an app: its hooks, and a mark that this runtime's store makes on its own)
  const app = { ext: {}, mark: markAt };
  feature.install(app);
  X.fs = app.ext.fields;
}
