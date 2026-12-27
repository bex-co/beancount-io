import { describe, expect, it } from "vitest";
import {
  buildParsedRow,
  dateOrderOfPattern,
  findPostingColumn,
  isValidRowFormat,
  readBankDate,
  readDateColumn,
  recordWidthOf,
  withDateOrder,
  type ImportColumnField,
} from "../csv-validator";

/**
 * Smart Import read only `YYYY-MM-DD`, so a bank export dated `08/25/2026`
 * had every row refused with no way forward but retyping (w5/1481). It now
 * reads what `bea import --csv auto` reads and decides day or month first
 * from the whole column, as the CLI does.
 */
describe("readBankDate", () => {
  it.each([
    ["2026-08-25", "mdy", "2026-08-25"],
    ["2026/08/02", "mdy", "2026-08-02"],
    ["2026-8-3", "dmy", "2026-08-03"],
    ["08/25/2026", "mdy", "2026-08-25"],
    ["25/08/2026", "dmy", "2026-08-25"],
    ["08-25-2026", "mdy", "2026-08-25"],
    ["25-08-2026", "dmy", "2026-08-25"],
    ["8/3/2026", "mdy", "2026-08-03"],
    ["08/25/26", "mdy", "2026-08-25"],
    ["25/08/99", "dmy", "1999-08-25"],
    ["25 Aug 2026", "mdy", "2026-08-25"],
    ["Aug 25, 2026", "dmy", "2026-08-25"],
    ["20260825", "mdy", "2026-08-25"],
  ] as const)("reads %s (%s) as %s", (cell, order, iso) => {
    expect(readBankDate(cell, order)).toBe(iso);
  });

  it("reads a dotted date day first whatever the order, as the CLI does", () => {
    expect(readBankDate("02.08.2026", "mdy")).toBe("2026-08-02");
    expect(readBankDate("02.08.2026", "dmy")).toBe("2026-08-02");
  });

  // DKB's `15.01.26` (w1/567): `bea import` reads it `%d.%m.%y`, whose year
  // pivot puts 69–99 in the 1900s.
  it.each([
    ["15.01.26", "2026-01-15"],
    ["02.08.26", "2026-08-02"],
    ["2.8.26", "2026-08-02"],
    ["31.12.68", "2068-12-31"],
    ["01.01.69", "1969-01-01"],
    ["25.08.99", "1999-08-25"],
  ])("reads the two-digit-year dotted date %s day first as %s", (cell, iso) => {
    expect(readBankDate(cell, "mdy")).toBe(iso);
    expect(readBankDate(cell, "dmy")).toBe(iso);
  });

  // `bea import --csv auto` reads compact dates with `%Y%m%d`, whose month
  // and day take one or two digits as `strptime` allows: `2026825` is
  // 2026-08-25, not a refused spelling.
  it.each([
    ["20260825", "2026-08-25"],
    ["2026825", "2026-08-25"],
    ["2026802", "2026-08-02"],
    ["202682", "2026-08-02"],
    ["2026111", "2026-11-01"],
    ["2026311", "2026-03-11"],
  ])("reads the compact date %s as %s, as %Y%m%d does", (cell, iso) => {
    expect(readBankDate(cell, "mdy")).toBe(iso);
    expect(readBankDate(cell, "dmy")).toBe(iso);
  });

  it("reads one cell both ways by order", () => {
    expect(readBankDate("03/04/2026", "mdy")).toBe("2026-03-04");
    expect(readBankDate("03/04/2026", "dmy")).toBe("2026-04-03");
  });

  it("keeps a spelling no accepted form reads as written", () => {
    for (const cell of [
      "2026.08.25",
      "25-Aug-2026",
      "25-08-26",
      "25.08/26",
      "25.08.026",
      "soon",
      "",
    ]) {
      expect(readBankDate(cell, "mdy")).toBe(cell);
    }
  });

  // A cell that also gives the time of day (`2026-01-15 09:15:00`): `bea
  // import --csv auto` reads the date and the time apart (w1/415), so Smart
  // Import does too instead of refusing every timed row as a date format.
  it.each([
    ["2026-01-15 09:15:00", "mdy", "2026-01-15"],
    ["2026-01-15T09:15:00Z", "mdy", "2026-01-15"],
    ["2026-01-15 09:15", "dmy", "2026-01-15"],
    ["15/01/2026 09:15", "dmy", "2026-01-15"],
    ["01/15/2026 09:15:00 PM", "mdy", "2026-01-15"],
    ["15 Jan 2026 09:15", "mdy", "2026-01-15"],
    ["Jan 15, 2026 09:15 AM", "mdy", "2026-01-15"],
    ["2026-01-15 09:15:00 EST", "mdy", "2026-01-15"],
    ["2026-01-15 09:15:00 -05:00", "mdy", "2026-01-15"],
    ["2026-01-15 09:15:00 -05", "mdy", "2026-01-15"],
    ["2026-01-15 09:15:00.25", "mdy", "2026-01-15"],
  ] as const)("reads the timed cell %s as %s", (cell, order, iso) => {
    expect(readBankDate(cell, order)).toBe(iso);
  });

  it("keeps a timed cell whose time states no readable time as written", () => {
    for (const cell of [
      "2026-01-15 25:15:00",
      "2026-01-15 09:60:00",
      "01/15/2026 13:15 PM",
      "2026-01-15 09:15:00 XYZ",
      "2026-01-15 09:15:00 +24:00",
      "2026-01-15 09:15:00.1234567",
    ]) {
      expect(readBankDate(cell, "mdy")).toBe(cell);
    }
  });

  it("reads a timed column's dates in ISO form", () => {
    const { dates } = readDateColumn(
      ["2026-01-15 09:15:00", "2026-02-20 10:30:00"],
      "mdy",
    );
    expect(dates.map((d) => d.date)).toEqual(["2026-01-15", "2026-02-20"]);
  });

  it("writes an off-calendar day in ISO form, so it is named as a calendar mistake", () => {
    expect(readBankDate("31/02/2026", "dmy")).toBe("2026-02-31");
    expect(
      buildParsedRow({
        date: readBankDate("31/02/2026", "dmy"),
        payee: "p",
        description: "d",
        amountInput: "1",
      }).errors,
    ).toEqual(["Invalid date value"]);
  });
});

