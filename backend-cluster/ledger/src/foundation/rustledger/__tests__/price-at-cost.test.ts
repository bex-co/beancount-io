import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { priceAtCostErrors } from "../price-at-cost";

/**
 * w31-routine/219: stock bean-check 3.2.3 refuses a price that leaves its number out
 * on a posting held at cost (`-5 QAR {10.00 USD} @ USD`), "Cannot infer price
 * for postings with units held at cost" on the posting's line; rustledger
 * 0.24.0 books the posting with no price at all and reports nothing. The
 * booked stream is scripted here (WASM-free) as the engine returns it; the
 * same text runs through the real engine in `verify:rustledger`
 * (`scripts/price-at-cost.ts`).
 */
type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const MESSAGE = "Cannot infer price for postings with units held at cost";

const lot = (units: string, account = "Assets:Inv"): Posting => ({
  account,
  units: { number: units, currency: "QAR" },
  cost: {
    number: { kind: "per_unit", value: "10.00" },
    currency: "USD",
    date: "2026-08-30",
  },
});
const usd = (number: string, account = "Assets:Bank"): Posting => ({
  account,
  units: { number, currency: "USD" },
});
const txn = (
  narration: string,
  postings: Posting[],
  date = "2026-08-31",
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  payee: "Broker",
  narration,
  tags: [],
  links: [],
  postings,
});

const HEADER = [
  "2026-01-01 open Assets:Bank",
  "2026-01-01 open Assets:Inv",
  "2026-01-01 open Income:Gains",
  "",
];
/** The rule over `lines` (after three opens) as the ledger's one file. */
const check = (
  directives: DirectiveJson[],
  lines: string[],
  errors: BeancountError[] = [],
) =>
  priceAtCostErrors(
    directives,
    errors,
    { "main.bean": [...HEADER, ...lines, ""].join("\n") },
    "main.bean",
  ).map((error) => [error.file, error.line, error.code, error.message]);

/** The note's sale: the engine books it with no price. */
const SALE = txn("sell", [
  lot("-5"),
  usd("60.00"),
  usd("-10.00", "Income:Gains"),
]);
const saleText = (posting: string) => [
  '2026-08-31 * "Broker" "sell"',
  `  ${posting}`,
  "  Assets:Bank  60.00 USD",
  "  Income:Gains  -10.00 USD",
];

