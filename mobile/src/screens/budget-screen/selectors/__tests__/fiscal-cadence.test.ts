/**
 * w23-routine/314: mobile knew only the five adverb cadences. A `fiscal_year`
 * rent budget of 21,600 on a ledger whose year ends 06-30 read "Monthly", was
 * budgeted by the month, and under ALL lost the 3,600 its fiscal year holds;
 * `year` and `fiscal_quarter` read "Monthly" too. The fixture is the
 * dashboard's (w5/1497, `f3022a33d`), and so are the figures it expects.
 */
import {
  allTimeThroughToday,
  budgetCadence,
  budgetedThrough,
  calculateBudgetForIntervalExact,
  currentPeriodRange,
  groupBudgetEntries,
  intervalStartISO,
  nextIntervalStartISO,
  periodsBetween,
  periodsThrough,
  type BudgetEntry,
  type BudgetHistoryEntry,
} from "../budget-selectors";
import {
  budgetChartSummary,
  intervalAdjectiveKey,
  intervalLabelKey,
  nearestWritableInterval,
  periodAxisLabel,
  writableBudgetInterval,
} from "../budget-labels";
import { selectBudgetPanelRows } from "../../../home-screen/selectors/select-budget-panel";
import { withYearMarks } from "../../../../common/d3/axis-year-marks";
import type { FiscalYearEnd } from "../../../../common/fiscal-year";
import { DirectiveType } from "../../../transactions-screen/types";

const JUNE_30: FiscalYearEnd = { month: 6, day: 30 };
const TODAY = "2026-12-09";

const entry = (
  date: string,
  interval: string,
  amount: string,
): BudgetHistoryEntry => ({ date, interval, amount, entry_hash: date });

const rent = [entry("2026-01-01", "fiscal_year", "21600.00 USD")];

describe("budget cadences", () => {
  // [as written, cadence, label key, adjective key, written by Update]
  // A fiscal cadence is written as itself since the API took it
  // (w23-routine/335); the ledger's year end decides whether it is offered.
  const table: [string, string | undefined, string, string, string][] = [
    ["daily", "daily", "Daily", "Daily", "DAILY"],
    ["day", "daily", "Daily", "Daily", "DAILY"],
    ["WEEK", "weekly", "Weekly", "Weekly", "WEEKLY"],
    ["month", "monthly", "Monthly", "Monthly", "MONTHLY"],
    ["Quarter", "quarterly", "Quarterly", "Quarterly", "QUARTERLY"],
    ["year", "yearly", "Yearly", "Yearly", "YEARLY"],
    ["YEARLY", "yearly", "Yearly", "Yearly", "YEARLY"],
    ["fiscal_year", "fiscal_year", "FiscalYear", "FiscalYear", "FISCAL_YEAR"],
    [
      "FISCAL_QUARTER",
      "fiscal_quarter",
      "FiscalQuarter",
      "FiscalQuarter",
      "FISCAL_QUARTER",
    ],
    // Unknown to Fava: labelled, prorated and written as Monthly.
    ["fortnightly", undefined, "Monthly", "Monthly", "MONTHLY"],
  ];

  it("reads every spelling Fava accepts, in any case", () => {
    for (const [written, cadence, label, adjective, write] of table) {
      expect([written, budgetCadence(written)]).toEqual([written, cadence]);
      expect([written, intervalLabelKey(written)]).toEqual([
        written,
        `budgetInterval${label}`,
      ]);
      expect([written, intervalAdjectiveKey(written)]).toEqual([
        written,
        `budgetIntervalAdj${adjective}`,
      ]);
      expect([written, writableBudgetInterval(written)]).toEqual([
        written,
        write,
      ]);
    }
  });

  it("opens the Interval picker on a fiscal cadence's calendar twin", () => {
    expect(nearestWritableInterval("fiscal_year")).toBe("YEARLY");
    expect(nearestWritableInterval("fiscal_quarter")).toBe("QUARTERLY");
    expect(nearestWritableInterval("month")).toBe("MONTHLY");
  });

  it("counts an alias's periods as its adverb's", () => {
    // [cadence, start of the period holding TODAY, start of the next]
    const periods: [string, string, string][] = [
      ["day", "2026-12-09", "2026-12-10"],
      ["week", "2026-12-07", "2026-12-14"],
      ["month", "2026-12-01", "2027-01-01"],
      ["quarter", "2026-10-01", "2027-01-01"],
      ["year", "2026-01-01", "2027-01-01"],
    ];
    for (const [cadence, start, next] of periods) {
      expect([cadence, intervalStartISO(TODAY, cadence)]).toEqual([
        cadence,
        start,
      ]);
      expect([cadence, nextIntervalStartISO(TODAY, cadence)]).toEqual([
        cadence,
        next,
      ]);
    }
    expect(
      calculateBudgetForIntervalExact("2026-12-31", "yearly", [
        entry("2026-01-01", "year", "600.00 USD"),
      ]),
    ).toBe("600.00");
  });
});

