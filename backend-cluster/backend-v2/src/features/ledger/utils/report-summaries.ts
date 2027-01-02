import BigNumber from "bignumber.js";
import type {
  BalanceSheetDataPublic,
  DateAndBalancePublic,
  DateAndBalanceWithAccountBalancePublic,
  IncomeStatementDataPublic,
  MissingPriceDatePublic,
  OverviewPublic,
  SerializableTreeNodePublic,
} from "@/foundation/fava";

/**
 * The statements, shaped for a reader rather than for a chart (w2/m28:t002).
 *
 * Fava's report payloads are what the dashboard's charts consume: one series
 * per interval, a full account tree including every zero-balance account, and
 * `*_hierarchy_data` nested to the ledger's full depth. For a one-transaction
 * ledger that is 5.9 KB of trial balance, and every agent in the field audit
 * went around it — computing net worth and spending with BQL instead, because
 * extracting a number from a chart payload is harder than writing a query.
 *
 * These projections answer the question the statement is actually asked: what
 * are the totals, and which accounts carry them. Nothing is recomputed — the
 * services already produced these numbers — and nothing is lost, because
 * `shape=fava` still returns the payload above.
 *
 * Amounts are numbers in one stated currency. A statement in three currencies
 * cannot be added up, and pretending otherwise would be worse than reporting
 * the one the caller asked to convert to. What the other currencies hold is
 * not dropped silently: each summary's `otherCurrencies` gives it, on the same
 * basis as the headline number (w23-routine/050).
 *
 * Those numbers are JSON numbers, not the decimal strings Fava sends, because
 * an agent asked for a total wants something it can compare and add without
 * parsing. The cost is real, and it is set by significant digits, not by
 * magnitude: a double holds about 15 of them at any size. An amount of up to
 * 15 significant digits is exact; a longer one reads as the nearest double,
 * unmarked. So `0.123456789012345678` of an 18-decimal token reads
 * `0.12345678901234568`, and `90071992547409.93` reads `90071992547409.94`,
 * far below 2^53 (w31-routine/147). Any caller that needs the exact decimal has
 * `shape=fava`, which never converts, and holdings and BQL, which send decimal
 * strings. `SUMMARY_PRECISION_DESCRIPTION` tells callers so on every surface
 * that serves a summary.
 */

/**
 * How precise a summary's amounts are, as every statement, overview and
 * interval-totals description states it on REST and MCP (w31-routine/147).
 */
export const SUMMARY_PRECISION_DESCRIPTION =
  "Summary amounts are JSON numbers, exact to 15 significant digits; a longer amount, such as an 18-decimal token, reads as the nearest double. `shape=fava`, holdings, and BQL give the exact decimal strings.";

/** Which day the overview's headline is of, on REST and MCP (w31-routine/813). */
export const OVERVIEW_AS_OF_DESCRIPTION =
  "`netWorth` is net worth now: it counts entries dated through `asOf` and leaves out those dated ahead, which only the later points of `series` count. `asOf` is the server's date in UTC, or the last day of the series when that is earlier, when the series begins after today, or when `time` names its last day (`2026-12-01 - 2026-12-25`).";

/** What a balance sheet does with the same entries, on REST and MCP. */
export const BALANCE_SHEET_AS_OF_DESCRIPTION =
  "A balance sheet counts every entry dated through its `asOf`, those dated after today included; without `time` that is every entry in the ledger. For the balances of one day, such as today's, pass that day as `time` (`2026-12-04`).";

/** A report read for its summary, and what the summary adds to it. */
export interface SummarySource<T> {
  readonly data: T;
  /** The ledger's declared `operating_currency`, in order (w1/216). */
  readonly operatingCurrencies: string[];
  /** See {@link withWarnings}. */
  readonly warnings: string[];
}

/**
 * The summary with `warnings`: what a reader has to know before they quote
 * its figures, one line each, such as an account that the ledger does not
 * have (w31-routine/812). They come first, before figures that can run to
 * thousands of lines, and are absent when there is nothing to say.
 */
export function withWarnings<T extends object>(
  summary: T,
  warnings: readonly string[],
): T & { readonly warnings?: readonly string[] } {
  return warnings.length > 0 ? { warnings, ...summary } : summary;
}

/**
 * Per currency other than the summary's, the amount its headline number
 * leaves out — net worth, net profit, an interval's total, or the net worth
 * of a point of the overview's series. Present only
 * when the stated currency does not carry everything. Under `units`, or a conversion the
 * ledger has no prices for, stocks and funds stay in their own commodities
 * and appear here rather than vanishing from the totals (w23-routine/050).
 */
