import type { DirectiveJson } from "@rustledger/wasm";
import {
  priceKey,
  sourceMayDrawOtherPrices,
  withStockDrawnFigures,
  withStockImplicitPrices,
} from "../stock-implicit-prices";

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

  it.each([
    ["date-glued price", "2026-08-03price QA 110.00 USD"],
    ["glued amount", "2026-08-03 price QA 110.00USD"],
    ["all-glued price", "2026-08-03priceQA 110.00USD"],
    ["unary plus glued to currency", "2026-08-03 price QA+110.00USD"],
    ["comment glued to quote currency", "2026-08-03priceQA 110.00USD;close"],
    ["slash unpadded date-glued price", "2026/8/3price QA 110.00USD"],
    [
      "extended zero-padded date-glued price",
      "02026-008-003price QA 110.00USD",
    ],
    ["standalone indented price", "  2026-08-03price QA 110.00USD"],
    ["syntax-recovered price", "#TODO 2026-08-03price QA 110.00USD"],
  ])("orders %s after a same-day buy (w31-routine/579)", (_, priceLine) => {
    const buy = bought("100.00");
    const writtenPrice = price("2026-08-03", "110.00");
    const drawnPrice = price("2026-08-03", "100.00");
    const result = reorder([buy, writtenPrice, drawnPrice], {
      "main.bean": [PLUGIN, ...buyLines("100.00"), priceLine, ""].join("\n"),
    });
    expect(listed(result)).toEqual([
      "2026-08-03 transaction",
      "2026-08-03 price 100.00",
      "2026-08-03 price 110.00",
    ]);
    expect(result[1]).toBe(drawnPrice);
    expect(result[2]).toBe(writtenPrice);
  });

  it("orders a BOM-prefixed price written on line 1 of an included file (w31-routine/579)", () => {
    const buy = bought("100.00");
    const writtenPrice = price("2026-08-03", "110.00");
    const drawnPrice = price("2026-08-03", "100.00");
    const main = [PLUGIN, 'include "prices.bean"', "", ...buyLines("100.00")];
    // BOM-prefixed price on line 1 sits above the buy on line 4 of main.bean.
    expect(
      reorder([buy, writtenPrice, drawnPrice], {
        "main.bean": main.join("\n"),
        "prices.bean": "\uFEFF2026-08-03priceQA 110.00USD\n",
      }),
    ).toEqual([buy, writtenPrice, drawnPrice]);
    // BOM-prefixed buy on line 1 sits above the price on line 5 of main.bean.
    const result = reorder([buy, writtenPrice, drawnPrice], {
      "main.bean": [
        `\uFEFF${PLUGIN.trim()}`,
        ...buyLines("100.00"),
        "2026-08-03priceQA 110.00USD",
      ].join("\n"),
    });
    expect(quotes(result)).toEqual([
      "2026-08-03 price 100.00",
      "2026-08-03 price 110.00",
    ]);
  });

  it("orders glued futures and single-letter currency prices (w31-routine/579)", () => {
    const futuresBuy: DirectiveJson = {
      type: "transaction",
      date: "2026-08-03",
      flag: "*",
      narration: "futures",
      tags: [],
      links: [],
      postings: [
        {
          account: "Assets:Broker",
          units: { number: "1", currency: "/CL" },
          cost: {
            number: { kind: "per_unit", value: "100" },
            currency: "USD",
            date: "2026-08-03",
          },
        },
      ],
    };
    const futuresWritten: DirectiveJson = {
      type: "price",
      date: "2026-08-03",
      currency: "/CL",
      amount: { number: "110", currency: "USD" },
    };
    const futuresDrawn: DirectiveJson = {
      type: "price",
      date: "2026-08-03",
      currency: "/CL",
      amount: { number: "100", currency: "USD" },
    };
    expect(
      quotes(
        reorder([futuresBuy, futuresWritten, futuresDrawn], {
          "main.bean": [
            PLUGIN,
            '2026-08-03 * "futures"',
            "  Assets:Broker 1 /CL {100 USD}",
            "  Assets:Cash",
            "2026-08-03price/CL 110USD",
          ].join("\n"),
        }),
      ),
    ).toEqual(["2026-08-03 price 100", "2026-08-03 price 110"]);

    const singleBuy: DirectiveJson = {
      type: "transaction",
      date: "2026-08-03",
      flag: "*",
      narration: "single",
      tags: [],
      links: [],
      postings: [
        {
          account: "Assets:Broker",
          units: { number: "1", currency: "X" },
          cost: {
            number: { kind: "per_unit", value: "100" },
            currency: "Y",
            date: "2026-08-03",
          },
        },
      ],
    };
    const singleWritten: DirectiveJson = {
      type: "price",
      date: "2026-08-03",
      currency: "X",
      amount: { number: "110", currency: "Y" },
    };
    const singleDrawn: DirectiveJson = {
      type: "price",
      date: "2026-08-03",
      currency: "X",
      amount: { number: "100", currency: "Y" },
    };
    expect(
      quotes(
        reorder([singleBuy, singleWritten, singleDrawn], {
          "main.bean": [
            PLUGIN,
            '2026-08-03 * "single"',
            "  Assets:Broker 1 X {100 Y}",
            "  Assets:Cash",
            "2026-08-03priceX 110Y",
          ].join("\n"),
        }),
      ),
    ).toEqual(["2026-08-03 price 100", "2026-08-03 price 110"]);
  });

  it("preserves a date-glued written price under NONE booking instead of deleting it (w31-routine/579)", () => {
    const buy = transaction("2026-09-04", lot("2", "100", "2026-09-04"));
    const sell = transaction(
      "2026-09-05",
      lot("-2", "100", "2026-09-05", { price: "120" }),
    );
    const buyBack = transaction("2026-09-05", lot("2", "100", "2026-09-05"));
    const writtenPrice = price("2026-09-05", "110");
    const drawn = draw(
      [
        buy,
        price("2026-09-04", "100"),
        sell,
        buyBack,
        writtenPrice,
        price("2026-09-05", "120"),
      ],
      {
        source: [
          'option "booking_method" "NONE"',
          PLUGIN.trim(),
          '2026-09-04 * "Buy"',
          "  Assets:Broker  2 QA {100 USD}",
          "  Assets:Cash",
          '2026-09-05 * "Sell"',
          "  Assets:Broker  -2 QA {100 USD} @ 120 USD",
          "  Assets:Cash",
          '2026-09-05 * "Buy back"',
          "  Assets:Broker  2 QA {100 USD}",
          "  Assets:Cash",
          "2026-09-05price QA 110 USD",
        ].join("\n"),
      },
    );
    expect(quotes(drawn)).toEqual([
      "2026-09-04 price 100",
      "2026-09-05 price 120",
      "2026-09-05 price 110",
    ]);
    expect(drawn.at(-1)).toBe(writtenPrice);
  });

  it("leaves glued expression and malformed trailing-comma prices unread without misparsing (w31-routine/579)", () => {
    const directives = [
      bought("100.00"),
      price("2026-08-03", "110"),
      price("2026-08-03", "100.00"),
    ];
    for (const line of [
      "2026-08-03price QA (100+10)USD",
      "2026-08-03 price QA 100+10USD",
      "2026-08-03 price QA(100+10) USD",
      "2026-08-03 price QA 110,USD",
    ]) {
      expect(
        reorder(directives, {
          "main.bean": [PLUGIN, ...buyLines("100.00"), line].join("\n"),
        }),
      ).toBe(directives);
    }
  });
});

