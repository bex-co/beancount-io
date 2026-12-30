import { describe, expect, it } from "vitest";
import {
  parseConcreteTimeFilter,
  readTimeFilter,
  resolveRelativeTimeFilter,
} from "../time-filter";

/**
 * Each relative word, as the ledger service's date grammar reads it on a
 * fixed day (a Tuesday).
 */
const TODAY = "2026-12-01";

describe("resolveRelativeTimeFilter", () => {
  it.each([
    ["day", "2026-12-01"],
    ["day-30", "2026-11-01"],
    ["day+31", "2027-01-01"],
    ["week", "2026-W49"],
    ["week-1", "2026-W48"],
    ["week+5", "2027-W01"],
    ["month", "2026-12"],
    ["month-12", "2025-12"],
    ["month+1", "2027-01"],
    ["quarter", "2026-Q4"],
    ["quarter-4", "2025-Q4"],
    ["quarter+1", "2027-Q1"],
    ["year", "2026"],
    ["year-10", "2016"],
    ["year+1", "2027"],
    ["fiscal_year", "FY2026"],
    ["fiscal_year-1", "FY2025"],
    ["fiscal_quarter", "FY2026-Q4"],
    ["fiscal_quarter+1", "FY2027-Q1"],
  ])("reads %s as %s", (word, period) => {
    expect(resolveRelativeTimeFilter(word, TODAY)).toBe(period);
  });

  it("reads offsets with spaces and either case", () => {
    expect(resolveRelativeTimeFilter("Month - 1", TODAY)).toBe("2026-11");
    expect(resolveRelativeTimeFilter("YEAR + 1", TODAY)).toBe("2027");
  });

  it("reads a word in parentheses, with or without its offset", () => {
    expect(resolveRelativeTimeFilter("(month)", TODAY)).toBe("2026-12");
    expect(resolveRelativeTimeFilter("(month-1)", TODAY)).toBe("2026-11");
    // Outside the parentheses the number refines the month to a day.
    expect(resolveRelativeTimeFilter("(month)-10", TODAY)).toBe("2026-12-10");
    expect(resolveRelativeTimeFilter("(year)-03", TODAY)).toBe("2026-03");
    expect(resolveRelativeTimeFilter("year-W05", TODAY)).toBe("2026-W05");
  });

  it("reads both ends of a range", () => {
    expect(resolveRelativeTimeFilter("day-30 - day", TODAY)).toBe(
      "2026-11-01 - 2026-12-01",
    );
    expect(resolveRelativeTimeFilter("2026-01 - month-1", TODAY)).toBe(
      "2026-01 - 2026-11",
    );
  });

  it("takes four digits as a year, not an offset", () => {
    expect(resolveRelativeTimeFilter("month-2027", TODAY)).toBe("2026-12-2027");
  });

  it("names ISO weeks around New Year by their Thursday", () => {
    // Monday 2024-12-30 starts 2025-W01; Monday 2020-12-28 starts 2020-W53.
    expect(resolveRelativeTimeFilter("week", "2025-01-01")).toBe("2025-W01");
    expect(resolveRelativeTimeFilter("week", "2021-01-03")).toBe("2020-W53");
    expect(resolveRelativeTimeFilter("week", "2027-01-03")).toBe("2026-W53");
  });

  it("reads the fiscal words by the year end", () => {
    const april5 = { month: 4, day: 5 };
    expect(resolveRelativeTimeFilter("fiscal_year", TODAY, april5)).toBe(
      "FY2027",
    );
    const march31 = { month: 3, day: 31 };
    expect(resolveRelativeTimeFilter("fiscal_quarter", TODAY, march31)).toBe(
      "FY2027-Q3",
    );
    expect(resolveRelativeTimeFilter("fiscal_quarter-3", TODAY, march31)).toBe(
      "FY2026-Q4",
    );
  });

  it("leaves a fiscal quarter in place when the year has none", () => {
    expect(
      resolveRelativeTimeFilter("fiscal_quarter", TODAY, { month: 4, day: 5 }),
    ).toBe("fiscal_quarter");
  });

  it("reads a parenthesized refinement with one-digit fields, as Fava does", () => {
    // `(year)-3` is March and `(month)-013` is the 13th: the refinement the
    // resolver leaves behind must parse, or the filter reads as no period.
    const now = new Date("2026-12-01T00:00:00.000Z");
    expect(readTimeFilter("(year)-3", undefined, now)).toEqual({
      startDate: "2026-03-01",
      endDate: "2026-03-31",
    });
    expect(readTimeFilter("(month)-013", undefined, now)).toEqual({
      startDate: "2026-12-13",
      endDate: "2026-12-13",
    });
    expect(readTimeFilter("(year+3)-3-3", undefined, now)).toEqual({
      startDate: "2029-03-03",
      endDate: "2029-03-03",
    });
  });

  // The ledger's lexer skips whitespace between tokens, so a refinement
  // dash may carry spaces: `2026 - 03` is March, and `2026-03 - 15` is the
  // 15th — the server reads both, so the mirror must not refuse them.
  it("reads refinements whose dash carries spaces, as the server does", () => {
    expect(parseConcreteTimeFilter("2026 - 03")).toEqual({
      startDate: "2026-03-01",
      endDate: "2026-03-31",
    });
    expect(parseConcreteTimeFilter("2026-03 - 15")).toEqual({
      startDate: "2026-03-15",
      endDate: "2026-03-15",
    });
    const now = new Date("2026-12-01T00:00:00.000Z");
    expect(readTimeFilter("(month) - 10", undefined, now)).toEqual({
      startDate: "2026-12-10",
      endDate: "2026-12-10",
    });
    // A spaced range dash still separates the two ends.
    expect(parseConcreteTimeFilter("2026-01 - 2026-03")).toEqual({
      startDate: "2026-01-01",
      endDate: "2026-03-31",
    });
  });

  // Python's `\d` is Unicode-aware and the ledger reads a period typed with
  // Arabic-Indic or Persian digits (`٢٠٢٦-٠٣`), as the date picker does
  // (w4/325); the mirror read ASCII only and refused the whole filter.
  it("reads a period typed with non-ASCII decimal digits, as the server does", () => {
    expect(parseConcreteTimeFilter("٢٠٢٦-٠٣")).toEqual({
      startDate: "2026-03-01",
      endDate: "2026-03-31",
    });
    expect(parseConcreteTimeFilter("۲۰۲۶")).toEqual({
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });
    // The digits are read before a relative offset, or `month-١٢` would
    // resolve the month and leave `-١٢` behind as a day refinement.
    expect(resolveRelativeTimeFilter("month-١٢", TODAY)).toBe("2025-12");
  });

  // Python's IGNORECASE reads İ, ı and ſ as i and s, so the ledger lexer
  // takes a fiscal word spelled with them, but its lower-case is no variable
  // name and Fava falls through to a day period (the ledger's
  // `fava-date-expressions.golden.json`): `FİSCAL_YEAR` is today, with its
  // offset in days — not the fiscal year, and not nothing.
  it("reads a fiscal word spelled with İ, ı or ſ as a day, as the server does", () => {
    expect(resolveRelativeTimeFilter("FİSCAL_YEAR", TODAY)).toBe("2026-12-01");
    expect(resolveRelativeTimeFilter("fiſcal_year", TODAY)).toBe("2026-12-01");
    expect(resolveRelativeTimeFilter("fıscal_year-1", TODAY)).toBe(
      "2026-11-30",
    );
    expect(resolveRelativeTimeFilter("FİSCAL_QUARTER+2", TODAY)).toBe(
      "2026-12-03",
    );
    // A day even where a fiscal quarter does not exist.
    expect(
      resolveRelativeTimeFilter("fiſcal_quarter", TODAY, { month: 4, day: 5 }),
    ).toBe("2026-12-01");
    // The plain spelling still names the fiscal period, in any case.
    expect(resolveRelativeTimeFilter("FISCAL_YEAR", TODAY)).toBe("FY2026");
    const now = new Date("2026-12-01T00:00:00.000Z");
    expect(readTimeFilter("FİSCAL_YEAR-1", undefined, now)).toEqual({
      startDate: "2026-11-30",
      endDate: "2026-11-30",
    });
  });

  it("leaves a filter without relative words unchanged", () => {
    expect(resolveRelativeTimeFilter("2016-01-15 - 2016-02-15", TODAY)).toBe(
      "2016-01-15 - 2016-02-15",
    );
    expect(resolveRelativeTimeFilter("FY2025-Q1", TODAY)).toBe("FY2025-Q1");
  });
});
