import type { SpecRef, SpecSource } from "#chaincraft/spec-source.js";

const TIMEOUT_MS = 10_000;

export interface PlatformSpecSourceOptions {
  /** Platform base URL, e.g. https://chaincraft.example. */
  platformUrl: string;
  /** Sent as a bearer token on every fetch. */
  secret: string;
  fetch?: typeof fetch;
}

/** Fetches stored specs from the platform: `GET {platformUrl}/api/internal/specs/:specHash`. */
export class PlatformSpecSource implements SpecSource {
  private readonly fetch: typeof fetch;

  constructor(private readonly options: PlatformSpecSourceOptions) {
    this.fetch = options.fetch ?? fetch;
  }

  async get({ specHash }: SpecRef): Promise<Uint8Array | null> {
    const url = `${this.options.platformUrl.replace(/\/+$/, "")}/api/internal/specs/${specHash}`;
    const res = await this.fetch(url, {
      headers: { authorization: `Bearer ${this.options.secret}` },
      // A redirect could hand the secret to another host.
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`the platform answered ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }
}
