import { describe, it, expect } from "vitest";
import { roundDecimalString } from "@/common/lib/format/format-derived-decimal";
import {
  tableToCSV,
  formatNumber,
  formatPercentageCell,
  csvObjectToString,
  isEmpty,
  defaultRowsFilter,
  holdingsRowsFilter,
  unitsFirstRowsFilter,
  UNREALIZED_PROFIT_PCT_COLUMN,
  formatHoldingsCell,
} from "../utils";

describe("Holdings Utils", () => {
  it("formats derived values at the recorded currency scale on screen and in CSV", () => {
    const totals = { USD: "99.99999999999999999999999999" };
    const lot = { USD: "124.0000" };
    const market = { USD: "135.3750" };
    expect(formatHoldingsCell(totals, "book_value")).toBe("100.00 USD");
    expect(formatHoldingsCell(lot, "book_value")).toBe("124.00 USD");
    expect(formatHoldingsCell(market, "market_value")).toBe("135.38 USD");
    expect(
      formatHoldingsCell(
        { USD: "0.004000" },
        "market_value",
        new Map([["USD", 4]]),
      ),
    ).toBe("0.0040 USD");
    expect(
      tableToCSV(
        ["units", "book_value", "market_value"],
        [
          [{ QAWVX: "3" }, totals, lot],
          [{ BMKT: "1.25" }, lot, market],
        ],
      ),
    ).toBe(
      '"units","book_value","market_value"\n"3 QAWVX","100.00 USD","124.00 USD"\n"1.25 BMKT","124.00 USD","135.38 USD"',
    );
  });

  describe("formatNumber", () => {
    it("preserves decimal strings including small crypto units", () => {
      expect(formatNumber("0.004")).toBe("0.004");
      expect(formatNumber("0.015")).toBe("0.015");
      expect(formatNumber("0.0225")).toBe("0.0225");
      expect(formatNumber("2999.999925")).toBe("2999.999925");
      expect(formatNumber("123.456789")).toBe("123.456789");
      expect(formatNumber("42")).toBe("42");
      expect(formatNumber("0.12")).toBe("0.12");
    });

    it("preserves JSON numbers without forcing two-decimal rounding", () => {
      expect(formatNumber(123.45)).toBe("123.45");
      expect(formatNumber(100.5)).toBe("100.5");
      expect(formatNumber(42)).toBe("42");
      expect(formatNumber(0.015)).toBe("0.015");
      expect(formatNumber(0.004)).toBe("0.004");
    });

    it("should handle integer numbers", () => {
      expect(formatNumber(100)).toBe("100");
      expect(formatNumber(0)).toBe("0");
      expect(formatNumber(-50)).toBe("-50");
    });

    it("should handle negative decimal strings and numbers", () => {
      expect(formatNumber("-123.456789")).toBe("-123.456789");
      expect(formatNumber(-0.015)).toBe("-0.015");
    });

    it("normalizes exact-zero strings and keeps blank/missing empty", () => {
      expect(formatNumber("0.0")).toBe("0");
      expect(formatNumber("0.00")).toBe("0");
      expect(formatNumber(0.0)).toBe("0");
      expect(formatNumber(null)).toBe("");
      expect(formatNumber(undefined)).toBe("");
    });

    it("should handle non-numeric strings by converting to string", () => {
      expect(formatNumber("abc")).toBe("abc");
      expect(formatNumber("not a number")).toBe("not a number");
    });

    it("should handle boolean values", () => {
      expect(formatNumber(true)).toBe("true");
      expect(formatNumber(false)).toBe("false");
    });

    it("should handle objects by converting to string", () => {
      expect(formatNumber({})).toBe("[object Object]");
      expect(formatNumber([])).toBe("");
    });

    it("rounds only unrealized_profit_pct and leaves quantity columns verbatim", () => {
      const raw = "14.423220316680556164744067720";
      expect(formatNumber(raw, UNREALIZED_PROFIT_PCT_COLUMN)).toBe("14.42");
      expect(formatNumber(raw, "units")).toBe(raw);
      expect(formatNumber(raw)).toBe(raw);
      expect(
        formatNumber(
          "-32.643270809923070274008125160",
          UNREALIZED_PROFIT_PCT_COLUMN,
        ),
      ).toBe("-32.64");
    });
  });

  describe("formatPercentageCell", () => {
    it("rounds to two decimals and keeps a genuine zero", () => {
      expect(formatPercentageCell("49.144717659636505005345514630")).toBe(
        "49.14",
      );
      expect(formatPercentageCell("0")).toBe("0");
      expect(formatPercentageCell("0.0000")).toBe("0");
      expect(formatPercentageCell(0)).toBe("0");
      expect(formatPercentageCell(null)).toBe("");
      expect(formatPercentageCell(undefined)).toBe("");
    });

    /**
     * The query returns a decimal; rounding its double put 2.675, which
     * binary holds as 2.67499…, on the wrong side of the half (w4/1033).
     */
    it("rounds the returned decimal half away from zero, not its double", () => {
      expect(formatPercentageCell("2.675")).toBe("2.68");
      expect(formatPercentageCell("-2.675")).toBe("-2.68");
      expect(formatPercentageCell("1.005")).toBe("1.01");
      expect(formatPercentageCell("9.995")).toBe("10.00");
      expect(formatPercentageCell("2.674999")).toBe("2.67");
    });

    it("keeps two fixed places, the controls and other inputs as before", () => {
      expect(formatPercentageCell("1.25")).toBe("1.25");
      expect(formatPercentageCell("0.42")).toBe("0.42");
      expect(formatPercentageCell("2.5")).toBe("2.50");
      expect(formatPercentageCell("3")).toBe("3.00");
      expect(formatPercentageCell("0.004")).toBe("0.00");
      expect(formatPercentageCell("n/a")).toBe("n/a");
      expect(formatPercentageCell(2.5)).toBe("2.50");
    });
  });

  describe("percentage cells in the CSV export", () => {
    it("export the same exact rounding the table shows, leaving amounts lossless", () => {
      const csv = tableToCSV(
        ["account", "market_value", "unrealized_profit_pct"],
        [
          ["Assets:Up", "102.675", "2.675"],
          ["Assets:Down", "97.325", "-2.675"],
          ["Total", "200.00", "0.42"],
        ],
      );
      expect(csv.split("\n").slice(1)).toEqual([
        '"Assets:Up","102.675","2.68"',
        '"Assets:Down","97.325","-2.68"',
        '"Total","200.00","0.42"',
      ]);
      expect(formatHoldingsCell("2.675", "unrealized_profit_pct")).toBe("2.68");
    });
  });

  describe("csvObjectToString", () => {
    it("should convert simple object to CSV string format", () => {
      const obj = { USD: 100, EUR: 200 };
      const result = csvObjectToString(obj);
      expect(result).toContain("USD");
      expect(result).toContain("EUR");
      expect(result).toContain("100");
      expect(result).toContain("200");
    });

    it("preserves precise decimal strings in currency maps", () => {
      const obj = { USD: "123.456789", EUR: "999.999", ETH: "0.004" };
      const result = csvObjectToString(obj);
      expect(result).toContain("123.456789 USD");
      expect(result).toContain("999.999 EUR");
      expect(result).toContain("0.004 ETH");
    });

    it("should handle object with single key-value pair", () => {
      const obj = { USD: 100 };
      const result = csvObjectToString(obj);
      expect(result).toBe("100 USD");
    });

    it("should handle object with multiple currencies", () => {
      const obj = { USD: 100, EUR: 200, GBP: 300 };
      const result = csvObjectToString(obj);
      expect(result).toContain("100 USD");
      expect(result).toContain("200 EUR");
      expect(result).toContain("300 GBP");
    });

    it("should separate entries with CRLF", () => {
      const obj = { USD: 100, EUR: 200 };
      const result = csvObjectToString(obj);
      expect(result).toContain("\r\n");
    });

    it("should handle empty object", () => {
      const obj = {};
      const result = csvObjectToString(obj);
      expect(result).toBe("");
    });
  });

  describe("tableToCSV", () => {
    it("should convert simple table to CSV format", () => {
      const headers = ["Name", "Age", "City"];
      const rows = [
        ["Alice", 30, "New York"],
        ["Bob", 25, "London"],
      ];
      const result = tableToCSV(headers, rows);

      expect(result).toContain('"Name","Age","City"');
      expect(result).toContain('"Alice","30","New York"');
      expect(result).toContain('"Bob","25","London"');
    });

    it("should handle empty headers", () => {
      const headers: string[] = [];
      const rows = [["Alice", 30]];
      const result = tableToCSV(headers, rows);

      expect(result).toBe("");
    });

    it("should handle empty rows", () => {
      const headers = ["Name", "Age"];
      const rows: Array<Array<string | number>> = [];
      const result = tableToCSV(headers, rows);

      expect(result).toBe("");
    });

    it("should handle null values in cells", () => {
      const headers = ["Name", "Value"];
      const rows = [
        ["Alice", null],
        [null, "test"],
      ];
      const result = tableToCSV(headers, rows);

      expect(result).toContain('""');
    });

    it("should handle undefined values in cells", () => {
      const headers = ["Name", "Value"];
      const rows = [
        ["Alice", undefined],
        [undefined, "test"],
      ];
      const result = tableToCSV(headers, rows);

      expect(result).toContain('""');
    });

    it("should escape quotes in cell values", () => {
      const headers = ["Name", "Quote"];
      const rows = [["Alice", 'She said "hello"']];
      const result = tableToCSV(headers, rows);

      expect(result).toContain('She said ""hello""');
    });

    it("should handle object cells by converting to string", () => {
      const headers = ["Name", "Amounts"];
      const rows = [["Alice", { USD: 100, EUR: 200 }]];
      const result = tableToCSV(headers, rows);

      expect(result).toContain("100 USD");
      expect(result).toContain("200 EUR");
    });

    it("neutralizes spreadsheet formulas like the shared CSV exporter (CWE-1236)", () => {
      const result = tableToCSV(
        ["account", "market_value", "quantity"],
        [["Assets:Cash", { USD: "100.25", EUR: "-33.71" }, "-0.004"]],
      );

      // "-33.71 EUR" is not a plain number, so a spreadsheet would evaluate
      // the leading minus as a formula: it must be neutralized, exactly as
      // neutralizeSpreadsheetFormula does for every other CSV export.
      expect(result).toContain('"\'-33.71 EUR\r\n100.25 USD"');
      // A signed plain number stays a numeric cell, not a neutralized one.
      expect(result).toContain('"-0.004"');
      expect(result).not.toContain('"=HYPERLINK');
    });

    it("should handle number values", () => {
      const headers = ["Product", "Price", "Quantity"];
      const rows = [
        ["Apple", 1.5, 10],
        ["Banana", 0.75, 20],
      ];
      const result = tableToCSV(headers, rows);

      expect(result).toContain('"1.5"');
      expect(result).toContain('"10"');
      expect(result).toContain('"0.75"');
      expect(result).toContain('"20"');
    });

    it("should separate rows with newline", () => {
      const headers = ["A", "B"];
      const rows = [
        ["1", "2"],
        ["3", "4"],
      ];
      const result = tableToCSV(headers, rows);
      const lines = result.split("\n");

      expect(lines).toHaveLength(3); // header + 2 data rows
    });

    it("should handle single row", () => {
      const headers = ["Name", "Age"];
      const rows = [["Alice", 30]];
      const result = tableToCSV(headers, rows);

      expect(result).toBe('"Name","Age"\n"Alice","30"');
    });

    it("should handle single column", () => {
      const headers = ["Name"];
      const rows = [["Alice"], ["Bob"], ["Charlie"]];
      const result = tableToCSV(headers, rows);

      expect(result).toContain('"Name"');
      expect(result).toContain('"Alice"');
      expect(result).toContain('"Bob"');
      expect(result).toContain('"Charlie"');
    });

    it("should preserve precise decimals in object cells for CSV", () => {
      const headers = ["Name", "Balance"];
      const rows = [
        ["Alice", { USD: "123.456789", EUR: "200" }],
        ["Bob", { GBP: "300.12", ETH: "0.004" }],
      ];
      const result = tableToCSV(headers, rows);

      expect(result).toContain("123.456789 USD");
      expect(result).toContain("200 EUR");
      expect(result).toContain("300.12 GBP");
      expect(result).toContain("0.004 ETH");
    });

    it("rounds unrealized_profit_pct in CSV while keeping units verbatim", () => {
      const headers = ["units", UNREALIZED_PROFIT_PCT_COLUMN];
      const rows = [
        ["0.004", "14.423220316680556164744067720"],
        [{ ETH: "0.004" }, "0"],
      ];
      const result = tableToCSV(headers, rows);

      expect(result).toContain('"0.004","14.42"');
      expect(result).toContain("0.004 ETH");
      expect(result).toContain('"0"');
      expect(result).not.toContain("14.423220316680556164744067720");
    });

    it("should handle mixed types in cells", () => {
      const headers = ["Col1", "Col2", "Col3"];
      const rows = [
        ["string", 123, true],
        [null, undefined, { key: "value" }],
      ];
      const result = tableToCSV(headers, rows);

      expect(result).toContain('"string"');
      expect(result).toContain('"123"');
      expect(result).toContain('"true"');
      expect(result).toContain('""'); // null
      expect(result).toContain('""'); // undefined
    });

    it("should wrap all cells in quotes", () => {
      const headers = ["A", "B"];
      const rows = [["1", "2"]];
      const result = tableToCSV(headers, rows);

      // Count quotes - should be 2 per cell (opening and closing)
      const quoteCount = (result.match(/"/g) || []).length;
      expect(quoteCount).toBeGreaterThan(0);
    });

    it("should handle special characters in cells", () => {
      const headers = ["Text"];
      const rows = [["Line1\nLine2"], ["Comma, value"], ["Tab\tvalue"]];
      const result = tableToCSV(headers, rows);

      expect(result).toContain("Line1");
      expect(result).toContain("Comma, value");
      expect(result).toContain("Tab");
    });

    it("should handle empty strings in cells", () => {
      const headers = ["A", "B"];
      const rows = [
        ["", "value"],
        ["value", ""],
      ];
      const result = tableToCSV(headers, rows);

      expect(result).toContain('""');
    });

    it("should handle very long strings in cells", () => {
      const longString = "a".repeat(1000);
      const headers = ["Text"];
      const rows = [[longString]];
      const result = tableToCSV(headers, rows);

      expect(result).toContain(longString);
    });
  });

  describe("isEmpty", () => {
    it("should return true for string '0'", () => {
      expect(isEmpty("0")).toBe(true);
    });

    it("should return true for empty string", () => {
      expect(isEmpty("")).toBe(true);
    });

    it("should return true for number 0", () => {
      expect(isEmpty(0)).toBe(true);
    });

    it("should return true for boolean false", () => {
      expect(isEmpty(false)).toBe(true);
    });

    it("should return true for empty object", () => {
      expect(isEmpty({})).toBe(true);
    });

    it("should return false for non-empty string", () => {
      expect(isEmpty("hello")).toBe(false);
      expect(isEmpty("1")).toBe(false);
    });

    it("should return false for non-zero number", () => {
      expect(isEmpty(1)).toBe(false);
      expect(isEmpty(-1)).toBe(false);
      expect(isEmpty(0.1)).toBe(false);
    });

    it("should return false for boolean true", () => {
      expect(isEmpty(true)).toBe(false);
    });

    it("should return false for non-empty object", () => {
      expect(isEmpty({ key: "value" })).toBe(false);
      expect(isEmpty({ a: 1 })).toBe(false);
    });

    it("should return false for arrays (even empty ones)", () => {
      expect(isEmpty([])).toBe(false);
      expect(isEmpty([1, 2, 3])).toBe(false);
    });

    it("should return true for null (carries no value)", () => {
      expect(isEmpty(null)).toBe(true);
    });

    it("should return true for undefined (carries no value)", () => {
      expect(isEmpty(undefined)).toBe(true);
    });
  });

  describe("defaultRowsFilter", () => {
    it("should filter out rows where all cells from index 1 are empty", () => {
      const rows = [
        ["Account", "0", ""],
        ["Assets", "100", "200"],
        ["Liabilities", "0", "0"],
      ];
      const result = defaultRowsFilter(rows);
      expect(result).toHaveLength(1);
      expect(result[0]).toEqual(["Assets", "100", "200"]);
    });

    it("should keep rows where at least one cell from index 1 is non-empty", () => {
      const rows = [
        ["Account", "100", "0"],
        ["Account2", "0", "50"],
      ];
      const result = defaultRowsFilter(rows);
      expect(result).toHaveLength(2);
    });

    it("should return empty array when all rows are empty", () => {
      const rows = [
        ["A", "0", ""],
        ["B", "", "0"],
      ];
      const result = defaultRowsFilter(rows);
      expect(result).toHaveLength(0);
    });

    it("should return all rows when none are empty", () => {
      const rows = [
        ["A", "100", "200"],
        ["B", "50", "75"],
      ];
      const result = defaultRowsFilter(rows);
      expect(result).toHaveLength(2);
    });

    it("should handle empty input array", () => {
      const result = defaultRowsFilter([]);
      expect(result).toHaveLength(0);
    });

    it("should handle rows with only the first column (no data columns)", () => {
      const rows = [["Account"], ["Assets"]];
      // slice(1) returns [], and [].every(...) is vacuously true, so rows are filtered out
      const result = defaultRowsFilter(rows);
      expect(result).toHaveLength(0);
    });
  });

  describe("unitsFirstRowsFilter", () => {
    it("drops sold currency groups that only retain a price", () => {
      const rows = [
        [{ ETH: "1" }, "100", "200", { USD: "100" }, { USD: "200" }, "10"],
        [{}, "", "2480.00", {}, {}, "0"],
        [{}, "", "520.00", {}, {}, "0"],
        [{ BTC: "0.015" }, "50", "60", { USD: "50" }, { USD: "60" }, "5"],
      ];
      const result = unitsFirstRowsFilter(rows);
      expect(result).toHaveLength(2);
      expect(result[0][0]).toEqual({ ETH: "1" });
      expect(result[1][0]).toEqual({ BTC: "0.015" });
    });

    it("keeps a real position with a missing or zero quote", () => {
      const rows = [
        [{ ETH: "0.004" }, "", null, { USD: "14" }, { USD: "12.80" }, "0"],
      ];
      expect(unitsFirstRowsFilter(rows)).toHaveLength(1);
    });

    it("keeps a zero-valued position whose units are nonzero (w4/1064)", () => {
      const rows = [
        [{ QAFREE: "10" }, "0", "0", {}, {}, "0"],
        [{ QA: "0" }, "100", "200", { USD: "100" }, { USD: "200" }, "10"],
      ];
      const result = unitsFirstRowsFilter(rows);
      expect(result).toHaveLength(1);
      expect(result[0][0]).toEqual({ QAFREE: "10" });
    });
  });

  describe("holdingsRowsFilter", () => {
    it("should filter out rows where the second cell is empty", () => {
      const rows = [
        ["Account", "0", "100"],
        ["Assets", "100", "200"],
      ];
      const result = holdingsRowsFilter(rows);
      expect(result).toHaveLength(1);
      expect(result[0]).toEqual(["Assets", "100", "200"]);
    });

    it("should filter out rows where all cells from index 1 are empty", () => {
      const rows = [
        ["Account", "100", "0"],
        ["Assets", "100", ""],
      ];
      const result = holdingsRowsFilter(rows);
      // first row: row[1]="100" (non-empty), but row.slice(1) = ["100", "0"] - "0" is empty but "100" is not
      // so not all are empty => keep
      // second row: row[1]="100" (non-empty), but row.slice(1) = ["100", ""] - "" is empty but "100" is not
      // so not all are empty => keep
      expect(result).toHaveLength(2);
    });

    it("should filter out rows where second cell is empty even if other cells have values", () => {
      const rows = [["Account", "", "200"]];
      const result = holdingsRowsFilter(rows);
      expect(result).toHaveLength(0);
    });

    it("should keep rows with non-empty second cell and mixed data", () => {
      const rows = [["Account", "100", "0", ""]];
      // row[1]="100" is non-empty; not all of slice(1) are empty ("100" is not empty)
      const result = holdingsRowsFilter(rows);
      expect(result).toHaveLength(1);
    });

    it("should filter out rows where second cell is '0'", () => {
      const rows = [
        ["Account", "0", "200"],
        ["Assets", "100", "200"],
      ];
      const result = holdingsRowsFilter(rows);
      expect(result).toHaveLength(1);
      expect(result[0]).toEqual(["Assets", "100", "200"]);
    });

    it("should handle empty input array", () => {
      const result = holdingsRowsFilter([]);
      expect(result).toHaveLength(0);
    });
  });
});

describe("average_cost precision (w0/009)", () => {
  it("bounds a repeating 28-digit quotient to 8 fraction digits", () => {
    expect(
      formatHoldingsCell("268.22352941176470588235294118", "average_cost"),
    ).toBe("268.22352941");
    expect(
      formatHoldingsCell("0.0243697569951832007360502246", "average_cost"),
    ).toBe("0.02436976");
    expect(
      formatHoldingsCell("1.0000567445942027158221224768", "average_cost"),
    ).toBe("1.00005674");
  });

  it("keeps an exact quotient and rounds half up exactly", () => {
    expect(formatHoldingsCell("122.20734375", "average_cost")).toBe(
      "122.20734375",
    );
    expect(formatHoldingsCell("0.999999995", "average_cost")).toBe("1");
    // A residue that rounds away is zero, never "-0".
    expect(roundDecimalString("-0.000000004", 8)).toBe("0");
  });

  it("keeps a nonzero average below eight places nonzero (w4/1007)", () => {
    // The actual producer's 3 USD over 2,000,000,000 QANANO.
    expect(formatHoldingsCell("0.00000000150", "average_cost")).toBe(
      "0.0000000015",
    );
    // A repeating tiny quotient keeps four significant digits, half up.
    expect(
      formatHoldingsCell("0.000000001333333333333333333333", "average_cost"),
    ).toBe("0.000000001333");
    expect(
      formatHoldingsCell("0.0000000016666666666666666666667", "average_cost"),
    ).toBe("0.000000001667");
    expect(formatHoldingsCell("-0.000000004", "average_cost")).toBe(
      "-0.000000004",
    );
    expect(
      tableToCSV(["average_cost"], [["0.00000000150"]]).split("\n")[1],
    ).toBe('"0.0000000015"');
  });

  it("keeps the eight-place threshold, genuine zero and ordinary crypto prices", () => {
    expect(formatHoldingsCell("0.00000001", "average_cost")).toBe("0.00000001");
    expect(formatHoldingsCell("0", "average_cost")).toBe("0");
    expect(formatHoldingsCell("0.000000000", "average_cost")).toBe("0");
    // Four significant digits already fit in eight places.
    expect(
      formatHoldingsCell("0.0000123456789012345678901234", "average_cost"),
    ).toBe("0.00001235");
    // Below 1e-5 eight places would show three; the floor shows four.
    expect(
      formatHoldingsCell("0.0000012345678901234567890123", "average_cost"),
    ).toBe("0.000001235");
  });

  it("leaves units, values and prices lossless", () => {
    expect(formatHoldingsCell("0.0225", "price")).toBe("0.0225");
    expect(formatHoldingsCell("0.123456789012345", "units")).toBe(
      "0.123456789012345",
    );
  });

  it("applies the same bound in the CSV export", () => {
    expect(
      tableToCSV(["average_cost"], [["268.22352941176470588235294118"]]),
    ).toContain('"268.22352941"');
  });
});
