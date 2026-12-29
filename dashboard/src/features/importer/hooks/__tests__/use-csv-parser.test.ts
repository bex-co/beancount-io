import { describe, it, expect } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useCSVParser } from "../use-csv-parser";
import { buildParsedRow, parseAmount } from "../../utils/csv-validator";

describe("useCSVParser", () => {
  describe("parseCSV – basic behaviour", () => {
    it("should return empty result for an empty string", () => {
      const { result } = renderHook(() => useCSVParser());
      const parsed = result.current.parseCSV("");
      expect(parsed.rows).toHaveLength(0);
      expect(parsed.validCount).toBe(0);
      expect(parsed.errorCount).toBe(0);
      expect(parsed.hasErrors).toBe(false);
    });

    it("should return empty result for whitespace-only content", () => {
      const { result } = renderHook(() => useCSVParser());
      const parsed = result.current.parseCSV("   \n   \n  ");
      expect(parsed.rows).toHaveLength(0);
    });

    it("should parse a single valid row without a header", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = "2024-01-15,Starbucks,Morning coffee,5.50";
      const parsed = result.current.parseCSV(csv);

      expect(parsed.rows).toHaveLength(1);
      expect(parsed.validCount).toBe(1);
      expect(parsed.errorCount).toBe(0);
      expect(parsed.hasErrors).toBe(false);

      const row = parsed.rows[0];
      expect(row.date).toBe("2024-01-15");
      expect(row.payee).toBe("Starbucks");
      expect(row.description).toBe("Morning coffee");
      expect(row.amount).toBe(5.5);
      expect(row.errors).toBeUndefined();
    });

    it("should skip a header row and parse the data rows", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = [
        "Date,Payee,Description,Amount",
        "2024-01-15,Starbucks,Morning coffee,5.50",
        "2024-01-16,Amazon,Books,15.00",
      ].join("\n");

      const parsed = result.current.parseCSV(csv);

      expect(parsed.rows).toHaveLength(2);
      expect(parsed.validCount).toBe(2);
      expect(parsed.errorCount).toBe(0);
    });

    it("keeps a headerless first row whose payee/description contain header words", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = [
        "2025-12-01,QA Date Shop,Prepaid amount,-4.50",
        "2025-12-02,QA Grocery,Regular purchase,-45.67",
      ].join("\n");

      const parsed = result.current.parseCSV(csv);

      expect(parsed.validCount).toBe(2);
      expect(parsed.errorCount).toBe(0);
      expect(parsed.rows).toHaveLength(2);
      expect(parsed.rows.map((row) => row.payee)).toEqual([
        "QA Date Shop",
        "QA Grocery",
      ]);
      expect(parsed.rows.map((row) => row.amount)).toEqual([-4.5, -45.67]);
    });

    it("keeps both rows when the same file has an explicit header", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = [
        "Date,Payee,Description,Amount",
        "2025-12-01,QA Date Shop,Prepaid amount,-4.50",
        "2025-12-02,QA Grocery,Regular purchase,-45.67",
      ].join("\n");

      const parsed = result.current.parseCSV(csv);

      expect(parsed.validCount).toBe(2);
      expect(parsed.rows.map((row) => row.date)).toEqual([
        "2025-12-01",
        "2025-12-02",
      ]);
    });

    it("surfaces a malformed first data row instead of discarding it as a header", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = [
        "not-a-date,QA Broken,Missing amount fields",
        "2025-12-02,QA Grocery,Regular purchase,-45.67",
      ].join("\n");

      const parsed = result.current.parseCSV(csv);

      expect(parsed.rows).toHaveLength(2);
      expect(parsed.errorCount).toBeGreaterThan(0);
      expect(parsed.rows[0].errors?.length).toBeGreaterThan(0);
      expect(parsed.rows[1].payee).toBe("QA Grocery");
    });

    it("maps values by header name when the columns are reordered", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = [
        "Date,Payee,Amount,Description",
        "2025-12-01,QA Coffee,-4.50,Morning coffee",
        "2025-12-02,QA Grocery,-45.67,Weekly shop",
      ].join("\n");

      const parsed = result.current.parseCSV(csv);

      expect(parsed.rows).toHaveLength(2);
      expect(parsed.errorCount).toBe(0);
      expect(parsed.rows[0]).toMatchObject({
        date: "2025-12-01",
        payee: "QA Coffee",
        description: "Morning coffee",
        amountInput: "-4.50",
        amount: -4.5,
      });
      expect(parsed.rows[1].description).toBe("Weekly shop");
      expect(parsed.rows[1].amount).toBe(-45.67);
      // The bug: the description column was reported as the amount.
      expect(parsed.rows.map((row) => row.amount)).not.toContain(0);
      expect(parsed.rows.map((row) => row.amountInput)).not.toContain(
        "Morning coffee",
      );
      expect(parsed.rows.map((row) => row.description)).not.toContain("-4.50");
    });

    it("maps a fully shuffled header, including narration as description", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = [
        "Amount,Narration,Payee,Date",
        "-4.50,Morning coffee,QA Coffee,2025-12-01",
      ].join("\n");

      const parsed = result.current.parseCSV(csv);

      expect(parsed.validCount).toBe(1);
      expect(parsed.rows[0]).toMatchObject({
        date: "2025-12-01",
        payee: "QA Coffee",
        description: "Morning coffee",
        amount: -4.5,
      });
    });

    it("keeps a single unknown column working, in whatever position it sits", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = [
        "Date,Payee,Memo,Amount",
        "2025-12-01,QA Coffee,Morning coffee,-4.50",
        "2025-12-02,QA Grocery,Weekly shop,-45.67",
      ].join("\n");

      const parsed = result.current.parseCSV(csv);

      expect(parsed.validCount).toBe(2);
      expect(parsed.rows[0].description).toBe("Morning coffee");
      expect(parsed.rows[0].amount).toBe(-4.5);

      const reordered = result.current.parseCSV(
        [
          "Date,Memo,Payee,Amount",
          "2025-12-01,Morning coffee,QA Coffee,-4.50",
        ].join("\n"),
      );
      expect(reordered.validCount).toBe(1);
      expect(reordered.rows[0]).toMatchObject({
        payee: "QA Coffee",
        description: "Morning coffee",
        amount: -4.5,
      });
    });

    it("rejects a recognized-but-unmappable header instead of guessing positions", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = [
        "Date,Who,What,Amount",
        "2025-12-01,QA Coffee,Morning coffee,-4.50",
      ].join("\n");

      const parsed = result.current.parseCSV(csv);

      expect(parsed.validCount).toBe(0);
      expect(parsed.errorCount).toBe(1);
      expect(parsed.rows).toHaveLength(1);
      expect(parsed.rows[0].errors![0]).toMatch(/Unsupported CSV columns/);
    });

    it("never guesses which unknown column holds the amount", () => {
      const { result } = renderHook(() => useCSVParser());
      const parsed = result.current.parseCSV(
        [
          "Date,Payee,Description,Sum",
          "2025-12-01,QA Coffee,Morning coffee,-4.50",
        ].join("\n"),
      );

      expect(parsed.validCount).toBe(0);
      expect(parsed.rows[0].errors![0]).toMatch(/Unsupported CSV columns/);
    });

    it("reads the four columns by name beside an extra Balance column (w5/1446)", () => {
      const { result } = renderHook(() => useCSVParser());
      const parsed = result.current.parseCSV(
        [
          "Date,Payee,Description,Amount,Balance",
          "2025-12-01,QA Coffee,Morning coffee,-4.50,100.00",
        ].join("\n"),
      );

      expect(parsed.validCount).toBe(1);
      expect(parsed.rows[0].amountInput).toBe("-4.50");
      expect(parsed.blockLlmFallback).toBe("recognized-layout");
    });

    it("should parse multiple valid rows correctly", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = [
        "2024-01-01,Shop A,Item A,10.00",
        "2024-01-02,Shop B,Item B,-5.00",
        "2024-01-03,Shop C,Item C,0",
      ].join("\n");

      const parsed = result.current.parseCSV(csv);

      expect(parsed.rows).toHaveLength(3);
      expect(parsed.rows[0].amount).toBe(10);
      expect(parsed.rows[1].amount).toBe(-5);
      expect(parsed.rows[2].amount).toBe(0);
    });

    it("should handle Windows-style CRLF line endings", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv =
        "2024-01-15,Starbucks,Morning coffee,5.50\r\n2024-01-16,Amazon,Books,15.00\r\n";

      const parsed = result.current.parseCSV(csv);

      expect(parsed.rows).toHaveLength(2);
      expect(parsed.validCount).toBe(2);
      expect(parsed.rows[0].payee).toBe("Starbucks");
      expect(parsed.rows[1].payee).toBe("Amazon");
    });
  });

  describe("parseCSV – quoted fields (bug fix: commas inside quotes)", () => {
    it("should correctly parse a payee that contains a comma in quotes", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = '2024-01-15,"Amazon, Inc.",Book purchase,15.00';

      const parsed = result.current.parseCSV(csv);

      expect(parsed.rows).toHaveLength(1);
      expect(parsed.validCount).toBe(1);
      expect(parsed.rows[0].payee).toBe("Amazon, Inc.");
      expect(parsed.rows[0].amount).toBe(15);
      expect(parsed.rows[0].errors).toBeUndefined();
    });

    it("should correctly parse a description that contains a comma in quotes", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = '2024-03-10,Walmart,"Groceries, fruit, and bread",42.50';

      const parsed = result.current.parseCSV(csv);

      expect(parsed.rows).toHaveLength(1);
      expect(parsed.validCount).toBe(1);
      expect(parsed.rows[0].description).toBe("Groceries, fruit, and bread");
    });

    it("should handle multiple quoted fields with commas in a single row", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = '2024-06-01,"Doe, Jane","Salary, June 2024",3000.00';

      const parsed = result.current.parseCSV(csv);

      expect(parsed.rows).toHaveLength(1);
      expect(parsed.rows[0].payee).toBe("Doe, Jane");
      expect(parsed.rows[0].description).toBe("Salary, June 2024");
      expect(parsed.rows[0].amount).toBe(3000);
    });

    it("should handle escaped double-quotes inside a quoted field", () => {
      const { result } = renderHook(() => useCSVParser());
      // RFC 4180: "" inside a quoted field represents a literal "
      const csv = '2024-01-20,"He said ""hello""",Test,9.99';

      const parsed = result.current.parseCSV(csv);

      expect(parsed.rows).toHaveLength(1);
      expect(parsed.rows[0].payee).toBe('He said "hello"');
    });

    it("should parse a mix of quoted and unquoted fields correctly", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = [
        "Date,Payee,Description,Amount",
        '2024-01-15,"Amazon, Inc.",Book purchase,15.00',
        "2024-01-16,Starbucks,Coffee,5.50",
        '2024-01-17,"Whole Foods, Market",Groceries,78.32',
      ].join("\n");

      const parsed = result.current.parseCSV(csv);

      expect(parsed.rows).toHaveLength(3);
      expect(parsed.validCount).toBe(3);
      expect(parsed.rows[0].payee).toBe("Amazon, Inc.");
      expect(parsed.rows[1].payee).toBe("Starbucks");
      expect(parsed.rows[2].payee).toBe("Whole Foods, Market");
    });
  });

  describe("parseCSV – validation errors", () => {
    it("should report an error for a row with fewer than 4 columns", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = "2024-01-15,Starbucks,Coffee";

      const parsed = result.current.parseCSV(csv);

      expect(parsed.rows).toHaveLength(1);
      expect(parsed.errorCount).toBe(1);
      expect(parsed.hasErrors).toBe(true);
      expect(parsed.rows[0].errors).toBeDefined();
      expect(parsed.rows[0].errors![0]).toMatch(/Expected 4 columns/);
    });

    it("should report an error for a row with more than 4 columns (unquoted extra comma)", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = "2024-01-15,a,b,c,extra";

      const parsed = result.current.parseCSV(csv);

      expect(parsed.errorCount).toBe(1);
      expect(parsed.rows[0].errors![0]).toMatch(/Expected 4 columns/);
    });

    it("should report a date error for an invalid date format", () => {
      const { result } = renderHook(() => useCSVParser());
      // No bank spelling Smart Import reads (w5/1481) writes a date so.
      const csv = "2024.01.15,Starbucks,Coffee,5.50";

      const parsed = result.current.parseCSV(csv);

      expect(parsed.errorCount).toBe(1);
      const errors = parsed.rows[0].errors!;
      expect(errors.some((e) => e.includes("date"))).toBe(true);
    });

    it("should report an error for an empty payee", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = "2024-01-15,,Coffee,5.50";

      const parsed = result.current.parseCSV(csv);

      expect(parsed.errorCount).toBe(1);
      const errors = parsed.rows[0].errors!;
      expect(errors.some((e) => e.toLowerCase().includes("payee"))).toBe(true);
    });

    it("should report an error for an empty description", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = "2024-01-15,Starbucks,,5.50";

      const parsed = result.current.parseCSV(csv);

      expect(parsed.errorCount).toBe(1);
      const errors = parsed.rows[0].errors!;
      expect(errors.some((e) => e.toLowerCase().includes("description"))).toBe(
        true,
      );
    });

    it("should report an error for a non-numeric amount", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = "2024-01-15,Starbucks,Coffee,notanumber";

      const parsed = result.current.parseCSV(csv);

      expect(parsed.errorCount).toBe(1);
      const errors = parsed.rows[0].errors!;
      expect(errors.some((e) => e.toLowerCase().includes("amount"))).toBe(true);
    });

    it("should accumulate multiple errors on the same row", () => {
      const { result } = renderHook(() => useCSVParser());
      // Bad date + bad amount
      const csv = "baddate,,Coffee,xyz";

      const parsed = result.current.parseCSV(csv);

      expect(parsed.errorCount).toBe(1);
      const errors = parsed.rows[0].errors!;
      expect(errors.length).toBeGreaterThanOrEqual(2);
    });

    it("should correctly count valid vs error rows in a mixed file", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = [
        "2024-01-01,Shop A,Item A,10.00", // valid
        "baddate,Shop B,Item B,20.00", // error: bad date
        "2024-01-03,Shop C,Item C,30.00", // valid
      ].join("\n");

      const parsed = result.current.parseCSV(csv);

      expect(parsed.rows).toHaveLength(3);
      expect(parsed.validCount).toBe(2);
      expect(parsed.errorCount).toBe(1);
      expect(parsed.hasErrors).toBe(true);
    });

    it("preserves invalid amount tokens, rejects junk, and reads grouped amounts whole", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = [
        "Date,Payee,Description,Amount",
        "2025-12-01,QA Control,Valid record,-1.25",
        "2025-02-29,QA Invalid Date,Date repair control,-2.50",
        "2025-12-03,QA Invalid Amount,Amount repair control,abc",
        '2025-12-04,Grouped,Grouped token,"-1,234.56"',
        "2025-12-05,Suffix,Trailing junk,12oops",
      ].join("\n");

      const parsed = result.current.parseCSV(csv);
      expect(parsed.validCount).toBe(2);
      expect(parsed.errorCount).toBe(3);
      expect(parsed.rows[2].amountInput).toBe("abc");
      expect(parsed.rows[3].amountInput).toBe("-1,234.56");
      expect(parsed.rows[3].amount).toBe(-1234.56);
      expect(parsed.rows[4].amountInput).toBe("12oops");
    });

    it("imports a US bank export as written (w0/007)", () => {
      const { result } = renderHook(() => useCSVParser());
      const parsed = result.current.parseCSV(
        [
          "Date,Payee,Description,Amount",
          '2026-09-01,"Acme, Inc.","Salary",2500.00',
          '2026-09-03,Store,"Big purchase","-1,234.56"',
          "2026-09-04,Refund,Return,(12.00)",
          "2026-09-05,Cafe,Coffee,$4.50",
          "2026-09-06,Fee,Bank fee,4.50-",
        ].join("\n"),
      );
      expect(parsed.errorCount).toBe(0);
      expect(parsed.rows.map((row) => row.amount)).toEqual([
        2500, -1234.56, -12, 4.5, -4.5,
      ]);
    });

    it("resolves comma decimals from the whole column", () => {
      const { result } = renderHook(() => useCSVParser());
      const parsed = result.current.parseCSV(
        [
          "Date,Payee,Description,Amount",
          '2026-09-01,Arbeitgeber,Gehalt,"1.000,00"',
          '2026-09-02,Cafe,Kaffee,"-4,50"',
          // `1,234` alone would be a thousands group; in this column it is
          // a comma decimal, so it must not be multiplied by a thousand.
          '2026-09-03,Laden,Einkauf,"-1,234"',
        ].join("\n"),
      );
      expect(parsed.errorCount).toBe(0);
      expect(parsed.rows.map((row) => row.amount)).toEqual([
        1000, -4.5, -1.234,
      ]);
      expect(parsed.rows.every((row) => row.decimalComma)).toBe(true);
    });

    it("refuses a column that mixes point and comma decimals", () => {
      const { result } = renderHook(() => useCSVParser());
      const parsed = result.current.parseCSV(
        [
          "Date,Payee,Description,Amount",
          '2026-09-01,US,Point,"1,234.56"',
          '2026-09-02,EU,Comma,"1.234,56"',
        ].join("\n"),
      );
      expect(parsed.validCount).toBe(0);
      expect(parsed.rows[0].errors?.join(" ")).toMatch(/mixes point decimals/);
    });

    it("keeps all field errors when only payee is rebuilt", () => {
      const { result } = renderHook(() => useCSVParser());
      const parsed = result.current.parseCSV(
        [
          "Date,Payee,Description,Amount",
          "2025-02-29,QA Invalid Date,Date repair control,-2.50",
        ].join("\n"),
      );
      const rebuilt = buildParsedRow({
        date: parsed.rows[0].date,
        payee: "QA Renamed Date",
        description: parsed.rows[0].description,
        amountInput: parsed.rows[0].amountInput,
      });
      expect(rebuilt.errors?.some((e) => e.includes("date"))).toBe(true);
      expect(rebuilt.payee).toBe("QA Renamed Date");
    });
  });

  describe("parseCSV – field delimiters (w3-routine/643)", () => {
    it("reads a semicolon EU bank export with comma decimals", () => {
      const { result } = renderHook(() => useCSVParser());
      const parsed = result.current.parseCSV(
        [
          "Date;Payee;Description;Amount",
          "2026-09-03;Cafe;Comma decimal;-4,50",
          "2026-09-04;Shop;Thousand;-1.000",
        ].join("\n"),
      );
      expect(parsed.errorCount).toBe(0);
      expect(parsed.rows.map((row) => row.payee)).toEqual(["Cafe", "Shop"]);
      expect(parsed.rows.map((row) => row.amount)).toEqual([-4.5, -1000]);
    });

    it("reads a headerless semicolon file by its four columns", () => {
      const { result } = renderHook(() => useCSVParser());
      const parsed = result.current.parseCSV(
        "2026-09-03;Cafe;Kaffee;-4,50\n2026-09-04;Laden;Einkauf;-12,00",
      );
      expect(parsed.validCount).toBe(2);
      expect(parsed.rows.map((row) => row.amount)).toEqual([-4.5, -12]);
    });

    it("keeps quoted semicolons and quotes inside a semicolon file", () => {
      const { result } = renderHook(() => useCSVParser());
      const parsed = result.current.parseCSV(
        [
          "Date;Payee;Description;Amount",
          '2026-09-03;"Cafe; Bar";"Said ""hi""";"-4,50"',
        ].join("\n"),
      );
      expect(parsed.validCount).toBe(1);
      expect(parsed.rows[0].payee).toBe("Cafe; Bar");
      expect(parsed.rows[0].description).toBe('Said "hi"');
      expect(parsed.rows[0].amount).toBe(-4.5);
    });

    it("reads a tab-delimited export", () => {
      const { result } = renderHook(() => useCSVParser());
      const parsed = result.current.parseCSV(
        [
          "Date\tPayee\tDescription\tAmount",
          '2026-09-03\t"Cafe, Bar"\tCoffee\t-4.50',
        ].join("\n"),
      );
      expect(parsed.validCount).toBe(1);
      expect(parsed.rows[0].payee).toBe("Cafe, Bar");
      expect(parsed.rows[0].amount).toBe(-4.5);
    });

    it("keeps a comma file comma-delimited when a field holds semicolons", () => {
      const { result } = renderHook(() => useCSVParser());
      const parsed = result.current.parseCSV(
        "2026-09-03,Cafe,a;b;c,5.50\n2026-09-04,Shop,d;e,-1.25",
      );
      expect(parsed.validCount).toBe(2);
      expect(parsed.rows[0].description).toBe("a;b;c");
    });
  });

  describe("parseCSV – quoted multiline fields (RFC 4180)", () => {
    const fixtureHeader = "Date,Payee,Description,Amount";
    const fixtureBody = [
      '2025-12-01,QA Parser Control,"Lunch, ""tea""",-1.25',
      '2025-12-02,QA Parser Multiline,"First line',
      'Second line",-2.50',
    ].join("\n");

    it("keeps a quoted LF description as one valid record", () => {
      const { result } = renderHook(() => useCSVParser());
      const parsed = result.current.parseCSV(
        [fixtureHeader, fixtureBody].join("\n"),
      );

      expect(parsed.rows).toHaveLength(2);
      expect(parsed.validCount).toBe(2);
      expect(parsed.errorCount).toBe(0);
      expect(parsed.rows[0].description).toBe('Lunch, "tea"');
      expect(parsed.rows[0].amount).toBe(-1.25);
      expect(parsed.rows[1].description).toBe("First line\nSecond line");
      expect(parsed.rows[1].amount).toBe(-2.5);
    });

    it("keeps a quoted CRLF description as one valid record", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = [
        fixtureHeader,
        '2025-12-01,QA Parser Control,"Lunch, ""tea""",-1.25',
        '2025-12-02,QA Parser Multiline,"First line\r\nSecond line",-2.50',
      ].join("\r\n");

      const parsed = result.current.parseCSV(csv);

      expect(parsed.rows).toHaveLength(2);
      expect(parsed.validCount).toBe(2);
      expect(parsed.rows[1].description).toBe("First line\nSecond line");
      expect(parsed.rows[1].amount).toBe(-2.5);
    });

    it("preserves an empty line inside a quoted description", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = [
        fixtureHeader,
        '2025-12-03,QA Empty Line,"Before',
        "",
        'After",-3.00',
      ].join("\n");

      const parsed = result.current.parseCSV(csv);

      expect(parsed.validCount).toBe(1);
      expect(parsed.rows[0].description).toBe("Before\n\nAfter");
      expect(parsed.rows[0].amount).toBe(-3);
    });

    it("ignores a trailing record separator after the last row", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv =
        "2024-01-15,Starbucks,Morning coffee,5.50\n2024-01-16,Amazon,Books,15.00\n\n";

      const parsed = result.current.parseCSV(csv);
      expect(parsed.rows).toHaveLength(2);
      expect(parsed.validCount).toBe(2);
    });

    it("reports a meaningful error for an unterminated quote", () => {
      const { result } = renderHook(() => useCSVParser());
      const parsed = result.current.parseCSV(
        '2025-12-01,QA Broken,"never closed,-1.25',
      );

      expect(parsed.validCount).toBe(0);
      expect(parsed.errorCount).toBe(1);
      expect(parsed.rows[0].errors![0]).toMatch(/Unterminated quoted field/i);
    });

    it("parses a multiline CSV File through FileReader without inventing rows", async () => {
      const { result } = renderHook(() => useCSVParser());
      const content = [
        "Date,Payee,Description,Amount",
        '2025-12-01,QA Parser Control,"Lunch, ""tea""",-1.25',
        '2025-12-02,QA Parser Multiline,"First line',
        'Second line",-2.50',
      ].join("\n");
      const file = new File([content], "multiline-preview.csv", {
        type: "text/csv",
      });

      const parsed = await act(async () => result.current.parseFile(file));

      expect(parsed.validCount).toBe(2);
      expect(parsed.errorCount).toBe(0);
      expect(parsed.rows[1].description).toBe("First line\nSecond line");
      expect(parsed.rows[1].amount).toBe(-2.5);
    });
  });

  /**
   * Text after a closed quoted field, or a quote after unquoted text, used to
   * be joined or deleted: `"vendor"tail` became `vendortail` and `"1"2.50` a
   * valid 12.50 (w4/308). Malformed boundaries now refuse the whole file.
   */
  describe("parseCSV – malformed quote boundaries", () => {
    const parse = (csv: string) =>
      renderHook(() => useCSVParser()).result.current.parseCSV(csv);
    const refused = (csv: string, message: RegExp) => {
      const parsed = parse(csv);
      expect(parsed.validCount).toBe(0);
      expect(parsed.rows).toHaveLength(1);
      expect(parsed.rows[0].errors![0]).toMatch(message);
    };

    it.each([
      [
        "text after a closed quoted payee",
        'Date,Payee,Description,Amount\n2026-10-21,"qa vendor"tail,coffee,-12.50',
        /Unexpected text after a quoted field in CSV record 2/,
      ],
      [
        "a quoted amount fragment",
        'Date,Payee,Description,Amount\n2026-10-22,qa plain,tea,"1"2.50',
        /Unexpected text after a quoted field in CSV record 2/,
      ],
      [
        "a quote opened inside unquoted data",
        'Date,Payee,Description,Amount\n2026-10-22,qa pl"ain,tea,2.50',
        /Unexpected quote inside an unquoted field in CSV record 2/,
      ],
      [
        "a malformed later record",
        'Date,Payee,Description,Amount\n2026-10-21,ok,coffee,1.00\n2026-10-22,"bad"x,tea,2.00',
        /in CSV record 3/,
      ],
      [
        "a malformed header",
        'Date,"Payee"x,Description,Amount\n2026-10-21,ok,coffee,1.00',
        /in CSV record 1/,
      ],
      [
        "a semicolon file",
        'Date;Payee;Description;Amount\n2026-10-21;"qa"tail;coffee;1,00',
        /Unexpected text after a quoted field/,
      ],
    ])("refuses %s", (_, csv, message) => refused(csv, message));

    it("keeps escaped quotes, quoted delimiters, padding and multiline fields", () => {
      const parsed = parse(
        [
          "Date,Payee,Description,Amount",
          '2026-10-21,"qa vendor ""tail""","a, b",-12.50',
          '2026-10-22, "qa padded" ,"line one\r\nline two",12.50',
          "2026-10-23,qa plain,qa notes,3.00",
        ].join("\r\n"),
      );
      expect(parsed.validCount).toBe(3);
      expect(parsed.rows.map((row) => row.payee)).toEqual([
        'qa vendor "tail"',
        "qa padded",
        "qa plain",
      ]);
      expect(parsed.rows[0].description).toBe("a, b");
      expect(parsed.rows[1].description).toBe("line one\nline two");
      expect(parsed.rows.map((row) => row.amount)).toEqual([-12.5, 12.5, 3]);
    });

    it("leaves an empty field to ordinary row validation", () => {
      const parsed = parse(
        "Date,Payee,Description,Amount\n2026-10-23,qa plain,,3.00",
      );
      expect(parsed.rows).toHaveLength(1);
      expect(parsed.rows[0].payee).toBe("qa plain");
      expect(parsed.rows[0].errors).toEqual(["Description cannot be empty"]);
    });

    it("keeps quoted semicolon fields in a semicolon file", () => {
      const parsed = parse(
        'Date;Payee;Description;Amount\n2026-10-21;"qa; vendor";"tea";"1,50"',
      );
      expect(parsed.validCount).toBe(1);
      expect(parsed.rows[0].payee).toBe("qa; vendor");
      expect(parsed.rows[0].amount).toBe(1.5);
    });
  });

  /**
   * The delimiter used to be read from the first record only, so a semicolon
   * or tab file opening with blank records fell back to comma and offered AI
   * instead of its preview (w4/311).
   */
  describe("parseCSV – leading blank records", () => {
    const parse = (csv: string) =>
      renderHook(() => useCSVParser()).result.current.parseCSV(csv);
    const semicolon = [
      "Date;Payee;Description;Amount",
      "2026-10-21;qa leading record;coffee;-12,50",
      "2026-10-22;qa leading record two;tea;1.000,00",
    ].join("\r\n");
    const tab = [
      "Date\tPayee\tDescription\tAmount",
      "2026-10-21\tqa leading record\tcoffee\t-12.50",
      "2026-10-22\tqa leading record two\ttea\t1000.00",
    ].join("\r\n");
    const comma = [
      "Date,Payee,Description,Amount",
      "2026-10-21,qa leading record,coffee,-12.50",
      "2026-10-22,qa leading record two,tea,1000.00",
    ].join("\r\n");

    it.each([
      ["semicolon", semicolon],
      ["tab", tab],
      ["comma", comma],
    ])("previews a %s file the same after blank records", (_, csv) => {
      const plain = parse(csv);
      for (const prefix of ["\r\n   \r\n", "\n\n", "\uFEFF\r\n"]) {
        const prefixed = parse(prefix + csv);
        expect(prefixed.validCount).toBe(2);
        expect(prefixed.rows.map((row) => [row.payee, row.amount])).toEqual(
          plain.rows.map((row) => [row.payee, row.amount]),
        );
      }
      expect(plain.rows.map((row) => row.amount)).toEqual([-12.5, 1000]);
    });

    it("still reads headerless four-column data after blank records", () => {
      const parsed = parse("\n \n2026-10-21;qa headerless;coffee;-12,50");
      expect(parsed.validCount).toBe(1);
      expect(parsed.rows[0]).toMatchObject({
        payee: "qa headerless",
        amount: -12.5,
      });
    });

    it("still refuses a malformed header after blank records", () => {
      const parsed = parse(
        '\r\n\r\nDate;"Payee"x;Description;Amount\n2026-10-21;a;b;1',
      );
      expect(parsed.validCount).toBe(0);
    });
  });

  describe("parseCSV – amount precision boundaries", () => {
    const FIXTURE = [
      "Date,Payee,Description,Amount",
      "2026-09-01,QA Fraction,Precision boundary,0.123456789012345678",
      "2026-09-02,QA Integer,Safe integer boundary,9007199254740993",
      "2026-09-03,QA Underflow,Nonzero exponent boundary,1e-324",
      "2026-09-04,QA Control,Ordinary decimal,1.25",
    ].join("\n");

    it("keeps original tokens, rejects three lossy amounts, and accepts 1.25", () => {
      const { result } = renderHook(() => useCSVParser());
      const parsed = result.current.parseCSV(FIXTURE);

      expect(parsed.rows).toHaveLength(4);
      expect(parsed.validCount).toBe(1);
      expect(parsed.errorCount).toBe(3);
      expect(parsed.blockLlmFallback).toBe("unsupported-precision");

      expect(parsed.rows.map((row) => row.amountInput)).toEqual([
        "0.123456789012345678",
        "9007199254740993",
        "1e-324",
        "1.25",
      ]);
      expect(
        parsed.rows.slice(0, 3).map((row) => row.amountFailureReason),
      ).toEqual(["unsupported-precision", "unsupported-precision", "invalid"]);
      expect(parsed.rows[3].errors).toBeUndefined();
      expect(parsed.rows[3].amount).toBe(1.25);
    });

    it("blocks LLM fallback for an all-unsupported recognized CSV", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = [
        "Date,Payee,Description,Amount",
        "2026-09-01,QA Fraction,Precision boundary,0.123456789012345678",
        "2026-09-02,QA Integer,Safe integer boundary,9007199254740993",
      ].join("\n");
      const parsed = result.current.parseCSV(csv);

      expect(parsed.validCount).toBe(0);
      expect(parsed.blockLlmFallback).toBe("unsupported-precision");
      expect(parsed.rows).toHaveLength(2);
      expect(parsed.rows[0].amountInput).toBe("0.123456789012345678");
    });
  });

  describe("parseCSV – row numbering in error messages", () => {
    it("should use row 1 numbering when there is no header", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = "badrow";

      const parsed = result.current.parseCSV(csv);
      const errorMsg = parsed.rows[0].errors![0];
      expect(errorMsg).toContain("Row 1");
    });

    it("should use row 2 numbering for the first data row when a header is present", () => {
      const { result } = renderHook(() => useCSVParser());
      const csv = ["Date,Payee,Description,Amount", "badrow"].join("\n");

      const parsed = result.current.parseCSV(csv);
      const errorMsg = parsed.rows[0].errors![0];
      expect(errorMsg).toContain("Row 2");
    });
  });

  describe("initial hook state", () => {
    it("should start with isLoading false and no error", () => {
      const { result } = renderHook(() => useCSVParser());
      expect(result.current.isLoading).toBe(false);
      expect(result.current.error).toBeNull();
    });

    it("should expose parseFile and parseCSV functions", () => {
      const { result } = renderHook(() => useCSVParser());
      expect(typeof result.current.parseFile).toBe("function");
      expect(typeof result.current.parseCSV).toBe("function");
    });
  });

  // w4/1054: the column's decimal mark is read from the shape the parser
  // reads, as the CLI does (w5/906, w5/753).
  describe("parseCSV – grouped amounts decide the decimal mark", () => {
    const parse = (amounts: string[]) => {
      const { result } = renderHook(() => useCSVParser());
      return result.current.parseCSV(
        [
          "Date;Payee;Description;Amount",
          ...amounts.map(
            (amount, index) =>
              `2026-10-0${index + 1};qa-20261024-${index};Row ${index};${amount}`,
          ),
        ].join("\r\n"),
      );
    };
    const exact = (parsed: ReturnType<typeof parse>) =>
      parsed.rows.map(
        (row) =>
          parseAmount(row.amountInput, { decimalComma: row.decimalComma })
            .decimal,
      );

    it.each([
      ["a space", " "],
      ["a no-break space", "\u00a0"],
      ["a narrow no-break space", "\u202f"],
      ["an apostrophe", "'"],
      ["a curly apostrophe", "\u2019"],
    ])("reads three comma decimals grouped by %s", (_, filler) => {
      const token = `-1${filler}234,567`;
      const parsed = parse([token, "0"]);
      expect(parsed.errorCount).toBe(0);
      expect(parsed.rows.map((row) => row.amount)).toEqual([-1234.567, 0]);
      expect(exact(parsed)).toEqual(["-1234.567", "0"]);
      // The token as the bank wrote it stays for editing.
      expect(parsed.rows[0].amountInput).toBe(token);
    });

    it.each(["oops.1,00", "oops,12"])(
      "does not let the malformed %s vote the column comma-decimal (w4/1068)",
      (malformed) => {
        const parsed = parse(["-1,250", malformed]);
        expect(parsed.rows[0].amount).toBe(-1250);
        expect(parsed.rows[0].decimalComma).not.toBe(true);
        expect(exact(parsed)[0]).toBe("-1250");
        expect(parsed.rows[1].errors?.length).toBeGreaterThan(0);
        expect(parsed.errorCount).toBe(1);
      },
    );

    // A cell refused for marking its amount negative twice is not complete
    // evidence either: its parentheses strip after the sign loop, exposing
    // the currency symbol or code inside the core, and `bea import` reads
    // that core as the incomplete spelling it is and does not vote.
    it.each(["(1.234,56 €)-", "(PLN 1 234,56)-"])(
      "does not let the refused %s vote the column comma-decimal",
      (malformed) => {
        const parsed = parse(["-1,250", malformed]);
        expect(parsed.rows[0].amount).toBe(-1250);
        expect(parsed.rows[0].decimalComma).not.toBe(true);
        expect(exact(parsed)[0]).toBe("-1250");
        expect(parsed.rows[1].errors?.length).toBeGreaterThan(0);
        expect(parsed.errorCount).toBe(1);
      },
    );

    it("reads a dot-grouped column whole, single-dot companions too", () => {
      const parsed = parse(["-1.234.567", "-1.250"]);
      expect(parsed.errorCount).toBe(0);
      expect(parsed.rows.map((row) => row.amount)).toEqual([-1234567, -1250]);
      // The same as the explicit comma-decimal spelling of that column.
      expect(
        parse(["-1.234.567,00", "-1.250"]).rows.map((r) => r.amount),
      ).toEqual([-1234567, -1250]);
    });

    it("keeps the spellings that already worked, and the ambiguous ones", () => {
      expect(parse(["-1234,567", "0"]).rows.map((r) => r.amount)).toEqual([
        -1234.567, 0,
      ]);
      expect(parse(["-1 234,56", "0"]).rows.map((r) => r.amount)).toEqual([
        -1234.56, 0,
      ]);
      expect(parse(["-1 234.567", "0"]).rows.map((r) => r.amount)).toEqual([
        -1234.567, 0,
      ]);
      // A lone single dot still decides nothing: it stays a point decimal.
      expect(parse(["-1.250", "0"]).rows.map((r) => r.amount)).toEqual([
        -1.25, 0,
      ]);
    });

    it("still refuses a column that proves both decimal marks", () => {
      const parsed = parse(["-1.234.567", "1,234.56"]);
      expect(parsed.validCount).toBe(0);
      expect(parsed.rows[0].errors?.join(" ")).toMatch(/mixes point decimals/);
    });
  });
});
