import type { QueryResult } from "@rustledger/wasm";
import {
  exactNumberKey,
  withStockGroupKeys,
  withStockOrderKeys,
} from "../stock-group-keys";

/**
 * w31-routine/235: the engine keys a group by a number's written places and a
 * position by its units alone. The rewrite's answers are pinned against stock
 * beanquery by the BQL oracle (`scripts/bql-oracle/`, `source: w31-routine/235`) and
 * the raw engine by `verify:rustledger`; these pin its text.
 */
const N = exactNumberKey("number");
const COST = exactNumberKey("cost_number");
const POSITION = `${N}, currency, ${COST}, cost_currency, cost_date, cost_label`;

describe("exactNumberKey", () => {
  it("splits a number into its whole part and two integers of places", () => {
    expect(exactNumberKey("number")).toBe(
      "round((number), 0) + (int(((number) - round((number), 0)) * 1000000000000000000) + int((((number) - round((number), 0)) * 1000000000000000000 - int(((number) - round((number), 0)) * 1000000000000000000)) * 10000000000) / 10000000000) / 1000000000000000000",
    );
  });
});

const POSITION_ORDER_KEYS = [
  ...["USD", "EUR", "JPY", "CAD", "GBP", "AUD", "NZD", "CHF"].map(
    (currency) => `currency != '${currency}'`,
  ),
  "length(currency)",
  "coalesce(cost_number, 0)",
  "coalesce(cost_currency, '')",
  "number(units(position))",
];
const POSITION_ORDER_HIDDEN = POSITION_ORDER_KEYS.join(", ");
const ordinals = (start: number, count: number, direction = "") =>
  Array.from({ length: count }, (_, i) => `${start + i}${direction}`).join(
    ", ",
  );

