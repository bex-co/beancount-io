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

/**
 * w31-routine/353: the engine orders an amount and a position by the number alone.
 * The rewrite's answers are pinned against stock beanquery by the BQL oracle
 * (`source: w31-routine/353`) and the raw engine by `verify:rustledger`.
 */
const ranked = (direction: string) =>
  [
    ...["USD", "EUR", "JPY", "CAD", "GBP", "AUD", "NZD", "CHF"].map(
      (currency) => `currency != '${currency}'`,
    ),
    "length(currency)",
    "coalesce(cost_number, 0)",
    "coalesce(cost_currency, '')",
    "number(units(position))",
  ]
    .map((key) => `${key}${direction}`)
    .join(", ");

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
    "SELECT * FROM (SELECT weight AS w FROM postings) ORDER BY w",
    "SELECT date, weight WHERE account IN (SELECT account FROM accounts) ORDER BY weight",
    // No ORDER BY, a literal that narrates one, or an unterminated literal.
    "SELECT date, weight",
    "SELECT narration WHERE narration = 'ORDER BY weight'",
    "SELECT date WHERE payee = 'x ORDER BY weight",
    "SELECT date, weight ORDER BY weight;",
  ])("leaves %p as written", (query) => {
    expect(withStockOrderKeys(query)).toBe(query);
  });

  it("leaves a DISTINCT the GROUP BY rewrite ran as a GROUP BY as written", () => {
    const grouped = withStockGroupKeys(
      "SELECT DISTINCT payee, weight ORDER BY weight",
    );
    expect(grouped).toContain("GROUP BY");
    expect(withStockOrderKeys(grouped)).toBe(grouped);
  });
});
