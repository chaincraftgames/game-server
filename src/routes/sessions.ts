// ---------------------------------------------------------------------------
// REST routes — session lifecycle
// ---------------------------------------------------------------------------

import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ModuleLoader } from "../module-loader.js";
import {
  SessionManager,
  SessionError,
  toErrorPayload,
} from "#chaincraft/session-manager.js";
import type { HostedSession } from "#chaincraft/session-manager.js";
import { QueryRequestSchema } from "@chaincraft/protocol";
import type {
  QueryResponse,
  ServerErrorResponse,
  SessionErrorType,
} from "@chaincraft/protocol";
import { timingSafeEqual } from "node:crypto";
import { GAMEDEF_VERSION } from "@chaincraft/gamedef";
import { COMPILER_VERSION } from "@chaincraft/compiler";
import { RUNTIME_VERSION } from "@chaincraft/runtime";
import {
  CreateVersionSessionRequestSchema,
  JoinSessionRequestSchema,
} from "@chaincraft/protocol/platform";
import type { RemoteSpecLoader } from "#chaincraft/remote-spec-loader.js";
import type {
  CreateSessionResponse,
  JoinSessionResponse,
  ListGamesResponse,
} from "@chaincraft/protocol/platform";

function httpStatusFor(code: SessionErrorType): ContentfulStatusCode {
  switch (code) {
    case "session-not-found":
    case "game-not-found":
      return 404;
    case "unauthorized":
      return 401;
    case "internal-error":
      return 500;
    default:
      return 400;
  }
}

/** Engine versions this server compiles and runs games with. */
export const ENGINE_VERSIONS = {
  gamedef: GAMEDEF_VERSION,
  compiler: COMPILER_VERSION,
  runtime: RUNTIME_VERSION,
} as const;

/** Compares two secrets in constant time. */
function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface SessionRouteOptions {
  /** Serves `POST /sessions`: games stored on the platform, fetched by hash. */
  platform?: { loader: RemoteSpecLoader; apiSecret: string };
  /** Serves `GET /games` and `POST /:gameId/session` from the local games directory. Development only. */
  localGames?: boolean;
}

export function createSessionRoutes(
  loader: ModuleLoader,
  sessions: SessionManager,
  options: SessionRouteOptions = { localGames: true },
) {
  const app = new Hono();

  app.onError((e, c) => {
    const payload = toErrorPayload(e, "internal-error");
    if (payload.code === "internal-error")
      console.error("REST request failed", e);
    return c.json(
      { error: payload } satisfies ServerErrorResponse,
      httpStatusFor(payload.code),
    );
  });

  // ---------------------------------------------------------------------------
  // REST route: POST / — Create a session for a game version stored on the platform.
  // ---------------------------------------------------------------------------
  app.post("/", async (c) => {
    const platform = options.platform;
    if (!platform)
      throw new SessionError("game-not-found", "This server has no platform configured");
    const header = c.req.header("Authorization") ?? "";
    const given = header.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : "";
    if (!given || !sameSecret(given, platform.apiSecret))
      throw new SessionError("unauthorized", "Platform API secret required");
    const body = await c.req.json().catch(() => {
      throw new SessionError("invalid-request", "Malformed JSON body");
    });
    const parsed = CreateVersionSessionRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new SessionError(
        "invalid-request",
        parsed.error.issues.map((i) => i.message).join(", "),
      );
    }
    const { game, mode, seed } = parsed.data;
    const module = await platform.loader.load(game.specHash);
    const session = await sessions.createSession(game.versionId, module, {
      // Play always gets a fresh secret seed; the schema refuses a seed outside playtest.
      ...(mode === "playtest" && seed !== undefined ? { seed } : {}),
      engine: ENGINE_VERSIONS,
    });
    return c.json({
      sessionId: session.id,
      joinCode: session.joinCode,
      engine: ENGINE_VERSIONS,
    } satisfies CreateSessionResponse);
  });

  /** Refuses the local-games routes when they are switched off. */
  const requireLocalGames = createMiddleware(async (_c, next) => {
    if (!options.localGames)
      throw new SessionError("game-not-found", "Local games are disabled on this server");
    await next();
  });

  // ---------------------------------------------------------------------------
  // REST route: GET /games — List available games.
  // ---------------------------------------------------------------------------
  app.get("/games", requireLocalGames, async (c) => {
    const games = await loader.listGames();
    return c.json({ games } satisfies ListGamesResponse);
  });

  // ---------------------------------------------------------------------------
  // REST route: POST / - Create a new game session.
  // ---------------------------------------------------------------------------
  app.post("/:gameId/session", requireLocalGames, async (c) => {
    const { gameId } = c.req.param();

    // Allowlist check also keeps gameId from reaching the loader's file path unvetted.
    if (!(await loader.listGames()).includes(gameId)) {
      throw new SessionError("game-not-found", `Game "${gameId}" not found`);
    }
    const module = await loader.load(gameId);
    const session = await sessions.createSession(gameId, module);

    return c.json({
      sessionId: session.id,
      joinCode: session.joinCode,
    } satisfies CreateSessionResponse);
  });

  // ---------------------------------------------------------------------------
  // REST route: POST /:sessionId/join — Join a session, returns player token.
  // ---------------------------------------------------------------------------
  app.post("/:sessionId/join", async (c) => {
    const { sessionId } = c.req.param();
    const body = await c.req.json().catch(() => {
      throw new SessionError("invalid-request", "Malformed JSON body");
    });
    const parsed = JoinSessionRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new SessionError(
        "invalid-request",
        parsed.error.issues.map((i) => i.message).join(", "),
      );
    }
    const { playerId, joinCode } = parsed.data;
    const session = sessions.getSession(sessionId);
    if (!session)
      throw new SessionError("session-not-found", "Session not found");
    const token = await sessions.join(session, joinCode, playerId);
    return c.json({ token } satisfies JoinSessionResponse);
  });

  /** Resolves `Authorization: Bearer <player token>` to the session and player. */
  const requirePlayer = createMiddleware<{
    Variables: { session: HostedSession; playerId: string };
  }>(async (c, next) => {
    const header = c.req.header("Authorization");
    const token = header?.startsWith("Bearer ")
      ? header.slice("Bearer ".length).trim()
      : "";
    if (!token)
      throw new SessionError("unauthorized", "Bearer player token required");
    const { session, playerId } = sessions.authenticateToken(
      c.req.param("sessionId") ?? "",
      token,
    );
    c.set("session", session);
    c.set("playerId", playerId);
    await next();
  });

  // ---------------------------------------------------------------------------
  // REST route: POST /:sessionId/query — What would each response sequence lead to?
  // ---------------------------------------------------------------------------
  app.post("/:sessionId/query", requirePlayer, async (c) => {
    const body = await c.req.json().catch(() => {
      throw new SessionError("invalid-request", "Malformed JSON body");
    });
    const parsed = QueryRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new SessionError(
        "invalid-request",
        parsed.error.issues.map((i) => i.message).join(", "),
      );
    }
    const results = await sessions.queryResponses(
      c.get("session"),
      c.get("playerId"),
      parsed.data.promptId,
      parsed.data.queries.map((q) => q.responses),
    );
    return c.json({ results } satisfies QueryResponse);
  });

  return app;
}
