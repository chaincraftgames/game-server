import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { bearerAuth } from "#chaincraft/auth.js";
import { FileSpecSource } from "#chaincraft/file-spec-source.js";
import { createGameServer } from "#chaincraft/game-server.js";
import type { GameServerOptions } from "#chaincraft/game-server.js";
import { ENGINE_VERSIONS } from "#chaincraft/routes/sessions.js";
import { SpecModuleLoader } from "#chaincraft/spec-module-loader.js";
import type { SpecSource } from "#chaincraft/spec-source.js";

const GAMES_DIR = fileURLToPath(new URL("../../games", import.meta.url));
const SPEC = readFileSync(`${GAMES_DIR}/high-card.yaml`, "utf8");
const HASH = createHash("sha256").update(SPEC).digest("hex");
const SECRET = "api-secret-api-secret";

/** Serves High Card for any version id. */
const stubSource: SpecSource = {
  get: async ({ specHash }) => (specHash === HASH ? new TextEncoder().encode(SPEC) : null),
};

function server(options: GameServerOptions = { specSource: stubSource, auth: bearerAuth(SECRET) }) {
  const { app, sessions } = createGameServer(options);
  const post = (path: string, body: unknown, secret: string | null = SECRET) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", ...(secret ? { authorization: `Bearer ${secret}` } : {}) },
      body: JSON.stringify(body),
    });
  const create = (body: unknown, secret?: string | null) => post("/sessions", body, secret);
  return { app, sessions, post, create };
}

describe("POST /sessions", () => {
  const game = { versionId: "version-1", specHash: HASH };

  it("creates a session and reports the engine versions", async () => {
    const { sessions, create } = server();
    const res = await create({ game, mode: "play" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sessionId: string; joinCode: string; engine: unknown };
    expect(body.engine).toEqual(ENGINE_VERSIONS);
    expect(Object.values(ENGINE_VERSIONS).every((v) => /^\d+\.\d+\.\d+/.test(v))).toBe(true);
    expect(sessions.getSession(body.sessionId)?.gameId).toBe("version-1");
  });

  it("gives play sessions different secret seeds", async () => {
    const { sessions, create } = server();
    const ids = await Promise.all([1, 2, 3].map(async () => ((await (await create({ game, mode: "play" })).json()) as { sessionId: string }).sessionId));
    const seeds = new Set(ids.map((id) => sessions.getSession(id)!.seed));
    expect(seeds.size).toBe(3);
  });

  it("uses a playtest's own seed", async () => {
    const { sessions, create } = server();
    const res = await create({ game, mode: "playtest", seed: 1234 });
    const { sessionId } = (await res.json()) as { sessionId: string };
    expect(sessions.getSession(sessionId)!.seed).toBe(1234);
  });

  it("refuses a seed in play mode", async () => {
    const { create } = server();
    expect((await create({ game, mode: "play", seed: 1 })).status).toBe(400);
  });

  it("refuses a missing or wrong secret", async () => {
    const { create } = server();
    expect((await create({ game, mode: "play" }, null)).status).toBe(401);
    expect((await create({ game, mode: "play" }, "wrong-secret-wrong")).status).toBe(401);
  });

  it("refuses whatever the injected auth hook refuses", async () => {
    const seen: string[] = [];
    const { create } = server({
      specSource: stubSource,
      auth: (request) => {
        seen.push(request.headers.get("authorization") ?? "");
        return false;
      },
    });
    expect((await create({ game, mode: "play" })).status).toBe(401);
    expect(seen).toEqual([`Bearer ${SECRET}`]);
  });

  it("refuses a malformed hash", async () => {
    const { create } = server();
    expect((await create({ game: { versionId: "v", specHash: "../etc" }, mode: "play" })).status).toBe(400);
  });

  it("answers game-not-found without a spec source", async () => {
    const { create } = server({});
    expect((await create({ game, mode: "play" })).status).toBe(404);
  });

  it("won't take a spec source without auth", () => {
    expect(() => createGameServer({ specSource: stubSource })).toThrow(/auth/);
  });
});

describe("local games", () => {
  it("are off unless a loader is given", async () => {
    const { app, post } = server();
    expect((await app.request("/sessions/games")).status).toBe(404);
    expect((await post("/sessions/high-card/session", {})).status).toBe(404);
  });

  it("are served from the given loader", async () => {
    const { app, post } = server({ localGames: new SpecModuleLoader(GAMES_DIR) });
    expect(((await (await app.request("/sessions/games")).json()) as { games: string[] }).games).toContain("high-card");
    expect((await post("/sessions/high-card/session", {})).status).toBe(200);
  });
});

describe("FileSpecSource end to end", () => {
  it("creates, joins and starts a game from a specs directory", async () => {
    const { sessions, create, post } = server({ specSource: new FileSpecSource(GAMES_DIR), auth: bearerAuth(SECRET) });
    const res = await create({ game: { versionId: "high-card", specHash: HASH }, mode: "play" });
    expect(res.status).toBe(200);
    const { sessionId, joinCode } = (await res.json()) as { sessionId: string; joinCode: string };
    for (const playerId of ["alice", "bob"]) {
      expect((await post(`/sessions/${sessionId}/join`, { playerId, joinCode }, null)).status).toBe(200);
      await sessions.updatePlayerStatus(sessionId, playerId, "ready");
    }
    expect(sessions.getSession(sessionId)!.controller.currentPrompt).toBeDefined();
  });

  it("answers game-not-found for a version the directory doesn't have", async () => {
    const { create } = server({ specSource: new FileSpecSource(GAMES_DIR), auth: bearerAuth(SECRET) });
    expect((await create({ game: { versionId: "no-such-game", specHash: HASH }, mode: "play" })).status).toBe(404);
  });
});
