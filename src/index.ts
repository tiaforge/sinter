// The app's API (`@tiaforge-ui/sinter`): the next back end's (src/next/rt/api.ts), which a build resolves the same name to.
export {
  instance, navigate, signOut, configure, apiOf, header, onUnauthorized, loginRedirect, takeReturnUrl, clearStored, SinterError,
  date, relative, number, bytes, attrAllowed, styleAllowed,
  type App, type CallContext, type Transport, type Config, type Middleware, type LoginRedirectOptions, type Change, type Meta, type Resource,
} from './next/rt/api.js';