const resolveDateOrder = (values: string[], fallback: "dmy" | "mdy") =>
  readDateColumn(values, fallback).reading;

describe("readDateColumn's order", () => {
  it("lets a day over 12 decide month first", () => {
    expect(resolveDateOrder(["08/02/2026", "08/25/2026"], "dmy")).toEqual({
      kind: "decided",
      order: "mdy",
    });
  });

  it("lets a day over 12 decide day first", () => {
    expect(resolveDateOrder(["02/08/2026", "25/08/2026"], "mdy")).toEqual({
      kind: "decided",
      order: "dmy",
    });
  });

  it("decides day first for dotted dates, which no bank writes month first", () => {
    expect(resolveDateOrder(["02.08.2026", "03.04.2026"], "mdy")).toEqual({
      kind: "decided",
      order: "dmy",
    });
    expect(resolveDateOrder(["02.08.26", "03.04.26"], "mdy")).toEqual({
      kind: "decided",
      order: "dmy",
    });
  });

  // `31/04/2026` and `29/02/2026` are off the calendar: `bea import --csv
  // auto`'s strptime reads them under no order, so they prove none (the row
  // itself is still named a calendar mistake); a real day over 12 decides.
  it("does not let a day off the calendar decide the order", () => {
    expect(resolveDateOrder(["31/04/2026", "05/06/2026"], "mdy")).toEqual({
      kind: "assumed",
      order: "mdy",
      example: "05/06/2026",
    });
    expect(resolveDateOrder(["29/02/2026", "05/06/2026"], "dmy")).toEqual({
      kind: "assumed",
      order: "dmy",
      example: "05/06/2026",
    });
    expect(resolveDateOrder(["04/31/2026", "05/06/2026"], "dmy")).toEqual({
      kind: "assumed",
      order: "dmy",
      example: "05/06/2026",
    });
    // Leap day in a leap year is a real date and still decides.
    expect(resolveDateOrder(["29/02/2028", "05/06/2028"], "mdy")).toEqual({
      kind: "decided",
      order: "dmy",
    });
  });

  it("assumes the language's order when nothing decides, naming a date to check", () => {
    expect(resolveDateOrder(["03/03/2026", "03/04/2026"], "mdy")).toEqual({
      kind: "assumed",
      order: "mdy",
      example: "03/04/2026",
    });
    expect(resolveDateOrder(["03/04/2026"], "dmy")).toEqual({
      kind: "assumed",
      order: "dmy",
      example: "03/04/2026",
    });
  });

  it("has nothing to assume when every date reads the same either way", () => {
    expect(
      resolveDateOrder(["2026-03-04", "03/03/2026", "soon"], "dmy"),
    ).toEqual({ kind: "decided", order: "dmy" });
  });

  it("refuses a column proving both orders, naming a date for each", () => {
    expect(
      resolveDateOrder(["03/04/2026", "25/08/2026", "08/25/2026"], "mdy"),
    ).toEqual({
      kind: "mixed",
      dayFirst: "25/08/2026",
      monthFirst: "08/25/2026",
    });
  });
});

