/**
 * w23-routine/315: mobile gave a period still running its final verdict. On the
 * w5/1497 fiscal fixture the Rent card read "Below target · $3,600.00 of
 * $21,600.00" under YTD on 2026-12-09, where the dashboard reads "In progress
 * 17%". The dashboard keeps a period in progress through its last day unless
 * it is already above target (`budgetPeriodInProgress`, 53bb67ac2), and its
 * w5/1510 cases run here too, on the Budget card and on Home's panel alike.
 */
import { negateDecimal } from "../../../../common/decimal-number";
import {
  formatPercentWhole,
  wholeProgressPercent,
} from "../../../../common/number-utils";
import type { FiscalYearEnd } from "../../../../common/fiscal-year";
import {
  budgetPeriodInProgress,
  budgetedThrough,
  calculateBudgetForIntervalExact,
  currentPeriodRange,
  groupDirection,
  type BudgetGroup,
  type BudgetStatus,
} from "../budget-selectors";
import { STATUS_LABEL_KEYS } from "../budget-labels";
import {
  selectBudgetCardStats,
  selectPointFavorability,
  statusTone,
} from "../select-budget-card-stats";
import { selectBudgetPanelRows } from "../../../home-screen/selectors/select-budget-panel";

const JUNE_30: FiscalYearEnd = { month: 6, day: 30 };

const budget = (
  account: string,
  interval: string,
  amount: string,
  date: string,
  fiscalYearEnd?: FiscalYearEnd,
): BudgetGroup => ({
  account,
  interval,
  currency: "USD",
  amount: `${amount} USD`,
  value: Number(amount),
  entry_hash: account,
  budgetHistory: [
    { date, interval, amount: `${amount} USD`, entry_hash: account },
  ],
  income: account.startsWith("Income:"),
  fiscalYearEnd,
});

/**
 * The Budget card's stats and its last bar for a window whose last row is
 * dated `row`, with `actual` posted as the ledger signs it: the series point
 * built as `useBudgetActuals` builds it.
 */
function card(group: BudgetGroup, row: string, actual: string, today: string) {
  const direction = groupDirection(group);
  const directed = (value: string) =>
    direction === 1 ? value : negateDecimal(value);
  const budgetExact = directed(
    calculateBudgetForIntervalExact(
      budgetedThrough(row, group.interval, today, group.fiscalYearEnd),
      group.interval,
      group.budgetHistory,
      today,
      undefined,
      undefined,
      group.fiscalYearEnd,
    ),
  );
  const actualExact = directed(actual);
  const series = [
    {
      date: row,
      actual: Number(actualExact),
      actualExact,
      budget: Number(budgetExact),
      budgetExact,
    },
  ];
  return {
    stats: selectBudgetCardStats(group, series, today),
    bar: selectPointFavorability(
      series,
      direction,
      group.budgetHistory,
      today,
      group.currency,
    )[0],
  };
}

/** Home's row for the period holding `row`, read on `today`. */
function home(group: BudgetGroup, row: string, actual: string, today: string) {
  return selectBudgetPanelRows(
    [
      {
        group,
        actual,
        periodEnd: currentPeriodRange(group.interval, row, group.fiscalYearEnd)
          .end,
      },
    ],
    1,
    today,
  )[0];
}