type OtherCurrencies = Readonly<Record<string, number>>;

/**
 * A currency the requested conversion could not reach: its amounts stayed
 * in `from` because no `to` price was on or before the day they were valued
 * on (w23-routine/m16) — holdings' `missing_prices` shape. Income and
 * expenses are valued on each posting's own date and balances at the
 * interval's end, so where the ledger has a `to` price, only a later one,
 * the income statement, interval totals and the overview name the days that
 * need one in `dates` and the pair's first price in `firstPriceDate`, as
 * `bea`'s `missing_price_dates` does (w31-routine/480, 788). Without `dates`,
 * those three mean no price at any date; the balance sheet values every
 * balance at `asOf`, and names no dates.
 */
interface MissingPrice {
  readonly from: string;
  readonly to: string;
  readonly dates?: readonly string[];
  readonly firstPriceDate?: string;
}

/** One account and what it holds, in the summary's currency. */
export interface AccountBalance {
  readonly account: string;
  readonly balance: number;
}

export interface BalanceSheetSummary {
  /** Last date the statement covers, or `null` for an empty ledger. */
  readonly asOf: string | null;
  readonly currency: string;
  /**
   * How every amount below is valued (w6/009). `units` reports positions
   * unconverted, `cost` at their booked cost, and `latest-price` — a currency
   * conversion or `at_value` — at the latest price on or before `asOf`, so a
   * past period is priced as of its own last day (w3-routine/500, w1/193). A
   * conversion to a currency the ledger has no prices for converts nothing,
   * so it reads `units` (w23-routine/050). An omitted conversion is the conversion
   * to the currency it defaults to, and is labelled the same way (w31-routine/413).
   */
  readonly valuation: "units" | "cost" | "latest-price";
  /** What `netWorth` leaves out, per other currency. */
  readonly otherCurrencies?: OtherCurrencies;
  /** Present only when the requested conversion did not reach everything. */
  readonly missingPrices?: readonly MissingPrice[];
  /** Posted accounts omitted because they sit outside the entry file's roots. */
  readonly unrootedAccounts?: readonly string[];
  readonly assets: number;
  readonly liabilities: number;
  readonly equity: number;
  /** Always `assets + liabilities`, on the same basis as the accounts. */
  readonly netWorth: number;
  readonly byAccount: readonly AccountBalance[];
}

export interface IncomeStatementSummary {
  /**
   * Which dates the totals cover.
   *
   * `to` is the last chart bucket's inclusive end, which is the statement's
   * end. `from` is `null`: every chart point is dated by its bucket's **end**,
   * so the first point names the end of the first month or quarter rather than
   * the day the totals start — August's results are not August 31's — and the
   * payload carries no other start (w6/005). `time` is the selection exactly
   * as the caller made it, `null` for the whole history, so the scope stays
   * legible without a second time-expression parser guessing at its start.
   */
  readonly period: {
    readonly from: string | null;
    readonly to: string | null;
    readonly time: string | null;
  };
  readonly currency: string;
  readonly income: number;
  readonly expenses: number;
  readonly net: number;
  /** What `net` leaves out, per other currency. */
  readonly otherCurrencies?: OtherCurrencies;
  /** Present only when the requested conversion did not reach everything. */
  readonly missingPrices?: readonly MissingPrice[];
  /** Posted accounts omitted because they sit outside the entry file's roots. */
  readonly unrootedAccounts?: readonly string[];
  readonly byAccount: readonly AccountBalance[];
}

/** Net worth at one interval's end, valued at that day's prices. */
interface OverviewPoint {
  readonly date: string;
  readonly netWorth: number;
  /** What this point's `netWorth` leaves out, per other currency. */
  readonly otherCurrencies?: OtherCurrencies;
}

export interface OverviewSummary {
  /**
   * The day `netWorth` counts through, as the ledger service reports it, or
   * `null` for a ledger without a transaction.
   */
  readonly asOf: string | null;
  readonly currency: string;
  /** Net worth at the point of `series` that holds `asOf`, not at its last. */
  readonly netWorth: number;
  /** What `netWorth` leaves out, per other currency. */
  readonly otherCurrencies?: OtherCurrencies;
  /**
   * Present only when the requested conversion did not reach everything, in
   * the headline or at any other point of `series`.
   */
  readonly missingPrices?: readonly MissingPrice[];
  readonly series: readonly OverviewPoint[];
}

