import { describe, expect, it } from "vitest";
import { closeDatesOf } from "@/features/reports/lib/use-statement-accounts";
import { accountAvailabilityOnDate, opensOn } from "../account-availability";

// w23-routine/542: an account opened again after its close has a row for each
// open, the latest first, and every list by name kept only one of them.
const rows = [
  ["Again", "2026-09-01", "2026-10-31"],
  ["Coffee", "2026-09-01", null],
  ["Twice", "2026-09-01", null],
  ["SameDay", "2026-06-30", "2026-06-30"],
  ["Again", "2026-01-01", "2026-06-30"],
  ["Closing", "2026-01-01", "2027-03-31"],
  ["Coffee", "2026-01-01", "2026-06-30"],
  ["Never", "2026-01-01", null],
  ["Once", "2026-01-01", "2026-06-30"],
  ["SameDay", "2026-01-01", "2026-06-30"],
  ["Twice", "2026-01-01", null],
].map(([account, openedAt, closedAt]) => ({
  account: account!,
  openedAt: openedAt!,
  closedAt: closedAt ?? null,
}));

const openOn = (day: string, from = rows) =>
  [...opensOn(from, day).values()]
    .filter((row) => accountAvailabilityOnDate(row, day).kind === "open")
    .map(({ account }) => account)
    .sort()
    .join(" ");

describe("opensOn", () => {
  it.each([
    ["2025-12-31", ""],
    ["2026-03-15", "Again Closing Coffee Never Once SameDay Twice"],
    ["2026-06-30", "Again Closing Coffee Never Once SameDay Twice"],
    ["2026-07-15", "Closing Never Twice"],
    ["2026-09-01", "Again Closing Coffee Never Twice"],
    ["2026-11-01", "Closing Coffee Never Twice"],
    ["2027-04-01", "Coffee Never Twice"],
  ])("lists what takes an entry on %s, each once", (day, expected) => {
    expect(openOn(day)).toBe(expected);
    expect(openOn(day, [...rows].reverse())).toBe(expected);
  });

  it("names the dates of that day", () => {
    const coffee = (day: string) =>
      accountAvailabilityOnDate(opensOn(rows, day).get("Coffee")!, day);
    expect(coffee("2026-07-15")).toEqual({
      kind: "closed",
      closedAt: "2026-06-30",
    });
    expect(coffee("2025-12-31")).toEqual({
      kind: "notYetOpen",
      openedAt: "2026-01-01",
    });
  });
});

describe("closeDatesOf", () => {
  it("gives a statement the close each account ends with", () => {
    const expected = {
      Again: "2026-10-31",
      Closing: "2027-03-31",
      Coffee: null,
      Never: null,
      Once: "2026-06-30",
      SameDay: "2026-06-30",
      Twice: null,
    };
    expect(Object.fromEntries(closeDatesOf(rows))).toEqual(expected);
    expect(Object.fromEntries(closeDatesOf([...rows].reverse()))).toEqual(
      expected,
    );
  });
});
