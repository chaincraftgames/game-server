import { jest } from "@jest/globals";
import { fileURLToPath } from "url";
import { jest } from "@jest/globals";
import type { WSContext } from "hono/ws";
import { IllegalActionError } from "@chaincraftgames/runtime";
import { ENDED_SESSION_GRACE_MS, SessionManager, SessionError, toErrorPayload } from "#chaincraft/session-manager.js";
import type { HostedSession } from "#chaincraft/session-manager.js";
import { ClientMessageSchema, REDACTED_PIECE_ID } from "@chaincraftgames/protocol";
import type { SessionEvent } from "@chaincraftgames/protocol/host";
import { SpecModuleLoader } from "#chaincraft/spec-module-loader.js";

const GAMES_DIR = fileURLToPath(new URL("../../games", import.meta.url));
const loader = new SpecModuleLoader(GAMES_DIR);

interface FakeSocket {
  ws: WSContext;
  frames: Array<{ type: string; [key: string]: any }>;
}

function fakeSocket(): FakeSocket {
  const frames: FakeSocket["frames"] = [];
  const ws = {
    send: (data: string) => frames.push(JSON.parse(data)),
    close: () => {},
  } as unknown as WSContext;
  return { ws, frames };
}

async function expectSessionError(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(SessionError);
  await expect(promise).rejects.toMatchObject({ errorType: code });
}

/** Creates a session with alice and bob joined and connected, not yet started. */
async function joinedSession(manager: SessionManager, gameId = "high-card") {
  const session = await manager.createSession(gameId, await loader.load(gameId));
  const tokens: Record<string, string> = {};
  const sockets: Record<string, FakeSocket> = {};
  for (const playerId of ["alice", "bob"]) {
    tokens[playerId] = await manager.join(session, session.joinCode, playerId);
    sockets[playerId] = fakeSocket();
    await manager.connect(session, playerId, sockets[playerId].ws);
  }
  return { session, tokens, sockets };
}

async function startedSession(manager: SessionManager, gameId?: string) {
  const joined = await joinedSession(manager, gameId);
  await manager.updatePlayerStatus(joined.session.id, "alice", "ready");
  await manager.updatePlayerStatus(joined.session.id, "bob", "ready");
  return joined;
}

/** Answers every prompt with its first option until the game is over. */
async function playToEnd(manager: SessionManager, session: HostedSession) {
  for (let i = 0; i < 100 && session.controller.pendingPrompts.size; i++) {
    const [playerId, prompt] = [...session.controller.pendingPrompts][0];
    const answer = prompt.options?.[0];
    await manager.submitPromptResponses(session.id, playerId, session.players.get(playerId)!.promptSeq, [answer]);
  }
}

function framesAfterLastSync(socket: FakeSocket) {
  const lastSync = socket.frames.map((f) => f.type).lastIndexOf("sync");
  return socket.frames.slice(lastSync + 1);
}

function awaitedPlayer(session: HostedSession): string {
  return session.controller.currentPrompt!.awaiting;
}

describe("toErrorPayload", () => {
  it("puts an illegal action's validation message in details", () => {
    const error = new IllegalActionError("rejected", 0, "faceValue", "Bid higher");
    expect(toErrorPayload(error, "internal-error")).toEqual({
      code: "illegal-action",
      message: "rejected",
      details: { index: 0, inputId: "faceValue", message: "Bid higher" },
    });
  });
});

describe("SessionManager.createSession", () => {
  it("gives every session its own UUID", async () => {
    const manager = new SessionManager();
    const module = await loader.load("high-card");
    const a = await manager.createSession("high-card", module);
    const b = await manager.createSession("high-card", module);
    expect(a.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(b.id).not.toBe(a.id);
  });
});

describe("SessionManager.runExclusive", () => {
  it("runs queued work strictly in order without interleaving", async () => {
    const manager = new SessionManager();
    const { session } = await joinedSession(manager);
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));

    const first = manager.runExclusive(session, async () => {
      order.push("first:start");
      await gate;
      order.push("first:end");
    });
    const second = manager.runExclusive(session, () => {
      order.push("second");
    });

    await Promise.resolve();
    expect(order).toEqual(["first:start"]);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(["first:start", "first:end", "second"]);
  });

  it("keeps processing after a queued operation rejects", async () => {
    const manager = new SessionManager();
    const { session } = await joinedSession(manager);

    const failing = manager.runExclusive(session, () => {
      throw new Error("boom");
    });
    const next = manager.runExclusive(session, () => "ran");

    await expect(failing).rejects.toThrow("boom");
    await expect(next).resolves.toBe("ran");
  });
});

