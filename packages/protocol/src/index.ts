// ---------------------------------------------------------------------------
// @chaincraft/protocol — the ChainCraft game server's wire contract.
//
// This entry point is for client authors: WebSocket messages, projected state, state-change
// events, prompts, errors and the `query` call.
//   - Server → client: TypeScript types only.
//   - Client → server (WebSocket messages and `query`): Zod schemas, which the server uses to
//     validate input and clients can use to check what they send.
// Platform-only calls (list games, create session, join session) are in
// `@chaincraft/protocol/platform`.
//
// No dependency on @chaincraft/runtime or @chaincraft/gamedef. The server converts runtime
// types to these where it sends messages (game-server/src/wire.ts), and compile-time checks
// in game-server (src/wire-compat.ts) catch drift.
// ---------------------------------------------------------------------------

export * from "./version.js";
export * from "./state.js";
export * from "./events.js";
export * from "./prompts.js";
export * from "./messages.js";
export * from "./rest.js";
export * from "./errors.js";
export * from "./connection.js";
