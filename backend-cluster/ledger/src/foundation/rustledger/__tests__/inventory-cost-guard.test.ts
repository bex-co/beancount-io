import type { QueryResult } from "@rustledger/wasm";
import { collapsedInventoryCostError } from "../inventory-cost-guard";

/**
 * w23-routine/012, w31-routine/358. rustledger 0.24.0 answers `cost(<inventory>)` with one
 * Amount: every position's cost added up under the first position's currency,
 * an emptied one included. The engine's shapes are stubbed here;
 * `scripts/verify-rustledger.ts` runs the real one.
 */
const amount = (number: string, currency: string) => ({ number, currency });
const inventory = (...units: Array<[string, string]>) => ({
  positions: units.map(([number, currency]) => ({
    units: amount(number, currency),
  })),
});
const result = (columns: string[], rows: unknown[][]): QueryResult =>
  ({ columns, rows, errors: [] }) as unknown as QueryResult;
const failed = {
  columns: [],
  rows: [],
  errors: [{ message: "syntax error", severity: "error" }],
} as unknown as QueryResult;
/** The user's own query answered: one Amount column, as the engine does. */
const answered = result(["c"], [[amount("1", "USD")]]);

/** The `cost(position)` rows a balance probe reads, in the engine's order. */
const costs = (...rows: Array<[string, string]>) =>
  result(
    ["cost(position)"],
    rows.map(([number, currency]) => [amount(number, currency)]),
  );

function refusedWith(refused: QueryResult | undefined, call: string) {
  expect(refused?.rows).toEqual([]);
  expect(refused?.errors).toEqual([
    expect.objectContaining({
      severity: "error",
      phase: "query",
      message: expect.stringContaining(call),
      hint: `Replace ${call} with sum(cost(position)).`,
    }),
  ]);
  expect(refused?.errors[0]?.message).toContain("sum(cost(position))");
}

