import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { FileSpecSource } from "#chaincraft/file-spec-source.js";
import { SpecLoader } from "#chaincraft/spec-source.js";
import type { SpecRef, SpecSource } from "#chaincraft/spec-source.js";

const GAMES_DIR = fileURLToPath(new URL("../../games", import.meta.url));
const SPEC = readFileSync(`${GAMES_DIR}/high-card.yaml`, "utf8");
const HASH = createHash("sha256").update(SPEC).digest("hex");
const ref = { versionId: "version-1", specHash: HASH };

/** A source serving `specs` by hash; records each ref it was asked for. */
function stubSource(specs: Record<string, string> = { [HASH]: SPEC }) {
  const calls: SpecRef[] = [];
  const source: SpecSource = {
    async get(r) {
      calls.push(r);
      const body = specs[r.specHash];
      return body === undefined ? null : new TextEncoder().encode(body);
    },
  };
  return { source, calls };
}

describe("SpecLoader", () => {
  it("passes the ref to the source and caches the module by hash", async () => {
    const { source, calls } = stubSource();
    const loader = new SpecLoader(source);
    const first = await loader.load(ref);
    expect(await loader.load(ref)).toBe(first);
    expect(calls).toEqual([ref]);
  });

  it("refuses a spec whose bytes don't match the hash", async () => {
    const wrong = "a".repeat(64);
    const loader = new SpecLoader(stubSource({ [wrong]: SPEC }).source);
    await expect(loader.load({ ...ref, specHash: wrong })).rejects.toMatchObject({ errorType: "internal-error" });
  });

  it("reports a missing spec as game-not-found and doesn't cache the failure", async () => {
    const { source, calls } = stubSource({});
    const loader = new SpecLoader(source);
    await expect(loader.load(ref)).rejects.toMatchObject({ errorType: "game-not-found" });
    await expect(loader.load(ref)).rejects.toMatchObject({ errorType: "game-not-found" });
    expect(calls).toHaveLength(2);
  });

  it("reports a failing source as internal-error", async () => {
    const loader = new SpecLoader({ get: () => Promise.reject(new Error("disk on fire")) });
    await expect(loader.load(ref)).rejects.toMatchObject({
      errorType: "internal-error",
      message: expect.stringContaining("disk on fire"),
    });
  });

  it("refuses a spec that fails validation", async () => {
    const bad = "metadata: 42\n";
    const hash = createHash("sha256").update(bad).digest("hex");
    const loader = new SpecLoader(stubSource({ [hash]: bad }).source);
    await expect(loader.load({ ...ref, specHash: hash })).rejects.toMatchObject({ errorType: "internal-error" });
  });

  it("refuses a malformed hash without asking the source", async () => {
    const { source, calls } = stubSource();
    await expect(new SpecLoader(source).load({ ...ref, specHash: "../etc" })).rejects.toMatchObject({
      errorType: "invalid-request",
    });
    expect(calls).toHaveLength(0);
  });
});

describe("FileSpecSource", () => {
  const files = new FileSpecSource(GAMES_DIR);

  it("reads <versionId>.yaml byte for byte", async () => {
    expect(new TextDecoder().decode((await files.get({ versionId: "high-card", specHash: HASH }))!)).toBe(SPEC);
  });

  it("returns null for a missing file or an unsafe version id", async () => {
    expect(await files.get({ versionId: "no-such-game", specHash: HASH })).toBeNull();
    expect(await files.get({ versionId: "../games/high-card", specHash: HASH })).toBeNull();
    expect(await files.get({ versionId: ".hidden", specHash: HASH })).toBeNull();
  });
});
