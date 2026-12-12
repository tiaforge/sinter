// App-wide switches the build decides from the plugin's options. Every one is on here, so the modules that read them
// work for any page: dev, tests, and an app that does not build with the Vite plugin. A build (src/vite.ts) serves this
// module with each switch as its options say; the bundler inlines the constants and drops the code they guard.

/**
 * `sinter({ swap: true })`: Back to a page a swap left reads the swap's mark (back.ts). A build decides it from its
 * `swap` option, so an app without swaps ships none of it.
 */
export const SWAP = true;
/**
 * an API of `sinter({ apis })` has a `token`: the request layer's calls into the token handling are there only then.
 * A build decides it from its `apis`.
 */
export const TOKEN = true;
/**
 * the build has `sinter({ apis })` (the page modules' `$apis`). The request layer finds a request's API (its
 * credentials and static headers) only then. A build decides it from its `apis`.
 */
export const APIS = true;
