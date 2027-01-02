import { withLotErrors } from "./unnamed-lots";
import { withBalanceErrors } from "./statement-balances";

/**
 * `errors` of the ledger a write would leave, with those that bean-check does
 * not report in the entries it brings: postings that lose a lot or a gain
 * ({@link withLotErrors}), and a statement's balance that only a pad makes hold
 * ({@link withBalanceErrors}). Of the other entries, only those whose lot the
 * write takes are looked for.
 */
export const withEntryErrors: typeof withLotErrors = async (errors, ...write) =>
  withBalanceErrors(await withLotErrors(errors, ...write), ...write);