describe("withStockGroupKeys", () => {
  it.each([
    // A bare `number` keeps a call named after its column, for PIVOT BY.
    [
      "SELECT number, count(*) AS n, sum(number) AS total GROUP BY number",
      `SELECT number, count(*) AS n, sum(number) AS total GROUP BY number(${N})`,
    ],
    [
      "SELECT payee, number, count(*) AS n GROUP BY payee, number PIVOT BY payee, number",
      `SELECT payee, number, count(*) AS n GROUP BY payee, number(${N}) PIVOT BY payee, number`,
    ],
    // Ordinals and aliases resolve to the item they name.
    [
      "SELECT number, count(*) GROUP BY 1 HAVING count(*) > 1",
      `SELECT number, count(*) GROUP BY number(${N}) HAVING count(*) > 1`,
    ],
    [
      "SELECT abs(number) AS a, count(*) GROUP BY a ORDER BY a",
      `SELECT abs(number) AS a, count(*) GROUP BY ${exactNumberKey("abs(number)")} ORDER BY a`,
    ],
    [
      "SELECT number * 2 AS d, count(*) WHERE account ~ 'Coffee' GROUP BY d",
      `SELECT number * 2 AS d, count(*) WHERE account ~ 'Coffee' GROUP BY ${exactNumberKey("number * 2")}`,
    ],
    [
      "SELECT cost_number, sum(number) GROUP BY cost_number ORDER BY cost_number",
      `SELECT cost_number, sum(number) GROUP BY ${COST} ORDER BY cost_number`,
    ],
    // Amounts by their number and currency; positions by units and cost.
    [
      "SELECT units(position) AS u, count(*) GROUP BY u",
      `SELECT units(position) AS u, count(*) GROUP BY ${exactNumberKey("number(units(position))")}, currency(units(position))`,
    ],
    [
      "SELECT weight, count(*) FROM postings GROUP BY weight",
      `SELECT weight, count(*) FROM postings GROUP BY ${exactNumberKey("number(weight)")}, currency(weight)`,
    ],
    [
      "SELECT account, position, count(*) GROUP BY account, position ORDER BY account",
      `SELECT account, position, count(*) GROUP BY account, ${POSITION} ORDER BY account`,
    ],
    [
      "SELECT position, count(*) FROM year = 2026 GROUP BY 1",
      `SELECT position, count(*) FROM year = 2026 GROUP BY ${POSITION}`,
    ],
    // Parenthesized, negated, and literal-first postings FROM filters (w31-routine/513).
    [
      "SELECT position, count(*) FROM (year = 2026) GROUP BY position",
      `SELECT position, count(*) FROM (year = 2026) GROUP BY ${POSITION}`,
    ],
    [
      "SELECT position, count(*) FROM ((year = 2026)) GROUP BY position",
      `SELECT position, count(*) FROM ((year = 2026)) GROUP BY ${POSITION}`,
    ],
    [
      "SELECT position, count(*) FROM (payee >= 'A' AND payee <= 'Z') GROUP BY position",
      `SELECT position, count(*) FROM (payee >= 'A' AND payee <= 'Z') GROUP BY ${POSITION}`,
    ],
    [
      "SELECT position, count(*) FROM NOT flag = '!' GROUP BY position",
      `SELECT position, count(*) FROM NOT flag = '!' GROUP BY ${POSITION}`,
    ],
    [
      "SELECT position, count(*) FROM NOT (payee >= 'A' AND payee <= 'Z') GROUP BY position",
      `SELECT position, count(*) FROM NOT (payee >= 'A' AND payee <= 'Z') GROUP BY ${POSITION}`,
    ],
    [
      "SELECT position, count(*) FROM 'Assets:Cash' IN accounts GROUP BY position",
      `SELECT position, count(*) FROM 'Assets:Cash' IN accounts GROUP BY ${POSITION}`,
    ],
    [
      "SELECT position, count(*) FROM 2026 = year GROUP BY position",
      `SELECT position, count(*) FROM 2026 = year GROUP BY ${POSITION}`,
    ],
    [
      "SELECT DISTINCT number FROM (year = 2026)",
      `SELECT number FROM (year = 2026) GROUP BY number(${N})`,
    ],
    [
      "SELECT DISTINCT number FROM ((year = 2026))",
      `SELECT number FROM ((year = 2026)) GROUP BY number(${N})`,
    ],
    [
      "SELECT DISTINCT number FROM (payee >= 'A' AND payee <= 'Z')",
      `SELECT number FROM (payee >= 'A' AND payee <= 'Z') GROUP BY number(${N})`,
    ],
    [
      "SELECT DISTINCT number FROM NOT flag = '!'",
      `SELECT number FROM NOT flag = '!' GROUP BY number(${N})`,
    ],
    [
      "SELECT DISTINCT number FROM 'Assets:Cash' IN accounts",
      `SELECT number FROM 'Assets:Cash' IN accounts GROUP BY number(${N})`,
    ],
    [
      "SELECT DISTINCT number FROM 2026 = year",
      `SELECT number FROM 2026 = year GROUP BY number(${N})`,
    ],
    // Postings FROM filters starting with dual table/column `accounts` (w31-routine/590).
    [
      "SELECT position, count(*) FROM accounts AND flag = '*' GROUP BY position",
      `SELECT position, count(*) FROM accounts AND flag = '*' GROUP BY ${POSITION}`,
    ],
    [
      "SELECT DISTINCT number FROM accounts AND flag = '*'",
      `SELECT number FROM accounts AND flag = '*' GROUP BY number(${N})`,
    ],
    [
      "SELECT DISTINCT number FROM accounts OR year = 2026",
      `SELECT number FROM accounts OR year = 2026 GROUP BY number(${N})`,
    ],
    // DISTINCT runs as a GROUP BY of every item's key.
    [
      "SELECT DISTINCT number WHERE account ~ 'Coffee'",
      `SELECT number WHERE account ~ 'Coffee' GROUP BY number(${N})`,
    ],
    [
      "SELECT DISTINCT payee, number WHERE account ~ 'Coffee' ORDER BY number DESC, 1 LIMIT 5",
      `SELECT payee, number WHERE account ~ 'Coffee' GROUP BY payee, number(${N}) ORDER BY number DESC, 1 LIMIT 5`,
    ],
    [
      "SELECT DISTINCT position LIMIT 3",
      `SELECT position GROUP BY ${POSITION} LIMIT 3`,
    ],
    [
      "SELECT DISTINCT cost_number AS c ORDER BY c",
      `SELECT cost_number AS c GROUP BY ${COST} ORDER BY c`,
    ],
    // DISTINCT ordered by an amount or position projects hidden sort keys
    // and orders by their ordinals (w31-routine/497).
    [
      "SELECT DISTINCT units(position) WHERE account = 'Expenses:Food' ORDER BY units(position) DESC LIMIT 4",
      `SELECT units(position), currency(units(position)), number(units(position)) WHERE account = 'Expenses:Food' GROUP BY ${exactNumberKey("number(units(position))")}, currency(units(position)) ORDER BY 2 DESC, 3 DESC LIMIT 4`,
    ],
    [
      "SELECT DISTINCT weight ORDER BY weight DESC",
      `SELECT weight, currency(weight), number(weight) GROUP BY ${exactNumberKey("number(weight)")}, currency(weight) ORDER BY 2 DESC, 3 DESC`,
    ],
    [
      "SELECT DISTINCT position ORDER BY position DESC",
      `SELECT position, ${POSITION_ORDER_HIDDEN} GROUP BY ${POSITION} ORDER BY ${ordinals(2, 12, " DESC")}`,
    ],
    [
      "SELECT DISTINCT units(position) AS amount, payee WHERE account ~ '^Expenses:' ORDER BY amount DESC, payee ASC",
      `SELECT units(position) AS amount, payee, currency(units(position)), number(units(position)) WHERE account ~ '^Expenses:' GROUP BY ${exactNumberKey("number(units(position))")}, currency(units(position)), payee ORDER BY 3 DESC, 4 DESC, payee ASC`,
    ],
    [
      "SELECT DISTINCT payee, weight ORDER BY 2, 1 DESC",
      `SELECT payee, weight, currency(weight), number(weight) GROUP BY payee, ${exactNumberKey("number(weight)")}, currency(weight) ORDER BY 3, 4, 1 DESC`,
    ],
    [
      "SELECT DISTINCT price WHERE price IS NOT NULL ORDER BY price DESC",
      `SELECT price, currency(price), number(price) WHERE price IS NOT NULL GROUP BY ${exactNumberKey("number(price)")}, currency(price) ORDER BY 2 DESC, 3 DESC`,
    ],
    [
      "SELECT DISTINCT cost(position) FROM postings ORDER BY 1 ASC",
      `SELECT cost(position), currency(cost(position)), number(cost(position)) FROM postings GROUP BY ${exactNumberKey("number(cost(position))")}, currency(cost(position)) ORDER BY 2 ASC, 3 ASC`,
    ],
    // Repeating the same amount key in ORDER BY reuses its hidden columns.
    [
      "SELECT DISTINCT units(position) AS u ORDER BY u DESC, 1 ASC",
      `SELECT units(position) AS u, currency(units(position)), number(units(position)) GROUP BY ${exactNumberKey("number(units(position))")}, currency(units(position)) ORDER BY 2 DESC, 3 DESC, 2 ASC, 3 ASC`,
    ],
    // An alias shadowing an amount column keeps its aliased scalar order.
    [
      "SELECT DISTINCT payee AS weight, units(position) ORDER BY weight DESC, units(position) ASC",
      `SELECT payee AS weight, units(position), currency(units(position)), number(units(position)) GROUP BY payee, ${exactNumberKey("number(units(position))")}, currency(units(position)) ORDER BY weight DESC, 3 ASC, 4 ASC`,
    ],
    // No whitespace between SELECT list and ORDER BY still separates GROUP BY.
    [
      "SELECT DISTINCT units(position)ORDER BY units(position) DESC",
      `SELECT units(position), currency(units(position)), number(units(position)) GROUP BY ${exactNumberKey("number(units(position))")}, currency(units(position)) ORDER BY 2 DESC, 3 DESC`,
    ],
  ])("rewrites %p", (query, expected) => {
    expect(withStockGroupKeys(query).query).toBe(expected);
  });

  it("strips hidden sort-key columns in finish and leaves other results untouched", () => {
    const rewritten = withStockGroupKeys(
      "SELECT DISTINCT units(position) AS u WHERE account = 'Expenses:Food' ORDER BY u DESC",
    );
    const result: QueryResult = {
      columns: ["u", "currency(units(position))", "number(units(position))"],
      rows: [
        [{ number: "10.00", currency: "USD" }, "USD", "10.00"],
        [{ number: "300.00", currency: "EUR" }, "EUR", "300.00"],
      ],
      errors: [],
    };
    expect(rewritten.finish(result)).toEqual({
      columns: ["u"],
      rows: [
        [{ number: "10.00", currency: "USD" }],
        [{ number: "300.00", currency: "EUR" }],
      ],
      errors: [],
    });

    // An error or truncated result without the hidden columns passes through.
    const empty: QueryResult = { columns: [], rows: [], errors: [] };
    expect(rewritten.finish(empty)).toBe(empty);

    // Queries without hidden sort-key columns keep finish as a no-op.
    const noHidden = withStockGroupKeys(
      "SELECT DISTINCT payee, number ORDER BY number DESC",
    );
    const plain: QueryResult = {
      columns: ["payee", "number"],
      rows: [["Cafe", "4.5"]],
      errors: [],
    };
    expect(noHidden.finish(plain)).toBe(plain);
  });

  it("strips all 12 hidden sort-key columns for SELECT DISTINCT position ORDER BY position DESC", () => {
    const rewritten = withStockGroupKeys(
      "SELECT DISTINCT position ORDER BY position DESC",
    );
    const hiddenCols = Array.from({ length: 12 }, (_, i) => `h${i}`);
    const hiddenVals = Array.from({ length: 12 }, (_, i) => i);
    const result: QueryResult = {
      columns: ["position", ...hiddenCols],
      rows: [
        [{ units: { number: "10.00", currency: "EUR" } }, ...hiddenVals],
        [{ units: { number: "300.00", currency: "USD" } }, ...hiddenVals],
      ],
      errors: [],
    };
    expect(rewritten.finish(result)).toEqual({
      columns: ["position"],
      rows: [
        [{ units: { number: "10.00", currency: "EUR" } }],
        [{ units: { number: "300.00", currency: "USD" } }],
      ],
      errors: [],
    });
  });

  it.each([
    // Keys that group as stock does already.
    "SELECT payee, count(*) GROUP BY payee",
    "SELECT account, year(date) AS y, count(*) GROUP BY account, y",
    "SELECT tags, count(*) GROUP BY tags",
    "SELECT date, count(*) GROUP BY 1",
    "SELECT DISTINCT account ORDER BY account",
    // An alias shadows the column it is named after.
    "SELECT payee AS number, count(*) GROUP BY number",
    // An aggregate, an ordinal out of range, or a type not read.
    "SELECT number, count(*) AS n GROUP BY 2",
    "SELECT number, count(*) GROUP BY 3",
    "SELECT meta('x') AS m, count(*) GROUP BY m",
    "SELECT units(balance) AS u, count(*) GROUP BY u",
    // No grouping; DISTINCT over an aggregate, an unread item, HAVING, an
    // ORDER BY that names no item, or a wildcard.
    "SELECT number, payee WHERE number > 1",
    "SELECT DISTINCT number, count(*)",
    "SELECT DISTINCT number, balance",
    "SELECT DISTINCT number, meta('x')",
    "SELECT DISTINCT number ORDER BY date",
    "SELECT DISTINCT *",
    // Another table, a subquery, or more than one SELECT.
    "SELECT number, count(*) FROM #prices GROUP BY number",
    "SELECT amount, count(*) FROM prices GROUP BY amount",
    "SELECT n, count(*) FROM (SELECT number AS n FROM postings) GROUP BY n",
    "SELECT n, count(*) FROM ((SELECT number AS n FROM postings)) GROUP BY n",
    "SELECT number, count(*) FROM () GROUP BY number",
    "SELECT number, count(*) WHERE account IN (SELECT account FROM accounts) GROUP BY number",
    // Not a SELECT, a literal that narrates one, or an unterminated literal.
    "BALANCES",
    "SELECT narration WHERE narration = 'GROUP BY number'",
    "SELECT number, count(*) WHERE payee = 'x GROUP BY number",
    "SELECT number, count(*) GROUP BY number;",
  ])("leaves %p as written", (query) => {
    expect(withStockGroupKeys(query).query).toBe(query);
  });
});

