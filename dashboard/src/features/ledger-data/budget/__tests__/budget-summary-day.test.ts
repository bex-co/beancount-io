import { describe, expect, it } from "vitest";
import { budgetSummaryDay } from "../budget-snapshot";
import { budgetPeriodName } from "../budget-utils";

describe("the day a Budget page summarises", () => {
  it("is today for a ledger in use", () => {
    expect(budgetSummaryDay("2026-11-19", "2026-11-12")).toBe("2026-11-19");
    expect(budgetSummaryDay("2026-11-19", null)).toBe("2026-11-19");
  });

  it("is the end of the last whole month for a ledger that stopped", () => {
    // Data through 2025-10-11: October is partial, September is whole.
    expect(budgetSummaryDay("2026-11-19", "2025-10-11")).toBe("2025-09-30");
    // Data through a month's last day: that month is whole.
    expect(budgetSummaryDay("2026-11-19", "2025-10-31")).toBe("2025-10-31");
  });
});

describe("a budget period's name", () => {
  const quarter = (q: number, y: number) => `Q${q} ${y}`;
  const week = (d: string) => `Week of ${d}`;

  it.each([
    ["2025-09-01", "MONTHLY", "September 2025"],
    ["2025-07-01", "QUARTERLY", "Q3 2025"],
    ["2025-01-01", "YEARLY", "2025"],
    ["2025-09-22", "WEEKLY", "Week of 2025-09-22"],
    ["2025-09-30", "DAILY", "2025-09-30"],
  ])("names %s (%s) %s", (start, interval, name) => {
    expect(budgetPeriodName(start, interval, "en", quarter, week)).toBe(name);
  });

  it.each([
    ["fa", "اوت ۲۰۱۷"],
    ["en", "August 2017"],
    ["de", "August 2017"],
    ["zh", "2017年8月"],
  ])("names the Gregorian budget month in %s", (language, name) => {
    expect(
      budgetPeriodName("2017-08-01", "MONTHLY", language, quarter, week),
    ).toBe(name);
  });

  it("names a pre-100 monthly period in its own century, not the 1900s", () => {
    // Date.UTC reads years 0–99 as 1900–1999 (w4/283, w4/1032): a ledger the
    // engines accept can open a budget in year 50.
    expect(budgetPeriodName("0050-03-01", "MONTHLY", "en", quarter, week)).toBe(
      "March 50",
    );
  });

  it.each([
    ["2025-01-01", "YEARLY", "2025-12-31", "2025"],
    ["2025-12-01", "MONTHLY", "2025-12-31", "December 2025"],
    ["2025-12-07", "YEARLY", "2025-12-31", "2025-12-07 – 2025-12-31"],
    ["2026-01-01", "WEEKLY", "2026-01-04", "2026-01-01 – 2026-01-04"],
  ])(
    "names %s (%s) through %s by its days only when the span cuts it off (w5/1251)",
    (start, interval, end, name) => {
      expect(budgetPeriodName(start, interval, "en", quarter, week, end)).toBe(
        name,
      );
    },
  );
});
