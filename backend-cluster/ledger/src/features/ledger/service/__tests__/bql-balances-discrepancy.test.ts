import type { QueryResult } from "@rustledger/wasm";
import {
  applyDiscrepancy,
  discrepancyKey,
  planDiscrepancy,
} from "../bql-balances-discrepancy";

/**
 * `balances.discrepancy` (w23-routine/196): the engine leaves it NULL, so a plain
 * projection gets the key columns appended and the cell filled from the
 * validator; every other use is refused rather than answered over NULL.
 */
const fill = (query: string) => {
  const plan = planDiscrepancy(query);
  if (plan.kind !== "fill") throw new Error(`expected fill, got ${plan.kind}`);
  return plan;
};

describe("planDiscrepancy", () => {
  it("appends the key columns after a plain projection and keeps the rest of the query", () => {
    expect(
      fill("SELECT account, discrepancy FROM balances WHERE date > 2024-01-01"),
    ).toMatchObject({
      query:
        "SELECT account, discrepancy, date, account, amount FROM balances WHERE date > 2024-01-01",
      hidden: 3,
      columns: [1],
    });
  });

  it("finds an aliased column and every position it holds", () => {
    expect(
      fill("select discrepancy AS d, date, discrepancy from #balances"),
    ).toMatchObject({ hidden: 3, columns: [0, 2] });
  });

  it("answers SELECT * without adding columns: the wildcard already has the keys", () => {
    expect(fill("SELECT * FROM balances")).toMatchObject({
      query: "SELECT * FROM balances",
      hidden: 0,
      columns: "named",
    });
    expect(fill("SELECT ALL * FROM #balances")).toMatchObject({
      query: "SELECT ALL * FROM #balances",
      hidden: 0,
      columns: "named",
    });
  });

  it("fills multi-item wildcard lists at each expanded discrepancy column and appends hidden keys", () => {
    expect(fill("SELECT *, date FROM #balances")).toMatchObject({
      query: "SELECT *, date, date, account, amount FROM #balances",
      hidden: 3,
      columns: [4],
    });
    expect(fill("SELECT date, * FROM #balances")).toMatchObject({
      query: "SELECT date, *, date, account, amount FROM #balances",
      hidden: 3,
      columns: [5],
    });
    expect(fill("SELECT *, * FROM #balances")).toMatchObject({
      query: "SELECT *, *, date, account, amount FROM #balances",
      hidden: 3,
      columns: [4, 9],
    });
    expect(fill("SELECT *, discrepancy FROM #balances")).toMatchObject({
      query: "SELECT *, discrepancy, date, account, amount FROM #balances",
      hidden: 3,
      columns: [4, 5],
    });
    expect(fill("SELECT *, discrepancy AS d FROM #balances")).toMatchObject({
      query: "SELECT *, discrepancy AS d, date, account, amount FROM #balances",
      hidden: 3,
      columns: [4, 5],
    });
    expect(fill("SELECT *, date AS discrepancy FROM #balances")).toMatchObject({
      query:
        "SELECT *, date AS discrepancy, date, account, amount FROM #balances",
      hidden: 3,
      columns: [4],
    });
  });

  it("leaves a query alone that does not read discrepancy or the balances table", () => {
    for (const query of [
      "SELECT account, amount FROM balances",
      "SELECT DISTINCT date, account FROM #balances",
      "SELECT date, count(*) FROM #balances GROUP BY date",
      "SELECT meta.discrepancy FROM #balances",
      "SELECT discrepancy FROM postings",
      "SELECT account, sum(position) GROUP BY account",
      "SELECT 'discrepancy' FROM balances",
      "SELECT date, account FROM (SELECT date, account FROM #balances)",
      "SELECT date, account FROM (SELECT * FROM #balances)",
      "SELECT count(*) FROM (SELECT * FROM #balances)",
      "SELECT * FROM (SELECT date, account FROM #balances)",
      "SELECT count(*) FROM (SELECT date, account FROM #balances)",
      "SELECT * FROM (SELECT count(*) FROM #balances)",
    ])
      expect(planDiscrepancy(query)).toEqual({ kind: "none" });
  });

  it("refuses ORDER BY that reaches discrepancy by SELECT position instead of by name", () => {
    for (const query of [
      "SELECT date, account, amount, discrepancy FROM balances ORDER BY 4",
      "SELECT date, account, amount, discrepancy FROM balances ORDER BY 4 DESC",
      "SELECT date, account, amount, discrepancy FROM balances ORDER BY date, 4 DESC",
      "SELECT * FROM #balances ORDER BY 5",
      "SELECT *, date FROM #balances ORDER BY 5",
      "SELECT date, * FROM #balances ORDER BY 6",
      "SELECT *, discrepancy FROM #balances ORDER BY 6",
      // An ordinal past the last visible column: stock refuses it
      // (`invalid ORDER-BY column index`), but the appended key columns
      // would make it sort by one of them instead.
      "SELECT discrepancy FROM balances ORDER BY 2",
      "SELECT date, discrepancy FROM #balances ORDER BY 3",
      "SELECT date, discrepancy FROM balances ORDER BY 5",
      "SELECT *, date FROM #balances ORDER BY 7",
    ])
      expect(() => planDiscrepancy(query)).toThrow(
        /balances\.discrepancy cannot be used here/,
      );
  });

  it("still fills when ORDER BY names a real column or its position", () => {
    expect(
      fill(
        "SELECT date, account, amount, discrepancy FROM balances ORDER BY date",
      ),
    ).toMatchObject({ columns: [3] });
    expect(
      fill(
        "SELECT date, account, amount, discrepancy FROM balances ORDER BY 1",
      ),
    ).toMatchObject({ columns: [3] });
    expect(
      fill(
        "SELECT date, account, amount, discrepancy FROM balances ORDER BY 2",
      ),
    ).toMatchObject({ columns: [3] });
    expect(fill("SELECT * FROM #balances ORDER BY 1")).toMatchObject({
      hidden: 0,
      columns: "named",
    });
    expect(fill("SELECT *, date FROM #balances ORDER BY 6")).toMatchObject({
      hidden: 3,
      columns: [4],
    });
  });

  it("refuses a discrepancy alias read in post-SELECT clauses", () => {
    for (const query of [
      "SELECT discrepancy AS d FROM balances ORDER BY d",
      "SELECT discrepancy AS d FROM balances ORDER BY D DESC",
      "SELECT discrepancy AS d FROM balances ORDER BY (d)",
      "SELECT discrepancy AS d FROM balances ORDER BY date, d DESC",
      "SELECT *, discrepancy AS d FROM #balances ORDER BY d",
      "SELECT date, discrepancy AS account FROM #balances ORDER BY account",
      "SELECT date AS d, discrepancy AS d FROM #balances ORDER BY d",
      "SELECT discrepancy AS d, date AS d FROM #balances ORDER BY d",
      "SELECT discrepancy AS desc FROM #balances ORDER BY desc",
    ])
      expect(() => planDiscrepancy(query)).toThrow(
        /balances\.discrepancy cannot be used here/,
      );
  });

  it("fills when a discrepancy alias shares a base column in WHERE/SELECT or another AS declaration (w31-routine/614)", () => {
    expect(
      fill(
        "SELECT date, discrepancy AS account FROM #balances WHERE account = 'Assets:Cash'",
      ),
    ).toMatchObject({
      query:
        "SELECT date, discrepancy AS account, date, account, amount FROM #balances WHERE account = 'Assets:Cash'",
      hidden: 3,
      columns: [1],
    });
    expect(
      fill("SELECT date AS d, discrepancy AS d FROM #balances"),
    ).toMatchObject({ hidden: 3, columns: [1] });
    expect(
      fill("SELECT discrepancy AS d, date AS d FROM #balances"),
    ).toMatchObject({ hidden: 3, columns: [0] });
    expect(
      fill(
        "SELECT date, discrepancy AS account FROM #balances ORDER BY upper(account)",
      ),
    ).toMatchObject({ hidden: 3, columns: [1] });
    expect(
      fill(
        "SELECT date, discrepancy AS desc FROM #balances ORDER BY date DESC",
      ),
    ).toMatchObject({ hidden: 3, columns: [1] });
    // Aliases do not resolve in WHERE or SELECT; these pass planDiscrepancy so
    // the engine rejects the unknown column `d` just like stock beanquery.
    expect(
      fill("SELECT discrepancy AS d FROM balances WHERE d IS NOT NULL"),
    ).toMatchObject({ hidden: 3, columns: [0] });
    expect(fill("SELECT discrepancy AS d, d FROM balances")).toMatchObject({
      hidden: 3,
      columns: [0],
    });
  });

  it("respects last-wins subquery output columns while still refusing wildcard passthrough (w31-routine/614)", () => {
    expect(
      planDiscrepancy(
        "SELECT d FROM (SELECT discrepancy AS d, date AS d FROM #balances)",
      ),
    ).toEqual({ kind: "none" });
    expect(
      planDiscrepancy(
        "SELECT date FROM (SELECT discrepancy AS date, * FROM #balances)",
      ),
    ).toEqual({ kind: "none" });
    for (const query of [
      "SELECT d FROM (SELECT date AS d, discrepancy AS d FROM #balances)",
      "SELECT * FROM (SELECT discrepancy AS d, date AS d FROM #balances)",
    ]) {
      expect(() => planDiscrepancy(query)).toThrow(
        /balances\.discrepancy cannot be used here/,
      );
    }
  });

  it("fills a redundant alias or an alias sharing the table name", () => {
    expect(
      fill("SELECT discrepancy AS discrepancy FROM balances"),
    ).toMatchObject({ columns: [0] });
    expect(fill("SELECT discrepancy AS balances FROM balances")).toMatchObject({
      columns: [0],
    });
  });

  it("refuses discrepancy where the engine would evaluate it over NULL", () => {
    for (const query of [
      "SELECT account FROM balances WHERE discrepancy",
      "SELECT account FROM balances ORDER BY discrepancy DESC",
      "SELECT abs(discrepancy) FROM balances",
      "SELECT discrepancy.number FROM #balances",
      "SELECT discrepancy IS NULL FROM balances",
      "SELECT account, discrepancy FROM balances GROUP BY account, discrepancy",
      "SELECT count(discrepancy) FROM balances",
      "SELECT DISTINCT discrepancy FROM balances",
      "SELECT DISTINCT * FROM #balances",
      "SELECT DISTINCT *, date FROM #balances",
      "SELECT DISTINCT date, * FROM #balances",
      "SELECT *, count(*) FROM #balances",
      "SELECT * FROM #balances GROUP BY date",
      "SELECT * FROM #balances HAVING count(*) > 0",
    ])
      expect(() => planDiscrepancy(query)).toThrow(
        /balances\.discrepancy cannot be used here.*SELECT date, account, amount, discrepancy FROM balances/,
      );
  });

  it("refuses subqueries over balances that consume or evaluate discrepancy", () => {
    for (const query of [
      "SELECT * FROM (SELECT * FROM #balances)",
      "SELECT date, discrepancy FROM (SELECT * FROM #balances)",
      "SELECT date, discrepancy FROM (SELECT date, discrepancy FROM #balances)",
      "SELECT date, d FROM (SELECT date, discrepancy AS d FROM #balances)",
      "SELECT date, x FROM (SELECT date, d AS x FROM (SELECT date, discrepancy AS d FROM #balances))",
      "SELECT * FROM (SELECT DISTINCT * FROM #balances)",
      "SELECT count(*) FROM (SELECT DISTINCT * FROM #balances)",
      "SELECT * FROM (SELECT *, date FROM #balances)",
      "SELECT * FROM (SELECT * FROM (SELECT * FROM #balances))",
      "SELECT date FROM (SELECT date, account FROM #balances WHERE discrepancy IS NULL)",
      "SELECT date FROM (SELECT * FROM #balances WHERE discrepancy IS NULL)",
      "SELECT date FROM (SELECT * FROM #balances ORDER BY 5)",
      "SELECT date FROM (SELECT date, discrepancy AS d FROM #balances ORDER BY d)",
      "SELECT date FROM (SELECT * FROM #balances) WHERE discrepancy IS NULL",
    ])
      expect(() => planDiscrepancy(query)).toThrow(
        /balances\.discrepancy cannot be used here.*SELECT date, account, amount, discrepancy FROM balances/,
      );
  });

  it("fills and guards discrepancy queries carrying clause-keyword aliases (w31-routine/544)", () => {
    expect(
      fill("SELECT date AS from, discrepancy FROM balances"),
    ).toMatchObject({
      query:
        "SELECT date AS from, discrepancy, date, account, amount FROM balances",
      hidden: 3,
      columns: [1],
    });
    expect(
      fill('SELECT date AS "from", discrepancy FROM balances'),
    ).toMatchObject({
      query:
        'SELECT date AS "from", discrepancy, date, account, amount FROM balances',
      hidden: 3,
      columns: [1],
    });
    expect(
      fill("SELECT date AS select, discrepancy FROM #balances"),
    ).toMatchObject({
      query:
        "SELECT date AS select, discrepancy, date, account, amount FROM #balances",
      hidden: 3,
      columns: [1],
    });
    expect(fill("SELECT discrepancy AS from FROM balances")).toMatchObject({
      query: "SELECT discrepancy AS from, date, account, amount FROM balances",
      hidden: 3,
      columns: [0],
    });
    expect(fill('SELECT discrepancy AS "from" FROM balances')).toMatchObject({
      query:
        'SELECT discrepancy AS "from", date, account, amount FROM balances',
      hidden: 3,
      columns: [0],
    });

    for (const query of [
      "SELECT date AS from, discrepancy FROM balances WHERE discrepancy IS NOT NULL",
      'SELECT date AS "from", discrepancy FROM balances WHERE discrepancy IS NOT NULL',
      "SELECT date AS select, discrepancy FROM balances WHERE discrepancy IS NOT NULL",
      "SELECT date AS where, discrepancy FROM balances ORDER BY 2",
      "SELECT discrepancy AS from FROM balances ORDER BY from",
      'SELECT discrepancy AS "from" FROM balances ORDER BY from',
      "SELECT date, d FROM (SELECT date AS from, discrepancy AS d FROM balances)",
    ]) {
      expect(() => planDiscrepancy(query)).toThrow(
        /balances\.discrepancy cannot be used here/,
      );
    }
  });
});

