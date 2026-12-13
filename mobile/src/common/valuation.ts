/**
 * What a balance valued at market says about itself (w4/m26).
 *
 * Balances read `at_value` (see `VALUATION_CONVERSION`). The ledger values a
 * lot held at cost at the latest price on or before the figure's date, quoted
 * in its cost currency; at its cost when there is no such price; and leaves a
 * lot with no cost in its units. The market figure alone cannot say which of
 * those happened, so this reads it back from the same balance in `units` and
 * the ledger's price dates:
 *
 * - a held commodity the market read converted away had a cost (`at_cost`
 *   converts exactly the same lots, so either read tells them apart). It is
 *   priced when the ledger has a price for it against the operating currency,
 *   in either direction, on or before the figure's date, and valued at cost
 *   otherwise;
 * - a held commodity the market read left in its units had no cost, and the
 *   operating-currency total cannot include it (m11's "not in total").
 *
 * Free of `@/` imports so the jest-lite runner can require it.
 */
import { resolveCurrencyBalance } from "./balance-util";
import {
  amountIn,
  holdingsOf,
  notInTotalNotes,
  notInTotalOf,
  type BalanceDisplay,
  type BalanceMap,
  type Holding,
  type Translate,
  type ValueBasis,
} from "./balance-display";
import { formatLedgerDateShort, localizeDigits } from "./date-format";
import { partSeparator } from "./number-locale";
import { formatSignedMoneyWithCurrency, keepAmountWhole } from "./number-utils";
import { utcTime } from "./calendar-date";
import { isolateLtr } from "./bidi";

/**
 * One commodity pair's price history, as `getLedgerCommodities` returns it.
 * Only the dates matter here.
 */
export type PricePair = {
  base: string;
  quote: string;
  prices: ReadonlyArray<{ date: string }>;
};

/**
 * A managed price source as `getLedgerManagedPrices` reports it. Only the
 * fields staleness reads.
 */
export type ManagedSource = {
  commodity: string | null;
  quote: string | null;
  freshness: string;
};

/** Floor on a ledger-authored price's staleness threshold, in days. */
const STALE_FLOOR_DAYS = 7;
/**
 * A managed feed older than this many days is behind: the ledger service's own
 * freshness rule (ADR 015 section 8), which holds a stock or FX feed's
 * weekends and exchange holidays.
 */
const MANAGED_STALE_DAYS = 7;
/** Cadence assumed for a commodity with too few prices to measure one. */
const DEFAULT_CADENCE_DAYS = 7;
/** Price points a cadence is measured over. */
const CADENCE_WINDOW = 10;

/** `base`/`quote` names `commodity` against `currency`, in either direction. */
function pairMatches(
  base: string,
  quote: string,
  commodity: string,
  currency: string,
) {
  return (
    (base === commodity && quote === currency) ||
    (base === currency && quote === commodity)
  );
}

/**
 * Every price date per commodity against `currency` (either direction), sorted
 * and de-duplicated. Built once per `pairs` array and currency: the Accounts
 * tree asks for one commodity per row, and scanning every pair each time made
 * that rows × prices.
 */
const dateIndexCache = new WeakMap<
  readonly PricePair[],
  Map<string, Map<string, string[]>>
>();

function dateIndex(
  pairs: readonly PricePair[],
  currency: string,
): Map<string, string[]> {
  let byCurrency = dateIndexCache.get(pairs);
  if (!byCurrency) {
    byCurrency = new Map();
    dateIndexCache.set(pairs, byCurrency);
  }
  let index = byCurrency.get(currency);
  if (!index) {
    const sets = new Map<string, Set<string>>();
    for (const pair of pairs) {
      const commodity = pair.quote === currency ? pair.base : pair.quote;
      if (!pairMatches(pair.base, pair.quote, commodity, currency)) continue;
      let dates = sets.get(commodity);
      if (!dates) {
        dates = new Set();
        sets.set(commodity, dates);
      }
      for (const { date } of pair.prices) dates.add(date);
    }
    index = new Map(
      [...sets].map(([commodity, dates]) => [commodity, [...dates].sort()]),
    );
    byCurrency.set(currency, index);
  }
  return index;
}

/**
 * The dates of every price for `commodity` against `currency`, in either
 * direction, on or before `onOrBefore` (any date when omitted), ascending.
 */
function priceDates(
  pairs: readonly PricePair[],
  commodity: string,
  currency: string,
  onOrBefore?: string,
): string[] {
  const dates = dateIndex(pairs, currency).get(commodity) ?? [];
  return onOrBefore === undefined
    ? dates
    : dates.filter((date) => date <= onOrBefore);
}

/**
 * The date of the latest price for `commodity` against `currency`, in either
 * direction, on or before `onOrBefore` — any date when omitted, as the account
 * tree values at the latest price. Null when there is none, which is exactly
 * when `at_value` falls back to cost.
 */