describe("collapsedInventoryCostError", () => {
  it.each([
    "SELECT sum(position)",
    // A posting's cost is one amount, as in stock.
    "SELECT cost(position), sum(cost(position)) GROUP BY account",
    "SELECT cost(units(position)), cost(value(position))",
    // coalesce over positions or scalars is not an inventory (w31-routine/541).
    "SELECT cost(coalesce(position, position))",
    "SELECT cost(coalesce(NULL, position))",
    "SELECT cost(coalesce(units(position), units(position)))",
    "SELECT cost(coalesce(NULL, NULL))",
    // Not calls: a string, a longer name, an attribute.
    "SELECT narration WHERE narration = 'cost(balance)'",
    "SELECT costly(balance)",
    "SELECT p.cost(balance) FROM postings p",
    // A cost of the engine's one Amount is that Amount.
    "SELECT number(cost(position))",
  ])("leaves %p alone, running nothing", (query) => {
    const run = jest.fn();
    expect(collapsedInventoryCostError(query, answered, run)).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });

  it("leaves the query's own error to be reported, running nothing", () => {
    const run = jest.fn();
    expect(
      collapsedInventoryCostError("SELECT cost(balance) FROM", failed, run),
    ).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });

  describe("cost(sum(…))", () => {
    it("refuses groups whose costs span several currencies", () => {
      const run = jest.fn(() =>
        result(
          ["c", "sum(cost(position))"],
          [
            [
              amount("4546.74", "VACHR"),
              inventory(["-13", "VACHR"], ["4559.74", "USD"]),
            ],
          ],
        ),
      );
      const refused = collapsedInventoryCostError(
        "SELECT Cost( SUM(position) ) WHERE account ~ 'Hours|Broker'",
        answered,
        run,
      );
      expect(run).toHaveBeenCalledWith(
        "SELECT Cost( SUM(position) ), sum(cost(position)) WHERE account ~ 'Hours|Broker'",
      );
      refusedWith(refused, "Cost( SUM(position) )");
      expect(refused?.errors[0]?.message).toContain("more than one currency");
    });

    it("answers a currency that has netted to zero after the held one", () => {
      // 1000.00 USD, 100.00 EUR, -100.00 EUR, -30.00 USD: stock (970.00 USD).
      expect(
        collapsedInventoryCostError(
          "SELECT account, cost(sum(position)) WHERE account = 'Assets:Cash' GROUP BY account",
          answered,
          () =>
            result(
              ["account", "cost(sum(position))", "sum(cost(position))"],
              [
                [
                  "Assets:Cash",
                  amount("970.00", "USD"),
                  inventory(["970.00", "USD"], ["0.00", "EUR"]),
                ],
              ],
            ),
        ),
      ).toBeUndefined();
    });

    it("refuses a currency that has netted to zero before the held one", () => {
      // The emptied EUR comes first, so the engine reads 970.00 EUR.
      refusedWith(
        collapsedInventoryCostError(
          "SELECT cost(sum(position)) WHERE account = 'Assets:Cash'",
          answered,
          () =>
            result(
              ["cost(sum(position))", "sum(cost(position))"],
              [
                [
                  amount("970.00", "EUR"),
                  inventory(["0.00", "EUR"], ["970.00", "USD"]),
                ],
              ],
            ),
        ),
        "cost(sum(position))",
      );
    });

    it("keeps a one-currency result per group, and an emptied group", () => {
      const run = jest.fn(() =>
        result(
          ["account", "total", "sum(cost(position))"],
          [
            [
              "Assets:Hours",
              amount("-13", "VACHR"),
              inventory(["-13", "VACHR"]),
            ],
            [
              "Assets:Broker",
              amount("4559.74", "USD"),
              inventory(["4559.74", "USD"], ["0", "USD"]),
            ],
            [
              "Assets:Old",
              amount("0", "EUR"),
              inventory(["0", "EUR"], ["0", "USD"]),
            ],
            ["Assets:None", null, null],
          ],
        ),
      );
      expect(
        collapsedInventoryCostError(
          "SELECT account, cost(sum(position)) AS total GROUP BY account ORDER BY total",
          answered,
          run,
        ),
      ).toBeUndefined();
      expect(run).toHaveBeenCalledWith(
        "SELECT account, cost(sum(position)) AS total, sum(cost(position)) GROUP BY account ORDER BY total",
      );
    });

    it("answers a group whose costs add up to nothing (w5/1450)", () => {
      // A {0 USD} lot, or an account of 0 USD postings: the probe's
      // sum(cost(position)) holds no position at all, as stock's ().
      const run = jest.fn(() =>
        result(
          ["account", "cost(sum(position))", "sum(cost(position))"],
          [
            [
              "Assets:Brokerage",
              amount("50.00", "USD"),
              inventory(["50.00", "USD"]),
            ],
            ["Assets:Wallet", inventory(), inventory()],
            ["Expenses:Zero", inventory(), inventory()],
          ],
        ),
      );
      expect(
        collapsedInventoryCostError(
          "SELECT account, cost(sum(position)) GROUP BY account",
          answered,
          run,
        ),
      ).toBeUndefined();
      expect(run).toHaveBeenCalledTimes(1);
    });

    it("checks a call nested in another, and each argument", () => {
      const run = jest.fn(() =>
        result(
          ["a", "b", "sum(cost(units(position)))", "sum(cost(position))"],
          [
            [
              null,
              null,
              inventory(["2", "QAVTI"]),
              inventory(["3", "EUR"], ["4", "USD"]),
            ],
          ],
        ),
      );
      refusedWith(
        collapsedInventoryCostError(
          "SELECT str(cost(sum(units(position)))) AS a, number(cost(sum(position))) AS b",
          answered,
          run,
        ),
        // The second call's groups span two currencies; the first's do not.
        "cost(sum(position))",
      );
      expect(run).toHaveBeenCalledTimes(1);
      expect(run).toHaveBeenCalledWith(
        "SELECT str(cost(sum(units(position)))) AS a, number(cost(sum(position))) AS b, sum(cost(units(position))), sum(cost(position))",
      );
    });

    it("runs a PIVOT BY's groups before the pivot", () => {
      const run = jest.fn(() => result(["a", "y", "c", "s"], []));
      expect(
        collapsedInventoryCostError(
          "SELECT account, year, cost(sum(position)) GROUP BY 1, 2 PIVOT BY account, year",
          answered,
          run,
        ),
      ).toBeUndefined();
      expect(run).toHaveBeenCalledWith(
        "SELECT account, year, cost(sum(position)), sum(cost(position)) GROUP BY 1, 2 ",
      );
    });

    it("checks a subquery's groups on their own", () => {
      const run = jest.fn(() =>
        result(
          ["account", "c", "sum(cost(position))"],
          [
            [
              "Assets:Wise",
              null,
              inventory(["400.00", "EUR"], ["670.00", "USD"]),
            ],
          ],
        ),
      );
      refusedWith(
        collapsedInventoryCostError(
          "SELECT * FROM (SELECT account, cost(sum(position)) AS c GROUP BY account) WHERE account ~ 'Wise'",
          answered,
          run,
        ),
        "cost(sum(position))",
      );
      expect(run).toHaveBeenCalledWith(
        "SELECT account, cost(sum(position)) AS c, sum(cost(position)) GROUP BY account",
      );
    });

    it("refuses when the probe cannot run", () => {
      const refused = collapsedInventoryCostError(
        "SELECT cost(sum(position))",
        answered,
        () => failed,
      );
      refusedWith(refused, "cost(sum(position))");
      expect(refused?.errors[0]?.message).toContain("cannot check");
    });
  });

  describe("cost(balance)", () => {
    it.each([
      [
        "SELECT date, account, position, balance, cost(balance) AS c WHERE account ~ 'Qa:'",
        "cost(balance)",
        "SELECT cost(position) WHERE account ~ 'Qa:'",
      ],
      [
        "SELECT cost(last(balance)) WHERE account ~ 'Qa:'",
        "cost(last(balance))",
        "SELECT cost(position) WHERE account ~ 'Qa:'",
      ],
      [
        "SELECT account, last(cost(balance)) WHERE account ~ 'Qa:' GROUP BY account",
        "cost(balance)",
        "SELECT cost(position) WHERE account ~ 'Qa:'",
      ],
      [
        "SELECT cost(FIRST( (balance) )) FROM OPEN ON 2026-08-31 WHERE account ~ 'Qa:' ORDER BY date DESC LIMIT 1",
        "cost(FIRST( (balance) ))",
        "SELECT cost(position) FROM OPEN ON 2026-08-31 WHERE account ~ 'Qa:'",
      ],
      [
        "SELECT DISTINCT cost(balance)",
        "cost(balance)",
        "SELECT cost(position)",
      ],
    ])("refuses %p over two currencies", (query, call, probe) => {
      const run = jest.fn(() =>
        costs(["400.00", "EUR"], ["670.00", "USD"], ["300.00", "USD"]),
      );
      refusedWith(collapsedInventoryCostError(query, answered, run), call);
      expect(run).toHaveBeenCalledWith(probe);
    });

    it("refuses a running balance that once held two currencies", () => {
      // 1000.00 USD, then 100.00 EUR beside it, then the EUR spent.
      refusedWith(
        collapsedInventoryCostError("SELECT cost(balance)", answered, () =>
          costs(
            ["1000.00", "USD"],
            ["100.00", "EUR"],
            ["-100.00", "EUR"],
            ["-30.00", "USD"],
          ),
        ),
        "cost(balance)",
      );
    });

    it("refuses an emptied first currency that would name the balance", () => {
      // 5 VACHR spent, then USD alone: the engine reads 855.83 VACHR.
      refusedWith(
        collapsedInventoryCostError("SELECT cost(balance)", answered, () =>
          costs(["5", "VACHR"], ["-5", "VACHR"], ["855.83", "USD"]),
        ),
        "cost(balance)",
      );
    });

    it.each([
      [costs(["300.00", "USD"], ["-100.00", "USD"])],
      // A lot's cost is its cost currency's, whatever its units.
      [costs(["300.00", "USD"], ["50.00", "USD"])],
      [costs()],
    ])("answers a balance in one currency (%#)", (probe) => {
      expect(
        collapsedInventoryCostError(
          "SELECT date, cost(balance) WHERE account ~ 'Broker'",
          answered,
          () => probe,
        ),
      ).toBeUndefined();
    });

    it("refuses when the probe cannot run", () => {
      refusedWith(
        collapsedInventoryCostError(
          "SELECT cost(balance)",
          answered,
          () => failed,
        ),
        "cost(balance)",
      );
    });
  });

  describe("a subquery's inventory column (w31-routine/360)", () => {
    it.each([
      [
        "SELECT cost(b) FROM (SELECT balance AS b WHERE account ~ 'Qa:')",
        "cost(b)",
        "SELECT cost(position) WHERE account ~ 'Qa:'",
      ],
      [
        "SELECT cost(balance) FROM (SELECT * FROM postings)",
        "cost(balance)",
        "SELECT cost(position) FROM postings",
      ],
      [
        "SELECT cost(last(b)) FROM (SELECT date, balance AS b) WHERE date > 2026-01-01",
        "cost(last(b))",
        "SELECT cost(position)",
      ],
    ])("checks %p on the subquery's running balances", (query, call, probe) => {
      const run = jest.fn(() => costs(["400.00", "EUR"], ["670.00", "USD"]));
      refusedWith(collapsedInventoryCostError(query, answered, run), call);
      expect(run).toHaveBeenCalledWith(probe);
    });

    it("answers a subquery's balance in one currency", () => {
      expect(
        collapsedInventoryCostError(
          "SELECT cost(b) FROM (SELECT balance AS b WHERE account ~ 'Broker')",
          answered,
          () => costs(["300.00", "USD"]),
        ),
      ).toBeUndefined();
    });

    it.each([
      [[inventory(["300.00", "USD"])], undefined],
      [[inventory(["400.00", "EUR"], ["670.00", "USD"])], "cost(total)"],
    ])("checks a subquery's sum on its groups (%#)", (cells, call) => {
      const run = jest.fn(() =>
        result(
          ["account", "total", "sum(cost(position))"],
          [["Assets:Qa", inventory(["1", "USD"]), ...cells]],
        ),
      );
      const refused = collapsedInventoryCostError(
        "SELECT account, cost(total) FROM (SELECT account, sum(position) AS total GROUP BY account)",
        answered,
        run,
      );
      if (call === undefined) expect(refused).toBeUndefined();
      else refusedWith(refused, call);
      expect(run).toHaveBeenCalledWith(
        "SELECT account, sum(position) AS total, sum(cost(position)) GROUP BY account",
      );
    });
  });

  it.each([
    ["SELECT cost(units(sum(position)))", "cost(units(sum(position)))"],
    ["SELECT cost(value(sum(position)))", "cost(value(sum(position)))"],
    [
      "SELECT cost(convert(sum(position), 'USD'))",
      "cost(convert(sum(position), 'USD'))",
    ],
    [
      "SELECT cost(filter_currency(balance, 'USD'))",
      "cost(filter_currency(balance, 'USD'))",
    ],
    ["SELECT cost(units(last(balance)))", "cost(units(last(balance)))"],
    ["SELECT cost(max(balance))", "cost(max(balance))"],
    ["SELECT cost(sum(balance))", "cost(sum(balance))"],
    ["SELECT cost(account_balance)", "cost(account_balance)"],
    [
      "SELECT cost(sum(total)) FROM (SELECT account, sum(position) AS total GROUP BY account)",
      "cost(sum(total))",
    ],
    [
      "SELECT account, sum(position) AS s GROUP BY account ORDER BY cost(s)",
      "cost(s)",
    ],
    // w31-routine/541: coalesce(...) carrying any inventory argument must refuse.
    [
      "SELECT cost(coalesce(sum(position), sum(position)))",
      "cost(coalesce(sum(position), sum(position)))",
    ],
    [
      "SELECT cost(coalesce(NULL, sum(position)))",
      "cost(coalesce(NULL, sum(position)))",
    ],
    [
      "SELECT cost(coalesce(balance, balance))",
      "cost(coalesce(balance, balance))",
    ],
    ["SELECT cost(coalesce(NULL, balance))", "cost(coalesce(NULL, balance))"],
    [
      "SELECT cost(coalesce(account_balance, account_balance))",
      "cost(coalesce(account_balance, account_balance))",
    ],
    ["SELECT cost(coalesce(sum(position)))", "cost(coalesce(sum(position)))"],
    [
      "SELECT cost(coalesce(NULL, NULL, p.balance)) FROM postings p",
      "cost(coalesce(NULL, NULL, p.balance))",
    ],
    [
      "SELECT cost(coalesce(units(sum(position)), units(balance)))",
      "cost(coalesce(units(sum(position)), units(balance)))",
    ],
    [
      "SELECT cost(units(coalesce(sum(position), balance)))",
      "cost(units(coalesce(sum(position), balance)))",
    ],
    [
      "SELECT cost((COALESCE((NULL), (sum(position)))))",
      "cost((COALESCE((NULL), (sum(position)))))",
    ],
    [
      "SELECT cost(b) FROM (SELECT coalesce(sum(position), sum(position)) AS b FROM postings)",
      "cost(b)",
    ],
    [
      "SELECT cost(coalesce(NULL, b)) FROM (SELECT sum(position) AS b FROM postings)",
      "cost(coalesce(NULL, b))",
    ],
    [
      "SELECT account, coalesce(sum(position), sum(position)) AS s GROUP BY account ORDER BY cost(s)",
      "cost(s)",
    ],
  ])("refuses %p, which no probe can check, running nothing", (query, call) => {
    const run = jest.fn();
    const refused = collapsedInventoryCostError(query, answered, run);
    refusedWith(refused, call);
    expect(refused?.errors[0]?.message).toContain("cannot check");
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    // A subquery column that is not an inventory.
    "SELECT cost(p) FROM (SELECT position AS p)",
    "SELECT cost(position) FROM (SELECT * FROM postings)",
    // An alias that is not an inventory, and the column itself in a SELECT
    // list, where aliases are not read.
    "SELECT account, cost(position) AS s ORDER BY cost(s)",
    // w31-routine/610: last-wins duplicate aliases resolving to non-inventories.
    "SELECT cost(b) FROM (SELECT sum(position) AS b, account AS b WHERE account = 'Expenses:QA:Food' GROUP BY account)",
    "SELECT cost(balance) FROM (SELECT balance, account AS balance WHERE account ~ 'Qa:')",
    "SELECT account, sum(position) AS s, first(account) AS s GROUP BY account ORDER BY cost(s)",
  ])("leaves %p alone", (query) => {
    const run = jest.fn();
    expect(collapsedInventoryCostError(query, answered, run)).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });

  describe("duplicate AS aliases resolve last-wins (w31-routine/610)", () => {
    it("probes and refuses cost(b) when the last AS b in a subquery is sum(position)", () => {
      const run = jest.fn(() =>
        result(
          ["b", "b", "sum(cost(position))"],
          [
            [
              "Expenses:QA:Food",
              inventory(["9.00", "USD"], ["300.00", "EUR"]),
              inventory(["9.00", "USD"], ["300.00", "EUR"]),
            ],
          ],
        ),
      );
      refusedWith(
        collapsedInventoryCostError(
          "SELECT cost(b) FROM (SELECT account AS b, sum(position) AS b WHERE account = 'Expenses:QA:Food' GROUP BY account)",
          answered,
          run,
        ),
        "cost(b)",
      );
      expect(run).toHaveBeenCalledWith(
        "SELECT account AS b, sum(position) AS b, sum(cost(position)) WHERE account = 'Expenses:QA:Food' GROUP BY account",
      );
    });

    it("probes and refuses cost(balance) when a bare balance follows AS balance in a subquery", () => {
      const run = jest.fn(() => costs(["9.00", "USD"], ["300.00", "EUR"]));
      refusedWith(
        collapsedInventoryCostError(
          "SELECT cost(balance) FROM (SELECT account AS balance, balance WHERE account ~ 'Qa:')",
          answered,
          run,
        ),
        "cost(balance)",
      );
      expect(run).toHaveBeenCalledWith(
        "SELECT cost(position) WHERE account ~ 'Qa:'",
      );
    });

    it("refuses ORDER BY cost(s) when the last AS s is an inventory", () => {
      const run = jest.fn();
      const refused = collapsedInventoryCostError(
        "SELECT account, first(account) AS s, sum(position) AS s GROUP BY account ORDER BY cost(s)",
        answered,
        run,
      );
      refusedWith(refused, "cost(s)");
      expect(refused?.errors[0]?.message).toContain("cannot check");
      expect(run).not.toHaveBeenCalled();
    });
  });
});
