import type { BeancountError } from "@rustledger/wasm";
import { withValidationErrorHints } from "../validation-error-hints";

/**
 * w23-routine/398: the engine lists a transaction that does not balance once
 * per currency (stock lists it once, `(-20.00 USD, 20.00 EUR)`). Each error
 * advised a posting of its own currency, so a payment abroad written with no
 * price got two hints that cancel the exchange. Unless a case says otherwise,
 * the errors are what `@rustledger/wasm` 0.24.0 reports for the text below, in
 * its order (WASM-free); the live check is `verifyValidationHints` in
 * `verify:rustledger`.
 */
const residual = (amount: string, line: number): BeancountError => ({
  message: `Transaction does not balance: residual ${amount}`,
  code: "E3001",
  phase: "validate",
  hint: null,
  file: "main.bean",
  line,
  column: 1,
  end_line: null,
  end_column: null,
  severity: "error",
});

const LINES = [
  "2026-12-01 open Assets:Wallet",
  "2026-12-01 open Expenses:Travel",
  '2026-12-11 * "paid abroad"',
  "  Expenses:Travel     20.00 EUR",
  "  Assets:Wallet      -20.00 USD",
  "",
  '2026-12-12 * "one currency"',
  "  Expenses:Travel     21.00 USD",
  "  Assets:Wallet      -20.00 USD",
  "",
  '2026-12-13 * "card first"',
  "  Assets:Wallet      -21.64 USD",
  "  Expenses:Travel     20.00 EUR",
  "",
  '2026-12-13 * "two currencies, one side"',
  "  Expenses:Travel     20.00 EUR",
  "  Expenses:Travel     20.00 USD",
  "",
  '2026-12-13 * "three currencies"',
  "  Expenses:Travel     20.00 EUR",
  "  Expenses:Travel      5.00 GBP",
  "  Assets:Wallet      -30.00 USD",
  "",
  '2026-12-14 * "another one currency"',
  "  Expenses:Travel      3.00 EUR",
  "  Assets:Wallet       -4.00 EUR",
];
const FILES = { "main.bean": LINES.join("\n") };

const hintsOf = (errors: BeancountError[]) =>
  withValidationErrorHints(errors, [], FILES).map(({ line, hint }) => [
    line,
    hint,
  ]);

const ADD_USD =
  "Add a posting of -1.00 USD, or correct an amount so the postings sum to zero.";
const PAID_ABROAD =
  "This transaction has amounts in EUR and USD with no price between them. Give one posting a total price, such as 20.00 EUR @@ 20.00 USD, or a cost, or correct an amount.";

describe("advice for a transaction that does not balance", () => {
  it("keeps the posting advice for a transaction in one currency", () => {
    expect(hintsOf([residual("1.00 USD", 7)])).toEqual([[7, ADD_USD]]);
  });

  it("names the missing price on both errors of a transaction in two currencies", () => {
    expect(
      hintsOf([residual("20.00 EUR", 3), residual("-20.00 USD", 3)]),
    ).toEqual([
      [3, PAID_ABROAD],
      [3, PAID_ABROAD],
    ]);
  });

  it("prices the first posting written, whatever order the engine lists them in", () => {
    // 0.24.0 lists `-21.64 USD` first here, but `-20.00 GBP` before
    // `20.00 EUR` where EUR is written first: its order is its own.
    expect(
      hintsOf([residual("-21.64 USD", 11), residual("20.00 EUR", 11)])[0],
    ).toEqual([
      11,
      "This transaction has amounts in USD and EUR with no price between them. Give one posting a total price, such as -21.64 USD @@ 20.00 EUR, or a cost, or correct an amount.",
    ]);
    // The paid-abroad errors, listed the other way round.
    expect(
      hintsOf([residual("-20.00 USD", 3), residual("20.00 EUR", 3)]),
    ).toEqual([
      [3, PAID_ABROAD],
      [3, PAID_ABROAD],
    ]);
  });

  it("gives each transaction in one currency its own advice, without pairing them", () => {
    expect(
      hintsOf([residual("1.00 USD", 7), residual("-1.00 EUR", 24)]),
    ).toEqual([
      [7, ADD_USD],
      [
        24,
        "Add a posting of 1.00 EUR, or correct an amount so the postings sum to zero.",
      ],
    ]);
  });

  it("keeps the posting advice when every currency is left over on one side", () => {
    // No price can balance 20.00 EUR and 20.00 USD both owed.
    expect(
      hintsOf([residual("20.00 EUR", 15), residual("20.00 USD", 15)]),
    ).toEqual([
      [
        15,
        "Add a posting of -20.00 EUR, or correct an amount so the postings sum to zero.",
      ],
      [
        15,
        "Add a posting of -20.00 USD, or correct an amount so the postings sum to zero.",
      ],
    ]);
  });

  it("names every currency of a transaction in three, in written order", () => {
    const three =
      "This transaction has amounts in EUR, GBP and USD with no price between them. Give postings a price or a cost so they convert to one currency, or correct an amount.";
    expect(
      hintsOf([
        residual("5.00 GBP", 19),
        residual("20.00 EUR", 19),
        residual("-30.00 USD", 19),
      ]),
    ).toEqual([
      [19, three],
      [19, three],
      [19, three],
    ]);
  });
});
