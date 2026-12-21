/**
 * Presentation for one merchant-header currency total.
 *
 * The totals query returns the payee's net Expenses/Income sum per currency,
 * which for an ordinary two-leg entry is its cash side negated: spending sums
 * positive and pay negative. The rows under the header sign the cash side,
 * money in "+" and money out "-", so the header reads the sum that way too and
 * its rows add up to it: an employer reads "+$8,000.00" over two "+$4,000.00"
 * paychecks, not "-$8,000.00" (w23-routine/318). The sign still tells an
 * income-heavy merchant from an expense of the same size (w2/041).
 *
 * A total that rounds to zero shows unsigned ("$0.00", never "+$0.00").
 *
 * Free of `@/` value imports so the jest-lite runner can require it.
 */

import { isolateLtr } from "../../../common/bidi";
import { getCurrencySymbol } from "../../../common/currency-util";
import {
  formatSignedMoneyWithCode,
  formatSignedMoneyWithCurrency,
  keepAmountWhole,
} from "../../../common/number-utils";
import type { MerchantCurrencyTotal } from "./merchant-stats";

/**
 * `format` applied to `total` as the rows read it. The flipped figure shows a
 * "+" exactly when `total` itself shows a "-": both have the same digits, and
 * a figure that shows as zero carries no sign either way.
 */
function asRowsRead(
  total: number,
  format: (value: number, includePlus: boolean) => string,
): string {
  return format(-total, format(total, false).startsWith("-"));
}

/** One total, signed as its rows are. */
export function formatMerchantTotal({
  total,
  currency,
}: MerchantCurrencyTotal): string {
  // No clamp here: the formatter rounds to the currency's own digits and drops
  // the sign of a total that shows as zero, so USD dust reads $0.00 and 0.004
  // BTC stays 0.004 BTC (w21/663).
  return asRowsRead(total, (value, includePlus) =>
    formatSignedMoneyWithCurrency(value, currency, includePlus),
  );
}

/**
 * One amount, by code where its symbol is taken. `$` is the symbol of USD, CAD,
 * AUD and MXN, `¥` of CNY and JPY, `kr` of SEK, NOK and DKK, so a merchant paid
 * in two of them read two identical "$42.50" lines (w21/535). A symbol is taken
 * when the ledger's primary currency or one of `others` shares it: USD read
 * "$120.00" over its own rows' "−60.00 USD" in a CAD ledger, whose "$" Home
 * uses for CAD (w21/719). The primary currency always keeps its symbol, and
 * so does USD: another dollar currency reads by code, as its rows do, so a CAD
 * merchant in a EUR ledger no longer read "$150.00" over "-150.00 CAD" (w21/896).
 */
export function formatMerchantAmount(
  row: MerchantCurrencyTotal,
  primaryCurrency?: string,
  others: readonly string[] = [],
  /**
   * False for a transfer-only payee's amount (w21/173): its rows carry no
   * direction, so a sign here would only be a guess.
   */
  signed = true,
): string {
  const symbol = getCurrencySymbol(row.currency);
  const otherDollar =
    primaryCurrency !== undefined &&
    symbol === "$" &&
    row.currency !== "USD" &&
    row.currency !== primaryCurrency;
  const taken =
    otherDollar ||
    (symbol !== "" &&
      row.currency !== primaryCurrency &&
      [...others, ...(primaryCurrency ? [primaryCurrency] : [])].some(
        (other) =>
          other !== row.currency && getCurrencySymbol(other) === symbol,
      ));
  if (!signed) {
    const magnitude = Math.abs(row.total);
    return taken
      ? formatSignedMoneyWithCode(magnitude, row.currency)
      : formatSignedMoneyWithCurrency(magnitude, row.currency);
  }
  return taken
    ? asRowsRead(row.total, (value, includePlus) =>
        formatSignedMoneyWithCode(value, row.currency, includePlus),
      )
    : formatMerchantTotal(row);
}

/**
 * The header's total lines, each read as {@link formatMerchantAmount} reads it.
 * `alsoShown` names the currencies of the header's other lines (scheduled,
 * priced), which a symbol must be told apart from too (w21/897).
 */
export function formatMerchantTotals(
  totals: readonly MerchantCurrencyTotal[],
  primaryCurrency?: string,
  alsoShown: readonly string[] = [],
): string[] {
  const currencies = [...totals.map((row) => row.currency), ...alsoShown];
  return totals.map((row) =>
    formatMerchantAmount(row, primaryCurrency, currencies),
  );
}

/**
 * The header's total as paid, each amount labelled as the rows under it label
 * theirs (`labelRowAmount`): USD by "$" where the rows use it, every other
 * currency by its code. The line says what the rows add up to, so it reads
 * "-7,000 JPY" as its row does, not "-¥7,000" (w23-routine/450).
 */
export function formatMerchantRowsTotals(
  totals: readonly MerchantCurrencyTotal[],
  primaryCurrency?: string,
): string[] {
  return totals.map((row) =>
    row.currency === "USD"
      ? formatMerchantAmount(row, primaryCurrency)
      : asRowsRead(row.total, (value, includePlus) =>
          formatSignedMoneyWithCode(value, row.currency, includePlus),
        ),
  );
}

/**
 * A header total set inside a sentence that wraps, "-1,234.50 CAD scheduled"
 * or "-120.00 $ at the recorded rates": isolated, so a right-to-left sentence
 * keeps its sign and code in place, and kept whole, so the line never breaks
 * before the code or symbol (w23-routine/405).
 */
export const totalInSentence = (line: string): string =>
  isolateLtr(keepAmountWhole(line));