describe("fiscal periods", () => {
  it("counts a fiscal year and quarter from the day after the year end", () => {
    // [cadence, year end, a day, start of its period, start of the next]
    const periods: [string, FiscalYearEnd, string, string, string][] = [
      ["fiscal_year", JUNE_30, "2026-06-30", "2025-07-01", "2026-07-01"],
      ["fiscal_year", JUNE_30, TODAY, "2026-07-01", "2027-07-01"],
      ["fiscal_quarter", JUNE_30, TODAY, "2026-10-01", "2027-01-01"],
      [
        "fiscal_quarter",
        { month: 5, day: 31 },
        "2026-08-31",
        "2026-06-01",
        "2026-09-01",
      ],
      // Japan's 15-31: FY2026 runs from 2026-04-01 to 2027-03-31.
      [
        "fiscal_year",
        { month: 15, day: 31 },
        "2027-03-31",
        "2026-04-01",
        "2027-04-01",
      ],
      // A year that starts mid-month: April 6.
      ["fiscal_year", { month: 4, day: 5 }, TODAY, "2026-04-06", "2027-04-06"],
    ];
    for (const [cadence, end, day, start, next] of periods) {
      expect([cadence, day, intervalStartISO(day, cadence, end)]).toEqual([
        cadence,
        day,
        start,
      ]);
      expect([cadence, day, nextIntervalStartISO(day, cadence, end)]).toEqual([
        cadence,
        day,
        next,
      ]);
    }
  });

  it("names a fiscal period as Fava does", () => {
    const t = (key: string) => key;
    // [date, cadence, label]
    const labels: [string, string, string][] = [
      ["2026-06-30", "fiscal_year", "FY2026"],
      [TODAY, "fiscal_year", "FY2027"],
      ["2026-07-01", "fiscal_quarter", "FY2027-Q1"],
      [TODAY, "fiscal_quarter", "FY2027-Q2"],
    ];
    for (const [date, cadence, label] of labels) {
      expect(periodAxisLabel(date, cadence, t, "en", undefined, JUNE_30)).toBe(
        label,
      );
    }
    expect(
      periodAxisLabel(TODAY, "fiscal_year", t, "fa", undefined, JUNE_30),
    ).toBe("FY۲۰۲۷");
    // The bars of a July–June year read "JUN" and "DEC" by the month.
    expect(withYearMarks(["FY2026", "FY2027"], ["2026-06-30", TODAY])).toEqual([
      "FY2026",
      "FY2027",
    ]);
    expect(
      withYearMarks(["FY2026", "FY2027"], ["2026-06-30", "2027-06-30"]),
    ).toEqual(["FY2026", "FY2027"]);
  });

  it("names a fiscal span without a calendar year beside it", () => {
    const summary = budgetChartSummary(
      {
        labels: ["FY2026", "FY2027"],
        actuals: [0, 3600],
        budgets: [10711.23, 21600],
        favorables: [true, true],
        currency: "USD",
        dates: ["2026-06-30", "2027-06-30"],
      },
      (key, params) =>
        key === "budgetChartSummary" ? String(params?.span) : key,
    );
    expect(summary).toBe("FY2026–FY2027");
  });
});

