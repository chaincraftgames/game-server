import { fileURLToPath } from "url";
import type { AddressInfo } from "net";
import type { Server } from "http";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { SessionManager } from "#chaincraft/session-manager.js";
import { SpecModuleLoader } from "#chaincraft/spec-module-loader.js";
import { registerWsRoute } from "#chaincraft/routes/ws.js";
import {
  POLICY_CLOSE_CODE,
  WS_QUERY_PLAYER_ID,
  WS_QUERY_PLAYER_TOKEN,
  wsPath,
} from "@chaincraftgames/protocol";

const GAMES_DIR = fileURLToPath(new URL("../../../games", import.meta.url));

type Frame = { type: string; [key: string]: any };

/** Collects a socket's frames so tests can await them in order. */
class Client {
  readonly frames: Frame[] = [];
  closed = false;
  private waiters: Array<() => void> = [];

  constructor(readonly socket: WebSocket) {
    socket.onmessage = (evt) => {
      this.frames.push(JSON.parse(String(evt.data)));
      this.wake();
    };
    socket.onclose = () => {
      this.closed = true;
      this.wake();
    };
  }

  private wake() {
    this.waiters.splice(0).forEach((w) => w());
  }

  async until(done: () => boolean): Promise<void> {
    while (!done()) await new Promise<void>((resolve) => this.waiters.push(resolve));
  }

  async frame(type: string, after = 0): Promise<Frame> {
    await this.until(() => this.frames.slice(after).some((f) => f.type === type));
    return this.frames.slice(after).find((f) => f.type === type)!;
  }

  send(msg: unknown) {
    this.socket.send(JSON.stringify(msg));
  }
}

describe("WebSocket route", () => {
  let server: Server;
  let baseUrl: string;
  let sessions: SessionManager;
  const clients: Client[] = [];

  beforeAll(async () => {
    sessions = new SessionManager();
    const app = new Hono();
    const { injectWebSocket } = registerWsRoute(app, sessions);
    server = serve({ fetch: app.fetch, port: 0 }) as unknown as Server;
    injectWebSocket(server);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(() => {
    clients.splice(0).forEach((c) => c.socket.close());
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  function connect(sessionId: string, playerId: string, token: string): Client {
    const query = new URLSearchParams({ [WS_QUERY_PLAYER_ID]: playerId, [WS_QUERY_PLAYER_TOKEN]: token });
    const client = new Client(new WebSocket(`${baseUrl}${wsPath(sessionId)}?${query}`));
    clients.push(client);
    return client;
  }

  async function startedSession() {
    const loader = new SpecModuleLoader(GAMES_DIR);
    const session = await sessions.createSession("high-card", await loader.load("high-card"));
    const tokens: Record<string, string> = {};
    const players: Record<string, Client> = {};
    for (const playerId of ["alice", "bob"]) {
      tokens[playerId] = await sessions.join(session, session.joinCode, playerId);
      players[playerId] = connect(session.id, playerId, tokens[playerId]);
      await players[playerId].frame("sync");
    }
    await sessions.updatePlayerStatus(session.id, "alice", "ready");
    await sessions.updatePlayerStatus(session.id, "bob", "ready");
    return { session, tokens, players };
  }

  it("answers resync with a sync of the player's current view, on the same socket", async () => {
    const { session, players } = await startedSession();
    const awaited = session.controller.currentPrompt!.awaiting;
    const other = awaited === "alice" ? "bob" : "alice";
    const card = (session.controller.promptFor(awaited)!.options as string[])[0];
    await sessions.submitPromptResponses(session.id, awaited, 1, [card]);

    const client = players[other];
    await client.frame("state-change");
    const framesBefore = client.frames.length;
    client.send({ type: "resync" });
    const sync = await client.frame("sync", framesBefore);

    expect(sync.data.gameState).toEqual(
      JSON.parse(JSON.stringify(session.controller.projectStateForPlayer(other))),
    );
    expect(sync.data.stateChangeSeq).toBe(session.players.get(other)!.stateChangeSeq);
    expect(sync.data.stateChangeSeq).toBeGreaterThan(0);
    expect(client.closed).toBe(false);
    expect(session.sockets.has(other)).toBe(true);
  });

  it("answers an unauthenticated socket with unauthorized and no sync", async () => {
    const { session } = await startedSession();
    const client = connect(session.id, "alice", "not-the-token");
    client.socket.onopen = () => client.send({ type: "resync" });
    await client.until(() => client.closed);

    expect(client.frames.some((f) => f.type === "sync")).toBe(false);
    expect(client.frames[0]).toMatchObject({ type: "error", data: { code: "unauthorized" } });
  });

  it("serves the path wsPath builds, for an id that needs encoding", async () => {
    const client = connect("a b/c", "alice", "not-the-token");
    let closeCode: number | undefined;
    client.socket.addEventListener("close", (evt) => (closeCode = evt.code));
    await client.until(() => client.closed);

    // The route's own rejection, not a failed upgrade.
    expect(client.frames[0]).toMatchObject({ type: "error", data: { code: "session-not-found" } });
    expect(closeCode).toBe(POLICY_CLOSE_CODE);
  });
});
