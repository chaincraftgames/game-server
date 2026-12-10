// ---------------------------------------------------------------------------
// API (WS and REST) type contracts.
//
// Server → Client: TypeScript types only (we generate these; no need to validate
//   our own output at runtime).
//
// Client → Server: Zod schemas (we must validate untrusted input before use).
//
// Wire-format types are self-contained — no dependency on @chaincraft/runtime.
// The server maps from runtime types to these at the serialization boundary.
// ---------------------------------------------------------------------------

import { z } from "zod";
import type {
  EngineInput,
  InputOption,
  PlayerInputSuspension,
  Message,
  GameOutcome,
  ProjectedState,
  TurnInfo,
} from "@chaincraft/runtime";

// ---------------------------------------------------------------------------
// State change events 
// ---------------------------------------------------------------------------

export type InventoryPosition =
  | { kind: "stack-top" }
  | { kind: "stack-bottom" }
  | { kind: "stack-index"; index: number }
  | { kind: "line-index"; index: number }
  | { kind: "grid-cell"; row: string | number; col: string | number }
  | { kind: "graph-node"; nodeId: string };

/**
 * `piece` on an event: the piece as the receiving player may see it (same shape as
 * `ProjectedState.gamepieces`). Present whenever the event names a piece that player can see, so
 * a client can show a piece that became visible during the batch (dealt to them, moved to the
 * table, revealed, flipped face up) without resyncing. Absent when the id is "__redacted__".
 */
export type EventPiece = ProjectedState["gamepieces"][string];

export interface InventoryRef {
  inventoryId: string;
  ownerId?: string;
}

export interface PieceMovedEvent {
  kind: "piece:moved";
  pieceId: string;
  from: { inventory: InventoryRef; position?: InventoryPosition };
  to: { inventory: InventoryRef; position?: InventoryPosition };
  piece?: EventPiece;
}

export interface PiecesDistributedEvent {
  kind: "pieces:distributed";
  from: { inventory: InventoryRef; position?: InventoryPosition };
  deals: Array<{
    pieceId: string;
    to: { inventory: InventoryRef; position?: InventoryPosition };
    piece?: EventPiece;
  }>;
}

export interface PieceFlippedEvent {
  kind: "piece:flipped";
  pieceId: string;
  faceUp: boolean;
  piece?: EventPiece;
}

export interface PieceRolledEvent {
  kind: "piece:rolled";
  pieceId: string;
  faceValue: number | string;
}

export interface PieceOrientedEvent {
  kind: "piece:oriented";
  pieceId: string;
  orientationIndex: number;
}

export interface PieceExhaustedEvent {
  kind: "piece:exhausted";
  pieceId: string;
  exhausted: boolean;
}

export interface PiecePropertyChangedEvent {
  kind: "piece:property-changed";
  pieceId: string;
  property: string;
  oldValue: unknown;
  newValue: unknown;
}

export interface PieceRevealedEvent {
  kind: "piece:revealed";
  pieceId: string;
  visibleTo: string[] | "all";
  piece?: EventPiece;
}

export interface PieceHiddenEvent {
  kind: "piece:hidden";
  pieceId: string;
}

export interface InventoryShuffledEvent {
  kind: "inventory:shuffled";
  inventory: InventoryRef;
}

export interface InventoryTopChangedEvent {
  kind: "inventory:top-changed";
  inventory: InventoryRef;
  /** Final top of the stack; null when empty, "__redacted__" when this viewer cannot see it. */
  pieceId: string | null;
  piece?: EventPiece;
}

export interface StatePropertyChangedEvent {
  kind: "state:property-changed";
  scope: "game" | "player";
  playerId?: string;
  property: string;
  oldValue: unknown;
  newValue: unknown;
}

export type StateChangeEvent =
  | PieceMovedEvent
  | PiecesDistributedEvent
  | PieceFlippedEvent
  | PieceRolledEvent
  | PieceOrientedEvent
  | PieceExhaustedEvent
  | PiecePropertyChangedEvent
  | PieceRevealedEvent
  | PieceHiddenEvent
  | InventoryShuffledEvent
  | InventoryTopChangedEvent
  | StatePropertyChangedEvent;

// ---------------------------------------------------------------------------
// Server → Client messages (REST)
// ---------------------------------------------------------------------------
/** Request body for creating a session. */
export const CreateSessionRequestSchema = z.object({});
export type CreateSessionRequest = z.infer<typeof CreateSessionRequestSchema>;

/** Response to a create session request. */
export const CreateSessionResponseSchema = z.object({
  sessionId: z.string(),
  joinCode: z.string(),
});
export type CreateSessionResponse = z.infer<typeof CreateSessionResponseSchema>;

/** Request body for joining a session. */
export const JoinSessionRequestSchema = z.object({
  playerId: z.string(),
  joinCode: z.string(),
});
export type JoinSessionRequest = z.infer<typeof JoinSessionRequestSchema>;

/** Response to a join session request. */
export interface JoinSessionResponse {
  token: string;
}

/** Action choice plus up to 4 player inputs. */
export const MAX_PROMPT_RESPONSES = 5;

/** Most response sequences one query request may carry. */
export const MAX_QUERIES = 32;

/**
 * Asks what each response sequence would lead to if submitted for the pending prompt
 * `promptId`, without applying any of them. Authenticated with `Authorization: Bearer <token>`.
 */
