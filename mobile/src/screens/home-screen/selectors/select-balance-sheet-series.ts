import {
  BalanceSheetBasisQuery,
  BalanceSheetQuery,
} from "@/generated-graphql/graphql";
import type { Translate } from "../../../common/balance-display";
import {
  SeriesPoint,
  latestBalance,
  pointsToMonthlySeries,
} from "../../../common/series-util";
import {
  costBasisLine,
  selectValuation,
  type ManagedSource,
  type PricePair,
  type Valuation,
} from "../../../common/valuation";

/** Home's three curves, named the way both balance-sheet reads name them. */
export type SheetSeries = "netWorthData" | "assetsData" | "liabilitiesData";

/**
 * Last settled Net Worth cost-basis footnote for one ledger/currency/locale
 * scope, so Home never computes `market - cost` across two queries from
 * different ledger revisions (w23-routine/285).
 */
export type SettledCostBasisState = {
  scope: string;
  footnote: string | undefined;
};

/**
 * Resolves Home's Net Worth cost-basis footnote across independent
 * `BalanceSheet` and `BalanceSheetBasis` reads:
 * - While either read is errored, omit the line rather than subtracting stale
 *   cached data from a fresher read.
 * - While either read is still in flight, retain the last settled footnote for
 *   this scope so a cash-only ledger never flashes a fabricated line and an
 *   investment ledger neither blinks nor shows a shifted unrealized figure.
 * - Once both reads settle without error, compute the line from the matched
 *   valuation (which itself requires `valuesHoldings`).
 */
export function resolveNetWorthFootnote(
  previous: SettledCostBasisState,
  input: {
    scope: string;
    valuation: Valuation;
    currency: string;
    t: Translate;
    marketLoading: boolean;
    basisLoading: boolean;
    marketError: unknown;
    basisError: unknown;
  },
): SettledCostBasisState {
  const {
    scope,
    valuation,
    currency,
    t,
    marketLoading,
    basisLoading,
    marketError,
    basisError,
  } = input;
  const scoped =
    previous.scope === scope ? previous : { scope, footnote: undefined };
  if (marketError || basisError) {
    return { scope, footnote: undefined };
  }
  if (marketLoading || basisLoading) {
    return scoped;
  }
  return {
    scope,
    footnote: costBasisLine(valuation, currency, t) ?? undefined,
  };
}

/**
 * What the latest point of one Home curve discloses (see `selectValuation`):
 * its market figure, measured against the same point at cost and in units, and
 * valued at prices on or before today. Home names what a total holds rather
 * than presenting a net worth whose basis the reader has to guess.
 */
export function selectSeriesValuation(
  currency: string,
  series: SheetSeries,
  market: BalanceSheetQuery | undefined,
  basis: BalanceSheetBasisQuery | undefined,
  prices: readonly PricePair[] | undefined,
  today: string,
  managed?: readonly ManagedSource[],
): Valuation {
  // The point of today's month, like the curves: the series runs on into
  // months with entries booked for later (w21/665).
  return selectValuation({
    market: latestBalance(market?.getLedgerBalanceSheet?.[series], today),
    cost: latestBalance(basis?.cost?.[series], today),
    units: latestBalance(basis?.units?.[series], today),
    unitsByCost:
      basis?.byCost === undefined
        ? undefined
        : latestBalance(basis.byCost[series], today),
    currency,
    // Bounded by today: the latest point is today's standing, so price age is
    // measured against today (not the month-end of the last activity, which
    // hid stale prices on an idle ledger, w21/209) while future-dated price
    // directives are excluded (w23-routine/249).
    date: today,
    today,
    prices,
    managed,
  });
}

/**
 * Monthly net-worth series in the active currency (one point per month,
 * ascending). Signed — net worth can be negative.
 */
export function selectNetWorthSeries(
  currency: string,
  data?: BalanceSheetQuery,
): SeriesPoint[] {
  return pointsToMonthlySeries(
    currency,
    data?.getLedgerBalanceSheet?.netWorthData,
  );
}

/** Monthly Assets balance series in the active currency. */
export function selectAssetsSeries(
  currency: string,
  data?: BalanceSheetQuery,
): SeriesPoint[] {
  return pointsToMonthlySeries(
    currency,
    data?.getLedgerBalanceSheet?.assetsData,
  );
}

/**
 * Monthly Liabilities balance series in the active currency. Kept signed, i.e.
 * negative under beancount's convention (the account lists show `Math.abs`, the
 * chart does not): growing debt then trends downward, which is what the chart's
 * up/down coloring already reads as bad. Matches the web dashboard's balance
 * sheet, which only flips the sign under the `invert-income-liabilities-equity`
 * fava option.
 */
export function selectLiabilitiesSeries(
  currency: string,
  data?: BalanceSheetQuery,
): SeriesPoint[] {
  return pointsToMonthlySeries(
    currency,
    data?.getLedgerBalanceSheet?.liabilitiesData,
  );
}
