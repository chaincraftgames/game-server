// ---------------------------------------------------------------------------
// WebSocket messages.
// Client → server: Zod schemas, because the server validates untrusted input.
// Server → client: types only.
// Every message is `{ type, data }`, discriminated on `type`.
// ---------------------------------------------------------------------------

import { z } from "zod";
import type { ErrorPayload } from "./errors.js";
import type { StateChangeEvent } from "./events.js";
import type { IssuedPrompt } from "./prompts.js";
import { MAX_PROMPT_RESPONSES } from "./rest.js";
import type { ProjectedState } from "./state.js";

// ---------------------------------------------------------------------------
// Shared payloads
// ---------------------------------------------------------------------------

/** A turn: one flow step with the players acting in it. */
export interface TurnInfo {
  nodeId: string;
  label: string;
  /** Player ids acting in this turn. */
  actors: string[];
}

export interface GameOutcome {
  /** Winning player ids, if any. */
  winnerIds?: string[];
  /** Why the game ended. */
  reason: string;
}

/** A fixed set, so internal error details can't reach players or the host. */
export const AbortReasonSchema = z.enum(["internal-error"]);
export type AbortReason = z.infer<typeof AbortReasonSchema>;

/** A game the server stopped. It has no result. */
export interface AbortInfo {
  reason: AbortReason;
}

/**
 * A game message delivered to this player. Other recipients are not disclosed:
 * `broadcast` only says whether every player in the session received it.
 */
export interface GameMessage {
  content: string;
  broadcast: boolean;
}

// ---------------------------------------------------------------------------
// Both directions
// ---------------------------------------------------------------------------

/**
 * Sent in both directions. A client sends it to update its own status; the server sends it
 * to tell the other players in the session that a player's status changed.
 */
export const PlayerStatusUpdateMessage = z.object({
  type: z.literal("player-status-update"),
  data: z.object({
    id: z.string(),
    status: z.enum(["joined", "ready", "playing", "left"]),
  }),
});
export type PlayerStatusUpdateMessage = z.infer<typeof PlayerStatusUpdateMessage>;

// ---------------------------------------------------------------------------
// Client → server
// ---------------------------------------------------------------------------

/**
 * Answers starting at a pending prompt: the prompt's answer, then answers to the prompts that
 * would follow within the same action. Each answer's shape matches its input type (a piece id
 * for `gamepiece-select`, an action id for `action-select`, ...). All-or-nothing: any illegal
 * answer rejects the whole submission.
 */
export const ClientPromptResponseMessage = z.object({
  type: z.literal("prompt-response"),
  data: z.object({
    /** The `promptId` of the prompt being answered. */
    promptId: z.number().int().positive(),
    responses: z.array(z.unknown()).min(1).max(MAX_PROMPT_RESPONSES),
  }),
});
export type ClientPromptResponseMessage = z.infer<typeof ClientPromptResponseMessage>;

/** Takes back the player's last answer in the current action (or the action choice); the player is re-prompted. */
export const ClientUndoMessage = z.object({
  type: z.literal("undo"),
  data: z.object({
    /** The `promptId` of the player's pending prompt. */
    promptId: z.number().int().positive(),
  }),
});
export type ClientUndoMessage = z.infer<typeof ClientUndoMessage>;

/** Asks the server for a fresh `sync`. Use instead of reconnecting when the view may be stale. */
export const ClientResyncMessage = z.object({
  type: z.literal("resync"),
  data: z.object({}).optional(),
});
export type ClientResyncMessage = z.infer<typeof ClientResyncMessage>;

export const ClientMessageSchema = z.discriminatedUnion("type", [
  PlayerStatusUpdateMessage,
  ClientPromptResponseMessage,
  ClientUndoMessage,
  ClientResyncMessage,
]);
export type ClientMessage = z.infer<typeof ClientMessageSchema>;

// ---------------------------------------------------------------------------
// Server → client
// ---------------------------------------------------------------------------

/**
 * Full catch-up, sent when a player connects or reconnects and in reply to `resync`.
 * Absent fields mean "none".
 * The `*Seq` values are the last sequence numbers already covered, so later `state-change`
 * and `message` frames continue from them.
 */
export interface SyncServerMessage {
  type: "sync";
  data: {
    /** Compare with `PROTOCOL_VERSION`; a mismatch means the client may misread messages. */
    protocolVersion: number;
    /** Absent before the game starts and once it is aborted. */
    gameState?: ProjectedState;
    /** This player's pending prompt. */
    prompt?: IssuedPrompt;
    /** The active turn; absent between turns, before start and after completion. */
    turn?: TurnInfo;
    /** The result, once the game has ended. The same as in `complete`, which isn't sent again. */
    outcome?: GameOutcome;
    /** Set once the server has stopped the game. The same as in `aborted`, which isn't sent again. */
    aborted?: AbortInfo;
    /** Messages this player missed while disconnected. */
    messages: GameMessage[];
    stateChangeSeq: number;
    messageSeq: number;
  };
}

/** A new prompt for this player. */
export interface PromptServerMessage {
  type: "prompt";
  data: IssuedPrompt;
}

/** A game message for this player. `seq` increases by 1 per message, so a gap means one was missed. */
export interface GameMessageServerMessage {
  type: "message";
  seq: number;
  data: GameMessage;
}

/** A batch of state changes, split at turn boundaries. `seq` increases by 1 per batch. */
export interface StateChangeServerMessage {
  type: "state-change";
  seq: number;
  data: StateChangeEvent[];
}

/** A turn started. Sent to all players. */
export interface TurnStartServerMessage {
  type: "turn-start";
  data: TurnInfo;
}

/** A turn ended. Sent to all players. Carries no state; state arrives in `state-change`. */
export interface TurnEndServerMessage {
  type: "turn-end";
  data: TurnInfo;
}

/** This player's action was abandoned: an input had no legal answer after earlier effects ran. */
export interface ActionForfeitedServerMessage {
  type: "action-forfeited";
  data: { actionId?: string; inputId: string };
}

/** The game ended. */
export interface GameCompleteServerMessage {
  type: "complete";
  data: GameOutcome;
}

/** The server stopped the game. It accepts no more input. */
export interface GameAbortedServerMessage {
  type: "aborted";
  data: AbortInfo;
}

/** The server rejected a client message. */
export interface GameErrorServerMessage {
  type: "error";
  data: ErrorPayload;
}

/** Every server → client message. Clients should ignore types they don't recognize. */
export type ServerMessage =
  | SyncServerMessage
  | PromptServerMessage
  | GameMessageServerMessage
  | StateChangeServerMessage
  | TurnStartServerMessage
  | TurnEndServerMessage
  | ActionForfeitedServerMessage
  | GameCompleteServerMessage
  | GameAbortedServerMessage
  | PlayerStatusUpdateMessage
  | GameErrorServerMessage;
