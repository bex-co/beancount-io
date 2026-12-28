import { parseConcreteTimeFilter } from "@/common/lib/fava-options/time-filter";
import { describe, expect, it } from "vitest";
import type { ChartInterval } from "@/common/types/chart";
import { resolveReportingPeriod } from "../reporting-period";

describe("statement reporting period", () => {
  it("resolves concrete Fava time-filter forms to inclusive dates", () => {
    expect(parseConcreteTimeFilter("2026")).toEqual({
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
    expect(parseConcreteTimeFilter("2026-Q2")).toEqual({
      startDate: "2026-04-01",
      endDate: "2026-06-30",
    });
    expect(parseConcreteTimeFilter("2026-01-15 - 2026-06-30")).toEqual({
      startDate: "2026-01-15",
      endDate: "2026-06-30",
    });
  });

  it("resolves the one-digit month and day forms Fava reads", () => {
    // Fava's grammar refines a year by a NUMBER of one to three digits, so
    // `2026-3`, `2010-3-15` and `2026-012` are periods the server reads; the
    // export must date them instead of leaving the period unknown.
    expect(parseConcreteTimeFilter("2026-3")).toEqual({
      startDate: "2026-03-01",
      endDate: "2026-03-31",
    });
    expect(parseConcreteTimeFilter("2010-3-15")).toEqual({
      startDate: "2010-03-15",
      endDate: "2010-03-15",
    });
    expect(parseConcreteTimeFilter("2026-03-5")).toEqual({
      startDate: "2026-03-05",
      endDate: "2026-03-05",
    });
    expect(parseConcreteTimeFilter("2026-012")).toEqual({
      startDate: "2026-12-01",
      endDate: "2026-12-31",
    });
    expect(parseConcreteTimeFilter("2026-3 - 2026-4")).toEqual({
      startDate: "2026-03-01",
      endDate: "2026-04-30",
    });
    // What Fava refuses stays refused at the wider digit widths.
    expect(parseConcreteTimeFilter("2026-13")).toBeNull();
    expect(parseConcreteTimeFilter("2026-0")).toBeNull();
    expect(parseConcreteTimeFilter("2026-3-32")).toBeNull();
  });

  it("rejects selections no engine date can cover", () => {
    // Fava raises on year 0 and the backend refuses it, so the export must
    // not label an explicit year-0 period the numbers cannot cover.
    expect(parseConcreteTimeFilter("0000")).toBeNull();
    expect(parseConcreteTimeFilter("0000-01-01")).toBeNull();
    expect(parseConcreteTimeFilter("0000-w01")).toBeNull();
    expect(parseConcreteTimeFilter("fy0000")).toBeNull();
    expect(parseConcreteTimeFilter("fy0001", { month: 6, day: 30 })).toBeNull();
    // Week arithmetic past 9999-12-31 must not render the expanded-year
    // slice (`+010000-01`) as the statement's end date.
    expect(parseConcreteTimeFilter("9999-w52")).toBeNull();
    // Years the ledger accepts keep resolving.
    expect(parseConcreteTimeFilter("0099")).toEqual({
      startDate: "0099-01-01",
      endDate: "0099-12-31",
    });
  });

  it("respects the ledger fiscal-year end", () => {
    expect(parseConcreteTimeFilter("FY2026", { month: 3, day: 31 })).toEqual({
      startDate: "2025-04-01",
      endDate: "2026-03-31",
    });
  });

  it("resolves an FY0001 period Fava answers instead of rejecting its year-0 intermediate", () => {
    // Fava builds a quarter from its begin year plus the quarter offset, so
    // `FY0001-Q3` under `06-30` is 0001-01-01 to 0001-04-01 even though the
    // whole `FY0001` starts in year 0 (w5/932). A calendar `FY0001` never
    // touches year 0 at all. The whole year under `06-30` stays refused (see
    // above): no engine date covers its year-0 start.
    expect(parseConcreteTimeFilter("FY0001-Q3", { month: 6, day: 30 })).toEqual(
      {
        startDate: "0001-01-01",
        endDate: "0001-03-31",
      },
    );
    expect(parseConcreteTimeFilter("FY0001-Q4", { month: 3, day: 31 })).toEqual(
      {
        startDate: "0001-01-01",
        endDate: "0001-03-31",
      },
    );
    expect(parseConcreteTimeFilter("FY0001", { month: 12, day: 31 })).toEqual({
      startDate: "0001-01-01",
      endDate: "0001-12-31",
    });
  });

  it("resolves a fiscal year against a modulo-wrapped year end", () => {
    // Fava's `parse_fye_string` accepts `00-31` and reads month 0 as December
    // of the previous year, so FY2026 is calendar 2025; the backend serves
    // that `{ month: 0, day: 31 }` straight through. Python's `%` floors, so
    // the port must floor explicitly for months below 1.
    expect(parseConcreteTimeFilter("FY2026", { month: 0, day: 31 })).toEqual({
      startDate: "2025-01-01",
      endDate: "2025-12-31",
    });
    expect(parseConcreteTimeFilter("FY2026-Q1", { month: 0, day: 31 })).toEqual(
      {
        startDate: "2025-01-01",
        endDate: "2025-03-31",
      },
    );
  });

  it("runs an unfiltered period statement through its generation day", () => {
    expect(
      resolveReportingPeriod({
        kind: "profit_and_loss",
        timeFilter: "",
        reportDates: ["2025-12-31", "2026-06-30"],
        generatedOn: "2026-09-13",
        interval: "monthly",
      }),
    ).toEqual({
      // The first bucket ends 2025-12-31; the entry in it can be dated any
      // day of December, so no start is named (w5/1290).
      startDate: null,
      endDate: "2026-09-13",
      asOfDate: null,
      isExplicit: false,
      selection: "",
    });
  });

  // The last unfiltered bucket ends with the period holding the newest entry
  // (2026-09-01 for an active ledger, 2017-05-15 for a dormant one), so it can
  // fall after the generation day and differs per chart interval.
  it.each<[string, ChartInterval, string]>([
    ["active", "weekly", "2026-09-06"],
    ["active", "monthly", "2026-09-30"],
    ["active", "quarterly", "2026-09-30"],
    ["active", "yearly", "2026-12-31"],
    ["dormant", "monthly", "2017-05-31"],
    ["dormant", "yearly", "2017-12-31"],
  ])(
    "dates an unfiltered balance sheet of an %s ledger independently of the %s chart interval",
    (_ledger, interval, lastBucket) => {
      expect(
        resolveReportingPeriod({
          kind: "balance_sheet",
          timeFilter: "",
          reportDates: [lastBucket],
          generatedOn: "2026-09-13",
          interval,
        }).asOfDate,
      ).toBe("2026-09-13");
    },
  );

  /**
   * The chart buckets for one tag whose entries run 2017-05-20 to 2017-06-10:
   * the API sends each bucket's end, so the first one only says which week,
   * month, quarter or year the first entry falls in. The start these used to
   * give moved with the interval, from May 20 back to January 1 (w5/1290).
   */
  const BUCKETS_BY_INTERVAL: Record<ChartInterval, string[]> = {
    daily: ["2017-05-20", "2017-05-27", "2017-06-03", "2017-06-10"],
    weekly: ["2017-05-21", "2017-05-28", "2017-06-04", "2017-06-11"],
    monthly: ["2017-05-31", "2017-06-30"],
    quarterly: ["2017-06-30"],
    yearly: ["2017-12-31"],
    fiscal_year: ["2018-03-31"],
    fiscal_quarter: ["2017-06-30"],
  };

  it.each(["profit_and_loss", "cash_flow"] as const)(
    "dates an unfiltered %s statement the same way at every chart interval",
    (kind) => {
      const periods = Object.entries(BUCKETS_BY_INTERVAL).map(
        ([interval, reportDates]) =>
          resolveReportingPeriod({
            kind,
            timeFilter: "",
            reportDates,
            generatedOn: "2026-12-01",
            fiscalYearEnd: { month: 3, day: 31 },
            interval: interval as ChartInterval,
          }),
      );

      expect(
        new Set(periods.map((period) => JSON.stringify(period))).size,
      ).toBe(1);
      expect(periods[0]).toEqual({
        startDate: null,
        endDate: "2026-12-01",
        asOfDate: null,
        isExplicit: false,
        selection: "",
      });
    },
  );

  it("covers a future fiscal bucket only when it starts after the generation day", () => {
    const asOf = (reportDates: string[]) =>
      resolveReportingPeriod({
        kind: "balance_sheet",
        timeFilter: "",
        reportDates,
        generatedOn: "2026-09-13",
        fiscalYearEnd: { month: 3, day: 31 },
        interval: "fiscal_year",
      }).asOfDate;
    // FY2027 began on 2026-04-01, before the generation day.
    expect(asOf(["2027-03-31"])).toBe("2026-09-13");
    // FY2028 begins on 2027-04-01: a future-dated entry is there.
    expect(asOf(["2027-03-31", "2028-03-31"])).toBe("2028-03-31");
  });

  it("still covers future-dated entries the report data proves exist", () => {
    expect(
      resolveReportingPeriod({
        kind: "balance_sheet",
        timeFilter: "",
        reportDates: ["2026-09-30", "2026-10-31"],
        generatedOn: "2026-09-13",
        interval: "monthly",
      }).asOfDate,
    ).toBe("2026-10-31");
  });

  it("keeps an explicit time selection's end date", () => {
    expect(
      resolveReportingPeriod({
        kind: "balance_sheet",
        timeFilter: "2026-Q2",
        reportDates: ["2026-06-30"],
        generatedOn: "2026-09-13",
        interval: "monthly",
      }),
    ).toMatchObject({ asOfDate: "2026-06-30", isExplicit: true });
  });

  it("leaves the date unresolved when the report returned no dates", () => {
    expect(
      resolveReportingPeriod({
        kind: "balance_sheet",
        timeFilter: "",
        reportDates: [],
        generatedOn: "2026-09-13",
        interval: "monthly",
      }),
    ).toMatchObject({ asOfDate: null, isExplicit: false });
  });

  /**
   * The server once sent only the latest 100 buckets, so from 100 on the
   * start went unknown while 99 named one: a long history alone turned the
   * statement into a draft. The server returns every bucket now (79c91aaa2),
   * and a statement's dates must not depend on how many there are.
   */
  it.each(["profit_and_loss", "cash_flow"] as const)(
    "dates an unfiltered %s statement the same way at 99, 100 and 101 monthly buckets",
    (kind) => {
      const monthEnds = (count: number, fromMonth: number) =>
        Array.from({ length: count }, (_, index) =>
          new Date(Date.UTC(2018, fromMonth + index + 1, 0))
            .toISOString()
            .slice(0, 10),
        );
      // Each history ends with September 2026: 2018-07, -06 and -05 onward.
      const periods = [
        monthEnds(99, 6),
        monthEnds(100, 5),
        monthEnds(101, 4),
      ].map((reportDates) =>
        resolveReportingPeriod({
          kind,
          timeFilter: "",
          reportDates,
          generatedOn: "2026-12-01",
          interval: "monthly",
        }),
      );

      expect(periods.map((period) => period.startDate)).toEqual([
        null,
        null,
        null,
      ]);
      expect(periods.map((period) => period.endDate)).toEqual([
        "2026-12-01",
        "2026-12-01",
        "2026-12-01",
      ]);
    },
  );

  /**
   * The backend substitutes relative tokens before filtering, so the numbers
   * really do cover 2025. The export cannot resolve `year-1` itself, and must
   * not fall back to the generation day and date a 2025 statement as covering
   * activity through today.
   */
  describe("a selection the export cannot resolve", () => {
    const REPORT_DATES = ["2025-01-31", "2025-06-30", "2025-12-31"] as const;

    it.each(["year-1", "quarter-1", "month-2", "2025 - "])(
      "leaves the period unknown for %j rather than claiming today",
      (timeFilter) => {
        const period = resolveReportingPeriod({
          kind: "profit_and_loss",
          timeFilter,
          reportDates: [...REPORT_DATES],
          generatedOn: "2026-09-17",
          interval: "monthly",
        });

        expect(period.startDate).toBeNull();
        expect(period.endDate).toBeNull();
        expect(period.isExplicit).toBe(false);
        // The raw selection survives (trimmed), so the export can still state
        // the scope.
        expect(period.selection).toBe(timeFilter.trim());
      },
    );

    it("leaves a balance sheet without an as-of date", () => {
      const period = resolveReportingPeriod({
        kind: "balance_sheet",
        timeFilter: "year-1",
        reportDates: [...REPORT_DATES],
        generatedOn: "2026-09-17",
        interval: "monthly",
      });

      expect(period.asOfDate).toBeNull();
      expect(period.isExplicit).toBe(false);
      expect(period.selection).toBe("year-1");
    });

    it("still resolves the same selection written concretely", () => {
      expect(
        resolveReportingPeriod({
          kind: "profit_and_loss",
          timeFilter: "2025",
          reportDates: [...REPORT_DATES],
          generatedOn: "2026-09-17",
          interval: "monthly",
        }),
      ).toEqual({
        startDate: "2025-01-01",
        endDate: "2025-12-31",
        asOfDate: null,
        isExplicit: true,
        selection: "2025",
      });
    });

    it("leaves the genuinely unfiltered statement untouched", () => {
      // w1/022's guarantee: no selection still runs through the generation day.
      const period = resolveReportingPeriod({
        kind: "profit_and_loss",
        timeFilter: "   ",
        reportDates: [...REPORT_DATES],
        generatedOn: "2026-09-17",
        interval: "monthly",
      });

      expect(period.endDate).toBe("2026-09-17");
      expect(period.selection).toBe("");
      expect(period.isExplicit).toBe(false);
    });
  });
});
