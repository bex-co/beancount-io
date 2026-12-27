import { describe, it, expect, afterAll, beforeAll } from "vitest";
import {
  isValidDateFormat,
  parseDate,
  parseAmount,
  isValidRowFormat,
  detectHeaderRow,
  validateDescription,
  validatePayee,
  buildParsedRow,
} from "../csv-validator";

describe("csv-validator", () => {
  describe("isValidDateFormat", () => {
    it("should return true for valid YYYY-MM-DD format", () => {
      expect(isValidDateFormat("2024-01-15")).toBe(true);
    });

    it("should return true for another valid date", () => {
      expect(isValidDateFormat("2000-12-31")).toBe(true);
    });

    it("should return false for MM/DD/YYYY format", () => {
      expect(isValidDateFormat("01/15/2024")).toBe(false);
    });

    it("should return false for DD-MM-YYYY format", () => {
      expect(isValidDateFormat("15-01-2024")).toBe(false);
    });

    it("should return false for empty string", () => {
      expect(isValidDateFormat("")).toBe(false);
    });

    it("should return false for partial date", () => {
      expect(isValidDateFormat("2024-01")).toBe(false);
    });

    it("should return false for text string", () => {
      expect(isValidDateFormat("January 15, 2024")).toBe(false);
    });

    it("should return false for date with extra characters", () => {
      expect(isValidDateFormat(" 2024-01-15")).toBe(false);
    });
  });

  describe("parseDate", () => {
    it("should return valid: true and the canonical day for a correct date string", () => {
      const result = parseDate("2024-06-15");
      expect(result.valid).toBe(true);
      expect(result.isoDate).toBe("2024-06-15");
      expect(result.error).toBeUndefined();
    });

    it("should return valid: false for wrong format", () => {
      const result = parseDate("15/06/2024");
      expect(result.valid).toBe(false);
      expect(result.error).toBe("Invalid date format. Expected YYYY-MM-DD");
    });

    it("should return valid: false for empty string", () => {
      const result = parseDate("");
      expect(result.valid).toBe(false);
      expect(result.error).toBe("Invalid date format. Expected YYYY-MM-DD");
    });

    it("should return valid: true for a leap day in a leap year", () => {
      const result = parseDate("2024-02-29");
      expect(result.valid).toBe(true);
    });

    it("should reject Feb 29 outside a leap year (no silent roll to Mar 1)", () => {
      const result = parseDate("2023-02-29");
      expect(result.valid).toBe(false);
      expect(result.isoDate).toBeUndefined();
      expect(result.error).toBe("Invalid date value");
    });

    it("should accept Feb 29 in a century leap year and reject it in a non-leap century", () => {
      expect(parseDate("2000-02-29").valid).toBe(true);
      expect(parseDate("1900-02-29").valid).toBe(false);
    });

    it("should reject impossible calendar days like Apr 31", () => {
      const result = parseDate("2024-04-31");
      expect(result.valid).toBe(false);
      expect(result.isoDate).toBeUndefined();
      expect(result.error).toBe("Invalid date value");
    });

    it("tells a format mistake from a day the calendar lacks", () => {
      expect(parseDate("09/07/2026").reason).toBe("format");
      expect(parseDate("").reason).toBe("format");
      expect(parseDate("2026-02-30").reason).toBe("value");
      expect(parseDate("2026-13-01").reason).toBe("value");
      expect(parseDate("2026-02-28").reason).toBeUndefined();
    });

    it("should reject a zero month, a month past December, and day zero", () => {
      expect(parseDate("2024-00-10").error).toBe("Invalid date value");
      expect(parseDate("2024-13-10").error).toBe("Invalid date value");
      expect(parseDate("2024-01-00").error).toBe("Invalid date value");
    });

    it("should accept the last day of every month", () => {
      const lastDays = [
        "2024-01-31",
        "2024-02-29",
        "2024-03-31",
        "2024-04-30",
        "2024-05-31",
        "2024-06-30",
        "2024-07-31",
        "2024-08-31",
        "2024-09-30",
        "2024-10-31",
        "2024-11-30",
        "2024-12-31",
      ];
      for (const day of lastDays) {
        expect(parseDate(day).valid, day).toBe(true);
      }
    });
  });

  // Pacific/Apia jumped the dateline at the end of 2011: the civil day
  // 2011-12-30 never existed locally, and local midnight 1900-01-01 does not
  // exist either. A Date round-trip rejected those valid ledger dates.
  describe("parseDate in a zone with skipped civil days", () => {
    const originalTZ = process.env.TZ;

    beforeAll(() => {
      process.env.TZ = "Pacific/Apia";
    });

    afterAll(() => {
      process.env.TZ = originalTZ;
    });

    it("accepts a calendar day the browser zone skipped", () => {
      // Guard: the environment really does skip this local day.
      expect(new Date(2011, 11, 30).getDate()).not.toBe(30);

      const result = parseDate("2011-12-30");
      expect(result.valid).toBe(true);
      expect(result.isoDate).toBe("2011-12-30");
      expect(result.error).toBeUndefined();
    });

    it("still rejects impossible calendar days", () => {
      expect(parseDate("2011-02-30").valid).toBe(false);
      expect(parseDate("2011-12-32").valid).toBe(false);
    });

    it("builds an error-free row for a skipped civil day", () => {
      const row = buildParsedRow({
        date: "2011-12-30",
        payee: "QA Apia",
        description: "Dateline jump",
        amountInput: "-1.00",
      });
      expect(row.errors).toBeUndefined();
      expect(row.date).toBe("2011-12-30");
    });
  });

  describe("parseAmount", () => {
    it("should parse a positive number", () => {
      const result = parseAmount("123.45");
      expect(result.valid).toBe(true);
      expect(result.amount).toBe(123.45);
    });

    it("should parse a negative number", () => {
      const result = parseAmount("-50.00");
      expect(result.valid).toBe(true);
      expect(result.amount).toBe(-50);
    });

    it("should parse an integer string", () => {
      const result = parseAmount("42");
      expect(result.valid).toBe(true);
      expect(result.amount).toBe(42);
    });

    it("should return valid: false for empty string", () => {
      const result = parseAmount("");
      expect(result.valid).toBe(false);
      expect(result.error).toBe("Amount cannot be empty");
    });

    it("should return valid: false for whitespace-only string", () => {
      const result = parseAmount("   ");
      expect(result.valid).toBe(false);
      expect(result.error).toBe("Amount cannot be empty");
    });

    it("should return valid: false for non-numeric string", () => {
      const result = parseAmount("abc");
      expect(result.valid).toBe(false);
      expect(result.error).toBe("Amount must be a valid number");
    });

    it("should return valid: false for Infinity", () => {
      const result = parseAmount("Infinity");
      expect(result.valid).toBe(false);
      expect(result.error).toBe("Amount must be a valid number");
    });

    it("should trim whitespace before parsing", () => {
      const result = parseAmount("  99.9  ");
      expect(result.valid).toBe(true);
      expect(result.amount).toBe(99.9);
    });

    it("should parse zero", () => {
      const result = parseAmount("0");
      expect(result.valid).toBe(true);
      expect(result.amount).toBe(0);
    });

    it("reads well-formed thousands groups as the full amount, never a prefix", () => {
      expect(parseAmount("-1,234.56")).toEqual({
        valid: true,
        amount: -1234.56,
        decimal: "-1234.56",
      });
      expect(parseAmount("1,000")).toEqual({
        valid: true,
        amount: 1000,
        decimal: "1000",
      });
      expect(parseAmount("12,34,567.50")).toEqual({
        valid: true,
        amount: 1234567.5,
        decimal: "1234567.50",
      });
      // A comma that is not a group in a point-decimal column is refused
      // rather than deleted, which would multiply the amount.
      expect(parseAmount("0,5").valid).toBe(false);
      expect(parseAmount("1,23.45").valid).toBe(false);
    });

    it("accepts the bank spellings the CLI importer accepts (w0/007)", () => {
      // `decimal` is what an import writes: the cell's digits, normalized.
      for (const [token, amount, decimal, decimalComma] of [
        ["$1,000.00", 1000, "1000.00", false],
        ["$4.50", 4.5, "4.50", false],
        ["(12.00)", -12, "-12.00", false],
        ["4.50-", -4.5, "-4.50", false],
        ["$(1,234.56)", -1234.56, "-1234.56", false],
        ["\u221212.00", -12, "-12.00", false],
        ["€ 4,50", 4.5, "4.50", true],
        ["1.000,00", 1000, "1000.00", true],
        ["-4,50", -4.5, "-4.50", true],
        // Three digits after a point in a comma column are a group.
        ["-1.000", -1000, "-1000", true],
      ] as const) {
        expect(parseAmount(token, { decimalComma }), token).toEqual({
          valid: true,
          amount,
          decimal,
        });
      }
    });

    it("reads an ISO 4217 code on either side of the number, as the CLI importer does (w1/583)", () => {
      for (const [token, decimal, decimalComma] of [
        ["-1 234,56 PLN", "-1234.56", true],
        ["PLN -1 234,56", "-1234.56", true],
        ["PLN-1 234,56", "-1234.56", true],
        ["-1 234,56PLN", "-1234.56", true],
        ["(1 234,56) PLN", "-1234.56", true],
        ["PLN (1 234,56)", "-1234.56", true],
        ["1 234,56- PLN", "-1234.56", true],
        ["-$1,234.56 USD", "-1234.56", false],
        ["USD 5,000.00", "5000.00", false],
      ] as const) {
        expect(parseAmount(token, { decimalComma }), token).toMatchObject({
          valid: true,
          decimal,
        });
      }
      // Any other word stays: a local symbol, a lowercase or longer code.
      for (const token of [
        "-12,50 zł",
        "-12,50 kr",
        "-12,50 Kč",
        "-12,50 pln",
        "-12,50 PLNX",
        "-12,50 abc",
      ]) {
        expect(parseAmount(token, { decimalComma: true }), token).toEqual({
          valid: false,
          error: "Amount must be a valid number",
          reason: "invalid",
        });
      }
    });

    it("refuses point decimals in a comma column, as the CLI importer does (w0/007)", () => {
      // The column's comma is the decimal mark, so a dot can only be EU
      // grouping: `1.25` has no grouping reading and the CLI refuses it
      // rather than guessing. Each token below is refused by
      // `bea_engine.csv_mapper._parse_amount_cell` with decimal_comma=True.
      for (const token of [
        "1.25",
        "100.00",
        "12.",
        ".5",
        "1.2500",
        "-0.0",
        "0.00",
        "00.50",
      ]) {
        const result = parseAmount(token, { decimalComma: true });
        expect(result.valid, token).toBe(false);
        expect(result.reason, token).toBe("invalid");
      }
      // The column's own spellings keep working.
      expect(parseAmount("1.000,00", { decimalComma: true })).toMatchObject({
        valid: true,
        decimal: "1000.00",
      });
      expect(parseAmount("-1.000", { decimalComma: true })).toMatchObject({
        valid: true,
        decimal: "-1000",
      });
    });

    it("refuses an amount marked negative twice", () => {
      for (const token of ["(-5.00)", "-5.00-", "(5.00-)"]) {
        expect(parseAmount(token).valid, token).toBe(false);
      }
    });

    it("rejects trailing junk instead of accepting a numeric prefix", () => {
      expect(parseAmount("12oops").valid).toBe(false);
      expect(parseAmount("12.5usd").valid).toBe(false);
    });

    it("accepts fractional forms", () => {
      expect(parseAmount(".5")).toEqual({
        valid: true,
        amount: 0.5,
        decimal: "0.5",
      });
    });

    it("refuses exponent spellings, as bea import --csv does", () => {
      for (const token of [
        "1e3",
        "+2.5e1",
        "1e-8",
        ".5e2",
        "1.5E2",
        "1e-324",
      ]) {
        expect(parseAmount(token).valid, token).toBe(false);
        expect(parseAmount(token).reason, token).toBe("invalid");
        expect(parseAmount(token, { decimalComma: true }).valid, token).toBe(
          false,
        );
      }
    });

    it("rejects tokens whose Number conversion changes the exact decimal value", () => {
      for (const token of ["0.123456789012345678", "9007199254740993"]) {
        const result = parseAmount(token);
        expect(result.valid, token).toBe(false);
        expect(result.reason, token).toBe("unsupported-precision");
        expect(result.error, token).toBe("Amount has unsupported precision");
      }
    });

    it("keeps equivalent spellings and ordinary fractions valid", () => {
      for (const [token, amount] of [
        ["1.25", 1.25],
        ["0", 0],
        ["1.2500", 1.25],
        ["-0.0", -0],
        ["0.004", 0.004],
        ["0.00000001", 1e-8],
        ["0.1", 0.1],
      ] as const) {
        const result = parseAmount(token);
        expect(result.valid, token).toBe(true);
        expect(result.amount, token).toBe(amount);
        expect(result.reason, token).toBeUndefined();
      }
    });

    it("still rejects malformed grouping, junk, and overflow", () => {
      expect(parseAmount("-1,23,4.56").reason).toBe("invalid");
      expect(parseAmount("12oops").reason).toBe("invalid");
      expect(parseAmount("1e309").reason).toBe("invalid");
    });
  });

  describe("buildParsedRow", () => {
    it("keeps invalid amount tokens editable without clearing other errors", () => {
      const row = buildParsedRow({
        date: "2025-02-29",
        payee: "QA",
        description: "Broken",
        amountInput: "abc",
      });
      expect(row.amountInput).toBe("abc");
      expect(row.errors).toEqual(
        expect.arrayContaining([
          "Invalid date value",
          "Amount must be a valid number",
        ]),
      );
    });

    it("accepts a repaired valid row without inventing values", () => {
      const row = buildParsedRow({
        date: "2025-02-28",
        payee: "QA",
        description: "Fixed",
        amountInput: "-3.75",
      });
      expect(row.errors).toBeUndefined();
      expect(row.amount).toBe(-3.75);
      expect(row.amountInput).toBe("-3.75");
    });

    it("keeps unsupported-precision tokens editable with a structured reason", () => {
      const row = buildParsedRow({
        date: "2026-09-01",
        payee: "QA Fraction",
        description: "Precision boundary",
        amountInput: "0.123456789012345678",
      });
      expect(row.amountInput).toBe("0.123456789012345678");
      expect(row.amountFailureReason).toBe("unsupported-precision");
      expect(row.errors).toEqual(["Amount has unsupported precision"]);
    });

    it("refuses any amount in a mixed-decimal column and keeps the mark", () => {
      const row = buildParsedRow(
        {
          date: "2026-09-01",
          payee: "QA Mixed",
          description: "Mixed column",
          amountInput: "1,234.56",
        },
        { decimalMixed: true },
      );
      expect(row.amount).toBe(0);
      expect(row.amountFailureReason).toBe("invalid");
      expect(row.decimalMixed).toBe(true);
      expect(row.errors?.join(" ")).toMatch(/mixes point decimals/);
    });
  });

  describe("isValidRowFormat", () => {
    it("should return true for an array of exactly 4 columns", () => {
      expect(
        isValidRowFormat(["2024-01-01", "Payee", "Description", "10.0"]),
      ).toBe(true);
    });

    it("should return false for fewer than 4 columns", () => {
      expect(isValidRowFormat(["2024-01-01", "Payee", "Description"])).toBe(
        false,
      );
    });

    it("should return false for more than 4 columns", () => {
      expect(isValidRowFormat(["a", "b", "c", "d", "e"])).toBe(false);
    });

    it("should return false for empty array", () => {
      expect(isValidRowFormat([])).toBe(false);
    });
  });

  describe("detectHeaderRow", () => {
    it("should detect the canonical header and report its order as supported", () => {
      const detection = detectHeaderRow([
        "Date",
        "Payee",
        "Description",
        "Amount",
      ]);
      expect(detection.isHeader).toBe(true);
      expect(detection.supported).toBe(true);
      expect(detection.fields).toEqual([
        "date",
        "payee",
        "description",
        "amount",
      ]);
    });

    it("should report the recognized order for a reordered header", () => {
      const detection = detectHeaderRow([
        "Date",
        "Payee",
        "Amount",
        "Description",
      ]);
      expect(detection.isHeader).toBe(true);
      expect(detection.supported).toBe(true);
      expect(detection.fields).toEqual([
        "date",
        "payee",
        "amount",
        "description",
      ]);
    });

    it("should treat narration as the description column", () => {
      const detection = detectHeaderRow([
        "Amount",
        "Narration",
        "Payee",
        "Date",
      ]);
      expect(detection.supported).toBe(true);
      expect(detection.fields).toEqual([
        "amount",
        "description",
        "payee",
        "date",
      ]);
    });

    it("supports a header with no payee column (w0/m11)", () => {
      const detection = detectHeaderRow(["date", "description", "amount"]);
      expect(detection.isHeader).toBe(true);
      expect(detection.supported).toBe(true);
      expect(detection.fields).toEqual(["date", "description", "amount"]);
    });

    it("should detect header row with 'date' and 'narration'", () => {
      expect(detectHeaderRow(["date", "narration", "amount"]).isHeader).toBe(
        true,
      );
    });

    it("should be case-insensitive and tolerate padding", () => {
      const detection = detectHeaderRow([
        " DATE ",
        "PAYEE",
        "Description",
        "amount",
      ]);
      expect(detection.isHeader).toBe(true);
      expect(detection.supported).toBe(true);
    });

    it("should infer a single unknown column when exactly one field is unfilled", () => {
      const detection = detectHeaderRow(["Date", "Payee", "Memo", "Amount"]);
      expect(detection.supported).toBe(true);
      expect(detection.fields).toEqual([
        "date",
        "payee",
        "description",
        "amount",
      ]);
    });

    it("should not infer when two columns are unknown", () => {
      const detection = detectHeaderRow(["Date", "Who", "What", "Amount"]);
      expect(detection.isHeader).toBe(true);
      expect(detection.supported).toBe(false);
    });

    it("should never infer an unknown column as the amount or the date", () => {
      // `Total` is no longer unknown: Up's amount (w1/617).
      expect(
        detectHeaderRow(["Date", "Payee", "Description", "Sum"]).supported,
      ).toBe(false);
      expect(
        detectHeaderRow(["Booked", "Payee", "Description", "Amount"]).supported,
      ).toBe(false);
    });

    it("takes a card export's Trans. Date over its Post Date (w1/542)", () => {
      // Discover's layout: without the short spelling, Post Date is the only
      // date column and a 01/31 purchase books on the day it posted.
      for (const date of ["Trans. Date", "Trans Date", "Txn Date"]) {
        const detection = detectHeaderRow([
          date,
          "Post Date",
          "Description",
          "Amount",
        ]);
        expect(detection.supported, date).toBe(true);
        expect(detection.fields, date).toEqual([
          "date",
          null,
          "description",
          "amount",
        ]);
      }
    });

    it("should not mark a duplicated column as supported", () => {
      const detection = detectHeaderRow([
        "Date",
        "Description",
        "Narration",
        "Amount",
      ]);
      expect(detection.isHeader).toBe(true);
      expect(detection.supported).toBe(false);
    });

    it("supports an extra column such as Balance, leaving it unmapped (w5/1446)", () => {
      const detection = detectHeaderRow([
        "Date",
        "Payee",
        "Description",
        "Amount",
        "Balance",
      ]);
      expect(detection.isHeader).toBe(true);
      expect(detection.supported).toBe(true);
      expect(detection.fields).toEqual([
        "date",
        "payee",
        "description",
        "amount",
        null,
      ]);
    });

    it("supports the blank column a trailing delimiter adds (w5/1446)", () => {
      const detection = detectHeaderRow([
        "Date",
        "Payee",
        "Description",
        "Amount",
        "",
      ]);
      expect(detection.supported).toBe(true);
      expect(detection.fields.at(-1)).toBeNull();
    });

    it("never infers a currency or amount column as the missing text field", () => {
      expect(
        detectHeaderRow(["Date", "Payee", "Currency", "Amount"]).supported,
      ).toBe(false);
      // Payee is optional: the Debit column stays unmapped, for
      // `findPostingColumn` to refuse by name.
      expect(
        detectHeaderRow(["Date", "Debit", "Description", "Amount"]).fields[1],
      ).toBeNull();
    });

    // The account search reads ø as o; a header must not, or a value date
    // would fill the amount (`valor`). `bea import` keeps the stroke too.
    it("does not read a Danish value date (Valør) as the amount", () => {
      expect(
        detectHeaderRow(["Date", "Valør", "Description", "Amount"]).fields,
      ).toEqual(["date", null, "description", "amount"]);
      const alone = (amount: string) =>
        detectHeaderRow(["Date", "Description", amount]).supported;
      expect(alone("Valør")).toBe(false);
      expect(alone("Valor")).toBe(true);
    });

    it("keeps a headerless first row dated in a bank spelling as data (w5/1481)", () => {
      for (const date of [
        "08/25/2026",
        "25.08.2026",
        "2026-8-3",
        "25 Aug 2026",
      ]) {
        expect(
          detectHeaderRow([date, "Date Shop", "Amount due", "-4.50"]).isHeader,
          date,
        ).toBe(false);
      }
    });

    it("should return isHeader false for a data row", () => {
      expect(
        detectHeaderRow(["2024-01-15", "Coffee Shop", "Morning coffee", "5.00"])
          .isHeader,
      ).toBe(false);
    });

    it("should return isHeader false when only 'date' is present without a companion", () => {
      expect(detectHeaderRow(["date", "time", "location"]).isHeader).toBe(
        false,
      );
    });

    it("should return isHeader false when header tokens appear inside data fields", () => {
      expect(
        detectHeaderRow([
          "2025-12-01",
          "QA Date Shop",
          "Prepaid amount",
          "-4.50",
        ]).isHeader,
      ).toBe(false);
    });

    it("should return isHeader false for an empty record", () => {
      expect(detectHeaderRow([]).isHeader).toBe(false);
    });
  });

  describe("validateDescription", () => {
    it("should return valid: true for a normal description", () => {
      const result = validateDescription("Morning coffee");
      expect(result.valid).toBe(true);
      expect(result.error).toBeUndefined();
    });

    it("should return valid: false for empty string", () => {
      const result = validateDescription("");
      expect(result.valid).toBe(false);
      expect(result.error).toBe("Description cannot be empty");
    });

    it("should return valid: false for whitespace-only string", () => {
      const result = validateDescription("   ");
      expect(result.valid).toBe(false);
      expect(result.error).toBe("Description cannot be empty");
    });

    it("should return valid: true for single-character description", () => {
      const result = validateDescription("X");
      expect(result.valid).toBe(true);
    });
  });

  describe("validatePayee", () => {
    it("should return valid: true for a normal payee name", () => {
      const result = validatePayee("Starbucks");
      expect(result.valid).toBe(true);
      expect(result.error).toBeUndefined();
    });

    it("should return valid: false for empty string", () => {
      const result = validatePayee("");
      expect(result.valid).toBe(false);
      expect(result.error).toBe("Payee cannot be empty");
    });

    it("should return valid: false for whitespace-only string", () => {
      const result = validatePayee("   ");
      expect(result.valid).toBe(false);
      expect(result.error).toBe("Payee cannot be empty");
    });

    it("should return valid: true for payee with special characters", () => {
      const result = validatePayee("AT&T Inc.");
      expect(result.valid).toBe(true);
    });
  });
});
