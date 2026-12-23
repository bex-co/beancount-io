import type { DirectiveJson, QueryResult } from "@rustledger/wasm";
import {
  atLotsOf,
  listsPrices,
  readsPrices,
  tradedLookupError,
  tradedPrices,
  unquotedValueError,
  withLinesAppended,
  withQuoteProbes,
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

describe("displaced quotes", () => {
  const displacedOf = (...directives: DirectiveJson[]) =>
    tradedPrices(directives).displaced;

  it("are the ones in force on a trade's day, once per day and pair", () => {
    expect(
      displacedOf(
        trade("2024-01-01", "QAX", { cost: "USD" }),
        price("2024-01-05", "QAX", "200.50", "USD"),
        trade("2024-01-10", "QAX", { cost: "USD" }),
        trade("2024-01-10", "QAX", { cost: "USD", price: "USD" }),
      ),
    ).toEqual([
      {
        date: "2024-01-10",
        account: "Assets:Broker",
        base: "QAX",
        number: "200.50",
        currency: "USD",
      },
    ]);
  });

  // The engine reads a directive before a trade of its day, in its direction.
  it("hold none for a day quoted the way it is traded", () => {
    const buy = trade("2024-01-10", "EUR", { price: "USD" });
    expect(displacedOf(price("2024-01-10", "EUR", "1.25", "USD"), buy)).toEqual(
      [],
    );
    expect(
      displacedOf(price("2024-01-10", "USD", "0.8", "EUR"), buy),
    ).toMatchObject([{ base: "EUR", number: "1.25", currency: "USD" }]);
  });
});

describe("withQuoteProbes", () => {
  it("includes last, beside the entry point, a file with and without the quote", () => {
    const { traded, quoted } = withQuoteProbes(
      { "books/main.bean": "a" },
      "books/main.bean",
      tradedPrices([
        price("2024-01-05", "QAX", "200", "USD"),
        trade("2024-01-10", "QAX", { cost: "USD" }),
      ]).displaced,
    );
    const main = 'a\ninclude "beancount-io-quote-probe"\n';
    const entry = '2024-01-10 * "beancount.io quote probe 0"\n';
    expect(traded).toEqual({
      "books/main.bean": main,
      "books/beancount-io-quote-probe": `${entry}  Assets:Broker  0 QAX\n`,
    });
    expect(quoted).toEqual({
      "books/main.bean": main,
      "books/beancount-io-quote-probe": `${entry}  Assets:Broker  0 QAX @ 200 USD\n`,
    });
  });
});

describe("tradedLookupError", () => {
  const answer = (...rows: unknown[][]) =>
    ({ columns: ["x"], rows, errors: [] }) as unknown as QueryResult;

  it("refuses two answers that differ, naming the postings form", () => {
    expect(
      tradedLookupError(answer(["150"]), answer(["200"]))!.errors[0],
    ).toMatchObject({
      severity: "error",
      message: expect.stringContaining("FROM #postings"),
    });
  });

  it.each([
    ["the same rows", answer(["200", null]), answer(["200", null])],
    [
      "one number, its zeros or its last divided digit apart",
      answer([{ number: "200" }, "0.9000000000000000000000000001"]),
      answer([{ number: "200.00" }, "0.900"]),
    ],
    [
      "PRINT rows apart in the probe alone",
      answer(['2024-01-10 * "beancount.io quote probe 0"\n  A  0 QAX\n']),
      answer(),
    ],
  ])("lets %s through", (_, traded, quoted) => {
    expect(tradedLookupError(traded, quoted)).toBeUndefined();
  });
});

describe("withLinesAppended", () => {
  it("writes them after the entry point's last line, moving none", () => {
    const files = { "main.bean": "a\nb", "other.bean": "c" };
    expect(
      withLinesAppended(files, "main.bean", ["2024-01-10 price QAX 200 USD"]),
    ).toEqual({
      "main.bean": "a\nb\n2024-01-10 price QAX 200 USD\n",
      "other.bean": "c",
    });
    expect(withLinesAppended(files, "main.bean", [])).toBe(files);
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

  it.each([
    "BALANCES",
    "BALANCES AT cost",
    "SELECT account WHERE narration = 'value(x) AT value'",
    "SELECT account /* AT value */",
    "SELECT date, amount FROM #prices",
    "PRINT",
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

describe("listsPrices", () => {
  it.each([
    "SELECT date, convert(amount, 'EUR') FROM #prices",
    "SELECT getprice('qax', 'usd') FROM \"prices\"",
    "SELECT value(1), date FROM entries",
    "SELECT getprice('QAX', 'USD', date) from /* all */ #Entries",
    "SELECT max(p) FROM (SELECT getprice('QAX', 'USD') AS p FROM #prices)",
    "PRINT FROM getprice('QAX', 'USD', date) > 1",
  ])("is so of %p", (query) => {
    expect(listsPrices(query)).toBe(true);
  });

  it.each([
    "SELECT getprice('QAX', 'USD')",
    "SELECT getprice('QAX', 'USD') FROM #postings WHERE narration = 'from #prices'",
    "SELECT getprice('QAX', 'USD') /* FROM #prices */ FROM #notes",
  ])("is not so of %p", (query) => {
    expect(listsPrices(query)).toBe(false);
  });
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
