import { normalizeIsoDate, parseDirectiveDate } from "../directive-date";
import { BadUserInputError } from "@/shared/errors";

describe("parseDirectiveDate", () => {
  it.each([
    "2026-01-01",
    "2024-02-29",
    "2026-12-31",
    // w4/m38: early years keep their year, leap days included.
    "0001-01-01",
    "0004-02-29",
    "0099-12-31",
    "0100-01-01",
  ])("accepts %s", (value) => {
    const date = parseDirectiveDate(value);
    expect(date.toISOString().slice(0, 10)).toBe(value);
    expect(date.getUTCFullYear()).toBe(Number(value.slice(0, 4)));
  });

  it.each([
    "2026-13-45",
    "2026-02-30",
    "2025-02-29",
    "2026-00-10",
    "0000-01-01",
    "0099-02-29",
    "0100-02-29",
    "2026-1-5",
    "26-01-05",
    "2026/01/05",
    "2026-01-05T00:00:00Z",
    "yesterday",
    "",
  ])("refuses %j as the caller's input, naming it", (value) => {
    expect(() => parseDirectiveDate(value, "entry 3 date")).toThrow(
      BadUserInputError,
    );
    expect(() => parseDirectiveDate(value, "entry 3 date")).toThrow(
      /entry 3 date/,
    );
  });

  // w31-routine/453: no input schema carries the date's form, so the refusal
  // states it after its colon, with the rewrite when the value spells a
  // calendar day another way, and carries the caller's hint.
  const RULE =
    "a date is YYYY-MM-DD, a calendar day with a four-digit year and a two-digit month and day, as in 2026-02-03";
  it.each([
    ["2026/02/03", "write it as 2026-02-03; "],
    ["2026-2-3", "write it as 2026-02-03; "],
    ["2026/2/28", "write it as 2026-02-28; "],
    ["2024/02/29", "write it as 2024-02-29; "],
    ["02026-12-12", "write it as 2026-12-12; "],
    ["2026-012-012", "write it as 2026-12-12; "],
    ["00001-001-001", "write it as 0001-01-01; "],
    ["10000-01-01", ""],
    ["00000-01-01", ""],
    ["02026-02-030", ""],
    ["2026-08-255", ""],
    ["4294969322-01-01", ""],
    ["2026-2-30", ""],
    ["2026/02/30", ""],
    ["2026-02-30", ""],
    ["2026-13-01", ""],
    ["26-02-03", ""],
    ["2026-02-03T00:00:00Z", ""],
    ["yesterday", ""],
  ])("states the form %j breaks", (value, rewrite) => {
    let caught: unknown;
    try {
      parseDirectiveDate(value, "entry 0: date", "the hint");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(BadUserInputError);
    expect(caught).toMatchObject({
      message: `entry 0: date "${value}" is not a calendar date: ${rewrite}${RULE}`,
      metadata: { field: "date", hint: "the hint" },
    });
  });
});

describe("normalizeIsoDate", () => {
  it.each([
    ["2026", "12", "12", "2026-12-12"],
    ["02026", "12", "12", "2026-12-12"],
    ["2026", "012", "012", "2026-12-12"],
    ["00001", "001", "001", "0001-01-01"],
    ["02024", "002", "029", "2024-02-29"],
    ["9999", "12", "31", "9999-12-31"],
  ])("normalizes (%s, %s, %s) to %s", (y, m, d, expected) => {
    expect(normalizeIsoDate(y, m, d)).toBe(expected);
  });

  it.each([
    ["0000", "01", "01"],
    ["00000", "01", "01"],
    ["10000", "01", "01"],
    ["4294969322", "01", "01"],
    ["2026", "00", "01"],
    ["2026", "13", "01"],
    ["2026", "02", "30"],
    ["02025", "002", "029"],
    ["2026", "08", "255"],
  ])("returns undefined for invalid date (%s, %s, %s)", (y, m, d) => {
    expect(normalizeIsoDate(y, m, d)).toBeUndefined();
  });
});
