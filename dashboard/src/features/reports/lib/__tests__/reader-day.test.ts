import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChartInterval } from "@/common/types/chart";

/* w23-routine/482: which day a chart must read for itself, and which point it
 * puts that day's balance in. */

let lib: typeof import("../reader-day");
const at = (instant: string) =>
  vi.useFakeTimers({ now: new Date(instant), toFake: ["Date"] });

beforeEach(async () => {
  vi.resetModules();
  lib = await import("../reader-day");
});
afterEach(() => vi.useRealTimers());

describe("dayApart", () => {
  const day = (today: string, time = "", interval: ChartInterval = "monthly") =>
    lib.dayApart({ today, time, interval });

  it("is the reader's day on either side of the server's, and nothing on it", () => {
    at("2026-12-24T04:44:00Z");
    expect(day("2026-12-24")).toBeUndefined();
    expect(day("2026-12-23")).toBe("2026-12-23");
    expect(day("2026-12-25")).toBe("2026-12-25");
  });

  it("keeps a day that needed its own read once the dates meet", () => {
    at("2026-12-24T23:50:00Z");
    expect(day("2026-12-25")).toBe("2026-12-25");
    // 08:10 in Shanghai: the cached series still ends on December 24.
    at("2026-12-25T00:10:00Z");
    expect(day("2026-12-25")).toBe("2026-12-25");
    at("2026-12-26T00:10:00Z");
    expect(day("2026-12-26")).toBeUndefined();
  });

  it("does not remember one reader's day for another on the server", () => {
    vi.stubEnv("SSR", true);
    at("2026-12-24T23:50:00Z");
    expect(day("2026-12-25")).toBe("2026-12-25");
    at("2026-12-25T00:10:00Z");
    expect(day("2026-12-25")).toBeUndefined();
    vi.unstubAllEnvs();
  });

  it("reads nothing more for a chart by day, whose points hold one day each", () => {
    at("2026-12-24T04:44:00Z");
    expect(day("2026-12-23", "", "daily")).toBeUndefined();
  });

  it.each([
    ["2026", "2026-12-23"],
    ["2026-12", "2026-12-23"],
    ["month", "2026-12-23"],
    ["2026-W52", "2026-12-23"],
    // They end before the reader's day, or begin after it.
    ["2026-11", undefined],
    ["2027", undefined],
    // They name their last day, and are read through it.
    ["2026-12-01 - 2026-12-28", undefined],
    ["day-30 - day", undefined],
  ])("under the Time filter %s is %s", (time, expected) => {
    at("2026-12-24T04:44:00Z");
    expect(day("2026-12-23", time)).toBe(expected);
  });

  it("reads a one-digit last day through that day, not the reader's", () => {
    at("2026-12-24T04:44:00Z");
    // `2026-12-5` names Dec 5 as its last day, as Fava reads it; the reader
    // is on Dec 5 while the server is on Dec 24, so no extra read is due.
    expect(day("2026-12-05", "2026-12-5")).toBeUndefined();
  });

  it("reads a spaced refinement's last day through that day, not the reader's", () => {
    at("2026-12-24T04:44:00Z");
    // `2026-12 - 5` is the same named day with spaces at the refinement
    // dash, as the server's lexer reads it.
    expect(day("2026-12-05", "2026-12 - 5")).toBeUndefined();
  });
});

describe("endSeriesOnDay", () => {
  const now = { USD: "1" };
  const series = (...dates: string[]) =>
    dates.map((date) => ({ date, balance: { USD: "0" } }));
  const changed = (
    dates: string[],
    day: string,
    interval: ChartInterval = "monthly",
    fiscalYearEnd?: { month: number; day: number },
  ) =>
    lib
      .endSeriesOnDay(series(...dates), now, day, interval, fiscalYearEnd)
      .filter(({ balance }) => balance === now)
      .map(({ date }) => date);

  it.each<[string, string[], ChartInterval, string[]]>([
    [
      "2026-12-23",
      ["2026-11-30", "2026-12-31", "2027-01-31"],
      "monthly",
      ["2026-12-31"],
    ],
    // The first and the last day of a month.
    ["2027-01-01", ["2026-12-31", "2027-01-31"], "monthly", ["2027-01-31"]],
    ["2026-12-31", ["2026-12-31", "2027-01-31"], "monthly", ["2026-12-31"]],
    // The series stops before this month, or starts after it.
    ["2026-12-23", ["2026-10-31", "2026-11-30"], "monthly", []],
    ["2026-12-23", ["2027-01-31"], "monthly", []],
    ["2026-12-23", ["2026-12-20", "2026-12-27"], "weekly", ["2026-12-27"]],
    ["2026-12-23", ["2025-12-31", "2026-12-31"], "yearly", ["2026-12-31"]],
  ])("on %s over %j by %s changes %j", (day, dates, interval, expected) => {
    expect(changed(dates, day, interval)).toEqual(expected);
  });

  it("follows the ledger's own fiscal year", () => {
    const march = { month: 3, day: 31 };
    expect(
      changed(["2026-03-31", "2027-03-31"], "2026-12-23", "fiscal_year", march),
    ).toEqual(["2027-03-31"]);
  });

  it("leaves the series alone until the day's balance is known", () => {
    const points = series("2026-12-31");
    expect(lib.endSeriesOnDay(points, undefined, "2026-12-23", "monthly")).toBe(
      points,
    );
  });
});