describe("the verdict on a period still running", () => {
  const rent = budget(
    "Expenses:Housing:Rent",
    "fiscal_year",
    "21600.00",
    "2026-01-01",
    JUNE_30,
  );
  const groceries = budget(
    "Expenses:Groceries",
    "monthly",
    "100",
    "2028-01-01",
  );
  const coffee = budget("Expenses:Coffee", "quarterly", "100", "2028-01-01");
  const insurance = budget("Expenses:Insurance", "daily", "100", "2028-01-01");
  const salary = budget("Income:Salary", "monthly", "-100", "2028-01-01");

  // [budget, the window's last row, actual as the ledger signs it, today,
  //  status, the bar's and meter's colour (null: none), percent shown]
  const cases: [
    BudgetGroup,
    string,
    string,
    string,
    BudgetStatus,
    boolean | null,
    string,
  ][] = [
    // The item's fixture: FY2027 runs July 2026 to June 2027.
    [rent, "2026-12-09", "3600.00", "2026-12-09", "progress", null, "17%"],
    // Its last day is still part of it; the day after, the verdict is final.
    [rent, "2027-06-30", "3600.00", "2027-06-30", "progress", null, "17%"],
    [rent, "2027-06-30", "3600.00", "2027-07-01", "below", true, "17%"],
    // A cent over is over: "100%" beside "Above target" (w23-routine/370).
    [rent, "2026-12-09", "21600.01", "2026-12-09", "above", false, "101%"],
    // The dashboard's w5/1510 table, on March 31 at 5 pm.
    [groceries, "2028-03-31", "20", "2028-03-31", "progress", null, "20%"],
    [coffee, "2028-03-31", "20", "2028-03-31", "progress", null, "20%"],
    [insurance, "2028-03-31", "20", "2028-03-31", "progress", null, "20%"],
    [salary, "2028-03-31", "-20", "2028-03-31", "progress", null, "20%"],
    [groceries, "2028-03-31", "120", "2028-03-31", "above", false, "120%"],
    // Exactly on target is no verdict yet either.
    [groceries, "2028-03-31", "100", "2028-03-31", "progress", null, "100%"],
    // Income already past its target has met it.
    [salary, "2028-03-31", "-120", "2028-03-31", "above", true, "120%"],
    // On April 1 March is over.
    [groceries, "2028-03-31", "20", "2028-04-01", "below", true, "20%"],
    [coffee, "2028-03-31", "20", "2028-04-01", "below", true, "20%"],
    [insurance, "2028-03-31", "20", "2028-04-01", "below", true, "20%"],
    [salary, "2028-03-31", "-20", "2028-04-01", "below", false, "20%"],
    [groceries, "2028-03-31", "100", "2028-04-01", "on", true, "100%"],
    [groceries, "2028-03-31", "120", "2028-04-01", "above", false, "120%"],
  ];

  it("reads the same on the Budget card as on the dashboard", () => {
    for (const [group, row, actual, today, status, tone, percent] of cases) {
      const { stats, bar } = card(group, row, actual, today);
      const label = `${group.account} ${row} ${actual} on ${today}`;
      expect([label, stats.status]).toEqual([label, status]);
      expect([label, statusTone(stats), bar]).toEqual([label, tone, tone]);
      expect([
        label,
        formatPercentWhole(wholeProgressPercent(stats.progressPercent!)),
      ]).toEqual([label, percent]);
    }
  });

  it("reads the same on Home's panel", () => {
    for (const [group, row, actual, today, status, tone] of cases) {
      const panel = home(group, row, actual, today);
      const label = `${group.account} ${row} ${actual} on ${today}`;
      expect([label, panel.status]).toEqual([label, status]);
      expect([label, statusTone(panel)]).toEqual([label, tone]);
    }
  });

  it("names it as the dashboard does", () => {
    expect(STATUS_LABEL_KEYS.progress).toBe("budgetInProgress");
  });

  it("measures the fiscal year against its whole target", () => {
    const { stats } = card(rent, "2026-12-09", "3600.00", "2026-12-09");
    expect([stats.budgetExact, stats.actualExact, stats.varianceExact]).toEqual(
      ["21600.00", "3600.00", "-18000.00"],
    );
  });
});

describe("budgetPeriodInProgress", () => {
  const today = "2026-12-09";
  // [row date, the account's close, in progress]
  const cases: [string, string | undefined, boolean][] = [
    // A window that ends today dates its last row today.
    [today, undefined, true],
    // All time dates it at the period's own last day.
    ["2026-12-31", undefined, true],
    ["2027-06-30", undefined, true],
    // A period that ended, or a window that did (Last year).
    ["2026-11-30", undefined, false],
    ["2025-12-31", undefined, false],
    // A budget stops at its account's close, as the dashboard's does.
    ["2026-12-31", "2026-12-20", true],
    ["2026-12-31", today, false],
    ["2026-12-31", "2026-12-05", false],
  ];

  it("runs through the period's last day, and stops at the close", () => {
    for (const [date, endsOn, expected] of cases) {
      expect([
        date,
        endsOn,
        budgetPeriodInProgress(date, today, endsOn),
      ]).toEqual([date, endsOn, expected]);
    }
  });

  it("gives a budget whose account closed its verdict", () => {
    const group = budget("Expenses:Gym", "monthly", "100", "2026-01-01");
    const series = [{ date: "2026-12-31", actual: 20, budget: 100 }];
    expect(selectBudgetCardStats(group, series, today).status).toBe("progress");
    expect(
      selectBudgetCardStats(group, series, today, "2026-12-05").status,
    ).toBe("below");
  });
});
