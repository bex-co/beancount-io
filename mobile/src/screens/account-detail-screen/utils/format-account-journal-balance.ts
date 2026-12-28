/**
 * Running-balance and change labels for the account journal. Uses the same
 * recorded-scale treatment as the transactions list (`formatAmount`), not the
 * cents-only `groupThousands` path used for aggregate balances elsewhere.
 *
 * Free of `@/` imports so the jest-lite runner can require it.
 */
import { formatAmount } from "../../../screens/transactions-screen/utils/transaction-display-utils";
import { formatExactUnits, formatUnits } from "../../../common/number-utils";
import { roundDecimal } from "../../../common/decimal-number";

const places = (scale: number) => Math.min(100, Math.max(0, scale));

/** "1.50" as "1.5" and "2.00" as "2"; a whole number as it is. */
const withoutTrailingZeros = (decimal: string) =>
  decimal.includes(".") ? decimal.replace(/\.?0+$/, "") : decimal;

/**
 * `value` as it is shown at `scale`, so its sign is the shown figure's: a
 * change of −0.003 USD read a red "-$0.00" under a "$0.00" day (w21/784).
 * `+ 0` turns a rounded -0 into 0.
 */
function roundedAtScale(value: number, scale: number): number {
  return Number(value.toFixed(places(scale))) + 0;
}

/**
 * A money amount at `scale`, unsigned, and the figure it shows, whose sign the
 * caller prints. `exact` is the ledger's decimal, kept when a double cannot
 * hold it: printed from the double, a balance of 246914702.57654322 USD read
 * "$246,914,702.5765432" (w23-routine/451). It is rounded where it runs past
 * `scale`, so a `10/3 USD` balance still reads "$34.42" (w23-routine/330), and
 * sheds the zeros rounding leaves, as the double's figure does.
 */
function moneyAtScale(
  value: number,
  currency: string,
  scale: number,
  exact?: string,
): { shown: number; text: string } {
  if (exact === undefined) {
    return {
      shown: roundedAtScale(value, scale),
      text: formatAmount(value, currency, scale),
    };
  }
  const decimal =
    (exact.split(".")[1] ?? "").length > places(scale)
      ? withoutTrailingZeros(roundDecimal(exact, places(scale)))
      : exact;
  const shown = Number(decimal);
  return {
    shown,
    text: formatAmount(shown, currency, scale, false, undefined, decimal),
  };
}

export function formatAccountJournalBalance(
  balance: number,
  currency: string,
  scale = 2,
  exact?: string,
): string {
  const { shown, text } = moneyAtScale(balance, currency, scale, exact);
  return `${shown < 0 ? "-" : ""}${text}`;
}

export function formatAccountJournalChange(
  change: number,
  currency: string,
  scale = 2,
  exact?: string,
): string {
  const { shown, text } = moneyAtScale(change, currency, scale, exact);
  return `${shown > 0 ? "+" : shown < 0 ? "-" : ""}${text}`;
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
