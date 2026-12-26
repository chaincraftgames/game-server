// ---------------------------------------------------------------------------
// WebSocket route — game session event transport.
//
// Client connects: ws://host/sessions/:sessionId/ws?playerId=alice&playerToken=<token>
// (see wsPath and WS_QUERY_* in @chaincraftgames/protocol)
// Server → Client: ServerMessage (see @chaincraftgames/protocol)
// Client → Server: ClientMessage (Zod-validated, see @chaincraftgames/protocol)
// ---------------------------------------------------------------------------

import { createNodeWebSocket } from "@hono/node-ws";
import type { Hono } from "hono";
import { SessionManager, toErrorPayload } from "#chaincraft/session-manager.js";
import {
  ClientMessageSchema,
  POLICY_CLOSE_CODE,
  WS_QUERY_PLAYER_ID,
  WS_QUERY_PLAYER_TOKEN,
} from "@chaincraftgames/protocol";
import type {
  ErrorPayload,
  GameErrorServerMessage,
} from "@chaincraftgames/protocol";
import { WSContext } from "hono/ws";

/** Register the WebSocket route for game session events. */
export function registerWsRoute(app: Hono, sessions: SessionManager) {
  const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({
    app: app as any,
  });

  // ---------------------------------------------------------------------------
  // WebSocket route: /sessions/:sessionId/ws
  // ---------------------------------------------------------------------------
  app.get(
    "/sessions/:sessionId/ws",
    upgradeWebSocket((wsContext) => {
      const sessionId = wsContext.req.param("sessionId");
      const playerId = wsContext.req.query(WS_QUERY_PLAYER_ID);
      const playerToken = wsContext.req.query(WS_QUERY_PLAYER_TOKEN);
      // Messages can arrive before a rejected socket finishes closing.
      let authenticated = false;

      return {
        async onOpen(_evt, wsContext) {
          if (!sessionId || !playerId || !playerToken) {
            sendError(wsContext, {
              code: "invalid-request",
              message: "sessionId, playerId and playerToken required",
            });
            wsContext.close(POLICY_CLOSE_CODE, "Missing params");
            return;
          }
          let session;
          try {
            session = sessions.authenticate(sessionId, playerId, playerToken);
          } catch (e) {
            sendError(wsContext, toErrorPayload(e, "internal-error"));
            wsContext.close(POLICY_CLOSE_CODE, "Not authorized");
            return;
          }
          authenticated = true;
          try {
            await sessions.connect(session, playerId, wsContext);
          } catch (e) {
            console.error("WS connect failed", e);
            sendError(wsContext, toErrorPayload(e, "internal-error"));
          }
        },

        async onMessage(evt, wsContext) {
          if (!sessionId || !playerId) return;
          if (!authenticated) {
            sendError(wsContext, {
              code: "unauthorized",
              message: "Not authenticated",
            });
            return;
          }
          let raw: unknown;
          try {
            raw = JSON.parse(
              typeof evt.data === "string" ? evt.data : evt.data.toString(),
            );
          } catch {
            sendError(wsContext, {
              code: "invalid-request",
              message: "Malformed JSON message",
            });
            return;
          }

          // Validate incoming message against the schema
          const parsed = ClientMessageSchema.safeParse(raw);
          if (!parsed.success) {
            sendError(wsContext, {
              code: "invalid-request",
              message: `Invalid message: ${parsed.error.issues.map((i) => i.message).join(", ")}`,
            });
            return;
          }

          const msg = parsed.data;
          try {
            switch (msg.type) {
              case "player-status-update":
                await sessions.updatePlayerStatus(
                  sessionId,
                  playerId,
                  msg.data.status,
                );
                break;
              case "prompt-response":
                await sessions.submitPromptResponses(
                  sessionId,
                  playerId,
                  msg.data.promptId,
                  msg.data.responses,
                );
                break;
              case "undo":
                await sessions.undo(sessionId, playerId, msg.data.promptId);
                break;
              case "resync":
                await sessions.resync(sessionId, playerId, wsContext);
                break;
              default:
                msg satisfies never;
            }
          } catch (e) {
            const payload = toErrorPayload(e, "internal-error");
            if (payload.code === "internal-error")
              console.error("WS message failed", e);
            sendError(wsContext, payload);
          }
        },

        onClose(_evt, wsContext) {
          if (sessionId && playerId) {
            sessions.disconnect(sessionId, playerId, wsContext);
          }
        },
      };
    }),
  );

  return { injectWebSocket };
}

function sendError(ws: WSContext, error: ErrorPayload) {
  ws.send(
    JSON.stringify({
      type: "error",
      data: error,
    } satisfies GameErrorServerMessage),
  );
}
