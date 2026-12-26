// ---------------------------------------------------------------------------
// createGameServer — builds the server from the adapters its host supplies.
// Platform-agnostic: a host brings its own spec source, auth and event sink.
// ---------------------------------------------------------------------------

import type { AddressInfo } from "node:net";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import type { SessionEvent } from "@chaincraftgames/protocol/host";
import type { CreateSessionAuth } from "#chaincraft/auth.js";
import type { ModuleLoader } from "#chaincraft/module-loader.js";
import { SessionManager } from "#chaincraft/session-manager.js";
import { SpecLoader } from "#chaincraft/spec-source.js";
import type { SpecSource } from "#chaincraft/spec-source.js";
import { createSessionRoutes } from "#chaincraft/routes/sessions.js";
import { registerWsRoute } from "#chaincraft/routes/ws.js";

/** Told when a game starts and when it ends. Must not throw. */
export type EventSink = (event: SessionEvent) => void;

export interface GameServerOptions {
  /** Serves `POST /sessions` from this source. Without it, that route answers `game-not-found`. */
  specSource?: SpecSource;
  /** Required with `specSource`: decides who may create sessions. */
  auth?: CreateSessionAuth;
  eventSink?: EventSink;
  /** Serves the unauthenticated `GET /sessions/games` and `POST /sessions/:gameId/session`. Development only. */
  localGames?: ModuleLoader;
  /** Origins allowed by CORS. Default: none. */
  corsOrigins?: string[];
  /** Compiled modules kept in memory. Default 50. */
  maxCachedModules?: number;
}

export function createGameServer(options: GameServerOptions = {}) {
  const { specSource, auth, eventSink, localGames, corsOrigins = [], maxCachedModules } = options;
  if (specSource && !auth) throw new Error("specSource needs auth, or anyone could create sessions");

  const app = new Hono();
  const sessions = new SessionManager(eventSink);

  app.use("*", cors({ origin: corsOrigins }));
  app.get("/health", async (c) =>
    c.json({ status: "ok", games: localGames ? await localGames.listGames() : [] }),
  );
  app.route(
    "/sessions",
    createSessionRoutes(sessions, {
      localGames,
      create:
        specSource && auth
          ? { loader: new SpecLoader(specSource, { maxEntries: maxCachedModules }), auth }
          : undefined,
    }),
  );
  const { injectWebSocket } = registerWsRoute(app, sessions);

  return {
    app,
    sessions,
    /** Starts listening on `port` with WebSocket support. */
    listen(port: number, onListening?: (info: AddressInfo) => void) {
      const server = serve({ fetch: app.fetch, port }, onListening);
      injectWebSocket(server);
      return server;
    },
  };
}

export type GameServer = ReturnType<typeof createGameServer>;
