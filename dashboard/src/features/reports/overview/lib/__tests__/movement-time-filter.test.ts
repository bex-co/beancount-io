import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  intervalDateToTimeFilter,
  resolveMovementTimeFilter,
} from "../overview-utils";

describe("intervalDateToTimeFilter", () => {
  it("maps a complete monthly interval endpoint to YYYY-MM", () => {
    const today = "2026-09-08";
    expect(intervalDateToTimeFilter("2025-10-31", today)).toBe("2025-10");
    expect(intervalDateToTimeFilter("2025-09-30", today)).toBe("2025-09");
  });

  it("keeps partial current-month ranges bounded by today", () => {
    const today = "2026-07-15";
    expect(intervalDateToTimeFilter("2026-07-31", today)).toBe(
      "2026-07-01 - 2026-07-15",
    );
  });
});

describe("resolveMovementTimeFilter", () => {
  it("uses the derived month when no global time is set", () => {
    const today = "2026-09-08";
    expect(
      resolveMovementTimeFilter("2025-10-31", undefined, undefined, today),
    ).toBe("2025-10");
  });

  it("keeps a narrower existing selection inside the selected month", () => {
    const today = "2026-09-08";
    expect(
      resolveMovementTimeFilter(
        "2025-10-31",
        "2025-10-01 - 2025-10-10",
        undefined,
        today,
      ),
    ).toBe("2025-10-01 - 2025-10-10");
  });

  it("replaces an unrelated existing time with the selected month", () => {
    const today = "2026-09-08";
    expect(
      resolveMovementTimeFilter("2025-10-31", "2016", undefined, today),
    ).toBe("2025-10");
  });

  it("intersects the first partial month of a multi-month selection", () => {
    const today = "2026-09-08";
    expect(
      resolveMovementTimeFilter(
        "2026-01-31",
        "2026-01-15 - 2026-02-15",
        undefined,
        today,
      ),
    ).toBe("2026-01-15 - 2026-01-31");
  });

  it("intersects the last partial month of a multi-month selection", () => {
    const today = "2026-09-08";
    expect(
      resolveMovementTimeFilter(
        "2026-02-28",
        "2026-01-15 - 2026-02-15",
        undefined,
        today,
      ),
    ).toBe("2026-02-01 - 2026-02-15");
  });

  it("collapses an intermediate fully covered month to its month key", () => {
    const today = "2026-09-08";
    expect(
      resolveMovementTimeFilter(
        "2026-02-28",
        "2026-01-15 - 2026-03-10",
        undefined,
        today,
      ),
    ).toBe("2026-02");
    expect(
      resolveMovementTimeFilter("2026-02-28", "2026", undefined, today),
    ).toBe("2026-02");
  });

  it("collapses a pre-100 month in its own century, not the 1900s", () => {
    // monthEndISODate built its month end with new Date(year, month, 0),
    // which reads years 0–99 as 1900–1999: a year-50 month's end came back
    // in 1950, so the whole month never collapsed to its month key.
    const today = "2026-09-08";
    expect(
      resolveMovementTimeFilter(
        "0050-03-31",
        "0050-01-01 - 0050-12-31",
        undefined,
        today,
      ),
    ).toBe("0050-03");
    expect(
      resolveMovementTimeFilter("0004-02-29", "0004", undefined, today),
    ).toBe("0004-02");
  });

  it("keeps the derived month when the ranges are disjoint", () => {
    const today = "2026-09-08";
    expect(
      resolveMovementTimeFilter(
        "2026-05-31",
        "2026-01-15 - 2026-02-15",
        undefined,
        today,
      ),
    ).toBe("2026-05");
  });

  it("intersects with an unfinished current month bounded by today", () => {
    const today = "2026-07-15";
    expect(
      resolveMovementTimeFilter(
        "2026-07-31",
        "2026-07-10 - 2026-08-20",
        undefined,
        today,
      ),
    ).toBe("2026-07-10 - 2026-07-15");
  });
});

