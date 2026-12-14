// ---------------------------------------------------------------------------
// Platform-only REST calls: listing games, creating sessions and seating players.
// The ChainCraft platform makes these calls, not game clients; a client receives its
// session, player and token in the launch URL instead.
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
