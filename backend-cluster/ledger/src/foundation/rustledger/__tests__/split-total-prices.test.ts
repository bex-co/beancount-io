import type { DirectiveJson } from "@rustledger/wasm";
import {
  maySplitTotalPrice,
  withSplitTotalPrices,
} from "../split-total-prices";

/**
 * w31-routine/206: stock divides a `@@` total price by the posting's `|units|` before
 * booking, so every lot a sale books against keeps that one per-unit price.
 * rustledger 0.24.0 splits first and divides the total by each lot's units.
 * The booked streams below are what the engine returns (WASM-free); the live
 * check is `scripts/split-total-prices.ts`.
 */

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

const leg = (
  number: string,
  cost: string,
  date: string,
  price?: string,
  currency = "QARXT",
): Posting => ({
  account: "Assets:Broker",
  units: { number, currency },
  cost: { number: { kind: "per_unit", value: cost }, currency: "USD", date },
  ...(price === undefined ? {} : { price: { number: price, currency: "USD" } }),
});
const usd = (account: string, number: string): Posting => ({
  account,
  units: { number, currency: "USD" },
});
const sale = (postings: Posting[], date = "2026-11-04"): Transaction => ({
  type: "transaction",
  date,
  flag: "*",
  narration: "sell",
  tags: [],
  links: [],
  postings,
});

/** Two lots of QARXT, `2 {10 USD}` and `6 {12 USD}`, then `sold`. */
const ledger = (sold: string, cash = "60") =>
  [
    'option "operating_currency" "USD"',
    '2026-11-01 open Assets:Broker "FIFO"',
    "",
    '2026-11-02 * "buy one"',
    "  Assets:Broker  2 QARXT {10 USD}",
    "  Assets:Cash  -20 USD",
    "",
    '2026-11-03 * "buy two"',
    "  Assets:Broker  6 QARXT {12 USD}",
    "  Assets:Cash  -72 USD",
    "",
    '2026-11-04 * "sell"',
    `  Assets:Broker  ${sold}`,
    `  Assets:Cash  ${cash} USD`,
    "  Income:Gains",
    "",
  ].join("\n");

/** The engine's booking of a 2 + 2 sale, each lot priced `price`. */
const twoLegs = (price: string, gains = "-16") => [
  sale([
    leg("-2", "10", "2026-11-02", price),
    leg("-2", "12", "2026-11-03", price),
    usd("Assets:Cash", "60"),
    usd("Income:Gains", gains),
  ]),
];

const SALE_LINE = 12;
const saleLine = (text: string | undefined) => text?.split("\n")[SALE_LINE];