describe("resolveMovementTimeFilter with a fiscal year (w5/1280)", () => {
  const today = "2026-09-08";
  // A UK tax year: FY2025 runs from 2024-04-06 to 2025-04-05.
  const april5 = { month: 4, day: 5 };

  it("covers 1–5 April in the fiscal year's last month", () => {
    expect(
      resolveMovementTimeFilter("2025-04-30", "FY2025", april5, today),
    ).toBe("2025-04-01 - 2025-04-05");
  });

  it("covers 6–30 April in the fiscal year's first month", () => {
    expect(
      resolveMovementTimeFilter("2024-04-30", "FY2025", april5, today),
    ).toBe("2024-04-06 - 2024-04-30");
  });

  it("keeps an interior month whole", () => {
    expect(
      resolveMovementTimeFilter("2024-09-30", "FY2025", april5, today),
    ).toBe("2024-09");
  });

  it("reads a fiscal quarter by the year end", () => {
    // FY2026-Q1 under a 31 March year end is April–June 2025.
    const march31 = { month: 3, day: 31 };
    expect(
      resolveMovementTimeFilter("2025-05-31", "FY2026-Q1", march31, today),
    ).toBe("2025-05");
    expect(
      resolveMovementTimeFilter("2026-02-28", "FY2026-Q1", march31, today),
    ).toBe("2026-02");
  });

  it("keeps calendar years for the default and month-end year ends", () => {
    expect(
      resolveMovementTimeFilter("2025-04-30", "FY2025", undefined, today),
    ).toBe("2025-04");
    expect(
      resolveMovementTimeFilter(
        "2025-04-30",
        "FY2025",
        { month: 12, day: 31 },
        today,
      ),
    ).toBe("2025-04");
    const june30 = { month: 6, day: 30 };
    expect(
      resolveMovementTimeFilter("2025-06-30", "FY2025", june30, today),
    ).toBe("2025-06");
    expect(
      resolveMovementTimeFilter("2024-07-31", "FY2025", june30, today),
    ).toBe("2024-07");
    // A month outside June's fiscal year is disjoint: the whole month.
    expect(
      resolveMovementTimeFilter("2025-07-31", "FY2025", june30, today),
    ).toBe("2025-07");
  });

  it("leaves explicit dates as they were", () => {
    expect(
      resolveMovementTimeFilter(
        "2025-04-30",
        "2024-04-06 - 2025-04-05",
        april5,
        today,
      ),
    ).toBe("2025-04-01 - 2025-04-05");
  });
});

