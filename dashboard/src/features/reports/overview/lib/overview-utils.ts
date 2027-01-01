import {
  negateDecimalNumber,
  parseDecimalNumber,
  sumDecimalFractions,
  sumDecimalNumbers,
} from "@/common/lib/beancount/decimal-number";
import { fractionDigitsOf } from "@/common/lib/format/format-number";
import {
  type CurrencyAmount,
  compareCurrencyCodes,
  prioritizeCurrency,
} from "@/common/lib/beancount/currency-amount";

// The amount type and its ordering live with the ledger helpers every
// feature shares; the Overview's modules keep importing them from here.
export { type CurrencyAmount, prioritizeCurrency };
import { formatLedgerDate } from "@/common/lib/format/ledger-date";
import {
  parseConcreteTimeFilter,
  readTimeFilter,
} from "@/common/lib/fava-options/time-filter";
import type { FiscalYearEnd } from "@/common/lib/fava-options/fiscal-year";
import {
  balanceToAmounts,
  chooseDisplayUnit,
  collectUnits,
  readBalance,
  toExactAmount,
  toFiniteAmount,
  type UnitAmounts,
} from "./unit-amounts";

export type DataSeries = Array<{
  date: string;
  balance: Record<string, unknown>;
}>;

export type IntervalDataSeries = Array<{
  date: string;
  balance: Record<string, unknown>;
  accountBalances: Record<string, unknown>;
}>;

export type HierarchyNode = {
  account: string;
  balance?: Record<string, unknown> | null;
  children?: HierarchyNode[];
};

export type AccountBalanceRow = {
  account: string;
  kind: "asset" | "liability";
  amounts: CurrencyAmount[];
  sortValue: number;
};

export type MovementCategory = {
  account: string;
  amounts: CurrencyAmount[];
  /**
   * Its part of the listed rows' sum in the total's unit, 0 to 1. None for a
   * row without that unit: vacation hours are no part of a dollar total.
   */
  share?: number;
};

export type MovementSnapshot = {
  date: string;
  total: CurrencyAmount[];
  average: CurrencyAmount[];
  categories: MovementCategory[];
};

type OverviewData = {
  netWorthData?: DataSeries | null;
  assetsData?: DataSeries | null;
  liabilitiesData?: DataSeries | null;
  incomeIntervalData?: IntervalDataSeries | null;
  incomeData?: DataSeries | null;
  expensesIntervalData?: IntervalDataSeries | null;
  expensesData?: DataSeries | null;
  assetsHierarchyData?: unknown;
  liabilitiesHierarchyData?: unknown;
  incomeHierarchyData?: unknown;
  expensesHierarchyData?: unknown;
};

function hasNonZeroAmount(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  return Object.values(value).some((amount) => {
    const numeric = toFiniteAmount(amount);
    return numeric !== null && numeric !== 0;
  });
}

/** A zero total can still contain offsetting activity in individual accounts. */
function pointHasActivity(
  point: DataSeries[number] | IntervalDataSeries[number],
): boolean {
  return (
    hasNonZeroAmount(point.balance) ||
    ("accountBalances" in point &&
      Object.values(point.accountBalances ?? {}).some(hasNonZeroAmount))
  );
}

function hierarchyHasActivity(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hierarchyHasActivity);
  if (!value || typeof value !== "object") return false;

  const node = value as Record<string, unknown>;
  return (
    node.hasTxns === true ||
    hasNonZeroAmount(node.balance) ||
    hasNonZeroAmount(node.balanceChildren) ||
    hasNonZeroAmount(node.cost) ||
    hasNonZeroAmount(node.costChildren) ||
    hierarchyHasActivity(node.children)
  );
}

/**
 * Reports whether an overview contains financial activity worth charting.
 * Empty ledgers can still return zero-filled points and account-tree roots, so
 * array length alone is not sufficient for deciding whether to show charts.
 */
