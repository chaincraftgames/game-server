// ---------------------------------------------------------------------------
// Builds the ChainCraft platform adapters from environment variables.
// ---------------------------------------------------------------------------

import { bearerAuth } from "#chaincraft/auth.js";
import type { GameServerOptions } from "#chaincraft/game-server.js";
import { checkEventsUrl, createPlatformReporter } from "#chaincraft/platform/events.js";
import { PlatformSpecSource } from "#chaincraft/platform/spec-source.js";

export type PlatformOptions = Pick<GameServerOptions, "specSource" | "auth" | "eventSink">;

/** Throws when the platform variables are incomplete or unsafe. */
export function platformFromEnv(env: NodeJS.ProcessEnv): PlatformOptions {
  const { PLATFORM_EVENTS_URL, PLATFORM_EVENTS_SECRET, PLATFORM_URL, PLATFORM_API_SECRET } = env;
  const options: PlatformOptions = {};

  if (PLATFORM_EVENTS_URL) {
    if (!PLATFORM_EVENTS_SECRET) throw new Error("PLATFORM_EVENTS_URL needs PLATFORM_EVENTS_SECRET");
    checkEventsUrl(PLATFORM_EVENTS_URL);
    options.eventSink = createPlatformReporter(PLATFORM_EVENTS_URL, PLATFORM_EVENTS_SECRET);
  }

  if (PLATFORM_API_SECRET && !PLATFORM_URL)
    throw new Error("PLATFORM_API_SECRET is set but PLATFORM_URL is not, so POST /sessions would be off");
  if (PLATFORM_URL) {
    checkEventsUrl(PLATFORM_URL, "PLATFORM_URL");
    // The events secret also authenticates spec fetches.
    if (!PLATFORM_EVENTS_SECRET) throw new Error("PLATFORM_URL needs PLATFORM_EVENTS_SECRET");
    if (!PLATFORM_API_SECRET || PLATFORM_API_SECRET.length < 16)
      throw new Error("PLATFORM_URL needs PLATFORM_API_SECRET (16+ characters)");
    options.specSource = new PlatformSpecSource({ platformUrl: PLATFORM_URL, secret: PLATFORM_EVENTS_SECRET });
    options.auth = bearerAuth(PLATFORM_API_SECRET);
  }
  return options;
}