describe("withSplitTotalPrices", () => {
  it("writes stock's per-unit price over a total the engine split across lots", () => {
    const source = ledger("-4 QARXT {} @@ 60 USD");
    const files = { "main.bean": source };
    const written = withSplitTotalPrices(twoLegs("30"), files, "main.bean");
    expect(saleLine(written?.["main.bean"])).toBe(
      "  Assets:Broker  -4 QARXT {} @ 15 USD",
    );
    // No line moves, and no other line changes.
    const lines = written!["main.bean"]!.split("\n");
    const before = source.split("\n");
    expect(lines).toHaveLength(before.length);
    expect(lines.filter((line, at) => line !== before[at])).toHaveLength(1);
  });

  it("divides as Python's Decimal does: a 3 + 1 split, a total with decimals, one that does not end", () => {
    const threeAndOne = [
      sale([
        leg("-3", "10", "2026-11-02", "23.333333333333333333333333333"),
        leg("-1", "12", "2026-11-03", "70"),
        usd("Assets:Cash", "70"),
      ]),
    ];
    expect(
      saleLine(
        withSplitTotalPrices(
          threeAndOne,
          { "main.bean": ledger("-4 QARXT {} @@ 70 USD", "70") },
          "main.bean",
        )?.["main.bean"],
      ),
    ).toBe("  Assets:Broker  -4 QARXT {} @ 17.5 USD");
    expect(
      saleLine(
        withSplitTotalPrices(
          twoLegs("30.00"),
          { "main.bean": ledger("-4 QARXT {} @@ 60.00 USD") },
          "main.bean",
        )?.["main.bean"],
      ),
    ).toBe("  Assets:Broker  -4 QARXT {} @ 15.00 USD");
    const twoAndOne = [
      sale([
        leg("-2", "10", "2026-11-02", "35"),
        leg("-1", "12", "2026-11-03", "70"),
        usd("Assets:Cash", "70"),
      ]),
    ];
    expect(
      saleLine(
        withSplitTotalPrices(
          twoAndOne,
          { "main.bean": ledger("-3 QARXT {} @@ 70 USD", "70") },
          "main.bean",
        )?.["main.bean"],
      ),
    ).toBe("  Assets:Broker  -3 QARXT {} @ 23.33333333333333333333333333 USD");
  });

  it("keeps a comment, the cost spec and the line breaks as written", () => {
    const source = ledger(
      '-4 QARXT {"lot"} @@ (30 + 30) USD ; broker total',
    ).replace(/\n/gu, "\r\n");
    const written = withSplitTotalPrices(
      twoLegs("30"),
      { "main.bean": source },
      "main.bean",
    )!["main.bean"]!;
    expect(written.split("\r\n")[SALE_LINE]).toBe(
      '  Assets:Broker  -4 QARXT {"lot"} @ 15 USD ; broker total',
    );
    expect(written.match(/\r\n/gu)).toHaveLength(
      source.match(/\r\n/gu)!.length,
    );
    expect(written.replace(/\r\n/gu, "")).not.toContain("\n");
  });

  it("writes the cost's currency into a total that leaves it out (w31-routine/300)", () => {
    const source = ledger("-4 QARXT {} @@ (30 + 30)  ; broker");
    const written = withSplitTotalPrices(
      twoLegs("30"),
      { "main.bean": source.replace(/\n/gu, "\r\n") },
      "main.bean",
    )!["main.bean"]!;
    expect(written.split("\r\n")[SALE_LINE]).toBe(
      "  Assets:Broker  -4 QARXT {} @ 15 USD  ; broker",
    );
    expect(
      saleLine(
        withSplitTotalPrices(
          twoLegs("30.00"),
          { "main.bean": ledger("-4 QARXT {USD} @@ 60.00") },
          "main.bean",
        )?.["main.bean"],
      ),
    ).toBe("  Assets:Broker  -4 QARXT {USD} @ 15.00 USD");
    // Legs priced in another currency than their cost's are no such split.
    const otherCurrency = twoLegs("30").map((transaction) => ({
      ...transaction,
      postings: transaction.postings.map((posting) =>
        posting.price
          ? { ...posting, price: { ...posting.price, currency: "EUR" } }
          : posting,
      ),
    }));
    expect(
      withSplitTotalPrices(
        otherCurrency,
        { "main.bean": ledger("-4 QARXT {} @@ 60") },
        "main.bean",
      ),
    ).toBeUndefined();
  });

  it("finds the sale in an included file, and a short cover", () => {
    const files = {
      "main.bean": 'option "operating_currency" "USD"\ninclude "trades.bean"\n',
      "trades.bean": ledger("4 QARXT {} @@ 60 USD", "-60"),
    };
    const cover = [
      sale([
        leg("2", "10", "2026-11-02", "30"),
        leg("2", "12", "2026-11-03", "30"),
        usd("Assets:Cash", "-60"),
      ]),
    ];
    const written = withSplitTotalPrices(cover, files, "main.bean");
    expect(written?.["main.bean"]).toBe(files["main.bean"]);
    expect(saleLine(written?.["trades.bean"])).toBe(
      "  Assets:Broker  4 QARXT {} @ 15 USD",
    );
  });

  it("leaves a sale of one lot, a purchase, a per-unit price and an engine that divides first", () => {
    const files = (sold: string) => ({ "main.bean": ledger(sold) });
    // One lot: the engine's price is the total over the posting's units.
    expect(
      withSplitTotalPrices(
        [sale([leg("-2", "10", "2026-11-02", "30"), usd("Assets:Cash", "60")])],
        files("-2 QARXT {} @@ 60 USD"),
        "main.bean",
      ),
    ).toBeUndefined();
    // A purchase books one posting.
    expect(
      withSplitTotalPrices(
        [sale([leg("4", "15", "2026-11-04", "15"), usd("Assets:Cash", "-60")])],
        files("4 QARXT {15 USD} @@ 60 USD"),
        "main.bean",
      ),
    ).toBeUndefined();
    // `@` is per unit already, on every lot.
    expect(maySplitTotalPrice(files("-4 QARXT {} @ 15 USD"), "main.bean")).toBe(
      false,
    );
    expect(
      withSplitTotalPrices(
        twoLegs("15"),
        files("-4 QARXT {} @ 15 USD"),
        "main.bean",
      ),
    ).toBeUndefined();
    // An engine that divides the total before it splits, as stock does.
    expect(
      withSplitTotalPrices(
        twoLegs("15"),
        files("-4 QARXT {} @@ 60 USD"),
        "main.bean",
      ),
    ).toBeUndefined();
  });

  it("leaves lots of another account or commodity, and a sale its lots do not add up to", () => {
    const files = { "main.bean": ledger("-4 QARXT {} @@ 60 USD") };
    const elsewhere = (account: string, currency: string) => [
      sale([
        { ...leg("-2", "10", "2026-11-02", "30", currency), account },
        { ...leg("-2", "12", "2026-11-03", "30", currency), account },
        usd("Assets:Cash", "60"),
      ]),
    ];
    expect(
      withSplitTotalPrices(
        elsewhere("Assets:Other", "QARXT"),
        files,
        "main.bean",
      ),
    ).toBeUndefined();
    expect(
      withSplitTotalPrices(
        elsewhere("Assets:Broker", "QARYT"),
        files,
        "main.bean",
      ),
    ).toBeUndefined();
    // Another day's transaction is another sale.
    expect(
      withSplitTotalPrices(
        [{ ...twoLegs("30")[0]!, date: "2026-11-05" }],
        files,
        "main.bean",
      ),
    ).toBeUndefined();
    // 2 + 3 is not the 4 written.
    expect(
      withSplitTotalPrices(
        [
          sale([
            leg("-2", "10", "2026-11-02", "30"),
            leg("-3", "12", "2026-11-03", "20"),
            usd("Assets:Cash", "60"),
          ]),
        ],
        files,
        "main.bean",
      ),
    ).toBeUndefined();
  });
});