export function hasOverviewActivity(
  overview: OverviewData | null | undefined,
): boolean {
  if (!overview) return false;

  const series = [
    overview.netWorthData,
    overview.assetsData,
    overview.liabilitiesData,
    overview.incomeIntervalData,
    overview.incomeData,
    overview.expensesIntervalData,
    overview.expensesData,
  ];
  const hasSeriesActivity = series.some((points) =>
    points?.some(pointHasActivity),
  );

  return (
    hasSeriesActivity ||
    [
      overview.assetsHierarchyData,
      overview.liabilitiesHierarchyData,
      overview.incomeHierarchyData,
      overview.expensesHierarchyData,
    ].some(hierarchyHasActivity)
  );
}

export function getBalanceAmounts(
  balance: Record<string, unknown> | null | undefined,
  inverted = false,
): CurrencyAmount[] {
  if (!balance) return [];

  return Object.entries(balance)
    .map(([currency, value]): CurrencyAmount | null => {
      const numeric = toFiniteAmount(value);
      if (numeric === null) return null;
      const exact = toExactAmount(value);
      return {
        currency,
        value: inverted ? -numeric : numeric,
        ...(exact !== null && {
          exact: inverted ? negateDecimalNumber(exact) : exact,
        }),
      };
    })
    .filter((amount): amount is CurrencyAmount => amount !== null)
    .sort((a, b) => compareCurrencyCodes(a.currency, b.currency));
}

/**
 * What a point holds outside the units its chart draws. Money without a price
 * stays in its own unit, so a line in USD steps up on the day euros are
 * exchanged: the months before name the euros beside their dollars
 * (w31-routine/788).
 */
export function amountsOutside(
  balance: Record<string, unknown> | null | undefined,
  drawn: readonly string[],
): CurrencyAmount[] {
  return getBalanceAmounts(balance).filter(
    ({ currency, value }) => value !== 0 && !drawn.includes(currency),
  );
}

/** An amount with every digit the ledger recorded, and its unit. */
export function amountText(
  { currency, value, exact = String(value) }: CurrencyAmount,
  formatNumber: (
    value: string,
    currency: string,
    fractionDigits?: number,
  ) => string,
): string {
  return `${formatNumber(exact, currency, fractionDigitsOf(exact))} ${currency}`;
}

/** The ledger omits zero quantities from a recorded balance. */
export function zeroAmountForEmptyBalance(
  balance: DataSeries[number]["balance"] | undefined,
  currency: string,
): CurrencyAmount | null {
  return balance && Object.keys(balance).length === 0
    ? { currency, value: 0, exact: "0" }
    : null;
}

const decimalOf = (amount: CurrencyAmount) =>
  amount.exact ?? parseDecimalNumber(String(amount.value)) ?? "0";

/**
 * `latest - previous` for two amounts in one currency, as an exact decimal
 * when both carry the ledger's (w4/m52).
 */
export function amountDifference(
  latest: CurrencyAmount,
  previous: CurrencyAmount,
): string {
  return sumDecimalNumbers([
    decimalOf(latest),
    negateDecimalNumber(decimalOf(previous)),
  ]);
}

/**
 * Change relative to the baseline's magnitude, defined from a nonzero start
 * through the same side of zero or up to zero itself.
 * Pass a difference from exact decimals when the displayed amount already has one.
 */
export function changeRatio(
  baseline: number,
  value: number,
  difference = value - baseline,
): number | null {
  if (
    baseline === 0 ||
    (value !== 0 && Math.sign(value) !== Math.sign(baseline))
  ) {
    return null;
  }
  return difference / Math.abs(baseline);
}

export function getComparableAmount(
  amounts: CurrencyAmount[],
  preferredCurrency: string,
): CurrencyAmount | null {
  return (
    amounts.find((amount) => amount.currency === preferredCurrency) ??
    (amounts.length === 1 ? amounts[0] : null)
  );
}

