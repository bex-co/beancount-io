import type { DirectiveJson } from "@rustledger/wasm";
import { withoutRefusedImplicitPrices } from "../refused-implicit-prices";

/**
 * w31-routine/203: stock refuses an AVERAGE sale, a cost it cannot categorize and a
 * posting at cost that reduces a position held without a cost while it books,
 * before `implicit_prices` runs. The engine booked them and drew a price from
 * each; those prices go, and every other stays.
 */

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const transaction = (
  date: string,
  narration: string,
  postings: Posting[],
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings,
});
const atCost = (number: string, cost: string): Posting => ({
  account: "Assets:Broker",
  units: { number, currency: "QAV" },
  cost: {
    number: { kind: "per_unit", value: cost },
    currency: "USD",
    date: "2026-11-04",
  },
});
const priced = (number: string, at: string): Posting => ({
  account: "Assets:Broker",
  units: { number, currency: "QAV" },
  price: { number: at, currency: "USD" },
});
const price = (date: string, number: string): DirectiveJson => ({
  type: "price",
  date,
  currency: "QAV",
  amount: { number, currency: "USD" },
});

const PLUGIN = 'plugin "beancount.plugins.implicit_prices"\n';
const REFUSED = transaction("2026-11-04", "buy more", [atCost("1", "10")]);
const SALE = transaction("2026-11-04", "sale", [priced("-1", "12")]);

const prices = (directives: DirectiveJson[]) =>
  directives
    .filter((directive) => directive.type === "price")
    .map((directive) =>
      directive.type === "price"
        ? `${directive.date} ${directive.amount.number}`
        : "",
    );

describe("withoutRefusedImplicitPrices", () => {
  it("drops the price only a refused transaction implies", () => {
    const directives = [
      REFUSED,
      price("2026-11-04", "10"),
      SALE,
      price("2026-11-04", "12"),
    ];
    expect(
      prices(
        withoutRefusedImplicitPrices(
          directives,
          new Set([REFUSED]),
          { "main.bean": PLUGIN },
          "main.bean",
        ),
      ),
    ).toEqual(["2026-11-04 12"]);
  });

  it("keeps a price another transaction implies, or the source writes", () => {
    const twin = transaction("2026-11-04", "other buy", [atCost("2", "10.00")]);
    const directives = [REFUSED, twin, price("2026-11-04", "10")];
    expect(
      prices(
        withoutRefusedImplicitPrices(
          directives,
          new Set([REFUSED]),
          { "main.bean": PLUGIN },
          "main.bean",
        ),
      ),
    ).toEqual(["2026-11-04 10"]);
    expect(
      prices(
        withoutRefusedImplicitPrices(
          [REFUSED, price("2026-11-04", "10")],
          new Set([REFUSED]),
          { "main.bean": `${PLUGIN}2026/11/04 price QAV 10.0 USD\n` },
          "main.bean",
        ),
      ),
    ).toEqual(["2026-11-04 10"]);
  });

  it("leaves a ledger without implicit_prices as it is", () => {
    const directives = [REFUSED, price("2026-11-04", "10")];
    expect(
      withoutRefusedImplicitPrices(
        directives,
        new Set([REFUSED]),
        { "main.bean": "" },
        "main.bean",
      ),
    ).toBe(directives);
  });

  // w31-routine/490 audit: malformed written price lines must not crash BigNumber.
  it.each([
    "2026-11-04 price QAV . USD",
    "2026-11-04 price QAV  USD",
    "2026-11-04 price QAV , USD",
    "2026-11-04 price QAV - USD",
  ])("ignores malformed price line %s without throwing", (badLine) => {
    expect(
      prices(
        withoutRefusedImplicitPrices(
          [REFUSED, price("2026-11-04", "10")],
          new Set([REFUSED]),
          { "main.bean": `${PLUGIN}${badLine}\n` },
          "main.bean",
        ),
      ),
    ).toEqual([]);
  });
});
