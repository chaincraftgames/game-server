import { describe, expect, it } from "@jest/globals";
import {
  ClientMessageSchema,
  ClientPromptResponseMessage,
  ClientResyncMessage,
  ClientUndoMessage,
  MAX_PROMPT_RESPONSES,
  PlayerStatusUpdateMessage,
  QueryRequestSchema,
} from "../index.js";
import { SessionEventSchema } from "../host.js";

const statusUpdate = { type: "player-status-update", data: { id: "p1", status: "ready" } };
const promptResponse = { type: "prompt-response", data: { promptId: 1, responses: ["piece-1"] } };
const undo = { type: "undo", data: { promptId: 1 } };

const tooManyResponses = Array.from({ length: MAX_PROMPT_RESPONSES + 1 }, (_, i) => i);
const maxResponses = Array.from({ length: MAX_PROMPT_RESPONSES }, (_, i) => i);

describe("PlayerStatusUpdateMessage", () => {
  it("parses a valid message", () => {
    expect(PlayerStatusUpdateMessage.safeParse(statusUpdate).success).toBe(true);
    expect(ClientMessageSchema.safeParse(statusUpdate).success).toBe(true);
  });

  it("rejects a wrong type", () => {
    const msg = { ...statusUpdate, type: "undo" };
    expect(PlayerStatusUpdateMessage.safeParse(msg).success).toBe(false);
  });

  it("rejects an unknown status", () => {
    const msg = { ...statusUpdate, data: { id: "p1", status: "idle" } };
    expect(PlayerStatusUpdateMessage.safeParse(msg).success).toBe(false);
    expect(ClientMessageSchema.safeParse(msg).success).toBe(false);
  });
});

describe("ClientPromptResponseMessage", () => {
  it("parses a valid message", () => {
    expect(ClientPromptResponseMessage.safeParse(promptResponse).success).toBe(true);
    expect(ClientMessageSchema.safeParse(promptResponse).success).toBe(true);
  });

  it("accepts exactly MAX_PROMPT_RESPONSES responses", () => {
    const msg = { ...promptResponse, data: { promptId: 1, responses: maxResponses } };
    expect(ClientPromptResponseMessage.safeParse(msg).success).toBe(true);
  });

  it("rejects a wrong type", () => {
    const msg = { ...promptResponse, type: "undo-response" };
    expect(ClientPromptResponseMessage.safeParse(msg).success).toBe(false);
    expect(ClientMessageSchema.safeParse(msg).success).toBe(false);
  });

  it("rejects a missing promptId", () => {
    const msg = { ...promptResponse, data: { responses: ["piece-1"] } };
    expect(ClientPromptResponseMessage.safeParse(msg).success).toBe(false);
    expect(ClientMessageSchema.safeParse(msg).success).toBe(false);
  });

  it("rejects more than MAX_PROMPT_RESPONSES responses", () => {
    const msg = { ...promptResponse, data: { promptId: 1, responses: tooManyResponses } };
    expect(ClientPromptResponseMessage.safeParse(msg).success).toBe(false);
    expect(ClientMessageSchema.safeParse(msg).success).toBe(false);
  });

  it("rejects empty responses", () => {
    const msg = { ...promptResponse, data: { promptId: 1, responses: [] } };
    expect(ClientPromptResponseMessage.safeParse(msg).success).toBe(false);
  });

  it("rejects a non-positive or non-integer promptId", () => {
    for (const promptId of [0, -1, 1.5, "1"]) {
      const msg = { ...promptResponse, data: { promptId, responses: ["piece-1"] } };
      expect(ClientPromptResponseMessage.safeParse(msg).success).toBe(false);
    }
  });
});

describe("ClientUndoMessage", () => {
  it("parses a valid message", () => {
    expect(ClientUndoMessage.safeParse(undo).success).toBe(true);
    expect(ClientMessageSchema.safeParse(undo).success).toBe(true);
  });

  it("rejects a wrong type", () => {
    const msg = { ...undo, type: "redo" };
    expect(ClientUndoMessage.safeParse(msg).success).toBe(false);
    expect(ClientMessageSchema.safeParse(msg).success).toBe(false);
  });

  it("rejects a missing promptId", () => {
    const msg = { ...undo, data: {} };
    expect(ClientUndoMessage.safeParse(msg).success).toBe(false);
    expect(ClientMessageSchema.safeParse(msg).success).toBe(false);
  });
});

describe("ClientResyncMessage", () => {
  it("parses with or without data", () => {
    for (const msg of [{ type: "resync" }, { type: "resync", data: {} }]) {
      expect(ClientResyncMessage.safeParse(msg).success).toBe(true);
      expect(ClientMessageSchema.safeParse(msg).success).toBe(true);
    }
  });

  it("strips unknown keys in data, like the other schemas", () => {
    const parsed = ClientMessageSchema.safeParse({ type: "resync", data: { junk: 1 } });
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data).toEqual({ type: "resync", data: {} });
  });

  it("rejects a non-object data", () => {
    expect(ClientMessageSchema.safeParse({ type: "resync", data: 1 }).success).toBe(false);
  });
});

describe("SessionEventSchema session-aborted", () => {
  const aborted = { type: "session-aborted", sessionId: "s1", reason: "internal-error" };

  it("parses a valid event", () => {
    expect(SessionEventSchema.parse(aborted)).toEqual(aborted);
  });

  it("rejects a free-text or missing reason", () => {
    for (const reason of ["TypeError: x is undefined", undefined]) {
      expect(SessionEventSchema.safeParse({ ...aborted, reason }).success).toBe(false);
    }
  });
});

describe("QueryRequestSchema", () => {
  const query = { promptId: 1, queries: [{ responses: ["piece-1"] }] };

  it("parses a valid request", () => {
    expect(QueryRequestSchema.safeParse(query).success).toBe(true);
  });

  it("rejects a missing promptId", () => {
    expect(QueryRequestSchema.safeParse({ queries: query.queries }).success).toBe(false);
  });

  it("rejects a query with more than MAX_PROMPT_RESPONSES responses", () => {
    const req = { promptId: 1, queries: [{ responses: tooManyResponses }] };
    expect(QueryRequestSchema.safeParse(req).success).toBe(false);
  });
});
