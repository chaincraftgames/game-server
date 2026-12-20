import { describe, expect, it } from "@jest/globals";
import {
  POLICY_CLOSE_CODE,
  TERMINAL_SEAT_ERRORS,
  WS_QUERY_PLAYER_ID,
  WS_QUERY_PLAYER_TOKEN,
  queryPath,
  wsPath,
} from "../index.js";

describe("connection paths", () => {
  it("builds the WebSocket and query paths", () => {
    expect(wsPath("abc")).toBe("/sessions/abc/ws");
    expect(queryPath("abc")).toBe("/sessions/abc/query");
  });

  it("encodes a session id with a slash or space", () => {
    expect(wsPath("a/b c")).toBe("/sessions/a%2Fb%20c/ws");
    expect(queryPath("a/b c")).toBe("/sessions/a%2Fb%20c/query");
  });
});

describe("connection constants", () => {
  it("names the WebSocket query parameters and policy close code", () => {
    expect(WS_QUERY_PLAYER_ID).toBe("playerId");
    expect(WS_QUERY_PLAYER_TOKEN).toBe("playerToken");
    expect(POLICY_CLOSE_CODE).toBe(1008);
  });

  it("lists the seat-ending error codes", () => {
    expect([...TERMINAL_SEAT_ERRORS].sort()).toEqual(
      ["player-not-joined", "session-not-found", "unauthorized"],
    );
  });
});
