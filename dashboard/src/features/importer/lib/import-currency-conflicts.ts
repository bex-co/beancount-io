import type { AmountColumnCurrency } from "../types";
import { amountCurrencySymbols } from "../utils/csv-validator";
import type { ImportConfigTransactionValues } from "./import-config-draft";

/** Selected rows whose amount symbol or code names currencies other than the import's. */
type ImportCurrencyConflict = {
  /** A symbol (`€`), or an ISO 4217 code (`EUR`) whose `currencies` is itself. */
  symbol: string;
  currencies: readonly string[];
  /** One-based row numbers, as the mapping table shows them. */
  rows: number[];
};

/**
 * An import posts every selected row in one Currency, so a row written as
 * `€-1.25` under USD would be booked as dollars with no conversion (w4/m44).
 * Group the selected rows whose own symbols rule the Currency out, by symbol,
 * in table order; a row with two contradicting symbols is named under each.
 * An ISO 4217 code beside the number (mBank's `-1 234,56 PLN`) rules it out
 * the same way, as `bea import` refuses it (w1/582, w1/583). Bare numbers
 * and `$`/`¥` amounts never conflict.
 */
export function findImportCurrencyConflicts(
  transactions: Pick<
    ImportConfigTransactionValues,
    "rowIndex" | "amountInput" | "selected"
  >[],
  currency: string,
): ImportCurrencyConflict[] {
  const bySymbol = new Map<string, ImportCurrencyConflict>();
  for (const txn of transactions) {
    if (!txn.selected) continue;
    for (const found of amountCurrencySymbols(txn.amountInput)) {
      if (found.currencies.includes(currency)) continue;
      const conflict = bySymbol.get(found.symbol) ?? { ...found, rows: [] };
      conflict.rows.push(txn.rowIndex + 1);
      bySymbol.set(found.symbol, conflict);
    }
  }
  return [...bySymbol.values()];
}

/**
 * The amount column whose header names a currency other than the import's
 * (N26's `Amount (EUR)` or DKB's `Betrag (€)` under USD), while any row is
 * selected: every amount in it would be booked as the other currency with no
 * conversion, as `bea import` refuses too (w1/559, w1/561, w1/566). Null when
 * there is nothing to refuse.
 */
export function findHeaderCurrencyConflict(
  transactions: Pick<ImportConfigTransactionValues, "selected">[],
  currency: string,
  amountCurrency: AmountColumnCurrency | undefined,
): AmountColumnCurrency | null {
  if (!amountCurrency || amountCurrency.currencies.includes(currency.trim())) {
    return null;
  }
  return transactions.some((txn) => txn.selected) ? amountCurrency : null;
}
