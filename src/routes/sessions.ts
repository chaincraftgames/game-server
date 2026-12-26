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
import { QueryRequestSchema } from "@chaincraftgames/protocol";
import type {
  QueryResponse,
  ServerErrorResponse,
  SessionErrorType,
} from "@chaincraftgames/protocol";
import { GAMEDEF_VERSION } from "@chaincraftgames/gamedef";
import { COMPILER_VERSION } from "@chaincraftgames/compiler";
import { RUNTIME_VERSION } from "@chaincraftgames/runtime";
import {
  CreateSessionRequestSchema,
  CreateVersionSessionRequestSchema,
  JoinSessionRequestSchema,
} from "@chaincraftgames/protocol/host";
import type { CreateSessionAuth } from "#chaincraft/auth.js";
import type { SpecLoader } from "#chaincraft/spec-source.js";
import type {
  CreateSessionResponse,
  JoinSessionResponse,
  ListGamesResponse,
} from "@chaincraftgames/protocol/host";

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

export interface SessionRouteOptions {
  /** Serves `POST /`: stored game versions, compiled by `loader`; `auth` decides who may create. */
  create?: { loader: SpecLoader; auth: CreateSessionAuth };
  /** Serves `GET /games` and `POST /:gameId/session` from this loader, unauthenticated. Development only. */
  localGames?: ModuleLoader;
}

export function createSessionRoutes(
  sessions: SessionManager,
  options: SessionRouteOptions = {},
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
  // REST route: POST / — Create a session for a stored game version.
  // ---------------------------------------------------------------------------
  app.post("/", async (c) => {
    const create = options.create;
    if (!create)
      throw new SessionError("game-not-found", "This server has no spec source configured");
    if (!(await create.auth(c.req.raw)))
      throw new SessionError("unauthorized", "Not allowed to create sessions");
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
    const module = await create.loader.load(game);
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
  const requireLocalGames = createMiddleware<{ Variables: { loader: ModuleLoader } }>(async (c, next) => {
    if (!options.localGames)
      throw new SessionError("game-not-found", "Local games are disabled on this server");
    c.set("loader", options.localGames);
    await next();
  });

  // ---------------------------------------------------------------------------
  // REST route: GET /games — List available games.
  // ---------------------------------------------------------------------------
  app.get("/games", requireLocalGames, async (c) => {
    const games = await c.get("loader").listGames();
    return c.json({ games } satisfies ListGamesResponse);
  });

  // ---------------------------------------------------------------------------
  // REST route: POST / - Create a new game session.
  // ---------------------------------------------------------------------------
  app.post("/:gameId/session", requireLocalGames, async (c) => {
    const { gameId } = c.req.param();
    const loader = c.get("loader");

    // Allowlist check also keeps gameId from reaching the loader's file path unvetted.
    if (!(await loader.listGames()).includes(gameId)) {
      throw new SessionError("game-not-found", `Game "${gameId}" not found`);
    }
    const module = await loader.load(gameId);
    const body = await c.req.json().catch(() => {
      throw new SessionError("invalid-request", "Malformed JSON body");
    });
    const parsed = CreateSessionRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new SessionError(
        "invalid-request",
        parsed.error.issues.map((i) => i.message).join(", "),
      );
    }
    const { seed } = parsed.data;
    const session = await sessions.createSession(gameId, module, seed !== undefined ? { seed } : {});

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