describe("SessionManager.authenticate", () => {
  it("returns the session for a valid token", async () => {
    const manager = new SessionManager();
    const { session, tokens } = await joinedSession(manager);
    expect(manager.authenticate(session.id, "alice", tokens.alice)).toBe(session);
  });

  it("rejects another player's token as unauthorized", async () => {
    const manager = new SessionManager();
    const { session, tokens } = await joinedSession(manager);
    expect(() => manager.authenticate(session.id, "alice", tokens.bob)).toThrow(
      expect.objectContaining({ errorType: "unauthorized" }),
    );
  });

  it("rejects unknown players and sessions", async () => {
    const manager = new SessionManager();
    const { session, tokens } = await joinedSession(manager);
    expect(() => manager.authenticate(session.id, "carol", tokens.alice)).toThrow(
      expect.objectContaining({ errorType: "player-not-joined" }),
    );
    expect(() => manager.authenticate("nope", "alice", tokens.alice)).toThrow(
      expect.objectContaining({ errorType: "session-not-found" }),
    );
  });
});

describe("SessionManager seeds", () => {
  async function initOptions(seed?: number) {
    const module = await loader.load("high-card");
    const createSession = jest.spyOn(module, "createSession");
    const manager = new SessionManager();
    const session = await manager.createSession("high-card", module, seed === undefined ? {} : { seed });
    for (const playerId of ["alice", "bob"]) await manager.join(session, session.joinCode, playerId);
    await manager.updatePlayerStatus(session.id, "alice", "ready");
    await manager.updatePlayerStatus(session.id, "bob", "ready");
    expect(createSession).toHaveBeenCalledTimes(1);
    return { options: createSession.mock.calls[0]![2], session };
  }

  it("passes a given seed to the game", async () => {
    expect((await initOptions(1234)).options).toEqual({ seed: 1234 });
  });

  it("passes its own random seed to the game otherwise", async () => {
    const { options, session } = await initOptions();
    expect(options).toEqual({ seed: session.seed });
    expect((await initOptions()).options).not.toEqual(options);
  });
});

describe("SessionManager session events", () => {
  it("reports the start and the outcome, once each", async () => {
    const events: SessionEvent[] = [];
    const manager = new SessionManager((e) => events.push(e));
    const { session, sockets } = await startedSession(manager);
    expect(events).toEqual([{ type: "session-started", sessionId: session.id }]);

    await playToEnd(manager, session);
    const complete = sockets.alice.frames.find((f) => f.type === "complete");
    expect(complete).toBeDefined();
    expect(events.slice(1)).toEqual([{ type: "session-complete", sessionId: session.id, outcome: complete!.data }]);
  });

  it("starts once and reports one start when players send ready at the same time", async () => {
    const events: SessionEvent[] = [];
    const manager = new SessionManager((e) => events.push(e));
    const { session } = await joinedSession(manager);
    const init = jest.spyOn(session.controller, "init");

    await Promise.all([
      manager.updatePlayerStatus(session.id, "alice", "ready"),
      manager.updatePlayerStatus(session.id, "bob", "ready"),
    ]);
    await manager.updatePlayerStatus(session.id, "alice", "ready");

    expect(init).toHaveBeenCalledTimes(1);
    expect(events).toEqual([{ type: "session-started", sessionId: session.id }]);
  });
});

