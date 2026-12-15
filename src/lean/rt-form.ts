// @ts-nocheck -- the lean runtime, ported from bench/lean (docs/proposals/redesign-notes/lean-direct.md); typed in a later pass
// The direct runtime's form bodies (sinter's form module, unchanged): imported only by pages with an action that
// sends its form's fields (a form action without a `body` of its own) or an encoded body; that action's options
// carry it as `fm`.
import { formBody, serialize } from '../form.js';

export const forms = { formBody, serialize };
