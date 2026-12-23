import type { DirectiveJson, QueryResult } from "@rustledger/wasm";
import {
  atLotsOf,
  readsPrices,
  tradedPrices,
  unquotedValueError,
  withQuotesRestated,
} from "../traded-prices";
import { scaled } from "./growth";

// w6/m14: the engine values at a trade newer than the last `price`, stock at
// the `price` directives alone. `scripts/traded-prices.ts` pins the answers.

const price = (
  date: string,
  currency: string,
  number: string,
  quote: string,
): DirectiveJson => ({
  type: "price",
  date,
  currency,
  amount: { number, currency: quote },
});

const trade = (
  date: string,
  currency: string,
  at: { cost?: string; price?: string },
): DirectiveJson =>
  ({
    type: "transaction",
    date,
    flag: "*",
    narration: "",
    tags: [],
    links: [],
    postings: [
      {
        account: "Assets:Broker",
        units: { number: "10", currency },
        ...(at.cost ? { cost: { number: "150", currency: at.cost } } : {}),
        ...(at.price ? { price: { number: "150", currency: at.price } } : {}),
      },
      { account: "Assets:Cash", units: { number: "-1500", currency: "USD" } },
    ],
  }) as unknown as DirectiveJson;

describe("tradedPrices", () => {
  it("restates the quote in force on each trade's day, once", () => {
    const { restated, unquoted } = tradedPrices([
      price("2024-01-05", "QAX", "200.50", "USD"),
      trade("2024-01-10", "QAX", { cost: "USD" }),
      trade("2024-01-10", "QAX", { cost: "USD", price: "USD" }),
      price("2024-02-01", "QAX", "210", "USD"),
      trade("2024-02-10", "QAX", { price: "USD" }),
    ]);
    expect(restated).toEqual([
      "2024-01-10 price QAX 200.50 USD",
      "2024-02-10 price QAX 210 USD",
    ]);
    expect(unquoted.size).toBe(0);
  });

  it("restates an inverse quote the way the trade is priced", () => {
    expect(
      tradedPrices([
        price("2024-01-05", "USD", "0.8", "EUR"),
        trade("2024-01-10", "EUR", { price: "USD" }),
      ]).restated,
    ).toEqual([
      "2024-01-10 price EUR 1.25 USD",
      "2024-01-11 price USD 0.8 EUR",
    ]);
  });

  // Rounded to 28 digits it divides back to 0.9000000000000000000000000001.
  it("divides an inverse quote to every place the engine holds", () => {
    expect(
      tradedPrices([
        price("2024-01-05", "USD", "0.90", "EUR"),
        trade("2024-01-10", "EUR", { price: "USD" }),
      ]).restated,
    ).toEqual([
      "2024-01-10 price EUR 1.1111111111111111111111111111 USD",
      "2024-01-11 price USD 0.90 EUR",
    ]);
  });

  it("restores the written quote after the last of a run of trade days", () => {
    expect(
      tradedPrices([
        price("2024-01-05", "USD", "0.8", "EUR"),
        trade("2024-01-10", "EUR", { price: "USD" }),
        trade("2024-01-11", "EUR", { price: "USD" }),
      ]).restated,
    ).toEqual([
      "2024-01-10 price EUR 1.25 USD",
      "2024-01-11 price EUR 1.25 USD",
      "2024-01-12 price USD 0.8 EUR",
    ]);
  });

  it.each([
    ["USD", "0.5", "EUR"],
    ["EUR", "2", "USD"],
  ])("restores none on a day the ledger quotes %s itself", (base, n, quote) => {
    expect(
      tradedPrices([
        price("2024-01-05", "USD", "0.8", "EUR"),
        trade("2024-01-10", "EUR", { price: "USD" }),
        price("2024-01-11", base, n, quote),
      ]).restated,
    ).toEqual(["2024-01-10 price EUR 1.25 USD"]);
  });

  it("restores none past the last date a ledger can write", () => {
    expect(
      tradedPrices([
        price("2024-01-05", "USD", "0.8", "EUR"),
        trade("9999-12-31", "EUR", { price: "USD" }),
      ]).restated,
    ).toEqual(["9999-12-31 price EUR 1.25 USD"]);
  });

  it("restates nothing before the first quote", () => {
    const { restated, unquoted } = tradedPrices([
      trade("2024-01-01", "QAX", { cost: "USD" }),
      price("2024-01-05", "QAX", "200", "USD"),
    ]);
    expect(restated).toEqual([]);
    expect(unquoted.size).toBe(0);
  });

  it("names a lot's commodity no directive quotes in its cost currency", () => {
    const { restated, unquoted } = tradedPrices([
      price("2024-01-05", "QAX", "200", "EUR"),
      trade("2024-01-10", "QAX", { cost: "USD" }),
      // Without a cost, stock's value() converts nothing.
      trade("2024-01-10", "GBP", { price: "USD" }),
    ]);
    expect(restated).toEqual([]);
    expect(unquoted).toEqual(new Map([["QAX", new Set(["USD"])]]));
  });
});

