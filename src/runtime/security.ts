// Runtime checks for the DOM sinks that cannot be closed at build time. Moved to src/shared/ (both back ends use
// them); re-exported here for main's runtime.

export { BAD_KEY, $k } from '../shared/keys.js';
export { URL_ATTR, schemesOf, schemeOf, urlAllowed, STYLE_BAD } from '../shared/safe.js';