/**
 * w31-routine/353: the engine orders an amount and a position by the number alone.
 * The rewrite's answers are pinned against stock beanquery by the BQL oracle
 * (`source: w31-routine/353`) and the raw engine by `verify:rustledger`.
 */
const ranked = (direction: string) =>
  POSITION_ORDER_KEYS.map((key) => `${key}${direction}`).join(", ");

describe("withStockOrderKeys", () => {
  it.each([
    // The repro, by alias, in both directions and with a LIMIT.
    [
      "SELECT date, payee, units(position) AS amount WHERE account = 'Expenses:Qa:Travel' ORDER BY amount DESC",
      "SELECT date, payee, units(position) AS amount WHERE account = 'Expenses:Qa:Travel' ORDER BY currency(units(position)) DESC, number(units(position)) DESC",
    ],
    [
      "SELECT date, units(position) AS amount ORDER BY amount asc LIMIT 1",
      "SELECT date, units(position) AS amount ORDER BY currency(units(position)) asc, number(units(position)) asc LIMIT 1",
    ],
    // An ordinal, the expression itself, and every amount column.
    [
      "SELECT date, payee, weight ORDER BY 3",
      "SELECT date, payee, weight ORDER BY currency(weight), number(weight)",
    ],
    [
      "SELECT date, account ORDER BY cost(position) DESC, date",
      "SELECT date, account ORDER BY currency(cost(position)) DESC, number(cost(position)) DESC, date",
    ],
    [
      "select date, price from postings where price is not null order by price",
      "select date, price from postings where price is not null order by currency(price), number(price)",
    ],
    [
      "SELECT account, units(position) FROM #postings ORDER BY account, units(position) DESC",
      "SELECT account, units(position) FROM #postings ORDER BY account, currency(units(position)) DESC, number(units(position)) DESC",
    ],
    // A position by stock's sort key, each part in the key's direction.
    [
      "SELECT date, position ORDER BY position",
      `SELECT date, position ORDER BY ${ranked("")}`,
    ],
    [
      "SELECT date, position FROM year = 2026 ORDER BY 2 DESC LIMIT 3",
      `SELECT date, position FROM year = 2026 ORDER BY ${ranked(" DESC")} LIMIT 3`,
    ],
    // Parenthesized, negated, and literal-first postings FROM filters (w31-routine/513).
    [
      "SELECT units(position) FROM (year >= 2013) ORDER BY 1 DESC LIMIT 3",
      "SELECT units(position) FROM (year >= 2013) ORDER BY currency(units(position)) DESC, number(units(position)) DESC LIMIT 3",
    ],
    [
      "SELECT units(position) FROM ((year >= 2013)) ORDER BY 1 DESC LIMIT 3",
      "SELECT units(position) FROM ((year >= 2013)) ORDER BY currency(units(position)) DESC, number(units(position)) DESC LIMIT 3",
    ],
    [
      "SELECT units(position) FROM (payee >= 'A' AND payee <= 'Z') ORDER BY 1 DESC LIMIT 3",
      "SELECT units(position) FROM (payee >= 'A' AND payee <= 'Z') ORDER BY currency(units(position)) DESC, number(units(position)) DESC LIMIT 3",
    ],
    [
      "SELECT units(position) FROM NOT flag = '!' ORDER BY 1 DESC LIMIT 3",
      "SELECT units(position) FROM NOT flag = '!' ORDER BY currency(units(position)) DESC, number(units(position)) DESC LIMIT 3",
    ],
    [
      "SELECT units(position) FROM NOT (payee >= 'A' AND payee <= 'Z') ORDER BY 1 DESC LIMIT 3",
      "SELECT units(position) FROM NOT (payee >= 'A' AND payee <= 'Z') ORDER BY currency(units(position)) DESC, number(units(position)) DESC LIMIT 3",
    ],
    [
      "SELECT units(position) FROM 'Assets:Cash' IN accounts ORDER BY 1 DESC LIMIT 3",
      "SELECT units(position) FROM 'Assets:Cash' IN accounts ORDER BY currency(units(position)) DESC, number(units(position)) DESC LIMIT 3",
    ],
    [
      "SELECT units(position) FROM 2026 = year ORDER BY 1 DESC LIMIT 3",
      "SELECT units(position) FROM 2026 = year ORDER BY currency(units(position)) DESC, number(units(position)) DESC LIMIT 3",
    ],
    // Postings FROM filters starting with dual table/column `accounts` (w31-routine/590).
    [
      "SELECT units(position) FROM accounts AND flag = '*' ORDER BY 1 DESC LIMIT 3",
      "SELECT units(position) FROM accounts AND flag = '*' ORDER BY currency(units(position)) DESC, number(units(position)) DESC LIMIT 3",
    ],
    [
      "SELECT units(position) FROM accounts OR year = 2026 ORDER BY 1 DESC LIMIT 3",
      "SELECT units(position) FROM accounts OR year = 2026 ORDER BY currency(units(position)) DESC, number(units(position)) DESC LIMIT 3",
    ],
    // DISTINCT the GROUP BY rewrite leaves alone orders as stock.
    [
      "SELECT DISTINCT payee, weight ORDER BY units(position)",
      "SELECT DISTINCT payee, weight ORDER BY currency(units(position)), number(units(position))",
    ],
  ])("rewrites %p", (query, expected) => {
    expect(withStockOrderKeys(query)).toBe(expected);
  });

  it.each([
    // Keys that order as stock does already.
    "SELECT date, number ORDER BY number DESC",
    "SELECT date, account ORDER BY account, date",
    "SELECT date, payee ORDER BY 2",
    // An alias that shadows an amount column, or an ordinal out of range.
    "SELECT payee AS weight, date ORDER BY weight",
    "SELECT date, weight ORDER BY 3",
    // An inventory, which no key list over one row spells.
    "SELECT date, balance ORDER BY balance",
    "SELECT date, units(balance) AS u ORDER BY u",
    // A grouped query orders by its SELECT items only.
    "SELECT weight, count(*) GROUP BY weight ORDER BY weight",
    "SELECT account, sum(position) GROUP BY account ORDER BY sum(position)",
    "SELECT first(weight) ORDER BY first(weight)",
    "SELECT payee, weight GROUP BY payee, weight HAVING count(*) > 1 ORDER BY weight",
    // Another table, a subquery, or more than one SELECT.
    "SELECT date, amount FROM #prices ORDER BY amount",
    "SELECT date, weight FROM accounts ORDER BY weight",
    "SELECT date, weight FROM accounts WHERE account ~ 'Assets' ORDER BY weight",
    "SELECT date, weight FROM #accounts ORDER BY weight",
    "SELECT * FROM (SELECT weight AS w FROM postings) ORDER BY w",
    "SELECT * FROM ((SELECT weight AS w FROM postings)) ORDER BY w",
    "SELECT date, weight FROM () ORDER BY weight",
    "SELECT date, weight WHERE account IN (SELECT account FROM accounts) ORDER BY weight",
    // No ORDER BY, a literal that narrates one, or an unterminated literal.
    "SELECT date, weight",
    "SELECT narration WHERE narration = 'ORDER BY weight'",
    "SELECT date WHERE payee = 'x ORDER BY weight",
    "SELECT date, weight ORDER BY weight;",
  ])("leaves %p as written", (query) => {
    expect(withStockOrderKeys(query)).toBe(query);
  });

  it("keeps hidden sort keys projected by withStockGroupKeys for a rewritten DISTINCT untouched", () => {
    const grouped = withStockGroupKeys(
      "SELECT DISTINCT payee, weight ORDER BY weight",
    );
    expect(grouped.query).toContain("GROUP BY");
    expect(grouped.query).toContain(", currency(weight), number(weight)");
    expect(grouped.query).toContain("ORDER BY 3, 4");
    expect(withStockOrderKeys(grouped.query)).toBe(grouped.query);
  });
});

