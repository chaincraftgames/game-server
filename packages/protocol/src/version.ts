/**
 * Wire protocol version, sent to clients in `sync.protocolVersion`.
 *
 * Bumped only on breaking wire changes. Additive changes (new optional fields, new message
 * types that clients may ignore) keep the same version. Independent of the package's npm version.
 */
export const PROTOCOL_VERSION = 1;