export function latestPriceDate(
  pairs: readonly PricePair[],
  commodity: string,
  currency: string,
  onOrBefore?: string,
): string | null {
  return priceDates(pairs, commodity, currency, onOrBefore).at(-1) ?? null;
}

/**
 * The basis `at_value` read one commodity at, or null when the ledger's prices
 * are unknown. For a single commodity's row, where the value is the figure.
 */
export function valueBasisOf(
  prices: readonly PricePair[] | undefined,
  currency: string,
  onOrBefore?: string,
): (commodity: string) => ValueBasis | null {
  return (commodity) =>
    prices === undefined
      ? null
      : latestPriceDate(prices, commodity, currency, onOrBefore) === null
        ? "cost"
        : "market";
}

/** Whole days from one ISO date to another; negative when `to` is earlier. */
function daysBetween(from: string, to: string): number {
  const utc = (iso: string) => {
    const [year, month, day] = iso.split("-").map(Number);
    return utcTime(year, month - 1, day);
  };
  return Math.round((utc(to) - utc(from)) / 86400000);
}

/**
 * How often the ledger prices a commodity, in days: the median gap between
 * its last `CADENCE_WINDOW` price dates, or `DEFAULT_CADENCE_DAYS` with fewer
 * than three points to measure.
 */
export function priceCadenceDays(dates: readonly string[]): number {
  const recent = dates.slice(-CADENCE_WINDOW);
  if (recent.length < 3) return DEFAULT_CADENCE_DAYS;
  const gaps = recent
    .slice(1)
    .map((date, index) => daysBetween(recent[index], date))
    .sort((a, b) => a - b);
  const middle = Math.floor(gaps.length / 2);
  return gaps.length % 2 === 1
    ? gaps[middle]
    : (gaps[middle - 1] + gaps[middle]) / 2;
}

/**
 * Whether one holding's price is behind, judged by how that holding is
 * normally priced (w4/m27 rule 3): a managed feed after `MANAGED_STALE_DAYS`,
 * or once it reports `unavailable` a day on; a ledger-authored price after
 * three of its usual gaps, never sooner than `STALE_FLOOR_DAYS`.
 */
export function isPriceStale({
  age,
  managed,
  dates,
}: {
  /** Whole days from the price's date to the figure's date or today. */
  age: number;
  managed: ManagedSource | null;
  /** The commodity's price dates up to the one in use, ascending. */
  dates: readonly string[];
}): boolean {
  if (managed !== null) {
    return (
      age > MANAGED_STALE_DAYS ||
      (managed.freshness === "unavailable" && age >= 1)
    );
  }
  return age > Math.max(STALE_FLOOR_DAYS, 3 * priceCadenceDays(dates));
}

/** A held commodity valued at a market price, with that price's date. */
export type PricedHolding = Holding & {
  priceDate: string;
  /** The price is behind how this holding is normally priced. */
  stale: boolean;
  /** The price comes from a managed feed rather than the ledger. */
  managed: boolean;
};

export type Valuation = {
  /** The total in the operating currency: priced holdings at market, the rest at cost. */
  market: number;
  /** The same total at cost; null when the cost read is unavailable. */
  cost: number | null;
  /** `market − cost`; null when the cost is unknown. */
  unrealized: number | null;
  /** Held commodities valued at a market price, each with its own date and staleness. */
  priced: PricedHolding[];
  /** Held commodities with a cost but no price, valued at that cost. */
  atCostNoPrice: Holding[];
  /** Holdings the operating-currency total cannot express. */
  notInTotal: Holding[];
  /**
   * Whether the total values a held commodity at all, at market or at cost.
   * False when the units read is unavailable: a basis that cannot be told is
   * not claimed.
   */
  valuesHoldings: boolean;
};

/**
 * Costed lots from a `units_by_cost` balance map: one entry per non-zero
 * `<commodity> {<cost currency>}` pair, preserving its recorded scale and
 * exact decimal while skipping cost-less `<commodity> {}` units and the
 * operating currency (w21/554, w21/556, w23-routine/248).
 */
function costedHoldingsOf(byCost: BalanceMap, currency: string): Holding[] {
  const holdings: Holding[] = [];
  for (const key of Object.keys(byCost ?? {})) {
    const match = /^(.+?) \{([^{}]*)\}$/.exec(key);
    if (!match) continue;
    const commodity = match[1];
    const costCurrency = match[2].trim();
    if (costCurrency === "" || commodity === currency) continue;
    const amount = amountIn(byCost, key);
    if (amount.number === 0) continue;
    holdings.push({ currency: commodity, costCurrency, ...amount });
  }
  return holdings;
}

