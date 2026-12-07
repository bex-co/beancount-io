import type { DirectiveJson } from "@rustledger/wasm";
import type { JournalTransactionPublic } from "@/foundation/ledger-api-types";
import { commodityPairsWithPrices } from "../directives-report";
import { directiveToText, serializeDirective } from "../journal-serialize";
import { buildPriceMap } from "../price-map";
import {
  captureStockPerUnitFigures,
  markStockPerUnitFigures,
  restoreStockPerUnitFigures,
} from "../stock-per-unit";

/**
 * w31-routine/265: stock divides a `@@` total price and a `{{…}}` total cost in
 * Python's 28-significant-digit context. rustledger 0.24.0 keeps up to 29
 * digits and at most 28 places, and the journal showed the engine's figure.
 * The streams below are what the engine returns for `SOURCE` (WASM-free);
 * the expected figures are stock Beancount 3.2.3's for the same text, and the
 * live check is `scripts/stock-per-unit.ts`.
 */

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

const SOURCE = [
  'option "operating_currency" "USD"',
  '2024-01-01 open Assets:Broker "FIFO"',
  "2024-01-01 open Assets:Cash",
  "2024-01-01 open Assets:Fx",
  "2024-01-01 open Income:Gains",
  "",
  '2024-01-02 * "buy"',
  "  Assets:Broker  0.333 AAA {100 USD}",
  "  Assets:Broker  3 BBB {1 USD}",
  "  Assets:Cash  -36.3 USD",
  "",
  '2024-01-03 * "buy at a total cost"',
  "  Assets:Broker  6 CCC {{10.00 USD}}",
  "  Assets:Cash  -10.00 USD",
  "",
  '2024-01-04 * "a total cost and a total price"',
  "  Assets:Broker  0.7 DDD {{33.33 USD}} @@ 33.33 USD",
  "  Assets:Cash  -33.33 USD",
  "",
  '2024-01-05 * "a total price without a cost"',
  "  Assets:Fx  11 EUR @@ 1.01 USD",
  "  Assets:Fx  4 EUR @@ 10.00 USD",
  "  Assets:Fx  3 EUR @ 0.0333333333333333333333333333 USD",
  "  Assets:Cash  -11.11 USD",
  "",
  '2024-06-01 * "sell"',
  "  Assets:Broker  -0.333 AAA {} @@ 5.00 USD",
  "  Assets:Broker  -3 BBB {} @@ 0.10 USD",
  "  Assets:Broker  -6 CCC {} @ 2 USD",
  "  Assets:Cash  17.10 USD",
  "  Income:Gains",
  "",
].join("\n");

const usd = (account: string, number: string): Posting => ({
  account,
  units: { number, currency: "USD" },
});
const held = (
  number: string,
  currency: string,
  cost: Posting["cost"],
  price?: string,
): Posting => ({
  account: "Assets:Broker",
  units: { number, currency },
  cost,
  ...(price === undefined ? {} : { price: { number: price, currency: "USD" } }),
});
const perUnit = (value: string, date: string): Posting["cost"] => ({
  number: { kind: "per_unit", value },
  currency: "USD",
  date,
});
const fromTotal = (
  per_unit: string,
  total: string,
  date: string,
): Posting["cost"] => ({
  number: { kind: "per_unit_from_total", per_unit, total },
  currency: "USD",
  date,
});
const fx = (number: string, price: string): Posting => ({
  account: "Assets:Fx",
  units: { number, currency: "EUR" },
  price: { number: price, currency: "USD" },
});
const txn = (
  date: string,
  narration: string,
  postings: Posting[],
): Transaction => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings,
});

