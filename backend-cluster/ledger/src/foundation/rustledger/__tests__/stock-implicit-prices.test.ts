import type { DirectiveJson } from "@rustledger/wasm";
import { withStockImplicitPrices } from "../stock-implicit-prices";

/**
 * w31-routine/365: stock's `implicit_prices` draws a posting's `@` price, else its
 * cost unless it reduces a position held at the very same cost (number,
 * currency, date, label) of the other sign, once per (date, currency, number,
 * quote). w31-routine/368: stock lists each drawn price at its transaction's line,
 * among the day's written prices. The streams below are booked as the parse
 * holds them, `NONE` lots dated, a day's transactions in stock's order; the
 * engine's drawn prices are what the source does not write, listed after the
 * written ones.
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
    files = { "main.bean": source },
    refused = new Set<DirectiveJson>(),
    redraw = true,
  }: {
    source?: string;
    files?: Record<string, string>;
    refused?: Set<DirectiveJson>;
    redraw?: boolean;
  } = {},
) => withStockImplicitPrices(directives, refused, files, "main.bean", redraw);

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

  // w31-routine/490 audit: comma-only price text or unfilled empty posting units
  // must not crash BigNumber.
  it("ignores malformed comma-only price lines and unfilled posting units without throwing", () => {
    const directives = [
      BUY,
      price("2026-08-03", "100.00"),
      SELL,
      price("2026-08-06", "120.00"),
      transaction("2026-08-07", {
        account: "Assets:Broker",
        units: { number: "", currency: "QA" },
      }),
      BUY_BACK,
    ];
    expect(
      listed(
        draw(directives, {
          source: `${PLUGIN}2026-08-11 price QA , USD\n`,
        }),
      ).filter((line) => line.includes("price")),
    ).toEqual(["2026-08-03 price 100.00", "2026-08-06 price 120.00"]);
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

describe("withStockImplicitPrices, a day's order (w31-routine/368)", () => {
  /** Source lines for a buy of 2 QA at `cost` on 2026-08-03. */
  const buyLines = (cost: string, account = "Assets:Broker") => [
    '2026-08-03 * "Buy"',
    `  ${account}  2 QA {${cost} USD}`,
    "  Assets:Cash",
    "",
  ];
  const PRICE_LINE = "2026-08-03 price QA 110.00 USD";
  const bought = (cost: string, account = "Assets:Broker") =>
    transaction("2026-08-03", {
      ...lot("2", cost, "2026-08-03"),
      account,
    });
  const quotes = (directives: DirectiveJson[]) =>
    listed(directives).filter((line) => line.includes("price"));
  const reorder = (
    directives: DirectiveJson[],
    files: Record<string, string>,
    redraw = false,
  ) => draw(directives, { files, redraw });

  it("lists a price written below a same-day buy after the buy's, its last quote", () => {
    const buy = bought("100.00");
    const writtenPrice = price("2026-08-03", "110.00");
    const drawnPrice = price("2026-08-03", "100.00");
    const result = reorder([buy, writtenPrice, drawnPrice], {
      "main.bean": [PLUGIN, ...buyLines("100.00"), PRICE_LINE, ""].join("\n"),
    });
    expect(listed(result)).toEqual([
      "2026-08-03 transaction",
      "2026-08-03 price 100.00",
      "2026-08-03 price 110.00",
    ]);
    // The same objects, in another order.
    expect(result[1]).toBe(drawnPrice);
    expect(result[2]).toBe(writtenPrice);
  });

  it("returns the stream itself when the price is written above the buy", () => {
    const directives = [
      bought("100.00"),
      price("2026-08-03", "110.00"),
      price("2026-08-03", "100.00"),
    ];
    expect(
      reorder(directives, {
        "main.bean": [PLUGIN, PRICE_LINE, "", ...buyLines("100.00")].join("\n"),
      }),
    ).toBe(directives);
  });

  it("reads two files by line alone, as stock does", () => {
    const directives = () => [
      bought("100.00"),
      price("2026-08-03", "110.00"),
      price("2026-08-03", "100.00"),
    ];
    const main = [PLUGIN, 'include "prices.bean"', "", ...buyLines("100.00")];
    // The buy on line 4 of main.bean; the price on line 11, then on line 1.
    expect(
      quotes(
        reorder(directives(), {
          "main.bean": main.join("\n"),
          "prices.bean": `${"\n".repeat(10)}${PRICE_LINE}\n`,
        }),
      ),
    ).toEqual(["2026-08-03 price 100.00", "2026-08-03 price 110.00"]);
    const above = directives();
    expect(
      reorder(above, {
        "main.bean": main.join("\n"),
        "prices.bean": `${PRICE_LINE}\n`,
      }),
    ).toBe(above);
  });

  it("lists the prices of two buys in two files by their lines", () => {
    // The stream holds the buy on line 1 of other.bean first, as stock
    // sorts it; the engine drew in load order, main.bean's first.
    const there = bought("120.00", "Assets:Other");
    const here = bought("100.00");
    expect(
      quotes(
        reorder(
          [
            there,
            here,
            price("2026-08-03", "100.00"),
            price("2026-08-03", "120.00"),
          ],
          {
            "main.bean": [
              PLUGIN,
              'include "other.bean"',
              "",
              ...buyLines("100.00"),
            ].join("\n"),
            "other.bean": buyLines("120.00", "Assets:Other").join("\n"),
          },
        ),
      ),
    ).toEqual(["2026-08-03 price 120.00", "2026-08-03 price 100.00"]);
  });

  it("leaves two buys in one file, which the engine draws in stock's order", () => {
    const directives = [
      bought("100.00"),
      bought("120.00", "Assets:Other"),
      price("2026-08-03", "100.00"),
      price("2026-08-03", "120.00"),
    ];
    expect(
      reorder(directives, {
        "main.bean": [
          PLUGIN,
          ...buyLines("100.00"),
          ...buyLines("120.00", "Assets:Other"),
        ].join("\n"),
      }),
    ).toBe(directives);
  });

  it("leaves a day whose drawn prices stock does not draw, outside NONE", () => {
    // A sale at the lot's very cost and date draws nothing in stock; the
    // engine's set stays as it drew it.
    const buy = transaction("2026-08-03", lot("3", "100", "2026-08-06"));
    const sale = transaction("2026-08-06", lot("-1", "100", "2026-08-06"));
    const directives = [
      buy,
      price("2026-08-03", "100"),
      sale,
      price("2026-08-06", "110.00"),
      price("2026-08-06", "100"),
    ];
    expect(
      reorder(directives, {
        "main.bean": [
          PLUGIN,
          '2026-08-03 * "Buy"',
          "  Assets:Broker  3 QA {100 USD, 2026-08-06}",
          "  Assets:Cash",
          "",
          '2026-08-06 * "Sell"',
          "  Assets:Broker  -1 QA {100 USD}",
          "  Assets:Cash",
          "",
          "2026-08-06 price QA 110.00 USD",
        ].join("\n"),
      }),
    ).toBe(directives);
  });

  it("leaves a price of another pair where it is", () => {
    const directives = [
      bought("100.00"),
      { ...price("2026-08-03", "7"), currency: "QB" } as DirectiveJson,
      price("2026-08-03", "100.00"),
    ];
    expect(
      reorder(directives, {
        "main.bean": [
          PLUGIN,
          ...buyLines("100.00"),
          "2026-08-03 price QB 7 USD",
        ].join("\n"),
      }),
    ).toBe(directives);
  });

  it("leaves a day whose written number it cannot read, or whose buys it cannot place", () => {
    const directives = [
      bought("100.00"),
      price("2026-08-03", "110"),
      price("2026-08-03", "100.00"),
    ];
    expect(
      reorder(directives, {
        "main.bean": [
          PLUGIN,
          ...buyLines("100.00"),
          "2026-08-03 price QA (220 / 2) USD",
        ].join("\n"),
      }),
    ).toBe(directives);
    const unplaced = [
      bought("100.00"),
      price("2026-08-03", "110.00"),
      price("2026-08-03", "100.00"),
    ];
    expect(reorder(unplaced, { "main.bean": `${PLUGIN}${PRICE_LINE}\n` })).toBe(
      unplaced,
    );
  });

  it("lists a NONE buy back's drawn price before a price written below it", () => {
    // The engine drew nothing from the buy back (w31-routine/365).
    const writtenPrice = price("2026-08-11", "110.00");
    expect(
      quotes(
        draw(
          [
            BUY,
            price("2026-08-03", "100.00"),
            SELL,
            price("2026-08-06", "120.00"),
            BUY_BACK,
            writtenPrice,
          ],
          {
            source: [
              PLUGIN,
              '2026-08-03 * "Buy"',
              "  Assets:Broker  2 QA {100.00 USD}",
              "  Assets:Cash",
              "",
              '2026-08-06 * "Sell"',
              "  Assets:Broker  -2 QA {100.00 USD} @ 120.00 USD",
              "  Assets:Cash",
              "",
              '2026-08-11 * "Buy back"',
              "  Assets:Broker  2 QA {100.00 USD}",
              "  Assets:Cash",
              "",
              "2026-08-11 price QA 110.00 USD",
            ].join("\n"),
          },
        ),
      ),
    ).toEqual([
      "2026-08-03 price 100.00",
      "2026-08-06 price 120.00",
      "2026-08-11 price 100.00",
      "2026-08-11 price 110.00",
    ]);
  });
});
