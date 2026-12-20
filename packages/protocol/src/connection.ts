// ---------------------------------------------------------------------------
// Connection constants: where a client connects and when it must stop retrying.
// ---------------------------------------------------------------------------

import type { SessionErrorType } from "./errors.js";

/** WebSocket query parameter naming the seat. */
export const WS_QUERY_PLAYER_ID = "playerId";

/** WebSocket query parameter carrying the seat's token. */
export const WS_QUERY_PLAYER_TOKEN = "playerToken";

/** Path of a session's WebSocket, relative to the server base URL. */
export function wsPath(sessionId: string): string {
  return `/sessions/${encodeURIComponent(sessionId)}/ws`;
}

/** Path of a session's read-only `query` call, relative to the server base URL. */
export function queryPath(sessionId: string): string {
  return `/sessions/${encodeURIComponent(sessionId)}/query`;
}

/** Close code the server uses when it refuses a seat; do not retry. */
export const POLICY_CLOSE_CODE = 1008;

/** Error codes after which this seat can never connect again; do not retry. */
export const TERMINAL_SEAT_ERRORS: readonly SessionErrorType[] = [
  "unauthorized",
  "player-not-joined",
  "session-not-found",
];
