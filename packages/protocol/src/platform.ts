// ---------------------------------------------------------------------------
// Platform-only REST calls: listing games, creating sessions and seating players.
// The ChainCraft platform makes these calls, not game clients; a client receives its
// session, player and token in the launch URL instead.
//
// Also the one call the other way: the events this server reports to the platform.
// ---------------------------------------------------------------------------

import { z } from "zod";

/** Response to `GET /sessions/games`. */
export interface ListGamesResponse {
  /** Ids of the games this server can host. */
  games: string[];
}

/** Seeds a session's randomness: an unsigned 32-bit integer. */
export const SeedSchema = z.number().int().min(0).max(0xffffffff);

/** Body of the local-games `POST /sessions/:gameId/session`. Development only. */
export const CreateSessionRequestSchema = z.object({
  /** Replays a run with the same randomness. Random when absent. */
  seed: SeedSchema.optional(),
});
export type CreateSessionRequest = z.infer<typeof CreateSessionRequestSchema>;

/** Engine versions a session was compiled and runs with. */
export interface EngineVersions {
  gamedef: string;
  compiler: string;
  runtime: string;
}

export interface CreateSessionResponse {
  sessionId: string;
  /** Required to join the session. */
  joinCode: string;
  /** Set by `POST /sessions`; absent from the local-games route. */
  engine?: EngineVersions;
}

/** A sha256 of the stored spec YAML, lowercase hex. */
export const SpecHashSchema = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * Body of `POST /sessions`: opens a session for one stored game version. Sent by the platform
 * with its API secret as a bearer token. The server fetches the spec by hash from
 * `GET {PLATFORM_URL}/api/internal/specs/:specHash` and checks the hash before compiling it.
 */
export const CreateVersionSessionRequestSchema = z.object({
  game: z.object({
    /** The platform's id for the version; recorded, not interpreted. */
    versionId: z.string().min(1).max(200),
    specHash: SpecHashSchema,
  }),
  mode: z.enum(["play", "playtest"]),
  /**
   * Playtest only, so a run can be reproduced: the caller picks and keeps it. Play always gets
   * a secret random seed from the server.
   */
  seed: SeedSchema.optional(),
}).refine((r) => r.seed === undefined || r.mode === "playtest", {
  message: "seed is only accepted with mode playtest",
  path: ["seed"],
});
export type CreateVersionSessionRequest = z.infer<typeof CreateVersionSessionRequestSchema>;

export const JoinSessionRequestSchema = z.object({
  playerId: z.string(),
  joinCode: z.string(),
});
export type JoinSessionRequest = z.infer<typeof JoinSessionRequestSchema>;

export interface JoinSessionResponse {
  /** Bearer token for the WebSocket and authenticated REST calls. */
  token: string;
}

/**
 * Body of the server's `POST` to the platform's events URL, sent with the shared secret as a
 * bearer token. Retried on failure, so the platform can get an event twice, or a session's
 * two events out of order.
 */
export const SessionEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("session-started"), sessionId: z.string() }),
  z.object({
    type: z.literal("session-complete"),
    sessionId: z.string(),
    /** The same outcome players get in the `complete` message. */
    outcome: z.object({
      winnerIds: z.array(z.string()).optional(),
      reason: z.string(),
    }),
  }),
]);
export type SessionEvent = z.infer<typeof SessionEventSchema>;
