// ---------------------------------------------------------------------------
// Compile-only drift check: each runtime type the server sends unchanged must
// be assignable to its wire type. A failure is a protocol decision: update the
// wire type and bump PROTOCOL_VERSION, or convert in wire.ts. Never loosen an
// assertion.
// ---------------------------------------------------------------------------

import type {
  GameOutcome as RuntimeGameOutcome,
  InputOption as RuntimeInputOption,
  ProjectedState as RuntimeProjectedState,
  StateChangeEvent as RuntimeStateChangeEvent,
  TurnInfo as RuntimeTurnInfo,
} from "@chaincraftgames/runtime";
import type {
  GameOutcome,
  InputOption,
  ProjectedState,
  StateChangeEvent,
  TurnInfo,
} from "@chaincraftgames/protocol";

type Assert<T extends true> = T;
type Sends<Runtime, Wire> = [Runtime] extends [Wire] ? true : false;

export type WireCompat = [
  Assert<Sends<RuntimeProjectedState, ProjectedState>>,
  Assert<Sends<RuntimeStateChangeEvent, StateChangeEvent>>,
  Assert<Sends<RuntimeTurnInfo, TurnInfo>>,
  Assert<Sends<RuntimeGameOutcome, GameOutcome>>,
  Assert<Sends<RuntimeInputOption, InputOption>>,
];