describe("SessionManager aborting on an unexpected error", () => {
  let logged: ReturnType<typeof jest.spyOn>;
  beforeEach(() => {
    logged = jest.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    logged.mockRestore();
  });

  /** The game's module, whose effects apply and then throw while `fault.on`. */
  async function faultyModule(gameId: string, fault: { on: boolean }) {
    const module = await loader.load(gameId);
    const effects = Object.fromEntries(
      Object.entries(module.effects).map(([kind, effect]) => [
        kind,
        effect.kind !== "effect-executor"
          ? effect
          : {
              ...effect,
              execute: async (...args: Parameters<typeof effect.execute>) => {
                await effect.execute(...args);
                if (fault.on) throw new Error("secret detail");
              },
            },
      ]),
    );
    return { ...module, effects };
  }

  async function setup(gameId = "high-card", fault = { on: false }) {
    const events: SessionEvent[] = [];
    const manager = new SessionManager((e) => events.push(e));
    const module = await faultyModule(gameId, fault);
    const load = jest.spyOn(loader, "load").mockResolvedValueOnce(module);
    const joined = await joinedSession(manager, gameId);
    load.mockRestore();
    return { ...joined, manager, events, fault };
  }

  async function start(manager: SessionManager, session: HostedSession) {
    await manager.updatePlayerStatus(session.id, "alice", "ready");
    await manager.updatePlayerStatus(session.id, "bob", "ready");
  }

  const abortedFrames = (socket: FakeSocket) => socket.frames.filter((f) => f.type === "aborted");

  async function expectAborted({ manager, session, sockets, events }: Awaited<ReturnType<typeof setup>>) {
    for (const playerId of ["alice", "bob"]) {
      expect(abortedFrames(sockets[playerId])).toEqual([{ type: "aborted", data: { reason: "internal-error" } }]);
    }

    await expectSessionError(manager.submitPromptResponses(session.id, "alice", 1, ["x"]), "session-aborted");
    await expectSessionError(manager.undo(session.id, "alice", 1), "session-aborted");
    await expectSessionError(manager.queryResponses(session, "alice", 1, [["x"]]), "session-aborted");
    await expectSessionError(manager.updatePlayerStatus(session.id, "alice", "ready"), "session-aborted");

    const reconnect = fakeSocket();
    await manager.connect(session, "bob", reconnect.ws);
    expect(reconnect.frames).toHaveLength(1);
    expect(reconnect.frames[0]).toMatchObject({ type: "sync", data: { aborted: { reason: "internal-error" } } });
    for (const field of ["gameState", "prompt", "turn", "outcome"]) {
      expect(reconnect.frames[0].data).not.toHaveProperty(field);
    }

    expect(events.filter((e) => e.type === "session-aborted")).toEqual([
      { type: "session-aborted", sessionId: session.id, reason: "internal-error" },
    ]);
    expect(events.some((e) => e.type === "session-complete")).toBe(false);
    expect(logged).toHaveBeenCalledTimes(1);
  }

  it("stops the game when an effect throws mid-action, and refuses input already queued", async () => {
    const game = await setup();
    const { manager, session, fault } = game;
    await start(manager, session);
    const awaited = awaitedPlayer(session);
    const answer = session.controller.currentPrompt!.options![0];
    fault.on = true;

    const failing = manager.submitPromptResponses(session.id, awaited, 1, [answer]);
    const queued = manager.submitPromptResponses(session.id, awaited, 1, [answer]);
    const [failed, refused] = await Promise.allSettled([failing, queued]);

    expect(failed.status).toBe("rejected");
    expect(toErrorPayload((failed as PromiseRejectedResult).reason, "internal-error")).toEqual({
      code: "internal-error",
      message: "Internal server error",
    });
    expect(refused).toMatchObject({ status: "rejected", reason: { errorType: "session-aborted" } });
    await expectAborted(game);
  });

  it("stops the game when init throws, without reporting a start", async () => {
    const game = await setup("high-card", { on: true });
    await expect(start(game.manager, game.session)).rejects.toThrow();
    await expectAborted(game);
    expect(game.events.some((e) => e.type === "session-started")).toBe(false);
  });

  it("stops the game when undo throws", async () => {
    const game = await setup("liars-dice");
    const { manager, session } = game;
    await start(manager, session);
    const awaited = awaitedPlayer(session);
    await manager.submitPromptResponses(session.id, awaited, 1, [3]);
    jest.spyOn(session.controller, "undo").mockRejectedValueOnce(new Error("boom"));

    await expect(manager.undo(session.id, awaited, 2)).rejects.toThrow("boom");
    await expectAborted(game);
  });

  it("carries on after an illegal action", async () => {
    const { manager, session, sockets, events } = await setup();
    await start(manager, session);
    const awaited = awaitedPlayer(session);

    await expect(manager.submitPromptResponses(session.id, awaited, 1, ["not-a-card"])).rejects.toBeInstanceOf(
      IllegalActionError,
    );

    expect(session.aborted).toBeUndefined();
    expect(abortedFrames(sockets.alice)).toEqual([]);
    expect(events.map((e) => e.type)).toEqual(["session-started"]);
    await playToEnd(manager, session);
    expect(events.map((e) => e.type)).toEqual(["session-started", "session-complete"]);
  });

  it("carries on after an answer that makes validation itself throw", async () => {
    const { manager, session, sockets, events } = await setup("liars-dice");
    await start(manager, session);
    const first = awaitedPlayer(session);
    const second = first === "alice" ? "bob" : "alice";
    await manager.submitPromptResponses(session.id, first, 1, [3, 4]);
    const before = session.controller.getState();

    // String() throws on an object whose toString isn't callable.
    const malformed = { kind: "act", actionId: { toString: null } };
    await expect(manager.submitPromptResponses(session.id, second, 1, [malformed])).rejects.toBeInstanceOf(
      IllegalActionError,
    );
    expect(logged).toHaveBeenCalledTimes(1);

    expect(session.controller.getState()).toEqual(before);
    expect(abortedFrames(sockets.alice)).toEqual([]);
    expect(events.map((e) => e.type)).toEqual(["session-started"]);
    await expect(
      manager.submitPromptResponses(session.id, second, 1, [{ kind: "act", actionId: "makeBid" }, 4, 4]),
    ).resolves.toBeUndefined();
  });

  it("keeps the result when an error follows completion", async () => {
    const types: string[] = [];
    const manager = new SessionManager((e) => {
      types.push(e.type);
      if (e.type === "session-complete") throw new Error("sink failed");
    });
    const { session, sockets } = await startedSession(manager);

    await expect(playToEnd(manager, session)).rejects.toThrow("sink failed");

    expect(types).toEqual(["session-started", "session-complete"]);
    expect(abortedFrames(sockets.alice)).toEqual([]);
    await manager.resync(session.id, "alice", sockets.alice.ws);
    const sync = sockets.alice.frames.at(-1)!;
    expect(sync.data.outcome).toBeDefined();
    expect(sync.data).not.toHaveProperty("aborted");
  });
});

