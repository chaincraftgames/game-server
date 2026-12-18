import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { jest } from "@jest/globals";
import { RemoteSpecLoader } from "#chaincraft/remote-spec-loader.js";
import { SessionManager } from "#chaincraft/session-manager.js";
import { SpecModuleLoader } from "#chaincraft/spec-module-loader.js";
import { createSessionRoutes, ENGINE_VERSIONS } from "#chaincraft/routes/sessions.js";

const GAMES_DIR = fileURLToPath(new URL("../../games", import.meta.url));
const SPEC = readFileSync(`${GAMES_DIR}/high-card.yaml`, "utf8");
const HASH = createHash("sha256").update(SPEC).digest("hex");
const SECRET = "api-secret-api-secret";

/** A fake platform serving `specs` by hash; records each fetched URL and auth header. */
function platform(specs: Record<string, string> = { [HASH]: SPEC }) {
  const calls: { url: string; auth: string | null }[] = [];
  const fetchStub = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, auth: new Headers(init?.headers).get("authorization") });
    const body = specs[url.split("/").pop()!];
    return body === undefined ? new Response("", { status: 404 }) : new Response(body);
  });
  const loader = new RemoteSpecLoader({
    platformUrl: "https://web.example/",
    secret: "events-secret",
    fetch: fetchStub as unknown as typeof fetch,
  });
  return { loader, calls };
}

describe("RemoteSpecLoader", () => {
  it("fetches by hash with the secret and caches the module", async () => {
    const { loader, calls } = platform();
    const first = await loader.load(HASH);
    expect(await loader.load(HASH)).toBe(first);
    expect(calls).toEqual([
      { url: `https://web.example/api/internal/specs/${HASH}`, auth: "Bearer events-secret" },
    ]);
  });

  it("refuses a spec whose body doesn't match the hash", async () => {
    const wrong = "a".repeat(64);
    const { loader } = platform({ [wrong]: SPEC });
    await expect(loader.load(wrong)).rejects.toMatchObject({ errorType: "internal-error" });
  });

  it("reports an unknown hash as game-not-found and doesn't cache the failure", async () => {
    const { loader, calls } = platform({});
    await expect(loader.load(HASH)).rejects.toMatchObject({ errorType: "game-not-found" });
    await expect(loader.load(HASH)).rejects.toMatchObject({ errorType: "game-not-found" });
    expect(calls).toHaveLength(2);
  });

  it("refuses a spec that fails validation", async () => {
    const bad = "metadata: 42\n";
    const hash = createHash("sha256").update(bad).digest("hex");
    const { loader } = platform({ [hash]: bad });
    await expect(loader.load(hash)).rejects.toMatchObject({ errorType: "internal-error" });
  });
});

describe("POST /sessions", () => {
  function app(localGames = true) {
    const { loader } = platform();
    const sessions = new SessionManager();
    const routes = createSessionRoutes(new SpecModuleLoader(GAMES_DIR), sessions, {
      localGames,
      platform: { loader, apiSecret: SECRET },
    });
    const post = (body: unknown, secret: string | null = SECRET) =>
      routes.request("/", {
        method: "POST",
        headers: { "content-type": "application/json", ...(secret ? { authorization: `Bearer ${secret}` } : {}) },
        body: JSON.stringify(body),
      });
    return { routes, sessions, post };
  }
  const game = { versionId: "version-1", specHash: HASH };

  it("creates a session and reports the engine versions", async () => {
    const { sessions, post } = app();
    const res = await post({ game, mode: "play" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sessionId: string; joinCode: string; engine: unknown };
    expect(body.engine).toEqual(ENGINE_VERSIONS);
    expect(Object.values(ENGINE_VERSIONS).every((v) => /^\d+\.\d+\.\d+/.test(v))).toBe(true);
    expect(sessions.getSession(body.sessionId)?.gameId).toBe("version-1");
  });

  it("gives play sessions different secret seeds", async () => {
    const { sessions, post } = app();
    const ids = await Promise.all([1, 2, 3].map(async () => ((await (await post({ game, mode: "play" })).json()) as { sessionId: string }).sessionId));
    const seeds = new Set(ids.map((id) => sessions.getSession(id)!.seed));
    expect(seeds.size).toBe(3);
  });

  it("uses a playtest's own seed", async () => {
    const { sessions, post } = app();
    const res = await post({ game, mode: "playtest", seed: 1234 });
    const { sessionId } = (await res.json()) as { sessionId: string };
    expect(sessions.getSession(sessionId)!.seed).toBe(1234);
  });

  it("refuses a seed in play mode", async () => {
    const { post } = app();
    expect((await post({ game, mode: "play", seed: 1 })).status).toBe(400);
  });

  it("refuses a missing or wrong secret", async () => {
    const { post } = app();
    expect((await post({ game, mode: "play" }, null)).status).toBe(401);
    expect((await post({ game, mode: "play" }, "wrong-secret-wrong")).status).toBe(401);
  });

  it("refuses a malformed hash", async () => {
    const { post } = app();
    expect((await post({ game: { versionId: "v", specHash: "../etc" }, mode: "play" })).status).toBe(400);
  });

  it("switches the local games routes off", async () => {
    const { routes } = app(false);
    expect((await routes.request("/games")).status).toBe(404);
    expect((await routes.request("/high-card/session", { method: "POST", body: "{}" })).status).toBe(404);
  });
});
