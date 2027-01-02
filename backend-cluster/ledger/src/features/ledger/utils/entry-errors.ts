import { withLotErrors } from "./unnamed-lots";
import { withBalanceErrors } from "./statement-balances";
import { withRoundingErrors } from "./rounded-amounts";
import type { LedgerFiles } from "./written-entries";

/**
 * `errors` of the ledger a write would leave, with those that bean-check does
 * not report in the entries it brings: postings that lose a lot or a gain
 * ({@link withLotErrors}), and a statement's balance that only a pad makes hold
 * ({@link withBalanceErrors}), and a posting with no amount that is rounded cents
 * off ({@link withRoundingErrors}). Of the other entries, only those are looked for
 * whose lot the write takes, and the balances that it leaves to their pad.
 */
export const withEntryErrors: typeof withLotErrors = async (errors, ...write) =>
  withRoundingErrors(
    await withBalanceErrors(await withLotErrors(errors, ...write), ...write),
    ...write,
  );

/** The same for entries that are added to the ledger `found`, and replace none. */
export const withAddedEntryErrors = (
  errors: Parameters<typeof withEntryErrors>[0],
  ledger: LedgerFiles,
  written: Parameters<typeof withEntryErrors>[2],
  found: LedgerFiles,
): ReturnType<typeof withEntryErrors> =>
  withEntryErrors(errors, ledger, written, { ledger: found, lines: [] });