/**
 * Every account in the hierarchy, parents and roots included. A node's own
 * `balance` holds just its direct postings (`balanceChildren` rolls up the
 * subtree), so reading each node's own balance counts every posting once.
 * Keeping only leaves dropped a parent's real holdings, and with them whole
 * Accounts rows and distribution slices (w4/1030). Callers drop zero rows.
 */
function flattenHierarchy(input?: unknown): HierarchyNode[] {
  if (!input) return [];
  const roots: HierarchyNode[] = Array.isArray(input)
    ? (input as HierarchyNode[])
    : [input as HierarchyNode];

  const nodes: HierarchyNode[] = [];
  const stack = [...roots];
  while (stack.length) {
    const node = stack.pop();
    if (!node) continue;
    nodes.push(node);
    if (Array.isArray(node.children)) stack.push(...node.children);
  }
  return nodes;
}

export function buildAccountBalanceRows({
  assets,
  liabilities,
  preferredCurrency,
  invertLiabilities,
}: {
  assets?: unknown;
  liabilities?: unknown;
  preferredCurrency: string;
  invertLiabilities: boolean;
}): AccountBalanceRow[] {
  const buildRows = (
    input: unknown,
    kind: AccountBalanceRow["kind"],
    inverted: boolean,
  ) =>
    flattenHierarchy(input)
      .map((node): AccountBalanceRow => {
        const amounts = prioritizeCurrency(
          getBalanceAmounts(node.balance, inverted),
          preferredCurrency,
        );
        const comparable = getComparableAmount(amounts, preferredCurrency);
        const fallbackMagnitude = Math.max(
          0,
          ...amounts.map((amount) => Math.abs(amount.value)),
        );
        return {
          account: node.account,
          kind,
          amounts,
          sortValue: Math.abs(comparable?.value ?? fallbackMagnitude),
        };
      })
      .filter((row) => row.amounts.some((amount) => amount.value !== 0));

  return [
    ...buildRows(assets, "asset", false),
    ...buildRows(liabilities, "liability", invertLiabilities),
  ].sort(
    (a, b) => b.sortValue - a.sortValue || a.account.localeCompare(b.account),
  );
}

/**
 * One side of the balance sheet (assets or liabilities) as a total, unit by
 * unit and summed exactly: every account's own balance counted once, as its
 * rows are, so the rows below a total add up to it. The operating currency
 * comes first; units without a price stay apart rather than added into it.
 */
export function sumSideBalance(
  input: unknown,
  inverted: boolean,
  preferredCurrency: string,
): CurrencyAmount[] {
  const total: UnitAmounts = new Map();
  for (const node of flattenHierarchy(input)) {
    readBalance(node.balance, inverted, total);
  }
  return prioritizeCurrency(
    [...total]
      .map(([currency, exact]) => ({ currency, value: Number(exact), exact }))
      .filter((amount) => amount.value !== 0),
    preferredCurrency,
  );
}

export function getIntervalDates(
  income: IntervalDataSeries,
  expenses: IntervalDataSeries,
): string[] {
  return Array.from(
    new Set([
      ...income.map((point) => point.date),
      ...expenses.map((point) => point.date),
    ]),
  ).sort((a, b) => a.localeCompare(b));
}

export function getLatestActiveIntervalDate(
  income: IntervalDataSeries,
  expenses: IntervalDataSeries,
  through?: string,
): string | undefined {
  return [...income, ...expenses].reduce<string | undefined>(
    (latest, point) =>
      (!through || point.date <= through) &&
      pointHasActivity(point) &&
      (!latest || point.date > latest)
        ? point.date
        : latest,
    undefined,
  );
}

/**
 * Each unit's mean over the preceding points, from the ledger's decimals. It
 * is rounded once, two places past the finest source amount: a mean over two
 * points is then exact and one over three (10/3) stops there, while doubles
 * read 9007199254740993 as …992 and rounding to cents made a 0.003 BTC
 * average 0 (w4/1029). Display applies the unit's own digits afterwards.
 */