/** The engine's stream for `SOURCE`, fresh for each test. */
const stream = (): Transaction[] => [
  txn("2024-01-02", "buy", [
    held("0.333", "AAA", perUnit("100", "2024-01-02")),
    held("3", "BBB", perUnit("1", "2024-01-02")),
    usd("Assets:Cash", "-36.3"),
  ]),
  txn("2024-01-03", "buy at a total cost", [
    held(
      "6",
      "CCC",
      fromTotal("1.6666666666666666666666666667", "10.00", "2024-01-03"),
    ),
    usd("Assets:Cash", "-10.00"),
  ]),
  txn("2024-01-04", "a total cost and a total price", [
    held(
      "0.7",
      "DDD",
      fromTotal("47.614285714285714285714285714", "33.33", "2024-01-04"),
      "47.614285714285714285714285714",
    ),
    usd("Assets:Cash", "-33.33"),
  ]),
  txn("2024-01-05", "a total price without a cost", [
    fx("11", "0.0918181818181818181818181818"),
    fx("4", "2.50"),
    fx("3", "0.0333333333333333333333333333"),
    usd("Assets:Cash", "-11.11"),
  ]),
  txn("2024-06-01", "sell", [
    held(
      "-0.333",
      "AAA",
      perUnit("100", "2024-01-02"),
      "15.015015015015015015015015015",
    ),
    held(
      "-3",
      "BBB",
      perUnit("1", "2024-01-02"),
      "0.0333333333333333333333333333",
    ),
    held(
      "-6",
      "CCC",
      perUnit("1.6666666666666666666666666667", "2024-01-03"),
      "2",
    ),
    usd("Assets:Cash", "17.10"),
    usd("Income:Gains", "29.20"),
  ]),
];

/** Each journal posting as `[units, cost, price]`, by narration. */
const journal = (
  directives: readonly DirectiveJson[],
): Record<string, Array<Array<string | null>>> =>
  Object.fromEntries(
    directives.map((directive) => {
      const item = serializeDirective(directive) as JournalTransactionPublic;
      return [
        item.narration,
        item.postings.map((posting) => [
          posting.units.number,
          posting.cost?.number ?? null,
          posting.price?.number ?? null,
        ]),
      ];
    }),
  );

/** Stock Beancount 3.2.3's postings for `SOURCE` (`loader.load_file`). */
const STOCK = {
  buy: [
    ["0.333", "100", null],
    ["3", "1", null],
    ["-36.3", null, null],
  ],
  "buy at a total cost": [
    ["6", "1.666666666666666666666666667", null],
    ["-10.00", null, null],
  ],
  "a total cost and a total price": [
    ["0.7", "47.61428571428571428571428571", "47.61428571428571428571428571"],
    ["-33.33", null, null],
  ],
  "a total price without a cost": [
    ["11", null, "0.09181818181818181818181818182"],
    // A total that divides exactly, and a `@` price as written.
    ["4", null, "2.50"],
    ["3", null, "0.0333333333333333333333333333"],
    ["-11.11", null, null],
  ],
  sell: [
    ["-0.333", "100", "15.01501501501501501501501502"],
    ["-3", "1", "0.03333333333333333333333333333"],
    // The lot bought with a total, sold at its cost.
    ["-6", "1.666666666666666666666666667", "2"],
    ["17.10", null, null],
    ["29.20", null, null],
  ],
};

