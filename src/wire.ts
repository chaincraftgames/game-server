// ---------------------------------------------------------------------------
// Runtime → wire conversions, for the types whose shapes differ. Types that
// already match go out unchanged; wire-compat.ts guards them.
// ---------------------------------------------------------------------------

import type {
  EngineInput,
  Message,
  PlayerInputSuspension,
  WalkResult,
} from "@chaincraftgames/runtime";
import type {
  GameMessage,
  IssuedPrompt,
  QueryResult,
  RequestedInput,
  RequestedInputType,
} from "@chaincraftgames/protocol";

/**
 * The input as shown to a player: the engine's input without its compiled rules.
 * `ownerId` is the resolved owner of the inventory a selection reads (see `inputOwner` in the runtime).
 * Throws on auto-input kinds, which are filled in by the engine and must never be prompted.
 */
export function toRequestedInput(
  input: EngineInput,
  ownerId?: string,
): RequestedInput {
  const def = input as Partial<RequestedInput>;
  return {
    id: input.id,
    ...(input.label !== undefined && { label: input.label }),
    type: toRequestedInputType(input, ownerId),
    ...(def.validationMessage !== undefined && {
      validationMessage: def.validationMessage,
    }),
    ...(def.dependsOn !== undefined && { dependsOn: def.dependsOn }),
  };
}

function toRequestedInputType(
  input: EngineInput,
  ownerId: string | undefined,
): RequestedInputType {
  const type = input.type;
  switch (type.kind) {
    case "gamepiece-select":
      return {
        kind: type.kind,
        inventory: type.inventory,
        ...(type.ofType !== undefined && { ofType: type.ofType }),
        ...(type.count !== undefined && { count: type.count }),
        ...(ownerId !== undefined && { ownerId }),
      };
    case "inventory-position":
      return {
        kind: type.kind,
        inventory: type.inventory,
        ...(ownerId !== undefined && { ownerId }),
      };
    case "effect-originator":
    case "trigger-input":
      throw new Error(
        `Input "${input.id}" is an auto input (${type.kind}); it is never prompted`,
      );
    default:
      return type;
  }
}

/** A prompt as issued to the awaited player: explicit fields only, no `kind`, `response` or compiled rules. */
export function toIssuedPrompt(
  suspension: PlayerInputSuspension,
  promptId: number,
  canUndo: boolean,
): IssuedPrompt {
  return {
    promptId,
    awaiting: suspension.awaiting,
    input: toRequestedInput(suspension.input, suspension.ownerId),
    ...(suspension.options !== undefined && { options: suspension.options }),
    ...(suspension.label !== undefined && { label: suspension.label }),
    ...(suspension.timeoutMs !== undefined && {
      timeoutMs: suspension.timeoutMs,
    }),
    canUndo,
  };
}

/** The message as one recipient sees it: the other recipients are not disclosed. */
export function toGameMessage(
  message: Message,
  playerCount: number,
): GameMessage {
  return {
    content: message.content,
    broadcast: new Set(message.recipients).size >= playerCount,
  };
}

export function toQueryResult(walk: WalkResult): QueryResult {
  if (walk.kind === "illegal") {
    return {
      kind: "illegal",
      index: walk.index,
      ...(walk.inputId !== undefined && { inputId: walk.inputId }),
      ...(walk.message !== undefined && { message: walk.message }),
    };
  }
  if (walk.next === "complete" || walk.next === "boundary") {
    return { kind: walk.next };
  }
  return {
    kind: "next",
    input: toRequestedInput(walk.next.input, walk.next.ownerId),
    ...(walk.next.options !== undefined && { options: walk.next.options }),
  };
}
