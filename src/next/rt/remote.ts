// Images from the API (docs/images.md, step 2): a bound `<img src>` (and its `srcset`) as URLs of the app's resizing
// service. The compiler wrote the calls (`$ri.src(v, w, r)`, `$ri.set(v, ws, r)`, compiler/bindings.ts) and the widths;
// the page module declares `$ri` from the build's config (gen/index.ts `imports`). Main's (src/shared/remote.ts), as it is: an
// image from another origin than the allowed ones, an SVG or a GIF stays as it is, with no srcset.
export { remote } from '../../shared/remote.js';
