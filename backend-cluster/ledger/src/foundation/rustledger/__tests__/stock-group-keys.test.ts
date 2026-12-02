import { exactNumberKey, withStockGroupKeys } from "../stock-group-keys";

/**
 * w31/235: the engine keys a group by a number's written places and a
 * position by its units alone. The rewrite's answers are pinned against stock
 * beanquery by the BQL oracle (`scripts/bql-oracle/`, `source: w31/235`) and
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
  ])("rewrites %p", (query, expected) => {
    expect(withStockGroupKeys(query)).toBe(expected);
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
    "SELECT number, count(*) WHERE account IN (SELECT account FROM accounts) GROUP BY number",
    // Not a SELECT, a literal that narrates one, or an unterminated literal.
    "BALANCES",
    "SELECT narration WHERE narration = 'GROUP BY number'",
    "SELECT number, count(*) WHERE payee = 'x GROUP BY number",
    "SELECT number, count(*) GROUP BY number;",
  ])("leaves %p as written", (query) => {
    expect(withStockGroupKeys(query)).toBe(query);
  });
});
