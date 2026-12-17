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

export const CreateSessionRequestSchema = z.object({});
export type CreateSessionRequest = z.infer<typeof CreateSessionRequestSchema>;

export interface CreateSessionResponse {
  sessionId: string;
  /** Required to join the session. */
  joinCode: string;
}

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