/**
 * Everything a total valued at market discloses, from its `at_value` balance
 * map and the same balance `at_cost` and in `units`. `date` is the figure's
 * own date — the valuation date its prices were read at — and is omitted for
 * the account tree, which values at the latest price. `cost`, `units`,
 * `prices` and `managed` are undefined while their reads are unavailable.
 */
export function selectValuation({
  market,
  cost,
  units,
  unitsByCost,
  currency,
  date,
  today,
  prices,
  managed,
}: {
  market: BalanceMap;
  cost?: BalanceMap;
  units: BalanceMap;
  /**
   * The same balance in `units_by_cost`: which units were held with a cost, and
   * in which currency. When it has landed, it — not the market map — says what
   * was converted and which currency each lot was bought in, so unrelated lots'
   * cost currencies or cash never collide (w21/554, w21/556, w23-routine/248).
   */
  unitsByCost?: BalanceMap;
  currency: string;
  date?: string;
  today: string;
  prices: readonly PricePair[] | undefined;
  managed?: readonly ManagedSource[];
}): Valuation {
  const marketValue = resolveCurrencyBalance(market, currency);
  const costValue =
    cost == null ? null : resolveCurrencyBalance(cost, currency);
  // With `units_by_cost`, every costed lot keeps its own cost currency so
  // mixed-cost holdings stay separate and each is priced only in its cost
  // currency (w23-routine/248). Without it (guest mode, or before the basis
  // read lands), fall back to subtracting what the market map kept in units
  // (w21/278).
  const converted =
    unitsByCost != null
      ? costedHoldingsOf(unitsByCost, currency)
      : holdingsOf(units).flatMap((holding) => {
          if (holding.currency === currency) return [];
          const { number: left, scale } = amountIn(market, holding.currency);
          if (Math.abs(holding.number) <= Math.abs(left)) return [];
          // Rounded at the recorded scale: 2.05 − 0.05 is not 2 in floating point.
          const part = Number(
            (holding.number - left).toFixed(
              Math.min(100, Math.max(holding.scale, scale)),
            ),
          );
          return [{ ...holding, number: part }];
        });
  const reference = date !== undefined && date < today ? date : today;

  const priced: PricedHolding[] = [];
  const atCostNoPrice: Holding[] = [];
  // The ledger values a lot at a price in its cost currency, else at cost;
  // it never hops through another currency. When `unitsByCost` gave each lot
  // its own cost currency, look up only `(holding.currency, costCurrency)`.
  // Without `unitsByCost`, fall back to the currencies present in `at_cost`
  // (or `market` when callers read no `at_cost`, w21/124, w21/291).
  const fallbackCostCurrencies =
    unitsByCost != null
      ? []
      : holdingsOf(cost ?? market).map((holding) => holding.currency);
  if (prices !== undefined) {
    for (const holding of converted) {
      let priceCurrency = currency;
      let dates: string[] = [];
      if (holding.costCurrency !== undefined) {
        priceCurrency = holding.costCurrency;
        dates = priceDates(prices, holding.currency, priceCurrency, date);
      } else {
        const candidates = fallbackCostCurrencies.filter(
          (candidate) => candidate !== holding.currency,
        );
        for (const candidate of candidates.length > 0
          ? candidates
          : [currency]) {
          const found = priceDates(prices, holding.currency, candidate, date);
          if ((found.at(-1) ?? "") > (dates.at(-1) ?? "")) {
            dates = found;
            priceCurrency = candidate;
          }
        }
      }
      const priceDate = dates.at(-1);
      if (priceDate === undefined) {
        atCostNoPrice.push(holding);
        continue;
      }
      const source =
        managed?.find((entry) =>
          pairMatches(
            entry.commodity ?? "",
            entry.quote ?? "",
            holding.currency,
            priceCurrency,
          ),
        ) ?? null;
      priced.push({
        ...holding,
        priceDate,
        managed: source !== null,
        stale: isPriceStale({
          age: daysBetween(priceDate, reference),
          managed: source,
          dates,
        }),
      });
    }
  }

  return {
    market: marketValue,
    cost: costValue,
    unrealized: costValue === null ? null : marketValue - costValue,
    priced,
    atCostNoPrice,
    notInTotal: notInTotalOf(market, currency),
    valuesHoldings: converted.length > 0,
  };
}

/**
 * The valuation a total's status line opens in the detail sheet (w4/m27 rule
 * 2), or null when the sheet would list nothing: a total that values no
 * holding and leaves none out.
 */
export function valuationDetails(
  valuation: Valuation | undefined,
): Valuation | null {
  if (valuation === undefined) return null;
  const held =
    valuation.priced.length +
    valuation.atCostNoPrice.length +
    valuation.notInTotal.length;
  return held > 0 ? valuation : null;
}

/** The priced holdings whose price is behind, oldest price first. */
export function stalePrices(valuation: Valuation): PricedHolding[] {
  return valuation.priced
    .filter((holding) => holding.stale)
    .sort((a, b) => a.priceDate.localeCompare(b.priceDate));
}