interface IntervalTotal {
  readonly period: string;
  readonly total: number;
  /** What `total` leaves out, per other currency. */
  readonly otherCurrencies?: OtherCurrencies;
  readonly byAccount: readonly AccountBalance[];
}

/**
 * The interval series, with its currency stated once.
 *
 * A bare array of intervals has nowhere to say what unit its numbers are in,
 * and repeating the currency on every interval is the duplication these
 * summaries exist to remove — so the intervals sit under one named field.
 */
export interface IntervalTotalsSummary {
  readonly currency: string;
  /** Present only when the requested conversion did not reach everything. */
  readonly missingPrices?: readonly MissingPrice[];
  readonly intervals: readonly IntervalTotal[];
}

/** A currency-keyed balance, as every Fava payload spells it. */
type Balance = Record<string, string>;

/**
 * Which currency the summary reports in.
 *
 * In order (w1/216):
 * - the caller's `conversion`, when the data carries it or it is one of the
 *   ledger's operating currencies — a requested currency the ledger never
 *   uses would make every total zero, which reads as "no money" rather than
 *   "wrong currency", but the ledger's own reporting currency always means
 *   something, with what stayed unconverted in `otherCurrencies`;
 * - the first operating currency the data carries;
 * - the most common currency across the balances, ties broken by name, never
 *   by the order a payload happens to list them.
 */
export function resolveCurrency(
  balances: readonly Balance[],
  requested?: string,
  operating: readonly string[] = [],
): string {
  const counts = new Map<string, number>();
  for (const balance of balances) {
    // A period with no postings comes back with no balance at all, and a
    // ledger of those must still produce a summary rather than a crash.
    if (!balance || typeof balance !== "object") continue;
    for (const currency of Object.keys(balance)) {
      counts.set(currency, (counts.get(currency) ?? 0) + 1);
    }
  }
  if (requested && (counts.has(requested) || operating.includes(requested))) {
    return requested;
  }
  const declared = operating.find((currency) => counts.has(currency));
  if (declared) return declared;
  let best = requested ?? operating[0] ?? "USD";
  let bestCount = 0;
  const byName = [...counts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [currency, count] of byName) {
    if (count > bestCount) {
      best = currency;
      bestCount = count;
    }
  }
  return best;
}

function amount(balance: Balance | null | undefined, currency: string): number {
  const raw = balance?.[currency];
  if (raw === undefined) return 0;
  const value = Number(raw);
  return Number.isFinite(value) ? value : 0;
}

/**
 * `{ otherCurrencies }` with the sum of `balances` in every currency but
 * `currency`, zeros dropped — or nothing, when no other currency remains.
 */
function otherCurrencies(
  balances: readonly (Balance | null | undefined)[],
  currency: string,
  sign = 1,
): { otherCurrencies?: OtherCurrencies } {
  const totals = new Map<string, BigNumber>();
  for (const balance of balances) {
    for (const [code, raw] of Object.entries(balance ?? {})) {
      const value = Number(raw);
      if (code === currency || !Number.isFinite(value)) continue;
      totals.set(code, (totals.get(code) ?? new BigNumber(0)).plus(raw));
    }
  }
  const entries = [...totals]
    .filter(([, value]) => !value.isZero())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([code, value]) => [code, value.times(sign).toNumber()]);
  return entries.length > 0
    ? { otherCurrencies: Object.fromEntries(entries) }
    : {};
}

/**
 * `{ missingPrices }` for an explicit currency conversion that left money
 * elsewhere: every other currency the summary reports or its accounts still
 * hold, plus the summary's own currency when the data never reached the
 * requested one (a USD-only ledger asked for EUR states USD with no hint
 * otherwise). Nothing for a strategy (`units`, `at_cost`, `at_value`), an
 * omitted conversion, or a fully converted report. `others` are the
 * currencies left out of the headline; `accounts` the balances behind it.
 *
 * The accounts count even where they net to nothing. A conversion leaves an
 * amount in its own currency only when no price reaches the target, so a
 * 40 EUR reclassification under `conversion=USD` with no EUR price is
 * unconverted EUR on both accounts, though no total holds any EUR to put in
 * `otherCurrencies`. `byAccount` reads the stated currency only, so it leaves
 * those accounts out, as it does when the EUR does not net to zero, and this
 * is what says why (w31-routine/363).
 *
 * `dated` are the rows' `missing_price_dates`: each day an amount stayed in
 * its currency before its pair's first price. They date that currency's leg,
 * and name it even where its amounts net to nothing (w31-routine/480).
 */