describe("SessionManager evicting ended sessions", () => {
  let time: number;
  let manager: SessionManager;
  beforeEach(() => {
    time = 1_000_000;
    manager = new SessionManager(undefined, () => time);
  });

  const createAnother = async () => manager.createSession("high-card", await loader.load("high-card"));

  async function expectEvictedAfterGrace(session: HostedSession, token: string) {
    time += ENDED_SESSION_GRACE_MS - 1;
    await createAnother();
    expect(manager.authenticate(session.id, "alice", token)).toBe(session);

    time += 1;
    expect(manager.getSession(session.id)).toBe(session);
    await createAnother();
    expect(() => manager.authenticate(session.id, "alice", token)).toThrow(
      expect.objectContaining({ errorType: "session-not-found" }),
    );
  }

  it("keeps a completed session for the grace period, timed from completion", async () => {
    const { session, tokens } = await startedSession(manager);
    time += 2 * ENDED_SESSION_GRACE_MS;
    await playToEnd(manager, session);
    expect(session.controller.outcome).toBeDefined();

    await expectEvictedAfterGrace(session, tokens.alice);
  });

  it("evicts an aborted session too", async () => {
    const logged = jest.spyOn(console, "error").mockImplementation(() => {});
    const { session, tokens } = await startedSession(manager);
    jest.spyOn(session.controller, "processResponses").mockRejectedValueOnce(new Error("boom"));
    const awaited = awaitedPlayer(session);
    await expect(manager.submitPromptResponses(session.id, awaited, 1, ["x"])).rejects.toThrow("boom");
    logged.mockRestore();

    await expectEvictedAfterGrace(session, tokens.alice);
  });

  it("keeps a session that hasn't ended", async () => {
    const { session } = await startedSession(manager);
    time += 10 * ENDED_SESSION_GRACE_MS;
    await createAnother();
    expect(manager.getSession(session.id)).toBe(session);
  });
});

describe("SessionManager.disconnect", () => {
  it("stops sending to a closed socket", async () => {
    const manager = new SessionManager();
    const { session, sockets } = await joinedSession(manager);
    manager.disconnect(session.id, "alice", sockets.alice.ws);
    expect(session.sockets.has("alice")).toBe(false);
  });

  it("keeps the new socket when the old one closes after it connected", async () => {
    const manager = new SessionManager();
    const { session, sockets } = await joinedSession(manager);
    const replacement = fakeSocket();
    await manager.connect(session, "alice", replacement.ws);
    manager.disconnect(session.id, "alice", sockets.alice.ws);

    await manager.updatePlayerStatus(session.id, "alice", "ready");
    await manager.updatePlayerStatus(session.id, "bob", "ready");
    expect(replacement.frames.some((f) => f.type === "sync" && f.data.gameState)).toBe(true);
  });
});

describe("SessionManager game start", () => {
  it("delivers initial state and prompt only via sync, with no earlier state-change or prompt frames", async () => {
    const manager = new SessionManager();
    const { session, sockets } = await startedSession(manager);

    for (const playerId of ["alice", "bob"]) {
      const types = sockets[playerId].frames.map((f) => f.type);
      expect(types).not.toContain("state-change");
      expect(types).not.toContain("prompt");

      const gameSync = sockets[playerId].frames.filter((f) => f.type === "sync").at(-1)!;
      expect(gameSync.data.gameState).toBeDefined();
      expect(gameSync.data.stateChangeSeq).toBe(0);
    }

    const awaited = awaitedPlayer(session);
    const awaitedSync = sockets[awaited].frames.filter((f) => f.type === "sync").at(-1)!;
    const pending = session.controller.promptFor(awaited)!;
    expect(awaitedSync.data.prompt).toEqual({
      promptId: 1,
      awaiting: awaited,
      input: {
        id: pending.input.id,
        label: pending.input.label,
        type: {
          kind: "gamepiece-select",
          inventory: "hand",
          ofType: "card",
          ownerId: awaited,
        },
      },
      options: pending.options,
      canUndo: false,
    });
  });

  it("delivers the initial turn only via sync, with no earlier turn frames", async () => {
    const manager = new SessionManager();
    const { session, sockets } = await startedSession(manager);
    const turn = session.controller.currentTurn;
    expect(turn).toEqual({ nodeId: expect.any(String), label: expect.any(String), actors: [awaitedPlayer(session)] });

    for (const playerId of ["alice", "bob"]) {
      const types = sockets[playerId].frames.map((f) => f.type);
      expect(types).not.toContain("turn-start");
      expect(types).not.toContain("turn-end");
      const gameSync = sockets[playerId].frames.filter((f) => f.type === "sync").at(-1)!;
      expect(gameSync.data.turn).toEqual(turn);
    }
  });
});

