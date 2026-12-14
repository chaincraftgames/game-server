// ---------------------------------------------------------------------------
// Projected game state: the game as one player is allowed to see it.
// ---------------------------------------------------------------------------

/** Unordered inventory (a bag or pile). */
export interface BagInventoryData {
  structure: "none";
  pieceIds: string[];
}

/** Ordered pile. `pieceIds[0]` is the top. */
export interface StackInventoryData {
  structure: "stack";
  pieceIds: string[];
}

/** Row of slots. Empty slots are `null`. */
export interface LineInventoryData {
  structure: "line";
  /** Set when the line has a fixed number of slots. */
  length?: number;
  slots: (string | null)[];
}

/** Grid of cells keyed `"row:col"`. Empty cells are `null`. Key order is the fill order. */
export interface GridInventoryData {
  structure: "grid";
  order: "row-major" | "col-major";
  cells: Record<string, string | null>;
}

/** Nodes keyed by node id. Empty nodes are `null`. */
export interface GraphInventoryData {
  structure: "graph";
  nodes: Record<string, string | null>;
}

/** An inventory whose contents the player can fully see. */
export type InventoryData =
  | BagInventoryData
  | StackInventoryData
  | LineInventoryData
  | GridInventoryData
  | GraphInventoryData;

/**
 * Position of a piece within an inventory: an index for `none`, `stack` (0 = top) and `line`,
 * a `"row:col"` key for `grid`, a node id for `graph`.
 */
export type ProjectedPosition = number | string;

/** Some pieces in the inventory are visible to the player; the rest are not. */
export interface PartialProjectedInventory {
  redacted: "partial";
  structure: InventoryData["structure"];
  /** Total pieces in the inventory. Omitted when the count is hidden from this player. */
  count?: number;
  visible: Array<{ at: ProjectedPosition; pieceId: string }>;
  /** Occupied positions whose pieces can't be seen. `line`/`grid`/`graph` only; omitted when the count is hidden. */
  hidden?: ProjectedPosition[];
}

/** The player can see how many pieces the inventory holds, but none of them. */
export interface CountOnlyProjectedInventory {
  redacted: "count-only";
  count: number;
}

/** The player can see nothing about the inventory's contents. */
export interface HiddenProjectedInventory {
  redacted: "hidden";
}

/**
 * An inventory as one player sees it. Full contents have a `structure` and no `redacted`;
 * otherwise `redacted` says how much is withheld.
 */
export type ProjectedInventory =
  | InventoryData
  | PartialProjectedInventory
  | CountOnlyProjectedInventory
  | HiddenProjectedInventory;

/** A gamepiece the player can see. */
export interface ProjectedGamepiece {
  typeId: string;
  ownerId: string;
  /** The game's piece properties, minus any hidden from this player. Untyped: shapes are per game. */
  properties: Record<string, unknown>;
  faceUp: boolean;
  /** Current face of a die. */
  faceValue?: number | string;
  /** Current orientation of a tile, as an index into its type's orientations. */
  orientationIndex?: number;
  /** Tapped / used this round. */
  exhausted: boolean;
}

/** One player's state as the receiving player sees it. */
export interface ProjectedPlayerState {
  /** The game's player properties, minus any hidden from the receiving player. */
  properties: Record<string, unknown>;
  /** Keyed by inventory id. */
  inventories: Record<string, ProjectedInventory>;
}

/** The whole game as the receiving player sees it. */
export interface ProjectedState {
  /** The game's game-level properties, minus any hidden from this player. */
  gameProperties: Record<string, unknown>;
  /** Game-scoped inventories, keyed by inventory id. */
  gameInventories: Record<string, ProjectedInventory>;
  /** Keyed by player id. */
  players: Record<string, ProjectedPlayerState>;
  /** Keyed by piece id. Only pieces this player can see; hidden pieces are omitted entirely. */
  gamepieces: Record<string, ProjectedGamepiece>;
}