/**
 * The one status line a valued total carries (w4/m27 rule 1): its basis, then
 * only what needs attention — prices not updated since their oldest date,
 * holdings still at cost, holdings left out — as counts. The holdings behind
 * the counts live in the detail sheet. No line for a total that values no
 * holding and leaves none out: a cash balance has nothing to state.
 */
export function valuationStatus(
  valuation: Valuation,
  t: Translate,
  locale: string,
): string | null {
  const parts: string[] = [];
  if (valuation.valuesHoldings) {
    parts.push(t("atMarketValue"), ...priceAttention(valuation, t, locale));
  }
  if (valuation.notInTotal.length > 0) {
    // The count in the language's digits, like the sentences beside it (w21/1020).
    parts.push(
      localizeDigits(
        t("notInTotalCount", { count: valuation.notInTotal.length }),
        locale,
      ),
    );
  }
  // Persian joins with "، ": a middle dot beside "۱" read "۱۰" (w23-routine/388).
  return parts.length > 0 ? parts.join(partSeparator(locale)) : null;
}

/** Prices behind and holdings still at cost: what a valued figure flags. */
function priceAttention(
  valuation: Valuation,
  t: Translate,
  locale: string,
): string[] {
  const parts: string[] = [];
  const stale = stalePrices(valuation);
  if (stale.length > 0) {
    // The count in the language's digits too, as the date beside it (w21/885).
    parts.push(
      localizeDigits(
        t("pricesNotUpdatedSince", {
          count: stale.length,
          date: formatLedgerDateShort(stale[0].priceDate, locale),
        }),
        locale,
      ),
    );
  }
  if (valuation.atCostNoPrice.length > 0) {
    parts.push(
      localizeDigits(
        t("atCostNoPriceCount", { count: valuation.atCostNoPrice.length }),
        locale,
      ),
    );
  }
  return parts;
}

/**
 * The notes that say what a valued total is, for callers that list notes: the
 * status line when there is one.
 */
export function valuationNotes(
  valuation: Valuation,
  t: Translate,
  locale: string,
): string[] {
  const status = valuationStatus(valuation, t, locale);
  return status === null ? [] : [status];
}

/**
 * The cost basis beside a market total — "Cost $106,826.05 · Unrealized
 * +$10,823.44" — or null when the total values no costed holdings, the two
 * agree to the cent, or the cost is unknown.
 */
export function costBasisLine(
  valuation: Valuation,
  currency: string,
  t: Translate,
): string | null {
  const { cost, unrealized, valuesHoldings } = valuation;
  if (
    !valuesHoldings ||
    cost === null ||
    unrealized === null ||
    Math.abs(unrealized) < 0.005
  ) {
    return null;
  }
  // Isolated so a Persian sentence keeps each amount's sign in place (w21/095),
  // and kept whole so a sentence that wraps never leaves "+" at the end of a
  // line and "$10,823.44" at the start of the next (w22/014), nor "31.300,00"
  // and "$" (w23-routine/404).
  return t("costBasisLine", {
    cost: isolateLtr(
      keepAmountWhole(formatSignedMoneyWithCurrency(cost, currency)),
    ),
    gain: isolateLtr(
      keepAmountWhole(
        formatSignedMoneyWithCurrency(unrealized, currency, true),
      ),
    ),
  });
}

/**
 * The notes that say what a balance figure is. A commodity's figure says what
 * it is worth and at which basis; a total carries its valuation when the
 * caller attached one, and otherwise names the holdings it leaves out. A row
 * shows them as lines under the figure; a chart joins them into its caption.
 */
export function balanceNotes(
  display: BalanceDisplay,
  currency: string,
  t: Translate,
  locale: string,
): string[] {
  if (display.kind === "money") {
    return display.valuation
      ? valuationNotes(display.valuation, t, locale)
      : notInTotalNotes(display.notInTotal, t);
  }
  const { value } = display;
  const attention =
    display.valuation && display.valuation.valuesHoldings
      ? priceAttention(display.valuation, t, locale)
      : [];
  // A holding priced only in its cost currency has no value in this one, but
  // its stale price and its lots left at cost are still worth saying (w21/426).
  if (value === null) {
    return [...notInTotalNotes(display.notInTotal, t), ...attention];
  }
  if (value.basis === null) return [];
  return [
    t(value.basis === "market" ? "atMarket" : "atCost", {
      // Isolated so a Persian sentence keeps the sign beside its number
      // (w21/249), and kept whole where the note wraps (w22/014,
      // w23-routine/404).
      amount: isolateLtr(
        keepAmountWhole(formatSignedMoneyWithCurrency(value.amount, currency)),
      ),
    }),
    ...notInTotalNotes(display.notInTotal, t),
    ...attention,
  ];
}
