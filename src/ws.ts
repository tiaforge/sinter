// `@tiaforge-ui/sinter/ws`: the WebSocket transport for <sn-sync> (src/next/rt/ws.ts, which a build resolves the same name
// to). Opt in from the config module:
//   configure({ transport: (url) => url.startsWith('/ws/') ? webSocketTransport() : undefined })
export { webSocketTransport, decodeMessage, type WebSocketTransportOptions } from './next/rt/ws.js';
