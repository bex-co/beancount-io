/**
 * Running-balance and change labels for the account journal. Uses the same
 * recorded-scale treatment as the transactions list (`formatAmount`), not the
 * cents-only `groupThousands` path used for aggregate balances elsewhere.
 *
 * Free of `@/` imports so the jest-lite runner can require it.
 */
import { formatAmount } from "../../../screens/transactions-screen/utils/transaction-display-utils";
import { formatExactUnits, formatUnits } from "../../../common/number-utils";

/**
 * `value` as it is shown at `scale`, so its sign is the shown figure's: a
 * change of −0.003 USD read a red "-$0.00" under a "$0.00" day (w21/784).
 * `+ 0` turns a rounded -0 into 0.
 */
function roundedAtScale(value: number, scale: number): number {
  return Number(value.toFixed(Math.min(100, Math.max(0, scale)))) + 0;
}

export function formatAccountJournalBalance(
  balance: number,
  currency: string,
  scale = 2,
): string {
  const sign = roundedAtScale(balance, scale) < 0 ? "-" : "";
  return `${sign}${formatAmount(balance, currency, scale)}`;
}

export function formatAccountJournalChange(
  change: number,
  currency: string,
  scale = 2,
): string {
  const shown = roundedAtScale(change, scale);
  const sign = shown > 0 ? "+" : shown < 0 ? "-" : "";
  return `${sign}${formatAmount(change, currency, scale)}`;
}

/**
 * A change in a commodity's units, signed like the money change: "+1 VTI",
 * "-100 NWRB", and a bare "0 VTI" for an Open or Balance row that moved
 * nothing, where a "+0 VTI" read as a gain of zero (w23-routine/329); a
 * national currency not `heldAtCost` reads "0.00 EUR" (`formatUnits`). `exact`
 * is the ledger's decimal, printed as written when a double cannot hold it
 * (w21/782).
 */
export function formatUnitsChange(
  change: number,
  currency: string,
  scale: number,
  exact?: string,
  heldAtCost = false,
): string {
  const plus = roundedAtScale(change, scale) > 0;
  return (
    (exact !== undefined
      ? formatExactUnits(exact, currency, plus, heldAtCost)
      : null) ?? formatUnits(change, currency, scale, plus, heldAtCost)
  );
}
