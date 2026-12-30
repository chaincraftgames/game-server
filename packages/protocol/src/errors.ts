// ---------------------------------------------------------------------------
// Errors, shared by REST responses and WS `error` messages.
// ---------------------------------------------------------------------------

export type SessionErrorType =
  | "session-not-found"
  | "game-not-found"
  | "player-already-joined"
  | "join-code-not-found"
  | "player-not-joined"
  | "no-available-player-slots"
  | "stale-prompt"
  | "illegal-action"
  | "cannot-undo"
  | "session-aborted"
  | "unauthorized"
  | "invalid-message"
  | "invalid-request"
  | "internal-error";

export interface ErrorPayload {
  code: SessionErrorType;
  message: string;
  details?: unknown;
}

/** Body of a REST error response. */
export interface ServerErrorResponse {
  error: ErrorPayload;
}
