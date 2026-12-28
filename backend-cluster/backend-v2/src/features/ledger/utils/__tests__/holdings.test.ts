import { BadUserInputError } from "@/shared/errors";
import {
  composeHoldings,
  HOLDINGS_PRICES_QUERY,
  holdingsDetailQuery,
  resolveHoldingsConversion,
  valueHoldingRows,
} from "../holdings";

const COLUMNS = [
  "account",
  "currency",
  "cost_currency",
  "units",
  "book_value",
  "price",
  "conv_rate",
];

type Cell = string | number | boolean | null | Record<string, unknown>;

const row = (
  account: string,
  currency: string,
  held: string,
  units: Cell,
  book: Cell,
  price: Cell,
  rate: Cell = "",
): Cell[] => [account, currency, held, units, book, price, rate];

const map = (currency: string, number: string): Record<string, string> => ({
  [currency]: number,
});

const base = {
  columns: COLUMNS,
  groupBy: "account" as const,
  account: undefined,
  roots: ["Assets", "Liabilities", "Equity", "Income", "Expenses"],
  positionRoots: ["Assets", "Liabilities"],
  conversionTarget: null,
  asOf: "2026-10-25",
};

describe("holdingsDetailQuery", () => {
  it("asks the engine for units and cost only, never for a price", () => {
    const query = holdingsDetailQuery();
    expect(query).toContain("units(sum(position)) AS units");
    expect(query).toContain("cost(sum(position)) AS book_value");
    // One row per lot, so a sold lot is told apart from a long and a short
    // lot that net to zero (w1/292).
    expect(query).toContain(
      "GROUP BY account, currency, cost_currency, cost_number, cost_date, cost_label",
    );
    // The engine's value() and getprice() include prices implied by `@`
    // annotations, which no statement uses (w1/229).
    expect(query).not.toMatch(/value\(|getprice|conv_rate/);
  });

  it("reads the price directives from the prices table", () => {
    // The quote currency rides beside the amount: the shell drops a zero
    // amount from its cell (w1/292).
    expect(HOLDINGS_PRICES_QUERY).toBe(
      "SELECT date, currency, amount, currency(amount) AS quote FROM prices ORDER BY date",
    );
  });
});

describe("valueHoldingRows", () => {
  const DETAIL = [
    "account",
    "currency",
    "cost_currency",
    "units",
    "book_value",
  ];
  const qax = (units = "6", basis = "74.04"): Cell[] => [
    "Assets:Broker",
    "QAX",
    "USD",
    map("QAX", units),
    map("USD", basis),
  ];
  const value = (
    prices: Cell[][],
    rows: Cell[][] = [qax()],
    conversionTarget: string | null = null,
  ) =>
    valueHoldingRows({
      columns: DETAIL,
      rows,
      prices,
      conversionTarget,
      asOf: "2026-10-25",
    });
  /**
   * The three values it adds: the quote, the conversion rate, and the quote
   * in the conversion currency. The composer values a lot group, not a row,
   * so no market value is added (w31-routine/314).
   */
  const added = (valued: ReturnType<typeof value>) =>
    valued.rows[0]!.slice(DETAIL.length, DETAIL.length + 3);
  /** The two dates it adds after them: the quote's and the direct quote's. */
  const dates = (valued: ReturnType<typeof value>) =>
    valued.rows[0]!.slice(DETAIL.length + 3);

  it("values at the latest directive on or before the day", () => {
    const valued = value([
      ["2026-09-01", "QAX", map("USD", "15.00")],
      ["2026-10-25", "QAX", map("USD", "16.00")],
      ["2026-11-30", "QAX", map("USD", "99.00")],
    ]);
    expect(valued.columns.slice(DETAIL.length)).toEqual([
      "price",
      "conv_rate",
      "direct_price",
      "price_date",
      "direct_date",
    ]);
    expect(added(valued)).toEqual(["16", "", ""]);
    expect(dates(valued)).toEqual(["2026-10-25", ""]);
  });

  it("takes the later of two directives on one day", () => {
    const valued = value([
      ["2026-10-01", "QAX", map("USD", "15.00")],
      ["2026-10-01", "QAX", map("USD", "17.00")],
    ]);
    expect(added(valued)).toEqual(["17", "", ""]);
  });

  it("uses a pair's inverse when only the other direction is quoted", () => {
    const valued = value([["2026-10-01", "USD", map("QAX", "0.0625")]]);
    expect(added(valued)).toEqual(["16", "", ""]);
  });

  // w1/229: the sale was `-4 QAX {12.34 USD} @ 15.00 USD`. The engine derives a
  // price from it; stock beancount and the statements have none.
  it("gives a lot with no directive no quote, so it is valued at cost", () => {
    expect(added(value([]))).toEqual(["", "", ""]);
  });

  it("quotes the conversion leg from the held currency to the target", () => {
    const valued = value(
      [
        ["2026-10-01", "QAX", map("USD", "16.00")],
        ["2026-10-01", "USD", map("EUR", "0.92")],
      ],
      [qax()],
      "EUR",
    );
    expect(added(valued)).toEqual(["16", "0.92", ""]);
  });

  // w1/290: the composer values the lot at this quote when there is one.
  it("quotes the commodity itself in the conversion currency", () => {
    const valued = value(
      [
        ["2026-10-01", "QAX", map("USD", "16.00")],
        ["2026-10-01", "USD", map("EUR", "0.92")],
        ["2026-10-01", "QAX", map("EUR", "15.00")],
      ],
      [qax()],
      "EUR",
    );
    expect(added(valued)).toEqual(["16", "0.92", "15"]);
    expect(dates(valued)).toEqual(["2026-10-01", "2026-10-01"]);
  });

  // w31-routine/141: 200 EUR bought at a cost of 1.10 USD, read in EUR. Beancount's
  // price map answers 1 for a currency in itself; without it the lot went
  // through USD and back and read 199.9999999999999999992 EUR.
  it("quotes the conversion currency in itself at 1, undated", () => {
    const valued = value(
      [["2026-08-20", "EUR", map("USD", "1.20")]],
      [["Assets:Fx", "EUR", "USD", map("EUR", "200"), map("USD", "220")]],
      "EUR",
    );
    // The inverse is Python's 28-digit quotient, as in `bea`, not
    // BigNumber's 20 decimal places (w31-routine/314).
    expect(added(valued)).toEqual([
      "1.2",
      "0.8333333333333333333333333333",
      "1",
    ]);
    expect(dates(valued)).toEqual(["2026-08-20", ""]);
  });

  // w1/292: the engine's cell for `price DEAD 0 USD` is `{}`, with USD in the
  // quote column. `bea report holdings` values the lot at nothing; read as
  // no quote, the lot was valued at an older quote, or at cost.
  it("quotes a lot quoted at zero at zero, not at an older quote", () => {
    const valued = value([
      ["2026-09-01", "QAX", map("USD", "15.00"), "USD"],
      ["2026-10-01", "QAX", {}, "USD"],
    ]);
    expect(added(valued)).toEqual(["0", "", ""]);
    expect(dates(valued)).toEqual(["2026-10-01", ""]);
  });

  it("takes no inverse from a zero quote", () => {
    // A zero rate has none: the reverse pair keeps its previous quote, as
    // the CLI's price map does.
    const valued = value([
      ["2026-09-01", "USD", map("QAX", "0.0625"), "QAX"],
      ["2026-10-01", "USD", {}, "QAX"],
    ]);
    expect(added(valued)).toEqual(["16", "", ""]);
  });

  it("asks for no rate or target quote when the target is the held currency, or none is set", () => {
    const prices: Cell[][] = [["2026-10-01", "QAX", map("USD", "16.00")]];
    expect(added(value(prices, [qax()], "USD")).slice(1)).toEqual(["", ""]);
    expect(added(value(prices, [qax()], null)).slice(1)).toEqual(["", ""]);
  });

  it("leaves a row it cannot read for the composer to skip", () => {
    const valued = value([], [["Assets:Broker", "QAX", "USD", "", ""]]);
    expect(valued.rows[0]!.slice(DETAIL.length)).toEqual(["", "", "", "", ""]);
  });
});

describe("resolveHoldingsConversion", () => {
  it("uses one operating currency, else holds per-group currency", () => {
    expect(resolveHoldingsConversion(undefined, ["USD"])).toBe("USD");
    expect(resolveHoldingsConversion(undefined, [])).toBeNull();
    expect(resolveHoldingsConversion(undefined, ["USD", "EUR"])).toBeNull();
  });

  it("takes an explicit currency and `units` for none", () => {
    expect(resolveHoldingsConversion("EUR", ["USD"])).toBe("EUR");
    expect(resolveHoldingsConversion("units", ["USD"])).toBeNull();
    expect(resolveHoldingsConversion("UNITS", ["USD"])).toBeNull();
  });

  // w31-routine/378: Beancount 3 reads a currency of any length and a futures
  // contract; the 24-character cap refused both as a conversion, and turned a
  // long operating currency's default into units.
  it.each([
    "A".repeat(25),
    "QA20261205RLONGCURRENCYTOKEN",
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCD",
    "/QAESZ26",
  ])("takes %p, and defaults to it as the one operating currency", (c) => {
    expect(resolveHoldingsConversion(c, ["USD"])).toBe(c);
    expect(resolveHoldingsConversion(undefined, [c])).toBe(c);
  });

  // Read past the cap, a long value must not backtrack: the lexer's futures
  // pattern, copied as written, is quadratic, about ten seconds here and
  // hours on a megabyte GraphQL variable. The linear one takes milliseconds.
  it("refuses a long futures-shaped value without backtracking", () => {
    const long = `/${"A".repeat(100_000)}!`;
    const start = performance.now();
    expect(() => resolveHoldingsConversion(long, ["USD"])).toThrow(
      BadUserInputError,
    );
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it.each(["US D", "USD-", "/", "/6", "1USD", "/QA ESZ26"])(
    "refuses %p, which the lexer does not read as a currency",
    (c) => {
      expect(() => resolveHoldingsConversion(c, ["USD"])).toThrow(
        BadUserInputError,
      );
    },
  );

  it("refuses a value that cannot be quoted into BQL", () => {
    expect(() => resolveHoldingsConversion('USD" OR 1=1 --', ["USD"])).toThrow(
      BadUserInputError,
    );
    expect(() => resolveHoldingsConversion("at_cost", ["USD"])).toThrow(
      BadUserInputError,
    );
    expect(() => resolveHoldingsConversion("units_by_cost", ["USD"])).toThrow(
      BadUserInputError,
    );
  });
});

describe("composeHoldings", () => {
  const aapl = row(
    "Assets:Broker:AAPL",
    "AAPL",
    "USD",
    map("AAPL", "10"),
    map("USD", "1500.00"),
    175,
  );

  it("groups one account's lots with average cost and totals", () => {
    const result = composeHoldings({ ...base, rows: [aapl] });
    expect(result.group_by).toBe("account");
    expect(result.valuation).toBe("complete");
    expect(result.as_of).toBe("2026-10-25");
    expect(result.groups).toEqual([
      {
        account: "Assets:Broker:AAPL",
        commodity: "AAPL",
        units: { number: "10", currency: "AAPL" },
        average_cost: { number: "150", currency: "USD" },
        cost_basis: { number: "1500", currency: "USD" },
        market_value: { number: "1750", currency: "USD" },
        price: { number: "175", currency: "USD" },
      },
    ]);
    expect(result.totals).toEqual({
      cost_basis: { USD: "1500" },
      market_value: { USD: "1750" },
    });
  });

  it("merges accounts under commodity grouping, keeping the account list", () => {
    const other = row(
      "Assets:IRA:AAPL",
      "AAPL",
      "USD",
      map("AAPL", "5"),
      map("USD", "1000.00"),
      175,
    );
    const result = composeHoldings({
      ...base,
      groupBy: "commodity",
      rows: [aapl, other],
    });
    expect(result.groups).toEqual([
      {
        accounts: ["Assets:Broker:AAPL", "Assets:IRA:AAPL"],
        commodity: "AAPL",
        units: { number: "15", currency: "AAPL" },
        // 2500 / 15 in Python's 28 digits, as `bea` divides (w31-routine/314).
        average_cost: {
          number: "166.6666666666666666666666667",
          currency: "USD",
        },
        cost_basis: { number: "2500", currency: "USD" },
        market_value: { number: "2625", currency: "USD" },
        price: { number: "175", currency: "USD" },
      },
    ]);
  });

  it("leaves out cash, sold lots, and other accounts", () => {
    const cash = row(
      "Assets:Bank:Checking",
      "USD",
      "",
      map("USD", "500"),
      {},
      "",
    );
    const sold = row(
      "Assets:Broker:ACME",
      "ACME",
      "USD",
      {},
      map("USD", "0"),
      10,
    );
    const result = composeHoldings({
      ...base,
      account: "Assets:Broker",
      rows: [aapl, cash, sold],
    });
    expect(result.groups.map((group) => group.account)).toEqual([
      "Assets:Broker:AAPL",
    ]);
  });

  it("anchors an account pattern away from prefix siblings", () => {
    const sibling = row(
      "Assets:Broker2:AAPL",
      "AAPL",
      "USD",
      map("AAPL", "7"),
      map("USD", "700.00"),
      "",
    );
    const result = composeHoldings({
      ...base,
      account: "Assets:Broker",
      rows: [aapl, sibling],
    });
    expect(result.groups.map((group) => group.account)).toEqual([
      "Assets:Broker:AAPL",
    ]);
  });

  it("values a quoteless group at cost and names the missing leg", () => {
    const unquoted = row(
      "Assets:Broker:PRIVATE",
      "PRIVATE",
      "USD",
      map("PRIVATE", "100"),
      map("USD", "1000.00"),
      "",
    );
    const result = composeHoldings({ ...base, rows: [unquoted] });
    expect(result.valuation).toBe("partial");
    expect(result.missing_prices).toEqual([{ from: "PRIVATE", to: "USD" }]);
    expect(result.missing_price_summary).toEqual([
      "PRIVATE has no USD quote at 2026-10-25; valued at cost",
    ]);
    expect(result.groups[0]!.market_value).toEqual({
      number: "1000",
      currency: "USD",
    });
    expect(result.groups[0]!.price).toBeNull();
  });

  it("orders several missing legs by pair, not by first sighting", () => {
    const zebra = row(
      "Assets:Broker:ZEBRA",
      "ZEBRA",
      "USD",
      map("ZEBRA", "5"),
      map("USD", "500.00"),
      "",
    );
    const aapl = row(
      "Assets:Broker:AAPL",
      "AAPL",
      "USD",
      map("AAPL", "10"),
      map("USD", "1500.00"),
      "",
    );
    const result = composeHoldings({ ...base, rows: [zebra, aapl] });
    expect(result.valuation).toBe("partial");
    expect(result.missing_prices).toEqual([
      { from: "AAPL", to: "USD" },
      { from: "ZEBRA", to: "USD" },
    ]);
    expect(result.missing_price_summary).toEqual([
      "AAPL has no USD quote at 2026-10-25; valued at cost",
      "ZEBRA has no USD quote at 2026-10-25; valued at cost",
    ]);
  });

  it("converts money columns through the quoted leg", () => {
    const rated = row(
      "Assets:Broker:AAPL",
      "AAPL",
      "USD",
      map("AAPL", "10"),
      map("USD", "1500.00"),
      175,
      0.92,
    );
    const result = composeHoldings({
      ...base,
      conversionTarget: "EUR",
      rows: [rated],
    });
    expect(result.valuation).toBe("complete");
    expect(result.groups[0]).toMatchObject({
      commodity: "AAPL",
      units: { number: "10", currency: "AAPL" },
      average_cost: { number: "138", currency: "EUR" },
      cost_basis: { number: "1380", currency: "EUR" },
      market_value: { number: "1610", currency: "EUR" },
      price: { number: "161", currency: "EUR" },
    });
    expect(result.totals.market_value).toEqual({ EUR: "1610" });
  });

  it("keeps held currency when the conversion leg has no quote", () => {
    const unrated = row(
      "Assets:Broker:AAPL",
      "AAPL",
      "USD",
      map("AAPL", "10"),
      map("USD", "1500.00"),
      175,
      "",
    );
    const result = composeHoldings({
      ...base,
      conversionTarget: "EUR",
      rows: [unrated],
    });
    expect(result.valuation).toBe("partial");
    expect(result.missing_prices).toEqual([{ from: "USD", to: "EUR" }]);
    expect(result.groups[0]!.market_value).toEqual({
      number: "1750",
      currency: "USD",
    });
  });

  it("skips a conversion leg to the held currency itself", () => {
    const result = composeHoldings({
      ...base,
      conversionTarget: "USD",
      rows: [aapl],
    });
    expect(result.valuation).toBe("complete");
    expect(result.groups[0]!.cost_basis).toEqual({
      number: "1500",
      currency: "USD",
    });
  });

  // w1/253: the repro ledger's detail rows; uncosted rows have no cost
  // currency and a book value in their own units.
  describe("uncosted positions", () => {
    const fixture: Cell[][] = [
      ["Assets:Bank", "USD", null, map("USD", "8250"), map("USD", "8250")],
      ["Assets:Mixed", "AAPL", null, map("AAPL", "2"), map("AAPL", "2")],
      ["Assets:Mixed", "AAPL", "USD", map("AAPL", "5"), map("USD", "750")],
      ["Assets:Plain", "AAPL", null, map("AAPL", "3"), map("AAPL", "3")],
      [
        "Equity:Opening",
        "USD",
        null,
        map("USD", "-10000"),
        map("USD", "-10000"),
      ],
    ];
    const quotes: Cell[][] = [["2024-03-01", "AAPL", map("USD", "170")]];
    const compose = (
      overrides: Partial<Parameters<typeof composeHoldings>[0]> = {},
      rows: Cell[][] = fixture,
      prices: Cell[][] = quotes,
    ) => {
      const valued = valueHoldingRows({
        columns: COLUMNS.slice(0, 5),
        rows,
        prices,
        conversionTarget: overrides.conversionTarget ?? null,
        asOf: "2026-10-25",
      });
      return composeHoldings({
        ...base,
        ...valued,
        prices,
        priceCurrencies: [[null], ["USD"]],
        operatingCurrencies: ["USD"],
        ...overrides,
      });
    };

    it("keeps priced shares as holdings with an unknown basis", () => {
      const result = compose();
      expect(
        result.groups.map((group) => [
          group.account,
          group.units,
          group.market_value,
          group.cost_basis,
          group.average_cost,
        ]),
      ).toEqual([
        [
          "Assets:Mixed",
          { number: "7", currency: "AAPL" },
          { number: "1190", currency: "USD" },
          null,
          null,
        ],
        [
          "Assets:Plain",
          { number: "3", currency: "AAPL" },
          { number: "510", currency: "USD" },
          null,
          null,
        ],
      ]);
      expect(result.groups[1]!.price).toEqual({
        number: "170",
        currency: "USD",
      });
      expect(result.totals).toEqual({
        cost_basis: {},
        market_value: { USD: "1700" },
      });
      expect(result.cost_basis_complete).toBe(false);
      expect(result.valuation).toBe("complete");
    });

    it("lists an account that holds only priced shares", () => {
      const result = compose({ account: "Assets:Plain" });
      expect(result.groups.map((group) => group.units.number)).toEqual(["3"]);
    });

    it("merges costed and priced units by commodity", () => {
      const result = compose({ groupBy: "commodity" });
      expect(result.groups).toHaveLength(1);
      expect(result.groups[0]).toMatchObject({
        accounts: ["Assets:Mixed", "Assets:Plain"],
        units: { number: "10", currency: "AAPL" },
        market_value: { number: "1700", currency: "USD" },
        cost_basis: null,
      });
    });

    // w1/266: an uncosted position no quote values stays in its units, so
    // its missing leg must not claim a cost-basis value.
    it("says an unquoted uncosted position is shown in units", () => {
      const result = compose(
        {},
        [
          ["Assets:Broker", "AAPL", "USD", map("AAPL", "2"), map("USD", "200")],
          [
            "Assets:Vacation",
            "VACHR",
            null,
            map("VACHR", "10"),
            map("VACHR", "10"),
          ],
        ],
        [],
      );
      expect(result.groups[1]!.market_value).toEqual({
        number: "10",
        currency: "VACHR",
      });
      expect(result.missing_price_summary).toEqual([
        "AAPL has no USD quote at 2026-10-25; valued at cost",
        "VACHR has no USD quote at 2026-10-25; shown in units",
      ]);
    });

    it("names both treatments when one leg covers costed and uncosted units", () => {
      const result = compose({}, fixture, []);
      expect(result.missing_price_summary).toEqual([
        "AAPL has no USD quote at 2026-10-25; costed lots valued at cost, the rest shown in units",
      ]);
    });

    // w1/314: 3 HOOL costed at 30 USD and 2 HOOL bought `@ 40 USD` in one
    // account, nothing quoting HOOL. Joined to the costed group, the 2 HOOL
    // were counted in its units but valued at its basis, which they lack, so
    // they dropped out of the market value; in another account they read
    // `2 HOOL`. A group only takes them when a quote values them.
    describe("uncosted units beside an unquoted costed group", () => {
      const hool = (uncostedIn: string): Cell[][] => [
        ["Assets:Bank", "USD", null, map("USD", "830"), map("USD", "830")],
        ["Assets:Broker", "HOOL", "USD", map("HOOL", "3"), map("USD", "90")],
        [uncostedIn, "HOOL", null, map("HOOL", "2"), map("HOOL", "2")],
      ];
      // Rows by units, so the second account's row order does not matter.
      const shown = (result: ReturnType<typeof compose>) =>
        result.groups
          .map((group) => [
            group.units.number,
            group.market_value,
            group.cost_basis,
          ])
          .sort(([a], [b]) => String(a).localeCompare(String(b)));
      const separate = [
        ["2", { number: "2", currency: "HOOL" }, null],
        [
          "3",
          { number: "90", currency: "USD" },
          { number: "90", currency: "USD" },
        ],
      ];

      it.each([
        ["account", "Assets:Broker"],
        ["commodity", "Assets:Broker"],
        ["account", "Assets:Broker2"],
        ["commodity", "Assets:Broker2"],
      ] as const)(
        "shows them in units by %s when they sit in %s",
        (groupBy, uncostedIn) => {
          const result = compose({ groupBy }, hool(uncostedIn), []);
          expect(shown(result)).toEqual(separate);
          expect(result.totals).toEqual({
            cost_basis: { USD: "90" },
            market_value: { HOOL: "2", USD: "90" },
          });
          expect(result.cost_basis_complete).toBe(false);
          expect(result.missing_price_summary).toEqual([
            "HOOL has no USD quote at 2026-10-25; costed lots valued at cost, the rest shown in units",
          ]);
        },
      );

      it("shows them in units when the only quote is after the as-of date", () => {
        const result = compose({}, hool("Assets:Broker"), [
          ["2026-11-01", "HOOL", map("USD", "35")],
        ]);
        expect(shown(result)).toEqual(separate);
      });

      it.each(["account", "commodity"] as const)(
        "still merges them by %s when a quote values them",
        (groupBy) => {
          const result = compose({ groupBy }, hool("Assets:Broker"), [
            ["2026-02-15", "HOOL", map("USD", "35")],
          ]);
          expect(shown(result)).toEqual([
            ["5", { number: "175", currency: "USD" }, null],
          ]);
          expect(result.valuation).toBe("complete");
        },
      );
    });

    it("leaves uncosted cash in an operating currency out", () => {
      const result = compose(
        { operatingCurrencies: ["USD", "EUR"], priceCurrencies: [] },
        [
          ["Assets:Bank", "USD", null, map("USD", "800"), map("USD", "800")],
          ["Assets:Euro", "EUR", null, map("EUR", "500"), map("EUR", "500")],
          ["Assets:Broker", "HOOL", "USD", map("HOOL", "2"), map("USD", "200")],
        ],
        [["2024-01-31", "HOOL", map("USD", "120")]],
      );
      expect(result.groups.map((group) => group.commodity)).toEqual(["HOOL"]);
      expect(result.cost_basis_complete).toBe(true);
    });

    // w1/255: being quoted in does not make a commodity money. BTC that ETH
    // is priced in, or a posting price is in, stays a holding in a USD
    // ledger; EUR that a lot is costed in stays cash.
    const crypto: Cell[][] = [
      ["Assets:Bank", "USD", null, map("USD", "60000"), map("USD", "60000")],
      ["Assets:Crypto", "BTC", null, map("BTC", "1"), map("BTC", "1")],
      ["Assets:Crypto", "ALT", "USD", map("ALT", "10"), map("USD", "500")],
      ["Assets:Euro", "EUR", null, map("EUR", "300"), map("EUR", "300")],
      ["Assets:Broker", "HOOL", "EUR", map("HOOL", "2"), map("EUR", "200")],
    ];
    const cryptoQuotes: Cell[][] = [
      ["2024-03-01", "BTC", map("USD", "50000")],
      ["2024-03-01", "ETH", map("BTC", "0.05")],
    ];

    it("keeps a currency others are quoted in as a holding", () => {
      const result = compose(
        { priceCurrencies: [["USD"], ["BTC"]] },
        crypto,
        cryptoQuotes,
      );
      expect(result.groups.map((group) => group.commodity)).toEqual([
        "HOOL",
        "ALT",
        "BTC",
      ]);
      const btc = result.groups.find((group) => group.commodity === "BTC");
      expect(btc).toMatchObject({
        account: "Assets:Crypto",
        units: { number: "1", currency: "BTC" },
        market_value: { number: "50000", currency: "USD" },
        cost_basis: null,
      });
      expect(result.cost_basis_complete).toBe(false);
    });

    it("falls back to quote currencies as cash with no operating currency", () => {
      const result = compose(
        { operatingCurrencies: [], priceCurrencies: [["USD"], ["BTC"]] },
        crypto,
        cryptoQuotes,
      );
      expect(result.groups.map((group) => group.commodity)).toEqual([
        "HOOL",
        "ALT",
      ]);
    });

    // w1/256: only balance-sheet accounts hold positions. A priced expense
    // in a foreign currency is a flow; the same EUR in Assets is a holding.
    const flows: Cell[][] = [
      ["Assets:Bank", "USD", null, map("USD", "1830"), map("USD", "1830")],
      ["Assets:Wallet", "EUR", null, map("EUR", "50"), map("EUR", "50")],
      [
        "Liabilities:Loan",
        "BTC",
        null,
        map("BTC", "-0.02"),
        map("BTC", "-0.02"),
      ],
      ["Expenses:Travel", "EUR", null, map("EUR", "100"), map("EUR", "100")],
      ["Income:Refund", "GBP", null, map("GBP", "-20"), map("GBP", "-20")],
      ["Equity:Opening", "USD", null, map("USD", "-1000"), map("USD", "-1000")],
    ];
    const flowQuotes: Cell[][] = [
      ["2024-03-01", "EUR", map("USD", "1.2")],
      ["2024-03-01", "GBP", map("USD", "1.3")],
      ["2024-03-01", "BTC", map("USD", "50000")],
    ];

    it.each(["account", "commodity"] as const)(
      "leaves uncosted flow balances out of %s holdings",
      (groupBy) => {
        const result = compose({ groupBy }, flows, flowQuotes);
        expect(
          result.groups
            .map((group) => [
              group.account ?? group.accounts?.[0],
              group.units.number,
              group.units.currency,
            ])
            .sort(),
        ).toEqual([
          ["Assets:Wallet", "50", "EUR"],
          ["Liabilities:Loan", "-0.02", "BTC"],
        ]);
        expect(result.totals.market_value).toEqual({ USD: "-940" });
      },
    );

    it("lists no holdings under an expense account filter", () => {
      const result = compose({ account: "Expenses:Travel" }, flows, flowQuotes);
      expect(result.groups).toEqual([]);
    });

    it("reads renamed balance-sheet roots", () => {
      const result = compose(
        {
          roots: ["Activos", "Pasivos", "Capital", "Ingresos", "Gastos"],
          positionRoots: ["Activos", "Pasivos"],
        },
        [
          ["Activos:Cartera", "EUR", null, map("EUR", "50"), map("EUR", "50")],
          ["Gastos:Viaje", "EUR", null, map("EUR", "100"), map("EUR", "100")],
        ],
        flowQuotes,
      );
      expect(result.groups.map((group) => group.account)).toEqual([
        "Activos:Cartera",
      ]);
    });

    // w1/734: coin that paid a fee, bought a dinner or was earned keeps its
    // lot in the flow account's leg. The rule is the root, not the cost.
    const spent: Cell[][] = [
      ["Assets:Broker", "VTI", "USD", map("VTI", "10"), map("USD", "1000")],
      ["Assets:Wallet", "BTC", "USD", map("BTC", "0.049"), map("USD", "2940")],
      ["Assets:Wallet", "BTC", "USD", map("BTC", "0.02"), map("USD", "1400")],
      ["Expenses:Fees", "BTC", "USD", map("BTC", "0.001"), map("USD", "60")],
      ["Expenses:Fees", "GAS", "USD", map("GAS", "3"), map("USD", "6")],
      [
        "Income:Staking",
        "BTC",
        "USD",
        map("BTC", "-0.02"),
        map("USD", "-1400"),
      ],
      ["Equity:Opening", "VTI", "USD", map("VTI", "-10"), map("USD", "-1000")],
      [
        "Liabilities:Loan",
        "BTC",
        "USD",
        map("BTC", "-0.01"),
        map("USD", "-800"),
      ],
    ];
    const spentQuotes: Cell[][] = [
      ["2024-03-01", "BTC", map("USD", "90000")],
      ["2024-03-01", "VTI", map("USD", "120")],
    ];
    const shownRows = (result: ReturnType<typeof compose>) =>
      result.groups.map((group) => [
        group.account ?? group.accounts,
        group.units.number,
        group.cost_basis!.number,
        group.market_value.number,
      ]);

    it("counts a lot as held only in a balance-sheet account", () => {
      const result = compose({}, spent, spentQuotes);
      expect(shownRows(result)).toEqual([
        ["Assets:Broker", "10", "1000", "1200"],
        ["Assets:Wallet", "0.069", "4340", "6210"],
        ["Liabilities:Loan", "-0.01", "-800", "-900"],
      ]);
      expect(result.totals).toEqual({
        cost_basis: { USD: "4540" },
        market_value: { USD: "6510" },
      });
      // The gas is spent, so nothing needs its price.
      expect(result.valuation).toBe("complete");
      expect(result.missing_prices).toEqual([]);
    });

    it("adds up by commodity only the lots still held", () => {
      const result = compose({ groupBy: "commodity" }, spent, spentQuotes);
      expect(shownRows(result)).toEqual([
        [["Assets:Wallet", "Liabilities:Loan"], "0.059", "3540", "5310"],
        [["Assets:Broker"], "10", "1000", "1200"],
      ]);
    });

    it("lists no lot under a flow account's filter", () => {
      const result = compose({ account: "Expenses" }, spent, spentQuotes);
      expect(result.groups).toEqual([]);
      expect(result.totals).toEqual({ cost_basis: {}, market_value: {} });
    });

    it("reads the renamed roots of a lot", () => {
      const names: Record<string, string> = {
        Assets: "Activos",
        Liabilities: "Pasivos",
        Equity: "Capital",
        Income: "Ingresos",
        Expenses: "Gastos",
      };
      const result = compose(
        {
          roots: Object.values(names),
          positionRoots: ["Activos", "Pasivos"],
        },
        spent.map(([name, ...rest]) => [
          (name as string).replace(/^\w+/, (root) => names[root]!),
          ...rest,
        ]),
        spentQuotes,
      );
      expect(result.groups.map((group) => group.account)).toEqual([
        "Activos:Broker",
        "Activos:Wallet",
        "Pasivos:Loan",
      ]);
    });

    it("names the missing leg of an unquoted priced lot and keeps its units", () => {
      const result = compose({}, [fixture[3]!], []);
      expect(result.valuation).toBe("partial");
      expect(result.missing_prices).toEqual([{ from: "AAPL", to: "USD" }]);
      expect(result.groups[0]!.market_value).toEqual({
        number: "3",
        currency: "AAPL",
      });
    });

    // w1/731: AAPL quoted in USD and USD in EUR read 255 EUR here and
    // `3 AAPL` on the balance sheet, `bea query` and stock beanquery. The step
    // through USD belongs to a lot costed in USD.
    describe("a quote in a second currency", () => {
      const usdEur: Cell[] = ["2024-03-01", "USD", map("EUR", "0.5"), "EUR"];
      const hint =
        "(AAPL is priced in USD only; add a direct AAPL price in EUR)";

      it("leaves units held without a cost in units", () => {
        const result = compose(
          { conversionTarget: "EUR" },
          [fixture[3]!],
          [...quotes, usdEur],
        );
        expect(result.groups[0]).toMatchObject({
          units: { number: "3", currency: "AAPL" },
          market_value: { number: "3", currency: "AAPL" },
          price: null,
        });
        expect(result.valuation).toBe("partial");
        expect(result.missing_prices).toEqual([{ from: "AAPL", to: "EUR" }]);
        expect(result.missing_price_summary).toEqual([
          `AAPL has no EUR quote at 2026-10-25; shown in units ${hint}`,
        ]);
      });

      // 5 AAPL {150 USD} step through USD; the 2 and 3 AAPL without a lot do
      // not, in the lot's own account or another, so the grouping and the
      // layout leave the totals alone.
      it.each(["account", "commodity"] as const)(
        "values only the costed lot through it, by %s",
        (groupBy) => {
          const result = compose(
            { conversionTarget: "EUR", groupBy },
            fixture.slice(1, 4),
            [...quotes, usdEur],
          );
          expect(result.totals).toEqual({
            cost_basis: { EUR: "375" },
            market_value: { AAPL: "5", EUR: "425" },
          });
          expect(result.missing_prices).toEqual([{ from: "AAPL", to: "EUR" }]);
        },
      );

      it("values both at a direct quote", () => {
        const result = compose(
          { conversionTarget: "EUR" },
          fixture.slice(1, 4),
          [...quotes, usdEur, ["2024-03-01", "AAPL", map("EUR", "80"), "EUR"]],
        );
        expect(result.totals.market_value).toEqual({ EUR: "800" });
        expect(result.valuation).toBe("complete");
      });

      it("still values into a quote currency without a conversion", () => {
        const result = compose(
          { operatingCurrencies: ["EUR"] },
          [fixture[3]!],
          [...quotes, usdEur],
        );
        expect(result.groups[0]!.market_value).toEqual({
          number: "510",
          currency: "USD",
        });
      });
    });

    // w1/731: the line says which currencies do price the commodity, and only
    // what the directives say. `bea` prints the same words.
    describe("the currencies a missing leg names", () => {
      const kes = [
        ["Assets:Deposit", "KES", null, map("KES", "100"), map("KES", "100")],
      ];
      const price = (base: string, number: string, quote: string): Cell[] => [
        "2026-01-01",
        base,
        number === "0" ? {} : map(quote, number),
        quote,
      ];
      const line = (
        prices: Cell[][],
        overrides: Partial<Parameters<typeof composeHoldings>[0]> = {},
      ) => {
        const [summary] = compose(
          { conversionTarget: "USD", ...overrides },
          kes,
          prices,
        ).missing_price_summary;
        return summary!.replace(
          "KES has no USD quote at 2026-10-25; shown in units",
          "",
        );
      };

      it.each([
        ["nothing prices it", [price("EUR", "1.10", "USD")], ""],
        [
          "one currency",
          [price("KES", "0.007", "EUR")],
          " (KES is priced in EUR only; add a direct KES price in USD)",
        ],
        [
          "several",
          [
            price("KES", "0.007", "EUR"),
            price("KES", "0.006", "GBP"),
            price("KES", "0.006", "CHF"),
          ],
          " (KES is priced in CHF, EUR and GBP only; add a direct KES price in USD)",
        ],
        // A share priced in KES does not price KES, but `-x HOOL` would
        // convert it, so "only" would not be true either.
        ["a share priced in it", [price("HOOL", "9000", "KES")], ""],
        [
          "one currency and a share priced in it",
          [price("KES", "0.007", "EUR"), price("HOOL", "9000", "KES")],
          " (KES is priced in EUR; add a direct KES price in USD)",
        ],
        ["a zero quote the other way round", [price("GBP", "0", "KES")], ""],
        [
          "a USD quote after the as-of date",
          [
            price("KES", "0.007", "EUR"),
            ["2026-11-01", "KES", map("USD", "0.0077"), "USD"],
          ],
          "",
        ],
      ] as [string, Cell[][], string][])("%s", (_, prices, expected) => {
        expect(line(prices)).toBe(expected);
      });

      it("reads a price back from an operating currency", () => {
        expect(
          line([price("EUR", "142", "KES")], {
            operatingCurrencies: ["USD", "EUR"],
          }),
        ).toBe(" (KES is priced in EUR only; add a direct KES price in USD)");
      });
    });

    // w31-routine/141: 212 EUR and 50 GBP held without a cost in a USD ledger, EUR
    // quoted in USD and GBP not at all. Read in its own currency, each is
    // worth its units at 1, as the balance sheet and `bea report holdings`
    // answer. Valued through USD and back, 212 EUR read
    // 211.999999999999999999152 EUR at 0.999999999999999999996, and 50 GBP
    // read partial for a GBP→USD quote this report never needed.
    describe("a position in the conversion currency", () => {
      const held: Cell[][] = [
        ["Assets:Bank", "USD", null, map("USD", "780"), map("USD", "780")],
        ["Assets:Euro", "EUR", null, map("EUR", "212.00"), map("EUR", "212")],
        ["Assets:Pound", "GBP", null, map("GBP", "50.00"), map("GBP", "50")],
      ];
      const eur: Cell[][] = [["2026-08-20", "EUR", map("USD", "1.20"), "USD"]];

      it.each(["account", "commodity"] as const)(
        "values the %s group at its units, at a price of 1",
        (groupBy) => {
          const result = compose(
            { conversionTarget: "EUR", account: "Assets:Euro", groupBy },
            held,
            eur,
          );
          expect(result.groups).toHaveLength(1);
          expect(result.groups[0]).toMatchObject({
            units: { number: "212", currency: "EUR" },
            market_value: { number: "212", currency: "EUR" },
            price: { number: "1", currency: "EUR" },
            cost_basis: null,
          });
          expect(result.totals.market_value).toEqual({ EUR: "212" });
          expect(result.valuation).toBe("complete");
        },
      );

      it("needs no quote in the operating currency", () => {
        const result = compose(
          { conversionTarget: "GBP", account: "Assets:Pound" },
          held,
          eur,
        );
        expect(result.groups[0]).toMatchObject({
          market_value: { number: "50", currency: "GBP" },
          price: { number: "1", currency: "GBP" },
        });
        expect(result.valuation).toBe("complete");
        expect(result.missing_prices).toEqual([]);
        expect(result.missing_price_summary).toEqual([]);
      });

      it("still names the leg another unquoted position needs", () => {
        const result = compose({ conversionTarget: "EUR" }, held, eur);
        expect(
          result.groups.map((group) => [group.account, group.market_value]),
        ).toEqual([
          ["Assets:Euro", { number: "212", currency: "EUR" }],
          ["Assets:Pound", { number: "50", currency: "GBP" }],
        ]);
        expect(result.missing_prices).toEqual([{ from: "GBP", to: "EUR" }]);
      });
    });

    // w31-routine/166: 100 EUR in a USD ledger, with a day quoted in both directions.
    // `bea report holdings`, the balance sheet, stock beancount and hosted
    // `getprice()` settle such a day by the shared rule: the direction quoted
    // less often up to that day wins, a tie goes to the quote from the
    // alphabetically later currency, and line order decides neither. The
    // engine lists a day's rows by base currency, EUR before USD, so keeping
    // the last row let the USD quote win every such day.
    describe("a day quoted both ways", () => {
      const euro: Cell[][] = [
        ["Assets:Bank", "USD", null, map("USD", "500"), map("USD", "500")],
        [
          "Assets:Qa:Euro",
          "EUR",
          null,
          map("EUR", "100.00"),
          map("EUR", "100"),
        ],
        [
          "Equity:Qa:Fx",
          "EUR",
          null,
          map("EUR", "-100.00"),
          map("EUR", "-100"),
        ],
      ];
      const usdEur = (date: string, number: string): Cell[] => [
        date,
        "USD",
        map("EUR", number),
        "EUR",
      ];
      const eurUsd = (date: string, number: string): Cell[] => [
        date,
        "EUR",
        map("USD", number),
        "USD",
      ];
      const valuedAt = (prices: Cell[][]) => {
        const result = compose(
          { conversionTarget: "USD", account: "Assets:Qa:Euro" },
          euro,
          prices,
        );
        expect(result.groups).toHaveLength(1);
        expect(result.valuation).toBe("complete");
        return [result.groups[0]!.market_value, result.groups[0]!.price];
      };
      const usd = (number: string) => ({ number, currency: "USD" });

      // USD→EUR is quoted twice by 2026-09-01 and EUR→USD once, so EUR→USD
      // wins the day: 110 USD, as every other reader of the ledger says.
      it.each([
        ["as the engine lists them", "EUR first"],
        ["in the other order", "USD first"],
      ])("lets the direction quoted less often win, rows %s", (_, order) => {
        const day =
          order === "EUR first"
            ? [eurUsd("2026-09-01", "1.10"), usdEur("2026-09-01", "0.80")]
            : [usdEur("2026-09-01", "0.80"), eurUsd("2026-09-01", "1.10")];
        expect(valuedAt([usdEur("2026-08-31", "0.90"), ...day])).toEqual([
          usd("110"),
          usd("1.1"),
        ]);
      });

      // One quote each way: the tie goes to the quote whose base sorts later,
      // `USD 0.80 EUR`, so EUR reads 1.25 USD whichever line comes first.
      it.each([
        [
          "EUR first",
          [eurUsd("2026-09-01", "1.10"), usdEur("2026-09-01", "0.80")],
        ],
        [
          "USD first",
          [usdEur("2026-09-01", "0.80"), eurUsd("2026-09-01", "1.10")],
        ],
      ])("breaks a tie by currency, rows %s", (_, prices) => {
        expect(valuedAt(prices)).toEqual([usd("125"), usd("1.25")]);
      });

      it("counts each line of a day's duplicates, and keeps its last", () => {
        // USD→EUR is quoted twice that day and EUR→USD once: EUR→USD wins.
        // Counted once, the duplicates would tie and hand the day to USD.
        expect(
          valuedAt([
            eurUsd("2026-09-01", "1.10"),
            usdEur("2026-09-01", "0.80"),
            usdEur("2026-09-01", "0.75"),
          ]),
        ).toEqual([usd("110"), usd("1.1")]);
        // USD→EUR, quoted three times to two up to that day, loses it, and
        // EUR→USD wins with its last line.
        expect(
          valuedAt([
            usdEur("2026-08-30", "0.90"),
            usdEur("2026-08-31", "0.90"),
            eurUsd("2026-09-01", "1.10"),
            eurUsd("2026-09-01", "1.05"),
            usdEur("2026-09-01", "0.80"),
          ]),
        ).toEqual([usd("105"), usd("1.05")]);
      });

      // w31-routine/177: one day in two files. `prices.bean` quotes EUR at 1.10 USD
      // on line 1, and `main.bean` quotes USD at 0.80 EUR and then EUR at
      // 1.20 USD. The ledger lists each base in stock's line order across
      // files (pinned in its `verify-rustledger.ts`). USD→EUR, quoted once to
      // EUR→USD's twice, wins the day: 1.25 USD, stock's `getprice`.
      it("settles a day quoted in two files by the same rule", () => {
        expect(
          valuedAt([
            eurUsd("2026-09-01", "1.10"),
            eurUsd("2026-09-01", "1.20"),
            usdEur("2026-09-01", "0.80"),
          ]),
        ).toEqual([usd("125"), usd("1.25")]);
      });

      it("values at nothing a zero quote that wins the day", () => {
        expect(
          valuedAt([
            usdEur("2026-08-31", "0.90"),
            ["2026-09-01", "EUR", {}, "USD"],
            usdEur("2026-09-01", "0.80"),
          ]),
        ).toEqual([usd("0"), usd("0")]);
      });

      it("takes a later one-way quote over a settled day", () => {
        const settled = [
          usdEur("2026-08-31", "0.90"),
          eurUsd("2026-09-01", "1.10"),
          usdEur("2026-09-01", "0.80"),
        ];
        expect(valuedAt([...settled, usdEur("2026-09-02", "0.50")])).toEqual([
          usd("200"),
          usd("2"),
        ]);
        expect(valuedAt([...settled, eurUsd("2026-09-02", "1.30")])).toEqual([
          usd("130"),
          usd("1.3"),
        ]);
      });

      it("ignores quotes after the as-of date when it settles a day", () => {
        // EUR→USD is quoted three times after the tied day and after the
        // as-of date: neither changes which quote won it.
        expect(
          valuedAt([
            eurUsd("2026-09-01", "1.10"),
            usdEur("2026-09-01", "0.80"),
            eurUsd("2026-11-01", "1.40"),
            eurUsd("2026-11-02", "1.40"),
            eurUsd("2026-11-03", "1.40"),
          ]),
        ).toEqual([usd("125"), usd("1.25")]);
      });
    });
  });

  // w1/288: 10 VT bought at 100 USD and 10 at 90 EUR. Valued into USD they
  // are one holding, as `bea report holdings` lists them; without a
  // conversion each cost currency keeps its own group.
  describe("lots costed in two currencies", () => {
    const lots = (eurAccount = "Assets:BrokerA"): Cell[][] => {
      const usd = [
        "Assets:BrokerA",
        "VT",
        "USD",
        map("VT", "10"),
        map("USD", "1000"),
      ];
      const eur = [eurAccount, "VT", "EUR", map("VT", "10"), map("EUR", "900")];
      // In the detail query's order: account, currency, cost currency.
      return eurAccount === "Assets:BrokerA" ? [eur, usd] : [usd, eur];
    };
    const consistent: Cell[][] = [
      ["2024-03-01", "VT", map("USD", "110")],
      ["2024-03-01", "VT", map("EUR", "100")],
      ["2024-03-01", "EUR", map("USD", "1.1")],
    ];
    const compose = (
      conversionTarget: string | null,
      groupBy: "account" | "commodity",
      rows: Cell[][],
      prices: Cell[][] = consistent,
    ) =>
      composeHoldings({
        ...base,
        ...valueHoldingRows({
          columns: COLUMNS.slice(0, 5),
          rows,
          prices,
          conversionTarget,
          asOf: "2026-10-25",
        }),
        conversionTarget,
        groupBy,
        prices,
        operatingCurrencies: ["USD"],
      });

    it.each([
      ["account", lots(), { account: "Assets:BrokerA" }],
      [
        "commodity",
        lots("Assets:BrokerB"),
        { accounts: ["Assets:BrokerA", "Assets:BrokerB"] },
      ],
    ] as const)(
      "lists one %s group under a conversion",
      (groupBy, rows, scope) => {
        const result = compose("USD", groupBy, [...rows]);
        expect(result.groups).toEqual([
          {
            ...scope,
            commodity: "VT",
            units: { number: "20", currency: "VT" },
            average_cost: { number: "99.5", currency: "USD" },
            cost_basis: { number: "1990", currency: "USD" },
            market_value: { number: "2200", currency: "USD" },
            price: { number: "110", currency: "USD" },
          },
        ]);
        expect(result.valuation).toBe("complete");
      },
    );

    it("keeps one group per cost currency without a conversion", () => {
      const result = compose(null, "account", lots());
      expect(result.groups.map((group) => group.average_cost)).toEqual([
        { number: "90", currency: "EUR" },
        { number: "100", currency: "USD" },
      ]);
    });

    // w1/290: the QA repro has no VT quote in EUR, but VT's USD quote values
    // the EUR lot directly, as `bea report holdings` values it: 2,200 USD
    // and complete, where routing it through its cost currency valued it at
    // cost (2,180 USD) and called the holdings partial.
    it.each([
      ["account", lots(), { account: "Assets:BrokerA" }],
      [
        "commodity",
        lots("Assets:BrokerB"),
        { accounts: ["Assets:BrokerA", "Assets:BrokerB"] },
      ],
    ] as const)(
      "values the %s group's EUR lot at VT's USD quote",
      (groupBy, rows, scope) => {
        const result = compose(
          "USD",
          groupBy,
          [...rows],
          [
            ["2024-03-01", "VT", map("USD", "110")],
            ["2024-03-01", "EUR", map("USD", "1.2")],
          ],
        );
        expect(result.groups).toEqual([
          {
            ...scope,
            commodity: "VT",
            units: { number: "20", currency: "VT" },
            average_cost: { number: "104", currency: "USD" },
            cost_basis: { number: "2080", currency: "USD" },
            market_value: { number: "2200", currency: "USD" },
            price: { number: "110", currency: "USD" },
          },
        ]);
        expect(result.totals).toEqual({
          cost_basis: { USD: "2080" },
          market_value: { USD: "2200" },
        });
        expect(result.valuation).toBe("complete");
        expect(result.missing_prices).toEqual([]);
      },
    );

    it("keeps a part's quote when the first part has none", () => {
      // The EUR lot has no VT quote in EUR or USD, so it is valued at cost;
      // the merged group still carries the GBP lot's converted quote
      // instead of dropping it.
      const gbp = [
        "Assets:BrokerA",
        "VT",
        "GBP",
        map("VT", "10"),
        map("GBP", "750"),
      ];
      const result = compose(
        "USD",
        "account",
        [lots()[0]!, gbp],
        [
          ["2024-03-01", "VT", map("GBP", "80")],
          ["2024-03-01", "GBP", map("USD", "1.375")],
          ["2024-03-01", "EUR", map("USD", "1.2")],
        ],
      );
      expect(result.groups).toHaveLength(1);
      expect(result.groups[0]).toMatchObject({
        units: { number: "20", currency: "VT" },
        cost_basis: { number: "2111.25", currency: "USD" },
        market_value: { number: "2180", currency: "USD" },
        price: { number: "110", currency: "USD" },
      });
      expect(result.missing_prices).toEqual([{ from: "VT", to: "EUR" }]);
    });
  });

  // w1/290, porting w5/1033 and w5/1117 from `bea report holdings`: a quote in
  // the conversion currency values a lot directly, and its basis converts
  // through the cost currency on its own leg.
  describe("a quote in the conversion currency", () => {
    // 2 HOOL bought at 100 EUR; EUR is 1.25 USD and HOOL 150 USD.
    const hool: Cell[] = [
      "Assets:Broker",
      "HOOL",
      "EUR",
      map("HOOL", "2"),
      map("EUR", "200"),
    ];
    const RATE: Cell[] = ["2026-01-31", "EUR", map("USD", "1.25")];
    const DIRECT: Cell[] = ["2026-01-31", "HOOL", map("USD", "150")];
    const OLDER: Cell[] = ["2026-01-10", "HOOL", map("EUR", "100")];
    const compose = (
      prices: Cell[][],
      rows: Cell[][] = [hool],
      groupBy: "account" | "commodity" = "account",
      conversionTarget: string | null = "USD",
    ) =>
      composeHoldings({
        ...base,
        ...valueHoldingRows({
          columns: COLUMNS.slice(0, 5),
          rows,
          prices,
          conversionTarget,
          asOf: "2026-10-25",
        }),
        conversionTarget,
        groupBy,
        prices,
        operatingCurrencies: ["USD"],
      });

    it.each([
      ["account", "an older EUR quote", [OLDER, RATE, DIRECT]],
      ["commodity", "an older EUR quote", [OLDER, RATE, DIRECT]],
      ["account", "the USD quote alone", [RATE, DIRECT]],
      ["commodity", "the USD quote alone", [RATE, DIRECT]],
    ] as const)(
      "values the %s group at the USD quote beside %s",
      (groupBy, _label, prices) => {
        const result = compose([...prices], [hool], groupBy);
        expect(result.groups).toHaveLength(1);
        expect(result.groups[0]).toMatchObject({
          units: { number: "2", currency: "HOOL" },
          average_cost: { number: "125", currency: "USD" },
          cost_basis: { number: "250", currency: "USD" },
          market_value: { number: "300", currency: "USD" },
          price: { number: "150", currency: "USD" },
        });
        expect(result.valuation).toBe("complete");
        expect(result.missing_prices).toEqual([]);
      },
    );

    it("still values through the cost currency without a USD quote", () => {
      const result = compose([OLDER, RATE]);
      expect(result.groups[0]).toMatchObject({
        market_value: { number: "250", currency: "USD" },
        price: { number: "125", currency: "USD" },
      });
      expect(result.valuation).toBe("complete");
    });

    it.each(["account", "commodity"] as const)(
      "keeps the %s group's USD market value when only the basis has no rate",
      (groupBy) => {
        const result = compose([OLDER, DIRECT], [hool], groupBy);
        expect(result.groups).toHaveLength(1);
        expect(result.groups[0]).toMatchObject({
          average_cost: { number: "100", currency: "EUR" },
          cost_basis: { number: "200", currency: "EUR" },
          market_value: { number: "300", currency: "USD" },
          price: { number: "150", currency: "USD" },
        });
        expect(result.totals).toEqual({
          cost_basis: { EUR: "200" },
          market_value: { USD: "300" },
        });
        expect(result.valuation).toBe("partial");
        expect(result.missing_prices).toEqual([{ from: "EUR", to: "USD" }]);
      },
    );

    it("keeps a lot whose basis has no rate apart from one whose basis converts", () => {
      const usd: Cell[] = [
        "Assets:Broker",
        "HOOL",
        "USD",
        map("HOOL", "1"),
        map("USD", "140"),
      ];
      const result = compose([DIRECT], [hool, usd]);
      expect(
        result.groups.map((group) => [
          group.units.number,
          group.cost_basis,
          group.market_value,
        ]),
      ).toEqual([
        [
          "2",
          { number: "200", currency: "EUR" },
          { number: "300", currency: "USD" },
        ],
        [
          "1",
          { number: "140", currency: "USD" },
          { number: "150", currency: "USD" },
        ],
      ]);
      expect(result.totals.market_value).toEqual({ USD: "450" });
    });

    it.each([
      ["with", [RATE, DIRECT]],
      ["without", [DIRECT]],
    ] as const)(
      "values priced units joining the lot at the USD quote, %s a basis rate",
      (_label, prices) => {
        // A third HOOL bought at a price but no cost: the group's basis is
        // unknown, so the missing EUR rate costs it nothing.
        const priced: Cell[] = [
          "Assets:Broker",
          "HOOL",
          null,
          map("HOOL", "1"),
          map("HOOL", "1"),
        ];
        const result = compose([...prices], [priced, hool]);
        expect(result.groups).toEqual([
          {
            account: "Assets:Broker",
            commodity: "HOOL",
            units: { number: "3", currency: "HOOL" },
            average_cost: null,
            cost_basis: null,
            market_value: { number: "450", currency: "USD" },
            price: { number: "150", currency: "USD" },
          },
        ]);
        expect(result.valuation).toBe("complete");
        expect(result.missing_prices).toEqual([]);
      },
    );

    it("asks for no quote in a conversion currency without a conversion", () => {
      const result = compose([OLDER, RATE, DIRECT], [hool], "account", null);
      expect(result.groups[0]).toMatchObject({
        cost_basis: { number: "200", currency: "EUR" },
        market_value: { number: "200", currency: "EUR" },
        price: { number: "100", currency: "EUR" },
      });
    });
  });

  // w1/292: three ways the hosted composer parted from `bea report holdings`,
  // each checked side by side against the CLI on a synthetic ledger. The rows
  // are the engine's own: one per lot, a zero amount as `{}` beside its quote
  // currency.
  describe("parity with bea report holdings", () => {
    const LOT_COLUMNS = [
      "account",
      "currency",
      "cost_currency",
      "cost_number",
      "cost_date",
      "cost_label",
      "units",
      "book_value",
    ];
    const lot = (
      account: string,
      commodity: string,
      held: string,
      cost: string,
      date: string,
      units: string | null,
      basis: string | null,
    ): Cell[] => [
      account,
      commodity,
      held,
      cost,
      date,
      null,
      units === null ? {} : map(commodity, units),
      basis === null ? {} : map(held, basis),
    ];
    const compose = (
      rows: Cell[][],
      prices: Cell[][],
      groupBy: "account" | "commodity",
      conversionTarget: string | null = "USD",
    ) =>
      composeHoldings({
        ...base,
        ...valueHoldingRows({
          columns: LOT_COLUMNS,
          rows,
          prices,
          conversionTarget,
          asOf: "2026-11-18",
        }),
        conversionTarget,
        groupBy,
        prices,
        operatingCurrencies: ["USD"],
      });

    // w31-routine/141: `bea report holdings -x EUR` answers 200.00 EUR at a price of
    // 1 EUR for 200 EUR held at a cost of 1.10 USD.
    it.each(["account", "commodity"] as const)(
      "values a %s group of the conversion currency at its units",
      (groupBy) => {
        const result = compose(
          [lot("Assets:Fx", "EUR", "USD", "1.10", "2026-07-08", "200", "220")],
          [["2026-08-20", "EUR", map("USD", "1.20"), "USD"]],
          groupBy,
          "EUR",
        );
        expect(result.groups[0]).toMatchObject({
          market_value: { number: "200", currency: "EUR" },
          price: { number: "1", currency: "EUR" },
        });
        expect(result.groups[0]!.cost_basis!.currency).toBe("EUR");
        expect(result.valuation).toBe("complete");
      },
    );

    describe("a zero quote", () => {
      // 10 DEAD bought at 50 USD, quoted at 40 USD, then at 0 USD.
      const dead = [
        lot("Assets:Broker", "DEAD", "USD", "50", "2024-01-03", "10", "500"),
      ];
      const PRICES: Cell[][] = [
        ["2024-06-01", "DEAD", map("USD", "40"), "USD"],
        ["2025-01-01", "DEAD", {}, "USD"],
      ];

      it.each(["account", "commodity"] as const)(
        "values the %s group at nothing, not at its older quote",
        (groupBy) => {
          const result = compose(dead, PRICES, groupBy);
          expect(result.groups[0]).toMatchObject({
            cost_basis: { number: "500", currency: "USD" },
            market_value: { number: "0", currency: "USD" },
            price: { number: "0", currency: "USD" },
          });
          expect(result.totals.market_value).toEqual({ USD: "0" });
          expect(result.valuation).toBe("complete");
        },
      );

      it("values a lot with only a zero quote at nothing, not at cost", () => {
        const result = compose(dead, [PRICES[1]!], "account");
        expect(result.groups[0]!.market_value).toEqual({
          number: "0",
          currency: "USD",
        });
        expect(result.missing_prices).toEqual([]);
        expect(result.valuation).toBe("complete");
      });

      it("values the zero quote's commodity directly under a conversion", () => {
        // Costed in EUR: DEAD's own USD quote of zero values it.
        const eur = [
          lot("Assets:Broker", "DEAD", "EUR", "45", "2024-01-03", "10", "450"),
        ];
        const result = compose(
          eur,
          [
            ["2024-06-01", "EUR", map("USD", "1.1"), "USD"],
            ["2025-01-01", "DEAD", {}, "USD"],
          ],
          "account",
        );
        expect(result.groups[0]).toMatchObject({
          cost_basis: { number: "495", currency: "USD" },
          market_value: { number: "0", currency: "USD" },
          price: { number: "0", currency: "USD" },
        });
        expect(result.valuation).toBe("complete");
      });

      it("values an uncosted position at a zero quote", () => {
        const priced: Cell[] = [
          "Assets:Broker",
          "DEAD",
          null,
          null,
          null,
          null,
          map("DEAD", "3"),
          map("DEAD", "3"),
        ];
        const result = compose([priced], PRICES, "account");
        expect(result.groups[0]).toMatchObject({
          cost_basis: null,
          market_value: { number: "0", currency: "USD" },
          price: { number: "0", currency: "USD" },
        });
        expect(result.valuation).toBe("complete");
      });

      it("counts a zero quote's currency as money without an operating currency", () => {
        // XYZ is quoted only in ABC, at zero: ABC is money, so an uncosted
        // ABC balance is cash, as in the CLI.
        const result = composeHoldings({
          ...base,
          rows: [["Assets:Wallet", "ABC", "", map("ABC", "5"), {}, {}, ""]],
          prices: [["2025-01-01", "XYZ", {}, "ABC"]],
          operatingCurrencies: [],
        });
        expect(result.groups).toEqual([]);
      });
    });

    describe("lots that net to zero units", () => {
      // +2 HOOL long at 100 USD, -2 HOOL short at 120 USD, HOOL at 150 USD.
      const long = lot(
        "Assets:Long",
        "HOOL",
        "USD",
        "100",
        "2026-01-02",
        "2",
        "200",
      );
      const short = lot(
        "Assets:Short",
        "HOOL",
        "USD",
        "120",
        "2026-01-03",
        "-2",
        "-240",
      );
      const HOOL: Cell[] = ["2026-01-31", "HOOL", map("USD", "150"), "USD"];

      it("keeps a commodity group whose accounts net to zero", () => {
        const result = compose([long, short], [HOOL], "commodity");
        expect(result.groups).toEqual([
          {
            accounts: ["Assets:Long", "Assets:Short"],
            commodity: "HOOL",
            units: { number: "0", currency: "HOOL" },
            average_cost: null,
            cost_basis: { number: "-40", currency: "USD" },
            market_value: { number: "0", currency: "USD" },
            price: { number: "150", currency: "USD" },
          },
        ]);
        expect(result.totals).toEqual({
          cost_basis: { USD: "-40" },
          market_value: { USD: "0" },
        });
        expect(result.cost_basis_complete).toBe(true);
      });

      it("keeps one account's long and short lots that net to zero", () => {
        // Booking NONE: +3 ACME at 10 USD and -3 at 12 USD stay two lots.
        const rows = [
          lot("Assets:Mixed", "ACME", "USD", "10", "2026-01-04", "3", "30"),
          lot("Assets:Mixed", "ACME", "USD", "12", "2026-01-05", "-3", "-36"),
        ];
        const result = compose(
          rows,
          [["2026-01-31", "ACME", map("USD", "11"), "USD"]],
          "account",
        );
        expect(result.groups).toEqual([
          {
            account: "Assets:Mixed",
            commodity: "ACME",
            units: { number: "0", currency: "ACME" },
            average_cost: null,
            cost_basis: { number: "-6", currency: "USD" },
            market_value: { number: "0", currency: "USD" },
            price: { number: "11", currency: "USD" },
          },
        ]);
      });

      it.each(["account", "commodity"] as const)(
        "still leaves out a %s group whose every lot is sold",
        (groupBy) => {
          const sold = [
            lot("Assets:Long", "HOOL", "USD", "100", "2026-01-02", null, null),
            lot("Assets:Short", "HOOL", "USD", "120", "2026-01-03", null, null),
          ];
          const result = compose(sold, [HOOL], groupBy);
          expect(result.groups).toEqual([]);
          expect(result.totals).toEqual({ cost_basis: {}, market_value: {} });
        },
      );

      it("keeps uncosted positions that net to zero across accounts", () => {
        const uncosted = (account: string, units: string): Cell[] => [
          account,
          "HOOL",
          null,
          null,
          null,
          null,
          map("HOOL", units),
          map("HOOL", units),
        ];
        const result = compose(
          [uncosted("Assets:A", "3"), uncosted("Assets:B", "-3")],
          [HOOL],
          "commodity",
        );
        expect(result.groups).toEqual([
          {
            accounts: ["Assets:A", "Assets:B"],
            commodity: "HOOL",
            units: { number: "0", currency: "HOOL" },
            average_cost: null,
            cost_basis: null,
            market_value: { number: "0", currency: "USD" },
            price: { number: "150", currency: "USD" },
          },
        ]);
      });
    });

    describe("the quote a merged group keeps", () => {
      // 10 VT at 90 EUR and 10 at 80 GBP, no VT quote in USD: each lot is
      // valued through its own cost currency, at quotes of different dates.
      const eur = lot(
        "Assets:Broker",
        "VT",
        "EUR",
        "90",
        "2024-01-03",
        "10",
        "900",
      );
      const gbp = lot(
        "Assets:Broker",
        "VT",
        "GBP",
        "80",
        "2024-01-03",
        "10",
        "800",
      );
      const RATES: Cell[][] = [
        ["2024-06-01", "EUR", map("USD", "1.10"), "USD"],
        ["2024-06-01", "GBP", map("USD", "1.30"), "USD"],
      ];

      it.each([
        ["the GBP lot's later", "2024-03-01", "2024-06-01", "110.5"],
        ["the EUR lot's later", "2024-06-01", "2024-03-01", "110"],
      ])("shows %s quote", (_label, eurDate, gbpDate, price) => {
        const result = compose(
          [eur, gbp],
          [
            [eurDate, "VT", map("EUR", "100"), "EUR"],
            [gbpDate, "VT", map("GBP", "85"), "GBP"],
            ...RATES,
          ],
          "account",
        );
        expect(result.groups).toHaveLength(1);
        expect(result.groups[0]).toMatchObject({
          units: { number: "20", currency: "VT" },
          market_value: { number: "2205", currency: "USD" },
          price: { number: price, currency: "USD" },
        });
      });

      it("breaks a same-day tie by cost currency, not by account order", () => {
        // Under commodity grouping the GBP lot's account sorts first; the
        // CLI still lists the EUR part first and keeps its quote.
        const gbpFirst = lot(
          "Assets:A",
          "VT",
          "GBP",
          "80",
          "2024-01-03",
          "10",
          "800",
        );
        const eurSecond = lot(
          "Assets:B",
          "VT",
          "EUR",
          "90",
          "2024-01-03",
          "10",
          "900",
        );
        const result = compose(
          [gbpFirst, eurSecond],
          [
            ["2024-06-01", "VT", map("EUR", "100"), "EUR"],
            ["2024-06-01", "VT", map("GBP", "85"), "GBP"],
            ...RATES,
          ],
          "commodity",
        );
        expect(result.groups).toHaveLength(1);
        expect(result.groups[0]!.price).toEqual({
          number: "110",
          currency: "USD",
        });
      });
    });

    // w31-routine/314: `bea report holdings` computes in Python's `Decimal` context,
    // 28 significant digits rounded half-even after every operation, and
    // sums a group's lots before it values them. The hosted composer divided
    // with BigNumber's 20 decimal places and valued each lot apart, so a
    // figure through an inverse quote or an average cost lost its last
    // digits. Each expectation is `bea --json report holdings` on the same
    // ledger.
    describe("Python's decimal context", () => {
      // 10 QAHLD {241.37 USD} and 3 QAHLD {245.13 USD}, QAHLD at 250.11 USD,
      // and the euro quoted the usual way round, `price EUR 1.0845 USD`.
      const qahld = [
        lot(
          "Assets:Qa:Broker",
          "QAHLD",
          "USD",
          "241.37",
          "2026-08-30",
          "10",
          "2413.70",
        ),
        lot(
          "Assets:Qa:Broker",
          "QAHLD",
          "USD",
          "245.13",
          "2026-08-31",
          "3",
          "735.39",
        ),
      ];
      const quotes: Cell[][] = [
        ["2026-08-31", "EUR", map("USD", "1.0845"), "USD"],
        ["2026-08-31", "QAHLD", map("USD", "250.11"), "USD"],
      ];

      it.each(["account", "commodity"] as const)(
        "carries an inverse quote's 28 digits through a %s group",
        (groupBy) => {
          const result = compose(qahld, quotes, groupBy, "EUR");
          expect(result.groups[0]).toMatchObject({
            average_cost: {
              number: "223.3634783842252721920771713",
              currency: "EUR",
            },
            cost_basis: {
              number: "2903.725218994928538497003227",
              currency: "EUR",
            },
            market_value: {
              number: "2998.091286307053941908713693",
              currency: "EUR",
            },
            price: { number: "230.622406639004149377593361", currency: "EUR" },
          });
          expect(result.totals).toEqual({
            cost_basis: { EUR: "2903.725218994928538497003227" },
            market_value: { EUR: "2998.091286307053941908713693" },
          });
        },
      );

      it("divides an average cost to 28 digits", () => {
        const result = compose(qahld, quotes, "account");
        expect(result.groups[0]).toMatchObject({
          average_cost: {
            number: "242.2376923076923076923076923",
            currency: "USD",
          },
          market_value: { number: "3251.43", currency: "USD" },
        });
      });

      // `price EUR 3 QSTA` quotes QSTA only in reverse. 5 QSTA at the
      // 28-digit 0.333…3 EUR is 1.666…65, which rounds half-even to …666.
      it("rounds a product half-even", () => {
        const result = compose(
          [
            lot(
              "Assets:Broker",
              "QSTA",
              "EUR",
              "0.30",
              "2026-02-01",
              "5",
              "1.50",
            ),
          ],
          [["2026-03-01", "EUR", map("QSTA", "3"), "QSTA"]],
          "account",
          "EUR",
        );
        expect(result.groups[0]).toMatchObject({
          market_value: {
            number: "1.666666666666666666666666666",
            currency: "EUR",
          },
          price: { number: "0.3333333333333333333333333333", currency: "EUR" },
        });
      });

      // Valued one lot at a time and then added, these four read …181 EUR;
      // `bea` sums the 18 units first and rounds the product once.
      it("values a group's summed units, not each lot", () => {
        const result = compose(
          [
            lot(
              "Assets:Alt",
              "QSTB",
              "USD",
              "101.5",
              "2025-01-07",
              "5",
              "507.5",
            ),
            lot(
              "Assets:Broker",
              "QSTB",
              "USD",
              "0.07",
              "2025-01-07",
              "7",
              "0.49",
            ),
            lot("Assets:Broker", "QSTB", "USD", "10", "2025-01-07", "1", "10"),
            lot(
              "Assets:Broker",
              "QSTB",
              "USD",
              "99.99",
              "2025-01-07",
              "5",
              "499.95",
            ),
          ],
          [
            ["2025-01-10", "EUR", map("USD", "1.10"), "USD"],
            ["2025-01-10", "QSTB", map("USD", "120.5"), "USD"],
          ],
          "commodity",
          "EUR",
        );
        expect(result.groups[0]).toMatchObject({
          units: { number: "18", currency: "QSTB" },
          average_cost: {
            number: "51.41111111111111111111111111",
            currency: "EUR",
          },
          cost_basis: { number: "925.4", currency: "EUR" },
          market_value: {
            number: "1971.818181818181818181818182",
            currency: "EUR",
          },
          price: { number: "109.5454545454545454545454545", currency: "EUR" },
        });
      });

      it("leaves a quotient that comes out even as short as it was", () => {
        const result = compose(
          [
            lot(
              "Assets:Broker",
              "AAPL",
              "USD",
              "150",
              "2026-02-01",
              "10",
              "1500",
            ),
          ],
          [
            ["2026-03-01", "AAPL", map("USD", "175"), "USD"],
            ["2026-03-01", "EUR", map("USD", "1.25"), "USD"],
          ],
          "account",
          "EUR",
        );
        expect(result.groups).toEqual([
          {
            account: "Assets:Broker",
            commodity: "AAPL",
            units: { number: "10", currency: "AAPL" },
            average_cost: { number: "120", currency: "EUR" },
            cost_basis: { number: "1200", currency: "EUR" },
            market_value: { number: "1400", currency: "EUR" },
            price: { number: "140", currency: "EUR" },
          },
        ]);
        expect(result.totals).toEqual({
          cost_basis: { EUR: "1200" },
          market_value: { EUR: "1400" },
        });
      });
    });

    // w31-routine/314: under a conversion `bea` merges every part valued into the
    // same currencies (w1/288), an uncosted position valued on its own
    // included. Its basis is unknown, so the merged row's is too. The
    // hosted composer kept that position on a row of its own.
    describe("an uncosted position in a converted row", () => {
      const uncosted = (account: string, commodity: string, units: string) => [
        account,
        commodity,
        null,
        null,
        null,
        "",
        map(commodity, units),
        map(commodity, units),
      ];

      it("keeps its own row when only a second currency quotes it", () => {
        // 7 QSTB {10 USD} with no USD quote, and 1 QSTB bought `@ 1.27 GBP`,
        // quoted 1.27 GBP, with GBP at 1.27 USD: not a step the 1 QSTB takes
        // (w1/731).
        const rows = [
          uncosted("Assets:Broker", "QSTB", "1"),
          lot("Assets:Broker", "QSTB", "USD", "10", "2026-02-01", "7", "70"),
        ];
        const prices: Cell[][] = [
          ["2026-03-01", "GBP", map("USD", "1.27"), "USD"],
          ["2026-03-01", "QSTB", map("GBP", "1.27"), "GBP"],
        ];
        const result = compose(rows, prices, "account");
        expect(result.groups).toEqual([
          {
            account: "Assets:Broker",
            commodity: "QSTB",
            units: { number: "1", currency: "QSTB" },
            average_cost: null,
            cost_basis: null,
            market_value: { number: "1", currency: "QSTB" },
            price: null,
          },
          {
            account: "Assets:Broker",
            commodity: "QSTB",
            units: { number: "7", currency: "QSTB" },
            average_cost: { number: "10", currency: "USD" },
            cost_basis: { number: "70", currency: "USD" },
            market_value: { number: "70", currency: "USD" },
            price: null,
          },
        ]);
        expect(result.missing_prices).toEqual([{ from: "QSTB", to: "USD" }]);
        // Without a conversion each keeps its own row, as in `bea -x units`.
        expect(
          compose(rows, prices, "account", null).groups.map((group) => [
            group.units.number,
            group.market_value,
            group.cost_basis,
          ]),
        ).toEqual([
          ["1", { number: "1.27", currency: "GBP" }, null],
          [
            "7",
            { number: "70", currency: "USD" },
            { number: "70", currency: "USD" },
          ],
        ]);
      });

      it("shares the row of one of two cost-currency groups", () => {
        // 10 QSTC {8 EUR} and 10 QSTC {10 USD}, 2 QSTC bought `@ 12 USD` in
        // another account, QSTC at 12 USD and no EUR-USD rate.
        const result = compose(
          [
            lot("Assets:Alt", "QSTC", "EUR", "8", "2026-02-01", "10", "80"),
            lot("Assets:Alt", "QSTC", "USD", "10", "2026-02-01", "10", "100"),
            uncosted("Assets:Broker", "QSTC", "2"),
          ],
          [["2026-03-01", "QSTC", map("USD", "12"), "USD"]],
          "commodity",
        );
        expect(result.groups).toEqual([
          {
            accounts: ["Assets:Alt", "Assets:Broker"],
            commodity: "QSTC",
            units: { number: "12", currency: "QSTC" },
            average_cost: null,
            cost_basis: null,
            market_value: { number: "144", currency: "USD" },
            price: { number: "12", currency: "USD" },
          },
          {
            accounts: ["Assets:Alt"],
            commodity: "QSTC",
            units: { number: "10", currency: "QSTC" },
            average_cost: { number: "8", currency: "EUR" },
            cost_basis: { number: "80", currency: "EUR" },
            market_value: { number: "120", currency: "USD" },
            price: { number: "12", currency: "USD" },
          },
        ]);
        expect(result.totals).toEqual({
          cost_basis: { EUR: "80" },
          market_value: { USD: "264" },
        });
        expect(result.missing_prices).toEqual([{ from: "EUR", to: "USD" }]);
      });
    });

    // w31-routine/354: the engine's `cost(sum(position))` of a lot bought at
    // `{0 USD}` (an airdrop, a gift) is `{}`, as stock beanquery's is an
    // empty inventory. `bea report holdings` holds the lot at a basis of
    // 0 USD; the composer left it out, so 100 airdropped QAUNI beside 10
    // bought at 5 USD read 10 QAUNI worth 75 USD. Rows and answers are the
    // engine's and `bea`'s on the same ledgers.
    describe("a lot bought at zero cost", () => {
      const zero = (account: string, units: string, held = "USD"): Cell[] => [
        account,
        "QAUNI",
        held,
        "0",
        "2026-08-30",
        null,
        map("QAUNI", units),
        {},
      ];
      const bought = lot(
        "Assets:Crypto",
        "QAUNI",
        "USD",
        "5.00",
        "2026-08-31",
        "10",
        "50.00",
      );
      const QAUNI: Cell[] = ["2026-08-31", "QAUNI", map("USD", "7.50"), "USD"];
      const scope = (groupBy: "account" | "commodity", accounts: string[]) =>
        groupBy === "account" ? { account: accounts[0]! } : { accounts };

      it.each(["account", "commodity"] as const)(
        "holds a %s group of it alone at a basis of 0",
        (groupBy) => {
          const result = compose(
            [zero("Assets:Crypto", "100")],
            [QAUNI],
            groupBy,
          );
          expect(result.groups).toEqual([
            {
              ...scope(groupBy, ["Assets:Crypto"]),
              commodity: "QAUNI",
              units: { number: "100", currency: "QAUNI" },
              average_cost: { number: "0", currency: "USD" },
              cost_basis: { number: "0", currency: "USD" },
              market_value: { number: "750", currency: "USD" },
              price: { number: "7.5", currency: "USD" },
            },
          ]);
          expect(result.totals).toEqual({
            cost_basis: { USD: "0" },
            market_value: { USD: "750" },
          });
          expect(result.cost_basis_complete).toBe(true);
          expect(result.valuation).toBe("complete");
        },
      );

      it.each(["account", "commodity"] as const)(
        "adds it to a costed lot of the same commodity in a %s group",
        (groupBy) => {
          const result = compose(
            [zero("Assets:Crypto", "100"), bought],
            [QAUNI],
            groupBy,
          );
          expect(result.groups).toEqual([
            {
              ...scope(groupBy, ["Assets:Crypto"]),
              commodity: "QAUNI",
              units: { number: "110", currency: "QAUNI" },
              average_cost: {
                number: "0.4545454545454545454545454545",
                currency: "USD",
              },
              cost_basis: { number: "50", currency: "USD" },
              market_value: { number: "825", currency: "USD" },
              price: { number: "7.5", currency: "USD" },
            },
          ]);
          expect(result.totals).toEqual({
            cost_basis: { USD: "50" },
            market_value: { USD: "825" },
          });
        },
      );

      it("merges it across accounts under commodity grouping", () => {
        const wallet = lot(
          "Assets:Wallet",
          "QAUNI",
          "USD",
          "2.50",
          "2026-08-31",
          "3",
          "7.50",
        );
        const rows = [
          zero("Assets:Crypto", "100"),
          zero("Assets:Wallet", "7"),
          wallet,
        ];
        expect(compose(rows, [QAUNI], "commodity").groups).toEqual([
          {
            accounts: ["Assets:Crypto", "Assets:Wallet"],
            commodity: "QAUNI",
            units: { number: "110", currency: "QAUNI" },
            average_cost: {
              number: "0.06818181818181818181818181818",
              currency: "USD",
            },
            cost_basis: { number: "7.5", currency: "USD" },
            market_value: { number: "825", currency: "USD" },
            price: { number: "7.5", currency: "USD" },
          },
        ]);
        expect(
          compose(rows, [QAUNI], "account").groups.map((group) => [
            group.account,
            group.units.number,
            group.cost_basis,
            group.average_cost,
          ]),
        ).toEqual([
          [
            "Assets:Crypto",
            "100",
            { number: "0", currency: "USD" },
            { number: "0", currency: "USD" },
          ],
          [
            "Assets:Wallet",
            "10",
            { number: "7.5", currency: "USD" },
            { number: "0.75", currency: "USD" },
          ],
        ]);
      });

      it("converts its basis and quote under a conversion", () => {
        // `bea report holdings -x EUR` with `price USD 0.90 EUR`.
        const result = compose(
          [zero("Assets:Crypto", "100"), bought],
          [QAUNI, ["2026-08-31", "USD", map("EUR", "0.90"), "EUR"]],
          "account",
          "EUR",
        );
        expect(result.groups).toEqual([
          {
            account: "Assets:Crypto",
            commodity: "QAUNI",
            units: { number: "110", currency: "QAUNI" },
            average_cost: {
              number: "0.4090909090909090909090909091",
              currency: "EUR",
            },
            cost_basis: { number: "45", currency: "EUR" },
            market_value: { number: "742.5", currency: "EUR" },
            price: { number: "6.75", currency: "EUR" },
          },
        ]);
        expect(result.valuation).toBe("complete");
      });

      it("merges zero-cost lots costed in two currencies under a conversion", () => {
        // 100 QAUNI {0 USD} and 50 QAUNI {0 EUR}, EUR at 1.10 USD.
        const result = compose(
          [zero("Assets:Crypto", "50", "EUR"), zero("Assets:Crypto", "100")],
          [QAUNI, ["2026-08-31", "EUR", map("USD", "1.10"), "USD"]],
          "account",
        );
        expect(result.groups).toEqual([
          {
            account: "Assets:Crypto",
            commodity: "QAUNI",
            units: { number: "150", currency: "QAUNI" },
            average_cost: { number: "0", currency: "USD" },
            cost_basis: { number: "0", currency: "USD" },
            market_value: { number: "1125", currency: "USD" },
            price: { number: "7.5", currency: "USD" },
          },
        ]);
      });

      it("values it at its zero cost when it has no quote", () => {
        const result = compose([zero("Assets:Crypto", "100")], [], "account");
        expect(result.groups[0]).toMatchObject({
          units: { number: "100", currency: "QAUNI" },
          cost_basis: { number: "0", currency: "USD" },
          market_value: { number: "0", currency: "USD" },
          price: null,
        });
        expect(result.valuation).toBe("partial");
        expect(result.missing_prices).toEqual([{ from: "QAUNI", to: "USD" }]);
      });

      it("takes in uncosted units of its commodity, as a costed lot does", () => {
        // 5 QAUNI bought `@ 7.00 USD` beside the airdrop: one row of 105.
        const uncosted: Cell[] = [
          "Assets:Crypto",
          "QAUNI",
          null,
          null,
          null,
          "",
          map("QAUNI", "5"),
          map("QAUNI", "5"),
        ];
        const result = compose(
          [uncosted, zero("Assets:Crypto", "100")],
          [QAUNI],
          "account",
        );
        expect(result.groups).toEqual([
          {
            account: "Assets:Crypto",
            commodity: "QAUNI",
            units: { number: "105", currency: "QAUNI" },
            average_cost: null,
            cost_basis: null,
            market_value: { number: "787.5", currency: "USD" },
            price: { number: "7.5", currency: "USD" },
          },
        ]);
      });

      it.each(["account", "commodity"] as const)(
        "still leaves out a %s group whose zero-cost lot is sold",
        (groupBy) => {
          const sold: Cell[] = [...zero("Assets:Crypto", "100")];
          sold[6] = {};
          const result = compose([sold], [QAUNI], groupBy);
          expect(result.groups).toEqual([]);
          expect(result.totals).toEqual({ cost_basis: {}, market_value: {} });
        },
      );

      it("gets its quote from valueHoldingRows", () => {
        const valued = valueHoldingRows({
          columns: LOT_COLUMNS,
          rows: [zero("Assets:Crypto", "100")],
          prices: [QAUNI],
          conversionTarget: "USD",
          asOf: "2026-11-18",
        });
        expect(valued.rows[0]!.slice(LOT_COLUMNS.length)).toEqual([
          "7.5",
          "",
          "",
          "2026-08-31",
          "",
        ]);
      });
    });
  });

  it("answers empty holdings with complete valuation", () => {
    const result = composeHoldings({ ...base, rows: [] });
    expect(result.groups).toEqual([]);
    expect(result.valuation).toBe("complete");
    expect(result.totals).toEqual({ cost_basis: {}, market_value: {} });
  });
});