function missingPrices(
  requested: string | undefined,
  currency: string,
  others: readonly string[],
  accounts: readonly (Balance | null | undefined)[],
  dated: readonly MissingPriceDatePublic[] = [],
): { missingPrices?: MissingPrice[] } {
  if (!requested) return {};
  const from = new Set(others);
  for (const balance of accounts) {
    for (const [code, raw] of Object.entries(balance ?? {})) {
      const value = Number(raw);
      if (Number.isFinite(value) && value !== 0) from.add(code);
    }
  }
  const days = new Map<string, { dates: Set<string>; first: string }>();
  for (const entry of dated) {
    if (entry.to !== requested) continue;
    from.add(entry.from);
    const leg = days.get(entry.from);
    if (!leg)
      days.set(entry.from, {
        dates: new Set([entry.date]),
        first: entry.first_price_date,
      });
    else {
      leg.dates.add(entry.date);
      if (entry.first_price_date < leg.first)
        leg.first = entry.first_price_date;
    }
  }
  if (currency !== requested) from.add(currency);
  from.delete(requested);
  return from.size > 0
    ? {
        missingPrices: [...from]
          .sort((a, b) => a.localeCompare(b))
          .map((code) => {
            const leg = days.get(code);
            return {
              from: code,
              to: requested,
              ...(leg && {
                dates: [...leg.dates].sort(),
                firstPriceDate: leg.first,
              }),
            };
          }),
      }
    : {};
}

/** Every row's `missing_price_dates`, for {@link missingPrices}. */
const datedRows = (
  rows: readonly Pick<DateAndBalancePublic, "missing_price_dates">[],
): MissingPriceDatePublic[] =>
  rows.flatMap((row) => row.missing_price_dates ?? []);

/** The currencies an `otherCurrencies` result names. */
const namesOf = (result: { otherCurrencies?: OtherCurrencies }): string[] =>
  Object.keys(result.otherCurrencies ?? {});

/** A hierarchy root's own and children's balances, which sum to its total. */
function rootBalances(
  node: SerializableTreeNodePublic | null | undefined,
): Balance[] {
  return node ? [node.balance_children, node.balance] : [];
}

/**
 * The balances a summary chooses its currency from.
 *
 * Transfers and reclassifications can cancel every aggregate while their
 * accounts still move, and a currency read off nothing falls back to whatever
 * was requested or to the operating currency — a strategy name, or a currency
 * the period never touched — so every account then reads as zero and
 * disappears (w6/004, w6/006, w31-routine/362). The aggregates keep their policy
 * whenever they name a currency; only when none does are the accounts' own
 * balances consulted. Every summary with a `byAccount` goes through here.
 */
function currencyEvidence(
  aggregates: readonly Balance[],
  accounts: readonly Balance[],
): readonly Balance[] {
  return aggregates.some(
    (balance) =>
      balance && typeof balance === "object" && Object.keys(balance).length > 0,
  )
    ? aggregates
    : accounts;
}

/**
 * A conversion strategy describes how to value postings, not their currency.
 * `units_by_cost` is raw units keyed by cost currency (`VTI {EUR}`, `EUR {}`;
 * w4/m58), so its keys are positions, not a currency anything converted to.
 */
const STRATEGIES = new Set(["units", "at_cost", "at_value", "units_by_cost"]);
function requestedCurrency(conversion?: string): string | undefined {
  return conversion !== undefined && STRATEGIES.has(conversion)
    ? undefined
    : conversion;
}

/**
 * The currency the ledger service converted to: the one requested, or for an
 * omitted conversion the one it defaults to, the first operating currency,
 * else USD (`resolveConversion` in the ledger service). Nothing for a
 * strategy. An omitted conversion on a EUR ledger that declares no operating
 * currency still converts to USD, so with no USD prices it values nothing
 * (w31-routine/413).
 */
function conversionTarget(
  conversion: string | undefined,
  operating: readonly string[],
): string | undefined {
  return conversion ? requestedCurrency(conversion) : (operating[0] ?? "USD");
}

