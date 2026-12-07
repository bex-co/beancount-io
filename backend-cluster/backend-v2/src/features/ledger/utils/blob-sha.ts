import { BadUserInputError } from "@/shared/errors";

/**
 * A Git blob SHA as Git/Gitea issues it: 40 lowercase hex digits (SHA-1) or
 * 64 lowercase hex digits (SHA-256).
 */
const BLOB_SHA_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * Where a file's `sha` comes from. REST, GraphQL and MCP all validate it, so
 * it names each surface's file read; the message and hint named MCP's and
 * REST's only (w31-routine/410).
 */
export const BLOB_SHA_HINT =
  "Read the file's current `sha` (MCP `readLedgerFiles`, GraphQL `getLedgerFile`, or REST `GET` on the file) and pass it verbatim, or omit `sha` where optional.";

/**
 * Validate an explicitly supplied Git blob `sha` upfront as `BAD_USER_INPUT`
 * instead of silently dropping an optimistic lock, flipping a REST PUT into
 * a create, or round-tripping to Gitea and answering a misleading `CONFLICT`
 * (w31-routine/066).
 */
export function assertBlobShaFormat(sha: string, field = "sha"): void {
  if (typeof sha !== "string" || !BLOB_SHA_PATTERN.test(sha)) {
    throw new BadUserInputError(
      "sha must be a 40- or 64-character lowercase hex Git blob SHA, as a read of the file returns it",
      field,
      BLOB_SHA_HINT,
    );
  }
}
