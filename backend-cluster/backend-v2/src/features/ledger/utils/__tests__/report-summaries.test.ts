import {
  flattenHierarchy,
  resolveCurrency,
  summarizeBalanceSheet,
  summarizeIncomeStatement,
  summarizeIntervalTotals,
  summarizeOverview,
} from "@/features/ledger/utils/report-summaries";
import type {
  DateAndBalanceWithAccountBalancePublic,
  IncomeStatementDataPublic,
  OverviewPublic,
  SerializableTreeNodePublic,
} from "@/foundation/fava";

/**
 * w2/m28:t002. The projections that made the statements usable to an agent.
 * The cases here are the ones a chart payload hides: which currency a total is
 * in, whether a parent and its children are counted twice, and what an empty
 * ledger answers.
 */

type TreeNode = SerializableTreeNodePublic;

const node = (
  account: string,
  balance: Record<string, string>,
  children: TreeNode[] = [],
  balanceChildren: Record<string, string> = {},
): TreeNode => ({
  account,
  balance,
  balance_children: balanceChildren,
  children,
  has_txns: true,
});

describe("resolveCurrency", () => {
  it("honours the requested conversion when the data carries it", () => {
    expect(resolveCurrency([{ USD: "1", EUR: "2" }], "EUR")).toBe("EUR");
  });

  it("ignores a requested currency the ledger never uses", () => {
    // Reporting zeroes in a currency nothing is denominated in reads as "no
    // money", which is a worse answer than "here is the currency you have".
    expect(resolveCurrency([{ USD: "1" }, { USD: "2" }], "JPY")).toBe("USD");
  });

  it("picks the most common currency when none is requested", () => {
    expect(resolveCurrency([{ USD: "1" }, { USD: "2" }, { EUR: "3" }])).toBe(
      "USD",
    );
  });

  it("survives a period with no balance at all", () => {
    expect(() =>
      resolveCurrency([undefined as never, { USD: "1" }]),
    ).not.toThrow();
  });
});

describe("flattenHierarchy", () => {
  it("reports each account's own balance, never its children's as well", () => {
    const tree = node(
      "Assets",
      {},
      [
        node("Assets:Cash", { USD: "100" }),
        node("Assets:Bank", { USD: "250" }, [
          node("Assets:Bank:Savings", { USD: "900" }),
        ]),
      ],
      { USD: "1250" },
    );
    expect(flattenHierarchy(tree, "USD")).toEqual([
      { account: "Assets:Cash", balance: 100 },
      { account: "Assets:Bank", balance: 250 },
      { account: "Assets:Bank:Savings", balance: 900 },
    ]);
  });

  it("drops zero-balance accounts — the vocabulary resource lists what exists", () => {
    const tree = node("Assets", {}, [
      node("Assets:Cash", { USD: "0" }),
      node("Assets:Bank", { USD: "5" }),
    ]);
    expect(flattenHierarchy(tree, "USD")).toEqual([
      { account: "Assets:Bank", balance: 5 },
    ]);
  });

  it("returns nothing rather than throwing for a missing hierarchy", () => {
    expect(flattenHierarchy(undefined, "USD")).toEqual([]);
  });
});