describe("SessionManager sync after the game has ended", () => {
  it("carries the outcome on reconnect and resync, and not before the end", async () => {
    const manager = new SessionManager();
    const { session, sockets } = await startedSession(manager);
    expect(sockets.alice.frames.filter((f) => f.type === "sync").some((f) => "outcome" in f.data)).toBe(false);

    // Bob is offline when the game ends, so they never get the complete frame.
    manager.disconnect(session.id, "bob", sockets.bob.ws);
    await playToEnd(manager, session);
    const complete = sockets.alice.frames.find((f) => f.type === "complete")!;
    expect(sockets.bob.frames.some((f) => f.type === "complete")).toBe(false);

    const reconnect = fakeSocket();
    await manager.connect(session, "bob", reconnect.ws);
    expect(reconnect.frames[0]).toMatchObject({ type: "sync", data: { outcome: complete.data } });
    expect(reconnect.frames[0].data.prompt).toBeUndefined();

    await manager.resync(session.id, "alice", sockets.alice.ws);
    expect(sockets.alice.frames.at(-1)).toMatchObject({ type: "sync", data: { outcome: complete.data } });
  });
});

describe("SessionManager.submitPromptResponses", () => {
  function firstOption(session: HostedSession, playerId: string): string {
    return (session.controller.promptFor(playerId)!.options as string[])[0];
  }

  it("rejects a prompt id never issued to a player with no pending prompt and leaves state untouched", async () => {
    const manager = new SessionManager();
    const { session } = await startedSession(manager);
    const awaited = awaitedPlayer(session);
    const other = awaited === "alice" ? "bob" : "alice";
    const before = session.controller.getState();

    await expectSessionError(
      manager.submitPromptResponses(session.id, other, 1, ["anything"]),
      "invalid-request",
    );
    expect(session.controller.getState()).toEqual(before);
  });

  it("rejects a prompt id ahead of the pending prompt and leaves state untouched", async () => {
    const manager = new SessionManager();
    const { session } = await startedSession(manager);
    const awaited = awaitedPlayer(session);
    const before = session.controller.getState();

    await expectSessionError(
      manager.submitPromptResponses(session.id, awaited, 2, [firstOption(session, awaited)]),
      "invalid-request",
    );
    expect(session.controller.getState()).toEqual(before);
  });

  it("rejects a double-submit as stale-prompt and leaves state untouched", async () => {
    const manager = new SessionManager();
    const { session } = await startedSession(manager);
    const first = awaitedPlayer(session);
    const hand = session.controller.getState().players[first].inventories.hand;
    const [cardA, cardB] = "pieceIds" in hand ? hand.pieceIds : [];

    const a = manager.submitPromptResponses(session.id, first, 1, [cardA]);
    const b = manager.submitPromptResponses(session.id, first, 1, [cardB]);

    await expect(a).resolves.toBeUndefined();
    const afterFirst = session.controller.getState();
    await expectSessionError(b, "stale-prompt");
    expect(session.controller.getState()).toEqual(afterFirst);
  });

  it("rejects a superseded prompt id as stale-prompt while a newer prompt is pending", async () => {
    const manager = new SessionManager();
    const { session } = await startedSession(manager);
    const first = awaitedPlayer(session);
    const second = first === "alice" ? "bob" : "alice";
    await manager.submitPromptResponses(session.id, first, 1, [firstOption(session, first)]);
    await manager.submitPromptResponses(session.id, second, 1, [firstOption(session, second)]);
    // Both players have now been issued prompt 1, so whoever leads next holds prompt 2.
    const next = awaitedPlayer(session);
    const before = session.controller.getState();

    await expectSessionError(
      manager.submitPromptResponses(session.id, next, 1, [firstOption(session, next)]),
      "stale-prompt",
    );
    expect(session.controller.getState()).toEqual(before);
    await expect(
      manager.submitPromptResponses(session.id, next, 2, [firstOption(session, next)]),
    ).resolves.toBeUndefined();
  });

  it("numbers prompts per player and sends the id on prompt frames and reconnect sync", async () => {
    const manager = new SessionManager();
    const { session, sockets } = await startedSession(manager);
    const first = awaitedPlayer(session);
    const second = first === "alice" ? "bob" : "alice";

    await manager.submitPromptResponses(session.id, first, 1, [firstOption(session, first)]);

    const promptFrames = framesAfterLastSync(sockets[second]).filter((f) => f.type === "prompt");
    expect(promptFrames.map((f) => f.data.promptId)).toEqual([1]);

    const reconnect = fakeSocket();
    await manager.connect(session, second, reconnect.ws);
    expect(reconnect.frames[0].data.prompt.promptId).toBe(1);
  });

  it("rejects an illegal value as illegal-action and accepts a retry with the same prompt id", async () => {
    const manager = new SessionManager();
    const { session, sockets } = await startedSession(manager);
    const awaited = awaitedPlayer(session);
    const before = session.controller.getState();
    const framesBefore = sockets[awaited].frames.length;

    const rejected = manager.submitPromptResponses(session.id, awaited, 1, ["not-a-card"]);
    await expect(rejected).rejects.toBeInstanceOf(IllegalActionError);
    await rejected.catch((e) => {
      expect(toErrorPayload(e, "internal-error")).toEqual({
        code: "illegal-action",
        message: expect.any(String),
        details: { index: 0, inputId: "card" },
      });
    });
    expect(session.controller.getState()).toEqual(before);
    expect(sockets[awaited].frames).toHaveLength(framesBefore);
    expect(session.players.get(awaited)!.promptSeq).toBe(1);

    await expect(
      manager.submitPromptResponses(session.id, awaited, 1, [firstOption(session, awaited)]),
    ).resolves.toBeUndefined();
  });

  it("queues back-to-back responses so the second is checked against post-action state", async () => {
    const manager = new SessionManager();
    const { session } = await startedSession(manager);
    const first = awaitedPlayer(session);
    const second = first === "alice" ? "bob" : "alice";
    const firstValue = firstOption(session, first);
    const hand = session.controller.getState().players[second].inventories.hand;
    const secondValue = ("pieceIds" in hand ? hand.pieceIds : [])[0];

    // Second player has no prompt yet; it only becomes valid once the first action settles.
    const a = manager.submitPromptResponses(session.id, first, 1, [firstValue]);
    const b = manager.submitPromptResponses(session.id, second, 1, [secondValue]);

    await expect(a).resolves.toBeUndefined();
    await expect(b).resolves.toBeUndefined();
  });

  it("attaches the piece to every state-change event that names a piece the player can see", async () => {
    const manager = new SessionManager();
    const { session, sockets } = await startedSession(manager);
    const first = awaitedPlayer(session);
    const value = firstOption(session, first);

    await manager.submitPromptResponses(session.id, first, 1, [value]);

    let named = 0;
    for (const playerId of ["alice", "bob"]) {
      const events = framesAfterLastSync(sockets[playerId])
        .filter((f) => f.type === "state-change")
        .flatMap((f) => f.data);
      const refs = events.flatMap((e: any) =>
        e.kind === "pieces:distributed" ? e.deals : "pieceId" in e && e.kind !== "piece:hidden" && e.kind !== "piece:property-changed" ? [e] : [],
      );
      for (const ref of refs) {
        if (ref.pieceId === null || ref.pieceId === REDACTED_PIECE_ID) {
          expect(ref.piece).toBeUndefined();
        } else {
          named++;
          expect(ref.piece).toEqual(session.controller.projectStateForPlayer(playerId).gamepieces[ref.pieceId]);
        }
      }
    }
    expect(named).toBeGreaterThan(0);
  });

  it("sends state changes before the next prompt frame", async () => {
    const manager = new SessionManager();
    const { session, sockets } = await startedSession(manager);
    const first = awaitedPlayer(session);
    const second = first === "alice" ? "bob" : "alice";
    const value = firstOption(session, first);

    await manager.submitPromptResponses(session.id, first, 1, [value]);

    const types = framesAfterLastSync(sockets[second]).map((f) => f.type);
    expect(types).toContain("state-change");
    expect(types).toContain("prompt");
    expect(types.lastIndexOf("state-change")).toBeLessThan(types.indexOf("prompt"));
  });

  it("broadcasts turn-end then turn-start to every player, after the action's state changes", async () => {
    const manager = new SessionManager();
    const { session, sockets } = await startedSession(manager);
    const first = awaitedPlayer(session);
    const second = first === "alice" ? "bob" : "alice";
    const value = firstOption(session, first);

    await manager.submitPromptResponses(session.id, first, 1, [value]);

    for (const playerId of ["alice", "bob"]) {
      const frames = framesAfterLastSync(sockets[playerId]);
      const turnFrames = frames.filter((f) => f.type.startsWith("turn-"));
      expect(turnFrames.map((f) => [f.type, f.data.actors])).toEqual([
        ["turn-end", [first]],
        ["turn-start", [second]],
      ]);
      const types = frames.map((f) => f.type);
      expect(types.lastIndexOf("state-change")).toBeLessThan(types.indexOf("turn-end"));
    }
    const secondTypes = framesAfterLastSync(sockets[second]).map((f) => f.type);
    expect(secondTypes.indexOf("turn-start")).toBeLessThan(secondTypes.indexOf("prompt"));
  });
});