describe("a fiscal-year budget's figures", () => {
  // The dashboard's `budget-utils.test.ts` cases from `f3022a33d`.
  it("prorates the first and window-clipped fiscal years as Fava does", () => {
    // [period end, window start, budget]
    const cases: [string, string | undefined, string][] = [
      // FY2026's target starts on January 1: 181 of its 365 days.
      ["2026-06-30", undefined, "10711.23"],
      // A window that ends on December 31 holds 184 days of FY2027.
      ["2026-12-31", "2026-01-01", "10888.77"],
      ["2027-06-30", undefined, "21600.00"],
    ];
    for (const [end, windowStart, budget] of cases) {
      expect([
        end,
        calculateBudgetForIntervalExact(
          end,
          "fiscal_year",
          rent,
          undefined,
          windowStart,
          undefined,
          JUNE_30,
        ),
      ]).toEqual([end, budget]);
    }
  });

  it("counts a fiscal quarter from the ledger's first fiscal month", () => {
    const end = { month: 5, day: 31 };
    expect(intervalStartISO("2026-08-31", "fiscal_quarter", end)).toBe(
      "2026-06-01",
    );
    expect(
      calculateBudgetForIntervalExact(
        "2026-08-31",
        "fiscal_quarter",
        [entry("2026-01-01", "FISCAL_QUARTER", "600.00 USD")],
        undefined,
        undefined,
        undefined,
        end,
      ),
    ).toBe("600.00");
  });

  it("judges YTD and 1Y on FY2027 at its full 21,600", () => {
    // The server's year-to-date rows for a fiscal year: FY2026's half, then
    // FY2027 dated today.
    const windowStart = "2026-01-01";
    const budgetOf = (date: string) =>
      calculateBudgetForIntervalExact(
        budgetedThrough(date, "fiscal_year", TODAY, JUNE_30),
        "fiscal_year",
        rent,
        TODAY,
        windowStart,
        undefined,
        JUNE_30,
      );
    expect(budgetOf("2026-06-30")).toBe("10711.23");
    expect(budgetedThrough(TODAY, "fiscal_year", TODAY, JUNE_30)).toBe(
      "2027-06-30",
    );
    expect(budgetOf(TODAY)).toBe("21600.00");
  });

  it("keeps FY2027's spending under ALL", () => {
    expect(currentPeriodRange("fiscal_year", TODAY, JUNE_30)).toEqual({
      start: "2026-07-01",
      end: "2027-06-30",
    });
    // All time returns FY2026 empty and FY2027 dated at its end; the current
    // period is read again from July 1 to today.
    const fetched = [
      { date: "2026-06-30", spent: "0" },
      { date: "2027-06-30", spent: "3600.00" },
    ];
    const current = [{ date: TODAY, spent: "3600.00" }];
    expect(
      allTimeThroughToday(fetched, current, "fiscal_year", TODAY, JUNE_30),
    ).toEqual([fetched[0], current[0]]);
    // No empty year between them, and none after today's.
    expect(periodsBetween("2026-06-30", "fiscal_year", TODAY, JUNE_30)).toEqual(
      [],
    );
    expect(periodsThrough(TODAY, "fiscal_year", TODAY, JUNE_30)).toEqual([]);
    // FY2026 under ALL is the part from January 1, as Fava and the dashboard
    // show it, not the whole year back-filled.
    expect(
      calculateBudgetForIntervalExact(
        "2026-06-30",
        "fiscal_year",
        rent,
        TODAY,
        undefined,
        undefined,
        JUNE_30,
      ),
    ).toBe("10711.23");
  });

  it("carries the ledger's year end on every group", () => {
    const directive = (account: string, interval: string): BudgetEntry => ({
      date: "2026-01-01",
      entry_hash: account,
      directive_type: DirectiveType.CUSTOM,
      type: "budget",
      values: [account, interval, { number: "600.00", currency: "USD" }],
    });
    const groups = groupBudgetEntries(
      [
        directive("Expenses:Food:Groceries", "fiscal_quarter"),
        directive("Expenses:Food:Restaurants", "year"),
      ],
      TODAY,
      "Income",
      JUNE_30,
    );
    expect(groups.map((group) => group.fiscalYearEnd)).toEqual([
      JUNE_30,
      JUNE_30,
    ]);
    expect(
      groupBudgetEntries([directive("Expenses:Rent", "monthly")], TODAY)[0]
        .fiscalYearEnd,
    ).toBe(undefined);
  });

  it("gives Home's panel the same FY2027 target", () => {
    const [row] = selectBudgetPanelRows(
      [
        {
          group: {
            account: "Expenses:Housing:Rent",
            interval: "fiscal_year",
            currency: "USD",
            amount: "21600.00 USD",
            value: 21600,
            entry_hash: "2026-01-01",
            budgetHistory: rent,
            fiscalYearEnd: JUNE_30,
          },
          actual: "3600.00",
          periodEnd: currentPeriodRange("fiscal_year", TODAY, JUNE_30).end,
        },
      ],
      3,
      TODAY,
      "2026-01-01",
    );
    expect([row.budgetExact, row.actualExact]).toEqual(["21600.00", "3600.00"]);
  });
});
