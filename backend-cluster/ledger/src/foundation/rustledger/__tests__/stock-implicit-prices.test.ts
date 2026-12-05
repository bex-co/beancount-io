import type { DirectiveJson } from "@rustledger/wasm";
import { withStockImplicitPrices } from "../stock-implicit-prices";

/**
 * w31/365: stock's `implicit_prices` draws a posting's `@` price, else its
 * cost unless it reduces a position held at the very same cost (number,
 * currency, date, label) of the other sign, once per (date, currency, number,
 * quote). The streams below are booked as the parse holds them, `NONE` lots
 * dated; the engine's drawn prices are what the source does not write.
 */

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const lot = (
  units: string,
  cost: string,
  date: string,
  { price, label }: { price?: string; label?: string } = {},
): Posting => ({
  account: "Assets:Broker",
  units: { number: units, currency: "QA" },
  cost: {
    number: { kind: "per_unit", value: cost },
    currency: "USD",
    date,
    ...(label === undefined ? {} : { label }),
  },
  ...(price === undefined ? {} : { price: { number: price, currency: "USD" } }),
});
const transaction = (date: string, ...postings: Posting[]): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration: "trade",
  tags: [],
  links: [],
  postings,
});
const price = (date: string, number: string): DirectiveJson => ({
  type: "price",
  date,
  currency: "QA",
  amount: { number, currency: "USD" },
});

const PLUGIN = 'plugin "beancount.plugins.implicit_prices"\n';

const draw = (
  directives: DirectiveJson[],
  {
    source = PLUGIN,
    refused = new Set<DirectiveJson>(),
  }: { source?: string; refused?: Set<DirectiveJson> } = {},
) =>
  withStockImplicitPrices(
    directives,
    refused,
    { "main.bean": source },
    "main.bean",
  );

const listed = (directives: DirectiveJson[]) =>
  directives.map((directive) =>
    directive.type === "price"
      ? `${directive.date} price ${directive.amount.number}`
      : `${directive.date} ${directive.type}`,
  );

/** Buy at 100, sell at 100 @ 120, buy back at 100: each lot dated its day. */
const BUY = transaction("2026-08-03", lot("2", "100.00", "2026-08-03"));
const SELL = transaction(
  "2026-08-06",
  lot("-2", "100.00", "2026-08-06", { price: "120.00" }),
);
const BUY_BACK = transaction("2026-08-11", lot("2", "100.00", "2026-08-11"));

