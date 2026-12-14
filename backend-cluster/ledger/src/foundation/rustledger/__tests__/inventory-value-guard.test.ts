import type { QueryResult } from "@rustledger/wasm";
import { convertedInventoryValueError } from "../inventory-value-guard";

/**
 * w31-routine/360. rustledger 0.24.0 values an inventory that holds a lot by
 * converting every currency it can price into that lot's cost currency, where
 * stock values only the positions held at cost. The engine's shapes are
 * stubbed here; `scripts/verify-rustledger.ts` runs the real one.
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
/** The user's own query answered, as the engine does. */
const answered = result(["v"], [[inventory(["1", "USD"])]]);

/** 670.00 USD, 400.00 EUR and 2 QAVTI {150.00 USD} priced at 200.00 USD. */
const converted = inventory(["1510.0000", "USD"]);
const byPosition = inventory(["400.00", "EUR"], ["1070.00", "USD"]);

function refusedWith(
  refused: QueryResult | undefined,
  call: string,
  fix = "sum(value(position))",
) {
  expect(refused?.rows).toEqual([]);
  expect(refused?.errors).toEqual([
    expect.objectContaining({
      severity: "error",
      phase: "query",
      message: expect.stringContaining(call),
      hint: `Replace ${call} with ${fix}.`,
    }),
  ]);
  expect(refused?.errors[0]?.message).toContain(`Use ${fix}`);
}