describe("SessionManager.submitPromptResponses — sequences (Liar's Dice makeBid)", () => {
  const makeBid = { kind: "act", actionId: "makeBid" };

  async function liarsDice(manager: SessionManager) {
    const started = await startedSession(manager, "liars-dice");
    const first = awaitedPlayer(started.session);
    const second = first === "alice" ? "bob" : "alice";
    return { ...started, first, second };
  }

  function promptFrames(socket: FakeSocket) {
    return framesAfterLastSync(socket).filter((f) => f.type === "prompt");
  }

  it("applies complete sequences and prompts only the next player", async () => {
    const manager = new SessionManager();
    const { session, sockets, first, second } = await liarsDice(manager);

    // Opening bid: makeBid is the only legal action, so the first prompt is its quantity.
    await manager.submitPromptResponses(session.id, first, 1, [3, 4]);

    expect(promptFrames(sockets[first])).toEqual([]);
    expect(promptFrames(sockets[second]).map((f) => [f.data.promptId, f.data.input.type.kind])).toEqual([
      [1, "action-select"],
    ]);

    await manager.submitPromptResponses(session.id, second, 1, [makeBid, 4, 4]);

    const props = session.controller.getState().gameProperties;
    expect([props.currentBidQuantity, props.currentBidFace, props.currentBidder]).toEqual([4, 4, second]);
    expect(promptFrames(sockets[second])).toHaveLength(1);
    expect(promptFrames(sockets[first]).map((f) => f.data.promptId)).toEqual([2]);
  });

  it("stops a partial sequence at the next input with a new prompt id, which then completes it", async () => {
    const manager = new SessionManager();
    const { session, sockets, first } = await liarsDice(manager);

    await manager.submitPromptResponses(session.id, first, 1, [3]);

    const frames = promptFrames(sockets[first]);
    expect(frames.map((f) => [f.data.promptId, f.data.input.id])).toEqual([[2, "faceValue"]]);
    await manager.submitPromptResponses(session.id, first, 2, [4]);
    const props = session.controller.getState().gameProperties;
    expect([props.currentBidQuantity, props.currentBidFace]).toEqual([3, 4]);
  });

  it("rejects a sequence whose later answer fails validation, changing nothing, and accepts a retry", async () => {
    const manager = new SessionManager();
    const { session, sockets, first, second } = await liarsDice(manager);
    await manager.submitPromptResponses(session.id, first, 1, [3, 4]);
    const before = session.controller.getState();
    const frameCounts = [sockets.alice.frames.length, sockets.bob.frames.length];

    const rejected = manager.submitPromptResponses(session.id, second, 1, [makeBid, 3, 2]);
    await expect(rejected).rejects.toBeInstanceOf(IllegalActionError);
    await rejected.catch((e) => {
      expect(toErrorPayload(e, "internal-error")).toEqual({
        code: "illegal-action",
        message: expect.any(String),
        details: {
          index: 2,
          inputId: "faceValue",
          message: "Bid a higher quantity, or the same quantity with a higher face value.",
        },
      });
    });
    expect(session.controller.getState()).toEqual(before);
    expect([sockets.alice.frames.length, sockets.bob.frames.length]).toEqual(frameCounts);
    expect(session.players.get(second)!.promptSeq).toBe(1);

    await expect(
      manager.submitPromptResponses(session.id, second, 1, [makeBid, 3, 5]),
    ).resolves.toBeUndefined();
  });
});