export const QueryRequestSchema = z.object({
  promptId: z.number().int().positive(),
  queries: z
    .array(
      z.object({
        responses: z.array(z.unknown()).min(1).max(MAX_PROMPT_RESPONSES),
      }),
    )
    .min(1)
    .max(MAX_QUERIES),
});
export type QueryRequest = z.infer<typeof QueryRequestSchema>;

/** What submitting one response sequence would lead to. */
export type QueryResult =
  /** The sequence is legal so far; this input would be requested next. */
  | { kind: "next"; input: RequestedInput; options?: InputOption[] }
  /** The sequence completes the action. */
  | { kind: "complete" }
  /** The sequence is legal, but the next input can only be requested after effects run. */
  | { kind: "boundary" }
  /** The answer at `index` would be rejected; same details as an illegal-action error. */
  | { kind: "illegal"; index: number; inputId?: string; message?: string };

/** Response to a query request: one result per query, in order. */
export interface QueryResponse {
  results: QueryResult[];
}

/** Error response from the server. Same payload as the WS `error` frame's data. */
export interface ServerErrorResponse {
  error: ErrorPayload;
}

// ---------------------------------------------------------------------------
// Client → Server messages (WS)
// ---------------------------------------------------------------------------

/** 
 * Player updates their status.  Also used by the server to communicate status changes
 * to other players in the session.
 */
export const PlayerStatusUpdateMessage = z.object({
  type: z.literal("player-status-update"),
  data: z.object({
    id: z.string(),
    status: z.enum(["joined", "ready", "playing", "left"]),
  }),
});
export type PlayerStatusUpdateMessage = z.infer<typeof PlayerStatusUpdateMessage>;

/**
 * Player submits answers starting at a pending prompt: the prompt's answer, then answers to
 * the prompts that would follow within the same action. Each answer's shape matches its
 * input type (e.g. a piece ID for gamepiece-select, an action choice for action-select).
 * All-or-nothing: any illegal answer rejects the whole submission.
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

/** Player takes back their last answer in the current action segment (or the action choice) and is re-prompted. */
export const ClientUndoMessage = z.object({
  type: z.literal("undo"),
  data: z.object({
    /** The `promptId` of the player's pending prompt. */
    promptId: z.number().int().positive(),
  }),
});
export type ClientUndoMessage = z.infer<typeof ClientUndoMessage>;

/** Discriminated union of all client → server message shapes. */
export const ClientMessageSchema = z.discriminatedUnion("type", [
  PlayerStatusUpdateMessage,
  ClientPromptResponseMessage,
  ClientUndoMessage,
]);

export type ClientMessage = z.infer<typeof ClientMessageSchema>;

// ---------------------------------------------------------------------------
// Server → Client messages (WS)
// ---------------------------------------------------------------------------

/** An input as requested from a player: the engine's input with its compiled rules removed. */
export interface RequestedInput {
  id: string;
  label?: string;
  type: RequestedInputType;
  validationMessage?: string;
  /** Earlier inputs of the same action whose answers change this input's options. */
  dependsOn?: readonly string[];
}

export type RequestedInputType = EngineInput["type"];

/** A prompt as issued to its player. `promptId` is per-player monotonic. */
export type IssuedPrompt = Omit<PlayerInputSuspension, "input"> & {
  input: RequestedInput;
  promptId: number;
  /** Whether an `undo` message would currently be accepted for this prompt. */
  canUndo: boolean;
};

/** Current game and session state sent when a player connects or reconnects. */
export interface SyncServerMessage {
  type: "sync";
  data: {
    gameState: ProjectedState | undefined;
    prompt: IssuedPrompt | undefined;
    /** The active turn, or undefined between turns / before start / after completion. */
    turn: TurnInfo | undefined;
    messages: Message[];
    stateChangeSeq: number;
    messageSeq: number;
  };
}

/** Server is prompting a player for input. */
export interface PromptServerMessage {
  type: "prompt";
  data: IssuedPrompt;
}

/** Server is sending a game message. */
export interface GameMessageServerMessage {
  type: "message";
  seq: number;
  data: Message;
}

/** Batch of state mutations, split at turn boundaries. */
export interface StateChangeServerMessage {
  type: "state-change";
  seq: number;
  data: StateChangeEvent[];
}

/** A turn started. Broadcast to all players. */
export interface TurnStartServerMessage {
  type: "turn-start";
  data: TurnInfo;
}

/** A turn ended. Broadcast to all players. */
export interface TurnEndServerMessage {
  type: "turn-end";
  data: TurnInfo;
}

/** The actor's action was abandoned: an input had no valid answer after earlier effects ran. Actor only. */
export interface ActionForfeitedServerMessage {
  type: "action-forfeited";
  data: { actionId: string | undefined; inputId: string };
}

/** Game has completed. */
export interface GameCompleteServerMessage {
  type: "complete";
  data: GameOutcome;
}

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
  | "unauthorized"
  | "invalid-message"
  | "invalid-request"
  | "internal-error";

/** Error payload shared by REST error responses and WS error frames. */
export interface ErrorPayload {
  code: SessionErrorType;
  message: string;
  details?: unknown;
}

/** Server encountered an error processing a client message. */
export interface GameErrorServerMessage {
  type: "error";
  data: ErrorPayload;
}

/** All server → client message shapes. */
export type ServerMessage =
  | SyncServerMessage
  | PromptServerMessage
  | GameMessageServerMessage
  | StateChangeServerMessage
  | TurnStartServerMessage
  | TurnEndServerMessage
  | ActionForfeitedServerMessage
  | GameCompleteServerMessage
  | PlayerStatusUpdateMessage
  | GameErrorServerMessage;
