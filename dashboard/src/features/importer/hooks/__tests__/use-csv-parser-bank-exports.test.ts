import { describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import { parseCSVContent, useCSVParser } from "../use-csv-parser";
import type { CSVParseResult } from "../../types";

/**
 * The bank exports the dashboard QA routine found closed to the free path:
 * non-ISO dates (w5/1481) and extra or trailing columns (w5/1446). Each file
 * is the source note's own fixture.
 */
const HEADER = "Date,Payee,Description,Amount";

function parse(lines: string[]): CSVParseResult {
  const { result } = renderHook(() => useCSVParser());
  return result.current.parseCSV(lines.join("\n"));
}

const dates = (parsed: CSVParseResult) => parsed.rows.map((row) => row.date);
const amounts = (parsed: CSVParseResult) =>
  parsed.rows.map((row) => row.amount);

describe("bank date spellings (w5/1481)", () => {
  it.each([
    [
      "month first",
      [
        `${HEADER}`,
        "08/02/2026,qa Shop,Lunch,-12.50",
        "08/25/2026,qa Employer,Salary,2000.00",
      ],
      ["2026-08-02", "2026-08-25"],
    ],
    [
      "day first",
      [
        `${HEADER}`,
        "02/08/2026,qa Shop,Lunch,-12.50",
        "25/08/2026,qa Employer,Salary,2000.00",
      ],
      ["2026-08-02", "2026-08-25"],
    ],
    [
      "year first with slashes and one-digit parts",
      [
        `${HEADER}`,
        "2026/08/02,qa Shop,Lunch,-12.50",
        "2026-8-3,qa Employer,Salary,2000.00",
      ],
      ["2026-08-02", "2026-08-03"],
    ],
  ])(
    "previews a %s file with every row valid and canonical dates",
    (_, lines, expected) => {
      const parsed = parse(lines);
      expect(parsed.validCount).toBe(2);
      expect(dates(parsed)).toEqual(expected);
      expect(amounts(parsed)).toEqual([-12.5, 2000]);
      expect(parsed.assumedDateOrder).toBeUndefined();
      expect(parsed.rows.every((row) => row.dateInput === undefined)).toBe(
        true,
      );
    },
  );

  it("previews a dotted EU export with comma decimals", () => {
    const parsed = parse([
      "Date;Payee;Description;Amount",
      "02.08.2026;qa Shop;Lunch;-12,50",
    ]);
    expect(parsed.validCount).toBe(1);
    expect(dates(parsed)).toEqual(["2026-08-02"]);
    expect(amounts(parsed)).toEqual([-12.5]);
  });

  it("reads a headerless month-first file as data", () => {
    const parsed = parse(["08/25/2026,qa Shop,Lunch,-12.50"]);
    expect(parsed.validCount).toBe(1);
    expect(dates(parsed)).toEqual(["2026-08-25"]);
  });

  it("reads an all-ambiguous file in the language's order and says so", () => {
    const lines = [HEADER, "03/04/2026,qa Shop,Lunch,-12.50"].join("\n");

    // The test language is English, whose dates are month first.
    const english = parse(lines.split("\n"));
    expect(dates(english)).toEqual(["2026-03-04"]);
    expect(english.assumedDateOrder).toEqual({
      order: "mdy",
      example: "03/04/2026",
    });
    expect(english.rows[0].dateInput).toBe("03/04/2026");
    expect(english.validCount).toBe(1);

    const french = parseCSVContent(lines, "dmy");
    expect(dates(french)).toEqual(["2026-04-03"]);
    expect(french.assumedDateOrder).toEqual({
      order: "dmy",
      example: "03/04/2026",
    });
  });

  it("refuses a column mixing day-first and month-first dates, naming both", () => {
    const parsed = parse([
      HEADER,
      "25/08/2026,qa Shop,Lunch,-12.50",
      "08/25/2026,qa Employer,Salary,2000.00",
      "2026-08-26,qa Cafe,Tea,-2.00",
    ]);
    expect(parsed.validCount).toBe(1);
    expect(dates(parsed)).toEqual(["25/08/2026", "08/25/2026", "2026-08-26"]);
    for (const row of parsed.rows.slice(0, 2)) {
      expect(row.dateMixedOrder).toEqual({
        dayFirst: "25/08/2026",
        monthFirst: "08/25/2026",
      });
      expect(row.errors).toEqual([
        "Date column mixes day-first (25/08/2026) and month-first (08/25/2026) dates. Use one order per column.",
      ]);
    }
    expect(parsed.rows[2].dateMixedOrder).toBeUndefined();
    // The rows stay in Preview for the reader to fix, with no AI offer.
    expect(parsed.blockLlmFallback).toBe("recognized-layout");
  });
});

describe("extra and trailing columns (w5/1446)", () => {
  it.each([
    [
      "a Balance column",
      [
        "Date,Payee,Description,Amount,Balance",
        "2026-08-02,qa-Shop,Lunch,-12.50,987.50",
        "2026-08-03,qa-Employer,Salary,2000.00,2987.50",
      ],
      [-12.5, 2000],
    ],
    [
      "a trailing comma",
      [
        "Date,Payee,Description,Amount,",
        "2026-08-02,qa-Shop,Lunch,-12.50,",
        "2026-08-03,qa-Employer,Salary,2000.00,",
      ],
      [-12.5, 2000],
    ],
    [
      "a trailing semicolon",
      [
        "Date;Payee;Description;Amount;",
        "2026-08-02;qa-Shop;Lunch;-12,50;",
        "2026-08-03;qa-Bakery;Bread;-30,00;",
      ],
      [-12.5, -30],
    ],
    [
      "a trailing semicolon on the data rows only",
      [
        "Date;Payee;Description;Amount",
        "2026-08-02;qa-Shop;Lunch;-12,50;",
        "2026-08-03;qa-Bakery;Bread;-30,00;",
      ],
      [-12.5, -30],
    ],
  ])("previews a file with %s, with 2 valid rows", (_, lines, expected) => {
    const parsed = parse(lines);
    expect(parsed.validCount).toBe(2);
    expect(amounts(parsed)).toEqual(expected);
    expect(parsed.fileFailure).toBeUndefined();
  });

  it.each([
    ["Currency", "EUR", "currency"],
    ["Debit", "12.50", "amount"],
    // Lloyds's money out and in, which `bea import` reads as a pair (w1/572).
    ["Debit Amount", "12.50", "amount"],
    ["Credit Amount", "12.50", "amount"],
  ] as const)("refuses an extra %s column, naming it", (column, cell, role) => {
    const parsed = parse([
      `${HEADER},${column}`,
      `2026-08-02,qa-Shop,Lunch,-12.50,${cell}`,
    ]);
    expect(parsed.validCount).toBe(0);
    expect(parsed.blockLlmFallback).toBeUndefined();
    expect(parsed.fileFailure).toEqual({
      kind: "posting-column",
      column,
      role,
    });
  });

  it("refuses a semicolon export's Currency column, naming it", () => {
    const parsed = parse([
      "Date;Payee;Description;Amount;Currency",
      "2026-08-02;qa-Shop;Lunch;-12,50;EUR",
    ]);
    expect(parsed.fileFailure).toEqual({
      kind: "posting-column",
      column: "Currency",
      role: "currency",
    });
  });

  it("refuses a DEBIT/CREDIT Type column beside unsigned amounts", () => {
    const parsed = parse([
      `${HEADER},Type`,
      "2026-08-02,qa-Shop,Lunch,12.50,DEBIT",
      "2026-08-03,qa-Employer,Salary,2000.00,CREDIT",
    ]);
    expect(parsed.fileFailure).toEqual({
      kind: "posting-column",
      column: "Type",
      role: "direction",
    });
  });

  it("names the record whose quote is never closed", () => {
    const parsed = parse([
      HEADER,
      '2026-08-02,qa-Shop,"Lunch,-12.50',
      "2026-08-03,qa-Employer,Salary,2000.00",
    ]);
    expect(parsed.fileFailure).toEqual({ kind: "malformed", record: 2 });
  });

  it("gives a header without a description column its reason", () => {
    expect(
      parse(["Date,Who,What,Amount", "2025-12-01,a,b,-4.50"]).fileFailure,
    ).toEqual({ kind: "columns" });
  });

  it("still refuses a record of another width than its header", () => {
    const parsed = parse([
      "Date,Payee,Description,Amount,Balance",
      "2026-08-02,qa-Shop,Lunch,-12.50",
    ]);
    expect(parsed.validCount).toBe(0);
    expect(parsed.rows[0].structuralError).toMatch(/Expected 5 columns, got 4/);
  });
});