describe("applyDiscrepancy", () => {
  const diffs = new Map([
    [
      discrepancyKey("2024-01-05", "Assets:Bank", {
        number: "999.00",
        currency: "USD",
      })!,
      { number: "-989.00", currency: "USD" },
    ],
  ]);
  const result: QueryResult = {
    columns: ["account", "discrepancy", "date", "account", "amount"],
    rows: [
      [
        "Assets:Bank",
        null,
        "2024-01-05",
        "Assets:Bank",
        { number: "999.00", currency: "USD" },
      ],
      [
        "Assets:Bank",
        null,
        "2024-01-06",
        "Assets:Bank",
        { number: "10", currency: "USD" },
      ],
    ],
    errors: [],
  };

  it("fills a failed assertion's difference, leaves a passing one NULL, and drops the key columns", () => {
    const out = applyDiscrepancy(
      result,
      fill("SELECT account, discrepancy FROM balances"),
      diffs,
    );
    expect(out.columns).toEqual(["account", "discrepancy"]);
    expect(out.rows).toEqual([
      ["Assets:Bank", { number: "-989.00", currency: "USD" }],
      ["Assets:Bank", null],
    ]);
  });

  it("keeps the same assertion apart by date, amount and currency", () => {
    const sameDayOtherAmount = discrepancyKey("2024-01-05", "Assets:Bank", {
      number: "5",
      currency: "USD",
    });
    const otherCurrency = discrepancyKey("2024-01-05", "Assets:Bank", {
      number: "999.00",
      currency: "EUR",
    });
    expect(diffs.has(sameDayOtherAmount!)).toBe(false);
    expect(diffs.has(otherCurrency!)).toBe(false);
  });

  it("fills the wildcard's discrepancy column by name", () => {
    const wildcard: QueryResult = {
      columns: ["date", "account", "amount", "tolerance", "discrepancy"],
      rows: [
        [
          "2024-01-05",
          "Assets:Bank",
          { number: "999.00", currency: "USD" },
          null,
          null,
        ],
      ],
      errors: [],
    };
    const out = applyDiscrepancy(
      wildcard,
      fill("SELECT * FROM balances"),
      diffs,
    );
    expect(out.columns).toHaveLength(5);
    expect(out.rows[0]?.[4]).toEqual({ number: "-989.00", currency: "USD" });
  });

  it("fills multi-item wildcard results at expanded discrepancy positions without overwriting other columns", () => {
    const multi: QueryResult = {
      columns: [
        "date",
        "account",
        "amount",
        "tolerance",
        "discrepancy",
        "discrepancy",
        "date",
        "account",
        "amount",
      ],
      rows: [
        [
          "2024-01-05",
          "Assets:Bank",
          { number: "999.00", currency: "USD" },
          null,
          null,
          null,
          "2024-01-05",
          "Assets:Bank",
          { number: "999.00", currency: "USD" },
        ],
      ],
      errors: [],
    };
    const out = applyDiscrepancy(
      multi,
      fill("SELECT *, discrepancy FROM #balances"),
      diffs,
    );
    expect(out.columns).toEqual([
      "date",
      "account",
      "amount",
      "tolerance",
      "discrepancy",
      "discrepancy",
    ]);
    expect(out.rows).toEqual([
      [
        "2024-01-05",
        "Assets:Bank",
        { number: "999.00", currency: "USD" },
        null,
        { number: "-989.00", currency: "USD" },
        { number: "-989.00", currency: "USD" },
      ],
    ]);
  });

  it("returns the result as it was when a row has no usable keys", () => {
    const odd: QueryResult = {
      ...result,
      rows: [["Assets:Bank", null, null, null, null]],
    };
    const out = applyDiscrepancy(
      odd,
      fill("SELECT account, discrepancy FROM balances"),
      diffs,
    );
    expect(out.rows).toEqual([["Assets:Bank", null]]);
  });
});