function averageBalances(
  points: IntervalDataSeries,
  inverted: boolean,
  preferredCurrency: string,
): CurrencyAmount[] {
  if (points.length === 0) return [];
  const totals = new Map<string, string[]>();
  for (const point of points) {
    for (const amount of getBalanceAmounts(point.balance, inverted)) {
      totals.set(amount.currency, [
        ...(totals.get(amount.currency) ?? []),
        decimalOf(amount),
      ]);
    }
  }
  return prioritizeCurrency(
    Array.from(totals, ([currency, amounts]) => {
      const exact = sumDecimalFractions(
        [
          {
            value: sumDecimalNumbers(amounts),
            numerator: 1,
            denominator: points.length,
          },
        ],
        Math.max(0, ...amounts.map(fractionDigitsOf)) + 2,
      );
      return { currency, value: Number(exact), exact };
    }),
    preferredCurrency,
  );
}

export function getMovementSnapshot({
  series,
  date,
  preferredCurrency,
  inverted,
}: {
  series: IntervalDataSeries;
  date: string;
  preferredCurrency: string;
  inverted: boolean;
}): MovementSnapshot {
  const point = series.find((candidate) => candidate.date === date);
  const previousPoints = series
    .filter((candidate) => candidate.date < date)
    .slice(-3);

  const total = prioritizeCurrency(
    getBalanceAmounts(point?.balance, inverted),
    preferredCurrency,
  );
  // The unit the month's total is read in, which each share is of.
  const unit = getComparableAmount(total, preferredCurrency)?.currency;

  // Only accounts that moved money the card's way this month: spending, or
  // income (`inverted` reads it positive). A refund booked back to an
  // expense, or a reversed income, still lowers the total and is itemized in
  // View all, but it is no top category and no share of one (w5/1271). Each
  // account is measured in the total's unit, else in its own main unit.
  const moving = Object.entries(point?.accountBalances ?? {})
    .map(([account, rawBalance]) => {
      const balance =
        rawBalance && typeof rawBalance === "object"
          ? (rawBalance as Record<string, unknown>)
          : {};
      const amounts = prioritizeCurrency(
        getBalanceAmounts(balance, inverted),
        preferredCurrency,
      );
      const unitAmount = amounts.find((amount) => amount.currency === unit);
      const measure =
        unitAmount ?? getComparableAmount(amounts, preferredCurrency);
      return {
        account,
        amounts,
        inUnit: unitAmount !== undefined,
        size:
          measure?.value ??
          Math.max(0, ...amounts.map((amount) => amount.value)),
      };
    })
    .filter((category) => category.size > 0)
    .sort((a, b) => b.size - a.size || a.account.localeCompare(b.account));

  // The largest accounts in the total's own unit, each a share of their sum:
  // the net total is smaller than what was spent whenever a refund lowers
  // it. A 401k contribution counted in its plan's unit is not ranked among
  // dollars; a month with nothing in the total's unit lists what it has.
  const inUnit = moving.filter((category) => category.inUnit);
  const gross = inUnit.reduce((sum, category) => sum + category.size, 0);
  const categories: MovementCategory[] =
    inUnit.length > 0
      ? inUnit.map(({ account, amounts, size }) => ({
          account,
          amounts,
          share: size / gross,
        }))
      : moving.map(({ account, amounts }) => ({ account, amounts }));

  const average = averageBalances(previousPoints, inverted, preferredCurrency);
  const zero = zeroAmountForEmptyBalance(
    point?.balance,
    getComparableAmount(average, preferredCurrency)?.currency ??
      preferredCurrency,
  );
  return {
    date,
    total: zero ? [zero] : total,
    average,
    categories,
  };
}

/**
 * Formats a period date as a month-and-year label in the application language.
 *
 * `language` is required: with an undefined locale `Intl.DateTimeFormat` falls
 * back to the browser's preference, so a French app viewed in an en-US browser
 * renders "December 2016" next to French headings (and vice versa).
 */
export function formatPeriodMonth(date: string, language: string): string {
  return (
    formatLedgerDate(date, language, { month: "long", year: "numeric" }) ?? date
  );
}

