import type { DirectiveJson } from "@rustledger/wasm";
import {
  restoreMismatchedPrices,
  withoutMismatchedPrices,
  writesMismatchedPrice,
} from "../mismatched-prices";
import { mismatchedPrice } from "../posting-syntax-errors";

/**
 * w6/m14: stock 3.2.3 reports a price in another currency than its posting's
 * cost and keeps it; 0.25 refuses the line and is handed it without the price.
 * The booked stream is scripted as the engine returns it; the live side is
 * `scripts/mismatched-prices.ts`.
 */
type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

const txn = (narration: string, ...units: string[]): Transaction => ({
  type: "transaction",
  date: "2026-01-02",
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings: units.map((number) => ({
    account: "Assets:Broker",
    units: { number, currency: "HOOL" },
    cost: {
      number: { kind: "per_unit", value: "10" },
      currency: "USD",
      date: "2026-01-02",
    },
  })),
});
const block = (narration: string, ...postings: string[]) =>
  [
    `2026-01-02 * "${narration}"`,
    ...postings.map((posting) => `  Assets:Broker  ${posting}`),
    "",
  ].join("\n");
const restored = (directives: Transaction[], ...blocks: string[]) => {
  restoreMismatchedPrices(
    directives,
    { "main.bean": blocks.join("\n") },
    "main.bean",
  );
  return directives.map(({ postings }) =>
    postings.map(({ price }) => price && `${price.number} ${price.currency}`),
  );
};

describe("mismatchedPrice", () => {
  it.each([
    ["10 HOOL {100 USD} @ 95.0 EUR", "95.0"],
    ["-10 HOOL {100 USD} @@ 950 EUR", "95"],
    ["3 HOOL {100 USD} @@ 10 EUR", "3.333333333333333333333333333"],
    ["0 HOOL {100 USD} @@ 10 EUR", "0"],
    ["10 HOOL {100 USD} @ -95 EUR", "95"],
  ])("reads %s as stock holds it", (posting, number) => {
    expect(mismatchedPrice(`  Assets:Broker  ${posting}`)).toEqual({
      number,
      currency: "EUR",
    });
  });

  it.each([
    "10 HOOL {100 USD} @ 95 USD",
    "10 HOOL {} @ 95 EUR",
    "10 HOOL {100 USD} @ EUR",
  ])("reads none in %s", (posting) => {
    expect(mismatchedPrice(`  Assets:Broker  ${posting}`)).toBeUndefined();
  });
});

describe("restoreMismatchedPrices", () => {
  it("gives the price to the transaction and posting that write it", () => {
    expect(
      restored(
        [txn("a", "5"), txn("b", "5", "5"), txn("a", "5")],
        block("a", "5 HOOL {10 USD}"),
        block("b", "5 HOOL {10 USD}", "5 HOOL {10 USD} @ 9 EUR"),
        block("a", "5 HOOL {10 USD} @ 8 EUR"),
      ),
    ).toEqual([[undefined], [undefined, "9 EUR"], ["8 EUR"]]);
  });

  it("gives it to each lot of a sale split across lots", () => {
    expect(
      restored(
        [txn("sell", "-2", "-3")],
        block("sell", "-5 HOOL {USD} @ 9 EUR"),
      ),
    ).toEqual([["9 EUR", "9 EUR"]]);
  });

  it("leaves a transaction whose postings the text does not write", () => {
    expect(
      restored([txn("a", "4")], block("a", "5 HOOL {10 USD} @ 9 EUR")),
    ).toEqual([[undefined]]);
  });
});

it("leaves the price out of the text the engine reads back, and no other", () => {
  const priced = txn("a", "5", "6");
  priced.postings[0]!.price = { number: "9", currency: "EUR" };
  priced.postings[1]!.price = { number: "9", currency: "USD" };
  const written = withoutMismatchedPrices(priced) as Transaction;
  expect(written.postings.map(({ price }) => price)).toEqual([
    undefined,
    { number: "9", currency: "USD" },
  ]);
  expect(priced.postings[0]!.price).toBeDefined();
});

it("screens a source for such a price", () => {
  expect(
    writesMismatchedPrice({ a: block("a", "5 HOOL {10 USD} @ 9 EUR") }),
  ).toBe(true);
  expect(
    writesMismatchedPrice({ a: block("a", "5 HOOL {10 USD} @ 9 USD") }),
  ).toBe(false);
});
