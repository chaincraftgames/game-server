// ---------------------------------------------------------------------------
// Reports session events (started, complete) to the platform that created the
// session, server to server, so results never depend on a player's browser.
// ---------------------------------------------------------------------------

import type { SessionEvent } from "@chaincraft/protocol/platform";

/** Waits between attempts. In memory only: a restart drops events still waiting. */
const RETRY_DELAYS_MS = [1_000, 5_000, 30_000, 120_000];
const TIMEOUT_MS = 10_000;

/** A refusal that trying again won't change (bad secret, unknown session). */
const isFinal = (status: number) =>
  status >= 400 && status < 500 && status !== 408 && status !== 429;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Throws unless a platform URL is https, or plain http to this machine. The secret travels
 * with every report, so it must not go over plain http to another host.
 */
export function checkEventsUrl(raw: string, name = "PLATFORM_EVENTS_URL"): void {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} is not a valid URL: ${raw}`);
  }
  if (url.protocol === "https:") return;
  if (url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname)) return;
  throw new Error(
    `${name} must use https (plain http only for localhost or 127.0.0.1)`,
  );
}

/** Returns a function that sends one event, retrying in the background. Never throws. */
export function createPlatformReporter(
  url: string,
  secret: string,
  retryDelaysMs: readonly number[] = RETRY_DELAYS_MS,
): (event: SessionEvent) => Promise<void> {
  return async (event) => {
    let problem = "";
    for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
      if (attempt > 0)
        await new Promise((r) => setTimeout(r, retryDelaysMs[attempt - 1]));
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${secret}`,
          },
          body: JSON.stringify(event),
          // A redirect could hand the secret to another host.
          redirect: "error",
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (res.ok) return;
        problem = `answered ${res.status}`;
        if (isFinal(res.status)) break;
      } catch (e) {
        problem = e instanceof Error ? e.message : String(e);
      }
    }
    console.error(
      `Could not report ${event.type} for session ${event.sessionId}: ${problem}`,
    );
  };
}