/** Whether `today` falls in `date`'s month, before `date`. */
export function isPartialMonthlyPeriod(date: string, today: string): boolean {
  return date.slice(0, 7) === today.slice(0, 7) && today < date;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function toLocalISODate(value: Date): string {
  return `${value.getFullYear()}-${pad2(value.getMonth() + 1)}-${pad2(value.getDate())}`;
}

/**
 * Convert an overview monthly interval endpoint (`YYYY-MM-DD`, usually month
 * end) into a Fava time filter. Complete months become `YYYY-MM`; the current
 * unfinished month becomes an inclusive date range ending today so drill-downs
 * do not widen past the card's actual data.
 */
export function intervalDateToTimeFilter(date: string, today: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  const month = date.slice(0, 7);
  return isPartialMonthlyPeriod(date, today) ? `${month}-01 - ${today}` : month;
}

/** Last day of the month containing an inclusive `YYYY-MM-DD` date. */
function monthEndISODate(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return date;
  const [, year, month] = match;
  // Not new Date(year, month, 0), which reads years 0–99 as 1900–1999: a
  // pre-100 month's end came back in the 1900s and never collapsed to its
  // month key. setFullYear takes the year as written.
  const probe = new Date(2000, 0, 1);
  probe.setFullYear(Number(year), Number(month), 0);
  return `${year}-${month}-${pad2(probe.getDate())}`;
}

/**
 * Narrow the drill-down period to the intersection of the selected month and
 * the existing global time filter, so a selection spanning partial months (for
 * example `2026-01-15 - 2026-02-15`) is never widened to a whole month. Falls
 * back to the derived month only when the ranges are disjoint or unparseable.
 *
 * The filter is read as the server reads it (`readTimeFilter`), so `FY…`
 * and relative words such as `day-30 - day` narrow the month too. Those words
 * name the server's day, but the current month ends on the page's `today`. It
 * is passed in, not read from the clock: a server render and the browser's
 * first one must write the same links (w23-routine/484).
 */
export function resolveMovementTimeFilter(
  selectedDate: string,
  existingTime: string | undefined,
  fiscalYearEnd: FiscalYearEnd | undefined,
  today: string,
): string {
  const derived = intervalDateToTimeFilter(selectedDate, today);
  const existing = existingTime?.trim();
  if (!existing) return derived;

  const existingRange = readTimeFilter(existing, fiscalYearEnd);
  const throughToday = parseConcreteTimeFilter(derived);
  if (!existingRange || !throughToday) return derived;
  // A filter can start after today: `day` names tomorrow on an evening west of
  // UTC. The cards hold its days, so it is kept, not widened to the month.
  const derivedRange =
    existingRange.startDate > throughToday.endDate
      ? (parseConcreteTimeFilter(selectedDate.slice(0, 7)) ?? throughToday)
      : throughToday;

  const startDate =
    existingRange.startDate > derivedRange.startDate
      ? existingRange.startDate
      : derivedRange.startDate;
  const endDate =
    existingRange.endDate < derivedRange.endDate
      ? existingRange.endDate
      : derivedRange.endDate;
  if (startDate > endDate) return derived;

  // Collapse to the bare month key when the intersection is the whole month.
  if (
    /^(\d{4})-(\d{2})-01$/.test(startDate) &&
    endDate === monthEndISODate(startDate) &&
    startDate.slice(0, 7) === endDate.slice(0, 7)
  ) {
    return startDate.slice(0, 7);
  }

  return `${startDate} - ${endDate}`;
}

export type DistributionItem = {
  name: string;
  label: string;
  /** The amount as a double, for geometry, ordering and shares. */
  value: number;
  /** The ledger's decimal, for text: a double drops its digits (w4/m53). */
  exact: string;
};

export type DistributionData = {
  items: DistributionItem[];
  /** The one unit every `value` is denominated in, or null when there is none. */
  unit: string | null;
  /** Every unit the underlying accounts hold, so scope can be disclosed. */
  units: string[];
};

/** Distribution slices for one unit; `units` reports what was left out. */
export function buildDistributionData(
  input?: unknown,
  inverse?: boolean,
  /** The ledger's operating currency, preferred when the accounts hold it. */
  preferredCurrency?: string | null,
): DistributionData {
  if (!input) return { items: [], unit: null, units: [] };

  const leaves = flattenHierarchy(input).map((node) => ({
    name: node.account,
    label: (node.account.split(":")?.pop() ?? "Unnamed") as string,
    amounts: balanceToAmounts(node.balance, inverse),
  }));

  const allAmounts = leaves.map((leaf) => leaf.amounts);
  const units = collectUnits(allAmounts);
  const unit = chooseDisplayUnit(allAmounts, preferredCurrency);
  if (!unit) return { items: [], unit: null, units };

  const items = leaves.flatMap((leaf) => {
    const exact = leaf.amounts.get(unit);
    const value = Number(exact);
    return exact !== undefined && Number.isFinite(value) && value !== 0
      ? [{ name: leaf.name, label: leaf.label, value, exact }]
      : [];
  });

  return { items, unit, units };
}

/**
 * The last day the ledger has data for: its newest entry, but never past
 * today, since a future-dated entry does not finish the current month.
 * Without a known entry it is today.
 */
export function resolveDataThrough(
  latestEntry: string | null | undefined,
  today: string,
): string {
  return latestEntry && latestEntry < today ? latestEntry : today;
}

/**
 * A period, dated by its last day, that ends after the ledger's data does: a
 * month still running, or one whose entries stop part-way (a ledger last
 * written on 8 September). Its totals are a part, not a month.
 */
export function isPeriodIncomplete(
  periodDate: string,
  dataThrough: string,
): boolean {
  return periodDate > dataThrough;
}

/**
 * The periods a history shows around `selected`: pages of `size` counted back
 * from the latest period, so selecting a period inside the page never moves
 * the page, and stepping past its edge turns to the next one.
 */
export function periodPage(
  dates: ReadonlyArray<string>,
  selected: string,
  size = 12,
): string[] {
  const index = dates.indexOf(selected);
  if (index < 0 || dates.length <= size) return [...dates];
  const page = Math.floor((dates.length - 1 - index) / size);
  const end = dates.length - page * size;
  return dates.slice(Math.max(0, end - size), end);
}

const DAY_MS = 86_400_000;

/** Whole days from one `YYYY-MM-DD` date to another. */
function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS,
  );
}

