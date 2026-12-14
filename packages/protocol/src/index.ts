// ---------------------------------------------------------------------------
// @chaincraft/protocol — the ChainCraft game server's wire contract.
//
// Server → client: TypeScript types only.
// Client → server and REST request bodies: Zod schemas, used by the server to validate input
//   and available to clients to check what they send.
//
// No dependency on @chaincraft/runtime. The server converts its runtime types to these
// where it sends messages.
// ---------------------------------------------------------------------------

export * from "./version.js";
export * from "./state.js";
export * from "./events.js";
export * from "./prompts.js";
export * from "./messages.js";
export * from "./rest.js";
export * from "./errors.js";