describe("stock's per-unit figure of a total (w31-routine/265)", () => {
  it("shows the journal stock's price and cost where the engine's differ", () => {
    const directives = stream();
    markStockPerUnitFigures(directives, { "main.bean": SOURCE }, "main.bean");
    expect(journal(directives)).toEqual(STOCK);
  });

  it("showed the engine's figures before the parse marked them", () => {
    const sell = journal(stream()).sell;
    expect(sell[0]).toEqual([
      "-0.333",
      "100",
      "15.015015015015015015015015015",
    ]);
    expect(sell[1]).toEqual(["-3", "1", "0.0333333333333333333333333333"]);
  });

  it("keeps the marks across the worker's structured clone", () => {
    const directives = stream();
    markStockPerUnitFigures(directives, { "main.bean": SOURCE }, "main.bean");
    const captured = captureStockPerUnitFigures(directives);
    const cloned = structuredClone(directives);
    expect(journal(cloned)).not.toEqual(STOCK);
    restoreStockPerUnitFigures(cloned, structuredClone(captured));
    expect(journal(cloned)).toEqual(STOCK);
  });

  it("keeps the stream's numbers, which the engine reads back", () => {
    const directives = stream();
    markStockPerUnitFigures(directives, { "main.bean": SOURCE }, "main.bean");
    const sell = directives[4]!;
    expect(sell.postings[0]!.price!.number).toBe(
      "15.015015015015015015015015015",
    );
    // A lot written at stock's cost would not match the sale booked from it
    // at the engine's.
    const text = [directives[1]!, sell].map((d) => directiveToText(d)).join("");
    expect(text).toContain(
      "6 CCC {1.6666666666666666666666666667 USD, 2024-01-03}",
    );
    expect(text).toContain(
      "-6 CCC {1.6666666666666666666666666667 USD, 2024-01-03} @ 2 USD",
    );
    expect(text).toContain("@ 15.015015015015015015015015015 USD");
  });

  it("leaves a split sale's legs at stock's price, divided by the line's units", () => {
    // `-0.666 AAA {} @@ 10.00 USD` over two 0.333 lots: the parse already
    // writes stock's per-unit price over the total (w31-routine/206).
    const source = [
      '2024-06-02 * "split"',
      "  Assets:Broker  -0.666 AAA {} @@ 10.00 USD",
      "  Assets:Cash  10.00 USD",
      "  Income:Gains",
      "",
    ].join("\n");
    const price = "15.01501501501501501501501502";
    const directives = [
      txn("2024-06-02", "split", [
        held("-0.333", "AAA", perUnit("100", "2024-01-02"), price),
        held("-0.333", "AAA", perUnit("100", "2024-01-03"), price),
        usd("Assets:Cash", "10.00"),
        usd("Income:Gains", "56.600"),
      ]),
    ];
    markStockPerUnitFigures(directives, { "main.bean": source }, "main.bean");
    expect(captureStockPerUnitFigures(directives)).toEqual([]);
    expect(journal(directives).split.map((posting) => posting[2])).toEqual([
      price,
      price,
      null,
      null,
    ]);
  });

  it("marks a total that leaves its currency out at a cost, which takes the cost's (w31-routine/300)", () => {
    const source = SOURCE.replace(
      "-0.333 AAA {} @@ 5.00 USD",
      "-0.333 AAA {} @@ 5.00",
    ).replace("-3 BBB {} @@ 0.10 USD", "-3 BBB {USD} @@ 0.10  ; total");
    const directives = stream();
    markStockPerUnitFigures(directives, { "main.bean": source }, "main.bean");
    expect(journal(directives).sell).toEqual(STOCK.sell);
  });

  it("marks nothing in a ledger without a total", () => {
    const directives = [
      txn("2024-01-02", "buy", [
        held(
          "3",
          "AAA",
          perUnit("33.333333333333333333333333333", "2024-01-02"),
        ),
        fx("3", "0.0333333333333333333333333333"),
        usd("Assets:Cash", "-100.10"),
      ]),
    ];
    const source = [
      '2024-01-02 * "buy"',
      "  Assets:Broker  3 AAA {33.333333333333333333333333333 USD}",
      "  Assets:Fx  3 EUR @ 0.0333333333333333333333333333 USD",
      "  Assets:Cash  -100.10 USD",
      "",
    ].join("\n");
    markStockPerUnitFigures(directives, { "main.bean": source }, "main.bean");
    expect(captureStockPerUnitFigures(directives)).toEqual([]);
  });
});

/**
 * w31-routine/377: stock's parser divides a `@@` total into its 28-digit per-unit
 * price, and `implicit_prices` draws that. The engine drew its own 29-digit
 * quotient, which the commodities, the journal's `Price` rows and the price
 * map read. The streams are the engine's for each source (the split sale's
 * after the parse writes stock's per-unit price over its total, w31-routine/206); the
 * expected prices are stock Beancount 3.2.3's.
 */
