import { fileURLToPath } from "url";
import type { WSContext } from "hono/ws";
import type { EngineInput, PlayerInputSuspension } from "@chaincraftgames/runtime";
import { PROTOCOL_VERSION } from "@chaincraftgames/protocol";
import { SessionManager } from "#chaincraft/session-manager.js";
import { SpecModuleLoader } from "#chaincraft/spec-module-loader.js";
import {
  toGameMessage,
  toIssuedPrompt,
  toRequestedInput,
} from "#chaincraft/wire.js";

const GAMES_DIR = fileURLToPath(new URL("../../games", import.meta.url));
const loader = new SpecModuleLoader(GAMES_DIR);

const pickCard: EngineInput = {
  id: "card",
  label: "Choose a card",
  type: {
    kind: "gamepiece-select",
    inventory: "hand",
    ofType: "card",
    fromPlayer: "actor",
  },
  validate: () => true,
  validationMessage: "Not that card",
  dependsOn: ["other"],
};

function suspension(input: EngineInput, extra: Partial<PlayerInputSuspension> = {}): PlayerInputSuspension {
  return {
    kind: "player-input",
    awaiting: "alice",
    response: undefined,
    input,
    ...extra,
  };
}

describe("toRequestedInput", () => {
  it("strips compiled rules and replaces fromPlayer with the resolved owner", () => {
    expect(toRequestedInput(pickCard, "alice")).toEqual({
      id: "card",
      label: "Choose a card",
      type: { kind: "gamepiece-select", inventory: "hand", ofType: "card", ownerId: "alice" },
      validationMessage: "Not that card",
      dependsOn: ["other"],
    });
  });

  it("omits ownerId for a game-scoped inventory", () => {
    const input: EngineInput = { id: "pick", type: { kind: "inventory-position", inventory: "board" } };
    expect(toRequestedInput(input).type).toEqual({ kind: "inventory-position", inventory: "board" });
  });

  it("throws on auto-input kinds, which are never prompted", () => {
    expect(() =>
      toRequestedInput({ id: "who", type: { kind: "effect-originator" } }),
    ).toThrow(/auto input/);
    expect(() =>
      toRequestedInput({ id: "again", type: { kind: "trigger-input", inputId: "card" } }),
    ).toThrow(/auto input/);
  });
});

describe("toIssuedPrompt", () => {
  it("lists the wire fields only: no kind, response or validate", () => {
    const prompt = toIssuedPrompt(
      suspension(pickCard, { options: ["card1"], ownerId: "alice", label: "Your move", timeoutMs: 5000 }),
      3,
      true,
    );
    expect(prompt).toEqual({
      promptId: 3,
      awaiting: "alice",
      input: {
        id: "card",
        label: "Choose a card",
        type: { kind: "gamepiece-select", inventory: "hand", ofType: "card", ownerId: "alice" },
        validationMessage: "Not that card",
        dependsOn: ["other"],
      },
      options: ["card1"],
      label: "Your move",
      timeoutMs: 5000,
      canUndo: true,
    });
    expect(prompt).not.toHaveProperty("kind");
    expect(prompt).not.toHaveProperty("response");
    expect(prompt.input).not.toHaveProperty("validate");
  });
});

describe("toGameMessage", () => {
  it("is a broadcast only when every player received it", () => {
    expect(toGameMessage({ recipients: ["alice", "bob"], content: "hi" }, 2)).toEqual({
      content: "hi",
      broadcast: true,
    });
    expect(toGameMessage({ recipients: ["alice"], content: "psst" }, 2)).toEqual({
      content: "psst",
      broadcast: false,
    });
  });
});

describe("wire frames", () => {
  function fakeSocket() {
    const frames: Array<{ type: string; [key: string]: any }> = [];
    const ws = { send: (data: string) => frames.push(JSON.parse(data)), close: () => {} } as unknown as WSContext;
    return { ws, frames };
  }

  async function startedSession() {
    const manager = new SessionManager();
    const session = await manager.createSession("high-card", await loader.load("high-card"));
    const sockets: Record<string, ReturnType<typeof fakeSocket>> = {};
    for (const playerId of ["alice", "bob"]) {
      await manager.join(session, session.joinCode, playerId);
      sockets[playerId] = fakeSocket();
      await manager.connect(session, playerId, sockets[playerId].ws);
    }
    await manager.updatePlayerStatus(session.id, "alice", "ready");
    await manager.updatePlayerStatus(session.id, "bob", "ready");
    return { manager, session, sockets };
  }

  it("includes protocolVersion in every sync", async () => {
    const { manager, session, sockets } = await startedSession();
    const reconnect = fakeSocket();
    await manager.connect(session, "alice", reconnect.ws);

    const syncs = [...sockets.alice.frames, ...sockets.bob.frames, ...reconnect.frames].filter(
      (f) => f.type === "sync",
    );
    expect(syncs.length).toBeGreaterThanOrEqual(3);
    for (const frame of syncs) {
      expect(frame.data.protocolVersion).toBe(PROTOCOL_VERSION);
    }
  });

  it("sends prompts with the wire shape, with the owner resolved by the server", async () => {
    const { manager, session, sockets } = await startedSession();
    const first = session.controller.currentPrompt!.awaiting;
    const second = first === "alice" ? "bob" : "alice";
    const [card] = session.controller.pendingPrompts.get(first)!.options as string[];

    await manager.submitPromptResponses(session.id, first, 1, [card]);

    const prompt = sockets[second].frames.filter((f) => f.type === "prompt").at(-1)!.data;
    expect(prompt).not.toHaveProperty("kind");
    expect(prompt).not.toHaveProperty("response");
    expect(prompt.input.type).not.toHaveProperty("fromPlayer");
    expect(prompt.input.type.ownerId).toBe(second);
  });
});
