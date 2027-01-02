import { UNNAMED_LOT_CODE, withLotErrors } from "./unnamed-lots";
import { withBalanceErrors } from "./statement-balances";
import { withRoundingErrors } from "./rounded-amounts";
import { SELF_PRICED_CODE, withSelfPriceErrors } from "./self-prices";
import { withPriceErrors } from "./stated-prices";
import type { LedgerFiles } from "./written-entries";

/**
 * The errors that an imbalance beside them mostly comes from: the gain of a lot
 * that is not named, or what a price adds to a posting's weight.
 */
export const IMBALANCE_CAUSES: ReadonlySet<string> = new Set([
  UNNAMED_LOT_CODE,
  SELF_PRICED_CODE,
]);

/** In this order: one leaves alone what those before it give other amounts. */
const CHECKS = [
  withLotErrors,
  withBalanceErrors,
  withSelfPriceErrors,
  withRoundingErrors,
  withPriceErrors,
];

/**
 * `errors` of the ledger a write would leave, with those that bean-check does
 * not report in the entries it brings: postings that lose a lot or a gain
 * ({@link withLotErrors}), a statement's balance that only a pad makes hold
 * ({@link withBalanceErrors}), a posting priced in its own currency
 * ({@link withSelfPriceErrors}), a posting with no amount that is rounded cents
 * off ({@link withRoundingErrors}), and a `price` that cannot be right, or not
 * beside another of its day ({@link withPriceErrors}). Of the other entries, only
 * those are looked for whose lot the write takes, and the balances that it leaves
 * to their pad.
 */
export const withEntryErrors: typeof withLotErrors = async (
  errors,
  ...write
) => {
  let all = [...errors];
  for (const check of CHECKS) all = await check(all, ...write);
  return all;
};

/** The same for entries that are added to the ledger `found`, and replace none. */
export const withAddedEntryErrors = (
  errors: Parameters<typeof withEntryErrors>[0],
  ledger: LedgerFiles,
  written: Parameters<typeof withEntryErrors>[2],
  found: LedgerFiles,
): ReturnType<typeof withEntryErrors> =>
  withEntryErrors(errors, ledger, written, { ledger: found, lines: [] });
