// @ts-nocheck -- the lean runtime, typed in a later pass
// The direct runtime's `data-sn-options` (sinter's options module, unchanged): imported only by pages that have one.
// Its keys are handled at the document, until the page ends.
import { onEnd } from './rt.js';
import feature from '../options.js';

export const options = () => feature.install({ root: document, addCleanup: onEnd });
