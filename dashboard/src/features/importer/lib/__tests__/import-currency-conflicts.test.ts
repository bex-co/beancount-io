import { describe, expect, it } from "vitest";
import { amountCurrencySymbols } from "../../utils/csv-validator";
import {
  findHeaderCurrencyConflict,
  findImportCurrencyConflicts,
} from "../import-currency-conflicts";

/**
 * Smart Import stripped `€`/`£` to parse the number and then posted every row
 * in the one chosen Currency, so `€-1.25` under USD was prepared as
 * -1.25 USD (w4/m44). The symbol table is the CLI's (w3-routine/421).
 */
const POUND = ["GBP", "GIP", "FKP", "SHP", "EGP"];

describe("amountCurrencySymbols", () => {
  it.each([
    ["€-1.25", "€", ["EUR"]],
    ["-4,50 €", "€", ["EUR"]],
    ["(€1,234.56)", "€", ["EUR"]],
    ["£2.50", "£", POUND],
    ["₩1,000", "₩", ["KRW", "KPW"]],
    ["₹ 99", "₹", ["INR"]],
    // The CLI's table has these too (w5/924).
    ["-₾4.50", "₾", ["GEL"]],
    ["-₸4.50", "₸", ["KZT"]],
    ["-₮4.50", "₮", ["MNT"]],
    ["-₼4.50", "₼", ["AZN"]],
    ["-₲4.50", "₲", ["PYG"]],
    // Unambiguous units added by w4/1059.
    ["-₿4.50", "₿", ["BTC"]],
    ["-₭1250.00", "₭", ["LAK"]],
    ["-៛2500.00", "៛", ["KHR"]],
    // The CLI's table has these too (w5/924): dram, afghani and cedi.
    ["-֏4.50", "֏", ["AMD"]],
    ["-؋1250.00", "؋", ["AFN"]],
    ["-₵4.50", "₵", ["GHS", "GHC"]],
    // Fullwidth pound and won name the same currencies (w5/1064).
    ["-￡4.50", "￡", POUND],
    ["-￦1000", "￦", ["KRW", "KPW"]],
  ])("reads %s as %s", (cell, symbol, currencies) => {
    expect(amountCurrencySymbols(cell)).toEqual([{ symbol, currencies }]);
  });

  it.each(["-1.25", "$5.00", "¥500", "US$12", "1.000,00"])(
    "names no currency for %s",
    (cell) => {
      // `$` and `¥` are shared by several currencies, so they never refuse.
      expect(amountCurrencySymbols(cell)).toEqual([]);
    },
  );

  it.each([
    // mBank's amount, and a code on the other side (w1/583).
    ["-1 234,56 PLN", "PLN"],
    ["PLN -1 234,56", "PLN"],
    ["-1 234,56PLN", "PLN"],
    ["(12.50) EUR", "EUR"],
    ["12.50 CHF", "CHF"],
  ])("reads the ISO 4217 code in %s as %s alone", (cell, code) => {
    expect(amountCurrencySymbols(cell)).toEqual([
      { symbol: code, currencies: [code] },
    ]);
  });

  it("reads a symbol and a code beside one number, in order", () => {
    expect(amountCurrencySymbols("-$1,234.56 USD")).toEqual([
      { symbol: "USD", currencies: ["USD"] },
    ]);
    expect(amountCurrencySymbols("-€12.50 GBP")).toEqual([
      { symbol: "€", currencies: ["EUR"] },
      { symbol: "GBP", currencies: ["GBP"] },
    ]);
  });

  it.each(["-12,50 zł", "-12,50 kr", "-12,50 Kč", "-12,50 pln", "12 PLNX"])(
    "names no currency for %s, whose word is no ISO 4217 code",
    (cell) => {
      expect(amountCurrencySymbols(cell)).toEqual([]);
    },
  );

  it("reads every symbol, in order, once each (w4/1002)", () => {
    expect(amountCurrencySymbols("-€4.50£")).toEqual([
      { symbol: "€", currencies: ["EUR"] },
      { symbol: "£", currencies: POUND },
    ]);
    expect(amountCurrencySymbols("-£4.50€")).toEqual([
      { symbol: "£", currencies: POUND },
      { symbol: "€", currencies: ["EUR"] },
    ]);
    expect(amountCurrencySymbols("-€4.50€")).toEqual([
      { symbol: "€", currencies: ["EUR"] },
    ]);
    expect(amountCurrencySymbols("-$4.50€")).toEqual([
      { symbol: "€", currencies: ["EUR"] },
    ]);
  });
});