/** Every node's own balance in a hierarchy, descendants included. */
function ownBalances(
  node: SerializableTreeNodePublic | null | undefined,
  into: Balance[] = [],
): Balance[] {
  if (!node) return into;
  into.push(node.balance);
  for (const child of node.children ?? []) ownBalances(child, into);
  return into;
}

/**
 * Every account in a hierarchy that holds something, with its own balance.
 *
 * The node's own `balance` rather than `balance_children`: a parent's children
 * are listed individually, so reporting both would count the same money twice.
 * Zero-balance accounts are dropped — an agent asking what the books hold is
 * not asking which accounts exist, and the vocabulary resource answers that.
 */
export function flattenHierarchy(
  node: SerializableTreeNodePublic | null | undefined,
  currency: string,
  into: AccountBalance[] = [],
): AccountBalance[] {
  if (!node) return into;
  const balance = amount(node.balance, currency);
  if (balance !== 0 && node.account)
    into.push({ account: node.account, balance });
  for (const child of node.children ?? []) {
    flattenHierarchy(child, currency, into);
  }
  return into;
}

/**
 * The exact decimal sum of amounts, as a JSON number.
 *
 * Each amount is the ledger's decimal string read as a number. Up to 15
 * significant digits, `String(n)` gives that decimal back exactly, so summing
 * those strings adds no float noise: `3609.87 + -2703.29` is `906.58`, where
 * float addition printed `906.5799999999999` (w23-routine/013). A longer amount was
 * already rounded when it was read, and the sum carries that rounding
 * (w31-routine/147).
 */
function sum(...values: number[]): number {
  return values
    .reduce((acc, value) => acc.plus(String(value)), new BigNumber(0))
    .toNumber();
}

/** A hierarchy root's total, which is what its children sum to. */
function total(
  node: SerializableTreeNodePublic | null | undefined,
  currency: string,
): number {
  if (!node) return 0;
  return sum(
    amount(node.balance_children, currency),
    amount(node.balance, currency),
  );
}

function lastDate(series: readonly { date: string }[]): string | null {
  return series.length > 0 ? series[series.length - 1].date : null;
}

export function summarizeBalanceSheet(
  data: BalanceSheetDataPublic,
  conversion?: string,
  operating: readonly string[] = [],
): BalanceSheetSummary {
  const accounts = [
    ...ownBalances(data.assets_hierarchy_data),
    ...ownBalances(data.liabilities_hierarchy_data),
    ...ownBalances(data.equity_hierarchy_data),
  ];
  const currency = resolveCurrency(
    currencyEvidence(
      [
        ...data.net_worth_data.map((point) => point.balance),
        data.assets_hierarchy_data?.balance_children ?? {},
      ],
      accounts,
    ),
    requestedCurrency(conversion),
    operating,
  );
  const assets = total(data.assets_hierarchy_data, currency);
  const liabilities = total(data.liabilities_hierarchy_data, currency);
  const equity = total(data.equity_hierarchy_data, currency);
  const requested = requestedCurrency(conversion);
  const target = conversionTarget(conversion, operating);
  const others = otherCurrencies(
    [
      ...rootBalances(data.assets_hierarchy_data),
      ...rootBalances(data.liabilities_hierarchy_data),
    ],
    currency,
  );
  return {
    asOf: lastDate(data.net_worth_data),
    currency,
    valuation:
      conversion === "units" ||
      conversion === "units_by_cost" ||
      (target && currency !== target)
        ? "units"
        : conversion === "at_cost"
          ? "cost"
          : "latest-price",
    ...others,
    ...missingPrices(requested, currency, namesOf(others), accounts),
    ...(data.unrooted_accounts?.length && {
      unrootedAccounts: data.unrooted_accounts,
    }),
    assets,
    liabilities,
    equity,
    // From the trees, never the net-worth series: the ledger values each
    // series point at its interval end but the trees at the latest price, so
    // under a historical filter the series point belongs to a different
    // snapshot than the accounts this summary reports (w6/009).
    netWorth: sum(assets, liabilities),
    byAccount: [
      ...flattenHierarchy(data.assets_hierarchy_data, currency),
      ...flattenHierarchy(data.liabilities_hierarchy_data, currency),
      ...flattenHierarchy(data.equity_hierarchy_data, currency),
    ],
  };
}