describe("withStockDrawnFigures (w31-routine/579)", () => {
  it("keeps a date-glued / glued-amount written price at its written figure", () => {
    const engineNumber = "1.3864351474187157673930777299";
    const stockNumber = "1.386435147418715767393077730";
    const writtenPrice = price("2026-09-05", engineNumber);
    const drawnPrice = price("2026-09-05", engineNumber);
    const figures = new Map([
      [priceKey("2026-09-05", "QA", engineNumber, "USD"), stockNumber],
    ]);
    const result = withStockDrawnFigures(
      [writtenPrice, drawnPrice],
      figures,
      { "main.bean": `${PLUGIN}2026-09-05priceQA ${engineNumber}USD\n` },
      "main.bean",
    );
    expect(result).toHaveLength(2);
    expect(
      (result[0] as Extract<DirectiveJson, { type: "price" }>).amount.number,
    ).toBe(engineNumber);
    expect(
      (result[1] as Extract<DirectiveJson, { type: "price" }>).amount.number,
    ).toBe(engineNumber);
  });
});

describe("sourceMayDrawOtherPrices (w31-routine/579)", () => {
  it.each([
    [
      "date-glued transaction + spaced price",
      '2026-09-05*"Buy"\n  Assets:Broker 2 HOOL {100 USD}\n  Assets:Cash\n2026-09-05 price HOOL 110 USD\n',
    ],
    [
      "date-glued txn keyword + spaced price",
      '2026-09-05txn"Buy"\n  Assets:Broker 2 HOOL {100 USD}\n  Assets:Cash\n2026-09-05 price HOOL 110 USD\n',
    ],
    [
      "spaced transaction + date-glued price",
      '2026-09-05 * "Buy"\n  Assets:Broker 2 HOOL {100 USD}\n  Assets:Cash\n2026-09-05price HOOL 110 USD\n',
    ],
    [
      "spaced transaction + all-glued price",
      '2026-09-05 * "Buy"\n  Assets:Broker 2 HOOL {100 USD}\n  Assets:Cash\n2026-09-05priceHOOL 110USD\n',
    ],
    [
      "BOM transaction + standalone indented date-glued price",
      '2026-09-05*"Buy"\n  Assets:Broker 2 HOOL {100 USD}\n  Assets:Cash\n\n  2026-09-05price HOOL 110USD\n',
    ],
    [
      "slash/unpadded date-glued txn + extended zero-padded price",
      '2026/9/5*"Buy"\n  Assets:Broker 2 HOOL {100 USD}\n  Assets:Cash\n02026-009-005priceHOOL 110USD\n',
    ],
  ])("returns true for %s", (_, body) => {
    expect(
      sourceMayDrawOtherPrices(
        { "main.bean": `\uFEFF${PLUGIN}${body}` },
        "main.bean",
      ),
    ).toBe(true);
  });

  it("returns false when a date-glued transaction and date-glued price are on different days", () => {
    expect(
      sourceMayDrawOtherPrices(
        {
          "main.bean": `${PLUGIN}2026-09-04*"Buy"\n  Assets:Broker 2 HOOL {100 USD}\n  Assets:Cash\n2026-09-05priceHOOL 110USD\n`,
        },
        "main.bean",
      ),
    ).toBe(false);
  });
});