describe("resolveMovementTimeFilter with a relative filter (w5/1322)", () => {
  // The server's day, in UTC, which the reader shares unless a test says so.
  const today = "2026-12-01";
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(`${today}T12:00:00Z`), toFake: ["Date"] });
  });
  afterEach(() => vi.useRealTimers());

  it("narrows both months a day range crosses", () => {
    // day-45 - day-14 is 2026-10-17 through 2026-11-17.
    expect(
      resolveMovementTimeFilter(
        "2026-10-31",
        "day-45 - day-14",
        undefined,
        today,
      ),
    ).toBe("2026-10-17 - 2026-10-31");
    expect(
      resolveMovementTimeFilter(
        "2026-11-30",
        "day-45 - day-14",
        undefined,
        today,
      ),
    ).toBe("2026-11-01 - 2026-11-17");
  });

  it("narrows to the days an ISO week spends in each month", () => {
    // week-561 is 2016-W09, 29 February through 6 March.
    expect(
      resolveMovementTimeFilter("2016-03-31", "week-561", undefined, today),
    ).toBe("2016-03-01 - 2016-03-06");
    expect(
      resolveMovementTimeFilter("2016-02-29", "week-561", undefined, today),
    ).toBe("2016-02-29 - 2016-02-29");
  });

  it("keeps a relative whole month whole", () => {
    expect(
      resolveMovementTimeFilter("2016-02-29", "month-130", undefined, today),
    ).toBe("2016-02");
  });

  it("reads a range ending today", () => {
    // day-31 - day is 2026-10-31 through 2026-12-01.
    expect(
      resolveMovementTimeFilter("2026-10-31", "day-31 - day", undefined, today),
    ).toBe("2026-10-31 - 2026-10-31");
    expect(
      resolveMovementTimeFilter("2026-11-30", "day-31 - day", undefined, today),
    ).toBe("2026-11");
  });

  it("reads a range that mixes words and dates, and a refined month", () => {
    expect(
      resolveMovementTimeFilter(
        "2026-11-30",
        "2026-11-15 - day",
        undefined,
        today,
      ),
    ).toBe("2026-11-15 - 2026-11-30");
    // (month-130)-20 is the 20th of February 2016.
    expect(
      resolveMovementTimeFilter(
        "2016-02-29",
        "2016-02-10 - (month-130)-20",
        undefined,
        today,
      ),
    ).toBe("2016-02-10 - 2016-02-20");
  });

  it("reads the fiscal words by the ledger's year end", () => {
    // fiscal_year-1 under a 5 April year end is FY2026, 2025-04-06 to 2026-04-05.
    const april5 = { month: 4, day: 5 };
    expect(
      resolveMovementTimeFilter("2026-04-30", "fiscal_year-1", april5, today),
    ).toBe("2026-04-01 - 2026-04-05");
    expect(
      resolveMovementTimeFilter("2025-04-30", "fiscal_year - 1", april5, today),
    ).toBe("2025-04-06 - 2025-04-30");
  });

  it("reads the words on the UTC date, the day the server resolves them on", () => {
    // 03:00 UTC on 1 December is still 30 November west of UTC.
    vi.setSystemTime(new Date("2026-12-01T03:00:00Z"));
    expect(
      resolveMovementTimeFilter(
        "2026-11-30",
        "day-1 - day",
        undefined,
        "2026-11-30",
      ),
    ).toBe("2026-11-30 - 2026-11-30");
  });

  it("ends the current month on the reader's day, either side of the server's", () => {
    vi.setSystemTime(new Date("2026-12-24T06:00:00Z"));
    const month = (readerDay: string) =>
      resolveMovementTimeFilter("2026-12-31", "month", undefined, readerDay);
    expect(month("2026-12-23")).toBe("2026-12-01 - 2026-12-23");
    expect(month("2026-12-25")).toBe("2026-12-01 - 2026-12-25");
  });

  it("keeps a filter that starts after the reader's day", () => {
    // 22:00 on 23 December in Los Angeles: the server's `day` is the 24th.
    vi.setSystemTime(new Date("2026-12-24T06:00:00Z"));
    expect(
      resolveMovementTimeFilter("2026-12-24", "day", undefined, "2026-12-23"),
    ).toBe("2026-12-24 - 2026-12-24");
    expect(
      resolveMovementTimeFilter(
        "2026-12-31",
        "2026-12-28 - 2027-01-10",
        undefined,
        "2026-12-23",
      ),
    ).toBe("2026-12-28 - 2026-12-31");
  });

  it("falls back to the whole month for a filter it cannot read", () => {
    // Four digits after `day-` are a year, not an offset, so this names
    // nothing, as on the server; a 5 April year has no fiscal quarters.
    expect(
      resolveMovementTimeFilter(
        "2026-10-31",
        "day-3973 - day-3942",
        undefined,
        today,
      ),
    ).toBe("2026-10");
    expect(
      resolveMovementTimeFilter(
        "2026-10-31",
        "fiscal_quarter",
        { month: 4, day: 5 },
        today,
      ),
    ).toBe("2026-10");
    expect(
      resolveMovementTimeFilter("2026-10-31", "yesterday", undefined, today),
    ).toBe("2026-10");
  });
});