export function summarizeIncomeStatement(
  data: IncomeStatementDataPublic,
  conversion?: string,
  time?: string,
  operating: readonly string[] = [],
): IncomeStatementSummary {
  const accounts = [
    ...ownBalances(data.income_hierarchy_data),
    ...ownBalances(data.expenses_hierarchy_data),
  ];
  const currency = resolveCurrency(
    currencyEvidence(
      [
        ...data.net_profit_data.map((point) => point.balance),
        data.income_hierarchy_data?.balance_children ?? {},
      ],
      accounts,
    ),
    requestedCurrency(conversion),
    operating,
  );
  const income = total(data.income_hierarchy_data, currency);
  const expenses = total(data.expenses_hierarchy_data, currency);
  const others = otherCurrencies(
    [
      ...rootBalances(data.income_hierarchy_data),
      ...rootBalances(data.expenses_hierarchy_data),
    ],
    currency,
    -1,
  );
  return {
    period: {
      from: null,
      to: lastDate(data.net_profit_data),
      time: time ?? null,
    },
    currency,
    income,
    expenses,
    // Beancount signs income negative and expenses positive, so the profit is
    // their sum — not their difference, which would double the loss.
    net: -sum(income, expenses),
    ...others,
    // The rows value the same postings as the trees, and know their days.
    ...missingPrices(
      requestedCurrency(conversion),
      currency,
      namesOf(others),
      accounts,
      datedRows([...(data.income_data ?? []), ...(data.expenses_data ?? [])]),
    ),
    ...(data.unrooted_accounts?.length && {
      unrootedAccounts: data.unrooted_accounts,
    }),
    byAccount: [
      ...flattenHierarchy(data.income_hierarchy_data, currency),
      ...flattenHierarchy(data.expenses_hierarchy_data, currency),
    ],
  };
}

/**
 * Each point of the net-worth series is valued at its own date, so one before
 * a holding's first price leaves that holding out. It says so itself: read
 * from the latest point alone, shares quoted from April on made January to
 * March look complete and April look like a gain of all they are worth
 * (w31-routine/788).
 *
 * The series runs on to the last entry, and people enter rent ahead, so its
 * last point can be months away: the headline is the point that holds the day
 * the ledger service gives as now (w31-routine/813). A ledger service that
 * does not give one yet leaves the last point, without an `asOf`.
 */
export function summarizeOverview(
  data: OverviewPublic,
  conversion?: string,
  operating: readonly string[] = [],
): OverviewSummary {
  const currency = resolveCurrency(
    data.net_worth_data.map((point) => point.balance),
    requestedCurrency(conversion),
    operating,
  );
  const series = data.net_worth_data.map(
    (point): OverviewPoint => ({
      date: point.date,
      netWorth: amount(point.balance, currency),
      ...otherCurrencies([point.balance], currency),
    }),
  );
  const asOf = data.as_of ?? null;
  const now =
    series.find((point) => asOf !== null && point.date >= asOf) ??
    series.at(-1);
  return {
    asOf,
    currency,
    netWorth: now?.netWorth ?? 0,
    ...(now?.otherCurrencies && { otherCurrencies: now.otherCurrencies }),
    // The accounts behind net worth: what assets and liabilities hold.
    ...missingPrices(
      requestedCurrency(conversion),
      currency,
      series.flatMap(namesOf),
      [
        ...ownBalances(data.assets_hierarchy_data),
        ...ownBalances(data.liabilities_hierarchy_data),
      ],
      datedRows(data.net_worth_data),
    ),
    series,
  };
}

export function summarizeIntervalTotals(
  data: readonly DateAndBalanceWithAccountBalancePublic[],
  conversion?: string,
  operating: readonly string[] = [],
): IntervalTotalsSummary {
  const accounts = data.flatMap((point) =>
    Object.values(point.account_balances ?? {}),
  );
  const currency = resolveCurrency(
    currencyEvidence(
      data.map((point) => point.balance),
      accounts,
    ),
    requestedCurrency(conversion),
    operating,
  );
  const rows = data.map((point) => ({
    point,
    others: otherCurrencies([point.balance], currency),
  }));
  return {
    currency,
    ...missingPrices(
      requestedCurrency(conversion),
      currency,
      rows.flatMap(({ others }) => namesOf(others)),
      accounts,
      datedRows(data),
    ),
    intervals: rows.map(({ point, others }) => ({
      period: point.date,
      total: amount(point.balance, currency),
      ...others,
      byAccount: Object.entries(point.account_balances ?? {})
        .map(([account, balance]) => ({
          account,
          balance: amount(balance, currency),
        }))
        .filter((entry) => entry.balance !== 0),
    })),
  };
}
