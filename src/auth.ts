import { timingSafeEqual } from "node:crypto";

/** Decides whether a request may create a session (`POST /sessions`). */
export type CreateSessionAuth = (request: Request) => boolean | Promise<boolean>;

/** Allows requests that send `Authorization: Bearer <secret>`. */
export function bearerAuth(secret: string): CreateSessionAuth {
  if (secret.length < 16) throw new Error("The API secret must be 16+ characters");
  const expected = Buffer.from(secret);
  return (request) => {
    const header = request.headers.get("authorization") ?? "";
    if (!header.startsWith("Bearer ")) return false;
    const given = Buffer.from(header.slice("Bearer ".length).trim());
    // Compared in constant time so the secret can't be guessed byte by byte.
    return given.length === expected.length && timingSafeEqual(given, expected);
  };
}
