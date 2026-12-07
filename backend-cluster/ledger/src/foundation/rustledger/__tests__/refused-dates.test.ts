import {
  nearestCalendarDay,
  refusedDates,
  stockDateRefusal,
} from "../refused-dates";

/**
 * w31-routine/259: stock's lexer builds each date with Python's `datetime.date`, each
 * part read as a C `int`. Each reason below is stock 3.2.3's `bean-check` on
 * `  due: <date>`.
 */
describe("refusedDates", () => {
  const at = (date: string) => refusedDates(`  due: ${date}\n`);

  it.each([
    ["2026-02-30", "day is out of range for month"],
    ["2026-02-29", "day is out of range for month"],
    ["1900-02-29", "day is out of range for month"],
    ["2026-04-31", "day is out of range for month"],
    ["2026-01-00", "day is out of range for month"],
    ["2026-01-32", "day is out of range for month"],
    ["0000-00-00", "year 0 is out of range"],
    ["2026-13-01", "month must be in 1..12"],
    ["2026-00-10", "month must be in 1..12"],
    ["10000-01-01", "year 10000 is out of range"],
    ["99999-01-01", "year 99999 is out of range"],
    ["2026/02/30", "day is out of range for month"],
    ["2026-2-30", "day is out of range for month"],
    ["2026-02-030", "day is out of range for month"],
    ["2026-100-01", "month must be in 1..12"],
    // A part past 32 bits keeps its low 32, signed, as stock's C `int` does.
    ["4294967296-01-01", "year 0 is out of range"],
    ["2147483648-01-01", "year -2147483648 is out of range"],
    ["99999999999999999999999-01-01", "year -159383553 is out of range"],
    ["2026-01-4294967296", "day is out of range for month"],
  ])("refuses %s: %s", (date, reason) => {
    expect(at(date)).toEqual([
      expect.objectContaining({ offset: "  due: ".length, date, reason }),
    ]);
  });

  it.each([
    "2026-01-15",
    "2024-02-29",
    "2000-02-29",
    "2026-02-28",
    "2026-12-31",
    "2026-04-30",
    "0001-01-01",
    "9999-12-31",
    "2026/1/31",
    "2026-01-005",
    "02026-01-05",
    "2026-001-05",
    "2026-02-028",
    // Wraps to 0001-01-01 and 2026-01-01 in stock's C `int`, which it reads.
    "4294967297-01-01",
    "2026-4294967297-01",
  ])("reads %s, a calendar day to stock", (date) => {
    expect(at(date)).toEqual([]);
  });

  it("reads each date stock's lexer starts, and only those", () => {
    const source = [
      '2026-02-30 * "x 2026-02-30" ; 2026-02-30',
      "  due: 2026-02-29 0000-00-00",
      "  acct: Assets:X-2026-02-30",
      "  acct: Assets:2026-02-30",
      "  tag: #trip-2026-02-30",
      "  link: ^inv-2026-02-30",
      "  number: 1,2026-02-30",
      "  number: 1.2026-02-30",
      "  currency: QA-2026-02-30",
      "  sign: -2026-04-31",
      "  paren: (2026-13-01)",
      '  quoted: "0000-00-00"',
      '  "two lines',
      '2026-02-30 still the string"',
      "* 2026-02-30 an org heading",
      "#2026-02-30",
      "",
    ].join("\n");
    expect(
      refusedDates(source).map(({ offset, date }) => [
        source.slice(0, offset).split("\n").length,
        date,
      ]),
    ).toEqual([
      [1, "2026-02-30"],
      [2, "2026-02-29"],
      [2, "0000-00-00"],
      [10, "2026-04-31"],
      [11, "2026-13-01"],
    ]);
  });

  it("names the calendar day nearest each", () => {
    expect(
      ["2026-02-30", "0000-00-00", "2026-13-45", "10000-01-01"].map(
        (date) => at(date)[0]?.nearest,
      ),
    ).toEqual(["2026-02-28", "0001-01-01", "2026-12-31", "9999-01-01"]);
  });
});

describe("stockDateRefusal", () => {
  it("checks the year, then the month, then the day, as datetime.date does", () => {
    expect(stockDateRefusal(0, 13, 45)).toBe("year 0 is out of range");
    expect(stockDateRefusal(2026, 13, 45)).toBe("month must be in 1..12");
    expect(stockDateRefusal(2026, 2, 29)).toBe("day is out of range for month");
    expect(stockDateRefusal(2024, 2, 29)).toBeUndefined();
  });
});

describe("nearestCalendarDay", () => {
  it("keeps each part in range in turn", () => {
    expect(nearestCalendarDay(2026, 4, 31)).toBe("2026-04-30");
    expect(nearestCalendarDay(-5, 0, 0)).toBe("0001-01-01");
    expect(nearestCalendarDay(12026, 2, 29)).toBe("9999-02-28");
  });
});