// w31-routine/546: clause-keyword aliases (`AS from`, `AS "from"`, `AS select`,
// `AS where`, `AS having`, `AS limit`, `AS pivot`, `AS group`, `AS order`, `AS as`)
// and alias references in GROUP BY / HAVING / ORDER BY must not trip parseSelect.
describe("clause-keyword aliases and references (w31-routine/546)", () => {
  const KEYWORDS = [
    "from",
    "select",
    "where",
    "having",
    "limit",
    "pivot",
    "group",
    "order",
    "as",
  ] as const;

  it.each(KEYWORDS)(
    'rewrites withStockOrderKeys past AS %s and AS "%s"',
    (kw) => {
      for (const alias of [kw, `"${kw}"`]) {
        expect(
          withStockOrderKeys(
            `SELECT account AS ${alias}, units(position) ORDER BY units(position) DESC LIMIT 3`,
          ),
        ).toBe(
          `SELECT account AS ${alias}, units(position) ORDER BY currency(units(position)) DESC, number(units(position)) DESC LIMIT 3`,
        );
        expect(
          withStockOrderKeys(
            `SELECT units(position) AS ${alias} ORDER BY ${kw} DESC LIMIT 3`,
          ),
        ).toBe(
          `SELECT units(position) AS ${alias} ORDER BY currency(units(position)) DESC, number(units(position)) DESC LIMIT 3`,
        );
        expect(
          withStockOrderKeys(
            `SELECT account AS ${alias}, units(position) ORDER BY ${kw} ASC, units(position) DESC LIMIT 3`,
          ),
        ).toBe(
          `SELECT account AS ${alias}, units(position) ORDER BY ${kw} ASC, currency(units(position)) DESC, number(units(position)) DESC LIMIT 3`,
        );
      }
    },
  );

  it.each(KEYWORDS)(
    'rewrites withStockGroupKeys GROUP BY past AS %s and AS "%s"',
    (kw) => {
      for (const alias of [kw, `"${kw}"`]) {
        expect(
          withStockGroupKeys(
            `SELECT account AS ${alias}, number, count(*) GROUP BY ${kw}, number`,
          ).query,
        ).toBe(
          `SELECT account AS ${alias}, number, count(*) GROUP BY ${kw}, number(${N})`,
        );
        expect(
          withStockGroupKeys(
            `SELECT number AS ${alias}, count(*) GROUP BY ${kw}`,
          ).query,
        ).toBe(`SELECT number AS ${alias}, count(*) GROUP BY number(${N})`);
      }
    },
  );

  it.each(KEYWORDS)(
    'rewrites withStockGroupKeys DISTINCT past AS %s and AS "%s"',
    (kw) => {
      for (const alias of [kw, `"${kw}"`]) {
        expect(
          withStockGroupKeys(
            `SELECT DISTINCT account AS ${alias}, number LIMIT 3`,
          ).query,
        ).toBe(
          `SELECT account AS ${alias}, number GROUP BY account, number(${N}) LIMIT 3`,
        );

        const ordered = withStockGroupKeys(
          `SELECT DISTINCT account AS ${alias}, units(position) ORDER BY units(position) DESC LIMIT 3`,
        );
        expect(ordered.query).toBe(
          `SELECT account AS ${alias}, units(position), currency(units(position)), number(units(position)) GROUP BY account, ${exactNumberKey("number(units(position))")}, currency(units(position)) ORDER BY 3 DESC, 4 DESC LIMIT 3`,
        );

        const byAlias = withStockGroupKeys(
          `SELECT DISTINCT units(position) AS ${alias} ORDER BY ${kw} DESC LIMIT 3`,
        );
        expect(byAlias.query).toBe(
          `SELECT units(position) AS ${alias}, currency(units(position)), number(units(position)) GROUP BY ${exactNumberKey("number(units(position))")}, currency(units(position)) ORDER BY 2 DESC, 3 DESC LIMIT 3`,
        );
        const stripped = byAlias.finish({
          columns: [kw, "currency(units(position))", "number(units(position))"],
          rows: [[{ number: "10", currency: "VTI" }, "VTI", "10"]],
          errors: [],
        });
        expect(stripped.columns).toEqual([kw]);
        expect(stripped.rows).toEqual([[{ number: "10", currency: "VTI" }]]);
      }
    },
  );

  it("handles clause-keyword aliases alongside real FROM, WHERE, HAVING, and LIMIT clauses", () => {
    expect(
      withStockOrderKeys(
        "SELECT account AS from, units(position) FROM postings WHERE account != '' ORDER BY from, units(position) DESC LIMIT 3",
      ),
    ).toBe(
      "SELECT account AS from, units(position) FROM postings WHERE account != '' ORDER BY from, currency(units(position)) DESC, number(units(position)) DESC LIMIT 3",
    );
    expect(
      withStockGroupKeys(
        "SELECT account AS having, number, count(*) FROM postings WHERE account != '' GROUP BY having, number HAVING having = 'Assets:Cash' LIMIT 3",
      ).query,
    ).toBe(
      `SELECT account AS having, number, count(*) FROM postings WHERE account != '' GROUP BY having, number(${N}) HAVING having = 'Assets:Cash' LIMIT 3`,
    );
    expect(
      withStockGroupKeys(
        "SELECT DISTINCT account AS from, units(position) FROM (year = 2026) ORDER BY from ASC, units(position) DESC LIMIT 3",
      ).query,
    ).toBe(
      `SELECT account AS from, units(position), currency(units(position)), number(units(position)) FROM (year = 2026) GROUP BY account, ${exactNumberKey("number(units(position))")}, currency(units(position)) ORDER BY from ASC, 3 DESC, 4 DESC LIMIT 3`,
    );
  });

  it.each([
    "SELECT date AS from, amount FROM #prices ORDER BY amount",
    "SELECT date AS select, amount FROM #prices ORDER BY amount",
    "SELECT date AS from, weight FROM (SELECT weight FROM postings) ORDER BY weight",
    "SELECT date AS from, weight WHERE account IN (SELECT account FROM accounts) ORDER BY weight",
  ])("still leaves non-postings or subquery ORDER BY %p untouched", (query) => {
    expect(withStockOrderKeys(query)).toBe(query);
  });

  it.each([
    "SELECT account AS from, number, count(*) FROM #prices GROUP BY from, number",
    "SELECT account AS select, number, count(*) FROM #prices GROUP BY select, number",
    "SELECT account AS from, n, count(*) FROM (SELECT number AS n FROM postings) GROUP BY from, n",
    "SELECT account AS from, number, count(*) WHERE account IN (SELECT account FROM accounts) GROUP BY from, number",
  ])("still leaves non-postings or subquery GROUP BY %p untouched", (query) => {
    expect(withStockGroupKeys(query).query).toBe(query);
  });
});