describe("withQuotesRestated", () => {
  it("writes them after the entry point's last line, moving none", () => {
    const files = { "main.bean": "a\nb", "other.bean": "c" };
    expect(
      withQuotesRestated(files, "main.bean", ["2024-01-10 price QAX 200 USD"]),
    ).toEqual({
      "main.bean": "a\nb\n2024-01-10 price QAX 200 USD\n",
      "other.bean": "c",
    });
    expect(withQuotesRestated(files, "main.bean", [])).toBe(files);
  });
});

describe("readsPrices", () => {
  it.each([
    "BALANCES AT value",
    "JOURNAL 'Assets:Broker' at\n value",
    "SELECT value(position)",
    "SELECT account, convert (sum(position), 'USD') GROUP BY account",
    "SELECT getprice('QAX', 'USD') FROM #postings",
  ])("is so of %p", (query) => {
    expect(readsPrices(query)).toBe(true);
  });

  // A restated quote would show in a table of the directives.
  it.each([
    "BALANCES",
    "BALANCES AT cost",
    "SELECT account WHERE narration = 'value(x) AT value'",
    "SELECT account /* AT value */",
    "SELECT date, convert(amount, 'EUR') FROM #prices",
    "SELECT convert(amount, 'EUR') FROM \"prices\"",
    "SELECT value(1), date FROM entries",
    "PRINT FROM value(position) > 1",
  ])("is not so of %p", (query) => {
    expect(readsPrices(query)).toBe(false);
  });

  // Two blank runs side by side took five seconds at the 100 KB query cap.
  it.each(["FROM", "value", "AT"])(
    "reads a run of blanks after %s in linear time",
    async (word) => {
      const { ms, limit } = await scaled(100_000, (size) =>
        readsPrices(`SELECT value(position) ${word}${" ".repeat(size)}x`),
      );
      expect(ms).toBeLessThan(limit);
    },
  );
});

describe("atLotsOf", () => {
  it.each([
    ["BALANCES AT value", "BALANCES "],
    [
      "JOURNAL 'AT value' AT  VALUE FROM year = 2024",
      "JOURNAL 'AT value'  FROM year = 2024",
    ],
    ["balances /* at value */ at value", "balances /* at value */ "],
  ])("writes %p without AT value", (query, expected) => {
    expect(atLotsOf(query)).toBe(expected);
  });

  it.each(["BALANCES AT cost", "SELECT value(position)", "BALANCES"])(
    "reads no AT value in %p",
    (query) => {
      expect(atLotsOf(query)).toBeUndefined();
    },
  );
});

describe("unquotedValueError", () => {
  /** A `BALANCES` answer without `AT value`: `QAX`, or `QAX@USD` at a cost. */
  const lots = (...positions: string[]) =>
    ({
      columns: ["account", "sum(position)"],
      rows: positions.map((position) => {
        const [currency, cost] = position.split("@");
        return [
          "Assets:Broker",
          {
            positions: [
              {
                units: { number: "10", currency },
                ...(cost
                  ? { cost: { number: "150", currency: cost, date: null } }
                  : {}),
              },
            ],
          },
        ];
      }),
      errors: [],
    }) as unknown as QueryResult;
  const unquoted = new Map([["QAX", new Set(["USD"])]]);

  // The dashboard's feedback reads the commodities alone (w6/m14).
  it("refuses an answer that holds a lot at an unquoted cost, naming it", () => {
    const refused = unquotedValueError(
      "balances AT value",
      lots("USD", "QAX@USD"),
      unquoted,
    );
    expect(refused).toMatchObject({ columns: [], rows: [] });
    expect(refused!.errors[0]).toMatchObject({
      severity: "error",
      phase: "query",
      message: expect.stringContaining(
        "BALANCES … AT value needs a price for QAX:",
      ),
    });
  });

  // Stock and the engine leave a position without a cost in units, and both
  // read a quoted cost currency's price directives.
  it.each([
    ["the commodity held without a cost", ["QAX", "USD"]],
    ["a lot at a cost currency that is quoted", ["QAX@EUR"]],
    ["a lot whose cost is in the unquoted commodity", ["STOCK@QAX"]],
  ])("lets %s through", (_, positions) => {
    expect(
      unquotedValueError(
        "JOURNAL 'Cash' AT value",
        lots(...positions),
        unquoted,
      ),
    ).toBeUndefined();
  });
});