describe("findImportCurrencyConflicts", () => {
  const row = (rowIndex: number, amountInput: string, selected = true) => ({
    rowIndex,
    amountInput,
    selected,
  });

  it("groups selected rows whose symbol rules the currency out, by symbol", () => {
    const rows = [row(0, "€-1.25"), row(1, "£2.50"), row(2, "€3"), row(3, "4")];

    expect(findImportCurrencyConflicts(rows, "USD")).toEqual([
      { symbol: "€", currencies: ["EUR"], rows: [1, 3] },
      { symbol: "£", currencies: POUND, rows: [2] },
    ]);
    expect(findImportCurrencyConflicts(rows, "EUR")).toEqual([
      { symbol: "£", currencies: POUND, rows: [2] },
    ]);
    // `£` is also the Egyptian pound, so EGP is not a conflict.
    expect(findImportCurrencyConflicts([row(0, "£2.50")], "EGP")).toEqual([]);
  });

  it("refuses a row whose two symbols disagree under either currency (w4/1002)", () => {
    for (const cell of ["-€4.50£", "-£4.50€"]) {
      expect(findImportCurrencyConflicts([row(0, cell)], "EUR")).toEqual([
        { symbol: "£", currencies: POUND, rows: [1] },
      ]);
      expect(findImportCurrencyConflicts([row(0, cell)], "GBP")).toEqual([
        { symbol: "€", currencies: ["EUR"], rows: [1] },
      ]);
    }
    // Named once per symbol, in table order, beside a plain euro row.
    expect(
      findImportCurrencyConflicts(
        [row(0, "€1"), row(1, "-€4.50£"), row(2, "£2")],
        "USD",
      ),
    ).toEqual([
      { symbol: "€", currencies: ["EUR"], rows: [1, 2] },
      { symbol: "£", currencies: POUND, rows: [2, 3] },
    ]);
  });

  it("refuses a code that rules the currency out, as a contradicting € is (w1/583)", () => {
    const rows = [row(0, "-12,50 EUR"), row(1, "-1 234,56 PLN"), row(2, "4")];

    expect(findImportCurrencyConflicts(rows, "PLN")).toEqual([
      { symbol: "EUR", currencies: ["EUR"], rows: [1] },
    ]);
    expect(findImportCurrencyConflicts(rows, "EUR")).toEqual([
      { symbol: "PLN", currencies: ["PLN"], rows: [2] },
    ]);
    expect(findImportCurrencyConflicts([row(0, "-12,50 €")], "PLN")).toEqual([
      { symbol: "€", currencies: ["EUR"], rows: [1] },
    ]);
    expect(findImportCurrencyConflicts([row(0, "-12,50 zł")], "EUR")).toEqual(
      [],
    );
  });

  it("keeps matching repeats and ambiguous dollars importable", () => {
    for (const cell of ["-€4.50€", "-$4.50€", "-4.50€"]) {
      expect(findImportCurrencyConflicts([row(0, cell)], "EUR")).toEqual([]);
    }
  });

  it("refuses ₿/₭/៛ rows under USD and clears them under their own currency (w4/1059)", () => {
    const rows = [row(0, "-₿4.50"), row(1, "-₭1250.00"), row(2, "-៛2500.00")];
    expect(findImportCurrencyConflicts(rows, "USD")).toEqual([
      { symbol: "₿", currencies: ["BTC"], rows: [1] },
      { symbol: "₭", currencies: ["LAK"], rows: [2] },
      { symbol: "៛", currencies: ["KHR"], rows: [3] },
    ]);
    expect(findImportCurrencyConflicts([row(0, "-₿4.50")], "BTC")).toEqual([]);
    expect(findImportCurrencyConflicts([row(0, "-₭1250.00")], "LAK")).toEqual(
      [],
    );
    expect(findImportCurrencyConflicts([row(0, "-៛2500.00")], "KHR")).toEqual(
      [],
    );
    expect(
      findImportCurrencyConflicts([row(0, "-₭1250.00", false)], "USD"),
    ).toEqual([]);
  });

  it("refuses ֏/؋/₵/￡/￦ rows under USD and clears them under their own currency (w5/924, w5/1064)", () => {
    const rows = [
      row(0, "-֏4.50"),
      row(1, "-؋1250.00"),
      row(2, "-₵4.50"),
      row(3, "-￡4.50"),
      row(4, "-￦1000"),
    ];
    expect(findImportCurrencyConflicts(rows, "USD")).toEqual([
      { symbol: "֏", currencies: ["AMD"], rows: [1] },
      { symbol: "؋", currencies: ["AFN"], rows: [2] },
      { symbol: "₵", currencies: ["GHS", "GHC"], rows: [3] },
      { symbol: "￡", currencies: POUND, rows: [4] },
      { symbol: "￦", currencies: ["KRW", "KPW"], rows: [5] },
    ]);
    expect(findImportCurrencyConflicts([row(0, "-֏4.50")], "AMD")).toEqual([]);
    expect(findImportCurrencyConflicts([row(0, "-؋1250.00")], "AFN")).toEqual(
      [],
    );
    expect(findImportCurrencyConflicts([row(0, "-₵4.50")], "GHC")).toEqual([]);
    // The fullwidth pound names every pound, like `£` under EGP.
    expect(findImportCurrencyConflicts([row(0, "-￡4.50")], "EGP")).toEqual([]);
    expect(findImportCurrencyConflicts([row(0, "-￦1000")], "KRW")).toEqual([]);
  });

  it("ignores deselected rows", () => {
    expect(
      findImportCurrencyConflicts([row(0, "€-1.25", false)], "USD"),
    ).toEqual([]);
  });
});

describe("findHeaderCurrencyConflict (w1/561)", () => {
  const N26 = { column: "Amount (EUR)", currencies: ["EUR"] };
  const selected = [{ selected: false }, { selected: true }];

  it("refuses another currency than the amount header names", () => {
    expect(findHeaderCurrencyConflict(selected, "USD", N26)).toEqual(N26);
  });

  it("clears under the header's own currency, with no selected row, or with no code", () => {
    expect(findHeaderCurrencyConflict(selected, "EUR", N26)).toBeNull();
    expect(findHeaderCurrencyConflict(selected, " EUR ", N26)).toBeNull();
    expect(
      findHeaderCurrencyConflict([{ selected: false }], "USD", N26),
    ).toBeNull();
    expect(findHeaderCurrencyConflict(selected, "USD", undefined)).toBeNull();
  });

  it("accepts any currency a symbol header can mean, and refuses the rest (w1/566)", () => {
    const pound = {
      column: "Amount (£)",
      currencies: ["GBP", "GIP", "FKP", "SHP", "EGP"],
    };
    expect(findHeaderCurrencyConflict(selected, "GBP", pound)).toBeNull();
    expect(findHeaderCurrencyConflict(selected, "GIP", pound)).toBeNull();
    expect(findHeaderCurrencyConflict(selected, "USD", pound)).toEqual(pound);
  });
});