// w31-routine/610: duplicate AS aliases resolve last-wins in GROUP BY and
// ORDER BY (matching stock beanquery 0.2.0 and rustledger GROUP BY).
describe("duplicate AS aliases resolve last-wins (w31-routine/610)", () => {
  it.each([
    [
      "SELECT first(account) AS x, number AS x, count(*) WHERE account = 'Expenses:QA:Food' GROUP BY x",
      `SELECT first(account) AS x, number AS x, count(*) WHERE account = 'Expenses:QA:Food' GROUP BY number(${N})`,
    ],
    [
      'SELECT first(account) AS "x", number AS "x", count(*) GROUP BY x',
      `SELECT first(account) AS "x", number AS "x", count(*) GROUP BY number(${N})`,
    ],
    [
      "SELECT first(account) AS x, weight AS x, count(*) GROUP BY x",
      `SELECT first(account) AS x, weight AS x, count(*) GROUP BY ${exactNumberKey("number(weight)")}, currency(weight)`,
    ],
    [
      "SELECT DISTINCT account AS x, weight AS x ORDER BY x DESC",
      `SELECT account AS x, weight AS x, currency(weight), number(weight) GROUP BY account, ${exactNumberKey("number(weight)")}, currency(weight) ORDER BY 3 DESC, 4 DESC`,
    ],
    [
      "SELECT DISTINCT weight AS x, account AS x ORDER BY x DESC",
      `SELECT weight AS x, account AS x GROUP BY ${exactNumberKey("number(weight)")}, currency(weight), account ORDER BY x DESC`,
    ],
  ])("rewrites withStockGroupKeys for %p", (query, expected) => {
    expect(withStockGroupKeys(query).query).toBe(expected);
  });

  it("leaves GROUP BY untouched when the last duplicate AS alias is a scalar", () => {
    const query = "SELECT number AS x, account AS x, count(*) GROUP BY x";
    expect(withStockGroupKeys(query).query).toBe(query);
  });

  it("rewrites withStockOrderKeys using the last duplicate AS alias", () => {
    expect(
      withStockOrderKeys("SELECT account AS x, weight AS x ORDER BY x DESC"),
    ).toBe(
      "SELECT account AS x, weight AS x ORDER BY currency(weight) DESC, number(weight) DESC",
    );
    const scalarLast = "SELECT weight AS x, account AS x ORDER BY x DESC";
    expect(withStockOrderKeys(scalarLast)).toBe(scalarLast);
  });
});
