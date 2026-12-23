import { STOCK_COST_LABEL, withStockCostLabel } from "../cost-label-column";

/**
 * w31-routine/209: stock reads `''` for a posting held without a cost, the engine
 * NULL. The rewrite's answers are pinned against stock beanquery by the BQL
 * oracle (`scripts/bql-oracle/`, `source: w31-routine/209`); these pin its text.
 */
const E = STOCK_COST_LABEL;

describe("withStockCostLabel", () => {
  it.each([
    [
      "SELECT cost_label, count(*) AS n GROUP BY cost_label ORDER BY cost_label",
      `SELECT ${E} AS cost_label, count(*) AS n GROUP BY cost_label ORDER BY cost_label`,
    ],
    [
      "SELECT count(*) AS n WHERE cost_label = ''",
      `SELECT count(*) AS n WHERE ${E} = ''`,
    ],
    [
      "SELECT account, units(sum(position)) AS u WHERE cost_label IS NULL GROUP BY account",
      `SELECT account, units(sum(position)) AS u WHERE ${E} IS NULL GROUP BY account`,
    ],
    [
      "SELECT DISTINCT cost_label ORDER BY cost_label",
      `SELECT DISTINCT ${E} AS cost_label ORDER BY cost_label`,
    ],
    [
      "SELECT date, cost_label FROM postings WHERE cost_label != 'x'",
      `SELECT date, ${E} AS cost_label FROM postings WHERE ${E} != 'x'`,
    ],
    [
      "SELECT date, cost_label FROM #postings",
      `SELECT date, ${E} AS cost_label FROM #postings`,
    ],
    // An aliased or nested reference keeps the user's name for the column.
    [
      "SELECT upper(cost_label) AS u, cost_label AS l",
      `SELECT upper(${E}) AS u, ${E} AS l`,
    ],
    // No alias named cost_label: GROUP BY, ORDER BY and HAVING read the column.
    [
      "SELECT account, count(*) AS n GROUP BY account, cost_label ORDER BY cost_label",
      `SELECT account, count(*) AS n GROUP BY account, ${E} ORDER BY ${E}`,
    ],
    [
      "SELECT account, count(*) AS n GROUP BY account HAVING first(cost_label) = ''",
      `SELECT account, count(*) AS n GROUP BY account HAVING first(${E}) = ''`,
    ],
    // A FROM that filters postings keeps postings as the rows, and reads the
    // column as WHERE does (w6/023).
    [
      "SELECT cost_label FROM narration WHERE cost_label = ''",
      `SELECT ${E} AS cost_label FROM narration WHERE ${E} = ''`,
    ],
    [
      "SELECT cost_label FROM year = 2026",
      `SELECT ${E} AS cost_label FROM year = 2026`,
    ],
    [
      "SELECT cost_label FROM OPEN ON 2026-01-01",
      `SELECT ${E} AS cost_label FROM OPEN ON 2026-01-01`,
    ],
    [
      "SELECT cost_label FROM has_account('Assets:Broker')",
      `SELECT ${E} AS cost_label FROM has_account('Assets:Broker')`,
    ],
    [
      "SELECT count(*) FROM cost_label = '' WHERE cost_label IS NULL",
      `SELECT count(*) FROM ${E} = '' WHERE ${E} IS NULL`,
    ],
    ["SELECT count(*) FROM cost_label", `SELECT count(*) FROM ${E}`],
    [
      "BALANCES AT cost FROM cost_label IS NULL AND year = 2026",
      `BALANCES AT cost FROM ${E} IS NULL AND year = 2026`,
    ],
    [
      "journal 'Assets' from narration = 'cost_label' OR cost_label = ''",
      `journal 'Assets' from narration = 'cost_label' OR ${E} = ''`,
    ],
    // Parenthesized, negated, and literal-first postings FROM filters (w31-routine/513).
    [
      "SELECT cost_label FROM (year = 2026)",
      `SELECT ${E} AS cost_label FROM (year = 2026)`,
    ],
    [
      "SELECT count(*) FROM (year = 2026) WHERE cost_label = ''",
      `SELECT count(*) FROM (year = 2026) WHERE ${E} = ''`,
    ],
    [
      "SELECT count(*) FROM ((year = 2026)) WHERE cost_label = ''",
      `SELECT count(*) FROM ((year = 2026)) WHERE ${E} = ''`,
    ],
    [
      "SELECT count(*) FROM (payee >= 'A' AND payee <= 'Z') WHERE cost_label = ''",
      `SELECT count(*) FROM (payee >= 'A' AND payee <= 'Z') WHERE ${E} = ''`,
    ],
    [
      "SELECT count(*) FROM NOT flag = '!' WHERE cost_label = ''",
      `SELECT count(*) FROM NOT flag = '!' WHERE ${E} = ''`,
    ],
    [
      "SELECT count(*) FROM NOT (payee >= 'A' AND payee <= 'Z') WHERE cost_label = ''",
      `SELECT count(*) FROM NOT (payee >= 'A' AND payee <= 'Z') WHERE ${E} = ''`,
    ],
    [
      "SELECT count(*) FROM 'Assets:Cash' IN accounts WHERE cost_label = ''",
      `SELECT count(*) FROM 'Assets:Cash' IN accounts WHERE ${E} = ''`,
    ],
    [
      "SELECT count(*) FROM 2026 = year WHERE cost_label = ''",
      `SELECT count(*) FROM 2026 = year WHERE ${E} = ''`,
    ],
    [
      "SELECT count(*) FROM TRUE AND year = 2026 WHERE cost_label = ''",
      `SELECT count(*) FROM TRUE AND year = 2026 WHERE ${E} = ''`,
    ],
    // Postings FROM filters starting with dual table/column `accounts` (w31-routine/590).
    [
      "SELECT count(*) FROM accounts AND flag = '*' WHERE cost_label = ''",
      `SELECT count(*) FROM accounts AND flag = '*' WHERE ${E} = ''`,
    ],
    [
      "SELECT count(*) FROM accounts OR year = 2026 WHERE cost_label = ''",
      `SELECT count(*) FROM accounts OR year = 2026 WHERE ${E} = ''`,
    ],
    [
      "SELECT count(*) FROM accounts IS NOT NULL WHERE cost_label = ''",
      `SELECT count(*) FROM accounts IS NOT NULL WHERE ${E} = ''`,
    ],
    [
      "SELECT date, cost_label FROM accounts AND flag = '*' LIMIT 2",
      `SELECT date, ${E} AS cost_label FROM accounts AND flag = '*' LIMIT 2`,
    ],
    [
      "SELECT cost_label FROM (cost_label = '') WHERE cost_label = ''",
      `SELECT ${E} AS cost_label FROM (${E} = '') WHERE ${E} = ''`,
    ],
    // The inner SELECT is rewritten; its outer reads the inner's column.
    [
      "SELECT cost_label, count(*) FROM (SELECT date, cost_label FROM narration) WHERE cost_label IS NULL GROUP BY cost_label",
      `SELECT cost_label, count(*) FROM (SELECT date, ${E} AS cost_label FROM narration) WHERE cost_label IS NULL GROUP BY cost_label`,
    ],
    [
      "SELECT cost_label FROM (SELECT cost_label)",
      `SELECT cost_label FROM (SELECT ${E} AS cost_label)`,
    ],
    [
      "SELECT cost_label FROM ((SELECT cost_label FROM (year = 2026)))",
      `SELECT cost_label FROM ((SELECT ${E} AS cost_label FROM (year = 2026)))`,
    ],
    // Literals, functions and other words that contain the name.
    [
      "SELECT cost_label AS l WHERE narration = 'cost_label' AND my_cost_label = 1",
      `SELECT ${E} AS l WHERE narration = 'cost_label' AND my_cost_label = 1`,
    ],
  ])("rewrites %p", (query, expected) => {
    expect(withStockCostLabel(query)).toBe(expected);
  });

  it.each([
    // Not the column at all.
    "SELECT account, count(*) GROUP BY account",
    "SELECT 'cost_label' AS s",
    'SELECT "cost_label" AS s',
    "SELECT cost_label_x, x_cost_label",
    "SELECT cost_label(account)",
    // Another table: not a column there; the engine's error stays.
    "SELECT cost_label FROM #entries",
    "SELECT cost_label FROM entries",
    "SELECT cost_label FROM accounts",
    "SELECT cost_label FROM accounts WHERE account ~ 'Assets'",
    "SELECT cost_label FROM #accounts",
    "SELECT cost_label FROM prices",
    // An unknown FROM name or shape: unproven, left alone.
    "SELECT cost_label FROM nosuchtable",
    "SELECT cost_label FROM ()",
    "SELECT cost_label FROM (SELECT date FROM postings)",
    "SELECT cost_label FROM ((SELECT date FROM postings))",
    // Qualified, an alias declaration, PIVOT BY, a string in a FROM filter.
    "SELECT p.cost_label FROM postings p",
    "SELECT payee AS cost_label",
    "BALANCES FROM narration = 'cost_label'",
    "JOURNAL 'cost_label'",
    // Not a SELECT.
    "JOURNAL 'Assets:Broker'",
    "PRINT FROM cost_label",
    // Unterminated literal: the engine reports it.
    "SELECT cost_label WHERE narration = 'x",
  ])("leaves %p as written", (query) => {
    expect(withStockCostLabel(query)).toBe(query);
  });

  it("leaves GROUP BY, ORDER BY and HAVING alias lookups to a user's cost_label alias, while rewriting compound expressions and HAVING calls", () => {
    expect(
      withStockCostLabel(
        "SELECT payee AS cost_label, count(*) WHERE cost_label IS NULL GROUP BY cost_label HAVING cost_label = 'Alice' AND max(cost_label) = '' ORDER BY cost_label, (cost_label) DESC, upper(cost_label)",
      ),
    ).toBe(
      `SELECT payee AS cost_label, count(*) WHERE ${E} IS NULL GROUP BY cost_label HAVING cost_label = 'Alice' AND max(${E}) = '' ORDER BY cost_label, (cost_label) DESC, upper(${E})`,
    );
  });

  // w31-routine/495: in rustledger, compound GROUP BY / ORDER BY expressions
  // and function arguments inside HAVING resolve `cost_label` to the raw
  // postings column even when `cost_label` is selected bare (or aliased),
  // while standalone bare GROUP BY keys, standalone (possibly parenthesized)
  // ORDER BY keys, and non-call HAVING references read the SELECT alias.
  it.each([
    [
      "SELECT cost_label, count(*) FROM postings GROUP BY cost_label HAVING max(cost_label) = ''",
      `SELECT ${E} AS cost_label, count(*) FROM postings GROUP BY cost_label HAVING max(${E}) = ''`,
    ],
    [
      "SELECT cost_label, count(*) FROM postings GROUP BY cost_label HAVING first(cost_label) = ''",
      `SELECT ${E} AS cost_label, count(*) FROM postings GROUP BY cost_label HAVING first(${E}) = ''`,
    ],
    [
      "SELECT cost_label, count(*) FROM postings GROUP BY cost_label HAVING max(upper(cost_label)) = ''",
      `SELECT ${E} AS cost_label, count(*) FROM postings GROUP BY cost_label HAVING max(upper(${E})) = ''`,
    ],
    [
      "SELECT cost_label, count(*) FROM postings GROUP BY cost_label HAVING first((cost_label)) = ''",
      `SELECT ${E} AS cost_label, count(*) FROM postings GROUP BY cost_label HAVING first((${E})) = ''`,
    ],
    [
      "SELECT cost_label, count(*) FROM postings GROUP BY cost_label HAVING cost_label = max(cost_label)",
      `SELECT ${E} AS cost_label, count(*) FROM postings GROUP BY cost_label HAVING cost_label = max(${E})`,
    ],
    [
      "SELECT cost_label, count(*) FROM postings GROUP BY cost_label HAVING (max(cost_label) = '') AND NOT (cost_label = '')",
      `SELECT ${E} AS cost_label, count(*) FROM postings GROUP BY cost_label HAVING (max(${E}) = '') AND NOT (cost_label = '')`,
    ],
    [
      "SELECT cost_label, count(*) FROM postings GROUP BY cost_label HAVING cost_label = ''",
      `SELECT ${E} AS cost_label, count(*) FROM postings GROUP BY cost_label HAVING cost_label = ''`,
    ],
    [
      "SELECT payee, account, cost_label FROM postings ORDER BY upper(cost_label), payee, account",
      `SELECT payee, account, ${E} AS cost_label FROM postings ORDER BY upper(${E}), payee, account`,
    ],
    [
      "SELECT payee, account, cost_label FROM postings ORDER BY coalesce(cost_label, 'z') DESC, payee",
      `SELECT payee, account, ${E} AS cost_label FROM postings ORDER BY coalesce(${E}, 'z') DESC, payee`,
    ],
    [
      "SELECT payee, account, cost_label FROM postings ORDER BY cost_label = '', (cost_label) = '', cost_label IS NULL",
      `SELECT payee, account, ${E} AS cost_label FROM postings ORDER BY ${E} = '', (${E}) = '', ${E} IS NULL`,
    ],
    [
      "SELECT payee, account, cost_label FROM postings ORDER BY cost_label ASC, upper(cost_label) DESC, (cost_label) DESC, ((cost_label)) ASC LIMIT 5",
      `SELECT payee, account, ${E} AS cost_label FROM postings ORDER BY cost_label ASC, upper(${E}) DESC, (cost_label) DESC, ((cost_label)) ASC LIMIT 5`,
    ],
    [
      "SELECT payee, account, cost_label FROM postings ORDER BY upper(cost_label) DESC, cost_label ASC",
      `SELECT payee, account, ${E} AS cost_label FROM postings ORDER BY upper(${E}) DESC, cost_label ASC`,
    ],
    [
      "SELECT cost_label, max(cost_label) FROM postings GROUP BY cost_label ORDER BY max(cost_label)",
      `SELECT ${E} AS cost_label, max(${E}) FROM postings GROUP BY cost_label ORDER BY max(${E})`,
    ],
    [
      "SELECT DISTINCT cost_label FROM postings ORDER BY upper(cost_label)",
      `SELECT DISTINCT ${E} AS cost_label FROM postings ORDER BY upper(${E})`,
    ],
    [
      "SELECT upper(cost_label) AS cost_label, count(*) FROM postings GROUP BY upper(cost_label)",
      `SELECT upper(${E}) AS cost_label, count(*) FROM postings GROUP BY upper(${E})`,
    ],
    [
      "SELECT cost_label, count(*) FROM postings GROUP BY cost_label, upper(cost_label)",
      `SELECT ${E} AS cost_label, count(*) FROM postings GROUP BY cost_label, upper(${E})`,
    ],
    [
      "SELECT cost_label, count(*) FROM postings GROUP BY (cost_label)",
      `SELECT ${E} AS cost_label, count(*) FROM postings GROUP BY (${E})`,
    ],
    [
      "SELECT cost_label FROM (SELECT cost_label FROM postings ORDER BY (cost_label))",
      `SELECT cost_label FROM (SELECT ${E} AS cost_label FROM postings ORDER BY (cost_label))`,
    ],
    ["SELECT cost_label )))", `SELECT ${E} AS cost_label )))`],
  ])("rewrites compound clause expressions for %p", (query, expected) => {
    expect(withStockCostLabel(query)).toBe(expected);
  });

  it("leaves PIVOT BY naming the SELECT column", () => {
    expect(
      withStockCostLabel(
        "SELECT account, cost_label, count(*) GROUP BY account, cost_label PIVOT BY account, cost_label",
      ),
    ).toBe(
      `SELECT account, ${E} AS cost_label, count(*) GROUP BY account, cost_label PIVOT BY account, cost_label`,
    );
  });

  it("reads clause keywords in any case and keeps a terminator", () => {
    expect(
      withStockCostLabel("select cost_label where cost_label is null;"),
    ).toBe(`select ${E} AS cost_label where ${E} is null;`);
  });

  it("rewrites inside a window's parentheses", () => {
    expect(
      withStockCostLabel(
        "SELECT account, row_number() OVER (PARTITION BY cost_label ORDER BY date) AS r",
      ),
    ).toBe(
      `SELECT account, row_number() OVER (PARTITION BY ${E} ORDER BY date) AS r`,
    );
  });

  // w31-routine/546: clause-keyword aliases (`AS from`, `AS "from"`, `AS select`,
  // `AS pivot`, `AS limit`, `AS where`, `AS having`, `AS group`, `AS order`, `AS as`)
  // and alias references inside clauses must not open a new scope or flip clause/rows.
  describe("clause-keyword aliases and references (w31-routine/546)", () => {
    it.each([
      "from",
      '"from"',
      "select",
      '"select"',
      "pivot",
      '"pivot"',
      "limit",
      '"limit"',
      "where",
      '"where"',
      "having",
      '"having"',
      "group",
      '"group"',
      "order",
      '"order"',
      "as",
      '"as"',
    ])("rewrites cost_label before and after AS %s", (alias) => {
      expect(
        withStockCostLabel(`SELECT account AS ${alias}, cost_label LIMIT 1`),
      ).toBe(`SELECT account AS ${alias}, ${E} AS cost_label LIMIT 1`);
      expect(
        withStockCostLabel(`SELECT cost_label, account AS ${alias} LIMIT 1`),
      ).toBe(`SELECT ${E} AS cost_label, account AS ${alias} LIMIT 1`);
      expect(withStockCostLabel(`SELECT cost_label AS ${alias} LIMIT 1`)).toBe(
        `SELECT ${E} AS ${alias} LIMIT 1`,
      );
    });

    it.each([
      [
        "SELECT account AS \"from\", cost_label WHERE cost_label = '' LIMIT 1",
        `SELECT account AS "from", ${E} AS cost_label WHERE ${E} = '' LIMIT 1`,
      ],
      [
        "SELECT account AS from, cost_label FROM postings WHERE cost_label = ''",
        `SELECT account AS from, ${E} AS cost_label FROM postings WHERE ${E} = ''`,
      ],
      [
        "SELECT account AS from, cost_label FROM (year = 2026) WHERE cost_label = ''",
        `SELECT account AS from, ${E} AS cost_label FROM (year = 2026) WHERE ${E} = ''`,
      ],
      [
        "SELECT cost_label FROM (SELECT account AS select, cost_label)",
        `SELECT cost_label FROM (SELECT account AS select, ${E} AS cost_label)`,
      ],
      [
        "SELECT cost_label, account AS from FROM (SELECT account AS from, cost_label FROM postings)",
        `SELECT cost_label, account AS from FROM (SELECT account AS from, ${E} AS cost_label FROM postings)`,
      ],
      [
        "SELECT account AS from, cost_label, count(*) GROUP BY from, cost_label ORDER BY from, cost_label LIMIT 5",
        `SELECT account AS from, ${E} AS cost_label, count(*) GROUP BY from, cost_label ORDER BY from, cost_label LIMIT 5`,
      ],
      [
        "SELECT account AS having, cost_label, count(*) GROUP BY having, cost_label HAVING having = 'Assets:Cash' AND max(cost_label) = '' AND cost_label = ''",
        `SELECT account AS having, ${E} AS cost_label, count(*) GROUP BY having, cost_label HAVING having = 'Assets:Cash' AND max(${E}) = '' AND cost_label = ''`,
      ],
      [
        "SELECT account AS pivot, cost_label, count(*) GROUP BY pivot, cost_label PIVOT BY pivot, cost_label",
        `SELECT account AS pivot, ${E} AS cost_label, count(*) GROUP BY pivot, cost_label PIVOT BY pivot, cost_label`,
      ],
      [
        "SELECT account AS from, cost_label ORDER BY from, (cost_label) DESC, upper(cost_label) LIMIT 5",
        `SELECT account AS from, ${E} AS cost_label ORDER BY from, (cost_label) DESC, upper(${E}) LIMIT 5`,
      ],
      [
        "SELECT payee AS \"cost_label\", count(*) GROUP BY cost_label HAVING cost_label = 'Alice' AND max(cost_label) = ''",
        `SELECT payee AS "cost_label", count(*) GROUP BY cost_label HAVING cost_label = 'Alice' AND max(${E}) = ''`,
      ],
      [
        "SELECT p.from, cost_label FROM postings p",
        `SELECT p.from, ${E} AS cost_label FROM postings p`,
      ],
    ])("rewrites %p", (query, expected) => {
      expect(withStockCostLabel(query)).toBe(expected);
    });

    it.each([
      "SELECT cost_label, account AS select FROM #entries",
      "SELECT account AS from, cost_label FROM #entries",
      'SELECT account AS "from", cost_label FROM entries',
    ])("still leaves non-postings query %p untouched", (query) => {
      expect(withStockCostLabel(query)).toBe(query);
    });
  });
});
