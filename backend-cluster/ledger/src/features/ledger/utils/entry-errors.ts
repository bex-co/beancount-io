import { withLotErrors } from "./unnamed-lots";
import { withBalanceErrors } from "./statement-balances";
import type { LedgerFiles } from "./written-entries";

/**
 * `errors` of the ledger a write would leave, with those that bean-check does
 * not report in the entries it brings: postings that lose a lot or a gain
 * ({@link withLotErrors}), and a statement's balance that only a pad makes hold
 * ({@link withBalanceErrors}). Of the other entries, only those are looked for
 * whose lot the write takes, and the balances that it leaves to their pad.
 */
export const withEntryErrors: typeof withLotErrors = async (errors, ...write) =>
  withBalanceErrors(await withLotErrors(errors, ...write), ...write);

/**
 * The same for entries that are added to the ledger `found`, which replace none
 * of its lines. The balances that they leave to their pad are not looked for
 * (w31-routine/806).
 */
export const withAddedEntryErrors = async (
  errors: Parameters<typeof withLotErrors>[0],
  ledger: LedgerFiles,
  written: Parameters<typeof withLotErrors>[2],
  found: LedgerFiles,
): ReturnType<typeof withLotErrors> =>
  withBalanceErrors(
    await withLotErrors(errors, ledger, written, { ledger: found, lines: [] }),
    ledger,
    written,
  );
