/**
 * Holdings queries.
 *
 * Each statement selects what the ledger records, units and cost, plus the
 * `currency` and `cost_currency` its valuation reads. None asks the engine for
 * a price: BQL `getprice` and `value` read prices the engine implies from
 * `{cost}` and `@` postings, so a later purchase priced an earlier lot
 * (w5/1231). `holdings-valuation.ts` adds the price, market value and gain
 * from {@link holdingsPricesStatement}, the ledger's `price` directives on or
 * before today, as the hosted holdings read and `bea report holdings` do.
 */

import { DERIVED_FRACTION_DIGITS } from "@/common/lib/format/format-derived-decimal";

/** The ledger's `price` directives up to today, oldest first. */
export const holdingsPricesStatement =
  "SELECT date, currency, number(amount) AS rate, currency(amount) AS quote FROM prices WHERE date <= today() ORDER BY date";

// BQL reports the decimal as recorded. Long booked per-unit quotients do
// not set a currency's recorded precision for the computed value columns.
const costPlaces =
  "coalesce(length(splitcomp(coalesce(str(cost_number), '0'), '.', 1)), 0)";
const recordedPlaces = `
  max(length(splitcomp(coalesce(str(number), '0'), '.', 1))) as unit_places,
  max(${costPlaces} * int(${costPlaces} <= ${DERIVED_FRACTION_DIGITS})) as cost_places`;

export const holdingsStatement = `SELECT
  account,
  units(sum(position)) as units,
  cost_number as cost,
  cost(sum(position)) as book_value,
  cost_date as acquisition_date,${recordedPlaces},
  currency,
  cost_currency
WHERE account_sortkey(account) ~ "^[01]"
GROUP BY account, cost_date, currency, cost_currency, cost_number, account_sortkey(account)
ORDER BY account_sortkey(account), currency, cost_date`;

export const holdingsStatementByAccount = `SELECT
  account,
  units(sum(position)) as units,
  cost(sum(position)) as book_value,${recordedPlaces},
  currency,
  cost_currency
WHERE account_sortkey(account) ~ "^[01]"
GROUP BY account, cost_currency, account_sortkey(account), currency
ORDER BY account_sortkey(account), currency
`;

export const holdingsStatementByCurrency = `SELECT
  units(sum(position)) as units,
  safediv(number(only(first(cost_currency), cost(sum(position)))), number(only(first(currency), units(sum(position))))) as average_cost,
  cost(sum(position)) as book_value,${recordedPlaces},
  currency,
  cost_currency
WHERE account_sortkey(account) ~ "^[01]"
GROUP BY currency, cost_currency
ORDER BY currency, cost_currency
`;

/** One row per commodity of each cost currency; the valuation adds them up. */
export const holdingsStatementByCostCurrency = `SELECT
  units(sum(position)) as units,
  sum(cost(position)) as book_value,${recordedPlaces},
  currency,
  cost_currency
WHERE account_sortkey(account) ~ "^[01]"
GROUP BY cost_currency, currency
ORDER BY cost_currency, currency
`;