describe("the price implicit_prices draws from a total (w31-routine/377)", () => {
  type Price = Extract<DirectiveJson, { type: "price" }>;
  const price = (date: string, currency: string, number: string): Price => ({
    type: "price",
    date,
    currency,
    amount: { number, currency: "USD" },
  });
  const priced = (
    account: string,
    number: string,
    currency: string,
    at: string,
    cost?: Posting["cost"],
  ): Posting => ({
    account,
    units: { number, currency },
    ...(cost === undefined ? {} : { cost }),
    price: { number: at, currency: "USD" },
  });
  const prices = (directives: readonly DirectiveJson[]) =>
    directives.flatMap((directive) =>
      directive.type === "price"
        ? [
            [
              directive.date,
              directive.currency,
              (serializeDirective(directive) as { amount: { number: string } })
                .amount.number,
            ],
          ]
        : [],
    );

  const HEAD = [
    'option "operating_currency" "USD"',
    'plugin "beancount.plugins.implicit_prices"',
    "",
    "2026-08-01 open Assets:Fx",
    "2026-08-01 open Assets:Cash",
    "",
  ];
  const REPRO = [
    ...HEAD,
    '2026-08-20 * "total price"',
    "  Assets:Fx  257.43 QAFXR @@ 356.91 USD",
    "  Assets:Cash  -356.91 USD",
    "",
  ].join("\n");
  const ENGINE = "1.3864351474187157673930777299";
  const STOCK_PRICE = "1.386435147418715767393077730";
  const repro = (): DirectiveJson[] => [
    txn("2026-08-20", "total price", [
      priced("Assets:Fx", "257.43", "QAFXR", ENGINE),
      usd("Assets:Cash", "-356.91"),
    ]),
    price("2026-08-20", "QAFXR", ENGINE),
  ];

  it("gives the drawn price stock's quotient on the commodities, the journal and the price map", () => {
    const directives = markStockPerUnitFigures(
      repro(),
      { "main.bean": REPRO },
      "main.bean",
    );
    expect(prices(directives)).toEqual([["2026-08-20", "QAFXR", STOCK_PRICE]]);
    expect(commodityPairsWithPrices(directives, ["USD"])).toEqual([
      {
        base: "QAFXR",
        quote: "USD",
        prices: [{ date: "2026-08-20", value: STOCK_PRICE }],
      },
    ]);
    expect(
      buildPriceMap(directives)
        .getRate("QAFXR", "USD", "2026-08-20")
        ?.isEqualTo(STOCK_PRICE),
    ).toBe(true);
    // The posting keeps the engine's number, which the engine reads back.
    const transaction = directives[0] as Transaction;
    expect(transaction.postings[0]!.price!.number).toBe(ENGINE);
  });

  it("read the engine's 29 digits before the parse gave it stock's", () => {
    expect(prices(repro())).toEqual([["2026-08-20", "QAFXR", ENGINE]]);
    expect(
      commodityPairsWithPrices(repro(), ["USD"])[0]!.prices[0]!.value,
    ).toBe(ENGINE);
  });

  it("leaves a total that divides exactly, a split sale and a written price as stock reads them", () => {
    const source = [
      ...HEAD,
      '2026-08-01 open Assets:Broker "FIFO"',
      "2026-08-01 open Income:Gains",
      "",
      '2026-08-02 * "buy"',
      "  Assets:Broker  2 QAS {100 USD}",
      "  Assets:Broker  1 QAS {110 USD}",
      "  Assets:Broker  3 QAZ {{0.10 USD}}",
      "  Assets:Cash  -310.10 USD",
      "",
      '2026-08-20 * "total price"',
      "  Assets:Fx  257.43 QAFXR @@ 356.91 USD",
      "  Assets:Fx  4 QAEVN @@ 10.00 USD",
      "  Assets:Cash  -366.91 USD",
      "",
      `2026-08-20 price QAFXR ${ENGINE} USD`,
      "2026-08-20 price QAFXR 1.40 USD",
      "",
      '2026-08-21 * "split sale"',
      "  Assets:Broker  -3 QAS {} @@ 400 USD",
      "  Assets:Cash  400 USD",
      "  Income:Gains",
      "",
    ].join("\n");
    const split = "133.3333333333333333333333333";
    const directives = markStockPerUnitFigures(
      [
        txn("2026-08-02", "buy", [
          held("2", "QAS", perUnit("100", "2026-08-02")),
          held("1", "QAS", perUnit("110", "2026-08-02")),
          held(
            "3",
            "QAZ",
            fromTotal("0.0333333333333333333333333333", "0.10", "2026-08-02"),
          ),
          usd("Assets:Cash", "-310.10"),
        ]),
        price("2026-08-02", "QAS", "100"),
        price("2026-08-02", "QAS", "110"),
        price("2026-08-02", "QAZ", "0.0333333333333333333333333333"),
        txn("2026-08-20", "total price", [
          priced("Assets:Fx", "257.43", "QAFXR", ENGINE),
          priced("Assets:Fx", "4", "QAEVN", "2.50"),
          usd("Assets:Cash", "-366.91"),
        ]),
        price("2026-08-20", "QAFXR", ENGINE),
        price("2026-08-20", "QAFXR", "1.40"),
        price("2026-08-20", "QAFXR", ENGINE),
        price("2026-08-20", "QAEVN", "2.50"),
        txn("2026-08-21", "split sale", [
          priced(
            "Assets:Broker",
            "-2",
            "QAS",
            split,
            perUnit("100", "2026-08-02"),
          ),
          priced(
            "Assets:Broker",
            "-1",
            "QAS",
            split,
            perUnit("110", "2026-08-02"),
          ),
          usd("Assets:Cash", "400"),
          usd("Income:Gains", "-90"),
        ]),
        price("2026-08-21", "QAS", split),
      ],
      { "main.bean": source },
      "main.bean",
    );
    expect(prices(directives)).toEqual([
      ["2026-08-02", "QAS", "100"],
      ["2026-08-02", "QAS", "110"],
      // A total cost below 0.1, which the engine holds to 28 places.
      ["2026-08-02", "QAZ", "0.03333333333333333333333333333"],
      // The source writes the engine's very figure that day: which copy was
      // drawn is not known, so both stay.
      ["2026-08-20", "QAFXR", ENGINE],
      ["2026-08-20", "QAFXR", "1.40"],
      ["2026-08-20", "QAFXR", ENGINE],
      ["2026-08-20", "QAEVN", "2.50"],
      ["2026-08-21", "QAS", split],
    ]);
  });

  it("draws a figure once a day, as stock's plugin does", () => {
    // A `@` price written at stock's figure of the total draws the same key.
    const source = [
      ...HEAD,
      '2026-08-20 * "total price"',
      "  Assets:Fx  257.43 QAFXR @@ 356.91 USD",
      "  Assets:Cash  -356.91 USD",
      "",
      '2026-08-20 * "unit price"',
      `  Assets:Fx  1 QAFXR @ ${STOCK_PRICE} USD`,
      "  Assets:Cash",
      "",
    ].join("\n");
    const directives = markStockPerUnitFigures(
      [
        txn("2026-08-20", "total price", [
          priced("Assets:Fx", "257.43", "QAFXR", ENGINE),
          usd("Assets:Cash", "-356.91"),
        ]),
        txn("2026-08-20", "unit price", [
          priced("Assets:Fx", "1", "QAFXR", STOCK_PRICE),
          usd("Assets:Cash", `-${STOCK_PRICE}`),
        ]),
        price("2026-08-20", "QAFXR", ENGINE),
        price("2026-08-20", "QAFXR", STOCK_PRICE),
      ],
      { "main.bean": source },
      "main.bean",
    );
    expect(prices(directives)).toEqual([["2026-08-20", "QAFXR", STOCK_PRICE]]);
  });

  it("gives stock's figure to a quotient below 0.1 that dropped its trailing zeros", () => {
    // The engine holds 0.0061053138635434345471145390 and drops its last 0.
    const engine = "0.006105313863543434547114539";
    const stock = "0.006105313863543434547114539049";
    const source = [
      ...HEAD,
      '2024-11-20 * "total price"',
      "  Assets:Fx  714.132 GBP @@ 4.36 USD",
      "  Assets:Cash  -4.36 USD",
      "",
    ].join("\n");
    const fx = txn("2024-11-20", "total price", [
      priced("Assets:Fx", "714.132", "GBP", engine),
      usd("Assets:Cash", "-4.36"),
    ]);
    const directives = markStockPerUnitFigures(
      [fx, price("2024-11-20", "GBP", engine)],
      { "main.bean": source },
      "main.bean",
    );
    expect(prices(directives)).toEqual([["2024-11-20", "GBP", stock]]);
    expect(journal([fx])["total price"]![0]).toEqual(["714.132", null, stock]);
  });

  it("leaves the prices alone where the ledger draws none", () => {
    const source = REPRO.replace(
      'plugin "beancount.plugins.implicit_prices"',
      `2026-08-20 price QAFXR ${ENGINE} USD`,
    );
    const directives = repro();
    expect(
      markStockPerUnitFigures(directives, { "main.bean": source }, "main.bean"),
    ).toBe(directives);
    expect(prices(directives)).toEqual([["2026-08-20", "QAFXR", ENGINE]]);
  });
});