describe("summarizeBalanceSheet", () => {
  const data = {
    net_worth_data: [
      { date: "2026-01-31", balance: { USD: "900" } },
      { date: "2026-02-28", balance: { USD: "1150" } },
    ],
    assets_data: [],
    liabilities_data: [],
    equity_data: [],
    assets_hierarchy_data: node(
      "Assets",
      {},
      [node("Assets:Cash", { USD: "1250" })],
      { USD: "1250" },
    ),
    liabilities_hierarchy_data: node(
      "Liabilities",
      {},
      [node("Liabilities:Card", { USD: "-100" })],
      { USD: "-100" },
    ),
    equity_hierarchy_data: node("Equity", {}, [], {}),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;

  it("states the totals and the accounts behind them", () => {
    expect(summarizeBalanceSheet(data)).toEqual({
      asOf: "2026-02-28",
      currency: "USD",
      valuation: "latest-price",
      assets: 1250,
      liabilities: -100,
      equity: 0,
      netWorth: 1150,
      byAccount: [
        { account: "Assets:Cash", balance: 1250 },
        { account: "Liabilities:Card", balance: -100 },
      ],
    });
  });

  it("answers an empty ledger without inventing a date", () => {
    const summary = summarizeBalanceSheet({
      ...data,
      net_worth_data: [],
    });
    expect(summary.asOf).toBeNull();
    // With no series to read from, net worth falls back to assets plus
    // liabilities — which is the identity, not a guess.
    expect(summary.netWorth).toBe(1150);
  });

  /**
   * w6/006. A filter that selects one transfer cancels every aggregate — the
   * net-worth point and the Assets root are empty maps — while both accounts
   * still hold money. The currency then came from the request alone: a
   * strategy name or a currency nothing carries, under which every account
   * read as zero and vanished.
   */
  describe("when a transfer cancels every aggregate", () => {
    const transfer = (currency: string) =>
      ({
        net_worth_data: [{ date: "2026-03-31", balance: {} }],
        assets_data: [],
        liabilities_data: [],
        equity_data: [],
        assets_hierarchy_data: node("Assets", {}, [
          node("Assets:Bank", {}, [
            node("Assets:Bank:Checking", { [currency]: "-500" }),
            node("Assets:Bank:Savings", { [currency]: "500" }),
            node("Assets:Bank:Unused", {}),
          ]),
        ]),
        liabilities_hierarchy_data: node("Liabilities", {}),
        equity_hierarchy_data: node("Equity", {}),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any;
    const summary = (currency: string, valuation = "latest-price") => ({
      asOf: "2026-03-31",
      currency,
      valuation,
      assets: 0,
      liabilities: 0,
      equity: 0,
      netWorth: 0,
      byAccount: [
        { account: "Assets:Bank:Checking", balance: -500 },
        { account: "Assets:Bank:Savings", balance: 500 },
      ],
    });

    it.each([
      ["units", "units"],
      ["at_cost", "cost"],
      ["at_value", "latest-price"],
      ["USD", "latest-price"],
      [undefined, "latest-price"],
    ])(
      "keeps both signed accounts in USD with conversion=%s",
      (conversion, valuation) => {
        expect(summarizeBalanceSheet(transfer("USD"), conversion)).toEqual(
          summary("USD", valuation),
        );
      },
    );

    it("reports the accounts' currency, not one the request names but nothing carries", () => {
      // EUR was asked for but nothing carries it, so nothing was converted:
      // the totals are units, not EUR prices (w23-routine/050).
      // ...and it says so: the USD stayed USD for want of a EUR price.
      expect(summarizeBalanceSheet(transfer("USD"), "EUR")).toEqual({
        ...summary("USD", "units"),
        missingPrices: [{ from: "USD", to: "EUR" }],
      });
    });

    it("reads a non-USD ledger's currency from its accounts", () => {
      expect(summarizeBalanceSheet(transfer("CHF"), "units")).toEqual(
        summary("CHF", "units"),
      );
    });

    // w31-routine/362: the operating currency is a fallback, not evidence. A USD
    // ledger's EUR-only transfer reads in EUR, as its accounts hold it.
    // Omitted, the conversion went to USD and left the EUR as it was, so
    // the EUR figures are units (w31-routine/413).
    it.each([
      ["units", "units"],
      ["at_cost", "cost"],
      ["at_value", "latest-price"],
      [undefined, "units"],
    ])(
      "reads a USD ledger's EUR-only transfer in EUR with conversion=%s",
      (conversion, valuation) => {
        expect(
          summarizeBalanceSheet(transfer("EUR"), conversion, ["USD"]),
        ).toEqual(summary("EUR", valuation));
      },
    );

    it("honours a requested currency the accounts do carry", () => {
      const mixed = transfer("USD");
      mixed.assets_hierarchy_data.children[0].children[0].balance = {
        USD: "-500",
        EUR: "-40",
      };
      mixed.assets_hierarchy_data.children[0].children[1].balance = {
        USD: "500",
        EUR: "40",
      };
      expect(summarizeBalanceSheet(mixed, "EUR")).toEqual({
        ...summary("EUR"),
        // The USD legs stayed USD under a EUR conversion, so no price
        // reached EUR, though they net to nothing (w31-routine/363).
        missingPrices: [{ from: "USD", to: "EUR" }],
        byAccount: [
          { account: "Assets:Bank:Checking", balance: -40 },
          { account: "Assets:Bank:Savings", balance: 40 },
        ],
      });
    });

    /**
     * w31-routine/363. With an explicit `conversion=USD` and no EUR price, a USD
     * ledger's EUR transfer stays in EUR on both accounts while no total
     * holds any EUR. `missingPrices` read only the totals, so the summary
     * read as an empty USD sheet. It now names EUR; the EUR accounts stay
     * out of `byAccount`, as they do when the EUR does not net to zero.
     */
    it("names the EUR a USD conversion could not price, though it nets to zero", () => {
      expect(summarizeBalanceSheet(transfer("EUR"), "USD", ["USD"])).toEqual({
        ...summary("USD"),
        missingPrices: [{ from: "EUR", to: "USD" }],
        byAccount: [],
      });
    });

    it("names it beside the USD accounts it leaves listed", () => {
      // The live engine's shape for a USD ledger with 100 USD opened and a
      // 40 EUR move between two accounts, under conversion=USD.
      const sheet = {
        net_worth_data: [{ date: "2026-09-15", balance: { USD: "100.00" } }],
        assets_data: [],
        liabilities_data: [],
        equity_data: [],
        assets_hierarchy_data: node(
          "Assets",
          {},
          [
            node(
              "Assets:Bank",
              {},
              [
                node("Assets:Bank:Checking", { USD: "100.00" }),
                node("Assets:Bank:Euro", { EUR: "40.00" }),
                node("Assets:Bank:Euro2", { EUR: "-40.00" }),
              ],
              { USD: "100.00" },
            ),
          ],
          { USD: "100.00" },
        ),
        liabilities_hierarchy_data: node("Liabilities", {}),
        equity_hierarchy_data: node(
          "Equity",
          {},
          [node("Equity:Opening", { USD: "-100.00" })],
          { USD: "-100.00" },
        ),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any;
      expect(summarizeBalanceSheet(sheet, "USD", ["USD"])).toEqual({
        asOf: "2026-09-15",
        currency: "USD",
        valuation: "latest-price",
        missingPrices: [{ from: "EUR", to: "USD" }],
        assets: 100,
        liabilities: 0,
        equity: -100,
        netWorth: 100,
        byAccount: [
          { account: "Assets:Bank:Checking", balance: 100 },
          { account: "Equity:Opening", balance: -100 },
        ],
      });
      // Without a conversion nothing was asked to convert.
      expect(
        summarizeBalanceSheet(sheet, undefined, ["USD"]),
      ).not.toHaveProperty("missingPrices");
    });

    it("never labels a truly empty sheet with a strategy name", () => {
      const empty = {
        ...transfer("USD"),
        assets_hierarchy_data: node("Assets", {}),
      };
      expect(summarizeBalanceSheet(empty, "units")).toMatchObject({
        currency: "USD",
        byAccount: [],
      });
      // An explicit currency keeps its existing default.
      expect(summarizeBalanceSheet(empty, "EUR").currency).toBe("EUR");
    });

    it("keeps the aggregate policy whenever an aggregate names a currency", () => {
      // EUR is the aggregates' only currency, so it wins even though the
      // accounts hold more USD — the evidence order is unchanged.
      const withAggregate = {
        ...transfer("USD"),
        net_worth_data: [{ date: "2026-03-31", balance: { EUR: "0.01" } }],
      };
      expect(summarizeBalanceSheet(withAggregate, "units").currency).toBe(
        "EUR",
      );
    });
  });
});

describe("summarizeIncomeStatement", () => {
  const date = "2026-02-28";
  const empty: IncomeStatementDataPublic = {
    net_profit_data: [{ date, balance: {} }],
    income_data: [{ date, balance: {}, account_balances: {} }],
    expenses_data: [{ date, balance: {}, account_balances: {} }],
    income_hierarchy_data: node("Income", {}),
    expenses_hierarchy_data: node("Expenses", {}),
  };

  it.each(["units", "at_cost", "at_value", undefined, "EUR"])(
    "uses the empty currency fallback rather than conversion=%s as a label",
    (conversion) => {
      const currency = conversion === "EUR" ? "EUR" : "USD";
      expect(summarizeIncomeStatement(empty, conversion, "2026-02")).toEqual({
        period: { from: null, to: date, time: "2026-02" },
        currency,
        income: 0,
        expenses: 0,
        net: -0,
        byAccount: [],
      });
      expect(
        summarizeIncomeStatement(
          { ...empty, net_profit_data: [], income_data: [], expenses_data: [] },
          conversion,
        ),
      ).toEqual({
        period: { from: null, to: null, time: null },
        currency,
        income: 0,
        expenses: 0,
        net: -0,
        byAccount: [],
      });
    },
  );

  it.each([
    {
      name: "profit",
      conversion: "units",
      income: "-100.25",
      expenses: "60",
      netBalance: "-40.25",
      net: 40.25,
      byAccount: [
        { account: "Income:Sales", balance: -100.25 },
        { account: "Expenses:Operations", balance: 60 },
      ],
    },
    {
      name: "loss",
      conversion: "at_cost",
      income: "0",
      expenses: "3200",
      netBalance: "3200",
      net: -3200,
      byAccount: [{ account: "Expenses:Operations", balance: 3200 }],
    },
    {
      name: "zero net with nonzero accounts",
      conversion: "at_value",
      income: "-100",
      expenses: "100",
      netBalance: "0",
      net: -0,
      byAccount: [
        { account: "Income:Sales", balance: -100 },
        { account: "Expenses:Operations", balance: 100 },
      ],
    },
  ])("preserves observed MUSD $name amounts and accounts", (entry) => {
    const data: IncomeStatementDataPublic = {
      net_profit_data: [{ date, balance: { MUSD: entry.netBalance } }],
      income_data: [
        {
          date,
          balance: { MUSD: entry.income },
          account_balances: { "Income:Sales": { MUSD: entry.income } },
        },
      ],
      expenses_data: [
        {
          date,
          balance: { MUSD: entry.expenses },
          account_balances: { "Expenses:Operations": { MUSD: entry.expenses } },
        },
      ],
      income_hierarchy_data: node(
        "Income",
        {},
        [node("Income:Sales", { MUSD: entry.income })],
        { MUSD: entry.income },
      ),
      expenses_hierarchy_data: node(
        "Expenses",
        {},
        [node("Expenses:Operations", { MUSD: entry.expenses })],
        { MUSD: entry.expenses },
      ),
    };
    expect(summarizeIncomeStatement(data, entry.conversion)).toEqual({
      period: { from: null, to: date, time: null },
      currency: "MUSD",
      income: Number(entry.income),
      expenses: Number(entry.expenses),
      net: entry.net,
      byAccount: entry.byAccount,
    });
  });

  it("derives profit from beancount's signs rather than subtracting", () => {
    const summary = summarizeIncomeStatement(
      {
        // Chart points are dated by their bucket's inclusive end.
        net_profit_data: [
          { date: "2026-01-31", balance: { USD: "-40" } },
          { date: "2026-12-31", balance: { USD: "-40" } },
        ],
        income_data: [],
        expenses_data: [],
        income_hierarchy_data: node(
          "Income",
          {},
          [node("Income:Salary", { USD: "-100" })],
          { USD: "-100" },
        ),
        expenses_hierarchy_data: node(
          "Expenses",
          {},
          [node("Expenses:Food", { USD: "60" })],
          { USD: "60" },
        ),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any,
      "USD",
      "2026",
    );

    // January 31 ends the first bucket; it is not where 2026's totals start,
    // and the payload names no start, so the summary claims none (w6/005).
    expect(summary.period).toEqual({
      from: null,
      to: "2026-12-31",
      time: "2026",
    });
    expect(summary.income).toBe(-100);
    expect(summary.expenses).toBe(60);
    // Income is negative in beancount, so profit is the negated sum — 40, not
    // -160 as a naive subtraction would give.
    expect(summary.net).toBe(40);
    expect(summary.byAccount).toEqual([
      { account: "Income:Salary", balance: -100 },
      { account: "Expenses:Food", balance: 60 },
    ]);
  });

  /**
   * w31-routine/362. A period whose only entry moves 40 EUR between two expense (or
   * two income) accounts nets to nothing: the net-profit point and both roots
   * are empty maps. The currency then fell back to the operating USD, both
   * accounts read as zero there, and `byAccount` came back empty — while
   * interval totals and the balance sheet already read the accounts (w6/004,
   * w6/006).
   */
  describe("when a reclassification cancels every aggregate", () => {
    const day = "2026-09-15";
    const reclass = (
      root: "Income" | "Expenses",
      currency: string,
      amount = "40.00",
    ): IncomeStatementDataPublic => {
      const moved = node(root, {}, [
        node(`${root}:Qa`, {}, [
          node(`${root}:Qa:Meals`, { [currency]: amount }),
          node(`${root}:Qa:Travel`, { [currency]: `-${amount}` }),
          node(`${root}:Qa:Unused`, {}),
        ]),
      ]);
      return {
        net_profit_data: [{ date: day, balance: {} }],
        income_data: [],
        expenses_data: [],
        income_hierarchy_data: root === "Income" ? moved : node("Income", {}),
        expenses_hierarchy_data:
          root === "Expenses" ? moved : node("Expenses", {}),
      };
    };
    const summary = (root: string, currency: string, amount = 40) => ({
      period: { from: null, to: day, time: day },
      currency,
      income: 0,
      expenses: 0,
      net: -0,
      byAccount: [
        { account: `${root}:Qa:Meals`, balance: amount },
        { account: `${root}:Qa:Travel`, balance: -amount },
      ],
    });

    it.each(
      (["Expenses", "Income"] as const).flatMap((root) =>
        [undefined, "units", "at_cost", "at_value"].map(
          (conversion) => [root, conversion] as const,
        ),
      ),
    )(
      "keeps a USD ledger's EUR %s reclassification with conversion=%s",
      (root, conversion) => {
        expect(
          summarizeIncomeStatement(reclass(root, "EUR"), conversion, day, [
            "USD",
          ]),
        ).toEqual(summary(root, "EUR"));
      },
    );

    it("keeps the same reclassification in the operating currency", () => {
      expect(
        summarizeIncomeStatement(
          reclass("Expenses", "USD", "12.00"),
          "units",
          day,
          ["USD"],
        ),
      ).toEqual(summary("Expenses", "USD", 12));
    });

    it("honours a requested currency the accounts carry", () => {
      expect(
        summarizeIncomeStatement(reclass("Expenses", "EUR"), "EUR", day, [
          "USD",
        ]),
      ).toEqual(summary("Expenses", "EUR"));
    });

    it("keeps a requested operating currency ahead of the accounts' evidence", () => {
      // The precedence is unchanged: an explicit operating currency is what
      // the caller asked for, and the EUR rows hold nothing in it.
      expect(
        summarizeIncomeStatement(reclass("Expenses", "EUR"), "USD", day, [
          "USD",
        ]),
      ).toMatchObject({ currency: "USD", net: -0, byAccount: [] });
    });

    it("keeps the aggregate policy whenever an aggregate names a currency", () => {
      // A USD lunch elsewhere in the period names USD, so the EUR
      // reclassification is left to the existing single-currency rule.
      const withLunch = reclass("Expenses", "EUR");
      withLunch.net_profit_data = [{ date: day, balance: { USD: "12" } }];
      withLunch.expenses_hierarchy_data.children.push(
        node("Expenses:Food", { USD: "12" }),
      );
      withLunch.expenses_hierarchy_data.balance_children = { USD: "12" };
      expect(
        summarizeIncomeStatement(withLunch, "units", day, ["USD"]),
      ).toMatchObject({
        currency: "USD",
        expenses: 12,
        net: -12,
        byAccount: [{ account: "Expenses:Food", balance: 12 }],
      });
      // Under conversion=USD the EUR rows were not converted either (w31-routine/363).
      expect(
        summarizeIncomeStatement(withLunch, "USD", day, ["USD"]),
      ).toMatchObject({
        currency: "USD",
        missingPrices: [{ from: "EUR", to: "USD" }],
        byAccount: [{ account: "Expenses:Food", balance: 12 }],
      });
    });

    /**
     * w31-routine/363. With an explicit `conversion=USD` and no EUR price, the
     * reclassification stays in EUR on both accounts while no total holds
     * any EUR. `missingPrices` read only the totals, so the summary read as
     * an empty USD period. It now names EUR, and the EUR accounts stay out
     * of `byAccount`, as a period whose EUR does not net to zero leaves them.
     */
    it.each(["Expenses", "Income"] as const)(
      "names the EUR a USD conversion could not price in a %s reclassification",
      (root) => {
        expect(
          summarizeIncomeStatement(reclass(root, "EUR"), "USD", day, ["USD"]),
        ).toEqual({
          ...summary(root, "USD"),
          missingPrices: [{ from: "EUR", to: "USD" }],
          byAccount: [],
        });
      },
    );

    it("answers as a EUR period that does not net to zero answers", () => {
      const dinner: IncomeStatementDataPublic = {
        net_profit_data: [{ date: day, balance: { EUR: "40.00" } }],
        income_data: [],
        expenses_data: [],
        income_hierarchy_data: node("Income", {}),
        expenses_hierarchy_data: node(
          "Expenses",
          {},
          [
            node(
              "Expenses:Qa",
              {},
              [node("Expenses:Qa:Meals", { EUR: "40.00" })],
              { EUR: "40.00" },
            ),
          ],
          { EUR: "40.00" },
        ),
      };
      expect(summarizeIncomeStatement(dinner, "USD", day, ["USD"])).toEqual({
        ...summary("Expenses", "USD"),
        otherCurrencies: { EUR: -40 },
        missingPrices: [{ from: "EUR", to: "USD" }],
        byAccount: [],
      });
    });

    it("names nothing once a price converted the accounts", () => {
      // 40 EUR at 1.10 is what the engine sends when the price exists.
      expect(
        summarizeIncomeStatement(
          reclass("Expenses", "USD", "44.00"),
          "USD",
          day,
          ["USD"],
        ),
      ).toEqual(summary("Expenses", "USD", 44));
    });
  });
});

describe("summarizeOverview", () => {
  const date = "2026-02-28";
  const empty: OverviewPublic = {
    as_of: date,
    net_worth_data: [{ date, balance: {} }],
    assets_data: [{ date, balance: {} }],
    liabilities_data: [{ date, balance: {} }],
    income_data: [{ date, balance: {} }],
    expenses_data: [{ date, balance: {} }],
    income_interval_data: [{ date, balance: {}, account_balances: {} }],
    expenses_interval_data: [{ date, balance: {}, account_balances: {} }],
    assets_hierarchy_data: node("Assets", {}),
    liabilities_hierarchy_data: node("Liabilities", {}),
    income_hierarchy_data: node("Income", {}),
    expenses_hierarchy_data: node("Expenses", {}),
  };

  it.each(["units", "at_cost", "at_value", undefined, "EUR"])(
    "uses the empty currency fallback rather than conversion=%s as a label",
    (conversion) => {
      const currency = conversion === "EUR" ? "EUR" : "USD";
      expect(summarizeOverview(empty, conversion)).toEqual({
        asOf: date,
        currency,
        netWorth: 0,
        series: [{ date, netWorth: 0 }],
      });
      expect(
        summarizeOverview(
          { ...empty, as_of: null, net_worth_data: [] },
          conversion,
        ),
      ).toEqual({ asOf: null, currency, netWorth: 0, series: [] });
    },
  );

  it("keeps observed MUSD and all signed series amounts, including a final zero", () => {
    const data = {
      ...empty,
      as_of: "2026-03-31",
      net_worth_data: [
        { date: "2026-01-31", balance: { MUSD: "10.50" } },
        { date, balance: { MUSD: "-5.25" } },
        { date: "2026-03-31", balance: { MUSD: "0" } },
      ],
    };
    for (const conversion of ["units", "at_cost", "at_value", undefined]) {
      expect(summarizeOverview(data, conversion)).toEqual({
        asOf: "2026-03-31",
        currency: "MUSD",
        netWorth: 0,
        series: [
          { date: "2026-01-31", netWorth: 10.5 },
          { date, netWorth: -5.25 },
          { date: "2026-03-31", netWorth: 0 },
        ],
      });
    }
  });

  it("keeps the net-worth series and drops the eleven chart series", () => {
    expect(
      summarizeOverview({
        as_of: date,
        net_worth_data: [
          { date: "2026-01-31", balance: { USD: "10" } },
          { date: "2026-02-28", balance: { USD: "20" } },
        ],
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any),
    ).toEqual({
      asOf: date,
      currency: "USD",
      netWorth: 20,
      series: [
        { date: "2026-01-31", netWorth: 10 },
        { date: "2026-02-28", netWorth: 20 },
      ],
    });
  });

  it("reports zero rather than undefined for a ledger with no history", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(summarizeOverview({ net_worth_data: [] } as any).netWorth).toBe(0);
  });

  // w31-routine/363: the accounts behind net worth count, as on the balance sheet.
  it("names a currency its accounts hold though net worth nets it to zero", () => {
    const data = {
      ...empty,
      net_worth_data: [{ date, balance: { USD: "100" } }],
      assets_hierarchy_data: node(
        "Assets",
        {},
        [
          node("Assets:Checking", { USD: "100" }),
          node("Assets:Euro", { EUR: "40" }),
        ],
        { USD: "100", EUR: "40" },
      ),
      liabilities_hierarchy_data: node(
        "Liabilities",
        {},
        [node("Liabilities:Card", { EUR: "-40" })],
        { EUR: "-40" },
      ),
    };
    expect(summarizeOverview(data, "USD", ["USD"])).toEqual({
      asOf: date,
      currency: "USD",
      netWorth: 100,
      missingPrices: [{ from: "EUR", to: "USD" }],
      series: [{ date, netWorth: 100 }],
    });
    for (const conversion of ["units", "at_value", undefined])
      expect(summarizeOverview(data, conversion, ["USD"])).not.toHaveProperty(
        "missingPrices",
      );
  });

  /**
   * w31-routine/813. Rent entered for February and March is in the series, and
   * the headline read its last point: 13,498.51 for a person who has 17,098.51.
   */
  describe("with entries dated ahead", () => {
    const ahead: OverviewPublic = {
      ...empty,
      as_of: "2027-01-02",
      net_worth_data: [
        { date: "2026-12-31", balance: { USD: "17108.51" } },
        { date: "2027-01-31", balance: { USD: "17098.51" } },
        { date: "2027-02-28", balance: { USD: "15298.51", EUR: "40" } },
        { date: "2027-03-31", balance: { USD: "13498.51", EUR: "40" } },
      ],
    };
    const headline = (data: OverviewPublic) => {
      const { asOf, netWorth, otherCurrencies } = summarizeOverview(data);
      return { asOf, netWorth, ...(otherCurrencies && { otherCurrencies }) };
    };

    it("reads the point that holds the day the ledger service gives", () => {
      // The later euros are not held yet, so the headline does not name them.
      expect(headline(ahead)).toEqual({
        asOf: "2027-01-02",
        netWorth: 17098.51,
      });
    });

    it("keeps the points ahead in the series", () => {
      expect(summarizeOverview(ahead).series.at(-1)).toEqual({
        date: "2027-03-31",
        netWorth: 13498.51,
        otherCurrencies: { EUR: 40 },
      });
    });

    it.each([
      ["the last day of an interval", "2026-12-31", 17108.51],
      ["the first day of one", "2027-01-01", 17098.51],
      ["the last day of the series", "2027-03-31", 13498.51],
    ])("reads the interval of %s", (_name, as_of, netWorth) => {
      expect(headline({ ...ahead, as_of })).toMatchObject({
        asOf: as_of,
        netWorth,
      });
    });

    it("names what the headline itself leaves out", () => {
      expect(headline({ ...ahead, as_of: "2027-02-28" })).toEqual({
        asOf: "2027-02-28",
        netWorth: 15298.51,
        otherCurrencies: { EUR: 40 },
      });
    });

    it("claims no day when the ledger service gives none", () => {
      const { as_of: _, ...older } = ahead;
      expect(headline(older)).toMatchObject({ asOf: null, netWorth: 13498.51 });
    });
  });

  /**
   * w31-routine/788. Each point is valued at its own date, and only the headline
   * said what it left out: a fund first quoted in April read as a gain of all
   * it is worth.
   */
  describe("a point that leaves something out", () => {
    const fund: OverviewPublic = {
      ...empty,
      as_of: "2026-04-30",
      net_worth_data: [
        {
          date: "2026-03-31",
          balance: { USD: "8000", VT: "20" },
          missing_price_dates: [
            {
              from: "VT",
              to: "USD",
              date: "2026-03-31",
              first_price_date: "2026-04-30",
            },
          ],
        },
        { date: "2026-04-30", balance: { USD: "10200" } },
      ],
    };
    const series = [
      { date: "2026-03-31", netWorth: 8000, otherCurrencies: { VT: 20 } },
      { date: "2026-04-30", netWorth: 10200 },
    ];

    it.each(["units", "at_cost", "at_value", undefined])(
      "names it at that point alone under conversion=%s",
      (conversion) => {
        expect(summarizeOverview(fund, conversion, ["USD"])).toEqual({
          asOf: "2026-04-30",
          currency: "USD",
          netWorth: 10200,
          series,
        });
      },
    );

    it("names the pair, its days and its first price under a currency", () => {
      expect(summarizeOverview(fund, "USD", ["USD"])).toEqual({
        asOf: "2026-04-30",
        currency: "USD",
        netWorth: 10200,
        missingPrices: [
          {
            from: "VT",
            to: "USD",
            dates: ["2026-03-31"],
            firstPriceDate: "2026-04-30",
          },
        ],
        series,
      });
    });

    it("says it at the latest point and in the headline alike", () => {
      const open = {
        ...fund,
        as_of: "2026-03-31",
        net_worth_data: fund.net_worth_data.slice(0, 1),
      };
      expect(summarizeOverview(open, undefined, ["USD"])).toEqual({
        asOf: "2026-03-31",
        currency: "USD",
        netWorth: 8000,
        otherCurrencies: { VT: 20 },
        series: series.slice(0, 1),
      });
    });

    it("reads a point that holds nothing but the rest as zero, and names the rest", () => {
      const only: OverviewPublic = {
        ...empty,
        net_worth_data: [
          { date: "2026-03-31", balance: { VT: "20" } },
          { date: "2026-04-30", balance: { USD: "2200" } },
        ],
      };
      expect(summarizeOverview(only, undefined, ["USD"]).series).toEqual([
        { date: "2026-03-31", netWorth: 0, otherCurrencies: { VT: 20 } },
        { date: "2026-04-30", netWorth: 2200 },
      ]);
    });

    it("adds nothing to a ledger valued at every point", () => {
      const valued = {
        ...empty,
        as_of: "2026-04-30",
        net_worth_data: [
          { date: "2026-03-31", balance: { USD: "10000" } },
          { date: "2026-04-30", balance: { USD: "10200" } },
        ],
      };
      for (const conversion of [undefined, "USD", "at_value"])
        expect(
          JSON.stringify(summarizeOverview(valued, conversion, ["USD"])),
        ).toBe(
          '{"asOf":"2026-04-30","currency":"USD","netWorth":10200,"series":[{"date":"2026-03-31","netWorth":10000},{"date":"2026-04-30","netWorth":10200}]}',
        );
    });
  });
});

describe("summarizeIntervalTotals", () => {
  const strategies = ["units", "at_cost", "at_value"] as const;
  const march: DateAndBalanceWithAccountBalancePublic = {
    date: "2026-03-31",
    balance: {},
    account_balances: {
      "Assets:Bank:Checking": { USD: "-500" },
      "Assets:Bank:Savings": { USD: "500" },
      "Assets:Bank:Unused": { USD: "0" },
      "Assets:Bank:NegativeZero": { USD: "-0" },
    },
  };
  const expectedMarch = {
    period: "2026-03-31",
    total: 0,
    byAccount: [
      { account: "Assets:Bank:Checking", balance: -500 },
      { account: "Assets:Bank:Savings", balance: 500 },
    ],
  };

  it("states the currency once and drops zero accounts", () => {
    expect(
      summarizeIntervalTotals([
        {
          date: "2026-01",
          balance: { USD: "30" },
          account_balances: {
            "Expenses:Food": { USD: "30" },
            "Expenses:Rent": { USD: "0" },
          },
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ] as any),
    ).toEqual({
      currency: "USD",
      intervals: [
        {
          period: "2026-01",
          total: 30,
          byAccount: [{ account: "Expenses:Food", balance: 30 }],
        },
      ],
    });
  });

  it.each(strategies)(
    "preserves signed zero-net account movements with %s",
    (conversion) => {
      expect(summarizeIntervalTotals([march], conversion)).toEqual({
        currency: "USD",
        intervals: [expectedMarch],
      });
    },
  );

  it("preserves the explicit supported USD control for zero-net movements", () => {
    expect(summarizeIntervalTotals([march], "USD")).toEqual({
      currency: "USD",
      intervals: [expectedMarch],
    });
  });

  it.each(strategies)(
    "keeps March identical in narrow and wide windows with %s",
    (conversion) => {
      const opening: DateAndBalanceWithAccountBalancePublic = {
        date: "2026-01-31",
        balance: { USD: "1000" },
        account_balances: { "Assets:Bank:Checking": { USD: "1000" } },
      };
      const narrow = summarizeIntervalTotals([march], conversion);
      const wide = summarizeIntervalTotals([opening, march], conversion);
      expect(narrow).toEqual({ currency: "USD", intervals: [expectedMarch] });
      expect(wide).toEqual({
        currency: "USD",
        intervals: [
          {
            period: "2026-01-31",
            total: 1000,
            byAccount: [{ account: "Assets:Bank:Checking", balance: 1000 }],
          },
          expectedMarch,
        ],
      });
    },
  );

  it.each(strategies)(
    "infers non-USD zero-net currency from accounts with %s",
    (conversion) => {
      const euro: DateAndBalanceWithAccountBalancePublic = {
        date: "2026-03-31",
        balance: {},
        account_balances: {
          "Assets:Bank:Checking": { EUR: "-500" },
          "Assets:Bank:Savings": { EUR: "500" },
        },
      };
      expect(summarizeIntervalTotals([euro], conversion)).toEqual({
        currency: "EUR",
        intervals: [expectedMarch],
      });
    },
  );

  it.each(strategies)(
    "uses the existing default for genuinely empty results with %s",
    (conversion) => {
      expect(summarizeIntervalTotals([], conversion)).toEqual({
        currency: "USD",
        intervals: [],
      });
      expect(
        summarizeIntervalTotals(
          [{ date: "2026-03-31", balance: {}, account_balances: {} }],
          conversion,
        ),
      ).toEqual({
        currency: "USD",
        intervals: [{ period: "2026-03-31", total: 0, byAccount: [] }],
      });
    },
  );

  it.each(strategies)(
    "preserves nonzero-net totals, signs and zero-account omission with %s",
    (conversion) => {
      expect(
        summarizeIntervalTotals(
          [
            {
              ...march,
              balance: { USD: "30" },
              account_balances: {
                "Expenses:Food": { USD: "50" },
                "Expenses:Refunds": { USD: "-20" },
                "Expenses:Unused": { USD: "0" },
              },
            },
          ],
          conversion,
        ),
      ).toEqual({
        currency: "USD",
        intervals: [
          {
            period: "2026-03-31",
            total: 30,
            byAccount: [
              { account: "Expenses:Food", balance: 50 },
              { account: "Expenses:Refunds", balance: -20 },
            ],
          },
        ],
      });
    },
  );

  const mixed: DateAndBalanceWithAccountBalancePublic = {
    date: "2026-03-31",
    balance: {},
    account_balances: {
      "Assets:Bank:Checking": { EUR: "-500", USD: "-900" },
      "Assets:Bank:Savings": { EUR: "500", USD: "900" },
      "Assets:Bank:Unused": { EUR: "0" },
    },
  };

  it("uses account currency-key frequency without combining currencies", () => {
    expect(summarizeIntervalTotals([mixed], "units")).toEqual({
      currency: "EUR",
      intervals: [expectedMarch],
    });
  });

  it("keeps the first-seen account currency when their frequencies tie", () => {
    const tied = {
      ...mixed,
      account_balances: {
        "Assets:Bank:Checking": mixed.account_balances["Assets:Bank:Checking"],
        "Assets:Bank:Savings": mixed.account_balances["Assets:Bank:Savings"],
      },
    };
    expect(summarizeIntervalTotals([tied], "units")).toEqual({
      currency: "EUR",
      intervals: [expectedMarch],
    });
  });

  it("honours an explicit account currency despite another's higher frequency", () => {
    expect(summarizeIntervalTotals([mixed], "USD")).toEqual({
      currency: "USD",
      // The EUR legs stayed EUR under a USD conversion (w31-routine/363).
      missingPrices: [{ from: "EUR", to: "USD" }],
      intervals: [
        {
          period: "2026-03-31",
          total: 0,
          byAccount: [
            { account: "Assets:Bank:Checking", balance: -900 },
            { account: "Assets:Bank:Savings", balance: 900 },
          ],
        },
      ],
    });
  });

  it("ignores an unsupported explicit currency and keeps the frequency policy", () => {
    expect(summarizeIntervalTotals([mixed], "JPY")).toEqual({
      currency: "EUR",
      // Neither currency reached JPY, the USD legs included (w31-routine/363).
      missingPrices: [
        { from: "EUR", to: "JPY" },
        { from: "USD", to: "JPY" },
      ],
      intervals: [expectedMarch],
    });
  });

  /**
   * w31-routine/363. With an explicit `conversion=USD` and no EUR price, a USD
   * ledger's EUR reclassification stays in EUR on both accounts, and the
   * interval's total holds no EUR. `missingPrices` read only the totals.
   */
  it("names the EUR a USD conversion could not price, though it nets to zero", () => {
    const reclass: DateAndBalanceWithAccountBalancePublic = {
      date: "2026-09-15",
      balance: {},
      account_balances: {
        "Expenses:Qa:Meals": { EUR: "40.00" },
        "Expenses:Qa:Travel": { EUR: "-40.00" },
      },
    };
    expect(summarizeIntervalTotals([reclass], "USD", ["USD"])).toEqual({
      currency: "USD",
      missingPrices: [{ from: "EUR", to: "USD" }],
      intervals: [{ period: "2026-09-15", total: 0, byAccount: [] }],
    });
    // The same answer a EUR interval that does not net to zero gives.
    expect(
      summarizeIntervalTotals(
        [
          {
            date: "2026-09-15",
            balance: { EUR: "40.00" },
            account_balances: { "Expenses:Qa:Meals": { EUR: "40.00" } },
          },
        ],
        "USD",
        ["USD"],
      ),
    ).toEqual({
      currency: "USD",
      missingPrices: [{ from: "EUR", to: "USD" }],
      intervals: [
        {
          period: "2026-09-15",
          total: 0,
          otherCurrencies: { EUR: 40 },
          byAccount: [],
        },
      ],
    });
  });

  it("keeps aggregate zero-valued currency keys ahead of account evidence", () => {
    expect(
      summarizeIntervalTotals([{ ...mixed, balance: { USD: "0" } }], "EUR"),
    ).toEqual({
      currency: "USD",
      missingPrices: [{ from: "USD", to: "EUR" }],
      intervals: [
        {
          period: "2026-03-31",
          total: 0,
          byAccount: [
            { account: "Assets:Bank:Checking", balance: -900 },
            { account: "Assets:Bank:Savings", balance: 900 },
          ],
        },
      ],
    });
  });
});

/**
 * w23-routine/013. Totals were float sums of the ledger's decimal strings, so
 * `open_ledger/example` reported `netWorth: 906.5799999999999` and
 * `net: 103335.53000000003`.
 */
describe("summary totals are exact decimal sums", () => {
  it("adds assets and liabilities without float noise", () => {
    const summary = summarizeBalanceSheet({
      net_worth_data: [{ date: "2026-02-28", balance: { USD: "906.58" } }],
      assets_data: [],
      liabilities_data: [],
      equity_data: [],
      assets_hierarchy_data: node("Assets", { USD: "0.1" }, [], {
        USD: "3609.77",
      }),
      liabilities_hierarchy_data: node("Liabilities", {}, [], {
        USD: "-2703.29",
      }),
      equity_hierarchy_data: node("Equity", {}),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    // 3609.77 + 0.1 is 3609.8700000000003 as floats.
    expect(summary.assets).toBe(3609.87);
    expect(summary.netWorth).toBe(906.58);
  });

  it("nets income and expenses without float noise", () => {
    const date = "2026-02-28";
    const summary = summarizeIncomeStatement({
      net_profit_data: [{ date, balance: { USD: "-499.9" } }],
      income_data: [],
      expenses_data: [],
      income_hierarchy_data: node("Income", {}, [], { USD: "-1000.10" }),
      expenses_hierarchy_data: node("Expenses", {}, [], { USD: "500.20" }),
    });
    // -(-1000.10 + 500.20) is 499.90000000000003 as floats.
    expect(-(-1000.1 + 500.2)).not.toBe(499.9);
    expect(summary.net).toBe(499.9);
  });
});

// w23-routine/050: holdings in any currency but the stated one were summed as zero,
// so `units` net worth read 715.58 against 117,458 at value, and nothing said
// what was left out.
describe("what the stated currency leaves out", () => {
  const portfolio = {
    net_worth_data: [
      { date: "2026-02-28", balance: { USD: "700", VACHR: "40", ITOT: "10" } },
    ],
    assets_data: [],
    liabilities_data: [],
    equity_data: [],
    assets_hierarchy_data: node(
      "Assets",
      {},
      [
        node("Assets:Cash", { USD: "800" }),
        node("Assets:Broker", { ITOT: "10" }),
        node("Assets:Vacation", { VACHR: "40" }),
      ],
      { USD: "800", ITOT: "10", VACHR: "40" },
    ),
    liabilities_hierarchy_data: node(
      "Liabilities",
      {},
      [node("Liabilities:Card", { USD: "-100" })],
      { USD: "-100" },
    ),
    equity_hierarchy_data: node("Equity", {}, [], {}),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;

  it("reports holdings in other commodities beside a units balance sheet", () => {
    // The ledger's operating currency is USD (w1/216).
    expect(summarizeBalanceSheet(portfolio, "units", ["USD"])).toMatchObject({
      currency: "USD",
      valuation: "units",
      netWorth: 700,
      otherCurrencies: { ITOT: 10, VACHR: 40 },
    });
  });

  it("labels a conversion the ledger cannot price as units, with what it left out", () => {
    expect(summarizeBalanceSheet(portfolio, "EUR", ["USD"])).toMatchObject({
      currency: "USD",
      valuation: "units",
      otherCurrencies: { ITOT: 10, VACHR: 40 },
    });
  });

  // w23-routine/m16: an explicit currency conversion that left money elsewhere names
  // the legs that had no price path, beside the amounts otherCurrencies gives.
  it("names the legs a currency conversion could not reach", () => {
    expect(summarizeBalanceSheet(portfolio, "EUR", ["USD"])).toMatchObject({
      missingPrices: [
        { from: "ITOT", to: "EUR" },
        { from: "USD", to: "EUR" },
        { from: "VACHR", to: "EUR" },
      ],
    });
  });

  it("names only the unpriced leg when the requested currency is carried", () => {
    const priced = {
      ...portfolio,
      assets_hierarchy_data: node(
        "Assets",
        {},
        [
          node("Assets:Cash", { EUR: "800" }),
          node("Assets:Vacation", { VACHR: "40" }),
        ],
        { EUR: "800", VACHR: "40" },
      ),
      liabilities_hierarchy_data: node("Liabilities", {}, [], {}),
    };
    expect(summarizeBalanceSheet(priced, "EUR")).toMatchObject({
      currency: "EUR",
      missingPrices: [{ from: "VACHR", to: "EUR" }],
    });
  });

  it.each([undefined, "units", "at_cost", "at_value"])(
    "names no legs under conversion=%s",
    (conversion) => {
      expect(summarizeBalanceSheet(portfolio, conversion)).not.toHaveProperty(
        "missingPrices",
      );
    },
  );

  it("omits the field when the stated currency carries everything", () => {
    const allUsd = {
      ...portfolio,
      assets_hierarchy_data: node(
        "Assets",
        {},
        [node("Assets:Cash", { USD: "800" })],
        { USD: "800" },
      ),
    };
    expect(summarizeBalanceSheet(allUsd, "units")).not.toHaveProperty(
      "otherCurrencies",
    );
  });

  it("reports the net profit other currencies leave out, signed as `net` is", () => {
    const statement = {
      net_profit_data: [{ date: "2026-02-28", balance: { USD: "50" } }],
      income_hierarchy_data: node(
        "Income",
        {},
        [
          node("Income:Salary", { USD: "-100" }),
          node("Income:Vacation", { VACHR: "-8" }),
        ],
        { USD: "-100", VACHR: "-8" },
      ),
      expenses_hierarchy_data: node(
        "Expenses",
        {},
        [node("Expenses:Food", { USD: "50" })],
        { USD: "50" },
      ),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;
    expect(summarizeIncomeStatement(statement, "units")).toMatchObject({
      net: 50,
      otherCurrencies: { VACHR: 8 },
    });
  });

  it("reports what the latest net worth and each interval leave out", () => {
    expect(
      summarizeOverview(portfolio as OverviewPublic, undefined, ["USD"]),
    ).toMatchObject({
      netWorth: 700,
      otherCurrencies: { ITOT: 10, VACHR: 40 },
    });
    const intervals = summarizeIntervalTotals([
      { date: "2026-01-31", balance: { USD: "5" }, account_balances: {} },
      {
        date: "2026-02-28",
        balance: { USD: "7", VACHR: "2" },
        account_balances: {},
      },
    ] as DateAndBalanceWithAccountBalancePublic[]);
    expect(intervals.intervals[0]).not.toHaveProperty("otherCurrencies");
    expect(intervals.intervals[1]).toMatchObject({
      total: 7,
      otherCurrencies: { VACHR: 2 },
    });
  });
});

/**
 * w31-routine/480. A leg whose pair the ledger prices only later names the
 * days that need a price, gathered from every row the summary reads; a pair
 * with no price at all, which the ledger lists on no day, stays undated.
 */
describe("the days a missing price is missing on", () => {
  const day = (date: string, from = "QA") => ({
    from,
    to: "USD",
    date,
    first_price_date: "2026-11-20",
  });
  const rows = [
    {
      date: "2026-10-31",
      balance: { QA: "5", VACHR: "8" },
      account_balances: { "Expenses:Travel": { QA: "5" } },
      missing_price_dates: [day("2026-10-02")],
    },
    {
      date: "2026-11-30",
      balance: { QA: "100" },
      account_balances: { "Expenses:Travel": { QA: "100" } },
      missing_price_dates: [day("2026-11-10"), day("2026-10-02")],
    },
  ] as DateAndBalanceWithAccountBalancePublic[];
  const legs = [
    {
      from: "QA",
      to: "USD",
      dates: ["2026-10-02", "2026-11-10"],
      firstPriceDate: "2026-11-20",
    },
    { from: "VACHR", to: "USD" },
  ];

  it("dates the interval totals' legs across their rows", () => {
    expect(summarizeIntervalTotals(rows, "USD", ["USD"]).missingPrices).toEqual(
      legs,
    );
  });

  it("dates the income statement's legs from its income and expenses rows", () => {
    const statement = {
      net_profit_data: [{ date: "2026-11-30", balance: {} }],
      income_data: [rows[0]],
      expenses_data: [rows[1]],
      income_hierarchy_data: node("Income", {}, [], { VACHR: "8" }),
      expenses_hierarchy_data: node("Expenses", {}, [], { QA: "105" }),
    } as IncomeStatementDataPublic;
    expect(
      summarizeIncomeStatement(statement, "USD", "2026", ["USD"]).missingPrices,
    ).toEqual(legs);
  });

  it.each(["units", "at_value", undefined])(
    "names no legs under conversion=%s, dated or not",
    (conversion) => {
      expect(
        summarizeIntervalTotals(rows, conversion, ["USD"]),
      ).not.toHaveProperty("missingPrices");
    },
  );
});

/**
 * w31-routine/413. An omitted conversion is a conversion: the ledger service values
 * in the first operating currency, else USD. A summary stated in another
 * currency read `latest-price` all the same, so an agent took a EUR account's
 * cash, with the fund it holds left in `otherCurrencies`, as market value.
 * The sheets are the live engine's for the note's ledgers.
 */
describe("the valuation of an omitted conversion", () => {
  /** EUR cash and 10 units of a fund priced in EUR, nothing in USD. */
  const eurHolding = (fund: string, cash: string, opening: string) =>
    ({
      net_worth_data: [
        { date: "2026-09-30", balance: { EUR: cash, [fund]: "10" } },
      ],
      assets_data: [],
      liabilities_data: [],
      equity_data: [],
      assets_hierarchy_data: node(
        "Assets",
        {},
        [
          node("Assets:Broker", { [fund]: "10" }, [], { [fund]: "10" }),
          node("Assets:Cash", { EUR: cash }, [], { EUR: cash }),
        ],
        { [fund]: "10", EUR: cash },
      ),
      liabilities_hierarchy_data: node("Liabilities", {}),
      equity_hierarchy_data: node(
        "Equity",
        {},
        [
          node("Equity:Opening", { EUR: `-${opening}` }),
          node("Equity:Unrealized", { EUR: "1000.00", [fund]: "-10" }),
        ],
        { EUR: `-${cash}`, [fund]: "-10" },
      ),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any;

  it("reads units when the stated currency is not the operating currency", () => {
    // The QA probe: a USD ledger's EUR account holding 10 QAVWCE at 130 EUR.
    // At value it reads 5300 EUR; this is the cash alone.
    expect(
      summarizeBalanceSheet(
        eurHolding("QAVWCE", "4000.00", "5000.00"),
        undefined,
        ["USD"],
      ),
    ).toMatchObject({
      currency: "EUR",
      valuation: "units",
      assets: 4000,
      otherCurrencies: { QAVWCE: 10 },
    });
  });

  it("reads units on a ledger with no operating currency whose books are not in USD", () => {
    // Converted to USD by default, with no USD price: nothing moved.
    const sheet = eurHolding("VWCE", "6920.00", "7920.00");
    expect(summarizeBalanceSheet(sheet, undefined, [])).toMatchObject({
      currency: "EUR",
      valuation: "units",
      assets: 6920,
      otherCurrencies: { VWCE: 10 },
    });
    // An empty conversion is the omitted one, as the ledger service reads it.
    expect(summarizeBalanceSheet(sheet, "", []).valuation).toBe("units");
    // `conversion=EUR` is the one that values the fund.
    expect(summarizeBalanceSheet(sheet, "EUR", []).valuation).toBe(
      "latest-price",
    );
  });

  it("stays latest-price when stated in the currency it defaults to, and only that one", () => {
    const usd = {
      net_worth_data: [{ date: "2026-09-30", balance: { USD: "250.00" } }],
      assets_data: [],
      liabilities_data: [],
      equity_data: [],
      assets_hierarchy_data: node(
        "Assets",
        {},
        [node("Assets:Cash", { USD: "250.00" })],
        { USD: "250.00" },
      ),
      liabilities_hierarchy_data: node("Liabilities", {}),
      equity_hierarchy_data: node(
        "Equity",
        {},
        [node("Equity:Opening", { USD: "-250.00" })],
        { USD: "-250.00" },
      ),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;
    expect(summarizeBalanceSheet(usd, undefined, ["USD"]).valuation).toBe(
      "latest-price",
    );
    // A ledger with no operating currency defaults to USD.
    expect(summarizeBalanceSheet(usd, undefined, []).valuation).toBe(
      "latest-price",
    );
    // An omitted conversion goes to the first operating currency only.
    expect(
      summarizeBalanceSheet(usd, undefined, ["USD", "EUR"]).valuation,
    ).toBe("latest-price");
    expect(
      summarizeBalanceSheet(usd, undefined, ["EUR", "USD"]).valuation,
    ).toBe("units");
  });
});

/**
 * w1/216. With no explicit conversion the headline was the first currency to
 * reach the highest count, so a month whose balances all named IRAUSD, USD
 * and VACHR reported in IRAUSD — the first key — on a USD ledger.
 */
describe("the headline currency", () => {
  const tie = [
    { IRAUSD: "-18000", USD: "-2500", VACHR: "10" },
    { IRAUSD: "-18000", USD: "-5000", VACHR: "20" },
  ];

  it("is the operating currency when the data carries it, whatever the counts", () => {
    expect(resolveCurrency(tie, undefined, ["USD"])).toBe("USD");
    expect(
      resolveCurrency([{ IRAUSD: "1" }, { IRAUSD: "2", USD: "3" }], undefined, [
        "USD",
      ]),
    ).toBe("USD");
  });

  it("breaks a tie by name, never by the order a payload lists keys", () => {
    const reordered = tie.map((balance) =>
      Object.fromEntries(Object.entries(balance).reverse()),
    );
    expect(resolveCurrency(tie)).toBe(resolveCurrency(reordered));
    expect(resolveCurrency(tie)).toBe("IRAUSD");
  });

  it("keeps an explicitly requested currency the data carries", () => {
    expect(resolveCurrency(tie, "VACHR", ["USD"])).toBe("VACHR");
  });

  it("keeps a requested operating currency the data does not carry", () => {
    // A tag-filtered month whose only spending stayed in EUR (w1/229): the
    // headline is the USD that was asked for, the EUR beside it.
    expect(resolveCurrency([{ EUR: "80.00" }], "USD", ["USD"])).toBe("USD");
  });

  it("falls back to the data for a requested currency the ledger never declares", () => {
    // w23-routine/050: a conversion the ledger has no prices for reads as units.
    expect(resolveCurrency([{ USD: "5" }], "EUR", ["USD"])).toBe("USD");
    expect(resolveCurrency([{ USD: "5" }], "EUR")).toBe("USD");
  });

  it("puts the income statement and interval totals in USD on the tied month", () => {
    const point = {
      date: "2016-01-31",
      balance: tie[0]!,
      account_balances: {},
    };
    expect(
      summarizeIntervalTotals(
        [point] as DateAndBalanceWithAccountBalancePublic[],
        undefined,
        ["USD"],
      ),
    ).toMatchObject({ currency: "USD", intervals: [{ total: -2500 }] });
  });
});

/**
 * w31-routine/364. `docs/mcp.md` said an empty summary under a strategy reads USD.
 * When nothing, the accounts included, names a currency, every summary falls
 * back to the explicit currency requested, else the ledger's first operating
 * currency, and only then to USD; these cases pin the order the guide states.
 */
describe("a summary whose balances name no currency", () => {
  const date = "2026-02-28";
  const sheet = {
    net_worth_data: [{ date, balance: {} }],
    assets_data: [],
    liabilities_data: [],
    equity_data: [],
    assets_hierarchy_data: node("Assets", {}),
    liabilities_hierarchy_data: node("Liabilities", {}),
    equity_hierarchy_data: node("Equity", {}),
  };
  const statement: IncomeStatementDataPublic = {
    net_profit_data: [{ date, balance: {} }],
    income_data: [],
    expenses_data: [],
    income_hierarchy_data: node("Income", {}),
    expenses_hierarchy_data: node("Expenses", {}),
  };
  const overview = {
    ...sheet,
    income_data: [],
    expenses_data: [],
    income_interval_data: [],
    expenses_interval_data: [],
    income_hierarchy_data: node("Income", {}),
    expenses_hierarchy_data: node("Expenses", {}),
  } as unknown as OverviewPublic;
  const intervals = [
    { date, balance: {}, account_balances: {} },
  ] as DateAndBalanceWithAccountBalancePublic[];
  const currencies = (conversion: string | undefined, operating: string[]) => [
    summarizeBalanceSheet(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      sheet as any,
      conversion,
      operating,
    ).currency,
    summarizeIncomeStatement(statement, conversion, undefined, operating)
      .currency,
    summarizeIntervalTotals(intervals, conversion, operating).currency,
    summarizeOverview(overview, conversion, operating).currency,
  ];

  it.each([undefined, "units", "at_cost", "at_value", "units_by_cost"])(
    "reads the ledger's first operating currency with conversion=%s",
    (conversion) => {
      expect(currencies(conversion, ["EUR", "USD"])).toEqual(
        Array(4).fill("EUR"),
      );
      expect(currencies(conversion, [])).toEqual(Array(4).fill("USD"));
    },
  );

  it("reads an explicit currency ahead of the operating one", () => {
    expect(currencies("GBP", ["EUR"])).toEqual(Array(4).fill("GBP"));
  });
});

/**
 * w31-routine/147. The design comment bounded a summary's rounding by magnitude, "past
 * 2^53", but a double holds about 15 significant digits at any size: an
 * 18-decimal token and a tens-of-trillions USD balance both rounded with no
 * sign. The summaries stay JSON numbers, and the descriptions and
 * `docs/mcp.md` state this limit; these cases pin the behavior they describe.
 */
describe("summary amounts are doubles, exact to 15 significant digits", () => {
  // The repro ledger: a USD ledger holding 0.123456789012345678 QAETH.
  const wallet = (usd: string) => ({
    net_worth_data: [
      {
        date: "2026-01-03",
        balance: { USD: usd, QAETH: "0.123456789012345678" },
      },
    ],
    assets_data: [],
    liabilities_data: [],
    equity_data: [],
    assets_hierarchy_data: node(
      "Assets",
      {},
      [
        node("Assets:Qa:Bank", { USD: usd }),
        node("Assets:Qa:Wallet", { QAETH: "0.123456789012345678" }),
      ],
      { USD: usd, QAETH: "0.123456789012345678" },
    ),
    liabilities_hierarchy_data: node("Liabilities", {}),
    equity_hierarchy_data: node("Equity", {}),
  });

  it("reads an 18-decimal token as the nearest double in otherCurrencies", () => {
    const summary = summarizeBalanceSheet(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      wallet("1234567890123.45") as any,
      "units",
      ["USD"],
    );
    expect(summary.otherCurrencies).toEqual({ QAETH: 0.12345678901234568 });
    expect(String(summary.otherCurrencies!.QAETH)).not.toBe(
      "0.123456789012345678",
    );
    // Fifteen significant digits come back exactly, headline and account.
    expect(String(summary.netWorth)).toBe("1234567890123.45");
    expect(summary.byAccount).toContainEqual({
      account: "Assets:Qa:Bank",
      balance: 1234567890123.45,
    });
  });

  it("rounds a long amount far below 2^53", () => {
    const summary = summarizeBalanceSheet(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      wallet("90071992547409.93") as any,
      undefined,
      ["USD"],
    );
    expect(Number("90071992547409.93")).toBeLessThan(2 ** 53);
    expect(String(summary.netWorth)).toBe("90071992547409.94");
  });

  it("rounds the same way on the overview and the interval totals", () => {
    const overview = summarizeOverview(
      wallet("5") as unknown as OverviewPublic,
      "units",
      ["USD"],
    );
    expect(overview.otherCurrencies).toEqual({ QAETH: 0.12345678901234568 });
    const intervals = summarizeIntervalTotals(
      [
        {
          date: "2026-12-31",
          balance: { USD: "5", QAETH: "0.123456789012345678" },
          account_balances: {},
        },
      ] as DateAndBalanceWithAccountBalancePublic[],
      "units",
      ["USD"],
    );
    expect(intervals.intervals[0]!.otherCurrencies).toEqual({
      QAETH: 0.12345678901234568,
    });
  });
});