describe("readDateColumn's dates", () => {
  it("gives each cell its row's date, keeping assumed cells to switch", () => {
    expect(
      readDateColumn(["03/04/2026", "2026-05-06", "soon"], "mdy").dates,
    ).toEqual([
      { date: "2026-03-04", dateInput: "03/04/2026" },
      { date: "2026-05-06" },
      { date: "soon" },
    ]);
  });

  it("keeps a mixed column's numeric dates as written, flagged", () => {
    const mixed = { dayFirst: "25/08/2026", monthFirst: "08/25/2026" };
    expect(
      readDateColumn([" 25/08/2026", "08/25/2026", "26 Aug 2026"], "mdy").dates,
    ).toEqual([
      { date: " 25/08/2026", dateMixedOrder: mixed },
      { date: "08/25/2026", dateMixedOrder: mixed },
      { date: "2026-08-26" },
    ]);
  });
});

describe("withDateOrder", () => {
  it("re-reads only the dates the assumed order decided, as new rows", () => {
    const ambiguous = buildParsedRow(
      {
        id: "a",
        date: "2026-03-04",
        dateInput: "03/04/2026",
        payee: "Shop",
        description: "Lunch",
        amountInput: "-4,50",
      },
      { decimalComma: true },
    );
    const typed = buildParsedRow({
      id: "b",
      date: "2026-05-06",
      payee: "Cafe",
      description: "Tea",
      amountInput: "-2",
    });

    const [reread, kept] = withDateOrder([ambiguous, typed], "dmy");

    expect(reread.date).toBe("2026-04-03");
    expect(reread.dateInput).toBe("03/04/2026");
    expect(reread.id).not.toBe("a");
    expect(reread.amount).toBe(-4.5);
    expect(reread.errors).toBeUndefined();
    expect(kept).toBe(typed);
    expect(withDateOrder([reread], "mdy")[0].date).toBe("2026-03-04");
  });
});

describe("dateOrderOfPattern", () => {
  it.each([
    ["MM/dd/yyyy", "mdy"],
    ["dd/MM/yyyy", "dmy"],
    ["dd.MM.yyyy", "dmy"],
    ["yyyy/MM/dd", "mdy"],
    ["d 'de' MMMM yyyy", "dmy"],
  ] as const)("reads %s as %s", (pattern, order) => {
    expect(dateOrderOfPattern(pattern)).toBe(order);
  });
});

/** A trailing `,` or `;` adds an unnamed column to every record (w5/1446). */
describe("record width", () => {
  it("lets a trailing delimiter's empty cell go uncounted", () => {
    expect(
      isValidRowFormat(["2026-08-02", "Shop", "Lunch", "-12.50", ""]),
    ).toBe(true);
    expect(
      isValidRowFormat(["2026-08-02", "Shop", "Lunch", "-12.50", "x"]),
    ).toBe(false);
  });

  it("takes the header's width, less its trailing unnamed columns", () => {
    const width = recordWidthOf(["Date", "Payee", "Description", "Amount", ""]);
    expect(width).toEqual({ min: 4, max: 5 });
    expect(isValidRowFormat(["a", "b", "c", "d"], width)).toBe(true);
    expect(isValidRowFormat(["a", "b", "c", "d", ""], width)).toBe(true);
    expect(isValidRowFormat(["a", "b", "c"], width)).toBe(false);

    const balance = recordWidthOf([
      "Date",
      "Payee",
      "Description",
      "Amount",
      "Balance",
    ]);
    expect(isValidRowFormat(["a", "b", "c", "d", "9"], balance)).toBe(true);
    expect(isValidRowFormat(["a", "b", "c", "d"], balance)).toBe(false);
  });
});

