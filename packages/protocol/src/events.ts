// ---------------------------------------------------------------------------
// State-change events: what changed, in order, sent in `state-change` messages.
// Each player gets only the events they may see; identities they can't see are redacted.
// ---------------------------------------------------------------------------

import type { ProjectedGamepiece } from "./state.js";

/** Piece id sent in place of a piece the receiving player isn't allowed to identify. */
export const REDACTED_PIECE_ID = "__redacted__";

/** Identifies one inventory instance. */
export interface InventoryRef {
  inventoryId: string;
  /** Player id for player-scoped inventories, piece id for piece-scoped; omitted for game-scoped. */
  ownerId?: string;
}

/** Where in an inventory a piece went or came from. Grid rows and columns are 0-based. */
export type InventoryPosition =
  | { kind: "stack-top" }
  | { kind: "stack-bottom" }
  | { kind: "stack-index"; index: number }
  | { kind: "line-index"; index: number }
  | { kind: "grid-cell"; row: number; col: number }
  | { kind: "graph-node"; nodeId: string };

/** One end of a move. */
export interface InventoryLocation {
  inventory: InventoryRef;
  position?: InventoryPosition;
}

/**
 * Carried by events after which a piece may be newly visible to the receiving player.
 * Lets a client show a revealed, drawn or dealt piece without resyncing.
 */
export interface WithPiece {
  /**
   * The piece as this player may see it, same as its entry in `ProjectedState.gamepieces`, as of
   * the end of the batch. Omitted when this player can't see the piece.
   */
  piece?: ProjectedGamepiece;
}

/**
 * A piece moved between inventories or within one.
 * `pieceId` is `REDACTED_PIECE_ID` when the destination hides the piece from this player.
 */
export interface PieceMovedEvent extends WithPiece {
  kind: "piece:moved";
  pieceId: string;
  from: InventoryLocation;
  to: InventoryLocation;
}

/**
 * Pieces dealt from one inventory to several, in deal order.
 * A deal's `pieceId` is `REDACTED_PIECE_ID` when its destination hides the piece from this player.
 */
export interface PiecesDistributedEvent {
  kind: "pieces:distributed";
  from: InventoryLocation;
  deals: Array<{ pieceId: string; to: InventoryLocation } & WithPiece>;
}

export interface PieceFlippedEvent extends WithPiece {
  kind: "piece:flipped";
  pieceId: string;
  faceUp: boolean;
}

/** A die was rolled. */
export interface PieceRolledEvent {
  kind: "piece:rolled";
  pieceId: string;
  faceValue: number | string;
}

/** A tile was rotated. */
export interface PieceOrientedEvent {
  kind: "piece:oriented";
  pieceId: string;
  orientationIndex: number;
}

/** A piece was tapped or untapped. */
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

/** A piece was revealed. Sent only to players in the new audience. */
export interface PieceRevealedEvent extends WithPiece {
  kind: "piece:revealed";
  pieceId: string;
  visibleTo: string[] | "all";
}

/** A reveal ended and this player can no longer see the piece. Sent only to players who lost sight of it. */
export interface PieceHiddenEvent {
  kind: "piece:hidden";
  pieceId: string;
}

/** An inventory's order was randomized. Sent only to players who can see its contents. */
export interface InventoryShuffledEvent {
  kind: "inventory:shuffled";
  inventory: InventoryRef;
}

/**
 * The top of a top-revealed stack may have changed. Sent at the end of a batch, once per touched
 * stack, with the final top: `null` when empty, `REDACTED_PIECE_ID` when this player can't see it.
 */
export interface InventoryTopChangedEvent extends WithPiece {
  kind: "inventory:top-changed";
  inventory: InventoryRef;
  pieceId: string | null;
}

export interface StatePropertyChangedEvent {
  kind: "state:property-changed";
  scope: "game" | "player";
  /** Present when `scope` is `"player"`. */
  playerId?: string;
  property: string;
  oldValue: unknown;
  newValue: unknown;
}

/** Discriminated on `kind`. Clients should ignore kinds they don't recognize. */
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
