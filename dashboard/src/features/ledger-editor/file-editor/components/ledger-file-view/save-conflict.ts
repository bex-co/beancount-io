import { CombinedGraphQLErrors } from "@apollo/client/errors";

function hasErrorCode(error: unknown, code: string): boolean {
  return (
    CombinedGraphQLErrors.is(error) &&
    error.errors.some((item) => item.extensions?.code === code)
  );
}

/**
 * The server refused a save made against a revision another write has since
 * replaced (`updateLedgerFile` answers a stale `sha` with `CONFLICT`). The
 * editor keeps the draft and offers a way forward instead of a toast whose
 * advice to refresh would discard it (w2/110).
 */
export function isSaveConflict(error: unknown): boolean {
  return hasErrorCode(error, "CONFLICT");
}

/**
 * The server refused a save because the file is gone: another tab, a
 * collaborator or an agent deleted it (`updateLedgerFile` answers
 * `NOT_FOUND`). The editor keeps the draft and offers to save it as a new
 * file (w5/1396).
 */
export function isFileGone(error: unknown): boolean {
  return hasErrorCode(error, "NOT_FOUND");
}