describe("findPostingColumn", () => {
  const FIELDS: (ImportColumnField | null)[] = [
    "date",
    "payee",
    "description",
    "amount",
    null,
  ];
  const find = (extra: string, cells: string[], amounts = ["12.50", "30.00"]) =>
    findPostingColumn(
      ["Date", "Payee", "Description", "Amount", extra],
      FIELDS,
      cells.map((cell, index) => [
        "2026-08-02",
        "Shop",
        "Lunch",
        amounts[index % amounts.length],
        cell,
      ]),
    );

  it("ignores a column that does not change what a row posts", () => {
    expect(find("Balance", ["987.50", "957.50"])).toBeNull();
    expect(find("", ["", ""])).toBeNull();
    expect(find("Type", ["Card payment", "Transfer"])).toBeNull();
  });

  it.each([
    ["Currency", ["EUR", "USD"], "currency"],
    ["CCY", ["EUR", "EUR"], "currency"],
    ["Debit", ["12.50", ""], "amount"],
    ["Withdrawals", ["", "4.00"], "amount"],
    ["Money In", ["1.00", ""], "amount"],
  ] as const)("refuses %s as a %s column", (column, cells, role) => {
    expect(find(column, [...cells])).toEqual({ column, role });
  });

  it("refuses DEBIT/CREDIT words beside unsigned amounts", () => {
    expect(find("Type", ["DEBIT", "CREDIT"])).toEqual({
      column: "Type",
      role: "direction",
    });
    expect(find("Flow", ["Debit", "credit"])).toEqual({
      column: "Flow",
      role: "direction",
    });
    expect(find("Dr/Cr", ["DR", "CR"])).toEqual({
      column: "Dr/Cr",
      role: "direction",
    });
  });

  it("refuses OUT/IN under a direction header and 支出/收入 under any (w1/623)", () => {
    expect(find("Direction", ["OUT", "IN"])).toEqual({
      column: "Direction",
      role: "direction",
    });
    expect(find("收/支", ["支出", "收入"])).toEqual({
      column: "收/支",
      role: "direction",
    });
    expect(find("Flow", ["支出", "收入"])).toEqual({
      column: "Flow",
      role: "direction",
    });
    // Rows that move money neither way do not clear the column.
    expect(find("Direction", ["OUT", "NEUTRAL"])).toEqual({
      column: "Direction",
      role: "direction",
    });
    expect(find("收/支", ["支出", "不计收支", "/"])).toEqual({
      column: "收/支",
      role: "direction",
    });
    expect(find("Balance Impact", ["Credit", "Memo"])).toEqual({
      column: "Balance Impact",
      role: "direction",
    });
    expect(find("Direction", ["NEUTRAL", "NEUTRAL"])).toBeNull();
    // Memo is a word like any other beside words that are no direction.
    expect(find("Type", ["Memo", "Payment"])).toBeNull();
    // OUT/IN alone need a direction-shaped header, as in the CLI.
    expect(find("Note", ["In", "Out"])).toBeNull();
    expect(find("Direction", ["OUT", "IN"], ["-12.50", "30.00"])).toBeNull();
  });

  it.each([
    ["Soll/Haben", ["S", "H"]],
    ["S/H", ["s", "h"]],
    ["Soll-/Haben-Kennzeichen", ["S", "H"]],
    ["Soll/Haben", ["Soll", "Haben"]],
    // The full words count under any header, as DEBIT/CREDIT do.
    ["Buchungsart", ["SOLL", "haben"]],
  ] as const)(
    "refuses %s holding %j beside unsigned amounts (w1/624)",
    (column, cells) => {
      expect(find(column, [...cells])).toEqual({ column, role: "direction" });
    },
  );

  it("leaves S/H alone under a header that names no direction (w1/624)", () => {
    expect(find("Size", ["S", "H"])).toBeNull();
    expect(find("Soll/Haben", ["S", "H"], ["-12,50", "2.500,00"])).toBeNull();
  });

  it.each([
    ["", ["S", "H"]],
    [" ", ["S", "H"]],
    ["", ["Soll", "Haben"]],
    ["", ["D", "C"]],
  ] as const)(
    "refuses a blank header %j over %j beside unsigned amounts, by position (w1/625)",
    (column, cells) => {
      expect(find(column, [...cells])).toEqual({
        column: "",
        role: "direction",
        position: 5,
      });
    },
  );

  it("leaves a blank header alone when the amounts are signed or its values are no direction (w1/625)", () => {
    expect(find("", ["S", "H"], ["-12,50", "2.500,00"])).toBeNull();
    expect(find("", ["X", "Y"])).toBeNull();
  });

  it("keeps a direction column the signed amounts make redundant", () => {
    expect(find("Type", ["DEBIT", "CREDIT"], ["-12.50", "30.00"])).toBeNull();
    // Abbreviations alone need a direction-shaped header, as in the CLI.
    expect(find("Grade", ["C", "D"])).toBeNull();
  });

  it("skips a posting column with no value in any record", () => {
    expect(find("Currency", ["", " "])).toBeNull();
  });
});