describe("SessionManager.queryResponses (Liar's Dice makeBid)", () => {
  const makeBid = { kind: "act", actionId: "makeBid" };
  const bidMessage = "Bid a higher quantity, or the same quantity with a higher face value.";

  /** Opening bid 3x4 placed; the second player holds prompt 1 (action-select). */
  async function afterOpeningBid(manager: SessionManager) {
    const started = await startedSession(manager, "liars-dice");
    const first = awaitedPlayer(started.session);
    const second = first === "alice" ? "bob" : "alice";
    await manager.submitPromptResponses(started.session.id, first, 1, [3, 4]);
    return { ...started, first, second };
  }

  it("reports where each sequence leads, with inputs stripped of compiled rules", async () => {
    const manager = new SessionManager();
    const { session, second } = await afterOpeningBid(manager);

    const results = await manager.queryResponses(session, second, 1, [
      [makeBid],
      [makeBid, 3],
      [makeBid, 3, 5],
      [makeBid, 3, 2],
      [{ kind: "act", actionId: "steal" }],
    ]);

    expect(results).toEqual([
      {
        kind: "next",
        input: {
          id: "quantity",
          label: "Quantity",
          type: { kind: "number", min: 1, max: 30 },
          validationMessage: "Bid no more dice than are in play.",
        },
        // Two players hold 5 dice each, so quantities above 10 are illegal.
        options: Array.from({ length: 8 }, (_, i) => i + 3),
      },
      {
        kind: "next",
        input: {
          id: "faceValue",
          label: "Face Value",
          type: { kind: "number", min: 1, max: 6 },
          validationMessage: bidMessage,
          dependsOn: ["quantity"],
        },
        options: [5, 6],
      },
      { kind: "complete" },
      { kind: "illegal", index: 2, inputId: "faceValue", message: bidMessage },
      { kind: "illegal", index: 0 },
    ]);
  });

  it("changes no state, sends no frames, and issues no prompt ids", async () => {
    const manager = new SessionManager();
    const { session, sockets, second } = await afterOpeningBid(manager);
    const before = session.controller.getState();
    const frameCounts = [sockets.alice.frames.length, sockets.bob.frames.length];

    await manager.queryResponses(session, second, 1, [[makeBid, 3, 5], [makeBid, 4]]);

    expect(session.controller.getState()).toEqual(before);
    expect([sockets.alice.frames.length, sockets.bob.frames.length]).toEqual(frameCounts);
    expect(session.players.get(second)!.promptSeq).toBe(1);
    await expect(
      manager.submitPromptResponses(session.id, second, 1, [makeBid, 3, 5]),
    ).resolves.toBeUndefined();
  });

  it("rejects prompt ids that were never issued or are no longer pending", async () => {
    const manager = new SessionManager();
    const { session, first, second } = await afterOpeningBid(manager);

    await expectSessionError(manager.queryResponses(session, second, 2, [[makeBid]]), "invalid-request");
    // first answered prompt 1 with the opening bid and has nothing pending.
    await expectSessionError(manager.queryResponses(session, first, 1, [[makeBid]]), "stale-prompt");
  });
});

