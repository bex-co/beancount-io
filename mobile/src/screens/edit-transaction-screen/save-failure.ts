import {
  isConflictError,
  isConflictFailure,
} from "../../common/ledger-conflict";
import { isEntryGone } from "../transaction-detail-screen/selectors/select-entry-gone";
import {
  isLedgerWriteUnconfirmed,
  ledgerWriteFailureMessage,
  mayBeMadeAnyway,
  type RefusalContext,
} from "../../common/ledger-refusal";
import type { LedgerWriteOutcome } from "../../common/ledger-write";

export type SaveFailure =
  | { kind: "conflict" }
  | { kind: "rejected"; message: string | null }
  /** The ledger would get an error, and the entry may be right all the same. */
  | { kind: "refused"; message: string };

/**
 * What Edit Transaction reports when a save is rejected. A stale checksum can
 * never succeed as it is, so it gets the reload-and-retry message; anything
 * else (invalid beancount, most often) keeps the server's own explanation,
 * which is the useful part there.
 */
export function selectSaveFailure(
  message: string | null | undefined,
): SaveFailure {
  return message && isConflictError(message)
    ? { kind: "conflict" }
    : { kind: "rejected", message: message ?? null };
}

/**
 * The failure of a save as Edit Transaction reports it. A refusal reads as
 * what the edit would break (w21/m1) — "This would add an error to your
 * ledger: …" — not the server's "Validation failed for entry: …" prose; a
 * ledger validation keeps its text, and a failure that never reached the
 * ledger reads as offline, in the user's language (w21/117).
 */
export function selectOutcomeFailure(
  outcome: Extract<LedgerWriteOutcome, { ok: false }>,
  i18n: Parameters<typeof ledgerWriteFailureMessage>[1],
  context?: RefusalContext,
): SaveFailure {
  // The owner's words for their own limit, shown with the way to the plan
  // sheet (ADR 001 D14), not the collaborator's "only the owner can raise it".
  if (outcome.planOffered) {
    return { kind: "rejected", message: outcome.message };
  }
  // An entry is addressed by a hash of its content, so one changed elsewhere
  // is answered NOT_FOUND before any checksum is compared — the same stale
  // edit a checksum conflict reports, and it gets the same Reload (w21/028).
  if (isEntryGone(outcome.error)) return { kind: "conflict" };
  // A stale checksum is read from the server's own text; what is shown is
  // the user's language, never transport text (w21/117).
  if (isConflictFailure(outcome.error)) return { kind: "conflict" };
  // The app's own words for a refusal are never read again for "conflict":
  // they name accounts and amounts (w21/387).
  const shown = ledgerWriteFailureMessage(outcome.error, i18n, {
    ...context,
    anyway: "save",
  });
  if (shown !== null) {
    return {
      kind: mayBeMadeAnyway(outcome.error) ? "refused" : "rejected",
      message: shown,
    };
  }
  return selectSaveFailure(outcome.message);
}

/**
 * The toast over a failed save. A refusal is explained by the banner in the
 * editor's own terms (and read out once from there), so the toast says only
 * that the save failed instead of repeating it with the file's line citation
 * (w21/507). Any other failure keeps its toast copy, and so does a save that
 * was not confirmed: it may be in the ledger, so "failed" is not true of it.
 */
export function saveToastMessage(
  error: unknown,
  i18n: Parameters<typeof ledgerWriteFailureMessage>[1],
  generic: string,
): string | undefined {
  return ledgerWriteFailureMessage(error, i18n) !== null &&
    !isLedgerWriteUnconfirmed(error)
    ? generic
    : undefined;
}
