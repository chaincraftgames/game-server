// ---------------------------------------------------------------------------
// Client REST calls. Request bodies are Zod schemas because the server validates them;
// responses are types only. Platform-only calls are in `@chaincraft/protocol/platform`.
// ---------------------------------------------------------------------------

import { z } from "zod";
import type { InputOption, RequestedInput } from "./prompts.js";

/** Action choice plus up to 4 player inputs. */
export const MAX_PROMPT_RESPONSES = 5;

/** Most response sequences one query request may carry. */
export const MAX_QUERIES = 32;

/**
 * Asks what each response sequence would lead to if submitted for the pending prompt
 * `promptId`, without applying any of them. Authenticated with `Authorization: Bearer <token>`.
 */
export const QueryRequestSchema = z.object({
  promptId: z.number().int().positive(),
  queries: z
    .array(
      z.object({
        responses: z.array(z.unknown()).min(1).max(MAX_PROMPT_RESPONSES),
      }),
    )
    .min(1)
    .max(MAX_QUERIES),
});
export type QueryRequest = z.infer<typeof QueryRequestSchema>;

/** What submitting one response sequence would lead to. */
export type QueryResult =
  /** The sequence is legal so far; this input would be requested next. */
  | { kind: "next"; input: RequestedInput; options?: InputOption[] }
  /** The sequence completes the action. */
  | { kind: "complete" }
  /** The sequence is legal, but the next input can only be requested after effects run. */
  | { kind: "boundary" }
  /** The answer at `index` would be rejected; same details as an `illegal-action` error. */
  | { kind: "illegal"; index: number; inputId?: string; message?: string };

/** One result per query, in request order. */
export interface QueryResponse {
  results: QueryResult[];
}
