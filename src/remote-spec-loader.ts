// ---------------------------------------------------------------------------
// RemoteSpecLoader — loads a game version from the platform by spec hash.
//
// Fetches the stored spec YAML, checks that its sha256 equals the hash it was asked
// for, validates it and assembles a CompiledGameModule in-process, like
// SpecModuleLoader does for local files. Modules are cached by hash: a hash always
// names the same spec, so a cached module never goes stale.
// ---------------------------------------------------------------------------

import { createHash } from "node:crypto";
import { load } from "js-yaml";
import { validate } from "@chaincraft/gamedef/validator";
import type { ModularGameSpec } from "@chaincraft/gamedef";
import { assembleModule } from "@chaincraft/compiler";
import type { CompiledGameModule } from "@chaincraft/runtime";
import { SessionError } from "#chaincraft/session-manager.js";

const TIMEOUT_MS = 10_000;
/** Specs are small; anything bigger is refused before it is hashed or parsed. */
const MAX_SPEC_BYTES = 2_000_000;

export interface RemoteSpecLoaderOptions {
  /** Platform base URL, e.g. https://chaincraft.example. */
  platformUrl: string;
  /** Sent as a bearer token on every fetch. */
  secret: string;
  /** Compiled modules kept in memory. */
  maxEntries?: number;
  fetch?: typeof fetch;
}

export class RemoteSpecLoader {
  private readonly cache = new Map<string, Promise<CompiledGameModule>>();
  private readonly maxEntries: number;
  private readonly fetch: typeof fetch;

  constructor(private readonly options: RemoteSpecLoaderOptions) {
    this.maxEntries = options.maxEntries ?? 50;
    this.fetch = options.fetch ?? fetch;
  }

  /**
   * Returns the compiled module for `specHash`, fetching and compiling it on a miss.
   *
   * @throws {SessionError} `game-not-found` when the platform has no such spec;
   *   `internal-error` when it can't be fetched, doesn't match the hash or doesn't compile.
   */
  load(specHash: string): Promise<CompiledGameModule> {
    const hit = this.cache.get(specHash);
    if (hit) {
      // Re-insert so the least recently used entry is first in the map.
      this.cache.delete(specHash);
      this.cache.set(specHash, hit);
      return hit;
    }
    const pending = this.fetchAndCompile(specHash);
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

  private async fetchAndCompile(specHash: string): Promise<CompiledGameModule> {
    const url = `${this.options.platformUrl.replace(/\/+$/, "")}/api/internal/specs/${specHash}`;
    let res: Response;
    try {
      res = await this.fetch(url, {
        headers: { authorization: `Bearer ${this.options.secret}` },
        // A redirect could hand the secret to another host.
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new SessionError("internal-error", `Could not fetch spec ${specHash}: ${(e as Error).message}`);
    }
    if (res.status === 404) throw new SessionError("game-not-found", `No spec ${specHash} on the platform`);
    if (!res.ok) throw new SessionError("internal-error", `Fetching spec ${specHash} answered ${res.status}`);

    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > MAX_SPEC_BYTES) throw new SessionError("internal-error", `Spec ${specHash} is too large`);
    const actual = createHash("sha256").update(body).digest("hex");
    if (actual !== specHash) {
      throw new SessionError("internal-error", `Spec ${specHash} doesn't match its hash (got ${actual})`);
    }

    let raw: unknown;
    try {
      raw = load(body.toString("utf8"));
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
