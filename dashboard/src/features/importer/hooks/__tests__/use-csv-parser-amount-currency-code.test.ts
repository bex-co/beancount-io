import { describe, expect, it } from "vitest";
import { parseCSVContent } from "../use-csv-parser";
import type { CSVParseResult } from "../../types";

/**
 * mBank writes each amount with its ISO code after it and a space between
 * thousands: `-1 234,56 PLN`. Smart Import stripped a one-character symbol
 * (`4,50 €`) and not a code, so every row was refused as not a number. A
 * code on either side of the number now reads like a symbol, as `bea import`
 * reads it (`cli/tests/test_import_amount_cell_currency_code.py`, w1/582,
 * w1/583); any other word beside the number is still refused.
 */
const HEADER = "Date;Description;Amount;Saldo";

/** An mBank-shaped account history, shortened, with synthetic rows. */
function mbank(first = "-1 234,56 PLN", second = "5 000,00 PLN"): string {
  return [
    HEADER,
    `2026-01-05;QA SYNTHETIC SKLEP;${first};8 765,44 PLN`,
    `2026-01-09;QA SYNTHETIC WYPLATA;${second};13 765,44 PLN`,
  ].join("\n");
}

const parse = (text: string): CSVParseResult => parseCSVContent(text, "dmy");

const amounts = (parsed: CSVParseResult) =>
  parsed.rows.map((row) => row.amount);

describe("an ISO 4217 code beside the amount (w1/583)", () => {
  it("previews the mBank-shaped file in its comma-decimal convention", () => {
    const parsed = parse(mbank());

    expect(parsed.fileFailure).toBeUndefined();
    expect(parsed.validCount).toBe(2);
    expect(parsed.errorCount).toBe(0);
    expect(amounts(parsed)).toEqual([-1234.56, 5000]);
    expect(parsed.rows.every((row) => row.decimalComma)).toBe(true);
    // The cell stays as the bank wrote it, for Configure to check its code.
    expect(parsed.rows.map((row) => row.amountInput)).toEqual([
      "-1 234,56 PLN",
      "5 000,00 PLN",
    ]);
  });

  it.each([
    "PLN -1 234,56",
    "PLN-1 234,56",
    "-1 234,56PLN",
    "(1 234,56) PLN",
    "PLN (1 234,56)",
    "1 234,56- PLN",
  ])("reads %s on either side of the number and its sign", (first) => {
    const parsed = parse(mbank(first, "PLN 5 000,00"));

    expect(parsed.validCount).toBe(2);
    expect(amounts(parsed)).toEqual([-1234.56, 5000]);
  });

  it("reads a point-decimal column with a symbol and a code", () => {
    const parsed = parse(mbank("-$1,234.56 USD", "USD 5,000.00"));

    expect(parsed.validCount).toBe(2);
    expect(amounts(parsed)).toEqual([-1234.56, 5000]);
    expect(parsed.rows.some((row) => row.decimalComma)).toBe(false);
  });

  it("lets the code's column vote its decimal mark from the number alone", () => {
    // `1,250 EUR` alone is a thousands group; beside `-4,50 EUR` the column
    // is comma-decimal, so it is 1.25, as `1,250` beside `-4,50` reads.
    const parsed = parse(mbank("-4,50 EUR", "1,250 EUR"));

    expect(amounts(parsed)).toEqual([-4.5, 1.25]);
  });

  it.each(["zł", "kr", "Kč", "abc", "pln", "PLNX", "XYZ"])(
    "still refuses %s beside the number, which is no ISO 4217 code",
    (word) => {
      const parsed = parse(mbank(`-1 234,56 ${word}`));

      expect(parsed.validCount).toBe(1);
      expect(parsed.rows[0].errors).toEqual(["Amount must be a valid number"]);
      expect(parsed.rows[0].amountFailureReason).toBe("invalid");
    },
  );

  it("still refuses a cell that is only words", () => {
    const parsed = parse(mbank("QA SYNTHETIC PENDING"));

    expect(parsed.rows[0].errors).toEqual(["Amount must be a valid number"]);
  });
});
