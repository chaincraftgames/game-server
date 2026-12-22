import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { jest } from "@jest/globals";
import { PlatformSpecSource } from "#chaincraft/platform/spec-source.js";
import { platformFromEnv } from "#chaincraft/platform/config.js";

const SPEC = readFileSync(fileURLToPath(new URL("../../../games/high-card.yaml", import.meta.url)), "utf8");
const HASH = createHash("sha256").update(SPEC).digest("hex");
const ref = { versionId: "version-1", specHash: HASH };

/** A platform answering `status` with `body`; records each fetched URL and auth header. */
function platform(status = 200, body = SPEC) {
  const calls: { url: string; auth: string | null }[] = [];
  const fetchStub = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), auth: new Headers(init?.headers).get("authorization") });
    return new Response(status === 404 ? "" : body, { status });
  });
  const source = new PlatformSpecSource({
    platformUrl: "https://web.example/",
    secret: "events-secret",
    fetch: fetchStub as unknown as typeof fetch,
  });
  return { source, calls };
}

describe("PlatformSpecSource", () => {
  it("fetches the stored bytes by hash with the secret", async () => {
    const { source, calls } = platform();
    expect(new TextDecoder().decode((await source.get(ref))!)).toBe(SPEC);
    expect(calls).toEqual([
      { url: `https://web.example/api/internal/specs/${HASH}`, auth: "Bearer events-secret" },
    ]);
  });

  it("returns null for an unknown hash", async () => {
    expect(await platform(404).source.get(ref)).toBeNull();
  });

  it("throws when the platform fails", async () => {
    await expect(platform(500).source.get(ref)).rejects.toThrow(/500/);
  });
});

describe("platformFromEnv", () => {
  const full = {
    PLATFORM_URL: "https://web.example",
    PLATFORM_EVENTS_URL: "https://web.example/api/game-server/events",
    PLATFORM_EVENTS_SECRET: "events-secret",
    PLATFORM_API_SECRET: "api-secret-api-secret",
  };

  it("builds no adapters without platform variables", () => {
    expect(platformFromEnv({})).toEqual({});
  });

  it("builds the spec source, auth and event sink", () => {
    const options = platformFromEnv(full);
    expect(options.specSource).toBeInstanceOf(PlatformSpecSource);
    expect(typeof options.auth).toBe("function");
    expect(typeof options.eventSink).toBe("function");
  });

  it("refuses incomplete or unsafe settings", () => {
    expect(() => platformFromEnv({ ...full, PLATFORM_EVENTS_SECRET: undefined })).toThrow(/PLATFORM_EVENTS_SECRET/);
    expect(() => platformFromEnv({ ...full, PLATFORM_API_SECRET: "short" })).toThrow(/PLATFORM_API_SECRET/);
    expect(() => platformFromEnv({ PLATFORM_API_SECRET: full.PLATFORM_API_SECRET })).toThrow(/PLATFORM_URL/);
    expect(() => platformFromEnv({ ...full, PLATFORM_URL: "http://web.example" })).toThrow(/https/);
  });
});