describe("convertedInventoryValueError", () => {
  it.each([
    "SELECT sum(position)",
    // A posting's value is one amount, as in stock.
    "SELECT value(position), sum(value(position)) GROUP BY account",
    "SELECT value(position, 2026-08-31), value(units(position))",
    // coalesce over positions or scalars is not an inventory (w31-routine/541).
    "SELECT value(coalesce(position, position))",
    "SELECT value(coalesce(NULL, position))",
    "SELECT value(coalesce(NULL, NULL))",
    // Not calls: a string, a longer name, an attribute.
    "SELECT narration WHERE narration = 'value(balance)'",
    "SELECT valued(balance)",
    "SELECT p.value(balance) FROM postings p",
    // An inventory that holds no lot converts nothing.
    "SELECT value(units(sum(position)))",
    "SELECT value(convert(balance, 'USD'))",
    "SELECT value(neg(units(balance)))",
    "SELECT value(filter_currency(units(balance), 'USD'))",
    // coalesce whose inventory arguments are all lot-free holds no lot (w31-routine/541).
    "SELECT value(coalesce(units(sum(position)), units(balance)))",
    "SELECT value(coalesce(NULL, units(sum(position))))",
    "SELECT value(coalesce(convert(balance, 'USD'), units(sum(position))))",
    "SELECT value(neg(coalesce(units(sum(position)), units(balance))))",
    "SELECT value(units(coalesce(sum(position), balance)))",
    "SELECT value(b) FROM (SELECT coalesce(units(sum(position)), units(balance)) AS b FROM postings)",
    // The engine's cost of an inventory is one Amount.
    "SELECT value(cost(sum(position)))",
    // A currency target is the engine's conversion, not stock's value().
    "SELECT value(sum(position), 'USD'), value(balance, \"EUR\")",
    "SELECT value(coalesce(sum(position), sum(position)), 'USD')",
    // Three arguments are the engine's to refuse.
    "SELECT value(balance, 2026-08-31, 'USD')",
  ])("leaves %p alone, running nothing", (query) => {
    const run = jest.fn();
    expect(convertedInventoryValueError(query, answered, run)).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });

  it("leaves the query's own error to be reported, running nothing", () => {
    const run = jest.fn();
    expect(
      convertedInventoryValueError("SELECT value(balance) FROM", failed, run),
    ).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });

  describe("value(sum(…))", () => {
    it("refuses a group whose value converts a currency held without a cost", () => {
      const run = jest.fn(() =>
        result(
          ["v", "value(sum(position))", "sum(value(position))"],
          [[converted, converted, byPosition]],
        ),
      );
      const refused = convertedInventoryValueError(
        "SELECT Value( SUM(position) ) AS v WHERE account ~ 'Qa:'",
        answered,
        run,
      );
      expect(run).toHaveBeenCalledWith(
        "SELECT Value( SUM(position) ) AS v, value(sum(position)), sum(value(position)) WHERE account ~ 'Qa:'",
      );
      refusedWith(refused, "Value( SUM(position) )");
      expect(refused?.errors[0]?.message).toContain(
        "holds a lot at cost beside another currency",
      );
    });

    it("answers groups the engine values position by position", () => {
      const run = jest.fn(() =>
        result(
          ["account", "v", "value(sum(position))", "sum(value(position))"],
          [
            [
              "Assets:Broker",
              null,
              inventory(["400.0000", "USD"]),
              inventory(["400.00", "USD"]),
            ],
            [
              // An emptied EUR reads zero on one side and nothing on the other.
              "Assets:Cash",
              null,
              inventory(["970.00", "USD"], ["0.00", "EUR"]),
              inventory(["970.00", "USD"]),
            ],
            [
              "Assets:Wise",
              null,
              inventory(["400.00", "EUR"], ["670.00", "USD"]),
              inventory(["670.00", "USD"], ["400.00", "EUR"]),
            ],
            [
              // An inverted price rounded in the 28th digit.
              "Assets:Fund",
              null,
              inventory(["305.83333333333333333333333332", "EUR"]),
              inventory(["305.83333333333333333333333333", "EUR"]),
            ],
            ["Assets:None", null, null, null],
          ],
        ),
      );
      expect(
        convertedInventoryValueError(
          "SELECT account, value(sum(position)) AS v GROUP BY account ORDER BY v",
          answered,
          run,
        ),
      ).toBeUndefined();
      expect(run).toHaveBeenCalledWith(
        "SELECT account, value(sum(position)) AS v, value(sum(position)), sum(value(position)) GROUP BY account ORDER BY v",
      );
    });

    it.each([
      ["2026-08-31", "2026-08-31"],
      ["today()", "today()"],
      ["date('2026-08-31')", "date('2026-08-31')"],
      // A date that names a column varies by row: priced at the latest.
      ["max(date)", undefined],
      ["date", undefined],
    ])("probes a %p date as %p", (date, kept) => {
      const run = jest.fn(() =>
        result(["a", "b", "c"], [[converted, converted, byPosition]]),
      );
      const call = `value(sum(position), ${date})`;
      const refused = convertedInventoryValueError(
        `SELECT ${call} WHERE account ~ 'Qa:'`,
        answered,
        run,
      );
      const at = kept === undefined ? "" : `, ${kept}`;
      expect(run).toHaveBeenCalledWith(
        `SELECT ${call}, value(sum(position)${at}), sum(value(position${at})) WHERE account ~ 'Qa:'`,
      );
      refusedWith(refused, call, `sum(value(position${at}))`);
    });

    it("checks each call of one SELECT in one run, nested or not", () => {
      const run = jest.fn(() =>
        result(
          ["u", "a", "b", "c", "d"],
          [
            [
              null,
              inventory(["5", "QAVTI"]),
              inventory(["5", "QAVTI"]),
              converted,
              byPosition,
            ],
          ],
        ),
      );
      refusedWith(
        convertedInventoryValueError(
          "SELECT only('USD', value(sum(units(position)))) AS u HAVING NOT empty(value(sum(position)))",
          answered,
          run,
        ),
        // The second call's groups convert; the first's do not.
        "value(sum(position))",
      );
      expect(run).toHaveBeenCalledTimes(1);
      expect(run).toHaveBeenCalledWith(
        "SELECT only('USD', value(sum(units(position)))) AS u, value(sum(units(position))), sum(value(units(position))), value(sum(position)), sum(value(position)) HAVING NOT empty(value(sum(position)))",
      );
    });

    it("runs a PIVOT BY's groups before the pivot", () => {
      const run = jest.fn(() => result(["a", "y", "v", "p", "q"], []));
      expect(
        convertedInventoryValueError(
          "SELECT account, year, value(sum(position)) GROUP BY 1, 2 PIVOT BY account, year",
          answered,
          run,
        ),
      ).toBeUndefined();
      expect(run).toHaveBeenCalledWith(
        "SELECT account, year, value(sum(position)), value(sum(position)), sum(value(position)) GROUP BY 1, 2 ",
      );
    });

    it.each([
      [
        "SELECT account, value(b) FROM (SELECT account, sum(position) AS b GROUP BY account)",
        "value(b)",
      ],
      [
        "SELECT value(last(b)) FROM (SELECT account, sum(position) AS b GROUP BY account)",
        "value(last(b))",
      ],
    ])("checks %p on the subquery's groups", (query, call) => {
      const run = jest.fn(() =>
        result(
          ["account", "b", "c", "d"],
          [["Assets:Qa", null, converted, byPosition]],
        ),
      );
      refusedWith(convertedInventoryValueError(query, answered, run), call);
      expect(run).toHaveBeenCalledWith(
        "SELECT account, sum(position) AS b, value(sum(position)), sum(value(position)) GROUP BY account",
      );
    });

    it("refuses when the probe cannot run", () => {
      const refused = convertedInventoryValueError(
        "SELECT value(sum(position))",
        answered,
        () => failed,
      );
      refusedWith(refused, "value(sum(position))");
      expect(refused?.errors[0]?.message).toContain("cannot check");
    });
  });

  describe("value(balance)", () => {
    /** The `value(balance)`, `value(position)` rows of a balance probe. */
    const rows = (...pairs: Array<[unknown, unknown]>) =>
      result(["value(balance)", "value(position)"], pairs);
    // 400.00 EUR, then 670.00 USD, then 2 QAVTI {150.00 USD} at 200.00 USD.
    const convertedRows = rows(
      [inventory(["400.00", "EUR"]), amount("400.00", "EUR")],
      [
        inventory(["400.00", "EUR"], ["670.00", "USD"]),
        amount("670.00", "USD"),
      ],
      [inventory(["1510.0000", "USD"]), amount("400.00", "USD")],
    );

    it.each([
      [
        "SELECT date, account, position, balance, value(balance) AS v WHERE account ~ 'Qa:'",
        "value(balance)",
        "SELECT value(balance), value(position) WHERE account ~ 'Qa:'",
      ],
      [
        "SELECT value(last(balance)) WHERE account ~ 'Qa:'",
        "value(last(balance))",
        "SELECT value(balance), value(position) WHERE account ~ 'Qa:'",
      ],
      [
        "SELECT account, last(value(balance)) WHERE account ~ 'Qa:' GROUP BY account",
        "value(balance)",
        "SELECT value(balance), value(position) WHERE account ~ 'Qa:'",
      ],
      [
        "SELECT value(FIRST( (balance) )) FROM OPEN ON 2026-08-31 WHERE account ~ 'Qa:' ORDER BY date DESC LIMIT 1",
        "value(FIRST( (balance) ))",
        "SELECT value(balance), value(position) FROM OPEN ON 2026-08-31 WHERE account ~ 'Qa:'",
      ],
      [
        "SELECT value(b) FROM (SELECT balance AS b WHERE account ~ 'Qa:')",
        "value(b)",
        "SELECT value(balance), value(position) WHERE account ~ 'Qa:'",
      ],
      [
        "SELECT value(balance) FROM (SELECT * FROM postings)",
        "value(balance)",
        "SELECT value(balance), value(position) FROM postings",
      ],
    ])("refuses %p when a balance converts", (query, call, probe) => {
      const run = jest.fn(() => convertedRows);
      refusedWith(convertedInventoryValueError(query, answered, run), call);
      expect(run).toHaveBeenCalledWith(probe);
    });

    it("answers balances the engine values position by position", () => {
      expect(
        convertedInventoryValueError(
          "SELECT date, value(balance) WHERE account ~ 'Broker|Wise'",
          answered,
          () =>
            rows(
              [inventory(["400.00", "EUR"]), amount("400.00", "EUR")],
              [
                inventory(["400.00", "EUR"], ["670.00", "USD"]),
                amount("670.00", "USD"),
              ],
              [
                inventory(["0.00", "EUR"], ["670.00", "USD"]),
                amount("-400.00", "EUR"),
              ],
              [inventory(["1070.0000", "USD"]), amount("400.00", "USD")],
            ),
        ),
      ).toBeUndefined();
    });

    it("probes each date of the SELECT in one run", () => {
      const run = jest.fn(() =>
        result(
          ["a", "b", "c", "d"],
          [
            [
              inventory(["400.00", "EUR"]),
              amount("400.00", "EUR"),
              inventory(["440.0000", "USD"]),
              amount("400.00", "EUR"),
            ],
          ],
        ),
      );
      refusedWith(
        convertedInventoryValueError(
          "SELECT value(balance, date), value(balance, 2026-08-31) WHERE account ~ 'Qa:'",
          answered,
          run,
        ),
        "value(balance, 2026-08-31)",
        "sum(value(position, 2026-08-31))",
      );
      expect(run).toHaveBeenCalledWith(
        "SELECT value(balance), value(position), value(balance, 2026-08-31), value(position, 2026-08-31) WHERE account ~ 'Qa:'",
      );
    });

    it("refuses when the probe cannot run", () => {
      refusedWith(
        convertedInventoryValueError(
          "SELECT value(balance)",
          answered,
          () => failed,
        ),
        "value(balance)",
      );
    });
  });

  it.each([
    [
      "SELECT value(filter_currency(sum(position), 'QAVTI'))",
      "value(filter_currency(sum(position), 'QAVTI'))",
    ],
    ["SELECT value(max(balance))", "value(max(balance))"],
    ["SELECT value(sum(balance))", "value(sum(balance))"],
    ["SELECT value(account_balance)", "value(account_balance)"],
    [
      "SELECT account, sum(position) AS s GROUP BY account ORDER BY value(s)",
      "value(s)",
    ],
    [
      "SELECT value(sum(b)) FROM (SELECT account, sum(position) AS b GROUP BY account)",
      "value(sum(b))",
    ],
    // w31-routine/541: coalesce(...) carrying any lot-bearing inventory must refuse.
    [
      "SELECT value(coalesce(sum(position), sum(position)))",
      "value(coalesce(sum(position), sum(position)))",
    ],
    [
      "SELECT value(coalesce(NULL, sum(position)))",
      "value(coalesce(NULL, sum(position)))",
    ],
    [
      "SELECT value(coalesce(balance, balance))",
      "value(coalesce(balance, balance))",
    ],
    ["SELECT value(coalesce(NULL, balance))", "value(coalesce(NULL, balance))"],
    [
      "SELECT value(coalesce(account_balance, account_balance))",
      "value(coalesce(account_balance, account_balance))",
    ],
    [
      "SELECT value(coalesce(units(sum(position)), sum(position)))",
      "value(coalesce(units(sum(position)), sum(position)))",
    ],
    [
      "SELECT value(coalesce(sum(position), units(sum(position))))",
      "value(coalesce(sum(position), units(sum(position))))",
    ],
    [
      "SELECT value(coalesce(NULL, units(sum(position)), balance))",
      "value(coalesce(NULL, units(sum(position)), balance))",
    ],
    [
      "SELECT value(neg(coalesce(units(sum(position)), sum(position))))",
      "value(neg(coalesce(units(sum(position)), sum(position))))",
    ],
    [
      "SELECT value(coalesce(coalesce(units(sum(position)), balance), convert(balance, 'USD')))",
      "value(coalesce(coalesce(units(sum(position)), balance), convert(balance, 'USD')))",
    ],
    [
      "SELECT value(b) FROM (SELECT coalesce(sum(position), sum(position)) AS b FROM postings)",
      "value(b)",
    ],
    [
      "SELECT value(coalesce(NULL, b)) FROM (SELECT sum(position) AS b FROM postings)",
      "value(coalesce(NULL, b))",
    ],
    [
      "SELECT account, coalesce(sum(position), sum(position)) AS s GROUP BY account ORDER BY value(s)",
      "value(s)",
    ],
  ])("refuses %p, which no probe can check, running nothing", (query, call) => {
    const run = jest.fn();
    const refused = convertedInventoryValueError(query, answered, run);
    refusedWith(refused, call);
    expect(refused?.errors[0]?.message).toContain("cannot check");
    expect(run).not.toHaveBeenCalled();
  });

  it("preserves the date hint when refusing value(coalesce(…), date)", () => {
    const run = jest.fn();
    const call =
      "value(coalesce(units(sum(position)), sum(position)), 2026-09-01)";
    const refused = convertedInventoryValueError(
      `SELECT ${call}`,
      answered,
      run,
    );
    refusedWith(refused, call, "sum(value(position, 2026-09-01))");
    expect(refused?.errors[0]?.message).toContain("cannot check");
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    // A subquery column that is not an inventory.
    "SELECT value(p) FROM (SELECT position AS p)",
    "SELECT value(position) FROM (SELECT * FROM postings)",
    // An alias that is not an inventory.
    "SELECT account, value(position) AS s ORDER BY value(s)",
    // w31-routine/610: last-wins duplicate aliases resolving to non-inventories.
    "SELECT value(b) FROM (SELECT sum(position) AS b, account AS b WHERE account = 'Expenses:QA:Food' GROUP BY account)",
    "SELECT value(balance) FROM (SELECT balance, account AS balance WHERE account ~ 'Qa:')",
    "SELECT account, sum(position) AS s, first(account) AS s GROUP BY account ORDER BY value(s)",
  ])("leaves %p alone", (query) => {
    const run = jest.fn();
    expect(convertedInventoryValueError(query, answered, run)).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });

  describe("duplicate AS aliases resolve last-wins (w31-routine/610)", () => {
    it("probes and refuses value(b) when the last AS b in a subquery is sum(position)", () => {
      const run = jest.fn(() =>
        result(
          ["b", "b", "value(sum(position))", "sum(value(position))"],
          [["Expenses:QA:Food", null, converted, byPosition]],
        ),
      );
      refusedWith(
        convertedInventoryValueError(
          "SELECT value(b) FROM (SELECT account AS b, sum(position) AS b WHERE account = 'Expenses:QA:Food' GROUP BY account)",
          answered,
          run,
        ),
        "value(b)",
      );
      expect(run).toHaveBeenCalledWith(
        "SELECT account AS b, sum(position) AS b, value(sum(position)), sum(value(position)) WHERE account = 'Expenses:QA:Food' GROUP BY account",
      );
    });

    it("probes and refuses value(balance) when a bare balance follows AS balance in a subquery", () => {
      const run = jest.fn(() =>
        result(
          ["value(balance)", "value(position)"],
          [
            [inventory(["400.00", "EUR"]), amount("400.00", "EUR")],
            [inventory(["1510.0000", "USD"]), amount("400.00", "USD")],
          ],
        ),
      );
      refusedWith(
        convertedInventoryValueError(
          "SELECT value(balance) FROM (SELECT account AS balance, balance WHERE account ~ 'Qa:')",
          answered,
          run,
        ),
        "value(balance)",
      );
      expect(run).toHaveBeenCalledWith(
        "SELECT value(balance), value(position) WHERE account ~ 'Qa:'",
      );
    });

    it("refuses ORDER BY value(s) when the last AS s is an inventory", () => {
      const run = jest.fn();
      const refused = convertedInventoryValueError(
        "SELECT account, first(account) AS s, sum(position) AS s GROUP BY account ORDER BY value(s)",
        answered,
        run,
      );
      refusedWith(refused, "value(s)");
      expect(refused?.errors[0]?.message).toContain("cannot check");
      expect(run).not.toHaveBeenCalled();
    });
  });
});