describe("withStockImplicitPrices", () => {
  it("draws the buy back the engine read as a reduction", () => {
    const drawn = draw([
      BUY,
      price("2026-08-03", "100.00"),
      SELL,
      price("2026-08-06", "120.00"),
      BUY_BACK,
    ]);
    expect(listed(drawn)).toEqual([
      "2026-08-03 transaction",
      "2026-08-03 price 100.00",
      "2026-08-06 transaction",
      "2026-08-06 price 120.00",
      "2026-08-11 transaction",
      "2026-08-11 price 100.00",
    ]);
  });

  it("returns the stream itself when the engine drew stock's prices", () => {
    const directives = [
      BUY,
      price("2026-08-03", "100.00"),
      SELL,
      price("2026-08-06", "120.00"),
      BUY_BACK,
      price("2026-08-11", "100"),
    ];
    expect(draw(directives)).toBe(directives);
  });

  it("drops the cost a sale at a lot's very cost and date drew", () => {
    const buy = transaction("2026-08-03", lot("3", "100", "2026-08-06"));
    const bought = price("2026-08-03", "100");
    const sale = transaction("2026-08-06", lot("-1", "100.00", "2026-08-06"));
    const drawn = draw([buy, bought, sale, price("2026-08-06", "100.00")]);
    expect(listed(drawn)).toEqual([
      "2026-08-03 transaction",
      "2026-08-03 price 100",
      "2026-08-06 transaction",
    ]);
    // A price both draw stays the engine's own.
    expect(drawn[1]).toBe(bought);
  });

  it("lists a day's prices in the order stock draws them, which decides its last quote", () => {
    // The engine drew the 150 from the second buy, after the sale's 100.
    const buy = transaction("2026-08-09", lot("3", "150", "2026-08-09"));
    const sale = transaction(
      "2026-08-09",
      lot("-3", "100", "2026-08-09", { price: "100" }),
    );
    const other = transaction("2026-08-09", {
      ...lot("3", "150", "2026-08-09"),
      account: "Assets:Other",
    });
    expect(
      listed(
        draw([
          buy,
          sale,
          other,
          price("2026-08-09", "100"),
          price("2026-08-09", "150"),
        ]),
      ),
    ).toEqual([
      "2026-08-09 transaction",
      "2026-08-09 transaction",
      "2026-08-09 transaction",
      "2026-08-09 price 150",
      "2026-08-09 price 100",
    ]);
  });

  it("reads a lot of another label as another position", () => {
    const buy = transaction(
      "2026-08-03",
      lot("3", "100", "2026-08-06", { label: "a" }),
    );
    const sale = transaction("2026-08-06", lot("-1", "100", "2026-08-06"));
    expect(
      listed(draw([buy, price("2026-08-03", "100"), sale])).filter((line) =>
        line.includes("price"),
      ),
    ).toEqual(["2026-08-03 price 100", "2026-08-06 price 100"]);
  });

  it("keeps a written price beside the one drawn", () => {
    const drawn = draw(
      [
        BUY,
        price("2026-08-03", "100.00"),
        SELL,
        price("2026-08-06", "120.00"),
        price("2026-08-11", "100.00"),
        BUY_BACK,
      ],
      { source: `${PLUGIN}2026-08-11 price QA 100.00 USD\n` },
    );
    expect(
      listed(drawn).filter((line) => line.startsWith("2026-08-11")),
    ).toEqual([
      "2026-08-11 price 100.00",
      "2026-08-11 transaction",
      "2026-08-11 price 100.00",
    ]);
  });

  it("leaves a day whose written number it cannot read as the engine drew it", () => {
    const directives = [
      BUY,
      price("2026-08-03", "100.00"),
      SELL,
      price("2026-08-06", "120.00"),
      BUY_BACK,
      price("2026-08-11", "50"),
    ];
    expect(
      draw(directives, {
        source: `${PLUGIN}2026-08-11 price QA (100 / 2) USD\n`,
      }),
    ).toBe(directives);
  });

  it("draws nothing from a refused transaction, nor counts its lots", () => {
    const refusedSale = transaction(
      "2026-08-06",
      lot("-2", "100.00", "2026-08-11"),
    );
    const drawn = draw(
      [BUY, price("2026-08-03", "100.00"), refusedSale, BUY_BACK],
      { refused: new Set([refusedSale]) },
    );
    expect(listed(drawn).filter((line) => line.includes("price"))).toEqual([
      "2026-08-03 price 100.00",
      "2026-08-11 price 100.00",
    ]);
  });

  it("draws a day's price before its documents and closes", () => {
    const close: DirectiveJson = {
      type: "close",
      date: "2026-08-11",
      account: "Assets:Other",
    };
    const next = transaction("2026-08-12", lot("1", "90", "2026-08-12"));
    expect(
      listed(
        draw([
          BUY,
          price("2026-08-03", "100.00"),
          SELL,
          price("2026-08-06", "120.00"),
          BUY_BACK,
          close,
          next,
          price("2026-08-12", "90"),
        ]),
      ).slice(4),
    ).toEqual([
      "2026-08-11 transaction",
      "2026-08-11 price 100.00",
      "2026-08-11 close",
      "2026-08-12 transaction",
      "2026-08-12 price 90",
    ]);
  });

  it("runs under auto, and not without implicit_prices", () => {
    const directives = [
      BUY,
      price("2026-08-03", "100.00"),
      SELL,
      price("2026-08-06", "120.00"),
      BUY_BACK,
    ];
    expect(
      draw(directives, { source: 'plugin "beancount.plugins.auto"\n' }),
    ).toHaveLength(6);
    expect(draw(directives, { source: "" })).toBe(directives);
  });
});