describe("ClientMessageSchema undo", () => {
  const parse = (data: unknown) => ClientMessageSchema.safeParse({ type: "undo", data });

  it("accepts a positive integer prompt id", () => {
    expect(parse({ promptId: 3 }).success).toBe(true);
  });

  it("rejects a missing, zero, or non-integer prompt id", () => {
    expect(parse({}).success).toBe(false);
    expect(parse({ promptId: 0 }).success).toBe(false);
    expect(parse({ promptId: 1.5 }).success).toBe(false);
  });
});

describe("SessionManager.undo (Liar's Dice makeBid)", () => {
  const makeBid = { kind: "act", actionId: "makeBid" };

  function promptFrames(socket: FakeSocket) {
    return framesAfterLastSync(socket).filter((f) => f.type === "prompt");
  }

  async function liarsDice(manager: SessionManager) {
    const started = await startedSession(manager, "liars-dice");
    const first = awaitedPlayer(started.session);
    const second = first === "alice" ? "bob" : "alice";
    return { ...started, first, second };
  }

  it("re-prompts the taken-back input with a new prompt id and flags canUndo on each prompt", async () => {
    const manager = new SessionManager();
    const { session, sockets, first } = await liarsDice(manager);

    await manager.submitPromptResponses(session.id, first, 1, [3]);
    expect(promptFrames(sockets[first]).map((f) => [f.data.promptId, f.data.input.id, f.data.canUndo])).toEqual([
      [2, "faceValue", true],
    ]);

    await manager.undo(session.id, first, 2);
    expect(promptFrames(sockets[first]).map((f) => [f.data.promptId, f.data.input.id, f.data.canUndo])).toEqual([
      [2, "faceValue", true],
      [3, "quantity", false],
    ]);
    expect(session.controller.currentPrompt!.input.id).toBe("quantity");
  });

  it("rejects a stale prompt id and leaves the pending prompt untouched", async () => {
    const manager = new SessionManager();
    const { session, first } = await liarsDice(manager);
    await manager.submitPromptResponses(session.id, first, 1, [3]);

    await expectSessionError(manager.undo(session.id, first, 1), "stale-prompt");
    expect(session.controller.currentPrompt!.input.id).toBe("faceValue");
    expect(session.players.get(first)!.promptSeq).toBe(2);
  });

  it("rejects with cannot-undo when there is nothing to take back", async () => {
    const manager = new SessionManager();
    const { session, first } = await liarsDice(manager);
    const before = session.controller.getState();

    await expectSessionError(manager.undo(session.id, first, 1), "cannot-undo");
    expect(session.controller.getState()).toEqual(before);
    expect(session.players.get(first)!.promptSeq).toBe(1);
  });

  it("takes back the action choice, but not before one is made", async () => {
    const manager = new SessionManager();
    const { session, sockets, first, second } = await liarsDice(manager);
    await manager.submitPromptResponses(session.id, first, 1, [3, 4]);

    await expectSessionError(manager.undo(session.id, second, 1), "cannot-undo");

    await manager.submitPromptResponses(session.id, second, 1, [makeBid]);
    const quantity = promptFrames(sockets[second]).at(-1)!;
    expect([quantity.data.promptId, quantity.data.input.id, quantity.data.canUndo]).toEqual([2, "quantity", true]);

    await manager.undo(session.id, second, 2);
    const reselect = promptFrames(sockets[second]).at(-1)!;
    expect([reselect.data.promptId, reselect.data.input.type.kind, reselect.data.canUndo]).toEqual([
      3,
      "action-select",
      false,
    ]);
  });

  it("includes canUndo on the reconnect sync prompt", async () => {
    const manager = new SessionManager();
    const { session, first } = await liarsDice(manager);
    await manager.submitPromptResponses(session.id, first, 1, [3]);

    const reconnect = fakeSocket();
    await manager.connect(session, first, reconnect.ws);
    expect(reconnect.frames[0].data.prompt).toMatchObject({ promptId: 2, canUndo: true });
  });
});

describe("ClientMessageSchema prompt-response", () => {
  const parse = (data: unknown) => ClientMessageSchema.safeParse({ type: "prompt-response", data });

  it("accepts one to five responses", () => {
    expect(parse({ promptId: 1, responses: ["a"] }).success).toBe(true);
    expect(parse({ promptId: 1, responses: [1, 2, 3, 4, 5] }).success).toBe(true);
  });

  it("rejects empty, oversized, and legacy single-value submissions", () => {
    expect(parse({ promptId: 1, responses: [] }).success).toBe(false);
    expect(parse({ promptId: 1, responses: [1, 2, 3, 4, 5, 6] }).success).toBe(false);
    expect(parse({ promptId: 1, value: "a" }).success).toBe(false);
  });
});
