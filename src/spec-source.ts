// ---------------------------------------------------------------------------
// SpecSource — where the server gets a game version's spec. SpecLoader turns what
// a source returns into a CompiledGameModule.
//
// The loader checks that the spec's sha256 equals the hash it was asked for, so a
// source needn't be trusted. It then validates the spec and assembles the module
// in-process. Modules are cached by hash: a hash always names the same spec, so a
// cached module never goes stale.
// ---------------------------------------------------------------------------

import { createHash } from "node:crypto";
import { load } from "js-yaml";
import { validate } from "@chaincraftgames/gamedef/validator";
import type { ModularGameSpec } from "@chaincraftgames/gamedef";
import { assembleModule } from "@chaincraftgames/compiler";
import type { CompiledGameModule } from "@chaincraftgames/runtime";
import { SpecHashSchema } from "@chaincraftgames/protocol/host";
import { SessionError } from "#chaincraft/session-manager.js";

/** Specs are small; anything bigger is refused before it is hashed or parsed. */
const MAX_SPEC_BYTES = 2_000_000;

/** Names one stored game version. `specHash` is the sha256 (hex) of its spec. */
export interface SpecRef {
  versionId: string;
  specHash: string;
}

export interface SpecSource {
  /**
   * Returns the version's spec exactly as stored: one UTF-8 YAML document.
   * Returns `null` when there is no such version; throws on any other failure.
   */
  get(ref: SpecRef): Promise<Uint8Array | null>;
}

export class SpecLoader {
  private readonly cache = new Map<string, Promise<CompiledGameModule>>();
  private readonly maxEntries: number;

  /** `maxEntries`: compiled modules kept in memory. */
  constructor(
    private readonly source: SpecSource,
    options: { maxEntries?: number } = {},
  ) {
    this.maxEntries = options.maxEntries ?? 50;
  }

  /**
   * Returns the compiled module for `ref`, getting and compiling its spec on a miss.
   *
   * @throws {SessionError} `invalid-request` for a malformed hash; `game-not-found` when
   *   the source has no such spec; `internal-error` when it can't be read, doesn't match
   *   the hash or doesn't compile.
   */
  load(ref: SpecRef): Promise<CompiledGameModule> {
    const { specHash } = ref;
    if (!SpecHashSchema.safeParse(specHash).success)
      return Promise.reject(new SessionError("invalid-request", "specHash must be a sha256 hex digest"));
    const hit = this.cache.get(specHash);
    if (hit) {
      // Re-insert so the least recently used entry is first in the map.
      this.cache.delete(specHash);
      this.cache.set(specHash, hit);
      return hit;
    }
    const pending = this.getAndCompile(ref);
    this.cache.set(specHash, pending);
    // A failure isn't cached: the next request tries again.
    pending.catch(() => {
      if (this.cache.get(specHash) === pending) this.cache.delete(specHash);
    });
    while (this.cache.size > this.maxEntries) {
      this.cache.delete(this.cache.keys().next().value!);
    }
    return pending;
  }

  private async getAndCompile(ref: SpecRef): Promise<CompiledGameModule> {
    const { specHash } = ref;
    let body: Uint8Array | null;
    try {
      body = await this.source.get(ref);
    } catch (e) {
      throw new SessionError("internal-error", `Could not get spec ${specHash}: ${(e as Error).message}`);
    }
    if (!body) throw new SessionError("game-not-found", `No spec ${specHash}`);

    if (body.length > MAX_SPEC_BYTES) throw new SessionError("internal-error", `Spec ${specHash} is too large`);
    const actual = createHash("sha256").update(body).digest("hex");
    if (actual !== specHash) {
      throw new SessionError("internal-error", `Spec ${specHash} doesn't match its hash (got ${actual})`);
    }

    let raw: unknown;
    try {
      raw = load(new TextDecoder().decode(body));
    } catch (e) {
      throw new SessionError("internal-error", `Spec ${specHash} isn't valid YAML: ${(e as Error).message}`);
    }
    const result = validate(raw);
    if (!result.valid) {
      throw new SessionError("internal-error", `Spec ${specHash} failed validation`);
    }
    try {
      return assembleModule(result.spec as ModularGameSpec, specHash);
    } catch (e) {
      throw new SessionError("internal-error", `Spec ${specHash} failed to compile: ${(e as Error).message}`);
    }
  }
}