describe("priceAtCostErrors", () => {
  it("refuses a sale whose price leaves its number out, on the posting's line, as stock does", () => {
    expect(
      check([SALE], saleText("Assets:Inv  -5 QAR {10.00 USD} @ USD")),
    ).toEqual([["main.bean", 6, "PRICE_AT_COST", MESSAGE]]);
  });

  it("refuses a buy written the same way", () => {
    expect(
      check(
        [txn("buy", [lot("5"), usd("-50.00")], "2026-08-30")],
        [
          '2026-08-30 * "Broker" "buy"',
          "  Assets:Inv  5 QAR {10.00 USD} @ USD",
          "  Assets:Bank  -50.00 USD",
        ],
      ),
    ).toEqual([["main.bean", 6, "PRICE_AT_COST", MESSAGE]]);
  });

  it.each([
    ["a total price", "Assets:Inv  -5 QAR {{50.00 USD}} @@ USD"],
    ["a bare @", "Assets:Inv  -5 QAR {10.00 USD} @"],
    ["an empty cost", "Assets:Inv  -5 QAR {} @ USD"],
    ["a date in the cost", "Assets:Inv  -5 QAR {10.00 USD, 2026-08-30} @USD"],
    ["a flag and a comment", "! Assets:Inv  -5 QAR {10.00 USD} @ USD ; sold"],
    ["a CRLF line end", "Assets:Inv  -5 QAR {10.00 USD} @ USD\r"],
  ])("refuses %s too", (_label, posting) => {
    expect(check([SALE], saleText(posting))).toEqual([
      ["main.bean", 6, "PRICE_AT_COST", MESSAGE],
    ]);
  });

  it("leaves a price left out without a cost alone: the engine fills it, as stock does", () => {
    const eur: Posting = {
      account: "Assets:Bank",
      units: { number: "100.00", currency: "EUR" },
      price: { number: "1.20", currency: "USD" },
    };
    expect(
      check(
        [txn("fx", [eur, usd("-120.00")])],
        [
          '2026-08-31 * "Broker" "fx"',
          "  Assets:Bank  100.00 EUR @ USD",
          "  Assets:Bank  -120.00 USD",
        ],
      ),
    ).toEqual([]);
  });

  it("leaves a priced sale, and one with no price, alone", () => {
    const priced: Posting = {
      ...lot("-5"),
      price: { number: "12.00", currency: "USD" },
    };
    expect(
      check(
        [
          txn("sell", [priced, usd("60.00"), usd("-10.00", "Income:Gains")]),
          txn("plain", [lot("-1"), usd("10.00")]),
        ],
        [
          ...saleText("Assets:Inv  -5 QAR {10.00 USD} @ 12.00 USD"),
          '2026-08-31 * "Broker" "plain"',
          "  Assets:Inv  -1 QAR {10.00 USD}",
          "  Assets:Bank  10.00 USD",
        ],
      ),
    ).toEqual([]);
  });

  it("leaves a narration or comment with `} @ USD` in it alone", () => {
    expect(
      check(
        [txn("plain", [lot("-1"), usd("10.00")])],
        [
          '2026-08-31 * "Broker" "plain"',
          '  memo: "{x} @ USD"',
          "  Assets:Inv  -1 QAR {10.00 USD} ; was {10.00 USD} @ USD",
          "  Assets:Bank  10.00 USD",
        ],
      ),
    ).toEqual([]);
  });

  it("skips a sale the engine did not book: stock reports its booking error alone", () => {
    const refused: BeancountError = {
      message: 'No matching lot for QAR in Assets:Inv (2026-08-31, "sell")',
      code: "BOOK",
      phase: "validate",
      hint: null,
      file: null,
      line: null,
      column: null,
      end_line: null,
      end_column: null,
      severity: "error",
    };
    expect(
      check([SALE], saleText("Assets:Inv  -5 QAR {12.00 USD} @ USD"), [
        refused,
      ]),
    ).toEqual([]);
  });

  it("finds a same-day twin by its line, and each posting that leaves a price out", () => {
    const priced: Posting = {
      ...lot("-1"),
      price: { number: "11", currency: "USD" },
    };
    expect(
      check(
        [
          txn("twin", [priced, usd("11.00")]),
          txn("twin", [lot("-1"), usd("11.00")]),
          txn("two", [lot("-1"), lot("-1"), usd("20.00")]),
        ],
        [
          '2026-08-31 * "Broker" "twin"',
          "  Assets:Inv  -1 QAR {10.00 USD} @ 11 USD",
          "  Assets:Bank  11.00 USD",
          '2026-08-31 * "Broker" "twin"',
          "  Assets:Inv  -1 QAR {10.00 USD} @ USD",
          "  Assets:Bank  11.00 USD",
          '2026-08-31 * "Broker" "two"',
          "  Assets:Inv  -1 QAR {10.00 USD} @ USD",
          "  Assets:Inv  -1 QAR {10.00 USD} @@ USD",
          "  Assets:Bank  20.00 USD",
        ],
      ),
    ).toEqual([
      ["main.bean", 9, "PRICE_AT_COST", MESSAGE],
      ["main.bean", 12, "PRICE_AT_COST", MESSAGE],
      ["main.bean", 13, "PRICE_AT_COST", MESSAGE],
    ]);
  });

  it("leaves a `@@` price beside units left out alone: stock's parser drops it (w31-routine/220)", () => {
    expect(
      check([SALE], saleText("Assets:Inv  QAR {10.00 USD} @@ USD")),
    ).toEqual([]);
  });

  it("does not take a sale's line for a buy into the account that day (w31-routine/220)", () => {
    // The engine did not book the sale; the buy writes no price.
    const refused: BeancountError = {
      message:
        'Ambiguous lot match for QAR: 2 lots match in Assets:Inv (2026-08-31, "sell")',
      code: "BOOK",
      phase: "validate",
      hint: null,
      file: null,
      line: null,
      column: null,
      end_line: null,
      end_column: null,
      severity: "error",
    };
    expect(
      check(
        [txn("buy", [lot("5"), usd("-50.00")]), SALE],
        [
          '2026-08-31 * "Broker" "buy"',
          "  Assets:Inv  5 QAR {10.00 USD}",
          "  Assets:Bank  -50.00 USD",
          ...saleText("Assets:Inv  -5 QAR {10.00 USD} @ USD"),
        ],
        [refused],
      ),
    ).toEqual([]);
  });

  it("places the error in the included file that writes the posting", () => {
    const files: FileMap = {
      "main.bean": [...HEADER, 'include "trades.bean"', ""].join("\n"),
      "trades.bean": [
        ...saleText("Assets:Inv  -5 QAR {10.00 USD} @ USD"),
        "",
      ].join("\n"),
    };
    expect(
      priceAtCostErrors([SALE], [], files, "main.bean").map((error) => [
        error.file,
        error.line,
      ]),
    ).toEqual([["trades.bean", 2]]);
  });
});