/**
 * A ledger whose entries stopped well before today: a month and a half
 * without one. Its last month is where the record ends, not a month still
 * running.
 */
export function isLedgerDormant(dataThrough: string, today: string): boolean {
  return daysBetween(dataThrough, today) > 45;
}

/** How long ago `date` was, in the reader's language ("9 years ago"). */
export function formatTimeAgo(
  date: string,
  today: string,
  language: string,
): string {
  const days = Math.max(0, daysBetween(date, today));
  const relative = new Intl.RelativeTimeFormat(language, { numeric: "auto" });
  if (days >= 365) return relative.format(-Math.floor(days / 365.25), "year");
  if (days >= 60) return relative.format(-Math.floor(days / 30.44), "month");
  if (days >= 14) return relative.format(-Math.floor(days / 7), "week");
  return relative.format(-days, "day");
}

/**
 * The month the Overview opens on, given the one it would otherwise pick. A
 * ledger that stopped part-way through its last month opens on the month
 * before: eight days of a month that never finished say nothing about it.
 * A running month stays, since that is the one its writer is living in.
 */
export function settledOpeningMonth(
  dates: ReadonlyArray<string>,
  candidate: string,
  dataThrough: string,
  today: string,
): string {
  if (
    !candidate ||
    !isLedgerDormant(dataThrough, today) ||
    !isPeriodIncomplete(candidate, dataThrough)
  )
    return candidate;
  return dates[dates.indexOf(candidate) - 1] ?? candidate;
}
