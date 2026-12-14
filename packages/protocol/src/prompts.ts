// ---------------------------------------------------------------------------
// Prompts: the server asking one player for one input.
// ---------------------------------------------------------------------------

/** A legal answer to an input. */
export type InputOption = string | number | boolean;

/**
 * The kind of answer an input wants, discriminated on `kind`. Only kinds a player is
 * prompted for appear here; inputs the engine fills in itself are never sent.
 */
export type RequestedInputType =
  | { kind: "number"; min?: number; max?: number; /** Whole numbers only. Defaults to true. */ integer?: boolean }
  | { kind: "string" }
  | { kind: "boolean" }
  | { kind: "enum"; values: string[] }
  | {
      kind: "gamepiece-select";
      /** Inventory id the piece is chosen from. */
      inventory: string;
      /** Only pieces of this type. */
      ofType?: string;
      /** How many pieces the game asks for, when it specifies one. */
      count?: number;
      /**
       * Player who owns `inventory`; omitted for a game-scoped inventory. Resolved by the server,
       * so it is correct after a reconnect.
       */
      ownerId?: string;
    }
  | { kind: "player-select"; /** The prompted player is not a legal answer. */ excludeSelf?: boolean }
  | {
      kind: "inventory-position";
      /** Inventory id the position is in. */
      inventory: string;
      /**
       * Player who owns `inventory`; omitted for a game-scoped inventory. Resolved by the server,
       * so it is correct after a reconnect.
       */
      ownerId?: string;
    }
  | {
      kind: "action-select";
      /** Action ids the player may choose. */
      actions: string[];
      /** Whether the player may pass instead. */
      canPass: boolean;
    };

/** One input requested from a player. */
export interface RequestedInput {
  id: string;
  label?: string;
  type: RequestedInputType;
  /** Shown when an answer is rejected by the game's rules. */
  validationMessage?: string;
  /** Earlier inputs of the same action whose answers change this input's options. */
  dependsOn?: readonly string[];
}

/**
 * A prompt as issued to the player who must answer it.
 *
 * Every prompt is a player input, so there is no `kind`. Answers go in a `prompt-response`
 * message, not on the prompt.
 */
export interface IssuedPrompt {
  /** Per-player, increasing. Echo it back in `prompt-response`, `undo` and query requests. */
  promptId: number;
  /** The player who must answer. */
  awaiting: string;
  input: RequestedInput;
  /**
   * Legal answers, when the set is finite: piece ids for `gamepiece-select`, player ids for
   * `player-select`, `"row:col"` keys for a grid `inventory-position`, values for `enum`,
   * `boolean` and bounded integer `number` inputs. Omitted when the answer is free-form.
   * Never set for `action-select`; use `input.type.actions`.
   */
  options?: InputOption[];
  label?: string;
  /** The player must answer within this many milliseconds, or the game picks a default. */
  timeoutMs?: number;
  /** Whether an `undo` message would currently be accepted for this prompt. */
  canUndo: boolean;
}
