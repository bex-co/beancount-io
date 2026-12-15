import { normalizeBqlQueryForEngine } from "@/features/ledger/service/ledger-shell-service";
import { costColumnError } from "../cost-column-guard";

/** w31-routine/163: the engine's `cost` column drops the sign of a reduction. */
describe("costColumnError", () => {
  it.each([
    // The note's repro: per posting, summed, and on the example ledger.
    "SELECT date, number, cost, cost(position), weight WHERE account = 'Assets:Broker:VTI'",
    "SELECT sum(cost), sum(cost(position)) WHERE account = 'Assets:Broker:VTI'",
    "SELECT account, sum(cost) GROUP BY account",
    "SELECT date, number, cost WHERE account = 'Assets:US:ETrade:GLD' AND number < 0",
    // Every clause the column can sit in.
    "SELECT cost",
    "SELECT DISTINCT cost WHERE cost IS NOT NULL",
    "SELECT count(*) WHERE cost IS NOT NULL",
    "SELECT account GROUP BY account, cost",
    "SELECT account, sum(number) GROUP BY account HAVING sum(cost) != NULL",
    "SELECT date ORDER BY cost DESC",
    "SELECT account, sum(position) GROUP BY account PIVOT BY account, cost",
    "SELECT neg(cost) AS c",
    "BALANCES WHERE cost IS NOT NULL",
    // An alias named cost: the SELECT list and WHERE still read the column.
    "SELECT sum(cost) AS cost GROUP BY account",
    "SELECT sum(cost) AS COST GROUP BY account",
    "SELECT number AS cost WHERE cost > 100",
    "SELECT number AS COST WHERE cost > 100",
    "SELECT cost AS cost",
    "SELECT cost AS COST",
    // w31-routine/611: compound expressions and function arguments in HAVING,
    // GROUP BY, ORDER BY, and PIVOT BY read the raw postings `cost` column even
    // when an `AS cost` / `AS COST` alias exists.
    "SELECT payee AS cost, count(*) GROUP BY payee HAVING number(sum(cost)) = 700",
    "SELECT payee AS COST, count(*) GROUP BY payee HAVING number(sum(cost)) = 700",
    "SELECT payee AS cost, count(*) GROUP BY payee HAVING sum(cost) IS NOT NULL",
    "SELECT payee AS cost, count(*) GROUP BY payee HAVING number(cost) = 200",
    "SELECT payee AS cost, count(*) GROUP BY payee HAVING cost = 'QA-Broker2' AND number(sum(cost)) = 700",
    "SELECT payee AS cost, count(*) GROUP BY payee HAVING coalesce(cost, 'x') = 'QA-Broker2'",
    "SELECT payee AS cost, count(*) GROUP BY payee HAVING cost + number(cost) > 0",
    "SELECT sum(number) AS cost, count(*) GROUP BY account HAVING sum(1 + cost) > 0",
    "SELECT payee AS cost, count(*) GROUP BY payee, number(cost)",
    "SELECT payee AS COST, count(*) GROUP BY payee, number(cost)",
    "SELECT payee AS cost, count(*) GROUP BY (cost)",
    "SELECT payee AS cost, count(*) GROUP BY payee, (cost)",
    "SELECT 1 AS cost, count(*) GROUP BY cost + 0",
    "SELECT 1 AS cost, count(*) GROUP BY -cost",
    "SELECT payee AS cost, count(*) ORDER BY number(cost)",
    "SELECT number AS Cost ORDER BY number(cost)",
    "SELECT account, -sum(number) AS cost GROUP BY account ORDER BY sum(cost)",
    "SELECT number AS cost ORDER BY -cost",
    "SELECT number AS cost ORDER BY cost + 1",
    "SELECT number AS cost ORDER BY cost IS NULL",
    "SELECT number AS cost ORDER BY (cost) + 1",
    "SELECT payee AS cost, account, count(*) GROUP BY payee, account PIVOT BY account, number(cost)",
    "SELECT payee AS cost, account, count(*) GROUP BY payee, account PIVOT BY account, (cost)",
    "SELECT number AS cost, account, count(*) GROUP BY number, account PIVOT BY account, cost + 1",
    "SELECT 1 AS cost, row_number() OVER (ORDER BY cost)",
    "SELECT 1 AS cost, row_number() OVER (PARTITION BY cost ORDER BY date)",
    "SELECT x FROM (SELECT payee AS cost, count(*) GROUP BY payee HAVING number(sum(cost)) = 700)",
    // The subquery's own mention is judged in its scope.
    "SELECT x FROM (SELECT cost AS x WHERE cost_number IS NOT NULL)",
    "SELECT count(*) FROM (SELECT cost FROM postings)",
    // w31-routine/547: clause-keyword aliases in SELECT never enter ALIAS_CLAUSES
    // or mark the outer scope as reading a FROM subquery.
    "SELECT 1 AS cost, account AS group, cost LIMIT 1",
    'SELECT 1 AS cost, account AS "group", cost LIMIT 1',
    "SELECT 1 AS cost, account AS order, cost LIMIT 1",
    'SELECT 1 AS cost, account AS "order", cost LIMIT 1',
    "SELECT 1 AS cost, account AS having, cost LIMIT 1",
    'SELECT 1 AS cost, account AS "having", cost LIMIT 1',
    "SELECT 1 AS cost, account AS pivot, cost LIMIT 1",
    'SELECT 1 AS cost, account AS "pivot", cost LIMIT 1',
    "SELECT 1 AS cost, account AS select, cost LIMIT 1",
    "SELECT 1 AS cost, account AS from, cost LIMIT 1",
    "SELECT 1 AS cost, account AS where, cost LIMIT 1",
    "SELECT 1 AS cost, account AS limit, cost LIMIT 1",
    "SELECT 1 AS cost, account AS as, cost LIMIT 1",
    "SELECT 1 AS cost, account AS group, (cost) LIMIT 1",
    "SELECT 1 AS cost, account AS from, (SELECT 1), cost LIMIT 1",
    "SELECT 1 AS cost, account AS group WHERE cost IS NOT NULL",
    'SELECT 1 AS "cost", account AS "group", cost LIMIT 1',
    "SELECT 1 AS cost GROUP BY 1; BALANCES WHERE cost IS NOT NULL",
    "SELECT '/*', cost, '*/' LIMIT 1",
    "SELECT /* don't */ cost LIMIT 1",
  ])("refuses %p", (query) => {
    const refused = costColumnError(query);
    expect(refused?.rows).toEqual([]);
    expect(refused?.errors[0]).toMatchObject({
      severity: "error",
      message: expect.stringContaining("Use cost(position)"),
    });
  });

  it.each([
    // The functions and the longer names are not the column.
    "SELECT cost(position), cost(sum(position)), cost (position) LIMIT 1",
    "SELECT cost_number, cost_currency, cost_date, cost_label LIMIT 1",
    // An alias named cost (any case), and the exact positions that read it.
    "SELECT -number * cost_number AS cost WHERE cost_number IS NOT NULL ORDER BY cost",
    "SELECT -number * cost_number AS cost WHERE cost_number IS NOT NULL ORDER BY (cost) DESC",
    "SELECT -number * cost_number AS cost WHERE cost_number IS NOT NULL ORDER BY ((cost)) ASC",
    "SELECT number AS Cost ORDER BY cost",
    'SELECT number AS "Cost" ORDER BY cost',
    "SELECT account, cost_number AS cost GROUP BY account, cost",
    "SELECT account, -number * cost_number AS COST FROM postings GROUP BY account, cost",
    "SELECT account, sum(number) AS cost GROUP BY account HAVING cost > 0",
    "SELECT account, sum(number) AS COST GROUP BY account HAVING cost > 0",
    "SELECT account, sum(number) AS Cost GROUP BY account HAVING cost > 0",
    'SELECT account, sum(number) AS "COST" GROUP BY account HAVING cost > 0',
    "SELECT account, sum(number) AS cost GROUP BY account HAVING (cost) > 0",
    "SELECT account, sum(number) AS cost GROUP BY account HAVING NOT (cost = 3)",
    "SELECT account, sum(number) AS cost GROUP BY account HAVING cost + 10 = 13 AND abs(-3) = cost",
    "SELECT account, sum(number) AS cost GROUP BY account HAVING (sum(1) + cost) > 0",
    "SELECT account, sum(number) AS cost GROUP BY account HAVING 3 IN (cost)",
    "SELECT account, sum(number) AS cost GROUP BY account HAVING cost BETWEEN 1 AND 5",
    "SELECT account, sum(number * cost_number) AS cost GROUP BY account PIVOT BY account, cost",
    "SELECT account, sum(number * cost_number) AS COST GROUP BY account PIVOT BY account, cost",
    "SELECT payee AS COST, account, count(*) GROUP BY cost, account PIVOT BY cost, account",
    "SELECT 1 AS cost, account AS by ORDER BY cost, by",
    "SELECT 1 AS cost, account AS by GROUP BY cost, by",
    "SELECT 1 AS cost, account AS order, account AS by ORDER BY order, by, cost",
    'SELECT 1 AS "cost" ORDER BY cost LIMIT 1',
    // w31-routine/547: clause-keyword alias references inside ORDER BY / GROUP BY /
    // HAVING / PIVOT BY do not clobber the active clause.
    "SELECT 1 AS cost, account AS from ORDER BY from, cost LIMIT 1",
    'SELECT 1 AS cost, account AS "from" ORDER BY from, cost LIMIT 1',
    "SELECT 1 AS cost, account AS where ORDER BY where, cost LIMIT 1",
    "SELECT 1 AS cost, account AS select ORDER BY select, cost LIMIT 1",
    "SELECT 1 AS cost, account AS limit ORDER BY limit, cost LIMIT 1",
    "SELECT 1 AS cost, account AS group ORDER BY group, cost LIMIT 1",
    "SELECT 1 AS cost, account AS having ORDER BY having, cost LIMIT 1",
    "SELECT 1 AS cost, account AS pivot ORDER BY pivot, cost LIMIT 1",
    "SELECT 1 AS cost, account AS order ORDER BY order, cost LIMIT 1",
    "SELECT 1 AS cost, account AS as ORDER BY as, cost LIMIT 1",
    "SELECT 1 AS cost, account AS from ORDER BY from DESC, cost ASC LIMIT 1",
    "SELECT 1 AS cost, account AS from GROUP BY from, cost LIMIT 1",
    "SELECT 1 AS cost, account AS where GROUP BY where, cost LIMIT 1",
    "SELECT 1 AS cost, account AS select GROUP BY select, cost LIMIT 1",
    "SELECT 1 AS cost, account AS limit GROUP BY limit, cost LIMIT 1",
    "SELECT 1 AS cost, account AS from GROUP BY account, from HAVING from != '' AND cost > 0",
    "SELECT 1 AS cost, account AS from GROUP BY account, from, cost PIVOT BY from, cost",
    // An outer query reads the subquery's columns.
    "SELECT cost FROM (SELECT number * cost_number AS cost WHERE cost_number IS NOT NULL) ORDER BY cost",
    "SELECT cost FROM (SELECT * FROM postings) WHERE cost > 0",
    // BALANCES and JOURNAL take cost as their AT function.
    "BALANCES AT cost WHERE account ~ 'Broker'",
    "JOURNAL 'Assets:Broker:VTI' AT cost",
    // Attribute access, strings and comments.
    "SELECT position.cost LIMIT 1",
    "SELECT payee WHERE narration = 'cost' OR payee = \"cost basis\"",
    "SELECT payee /* cost */ LIMIT 1",
    // Other spellings are left to the engine, which resolves columns exactly.
    "SELECT COST LIMIT 1",
    "SELECT payee LIMIT 1",
  ])("leaves %p alone", (query) => {
    expect(costColumnError(query)).toBeUndefined();
  });

  it("only checks text before an unclosed block comment", () => {
    const comment = normalizeBqlQueryForEngine("SELECT account /* cost");
    const column = normalizeBqlQueryForEngine("SELECT cost /* don't");
    expect(costColumnError(comment)).toBeUndefined();
    expect(costColumnError(column)?.errors[0]?.message).toContain(
      "Use cost(position)",
    );
  });

  it("handles normalized quoted clause-keyword aliases (w31-routine/547)", () => {
    for (const kw of ["group", "order", "having", "pivot"]) {
      const normalized = normalizeBqlQueryForEngine(
        `SELECT 1 AS cost, account AS "${kw}", cost LIMIT 1`,
      );
      expect(costColumnError(normalized)?.errors[0]?.message).toContain(
        "Use cost(position)",
      );
    }
    for (const kw of ["from", "where", "select", "limit"]) {
      const normalized = normalizeBqlQueryForEngine(
        `SELECT 1 AS cost, account AS "${kw}" ORDER BY ${kw}, cost LIMIT 1`,
      );
      expect(costColumnError(normalized)).toBeUndefined();
    }
  });

  it("handles normalized AS COST aliases and compound clause bypasses (w31-routine/611)", () => {
    for (const query of [
      "SELECT account, sum(number) AS COST GROUP BY account HAVING cost > 0",
      "SELECT account, sum(number) AS COST GROUP BY account HAVING COST > 0",
      "SELECT account, -number * cost_number AS COST FROM postings GROUP BY account, cost",
      "SELECT account, -number * cost_number AS COST FROM postings GROUP BY account, COST",
      "SELECT account, -number * cost_number AS COST ORDER BY cost",
      "SELECT account, -number * cost_number AS COST FROM postings ORDER BY cost",
      "SELECT account, payee AS COST, count(*) GROUP BY account, cost PIVOT BY account, cost",
    ]) {
      expect(
        costColumnError(normalizeBqlQueryForEngine(query)),
      ).toBeUndefined();
    }
    for (const query of [
      "SELECT payee AS cost, count(*) GROUP BY payee HAVING number(sum(cost)) = 700",
      "SELECT payee AS COST, count(*) GROUP BY payee HAVING number(sum(COST)) = 700",
      "SELECT payee AS cost, count(*) GROUP BY payee, number(cost)",
      "SELECT payee AS COST, count(*) GROUP BY payee, number(COST)",
      "SELECT payee AS cost, count(*) ORDER BY number(cost)",
      "SELECT COST AS COST",
    ]) {
      expect(
        costColumnError(normalizeBqlQueryForEngine(query))?.errors[0]?.message,
      ).toContain("Use cost(position)");
    }
  });

  it("names the signed spellings and how to keep lots only", () => {
    const error = costColumnError("SELECT cost")?.errors[0];
    expect(error?.message).toContain("-2 VTI {100.00 USD} reads 200.00 USD");
    expect(error?.message).toContain("number * cost_number");
    // The served error carries the message alone, so it says how to keep lots.
    expect(error?.message).toContain("add WHERE cost_number IS NOT NULL");
  });
});
